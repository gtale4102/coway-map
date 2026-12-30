/**
 * 고객사 지도 웹앱 - Google Sheets 저장 엔드포인트
 *
 * 인증 방식(2026-08 개편): 종전의 공유 토큰(SECRET_TOKEN) 한 개로 통과시키던 구조를 폐기하고,
 * 클라이언트(index.html)가 구글 로그인으로 받은 ID 토큰을 함께 보내면 이 서버가 그 토큰을
 * 검증한 뒤 승인된 계정만 통과시킨다. 승인 계정 목록은 코드가 아니라 스크립트 속성에 있다. 배포 자체는 "모든 사용자"로 열려 있고
 * 실제 접근 통제는 이 파일의 두 함수가 담당한다. 구글 로그인으로 부르는 액션은 verifyIdToken_ 이, 컨택 자동 기록의
 * 휴대폰이 부르는 액션 두 개(contactNumbers · contactAdd)는 전용 키를 확인하는 verifyDeviceKey_ 가 맡는다.
 *
 * 통신은 POST 하나로 통일했다. 브라우저에서 다른 도메인(map.b2bc-coway.com)으로부터 호출되는데,
 * Content-Type 을 text/plain 으로 보내면 CORS 사전 요청(preflight OPTIONS)이 발생하지 않아
 * 그대로 통과하고 응답 본문까지 읽을 수 있다(application/json 으로 보내면 preflight 때문에
 * 실패한다 - 실측 확인). 그래서 요청 본문은 text/plain 으로 실려 온 JSON 문자열이며
 * e.postData.contents 에서 꺼내 쓴다. 종전의 JSONP(callback)·숨김 iframe 폼 전송은 모두 폐기했다.
 */

// 승인된 계정 목록이 담긴 스크립트 속성의 키. 목록 자체는 코드에 두지 않는다 -
// 이 저장소는 public 이라, 목록을 코드에 박으면 "이 계정만 뚫으면 고객 데이터에 닿는다"를
// 공개하는 것이 된다(인증이 구글 로그인 + 화이트리스트 한 겹이기 때문). 규칙("화이트리스트로
// 거른다")은 코드에 남기고 값("누구인가")만 밖으로 뺀 것이다.
//
// 넣는 곳: Apps Script 편집기 > 프로젝트 설정(Project Settings) > 스크립트 속성(Script Properties).
// 담는 형식: 쉼표로 구분한다(공백·줄바꿈도 구분자로 함께 인정한다). 예) a@x.com, b@y.com
var ALLOWED_EMAILS_PROPERTY = 'ALLOWED_EMAILS';

// 이 웹앱이 신뢰하는 OAuth 클라이언트 ID 목록. 비밀값이 아니며 웹 클라이언트 ID는 index.html 에도 그대로 들어간다.
// aud 검증의 기준값이라 반드시 실제 값과 일치해야 한다(목록에 없는 aud 의 토큰은 모두 거부된다).
// 클라이언트를 목록에 넣는 것은 "그 앱에서 받은 토큰을 받아 준다"는 뜻일 뿐이며,
// 계정 통제는 여전히 아래 승인 계정 목록이 맡는다.
var OAUTH_CLIENT_IDS = [
  '110059101361-123fl3hr468polbh9thlud980jrv1vbo.apps.googleusercontent.com', // 웹 - 고객사 관리 웹앱(index.html)
  '110059101361-ibalm546ffmli4glblnad87n4fsaqeen.apps.googleusercontent.com'  // 데스크톱 - 고객사 관리 문자 발송 자동화
];

var TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo?id_token=';
var VALID_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

function doGet(e) {
  // 조회도 POST 로만 받는다. 종전 GET+JSONP 경로는 토큰 폐기와 함께 없앴다.
  return json_({ ok: false, error: 'method-not-allowed' });
}

function doPost(e) {
  // 어떤 예외도 밖으로 새지 않게 전체를 감싼다. 예외가 그대로 터지면 Apps Script 가
  // CORS 헤더 없는 HTML 오류 페이지를 반환하는데, 그러면 브라우저에서는 응답을 읽지 못해
  // 원인 불명의 네트워크 오류로만 보인다(실제로 이 때문에 한 번 헤맸다).
  try {
    var body = parseBody_(e);
    if (!body) return json_({ ok: false, error: 'invalid-body' });

    // 휴대폰의 요청은 전용 키로만 확인합니다. 전용 키로는 이 두 액션만 부를 수 있습니다.
    if (body.action === 'contactNumbers') return json_(handleContactNumbers_(body));
    if (body.action === 'contactAdd') return json_(handleContactAdd_(body));

    var auth = verifyIdToken_(body.idToken);
    if (!auth.ok) {
      // reason 은 클라이언트가 재로그인 여부를 판단하는 용도이며 데이터는 일절 싣지 않는다.
      return json_({ ok: false, error: 'unauthorized', reason: auth.reason });
    }

    return json_(route_(body, auth.email));
  } catch (err) {
    // 상세 내용은 실행 로그에만 남긴다(소유자만 볼 수 있다). 클라이언트에는 예외 이름만
    // 돌려준다 - Apps Script 예외 메시지에는 스프레드시트 ID 같은 내부 식별자가 섞여 나올 수
    // 있고, 이 응답은 인증에 실패한 요청에도 나가기 때문이다.
    try { console.error('doPost failed: ' + (err && err.stack ? err.stack : err)); } catch (e2) {}
    return json_({ ok: false, error: 'server-error', kind: safeErrName_(err) });
  }
}

function route_(body, email) {
  switch (body.action) {
    // 로그인 화면이 "이 계정이 승인된 계정인가"만 확인하는 용도. 데이터를 싣지 않으므로
    // 승인되지 않은 계정은 고객사 데이터를 한 건도 받지 못한 채 관문에서 걸러진다.
    // 시트를 열지 않는 것도 의도된 것이다 - 인증 관문이 데이터 저장소 상태에 묶이면
    // 시트 이름 변경·권한 문제만으로 로그인 자체가 막힌다.
    case 'ping':      return { ok: true, email: email };
    case 'load':      return handleLoad_(email);
    case 'appendLog': return handleAppendLog_(body, email);
    case 'save':      return handleFullSave_(body);
    case 'apply':     return handleApply_(body, email);
    case 'discard':   return handleDiscard_(body, email);
    // 컨택 자동 기록에 쓸 내 휴대폰의 전용 키를 조회 · 발급 · 해제합니다.
    case 'deviceStatus': return handleDeviceStatus_(email);
    case 'deviceIssue':  return handleDeviceIssue_(email);
    case 'deviceRevoke': return handleDeviceRevoke_(email);
    case 'directions':   return handleDirections_(body);
    default:          return { ok: false, error: 'unknown-action' };
  }
}

// 이전 방식의 「데이터」 탭. 없으면 만든다.
function getSheet_() {
  var ss = openSpreadsheet_();
  return ss.getSheetByName('데이터') || ss.insertSheet('데이터');
}

// ── 이전 방식의 저장 형식 (2026-10 칸 나누기) ──────────────────────────────────────
// 구글 시트는 한 칸에 50,000자까지만 들어간다. 종전에는 전체 JSON 을 A1 한 칸에 넣어,
// 데이터가 커지자 저장이 통째로 실패했다(2026-10-05 엑셀 가져오기 142줄 유실의 원인).
// 그래서 JSON 문자열을 A열 여러 칸에 나눠 쓰고, 읽을 때 이어 붙인다. load 가 돌려주는
// 데이터 모양은 그대로라 화면 코드와 문자발송은 바뀌지 않는다.
//
// 칸마다 "~번호/전체칸수:조각" 형식으로 쓴다.
//  - 머리의 "~" 덕분에 조각이 = + - @ 나 숫자로 시작해도 시트가 수식·숫자로 바꾸지 않는다.
//  - 전체 칸 수를 칸마다 적어 두므로, 데이터가 줄어 뒤쪽에 옛 칸이 남아도 읽을 때 섞이지 않고,
//    번호·칸 수가 하나라도 어긋나면 읽기를 거부한다(깨진 데이터를 정상인 척 돌려주지 않는다).
//  - 모든 칸을 setValues 한 번으로 쓴다(남는 뒤쪽 칸은 같은 호출에서 빈 값으로 지운다).
// A1 이 "~" 로 시작하지 않으면 예전 형식(A1 한 칸에 JSON 통째)으로 읽는다 - 첫 저장 전까지의 호환.
// 주의: 한 번 이 형식으로 저장된 뒤 예전 코드로 되돌리면 예전 코드는 A1 만 읽어 corrupt-data 가 된다.
var CHUNK_SIZE_ = 40000;
var CHUNK_HEAD_RE_ = /^~(\d+)\/(\d+):/;

function readBlob_(sheet) {
  var first = sheet.getRange(1, 1).getValue();
  first = (first === null || first === undefined) ? '' : String(first);
  if (first.charAt(0) !== '~') return first; // 예전 형식
  var m = CHUNK_HEAD_RE_.exec(first);
  if (!m || m[1] !== '1') throw new Error('chunk-header');
  var total = parseInt(m[2], 10);
  if (!(total >= 1)) throw new Error('chunk-header');
  var vals = sheet.getRange(1, 1, total, 1).getValues();
  var parts = [];
  for (var i = 0; i < total; i++) {
    var cell = String(vals[i][0]);
    var mm = CHUNK_HEAD_RE_.exec(cell);
    if (!mm || parseInt(mm[1], 10) !== i + 1 || parseInt(mm[2], 10) !== total) throw new Error('chunk-mismatch');
    parts.push(cell.substring(mm[0].length));
  }
  return parts.join('');
}

function splitChunks_(text) {
  var chunks = [];
  var pos = 0;
  while (pos < text.length) {
    var end = Math.min(pos + CHUNK_SIZE_, text.length);
    // 이모지 같은 글자(UTF-16 두 단위)가 칸 경계에서 반으로 갈리지 않게 한 단위 당긴다.
    if (end < text.length) {
      var code = text.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1;
    }
    chunks.push(text.substring(pos, end));
    pos = end;
  }
  if (chunks.length === 0) chunks.push('');
  return chunks;
}

function writeBlob_(sheet, text) {
  var chunks = splitChunks_(String(text));
  var n = chunks.length;
  var rows = Math.max(n, sheet.getLastRow());
  var out = [];
  for (var i = 0; i < rows; i++) {
    out.push([i < n ? ('~' + (i + 1) + '/' + n + ':' + chunks[i]) : '']);
  }
  sheet.getRange(1, 1, rows, 1).setValues(out);
}

// 클라이언트에 내보내도 안전한 예외 이름만 통과시킨다. 목록에 없는 이름은 전부 'Error' 로
// 뭉개서, 예외 이름·메시지를 통해 내부 정보가 흘러나갈 여지를 없앤다.
function safeErrName_(err) {
  var KNOWN = ['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'Error'];
  try {
    var name = (err && err.name) ? String(err.name) : 'Error';
    return KNOWN.indexOf(name) === -1 ? 'Error' : name;
  } catch (e2) {
    return 'Error';
  }
}

/**
 * 승인 계정 목록을 스크립트 속성에서 읽어 소문자 배열로 돌려준다.
 * 목록을 확보하지 못하면 빈 배열이 아니라 null 을 돌려준다 - 이것이 핵심이다.
 *
 * 빈 배열은 "아무도 통과 못한다"로도, "제한이 없다"로도 읽힐 수 있다. 뒤쪽으로 읽는 코드가
 * 한 줄이라도 생기면 인증이 통째로 열린다. null 은 그렇게 오독할 수 없어서, 호출부가
 * "목록 없음 = 거부"를 빠뜨리기 어렵다. 속성이 없을 때 getProperty 가 null 을 주는 것도
 * 그대로 이 규약에 실린다(공식 문서: "or null if no such key exists").
 */
function allowedEmails_() {
  var raw;
  try {
    raw = PropertiesService.getScriptProperties().getProperty(ALLOWED_EMAILS_PROPERTY);
  } catch (err) {
    // 속성 저장소를 못 읽는 상황(권한·일시 장애)에서도 통과시키지 않는다.
    return null;
  }
  if (!raw) return null;

  var list = String(raw).split(/[\s,]+/)
    .map(function (s) { return s.trim().toLowerCase(); })
    .filter(function (s) { return s.length > 0; });

  return list.length ? list : null;
}

/**
 * 구글 ID 토큰을 검증한다. 공식 문서가 요구하는 항목(서명·aud·iss·exp)을 모두 확인하며,
 * 서명 검증은 tokeninfo 엔드포인트에 위임한다(Apps Script 에는 구글 공식 검증 라이브러리를
 * 쓸 수 없다). tokeninfo 는 서명이 유효할 때만 200 + 페이로드를 돌려주므로,
 * "200 이 아니면 무조건 거부"로 처리하면 실패 시 상태 코드가 무엇이든 안전하게 막힌다.
 *
 * aud 확인이 이 함수의 핵심이다 - 다른 서비스용으로 발급된 구글 ID 토큰도 서명은 정상이라,
 * aud 를 확인하지 않으면 남의 앱에서 받은 토큰으로 이 엔드포인트를 통과할 수 있다.
 */
function verifyIdToken_(idToken) {
  if (!idToken || typeof idToken !== 'string') return { ok: false, reason: 'missing-token' };

  // 승인 계정 목록을 가장 먼저 확보한다. 목록이 없으면 토큰이 아무리 정상이어도 통과시키지
  // 않는다(fail-closed). 아래 두 갈래(캐시 적중 / tokeninfo 신규 검증)가 모두 이 목록을
  // 쓰므로, 여기서 한 번 막으면 두 갈래가 함께 막힌다.
  var allowed = allowedEmails_();
  if (!allowed) return { ok: false, reason: 'allowlist-unavailable' };

  // 같은 토큰의 재검증을 짧게 캐시한다(저장 1회에 조회+저장 2요청이 연달아 나가기 때문).
  // 캐시 수명은 토큰 자체의 남은 수명을 넘지 않게 잘라서, 만료된 토큰이 통과하지 않게 한다.
  var cache = CacheService.getScriptCache();
  var cacheKey = 'idt_' + Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken, Utilities.Charset.UTF_8)
  );
  var cachedEmail = cache.get(cacheKey);
  if (cachedEmail) {
    // 화이트리스트에서 뺀 계정이 캐시가 살아 있는 동안 계속 통과하지 않도록 다시 확인한다.
    if (allowed.indexOf(cachedEmail) === -1) return { ok: false, reason: 'not-allowed' };
    return { ok: true, email: cachedEmail };
  }

  var res;
  try {
    res = UrlFetchApp.fetch(TOKENINFO_URL + encodeURIComponent(idToken), { muteHttpExceptions: true });
  } catch (err) {
    return { ok: false, reason: 'tokeninfo-unreachable' };
  }
  if (res.getResponseCode() !== 200) return { ok: false, reason: 'bad-token' };

  var info;
  try {
    info = JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, reason: 'tokeninfo-parse-failed' };
  }

  if (OAUTH_CLIENT_IDS.indexOf(String(info.aud)) === -1) return { ok: false, reason: 'aud-mismatch' };
  if (VALID_ISSUERS.indexOf(String(info.iss)) === -1) return { ok: false, reason: 'iss-mismatch' };

  var exp = parseInt(info.exp, 10);
  var now = Math.floor(Date.now() / 1000);
  if (!exp || exp <= now) return { ok: false, reason: 'expired' };

  // 구글이 소유를 보증하지 않는 주소로는 통과시키지 않는다.
  if (String(info.email_verified) !== 'true') return { ok: false, reason: 'email-unverified' };

  var email = String(info.email || '').toLowerCase();
  if (allowed.indexOf(email) === -1) return { ok: false, reason: 'not-allowed' };

  var ttl = Math.min(300, exp - now - 10);
  if (ttl > 0) cache.put(cacheKey, email, ttl);

  return { ok: true, email: email };
}

function parseBody_(e) {
  try {
    if (e && e.postData && e.postData.contents) return JSON.parse(e.postData.contents);
  } catch (err) {
    // 아래에서 null 로 처리한다.
  }
  return null;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function loadOld_(sheet) {
  // 잠금 없이 읽는다. 조회가 저장 잠금을 기다리다 시간 초과로 실패하면, 이 엔드포인트를 읽는
  // 문자발송 프로그램이 모르는 오류 종류(lock-timeout)가 새로 생기기 때문이다. 대신 여러 칸을 쓰는
  // 도중에 읽어 칸이 어긋나거나 JSON 해석이 안 되면 0.5초 뒤 한 번 다시 읽는다. 그래도 안 되면
  // 종전과 같은 corrupt-data 로 답한다 - 응답 모양과 오류 종류는 v6.02 와 같다.
  for (var attempt = 0; attempt < 2; attempt++) {
    try {
      var raw = readBlob_(sheet);
      var data = raw ? JSON.parse(raw) : { customers: [], categories: [], routeHistory: [] };
      return { ok: true, data: data };
    } catch (err) {
      if (attempt === 0) Utilities.sleep(500);
    }
  }
  return { ok: false, error: 'corrupt-data' };
}

// 이전 방식의 컨택 이력 추가. 고객사ID(+주소ID)를 찾아 logs[]에 이력 1건만 append 한다. 읽고-수정하고-쓰기
// 중간에 다른 요청이 끼어들지 않도록, 부르는 쪽(handleAppendLog_)이 잠금을 얻은 뒤에 부른다.
function appendLogOld_(sheet, params) {
  var customerId = params.customerId;
  var addressId = params.addressId || null;
  var raw;
  try {
    raw = readBlob_(sheet);
  } catch (err) {
    return { ok: false, error: 'corrupt-data' };
  }
  var data;
  try {
    data = raw ? JSON.parse(raw) : { customers: [], categories: [], routeHistory: [] };
  } catch (err) {
    return { ok: false, error: 'corrupt-data' };
  }

  var customer = (data.customers || []).find(function(c) { return c.id === customerId; });
  if (!customer) {
    return { ok: false, error: 'customer-not-found' };
  }

  if (!customer.logs) customer.logs = [];
  customer.logs.push({ type: params.logType, date: params.logDate, memo: params.logMemo || '', addressId: addressId || undefined });
  writeBlob_(sheet, JSON.stringify(data));
  return { ok: true };
}

// ── 저장 형식 (2026-12 행 단위 저장) ──────────────────────────────────────────
// 자료를 종류별 탭의 행으로 나누어 저장합니다. 「저장 정보」 탭의 저장 형식에 따라 동작이 달라집니다.
//   이전 방식 : 「데이터」 탭 A열의 JSON 을 그대로 씁니다. 응답도 종전과 같습니다.
//   이전 중   : 최신 자료가 있는 탭이 때에 따라 다르므로 저장을 모두 거부하고, 조회는 corrupt-data 로 답합니다.
//   새 방식   : 전체 덮어쓰기(save)를 거부하고, 변경된 값만 받는 apply · discard 와 appendLog 를 받습니다.
// 새 탭이 하나도 없으면 이전 방식입니다. 새 탭이 있는데 저장 형식을 알 수 없으면 어느 쪽으로도 보지 않고 막습니다.
var MODE_OLD_ = '이전 방식', MODE_MOVING_ = '이전 중', MODE_NEW_ = '새 방식';
var INFO_TAB_ = '저장 정보', INFO_TITLES_ = ['저장 형식', '전체 버전'];
var LOG_TAB_ = '변경 기록';
var LOG_TITLES_ = ['요청 번호', '시각', '계정', '탭 이름', '행ID', '고객사ID', '항목', '이전 값', '새 값'];
var LOG_KEEP_DAYS_ = 90;
// 값의 변경이 아닌 줄의 「항목」입니다. 앞의 셋은 탭 이름을 비워 둡니다.
var ITEM_DISCARD_ = '폐기', ITEM_EMPTY_ = '변경 없음', ITEM_NOTICE_ = '알림', ITEM_PURGE_ = '영구 삭제';
// 확인 중인 요청 번호와 저장 중단 여부는 시트에 문제가 생겨도 남길 수 있게 스크립트 속성에 둡니다.
var PENDING_PROPERTY_ = 'STORAGE_PENDING_REQUEST', HALTED_PROPERTY_ = 'STORAGE_HALTED';

function openSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('no-bound-spreadsheet');
  return ss;
}
function dataTabTitles_() { return StorageRules.TABLES.map(function (t) { return StorageRules.TABS[t].title; }); }
function newTabTitles_() { return dataTabTitles_().concat([LOG_TAB_, INFO_TAB_]); }
function tableTitles_(t) { return [StorageRules.TABS[t].idTitle].concat(StorageRules.TABS[t].columns.map(function (c) { return c[0]; })); }
function cellText_(v) { return (v === null || v === undefined) ? '' : String(v); }

// 시트의 모양이 정해진 것과 다를 때 냅니다. 요청 탓이 아니므로 저장은 대기로, 조회는 corrupt-data 로 답합니다.
function structureError_(where) { var e = new Error('sheet-structure: ' + where); e.structure = true; return e; }

// 열은 위치가 아니라 제목으로 찾습니다. 제목이 없거나 둘 이상이면 중단합니다.
function headerMap_(tab, firstRow, titles) {
  var map = {}, row = firstRow || [];
  titles.forEach(function (title) {
    var at = -1;
    for (var i = 0; i < row.length; i++) {
      if (cellText_(row[i]) !== title) continue;
      if (at !== -1) throw structureError_(tab + ' 제목 중복');
      at = i;
    }
    if (at === -1) throw structureError_(tab + ' 제목 없음');
    map[title] = at;
  });
  return map;
}

function parseInfo_(values) {
  var h = headerMap_(INFO_TAB_, values[0], INFO_TITLES_), row = values[1] || [];
  var mode = cellText_(row[h['저장 형식']]), version = cellText_(row[h['전체 버전']]);
  if ([MODE_OLD_, MODE_MOVING_, MODE_NEW_].indexOf(mode) === -1) throw structureError_(INFO_TAB_ + ' 저장 형식');
  if (!/^[1-9]\d*$/.test(version)) throw structureError_(INFO_TAB_ + ' 전체 버전');
  return { mode: mode, version: Number(version), header: h };
}

// 저장 형식을 읽습니다. 알 수 없으면 mode 가 null 입니다. 구글 시트 API 를 쓸 수 없을 때의 조회에도 쓰므로 그 API 를 쓰지 않습니다.
function readStorageInfo_(ss) {
  var titles = newTabTitles_(), info = null, any = false;
  ss.getSheets().forEach(function (s) {
    var name = s.getName();
    if (titles.indexOf(name) !== -1) any = true;
    if (name === INFO_TAB_) info = s;
  });
  if (!any) return { mode: MODE_OLD_, version: 0 };
  if (!info) return { mode: null, version: 0 };
  var values = info.getDataRange().getValues();
  try { return parseInfo_(values); } catch (err) { logError_('storage-info', err); return { mode: null, version: 0 }; }
}

// 탭 하나의 값을 행 목록으로 바꿉니다. index 는 번호가 있는 행의 위치(0 부터)입니다.
function parseTable_(t, values) {
  var def = StorageRules.TABS[t], titles = tableTitles_(t), h = headerMap_(def.title, values[0], titles);
  var rows = {}, index = {};
  for (var i = 1; i < values.length; i++) {
    var cells = {}, filled = false;
    for (var j = 0; j < titles.length; j++) {
      cells[titles[j]] = cellText_(values[i][h[titles[j]]]);
      if (cells[titles[j]] !== '') filled = true;
    }
    if (!filled) continue;
    var id = cells[def.idTitle];
    // 번호가 지워졌거나 두 행이 같은 번호이면 어느 행이 맞는지 정할 수 없습니다.
    if (id === '' || Object.prototype.hasOwnProperty.call(rows, id)) throw structureError_(def.title + ' 번호');
    try { rows[id] = StorageRules.fromCells(t, cells); } catch (err) { throw structureError_(def.title + ' 값'); }
    index[id] = i;
  }
  return { rows: rows, index: index };
}

// ── 조회 ─────────────────────────────────────────────────────────────────────
// 새 방식의 자료는 구글 시트 API 로 여섯 탭을 한 번에 읽습니다. 탭마다 따로 읽으면 부르는 횟수만큼 느려지기 때문입니다.
// 그 API 를 쓸 수 없거나 오류가 나면 SpreadsheetApp 으로 읽어 같은 자료를 돌려줍니다. 문자발송도 이 조회를 쓰므로,
// 저장을 위해 켠 기능의 문제로 조회까지 막히지 않게 하기 위함입니다.
function handleLoad_(email) {
  var ss = openSpreadsheet_(), reader = apiReader_(ss.getId()), info;
  try {
    info = reader.info();
  } catch (err) {
    // 새 탭을 만들기 전에도 이 경로로 들어옵니다(「저장 정보」 탭이 없으므로 이전 방식으로 판정됩니다).
    reader = sheetReader_(ss);
    info = reader.info();
  }
  if (info.mode === MODE_OLD_) return loadOld_(getSheet_());
  if (info.mode === MODE_NEW_) return loadNew_(ss, info, reader, email);
  return { ok: false, error: 'corrupt-data' };
}
function apiReader_(id) {
  return {
    api: true,
    info: function () { return parseInfo_(readRanges_(id, ["'" + INFO_TAB_ + "'"])[0]); },
    tables: function () { return readTablesByApi_(id); },
    refresh: function () {}
  };
}
function sheetReader_(ss) {
  return {
    api: false,
    info: function () { return readStorageInfo_(ss); },
    tables: function () { return readTablesBySheet_(ss); },
    refresh: function () { SpreadsheetApp.flush(); } // 같은 실행에서 이미 읽은 칸은 flush 를 해야 새 값이 나옵니다.
  };
}
function readTablesByApi_(id) {
  var tables = {}, got = readRanges_(id, dataTabTitles_().map(function (title) { return "'" + title + "'"; }));
  StorageRules.TABLES.forEach(function (t, i) { tables[t] = parseTable_(t, got[i]).rows; });
  return tables;
}

function readTablesBySheet_(ss) {
  var tables = {};
  StorageRules.TABLES.forEach(function (t) {
    var sheet = ss.getSheetByName(StorageRules.TABS[t].title);
    if (!sheet) throw structureError_(StorageRules.TABS[t].title + ' 탭 없음');
    tables[t] = parseTable_(t, sheet.getDataRange().getValues()).rows;
  });
  return tables;
}

// 잠금 없이 읽으므로, 읽기 전후의 전체 버전을 비교해 도중에 저장이 끼어들었으면 다시 읽습니다. 3회 모두 다르면
// 문자발송이 이미 알고 있는 corrupt-data 로 답합니다. 버전 · 여섯 탭 · 버전의 순서로 따로 읽어야 비교에 뜻이 있습니다.
function loadNew_(ss, before, reader, email) {
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) {
        Utilities.sleep(300);
        reader.refresh();
        before = reader.info();
      }
      if (before.mode !== MODE_NEW_) continue;
      var tables = reader.tables();
      reader.refresh();
      var after = reader.info();
      if (after.mode !== before.mode || after.version !== before.version) continue;
      var data = StorageRules.assemble(tables);
      return {
        ok: true, data: data, loggers: loggersOf_(data, tables.log, email),
        storageMode: before.mode, version: before.version, ruleVersion: STORAGE_RULE_VERSION, halted: haltedForLoad_()
      };
    } catch (err) {
      logError_('load', err);
      // API 로 읽다가 난 오류는 다시 읽는 횟수로 세지 않고, 처음부터 SpreadsheetApp 으로 읽습니다.
      if (reader.api) {
        reader = sheetReader_(ss);
        try { before = reader.info(); } catch (err2) { logError_('load', err2); before = { mode: null, version: 0 }; }
        attempt = -1;
      }
    }
  }
  return { ok: false, error: 'corrupt-data' };
}
// 이력을 등록한 사람을 고객사마다 글자로 표시합니다. data 의 이력과 같은 순서이며 m 은 조회한 계정, o 는 다른 계정, - 는 등록한 계정이
// 적혀 있지 않은 이전 이력입니다. 저장할 자료와 섞이지 않게 data 밖에 두고, 계정의 이메일은 보내지 않습니다.
function loggersOf_(data, rows, email) {
  var out = {};
  data.customers.concat(data.trash).forEach(function (c) {
    if (c.logs.length) out[c.id] = c.logs.map(function (l) { var by = rows[l.id].by; return !by ? '-' : by === email ? 'm' : 'o'; }).join('');
  });
  return out;
}
// 저장 중단 여부를 읽지 못해도 조회는 막지 않습니다. 이때는 null(알 수 없음)입니다.
function haltedForLoad_() { try { return isHalted_(); } catch (err) { return null; } }

// ── 저장 공통 ────────────────────────────────────────────────────────────────
// 실패 응답의 outcome 은 넷 가운데 하나입니다. 앱은 이것으로 저장 대기 목록을 어떻게 할지 정합니다.
//   conflict 충돌 · reject 다시 보내도 결과가 같은 거부 · verify 저장 뒤 확인이 달라 되돌림 · wait 요청 탓이 아닌 실패
function fail_(outcome, error, more) {
  var r = { ok: false, outcome: outcome, error: error };
  Object.keys(more || {}).forEach(function (k) { r[k] = more[k]; });
  return r;
}
function logError_(where, err) {
  try { console.error(where + ': ' + (err && err.stack ? err.stack : err)); } catch (e2) {}
}

// 쓰기 기능은 모두 이 잠금을 씁니다. 저장 형식과 저장 중단 여부는 잠금을 얻은 뒤에 읽습니다. 기다리는 사이 바뀐 값을
// 놓치지 않도록 먼저 flush 로 읽어 둔 값을 비우고, 다음 실행이 새 값을 보도록 잠금을 풀기 전에도 flush 를 합니다.
function withStorageLock_(work, onBusy) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return onBusy();
  try {
    SpreadsheetApp.flush();
    var result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function properties_() { return PropertiesService.getScriptProperties(); }
function isHalted_() { return !!properties_().getProperty(HALTED_PROPERTY_); }
function halt_(requestId) {
  properties_().setProperty(HALTED_PROPERTY_, JSON.stringify({ requestId: requestId, at: new Date().toISOString() }));
}
function setPending_(requestId) {
  properties_().setProperty(PENDING_PROPERTY_, JSON.stringify({ requestId: requestId, at: new Date().toISOString() }));
}
function clearPending_() { properties_().deleteProperty(PENDING_PROPERTY_); }

// ── 저장용 시트 읽기 · 쓰기 (구글 시트 API) ──────────────────────────────────
function columnName_(index) {
  var s = '';
  for (var n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
function readRanges_(id, ranges) {
  var res = Sheets.Spreadsheets.Values.batchGet(id, { ranges: ranges, majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
  if (!res.valueRanges || res.valueRanges.length !== ranges.length) throw new Error('batch-get-count');
  return res.valueRanges.map(function (r) { return r.values || []; });
}

// 모든 탭을 읽습니다. 변경 기록은 계속 쌓이므로 평소에는 요청 번호와 시각만 읽고, fullLog 이면 전부 읽습니다.
function readStore_(id, fullLog) {
  var store = { id: id, tabs: {} }, titles = newTabTitles_();
  Sheets.Spreadsheets.get(id, { fields: 'sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))' }).sheets
    .forEach(function (s) {
      var p = s.properties;
      if (titles.indexOf(p.title) !== -1) store.tabs[p.title] = { sheetId: p.sheetId || 0, rowCount: p.gridProperties.rowCount };
    });
  titles.forEach(function (title) { if (!store.tabs[title]) throw structureError_(title + ' 탭 없음'); });
  var got = readRanges_(id, titles.map(function (title) { return "'" + title + "'" + (title === LOG_TAB_ && !fullLog ? '!1:1' : ''); }));
  titles.forEach(function (title, i) { store.tabs[title].values = got[i]; });
  StorageRules.TABLES.forEach(function (t) {
    var tab = store.tabs[StorageRules.TABS[t].title];
    tab.header = headerMap_(StorageRules.TABS[t].title, tab.values[0], tableTitles_(t));
  });
  store.info = parseInfo_(store.tabs[INFO_TAB_].values);
  store.tabs[INFO_TAB_].header = store.info.header;
  var log = store.tabs[LOG_TAB_], h = log.header = headerMap_(LOG_TAB_, log.values[0], LOG_TITLES_);
  if (!fullLog) {
    var cols = ['요청 번호', '시각'].map(function (x) { return h[x]; });
    var parts = readRanges_(id, cols.map(function (c) { return "'" + LOG_TAB_ + "'!" + columnName_(c) + '1:' + columnName_(c); }));
    for (var i = 1; i < Math.max(parts[0].length, parts[1].length); i++) {
      log.values[i] = [];
      cols.forEach(function (c, k) { log.values[i][c] = (parts[k][i] || [])[0]; });
    }
  }
  store.fullLog = !!fullLog;
  return store;
}
function parseStoreTables_(store) {
  store.tables = {}; store.index = {};
  StorageRules.TABLES.forEach(function (t) {
    var p = parseTable_(t, store.tabs[StorageRules.TABS[t].title].values);
    store.tables[t] = p.rows; store.index[t] = p.index;
  });
}

// 칸 목록 [{ tab, row, col, value }] 을 이어진 칸끼리 묶어 요청으로 만듭니다. 모두 글자로 넣어 시트가 값을 바꾸지 않게 합니다.
function cellRequests_(store, cells) {
  var byRow = {}, runs = [];
  cells.forEach(function (c) { var k = c.tab + '\n' + c.row; (byRow[k] = byRow[k] || []).push(c); });
  Object.keys(byRow).forEach(function (k) {
    var run = null;
    byRow[k].sort(function (a, b) { return a.col - b.col; }).forEach(function (c) {
      if (run && c.col === run.col + run.rows[0].length) run.rows[0].push(c.value);
      else { run = { tab: c.tab, row: c.row, col: c.col, rows: [[c.value]] }; runs.push(run); }
    });
  });
  runs.sort(function (a, b) { return a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : a.col - b.col || a.rows[0].length - b.rows[0].length || a.row - b.row; });
  var merged = [];
  runs.forEach(function (r) {
    var m = merged[merged.length - 1];
    if (m && m.tab === r.tab && m.col === r.col && m.rows[0].length === r.rows[0].length && m.row + m.rows.length === r.row) m.rows.push(r.rows[0]);
    else merged.push(r);
  });
  return merged.map(function (r) {
    return { updateCells: {
      start: { sheetId: store.tabs[r.tab].sheetId, rowIndex: r.row, columnIndex: r.col },
      rows: r.rows.map(function (row) { return { values: row.map(function (v) { return v === '' ? {} : { userEnteredValue: { stringValue: v } }; }) }; }),
      fields: 'userEnteredValue'
    } };
  });
}

// 저장에 쓴 것과 같은 API 로 다시 읽어 행마다 견줍니다. expect 는 [{ tab, row, values }] 이고, 정하지 않은 칸은 보지 않습니다.
function verifyRows_(id, expect) {
  var byTab = {};
  expect.forEach(function (e) {
    var t = byTab[e.tab] = byTab[e.tab] || { from: e.row, to: e.row, width: 1 };
    t.from = Math.min(t.from, e.row); t.to = Math.max(t.to, e.row); t.width = Math.max(t.width, e.values.length);
  });
  var tabs = Object.keys(byTab);
  var got = readRanges_(id, tabs.map(function (tab) {
    var t = byTab[tab];
    return "'" + tab + "'!A" + (t.from + 1) + ':' + columnName_(t.width - 1) + (t.to + 1);
  }));
  tabs.forEach(function (tab, i) { byTab[tab].values = got[i]; });
  return expect.every(function (e) {
    var row = byTab[e.tab].values[e.row - byTab[e.tab].from] || [];
    for (var c = 0; c < e.values.length; c++) if (e.values[c] !== undefined && cellText_(row[c]) !== e.values[c]) return false;
    return true;
  });
}

// 구글 시트 API 오류 가운데 요청 내용이 잘못됐다는 것만 가려냅니다. 이때는 아무것도 저장되지 않았고 다시 보내도 같습니다.
// 모든 칸을 글자로 보내므로 내용 때문에 거부되는 것은 한 칸 5만 자 초과뿐입니다. 같은 400 오류라도 없는 탭 · 행 범위 ·
// 시트 크기 때문이거나 종류를 알 수 없으면 요청 탓으로 보지 않습니다. 문구는 시험용 서버에서 확인했습니다(2026-12-24).
function isContentError_(err) {
  var code = err && err.details && err.details.code, message = String(err && err.message);
  return Number(code) === 400 && /(^|\D)50,?000(\D|$)/.test(message) && !/grid/i.test(message);
}

// ── 변경 저장 ────────────────────────────────────────────────────────────────
function logRow_(store, record) {
  var h = store.tabs[LOG_TAB_].header, row = [];
  LOG_TITLES_.forEach(function (title) { row[h[title]] = cellText_(record[title]); });
  return row;
}

// 바뀐 칸 · 변경 기록 · 전체 버전을 하나의 저장 계획으로 만듭니다.
//   cells 쓸 칸(prev 는 저장 전 값) · expect 저장 뒤의 행 · restore 되돌린 뒤의 행
function buildPlan_(store, after, purged, notices, meta) {
  var plan = { grow: {}, drop: [], cells: [], expect: [], restore: [] }, records = [], next = {}, purgedIds = {};
  StorageRules.TABLES.forEach(function (t) { ((purged && purged[t]) || []).forEach(function (id) { purgedIds[t + '\n' + id] = true; }); });

  StorageRules.TABLES.forEach(function (t) {
    var def = StorageRules.TABS[t], tab = store.tabs[def.title], titles = tableTitles_(t);
    next[def.title] = Math.max(tab.values.length, 1);
    Object.keys(after[t]).forEach(function (id) {
      var before = Object.prototype.hasOwnProperty.call(store.tables[t], id) ? store.tables[t][id] : null;
      var purge = !!purgedIds[t + '\n' + id];
      var was = before ? StorageRules.toCells(t, id, before) : {}, now = StorageRules.toCells(t, id, after[t][id]);
      var at = before ? store.index[t][id] : -1, raw = before ? tab.values[at] : [];
      var changed = titles.filter(function (title) {
        return before && !purge ? was[title] !== now[title] : !before || cellText_(raw[tab.header[title]]) !== now[title];
      });
      if (!changed.length && !purge) return;
      if (!before) at = next[def.title]++;
      var expect = before ? tab.values[at].map(cellText_) : [], restore = expect.slice();
      titles.forEach(function (title) {
        var c = tab.header[title];
        if (!before) { expect[c] = now[title]; restore[c] = ''; } else if (expect[c] === undefined) expect[c] = restore[c] = '';
      });
      var cid = t === 'cust' ? id : (after[t][id].cid || (before && before.cid) || '');
      changed.forEach(function (title) {
        var c = tab.header[title];
        plan.cells.push({ tab: def.title, row: at, col: c, value: now[title], prev: restore[c], t: t, id: id, title: title });
        expect[c] = now[title];
        // 영구 삭제로 지운 값은 변경 기록에도 적지 않습니다. 비어 있던 칸은 바뀐 값이 아닙니다.
        if (!purge && restore[c] !== now[title]) records.push({ '탭 이름': def.title, '행ID': id, '고객사ID': cid, '항목': title, '이전 값': restore[c], '새 값': now[title] });
      });
      if (purge) records.push({ '탭 이름': def.title, '행ID': id, '고객사ID': cid, '항목': ITEM_PURGE_ });
      plan.expect.push({ tab: def.title, row: at, values: expect });
      plan.restore.push({ tab: def.title, row: at, values: restore });
    });
  });
  if (meta.item) records.push({ '항목': meta.item });
  if (!records.length) records.push({ '항목': ITEM_EMPTY_ });
  splitNotices_(notices || []).forEach(function (text) { records.push({ '항목': ITEM_NOTICE_, '새 값': text }); });

  // 변경 기록: 보관 기간이 지난 줄을 지우고, 영구 삭제한 고객사의 값을 비우고, 이번 줄을 더합니다.
  var log = store.tabs[LOG_TAB_], h = log.header, limit = Date.parse(meta.now) - LOG_KEEP_DAYS_ * 86400000, shift = [], dropped = 0;
  for (var i = 1; i < log.values.length; i++) {
    var time = Date.parse(cellText_(log.values[i][h['시각']])), last = plan.drop[plan.drop.length - 1];
    shift[i] = i - dropped;
    if (!(time < limit)) continue;
    shift[i] = -1; dropped++;
    if (last && last.to === i) last.to = i + 1; else plan.drop.push({ from: i, to: i + 1 });
  }
  if (Object.keys(purgedIds).length) {
    for (var j = 1; j < log.values.length; j++) {
      if (shift[j] === -1 || !isPurgedRecord_(log.values[j], h, purgedIds)) continue;
      var old = log.values[j].map(cellText_), blank = old.slice(), hit = false;
      ['이전 값', '새 값'].forEach(function (title) {
        var c = h[title];
        if (!old[c]) return;
        plan.cells.push({ tab: LOG_TAB_, row: shift[j], col: c, value: '', prev: old[c] });
        blank[c] = ''; hit = true;
      });
      if (hit) { plan.expect.push({ tab: LOG_TAB_, row: shift[j], values: blank }); plan.restore.push({ tab: LOG_TAB_, row: shift[j], values: old }); }
    }
  }
  var at = Math.max(log.values.length, 1) - dropped;
  records.forEach(function (r) {
    r['요청 번호'] = meta.requestId; r['시각'] = meta.now; r['계정'] = meta.email;
    var row = logRow_(store, r), empty = [];
    LOG_TITLES_.forEach(function (title) {
      var c = h[title]; empty[c] = '';
      plan.cells.push({ tab: LOG_TAB_, row: at, col: c, value: row[c], prev: '' });
    });
    plan.expect.push({ tab: LOG_TAB_, row: at, values: row });
    plan.restore.push({ tab: LOG_TAB_, row: at, values: empty });
    at++;
  });
  next[LOG_TAB_] = at;

  // 모자라는 행을 먼저 늘립니다. 변경 기록은 지운 만큼 줄어드는 것까지 셈합니다.
  Object.keys(next).forEach(function (tab) {
    var need = next[tab] - (store.tabs[tab].rowCount - (tab === LOG_TAB_ ? dropped : 0));
    if (need > 0) plan.grow[tab] = need + 200;
  });
  plan.version = store.info.version + 1;
  versionCell_(store, plan.version, plan.cells, plan.expect);
  return plan;
}
function isPurgedRecord_(row, h, purgedIds) {
  var tab = cellText_(row[h['탭 이름']]), id = cellText_(row[h['행ID']]);
  if (purgedIds['cust\n' + cellText_(row[h['고객사ID']])]) return true;
  return StorageRules.TABLES.some(function (t) { return StorageRules.TABS[t].title === tab && purgedIds[t + '\n' + id]; });
}
function versionCell_(store, version, cells, expect) {
  var c = store.tabs[INFO_TAB_].header['전체 버전'], values = [];
  values[c] = String(version);
  values[store.tabs[INFO_TAB_].header['저장 형식']] = store.info.mode;
  cells.push({ tab: INFO_TAB_, row: 1, col: c, value: String(version), prev: String(store.info.version), version: true });
  expect.push({ tab: INFO_TAB_, row: 1, values: values });
}
// 알림은 번호와 종류만 담습니다. 응답을 받지 못한 앱이 같은 번호로 다시 물으면 이 줄로 다시 알려 줍니다.
function splitNotices_(notices) {
  var out = [], part = [], size = 0;
  notices.forEach(function (n) {
    var len = JSON.stringify(n).length + 1;
    if (part.length && size + len > 40000) { out.push(JSON.stringify(part)); part = []; size = 0; }
    part.push(n); size += len;
  });
  if (part.length) out.push(JSON.stringify(part));
  return out;
}

// 계획을 한 번의 일괄 처리로 저장하고 다시 읽어 확인합니다.
//   'saved' 저장됨 · 'content' 요청 내용이 잘못됨 · 'uncertain' 결과를 모름(확인 중으로 남김)
//   'rolled-back' 확인이 달라 되돌림 · 'halted' 되돌리지 못해 저장을 중단함
function commitPlan_(store, plan, requestId) {
  var requests = Object.keys(plan.grow).map(function (tab) {
    return { appendDimension: { sheetId: store.tabs[tab].sheetId, dimension: 'ROWS', length: plan.grow[tab] } };
  });
  plan.drop.slice().reverse().forEach(function (d) {
    requests.push({ deleteDimension: { range: { sheetId: store.tabs[LOG_TAB_].sheetId, dimension: 'ROWS', startIndex: d.from, endIndex: d.to } } });
  });
  requests = requests.concat(cellRequests_(store, plan.cells));

  setPending_(requestId);
  try {
    Sheets.Spreadsheets.batchUpdate({ requests: requests }, store.id);
  } catch (err) {
    logError_('batch-update', err);
    if (isContentError_(err)) { clearPending_(); return 'content'; }
    return 'uncertain';
  }
  var same;
  try { same = verifyRows_(store.id, plan.expect); } catch (err2) { logError_('verify', err2); return 'uncertain'; }
  if (same) {
    // 지우지 못해도 자료는 저장됐습니다. 남은 번호는 다음 저장이 확인하고 지웁니다.
    try { clearPending_(); } catch (err3) { logError_('clear-pending', err3); }
    return 'saved';
  }
  var cells = plan.cells.filter(function (c) { return !c.version; }).map(function (c) { return { tab: c.tab, row: c.row, col: c.col, value: c.prev }; });
  return rollBack_(store, cells, plan.restore, plan.version + 1, requestId) ? 'rolled-back' : 'halted';
}

// 저장 전 값으로 되돌립니다. 전체 버전은 새 번호로 올려, 그 사이의 조회가 섞인 자료를 정상으로 보지 않게 합니다.
// 되돌리지 못하면 저장을 중단합니다. 「확인 중」 번호는 복구할 때 볼 수 있게 남겨 둡니다.
function rollBack_(store, cells, restore, version, requestId) {
  var expect = restore.slice(), ok = false;
  versionCell_(store, version, cells, expect);
  try { Sheets.Spreadsheets.batchUpdate({ requests: cellRequests_(store, cells) }, store.id); } catch (err) { logError_('roll-back', err); }
  try { ok = verifyRows_(store.id, expect); } catch (err2) { logError_('roll-back-verify', err2); }
  if (ok) clearPending_(); else halt_(requestId);
  return ok;
}

// 확인을 마치지 못하고 멈춘 앞 요청이 있으면 먼저 확인합니다. 변경 기록은 자료와 함께 저장되므로, 그 번호의 줄이 없으면
// 저장 전에 멈춘 것이고 있으면 「새 값」과 시트를 견줍니다. 다르면 「이전 값」으로 되돌립니다. 되돌려지지 않으면 false 입니다.
function settlePending_(id) {
  var raw = properties_().getProperty(PENDING_PROPERTY_);
  if (!raw) return true;
  var requestId = JSON.parse(raw).requestId, store = readStore_(id, true);
  var log = store.tabs[LOG_TAB_], h = log.header, mine = [], purgedIds = {}, same = true, lost = false, purge = false;
  for (var i = 1; i < log.values.length; i++) if (cellText_(log.values[i][h['요청 번호']]) === requestId) mine.push(i);
  if (!mine.length) { clearPending_(); return true; }

  var cells = [], restore = {};
  mine.forEach(function (i) {
    function get(title) { return cellText_(log.values[i][h[title]]); }
    var t = StorageRules.TABLES.filter(function (x) { return StorageRules.TABS[x].title === get('탭 이름'); })[0];
    if (!t) return;
    var def = StorageRules.TABS[t], tab = store.tabs[def.title], at = findRow_(tab, def.idTitle, get('행ID'));
    if (get('항목') === ITEM_PURGE_) {
      purge = true; purgedIds[t + '\n' + get('행ID')] = true;
      if (at === -1 || !isPurgedRow_(t, tab, at)) same = false;
      return;
    }
    var c = tab.header[get('항목')], now = at === -1 ? '' : cellText_(tab.values[at][c]);
    if (now !== get('새 값')) same = false;
    if (at === -1) { if (get('이전 값') !== '') lost = true; return; }
    var key = def.title + '\n' + at;
    if (!restore[key]) restore[key] = { tab: def.title, row: at, values: [] };
    cells.push({ tab: def.title, row: at, col: c, value: get('이전 값') });
    restore[key].values[c] = get('이전 값');
  });
  if (purge) {
    log.values.forEach(function (row, i) {
      if (i > 0 && mine.indexOf(i) === -1 && isPurgedRecord_(row, h, purgedIds) && (cellText_(row[h['이전 값']]) || cellText_(row[h['새 값']]))) same = false;
    });
  }
  if (same) { clearPending_(); return true; }
  // 영구 삭제는 이전 값을 남기지 않으므로 되돌릴 수 없습니다.
  if (purge || lost) { halt_(requestId); return false; }
  var rows = Object.keys(restore).map(function (k) { return restore[k]; });
  mine.forEach(function (i) {
    var empty = [];
    LOG_TITLES_.forEach(function (title) { empty[h[title]] = ''; cells.push({ tab: LOG_TAB_, row: i, col: h[title], value: '' }); });
    rows.push({ tab: LOG_TAB_, row: i, values: empty });
  });
  return rollBack_(store, cells, rows, store.info.version + 1, requestId);
}
function findRow_(tab, idTitle, id) {
  for (var i = 1; i < tab.values.length; i++) if (cellText_(tab.values[i][tab.header[idTitle]]) === id) return i;
  return -1;
}
// 영구 삭제로 비운 행인지 봅니다. 번호 · 소속 · 상태와 언제 누가 지웠는지만 남아 있어야 합니다.
function isPurgedRow_(t, tab, at) {
  var def = StorageRules.TABS[t], keep = { '고객사ID': t !== 'log', '상태': true, '수정 시각': true, '수정 계정': true };
  keep[def.idTitle] = true;
  var state = tab.header['상태'] === undefined ? null : cellText_(tab.values[at][tab.header['상태']]);
  if (state !== null && state !== (t === 'cust' ? StorageRules.PURGED : StorageRules.DELETED)) return false;
  return tableTitles_(t).every(function (title) { return keep[title] || cellText_(tab.values[at][tab.header[title]]) === ''; });
}

// 이미 처리한 번호인지 봅니다. 없으면 null, 있으면 폐기한 번호인지와 그때의 알림을 돌려줍니다.
function findRequest_(store, requestId) {
  var log = store.tabs[LOG_TAB_], h = log.header, hit = [];
  for (var i = 1; i < log.values.length; i++) if (cellText_(log.values[i][h['요청 번호']]) === requestId) hit.push(i);
  if (!hit.length) return null;
  var from = hit[0], to = hit[hit.length - 1], width = 0;
  LOG_TITLES_.forEach(function (title) { width = Math.max(width, h[title]); });
  var rows = readRanges_(store.id, ["'" + LOG_TAB_ + "'!A" + (from + 1) + ':' + columnName_(width) + (to + 1)])[0];
  var found = { discarded: false, notices: [] };
  hit.forEach(function (i) {
    var row = rows[i - from] || [], item = cellText_(row[h['항목']]);
    if (cellText_(row[h['탭 이름']]) !== '') return;
    if (item === ITEM_DISCARD_) found.discarded = true;
    if (item === ITEM_NOTICE_) found.notices = found.notices.concat(JSON.parse(cellText_(row[h['새 값']]) || '[]'));
  });
  return found;
}

// 새 방식의 저장 한 건입니다. 잠금 안에서 부릅니다. ops 가 null 이면 폐기로 기록합니다.
function saveRequest_(ss, info, requestId, email, ops) {
  if (info.mode === null) return fail_('wait', 'storage-info');
  if (info.mode !== MODE_NEW_) return fail_('wait', 'save-blocked', { storageMode: info.mode });
  if (isHalted_()) return fail_('wait', 'halted');
  var store, id = ss.getId();
  try {
    if (!settlePending_(id)) return fail_('wait', 'halted');
  } catch (err) {
    logError_('settle', err);
    return fail_('wait', 'previous-unverified');
  }
  try {
    store = readStore_(id, false);
    parseStoreTables_(store);
  } catch (err2) {
    logError_('read-store', err2);
    return fail_('wait', err2 && err2.structure ? 'sheet-structure' : 'sheets-api');
  }
  if (store.info.mode !== MODE_NEW_) return fail_('wait', 'save-blocked', { storageMode: store.info.mode });

  var done = findRequest_(store, requestId);
  if (done) {
    if (ops === null) return { ok: true, result: done.discarded ? 'discarded' : 'saved', version: store.info.version, notices: done.notices };
    if (done.discarded) return fail_('reject', 'discarded');
    return { ok: true, again: true, version: store.info.version, notices: done.notices };
  }

  var now = new Date().toISOString(), result = { tables: store.tables, conflicts: [], notices: [], purged: null };
  if (ops) result = StorageRules.applyRequest(store.tables, ops, { email: email, now: now });
  if (result.conflicts.length) return fail_('conflict', 'conflict', { version: store.info.version, conflicts: result.conflicts });
  if (result.purged && result.purged.cust.length) {
    store.tabs[LOG_TAB_].values = readRanges_(id, ["'" + LOG_TAB_ + "'"])[0];
    store.fullLog = true;
  }
  var plan = buildPlan_(store, result.tables, result.purged, result.notices, { requestId: requestId, email: email, now: now, item: ops ? null : ITEM_DISCARD_ });
  for (var i = 0; i < plan.cells.length; i++) {
    var c = plan.cells[i];
    if (c.value.length > StorageRules.CELL_LIMIT) return fail_('reject', 'too-long', { t: c.t, id: c.id, title: c.title });
  }
  switch (commitPlan_(store, plan, requestId)) {
    case 'saved':       return ops ? { ok: true, version: plan.version, notices: result.notices } : { ok: true, result: 'discarded', version: plan.version, notices: [] };
    case 'content':     return fail_('reject', 'invalid-content');
    case 'rolled-back': return fail_('verify', 'verify-failed');
    case 'halted':      return fail_('wait', 'halted');
    default:            return fail_('wait', 'sheets-api');
  }
}

function validRequestId_(v) { return typeof v === 'string' && v.length > 0 && v.length <= 200; }
// 예외가 나도 앱이 저장 대기로 남길 수 있게 답합니다.
function savingSafely_(work) {
  try {
    return withStorageLock_(work, function () { return fail_('wait', 'lock-timeout'); });
  } catch (err) {
    logError_('save-request', err);
    return fail_('wait', 'server-error', { kind: safeErrName_(err) });
  }
}

// 변경 저장. 요청: { requestId, ruleVersion, changes }
function handleApply_(body, email) {
  if (body.ruleVersion !== STORAGE_RULE_VERSION) return fail_('wait', 'rule-version', { ruleVersion: STORAGE_RULE_VERSION });
  if (!validRequestId_(body.requestId)) return fail_('reject', 'invalid-request', { detail: 'requestId' });
  var bad = StorageRules.checkOps(body.changes);
  if (bad) return fail_('reject', 'invalid-request', { detail: bad });
  return savingSafely_(function () {
    var ss = openSpreadsheet_();
    return saveRequest_(ss, readStorageInfo_(ss), body.requestId, email, body.changes);
  });
}

// 폐기. 이미 저장된 번호이면 저장됨으로 답하고, 아니면 폐기로 기록해 뒤늦게 도착한 같은 번호를 거부합니다.
function handleDiscard_(body, email) {
  if (!validRequestId_(body.requestId)) return fail_('reject', 'invalid-request', { detail: 'requestId' });
  return savingSafely_(function () {
    var ss = openSpreadsheet_();
    return saveRequest_(ss, readStorageInfo_(ss), body.requestId, email, null);
  });
}

// 컨택 이력 1건 추가. 이전 화면도 쓰므로 요청과 응답의 모양을 바꾸지 않습니다.
function handleAppendLog_(params, email) {
  var ss = openSpreadsheet_();
  if (!params.customerId || !params.logDate || ['visit', 'call', 'sms'].indexOf(params.logType) === -1) {
    return { ok: false, error: 'invalid-params' };
  }
  return withStorageLock_(function () {
    var info = readStorageInfo_(ss);
    if (info.mode === MODE_OLD_) return appendLogOld_(getSheet_(), params);
    var row = { cid: params.customerId, type: params.logType, date: String(params.logDate), memo: String(params.logMemo || '') };
    if (params.addressId) row.addressId = String(params.addressId);
    var ops = [{ t: 'log', k: 'add', id: 'log_' + Utilities.getUuid(), row: row }];
    if (StorageRules.checkOps(ops)) return { ok: false, error: 'customer-not-found' };
    var r = saveRequest_(ss, info, 'server_' + Utilities.getUuid(), email, ops);
    if (r.ok) return { ok: true };
    return { ok: false, error: r.outcome === 'conflict' ? 'customer-not-found' : r.error };
  }, function () { return { ok: false, error: 'lock-timeout' }; });
}

// 전체 저장. 이전 방식에서만 받습니다. 새 방식에서 받으면 상대가 저장한 행이 모두 이전 내용으로 돌아갑니다.
function handleFullSave_(params) {
  var ss = openSpreadsheet_();
  if (!params.payload) return { ok: false, error: 'no-payload' };

  try {
    JSON.parse(params.payload); // 유효한 JSON인지 검증 후 저장 (깨진 데이터로 덮어쓰기 방지)
  } catch (err) {
    return { ok: false, error: 'invalid-json: ' + err.message };
  }

  return withStorageLock_(function () {
    if (readStorageInfo_(ss).mode !== MODE_OLD_) return { ok: false, error: 'save-blocked' };
    writeBlob_(getSheet_(), params.payload);
    return { ok: true };
  }, function () { return { ok: false, error: 'lock-timeout' }; });
}

// ── 길찾기 ───────────────────────────────────────────────────────────────────
// 화면이 보낸 구간마다 카카오모빌리티 길찾기를 요청합니다. 키는 스크립트 속성에만 두고 응답과 로그에 싣지 않습니다. 자료는 읽지도 쓰지도 않습니다.
//   legs : [출발 경도, 출발 위도, 도착 경도, 도착 위도] 의 목록. 응답의 legs 는 같은 순서이며 찾지 못한 구간은 null 입니다.
var NAVI_KEY_PROPERTY_ = 'KAKAO_REST_KEY', NAVI_URL_ = 'https://apis-navi.kakaomobility.com/v1/directions', NAVI_MAX_LEGS_ = 50;

function handleDirections_(body) {
  var legs = body.legs, number = function (v) { return typeof v === 'number' && isFinite(v); };
  if (!Array.isArray(legs) || !legs.length || legs.length > NAVI_MAX_LEGS_ ||
      !legs.every(function (l) { return Array.isArray(l) && l.length === 4 && l.every(number); })) return { ok: false, error: 'invalid-content' };
  var key = String(properties_().getProperty(NAVI_KEY_PROPERTY_) || '').trim();
  if (!key) return { ok: false, error: 'navi-key' };
  var replies;
  try {
    replies = UrlFetchApp.fetchAll(legs.map(function (l) {
      return { url: NAVI_URL_ + '?origin=' + l[0] + ',' + l[1] + '&destination=' + l[2] + ',' + l[3] + '&summary=false', headers: { Authorization: 'KakaoAK ' + key }, muteHttpExceptions: true };
    }));
  } catch (err) {
    logError_('directions', safeErrName_(err)); // 예외의 글에는 요청 주소가 들어 있을 수 있어 이름만 남깁니다
    return { ok: false, error: 'navi' };
  }
  return { ok: true, legs: replies.map(naviLeg_) };
}
function naviLeg_(reply) {
  if (reply.getResponseCode() !== 200) { logError_('directions', 'HTTP ' + reply.getResponseCode()); return null; }
  try {
    var route = JSON.parse(reply.getContentText()).routes[0], path = [];
    if (route.result_code !== 0) return null;
    route.sections.forEach(function (s) { s.roads.forEach(function (r) { r.vertexes.forEach(function (v) { path.push(v); }); }); });
    return { time: route.summary.duration, dist: route.summary.distance, path: path };
  } catch (err) { return null; }
}

// ── 컨택 자동 기록 ───────────────────────────────────────────────────────────
// 휴대폰 앱이 통화와 문자와 카카오톡을 하루 단위로 집계해 보내면 컨택 이력에 등록합니다. 휴대폰은 구글 로그인 대신 전용 키를 씁니다.
//   전용 키 : 「기기 번호.비밀값」. 계정마다 1건이며, 스크립트 속성에는 변환한 값만 두고 원문은 어디에도 남기지 않습니다.
//   번호    : 휴대폰에는 변환한 값만 보내고 휴대폰도 그 값으로 알립니다. 고객사명 · 담당자명 · 원래 번호는 주고받지 않습니다.
//   이력    : 횟수 · 시간 · 건수와 통화별 한마디(topics)는 「기타」 열의 auto 에 두고, 메모는 그 값으로 만듭니다.
var CONTACT_DEVICE_PREFIX_ = 'CONTACT_DEVICE_', CONTACT_SCOPE_ = 'contact';
var CONTACT_FIELDS_ = { call: ['calls', 'seconds'], sms: ['sent', 'received', 'kakao'] };
var CONTACT_OPTIONAL_ = ['kakao']; // 없어도 되는 항목입니다. 카카오톡이 없는 날과 카카오톡을 보내지 않는 앞 버전의 앱은 이 항목을 보내지 않습니다
var CONTACT_FIRST_DATE_ = '2000-01-01'; // 휴대폰에 남아 있는 기록을 처음부터 받습니다. 이보다 앞선 날짜는 시각이 기록되지 않은 자료로 봅니다
var CONTACT_UPDATE_DAYS_ = 7;   // 이미 등록한 이력의 횟수와 시간을 고치는 날짜의 범위. 한마디는 날짜와 관계없이 더합니다
var CONTACT_MAX_TOPICS_ = 100, CONTACT_TOPIC_LENGTH_ = 100; // 이력 1건에 담는 한마디의 수와 글자 수. 시트 한 칸의 한도를 넘지 않게 합니다
var CONTACT_MAX_LINES_ = 3000;  // 한 요청의 줄 수
var CONTACT_MAX_SAVES_ = 100;   // 한 요청에서 추가하거나 고치는 이력의 수

// Apps Script 의 computeDigest 는 음수가 섞인 바이트를 돌려주므로 0 ~ 255 로 맞춘 뒤 바꿉니다.
function hexOf_(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) s += ('0' + (bytes[i] & 255).toString(16)).slice(-2);
  return s;
}
function sha256Hex_(text) { return hexOf_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)); }

// 휴대폰 등록 정보: { email, keyHash, salt, scope, issuedAt, lastAt }
function deviceProperty_(email) { return CONTACT_DEVICE_PREFIX_ + sha256Hex_(email).slice(0, 16); }
function readDevice_(name) {
  var raw = properties_().getProperty(name);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (err) { return null; }
}
function deviceView_(device) { return device ? { issuedAt: device.issuedAt, lastAt: device.lastAt } : null; }

function handleDeviceStatus_(email) { return { ok: true, device: deviceView_(readDevice_(deviceProperty_(email))) }; }
// 키를 새로 만듭니다. 이전 키는 덮어써져 사용할 수 없게 됩니다. 키 원문은 이 응답에만 실립니다.
function handleDeviceIssue_(email) {
  return withStorageLock_(function () {
    var name = deviceProperty_(email), key = name.slice(CONTACT_DEVICE_PREFIX_.length) + '.' + Utilities.getUuid() + Utilities.getUuid();
    var device = { email: email, keyHash: sha256Hex_(key), salt: Utilities.getUuid(), scope: [CONTACT_SCOPE_], issuedAt: new Date().toISOString(), lastAt: null };
    properties_().setProperty(name, JSON.stringify(device));
    return { ok: true, key: key, device: deviceView_(device) };
  }, function () { return { ok: false, error: 'lock-timeout' }; });
}
function handleDeviceRevoke_(email) {
  return withStorageLock_(function () {
    properties_().deleteProperty(deviceProperty_(email));
    return { ok: true, device: null };
  }, function () { return { ok: false, error: 'lock-timeout' }; });
}

// 전용 키를 확인합니다. 맞으면 { name, device }, 아니면 null 입니다. 승인 계정에서 제외된 계정의 키와 승인 목록을 읽지
// 못한 때에도 null 입니다.
function verifyDeviceKey_(key) {
  var m = typeof key === 'string' ? /^([0-9a-f]{16})\.[0-9a-f-]{72}$/.exec(key) : null;
  if (!m) return null;
  var name = CONTACT_DEVICE_PREFIX_ + m[1], device = readDevice_(name), allowed = allowedEmails_();
  if (!device || device.keyHash !== sha256Hex_(key)) return null;
  if (!Array.isArray(device.scope) || device.scope.indexOf(CONTACT_SCOPE_) === -1) return null;
  if (!allowed || allowed.indexOf(device.email) === -1) return null;
  return { name: name, device: device };
}
function deviceUnauthorized_() { return { ok: false, error: 'device-unauthorized' }; }

// 새 방식의 자료를 구글 시트 API 로 읽습니다. 읽을 수 없으면 error 만 돌려줍니다.
function readContactData_() {
  try {
    var ss = openSpreadsheet_(), info = readStorageInfo_(ss);
    if (info.mode !== MODE_NEW_) return { error: 'save-blocked' };
    return { ss: ss, info: info, tables: readTablesByApi_(ss.getId()) };
  } catch (err) {
    logError_('contact-read', err);
    return { error: 'sheets-api' };
  }
}

// 번호 정리 규칙의 원본입니다. 휴대폰 앱도 같은 확인 값으로 맞춥니다. 「담당자 연락처」 한 칸에서 쓸 수 있는 번호를 모두 꺼냅니다.
//   010-1111-1111 → 01011111111 · +82 10-1111-1111 → 01011111111 · 02-000-0002 / 010-2222-2222 → 2개 · 내선 12 → 없음
function contactPhones_(text) {
  var out = [];
  cellText_(text).split(/[,\/;\r\n]+/).forEach(function (part) {
    var d = part.replace(/\D/g, '');
    if (d.slice(0, 2) === '82') d = (d.charAt(2) === '0' ? '' : '0') + d.slice(2);
    if ((/^\d{8,11}$/.test(d) || /^050\d{9}$/.test(d)) && out.indexOf(d) === -1) out.push(d);
  });
  return out;
}
// 사용 중인 고객사의 번호와 그 번호가 있는 고객사입니다. 휴지통 · 병합 · 영구 삭제된 고객사와 삭제된 주소는 제외합니다.
function contactPhoneList_(tables) {
  var list = [], found = Object.create(null);
  Object.keys(tables.addr).forEach(function (id) {
    var a = tables.addr[id];
    if (a.gone || !Object.prototype.hasOwnProperty.call(tables.cust, a.cid) || tables.cust[a.cid].status !== StorageRules.LIVE) return;
    contactPhones_(a.contactPhone).forEach(function (phone) {
      var e = found[phone];
      if (!e) { e = found[phone] = { phone: phone, cids: [] }; list.push(e); }
      if (e.cids.indexOf(a.cid) === -1) e.cids.push(a.cid);
    });
  });
  return list;
}
// 휴대폰과 주고받는 대조용 번호입니다.
function contactMark_(device, phone) { return sha256Hex_(device.salt + ':' + phone); }

// 대조용 번호 조회. 요청: { key }. 순서로 같은 고객사의 번호를 짐작할 수 없게 정렬해 보냅니다.
function handleContactNumbers_(body) {
  var auth = verifyDeviceKey_(body.key);
  if (!auth) return deviceUnauthorized_();
  var data = readContactData_();
  if (data.error) return { ok: false, error: data.error };
  var numbers = [], shared = [];
  contactPhoneList_(data.tables).forEach(function (e) { (e.cids.length > 1 ? shared : numbers).push(contactMark_(auth.device, e.phone)); });
  return { ok: true, salt: auth.device.salt, numbers: numbers.sort(), shared: shared.sort() };
}

// 하루 단위 집계 등록. 요청: { key, v: 1, days }
function handleContactAdd_(body) {
  if (!verifyDeviceKey_(body.key)) return deviceUnauthorized_();
  if (body.v !== 1 || !Array.isArray(body.days) || body.days.length > CONTACT_MAX_LINES_) return { ok: false, error: 'invalid-request' };
  return withStorageLock_(function () {
    // 잠금을 기다리는 동안 해제하거나 다시 발급한 키가 아래의 lastAt 기록으로 되살아나지 않게 다시 확인합니다.
    var auth = verifyDeviceKey_(body.key);
    if (!auth) return deviceUnauthorized_();
    var data = readContactData_();
    if (data.error) return { ok: false, error: data.error };
    var plan = planContacts_(data.tables, auth.device, body.days, koreaToday_());
    if (plan.ops.length) {
      var saved = saveRequest_(data.ss, data.info, 'server_' + Utilities.getUuid(), auth.device.email, plan.ops);
      if (!saved.ok) return { ok: false, error: saved.error };
    }
    auth.device.lastAt = new Date().toISOString();
    properties_().setProperty(auth.name, JSON.stringify(auth.device));
    return { ok: true, added: plan.added, updated: plan.updated, skipped: plan.skipped, invalid: plan.invalid, more: plan.more, shared: plan.shared };
  }, function () { return { ok: false, error: 'lock-timeout' }; });
}

function koreaToday_() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
// 「YYYY-MM-DD」가 오늘부터 며칠 전인지 셉니다. 날짜가 아니면 null 입니다.
function daysBefore_(date, today) {
  var t = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00Z') : NaN;
  if (isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) return null;
  return (Date.parse(today + 'T00:00:00Z') - t) / 86400000;
}
function validContactLine_(d, today) {
  if (!d || typeof d.n !== 'string' || !/^[0-9a-f]{64}$/.test(d.n) || (d.type !== 'call' && d.type !== 'sms')) return false;
  var before = daysBefore_(d.date, today), values = CONTACT_FIELDS_[d.type].map(function (f) { return d[f] === undefined && CONTACT_OPTIONAL_.indexOf(f) !== -1 ? 0 : d[f]; });
  if (before === null || before < 0 || d.date < CONTACT_FIRST_DATE_ || !validTopics_(d.topics)) return false;
  return values.every(function (v) { return Number.isSafeInteger(v) && v >= 0; }) && values.some(function (v) { return v > 0; });
}

// 한마디는 없어도 됩니다. 있으면 [{ at: '시:분:초', text }] 입니다. at 은 통화를 시작한 시각이며 한마디를 구분하는 번호로 씁니다.
function validTopics_(topics) {
  if (topics === undefined) return true;
  return Array.isArray(topics) && topics.length <= CONTACT_MAX_TOPICS_ && topics.every(function (t) {
    return t && typeof t.text === 'string' && typeof t.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t.at);
  });
}
// 이미 있는 한마디에 받은 것을 합쳐 시각순으로 돌려줍니다. 같은 시각의 한마디는 받은 것으로 바꿉니다(다시 만든 한마디).
// 합친 수가 한도를 넘으면 이미 있는 것을 남기고 나머지를 버립니다.
function mergeTopics_(held, incoming) {
  var byTime = Object.create(null), count = 0;
  (Array.isArray(held) ? held : []).concat(incoming || []).forEach(function (t) {
    var text = t && typeof t.text === 'string' ? t.text.replace(/\s+/g, ' ').trim().slice(0, CONTACT_TOPIC_LENGTH_) : '';
    if (!text || (!byTime[t.at] && count >= CONTACT_MAX_TOPICS_)) return;
    if (!byTime[t.at]) count++;
    byTime[t.at] = { at: t.at, text: text };
  });
  return Object.keys(byTime).sort().map(function (at) { return byTime[at]; });
}

// 받은 줄을 고객사 · 날짜 · 유형으로 묶어 추가하거나 고칠 이력을 정합니다. 모두 고객사 공용 이력으로 등록합니다. 주소의
// 이력으로 등록하면, 엑셀로 내보낸 뒤 자동 기록이 생긴 주소가 가져오기에서 충돌로 표시됩니다.
function planContacts_(tables, device, days, today) {
  var plan = { ops: [], added: 0, updated: 0, skipped: 0, invalid: 0, more: false, shared: [] };
  var phones = Object.create(null), logs = Object.create(null), holders = Object.create(null), seen = Object.create(null), byKey = Object.create(null), groups = [];
  contactPhoneList_(tables).forEach(function (e) { phones[contactMark_(device, e.phone)] = e; });
  // logs 는 고객사 · 날짜 · 유형마다 있는 이 계정의 이력입니다. 다른 계정의 이력은 서로 영향을 주지 않게 보지 않고, 계정이
  // 적혀 있지 않은 이력은 누구의 것인지 알 수 없어 중복 등록을 막기 위해 함께 봅니다. holders 는 이 계정의 자동 이력에 이미 들어간 번호와 그 고객사입니다.
  Object.keys(tables.log).forEach(function (id) {
    var r = tables.log[id], auto = r['x:auto'];
    if (r.gone) return;
    var key = [r.cid, r.date, r.type].join('\n');
    if (!r.by || r.by === device.email) (logs[key] = logs[key] || []).push(id);
    if (r.by !== device.email || !auto || !Array.isArray(auto.numbers)) return;
    auto.numbers.forEach(function (number) { var k = [number, r.date, r.type].join('\n'); (holders[k] = holders[k] || []).push(r.cid); });
  });

  days.forEach(function (d) {
    var line = validContactLine_(d, today) ? [d.n, d.date, d.type].join('\n') : null;
    if (line === null || seen[line]) { plan.invalid++; return; }
    seen[line] = true;
    var e = phones[d.n];
    if (!e) return;
    if (e.cids.length > 1) { if (plan.shared.indexOf(d.n) === -1) plan.shared.push(d.n); return; }
    // 번호가 다른 고객사로 옮겨져도, 이미 등록한 기록을 새 고객사에 다시 등록하지 않습니다.
    var cid = e.cids[0], number = e.number = e.number || sha256Hex_(e.phone).slice(0, 16);
    if ((holders[[number, d.date, d.type].join('\n')] || []).some(function (x) { return x !== cid; })) return;
    var key = [cid, d.date, d.type].join('\n'), g = byKey[key];
    if (!g) { g = byKey[key] = { key: key, cid: cid, date: d.date, type: d.type, auto: { numbers: [] } }; groups.push(g); }
    CONTACT_FIELDS_[d.type].forEach(function (f) { if (d[f] !== undefined) g.auto[f] = (g.auto[f] || 0) + d[f]; });
    g.auto.numbers.push(number);
    var topics = mergeTopics_(g.auto.topics, d.topics);
    if (topics.length) g.auto.topics = topics;
  });

  groups.sort(function (a, b) { return a.date === b.date ? 0 : a.date < b.date ? 1 : -1; }).forEach(function (g) {
    var id = 'auto_' + sha256Hex_([g.cid, g.date, g.type, device.email].join('\n')), here = logs[g.key], op = null;
    var held = Object.prototype.hasOwnProperty.call(tables.log, id) ? tables.log[id] : null;
    // 계산한 번호를 다른 고객사의 이력이 쓰고 있으면(병합 등) 충돌이 나므로 건너뜁니다.
    if (!here && !held) op = { t: 'log', k: 'add', id: id, row: { cid: g.cid, type: g.type, date: g.date, memo: contactMemo_(g.type, g.auto), 'x:auto': g.auto } };
    if (here && here.indexOf(id) !== -1) op = contactUpdate_(id, held, g, daysBefore_(g.date, today) <= CONTACT_UPDATE_DAYS_);
    if (!op) { plan.skipped++; return; }
    if (plan.ops.length >= CONTACT_MAX_SAVES_) { plan.more = true; return; }
    plan.ops.push(op);
    if (op.k === 'add') plan.added++; else plan.updated++;
  });
  return plan;
}
// 늘어난 값이나 새 한마디가 있을 때만 이력을 고칩니다. 휴대폰의 기록이 지워져도 줄이지 않고, 모르는 항목은 그대로 둡니다.
// 메모는 서버가 만든 그대로일 때만 새로 씁니다. 사람이 고친 메모는 그대로 두고 값만 보관합니다.
function contactUpdate_(id, row, g, recent) {
  var auto = row['x:auto'], grown = false;
  if (!auto || typeof auto !== 'object' || Array.isArray(auto)) return null;
  var next = StorageRules.clone(auto);
  if (recent) CONTACT_FIELDS_[g.type].forEach(function (f) {
    if (g.auto[f] === undefined) return;
    next[f] = Number(auto[f]) || 0;
    if (g.auto[f] > next[f]) { next[f] = g.auto[f]; grown = true; }
  });
  var topics = mergeTopics_(auto.topics, g.auto.topics), added = JSON.stringify(topics) !== JSON.stringify(mergeTopics_(auto.topics));
  if (!grown && !added) return null;
  if (added) next.topics = topics;
  next.numbers = Array.isArray(auto.numbers) ? auto.numbers.slice() : [];
  g.auto.numbers.forEach(function (number) { if (next.numbers.indexOf(number) === -1) next.numbers.push(number); });
  var set = { 'x:auto': [auto, next] };
  if (row.memo === contactMemo_(g.type, auto)) set.memo = [row.memo, contactMemo_(g.type, next)];
  return { t: 'log', k: 'set', id: id, cid: g.cid, set: set };
}
function contactMemo_(type, auto) {
  var texts = [auto.sent ? '발신 ' + auto.sent + '건' : '', auto.received ? '수신 ' + auto.received + '건' : ''].filter(Boolean).join(' · ');
  var total = type === 'call' ? '통화 ' + auto.calls + '회 · ' + Math.ceil(auto.seconds / 60) + '분'
    : [texts ? '문자 ' + texts : '', auto.kakao ? '카톡 ' + auto.kakao + '건' : ''].filter(Boolean).join(' · ');
  var topics = mergeTopics_(auto.topics).map(function (t) { return t.text; }).join(' / ');
  return (topics ? topics + ' · ' : '') + total + ' (자동 기록)';
}

// ── 전환 도구(Migration.js)가 부르는 함수 ─────────────────────────────────────
// 웹 요청으로는 부를 수 없습니다(doPost 의 액션에 없고, 이름 끝의 밑줄 때문에 밖에서 실행할 수 없습니다).

// 빈 탭 8개를 제목 행과 「경고만 하는 보호」까지 한 번에 만듭니다. 저장 형식은 「이전 방식」으로 시작하므로 만든 뒤에도
// 동작은 그대로입니다. 하나라도 이미 있으면 만들지 않습니다.
function createStorageTabs_() {
  return withStorageLock_(makeStorageTabs_, function () { throw new Error('lock-timeout'); });
}
// 아래 함수는 잠금을 얻은 뒤에 부릅니다.
function makeStorageTabs_() {
  var ss = openSpreadsheet_(), titles = newTabTitles_(), used = {};
  ss.getSheets().forEach(function (s) {
    used[s.getSheetId()] = true;
    if (titles.indexOf(s.getName()) !== -1) throw structureError_(s.getName() + ' 탭이 이미 있음');
  });
  var requests = [], store = { tabs: {} }, cells = [], sheetId = 70261224;
  titles.forEach(function (title) {
    while (used[sheetId]) sheetId++;
    used[sheetId] = true;
    var table = StorageRules.TABLES.filter(function (t) { return StorageRules.TABS[t].title === title; })[0];
    var head = table ? tableTitles_(table) : title === LOG_TAB_ ? LOG_TITLES_ : INFO_TITLES_;
    store.tabs[title] = { sheetId: sheetId };
    requests.push({ addSheet: { properties: { sheetId: sheetId, title: title, gridProperties: { rowCount: title === INFO_TAB_ ? 2 : 1000, columnCount: head.length, frozenRowCount: 1 } } } });
    requests.push({ addProtectedRange: { protectedRange: { range: { sheetId: sheetId }, warningOnly: true, description: '앱이 저장하는 탭입니다. 수정은 앱에서 하십시오.' } } });
    head.forEach(function (text, i) { cells.push({ tab: title, row: 0, col: i, value: text }); });
  });
  cells.push({ tab: INFO_TAB_, row: 1, col: 0, value: MODE_OLD_ }, { tab: INFO_TAB_, row: 1, col: 1, value: '1' });
  Sheets.Spreadsheets.batchUpdate({ requests: requests.concat(cellRequests_(store, cells)) }, ss.getId());
  return titles;
}

// 저장 형식을 바꿉니다. 저장과 같은 잠금을 쓰므로, 바꾸는 순간에 이전 형식의 저장이 끼어들지 않습니다.
function setStorageMode_(mode) {
  return withStorageLock_(function () { return changeStorageMode_(mode); }, function () { throw new Error('lock-timeout'); });
}
// 잠금을 얻은 뒤에 부릅니다.
function changeStorageMode_(mode) {
  if ([MODE_OLD_, MODE_MOVING_, MODE_NEW_].indexOf(mode) === -1) throw new Error('storage-mode');
  var id = openSpreadsheet_().getId(), store, cells = [], expect = [];
  if (mode === MODE_MOVING_) {
    // 저장을 먼저 막고 그 뒤에 복구하는 순서이므로, 자료 탭에 문제가 있거나 앞 요청을 확인하지 못해도 바꿉니다.
    // 「이전 중」은 모든 저장을 거부하므로 안전합니다. 확인하지 못한 기록은 그대로 남습니다.
    store = readInfoStore_(id);
    if (store.info.mode !== MODE_OLD_ && settleBeforeMoving_(id)) store = readInfoStore_(id);
  } else {
    store = readStore_(id, false);
    if (mode === MODE_NEW_) parseStoreTables_(store); // 읽을 수 없는 자료로 새 방식을 시작하지 않습니다.
  }
  store.info.mode = mode;
  versionCell_(store, store.info.version + 1, cells, expect);
  cells.push({ tab: INFO_TAB_, row: 1, col: store.info.header['저장 형식'], value: mode });
  Sheets.Spreadsheets.batchUpdate({ requests: cellRequests_(store, cells) }, store.id);
  if (!verifyRows_(store.id, expect)) throw new Error('storage-mode-verify');
  return mode;
}
// 「확인 중」인 요청이 있으면 마무리합니다. 마무리를 시도했으면 true 입니다(되돌리면 전체 버전이 바뀌므로 다시 읽어야 합니다).
function settleBeforeMoving_(id) {
  try {
    if (isHalted_() || !properties_().getProperty(PENDING_PROPERTY_)) return false;
    settlePending_(id);
  } catch (err) { logError_('settle', err); }
  return true;
}
// 「저장 정보」 탭만 읽습니다.
function readInfoStore_(id) {
  var store = { id: id, tabs: {} };
  Sheets.Spreadsheets.get(id, { fields: 'sheets.properties(sheetId,title)' }).sheets.forEach(function (s) {
    if (s.properties.title === INFO_TAB_) store.tabs[INFO_TAB_] = { sheetId: s.properties.sheetId || 0 };
  });
  if (!store.tabs[INFO_TAB_]) throw structureError_(INFO_TAB_ + ' 탭 없음');
  store.info = parseInfo_(readRanges_(id, ["'" + INFO_TAB_ + "'"])[0]);
  store.tabs[INFO_TAB_].header = store.info.header;
  return store;
}

// ==== 저장 규칙 시작 - `도구\저장규칙 반영.js` 가 넣는 구간입니다. 고칠 때는 저장규칙.js 를 고친 뒤 다시 반영합니다 ====
var STORAGE_RULE_VERSION = '6ed8d4d9bb054434';
/**
 * 저장 규칙 - 고객사 자료를 행으로 나누어 저장할 때 서버와 화면이 함께 쓰는 대조 규칙의 원본입니다.
 *
 * 고치는 위치는 이 파일 한 곳입니다. 서버(apps-script\Code.js)에는 `도구\저장규칙 반영.js` 가 이 내용을 그대로
 * 넣습니다. 서버와 화면은 서로 다른 곳에 배포되어 한 파일을 함께 읽을 수 없기 때문입니다.
 * Apps Script(V8) · 브라우저 · Node 에서 같은 코드로 동작해야 하므로, 어느 한쪽에만 있는 기능(시트 · 화면 ·
 * 파일 · 시각)을 쓰지 않습니다. 시각과 계정은 부르는 쪽이 넘깁니다.
 *
 * 자료는 표 여섯 개로 다룹니다. 표마다 { 번호: 행 } 모양입니다.
 *   cust 고객사 · addr 주소 · log 컨택 이력 · cat 분류 · folder 폴더 · route 이동 경로
 * 행의 항목 이름은 지금 화면이 쓰는 이름을 그대로 쓰고, 정해진 열에 없는 값은 이름 앞에 「x:」를 붙입니다.
 * 빈 글자와 값 없음은 같은 것으로 보며, 행에는 값이 있는 항목만 둡니다.
 */
var StorageRules = (function () {
  'use strict';

  var LIVE = '사용', TRASH = '휴지통', MERGED = '병합', PURGED = '영구 삭제', DELETED = '삭제';
  var UNCATEGORIZED_ID = 'cuc';
  var CELL_LIMIT = 50000;
  var ROUTE_LIMIT = 10;
  var EXTRA = 'x:';
  var TABLES = ['cust', 'addr', 'log', 'cat', 'folder', 'route'];

  // 탭의 열과 행 항목의 대응입니다. 넷째 값은 담는 방식(없으면 글자)입니다.
  var TABS = {
    cust: { title: '고객사', idTitle: '고객사ID', extra: true, columns: [
      ['상태', 'status', 'state'], ['고객사명', 'name'], ['소유자', 'owner'], ['분류ID', 'category'], ['메모', 'memo'],
      ['폴더ID', 'manualFolderId'], ['등록일', 'createdAt'], ['삭제일', 'deletedAt'], ['병합된 고객사ID', 'into'],
      ['수정 시각', 'updatedAt'], ['수정 계정', 'updatedBy'], ['기타', null, 'extra']] },
    addr: { title: '주소', idTitle: '주소ID', extra: true, columns: [
      ['고객사ID', 'cid'], ['순서', 'order', 'number'], ['구분', 'label'], ['주소', 'address'], ['상세주소', 'detail'],
      ['위도', 'lat', 'number'], ['경도', 'lng', 'number'], ['담당자명', 'contactName'], ['담당자 연락처', 'contactPhone'],
      ['상태', 'gone', 'gone'], ['기타', null, 'extra']] },
    log: { title: '컨택 이력', idTitle: '이력ID', extra: true, columns: [
      ['고객사ID', 'cid'], ['주소ID', 'addressId'], ['유형', 'type'], ['날짜', 'date'], ['메모', 'memo'],
      ['기록 계정', 'by'], ['기록 시각', 'at'], ['기타', null, 'extra']] },
    cat: { title: '분류', idTitle: '분류ID', columns: [
      ['이름', 'name'], ['색상', 'color'], ['순서', 'order', 'number'], ['상태', 'gone', 'gone']] },
    folder: { title: '폴더', idTitle: '폴더ID', columns: [
      ['이름', 'name'], ['순서', 'order', 'number'], ['상태', 'gone', 'gone']] },
    route: { title: '이동 경로', idTitle: 'ID', columns: [
      ['이름', 'label'], ['출발지', 'origin', 'json'], ['경유지', 'stops', 'json'], ['저장 시각', 'savedAt'], ['상태', 'gone', 'gone']] }
  };

  // 요청이 바꿀 수 있는 항목입니다. 상태 · 병합처럼 정해진 동작으로만 바뀌는 값과 서버가 채우는 값은 넣지 않습니다.
  var FIELDS = {
    cust: ['name', 'owner', 'category', 'memo', 'manualFolderId', 'createdAt', 'deletedAt', 'status'],
    addr: ['cid', 'order', 'label', 'address', 'detail', 'lat', 'lng', 'contactName', 'contactPhone'],
    log: ['cid', 'addressId', 'type', 'date', 'memo'],
    cat: ['name', 'color', 'order'],
    folder: ['name', 'order'],
    route: ['label', 'origin', 'stops', 'savedAt']
  };
  var NUMBER_FIELDS = { order: true, lat: true, lng: true };
  var JSON_FIELDS = { origin: true, stops: true };
  // 지금 화면의 중첩 모양에서 행의 항목으로 옮기지 않는 이름(따로 처리합니다).
  var NESTED_ONLY = { id: true, addresses: true, logs: true, lat: true, lng: true };
  // 서버가 채우는 값이라 두 자료가 같은지 볼 때 제외합니다.
  var SERVER_FIELDS = { updatedAt: true, updatedBy: true, by: true, at: true };
  // 대조하지 않는 값입니다. 순서는 나중 값을 쓰고, 좌표는 주소를 따라가며, 삭제일은 상태를 따라갑니다.
  var SOFT = { order: true, lat: true, lng: true, deletedAt: true, 'x:lat': true, 'x:lng': true };
  // 화면이 글자로 다루는 항목이라, 값이 없어도 빈 글자로 돌려줍니다.
  var TEXT_DEFAULTS = {
    cust: ['name', 'memo'],
    addr: ['label', 'address', 'detail', 'contactName', 'contactPhone'],
    log: ['memo'], cat: ['name'], folder: ['name'], route: ['label']
  };

  // ── 값 다루기 ──────────────────────────────────────────────────────────────
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function isEmpty(v) { return v === undefined || v === null || v === ''; }
  function isExtra(f) { return f.length > EXTRA.length && f.slice(0, EXTRA.length) === EXTRA; }
  // 항목 순서와 무관하게 같은 값이면 같은 글자가 되게 합니다.
  function stable(v) {
    if (v === undefined || v === null) return 'null';
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (typeof v === 'object') {
      return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
        .map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v);
  }
  function eq(a, b) {
    if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b);
    return stable(a) === stable(b);
  }
  // 번호로 쓸 수 있는 값인지 봅니다. 자바스크립트 객체가 이미 가진 이름은 행 번호와 섞이므로 받지 않습니다.
  function validId(id) { return typeof id === 'string' && id.length > 0 && id.length <= 300 && !(id in {}); }
  // 항목 하나를 저장할 모양으로 맞춥니다. 값이 없으면 null 입니다.
  function normalize(field, v) {
    if (isEmpty(v)) return null;
    if (NUMBER_FIELDS[field]) { var n = Number(v); return isFinite(n) ? n : null; }
    if (JSON_FIELDS[field] || isExtra(field)) return clone(v);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function put(row, field, v) { var n = normalize(field, v); if (n === null) delete row[field]; else row[field] = n; }
  function emptyTables() { var t = {}; TABLES.forEach(function (k) { t[k] = {}; }); return t; }
  // 두 행의 내용이 같은지 볼 때 쓰는 모양입니다. 순서 · 좌표 · 소속 · 서버가 채운 값은 제외합니다.
  function comparable(row) {
    var r = {};
    Object.keys(row).forEach(function (f) { if (!SOFT[f] && !SERVER_FIELDS[f] && f !== 'cid' && !isEmpty(row[f])) r[f] = row[f]; });
    return r;
  }
  // 같은 내용인지 짧은 글자로 견주기 위한 값입니다(암호용이 아닙니다).
  function shortHash(text) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16) + '-' + (h1 >>> 0).toString(16);
  }

  // 번호 없는 이력의 번호를 내용과 「같은 내용 안에서의 순번」으로 계산합니다. 같은 자료를 다시 계산하면 같은 번호가
  // 나오므로 두 번 옮기거나 가져와도 중복되지 않고, 같은 날 같은 내용으로 두 번 남긴 이력은 서로 다른 번호가 됩니다.
  //   list 번호 없는 이력 [{ cid, addressId, type, date, memo }]
  //   used 이미 번호가 있는 이력 { 번호: 이력 }. 같은 내용이 그 번호를 쓰고 있으면 다음 순번을 씁니다. 파일 가져오기처럼
  //        이미 있는 이력과 같은 번호가 나와야 할 때는 넘기지 않습니다.
  // 서로 다른 내용이 같은 번호가 되면 한쪽이 사라질 수 있으므로 중단합니다.
  function logIds(list, used) {
    var count = {}, holder = {};
    function content(l) {
      return JSON.stringify([l.cid, l.addressId, l.type, l.date, l.memo].map(function (v) { return isEmpty(v) ? '' : typeof v === 'object' ? stable(v) : String(v); }));
    }
    Object.keys(used || {}).forEach(function (id) { holder['#' + id] = content(used[id]); });
    var taken = Object.keys(holder).length ? clone(holder) : {};
    return list.map(function (l) {
      var text = content(l), key = '#' + text, id;
      for (;;) {
        var n = own(count, key) || 0;
        count[key] = n + 1;
        id = 'log_' + shortHash(text + '#' + n);
        var held = own(holder, '#' + id);
        if (held !== undefined && held !== text) throw new Error('storage-rules-log-id');
        if (own(taken, '#' + id) === undefined) break;
      }
      holder['#' + id] = text;
      return id;
    });
  }

  // ── 자료 모양 변환 ─────────────────────────────────────────────────────────
  // 지금의 중첩 모양 → 표. 옮길 수 없는 값이 있으면 issues 에 담고, issues 를 넘기지 않았으면 중단합니다.
  function flatten(data, issues) {
    var t = emptyTables(), found = [];
    function add(table, id, row) {
      if (!validId(id)) { found.push({ kind: isEmpty(id) ? 'missing-id' : 'invalid-id', t: table, id: id }); return false; }
      if (own(t[table], id)) { found.push({ kind: 'duplicate-id', t: table, id: id }); return false; }
      t[table][id] = row;
      return true;
    }
    function fields(table, o, row) {
      Object.keys(o).forEach(function (k) {
        if (k === 'id' || ((table === 'cust') && NESTED_ONLY[k])) return;
        if (FIELDS[table].indexOf(k) !== -1 && k !== 'cid' && k !== 'order' && k !== 'status') { put(row, k, o[k]); return; }
        if (isEmpty(o[k])) return;
        if (TABS[table].extra) put(row, EXTRA + k, o[k]);
        else found.push({ kind: 'no-column', t: table, id: o.id, field: k });
      });
      return row;
    }
    function customer(c, status) {
      var row = fields('cust', c, { status: status });
      var hasPoint = false;
      (c.addresses || []).forEach(function (a, i) {
        var r = fields('addr', a, { cid: c.id, order: i });
        if (!isEmpty(r.lat)) hasPoint = true;
        add('addr', a.id, r);
      });
      // 주소에 좌표가 하나도 없는 이전 고객사만 원래 좌표를 보관합니다. 나머지는 주소에서 계산합니다.
      if (!hasPoint && !isEmpty(c.lat)) { put(row, 'x:lat', c.lat); put(row, 'x:lng', c.lng); }
      add('cust', c.id, row);
      (c.logs || []).forEach(function (l) { add('log', l.id, fields('log', l, { cid: c.id })); });
    }
    (data.customers || []).forEach(function (c) { customer(c, LIVE); });
    (data.trash || []).forEach(function (c) { customer(c, TRASH); });
    (data.categories || []).forEach(function (k, i) { add('cat', k.id, fields('cat', k, { order: i })); });
    (data.manualFolders || []).forEach(function (f, i) { add('folder', f.id, fields('folder', f, { order: i })); });
    (data.routeHistory || []).forEach(function (r) { add('route', r.id, fields('route', r, {})); });
    if (issues) found.forEach(function (x) { issues.push(x); });
    else if (found.length) throw new Error('storage-rules-flatten: ' + found[0].kind + ' ' + found[0].t);
    return t;
  }

  // 대표 좌표 - 남은 주소 가운데 좌표가 있는 첫 주소의 좌표이고, 없으면 보관해 둔 원래 좌표이며, 그것도 없으면 null 입니다.
  function representativePoint(addresses, row) {
    for (var i = 0; i < addresses.length; i++) {
      if (!isEmpty(addresses[i].lat)) return { lat: addresses[i].lat, lng: isEmpty(addresses[i].lng) ? null : addresses[i].lng };
    }
    if (row && !isEmpty(row['x:lat'])) return { lat: row['x:lat'], lng: isEmpty(row['x:lng']) ? null : row['x:lng'] };
    return { lat: null, lng: null };
  }

  function byOrder(rows) {
    // 순서가 같으면 먼저 있던 행이 앞입니다.
    return rows.map(function (r, i) { return { r: r, i: i, o: isEmpty(r.row.order) ? Infinity : r.row.order }; })
      .sort(function (a, b) { return a.o === b.o ? a.i - b.i : (a.o < b.o ? -1 : 1); })
      .map(function (x) { return x.r; });
  }
  function entries(table) { return Object.keys(table).map(function (id) { return { id: id, row: table[id] }; }); }
  function live(table) { return entries(table).filter(function (e) { return !e.row.gone; }); }

  // 표 → 지금의 중첩 모양. 이력에는 번호가 함께 나갑니다.
  function assemble(t) {
    function nested(table, id, row, skip) {
      var o = { id: id };
      TEXT_DEFAULTS[table].forEach(function (f) { o[f] = ''; });
      Object.keys(row).forEach(function (f) {
        if (skip[f] || SERVER_FIELDS[f] || f === 'x:lat' && table === 'cust' || f === 'x:lng' && table === 'cust') return;
        o[isExtra(f) ? f.slice(EXTRA.length) : f] = clone(row[f]);
      });
      return o;
    }
    var out = { customers: [], categories: [], routeHistory: [], trash: [], manualFolders: [] };
    var byCust = {};
    entries(t.cust).forEach(function (e) {
      if (e.row.status !== LIVE && e.row.status !== TRASH) return;
      var c = nested('cust', e.id, e.row, { status: true, into: true });
      c.addresses = []; c.logs = [];
      byCust[e.id] = c;
      (e.row.status === LIVE ? out.customers : out.trash).push(c);
    });
    byOrder(live(t.addr)).forEach(function (e) {
      var c = own(byCust, e.row.cid);
      if (c) c.addresses.push(nested('addr', e.id, e.row, { cid: true, order: true, gone: true }));
    });
    live(t.log).forEach(function (e) {
      var c = own(byCust, e.row.cid);
      if (c) c.logs.push(nested('log', e.id, e.row, { cid: true, gone: true }));
    });
    Object.keys(byCust).forEach(function (id) {
      var p = representativePoint(byCust[id].addresses, t.cust[id]);
      byCust[id].lat = p.lat; byCust[id].lng = p.lng;
    });
    out.trash = sortedDesc(out.trash, 'deletedAt');
    out.categories = byOrder(live(t.cat)).map(function (e) { return nested('cat', e.id, e.row, { order: true, gone: true }); });
    out.manualFolders = byOrder(live(t.folder)).map(function (e) { return nested('folder', e.id, e.row, { order: true, gone: true }); });
    out.routeHistory = sortedDesc(live(t.route).map(function (e) {
      var r = nested('route', e.id, e.row, { gone: true });
      if (r.stops === undefined) r.stops = [];
      if (r.origin === undefined) r.origin = null;
      return r;
    }), 'savedAt');
    return out;
  }
  function sortedDesc(list, field) {
    return list.map(function (v, i) { return { v: v, i: i, k: String(v[field] || '') }; })
      .sort(function (a, b) { return a.k === b.k ? a.i - b.i : (a.k > b.k ? -1 : 1); })
      .map(function (x) { return x.v; });
  }

  // 탭 한 행에 들어갈 글자입니다. 모든 칸을 글자로 저장해야 시트가 값을 다른 모양으로 바꾸지 않습니다.
  function toCells(table, id, row) {
    var cells = {}, def = TABS[table];
    cells[def.idTitle] = id;
    def.columns.forEach(function (c) {
      var title = c[0], field = c[1], kind = c[2], v = field ? row[field] : null;
      if (kind === 'extra') {
        var extra = {}, n = 0;
        Object.keys(row).sort().forEach(function (f) { if (isExtra(f)) { extra[f.slice(EXTRA.length)] = row[f]; n++; } });
        cells[title] = n ? JSON.stringify(extra) : '';
      } else if (kind === 'gone') cells[title] = row.gone ? DELETED : LIVE;
      else if (isEmpty(v)) cells[title] = '';
      else if (kind === 'json') cells[title] = JSON.stringify(v);
      else cells[title] = String(v);
    });
    return cells;
  }
  // 탭 한 행을 읽습니다. 뜻을 알 수 없는 값이면 중단합니다(깨진 자료를 정상으로 돌려주지 않습니다).
  function fromCells(table, cells) {
    var row = {}, def = TABS[table];
    def.columns.forEach(function (c) {
      var title = c[0], field = c[1], kind = c[2], s = cells[title];
      if (kind === 'gone') {
        if (s === DELETED) row.gone = true;
        else if (s !== LIVE) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        return;
      }
      if (s === '' && kind !== 'state') return;
      if (kind === 'state') {
        if ([LIVE, TRASH, MERGED, PURGED].indexOf(s) === -1) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        row[field] = s;
      } else if (kind === 'number') {
        var n = Number(s);
        if (!isFinite(n)) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        row[field] = n;
      } else if (kind === 'json') row[field] = JSON.parse(s);
      else if (kind === 'extra') {
        var extra = JSON.parse(s);
        Object.keys(extra).forEach(function (k) { if (!isEmpty(extra[k])) row[EXTRA + k] = extra[k]; });
      } else row[field] = s;
    });
    // 이력에는 상태 열이 없습니다. 고객사 번호까지 비어 있으면 영구 삭제로 비운 행입니다.
    if (table === 'log' && isEmpty(row.cid)) {
      if (Object.keys(row).length) throw new Error('storage-rules-cell: ' + def.title + ' 고객사ID');
      row.gone = true;
    }
    if (table === 'addr' && !row.gone && isEmpty(row.cid)) throw new Error('storage-rules-cell: ' + def.title + ' 고객사ID');
    return row;
  }

  // ── 변경 뽑기 ──────────────────────────────────────────────────────────────
  function contentDigest(t, cid) {
    var c = own(t.cust, cid);
    if (!c) return '';
    function kids(table, f) {
      return live(t[table]).filter(function (e) { return e.row.cid === cid; })
        .map(function (e) { return [e.id, f(e.row)]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    }
    return shortHash(stable([comparableNoStatus(c), kids('addr', comparable), kids('log', function () { return 0; })]));
  }
  function comparableNoStatus(row) { var r = comparable(row); delete r.status; return r; }

  // 직전 화면(base)과 지금 화면(cur)을 비교해 바뀐 것만 뽑습니다. 화면에 없다고 삭제로 보지 않으며,
  // intent(사용자가 실행한 동작)에 적힌 것만 삭제 · 병합 · 영구 삭제로 보냅니다.
  //   intent[번호] = { del: true } 주소 · 분류 · 폴더 · 이동 경로 삭제
  //                  { into: 고객사ID } 병합 · { purge: true } 영구 삭제
  //                  { geo: 주소 글자 } 좌표를 그 주소로 다시 구했음(주소가 바뀌었는데 좌표 값이 같을 때 필요합니다)
  // odd 는 실행하지 않았는데 없어진 자료의 수입니다. 0 이 아니면 기기 자료의 손상으로 봅니다.
  function diff(base, cur, intent) {
    var ops = [], odd = 0;
    intent = intent || {};
    var want = function (id) { return own(intent, id) || {}; };
    var orders = { addr: orderChanges(base.addr, cur.addr), cat: orderChanges(base.cat, cur.cat), folder: orderChanges(base.folder, cur.folder) };

    TABLES.forEach(function (z) {
      Object.keys(cur[z]).forEach(function (id) {
        var b = own(base[z], id), c = cur[z][id];
        if (c.gone) return;
        if (!b || b.gone) { ops.push({ t: z, k: 'add', id: id, row: stripServer(c) }); return; }
        var set = {}, names = {};
        Object.keys(b).concat(Object.keys(c)).forEach(function (f) { names[f] = true; });
        Object.keys(names).forEach(function (f) {
          if (SERVER_FIELDS[f] || f === 'order' || f === 'into' || f === 'gone') return;
          if (!eq(b[f], c[f])) set[f] = [isEmpty(b[f]) ? null : b[f], isEmpty(c[f]) ? null : c[f]];
        });
        // 보관해 둔 원래 좌표는 서버가 버립니다. 화면이 새로 만들어 보내지 않습니다.
        delete set['x:lat']; delete set['x:lng'];
        var op = { t: z, k: 'set', id: id, set: set };
        if (z === 'addr') pointChange(op, b, c, want(id).geo);
        if (orders[z] && orders[z][id] !== undefined) set.order = [isEmpty(b.order) ? null : b.order, orders[z][id]];
        if (!Object.keys(set).length) return;
        if (c.cid) op.cid = c.cid;
        if (z === 'cust' && set.status && set.status[1] === TRASH) op.seen = contentDigest(base, id);
        ops.push(op);
      });
      Object.keys(base[z]).forEach(function (id) {
        var b = base[z][id], w = want(id);
        if (own(cur[z], id) || b.gone) return;
        if (z === 'cust') {
          if (b.status !== LIVE && b.status !== TRASH) return;
          if (w.into) ops.push({ t: z, k: 'merge', id: id, into: w.into, expect: comparable(b) });
          else if (w.purge) ops.push({ t: z, k: 'purge', id: id, seen: contentDigest(base, id) });
          else odd++;
          return;
        }
        // 고객사와 함께 없어진 주소와 이력은 그 고객사의 병합 · 영구 삭제가 처리합니다.
        if ((z === 'addr' || z === 'log') && !own(cur.cust, b.cid)) return;
        if (z === 'log') { odd++; return; } // 이력은 지우는 기능이 없습니다.
        if (w.del) { ops.push(b.cid ? { t: z, k: 'del', id: id, expect: comparable(b), cid: b.cid } : { t: z, k: 'del', id: id, expect: comparable(b) }); return; }
        if (z === 'route' && routeReplaced(base, cur, b)) return;
        odd++;
      });
    });
    return { ops: ops, odd: odd };
  }
  function stripServer(row) {
    var r = clone(row);
    Object.keys(SERVER_FIELDS).forEach(function (f) { delete r[f]; });
    delete r.gone; delete r.into;
    return r;
  }
  // 새 경로를 저장하면서 같은 이름의 경로나 10건을 넘은 경로가 빠진 것은 서버가 정리하는 것이라 손상이 아닙니다.
  function routeReplaced(base, cur, gone) {
    var fresh = Object.keys(cur.route).filter(function (id) { return !own(base.route, id); });
    if (!fresh.length) return false;
    return fresh.some(function (id) { return cur.route[id].label === gone.label; }) || Object.keys(cur.route).length >= ROUTE_LIMIT;
  }
  function pointChange(op, b, c, geo) {
    var set = op.set, moved = !!set.address;
    var has = !isEmpty(c.lat) && !isEmpty(c.lng), changed = !!(set.lat || set.lng);
    delete set.lat; delete set.lng;
    if (!has) return; // 좌표를 구하지 못한 것은 보내지 않습니다. 주소가 그대로면 기존 좌표를 유지하고, 바뀌었으면 서버가 비웁니다.
    if (moved ? (changed || geo === c.address) : changed) {
      set.lat = [isEmpty(b.lat) ? null : b.lat, c.lat];
      set.lng = [isEmpty(b.lng) ? null : b.lng, c.lng];
      op.geo = isEmpty(geo) ? (c.address || '') : geo;
    }
  }
  // 순서를 실제로 바꾼 묶음만 { 번호: 새 순서 } 로 돌려줍니다. 앞의 것이 지워져 당겨진 것은 바뀐 것으로 보지 않습니다.
  function orderChanges(base, cur) {
    var groups = {}, out = {};
    byOrder(live(cur)).forEach(function (e) { var p = '#' + (e.row.cid || ''); (groups[p] = groups[p] || []).push(e); });
    Object.keys(groups).forEach(function (p) {
      var list = groups[p];
      var known = list.filter(function (e) { var b = own(base, e.id); return b && !b.gone && '#' + (b.cid || '') === p; });
      var before = byOrder(known.map(function (e) { return { id: e.id, row: base[e.id] }; }));
      var same = known.every(function (e, i) { return before[i].id === e.id && list[i].id === e.id; });
      list.forEach(function (e, i) {
        var b = own(base, e.id);
        if (b && !b.gone && (!same || '#' + (b.cid || '') !== p)) out[e.id] = i;
      });
    });
    return out;
  }

  // ── 묶음 ───────────────────────────────────────────────────────────────────
  // 함께 처리해야 하는 변경을 묶습니다: 병합 · 분리로 이어진 고객사, 새 고객사에 딸린 주소와 이력, 상태를 바꾸는 고객사의 변경.
  // 화면이 보낸 표시를 쓰지 않고 변경 내용만으로 정하므로 서버와 화면이 같은 결과를 냅니다.
  function buildGroups(ops) {
    var parent = {}, linked = {};
    function find(x) { var k = '#' + x; while (parent[k] !== undefined && parent[k] !== k) k = parent[k]; return k; }
    function join(a, b) { var x = find(a), y = find(b); if (x !== y) parent[x] = y; linked['#' + a] = linked['#' + b] = true; }
    ops.forEach(function (o) {
      if (o.k === 'merge') join(o.id, o.into);
      if (o.set && o.set.cid) join(o.set.cid[0] || o.set.cid[1], o.set.cid[1]);
      if (o.t === 'cust' && (o.k === 'add' || o.k === 'purge' || (o.set && o.set.status))) linked['#' + o.id] = true;
    });
    var groups = [], byKey = {};
    ops.forEach(function (o, i) {
      var c = o.t === 'cust' ? o.id : (o.t === 'addr' || o.t === 'log') ? (o.cid || (o.row && o.row.cid)) : null;
      var key = c && linked['#' + c] ? 'group' + find(c) : 'single' + i;
      var g = own(byKey, key);
      if (!g) { g = byKey[key] = { ops: [], index: [], customers: [] }; groups.push(g); }
      g.ops.push(o); g.index.push(i);
      [c, o.into, o.set && o.set.cid && o.set.cid[0]].forEach(function (x) { if (x && g.customers.indexOf(x) === -1) g.customers.push(x); });
    });
    return groups;
  }

  // ── 묶음 적용과 충돌 판정 ──────────────────────────────────────────────────
  // 병합된 고객사면 합쳐진 고객사를 따라갑니다.
  function finalCustomer(t, cid) {
    var seen = {};
    for (;;) {
      var r = own(t.cust, cid);
      if (!r || r.status !== MERGED || seen['#' + cid]) return cid;
      seen['#' + cid] = true; cid = r.into;
    }
  }
  function opRank(o) {
    if (o.t === 'cust' && o.k === 'add') return 0;
    if (o.t === 'cust' && o.set && o.set.status) return o.set.status[1] === TRASH ? 5 : 1;
    return { add: 2, set: 3, del: 4, merge: 4.5, purge: 6 }[o.k];
  }
  function isLiveRow(table, id) { var r = own(table, id); return !!r && !r.gone; }

  // 묶음 하나를 표 w 에 적용합니다. 어긋난 항목이 있으면 그 목록을 돌려주며, 이때 w 는 일부만 바뀌어 있으므로 쓰지 않습니다.
  //   options.force   화면에서 사용자가 내 값을 고른 뒤 다시 적용할 때만 씁니다. 서버는 쓰지 않습니다.
  //   options.events  적용한 변경 목록을 받을 배열 · options.notices 저장하면서 바꾼 것을 알릴 배열
  //   options.purged  영구 삭제로 비운 번호를 받을 { cust: [], addr: [], log: [] }
  function applyGroup(w, ops, options) {
    options = options || {};
    var force = !!options.force, events = options.events || [], notices = options.notices || [], bad = [];
    function statusOf(c) { var r = own(w.cust, c); return r ? r.status : null; }
    function no(o, reason, can, more) {
      var x = { t: o.t, id: o.id, k: o.k, reason: reason, can: !!can };
      Object.keys(more || {}).forEach(function (k) { x[k] = more[k]; });
      bad.push(x);
    }
    function custNow(c) { var r = own(w.cust, c); return r ? publicRow('cust', r) : null; }
    function change(t, id, f, to, forced) {
      var r = w[t][id], prev = isEmpty(r[f]) ? null : r[f];
      if (eq(prev, to)) return;
      if (isEmpty(to)) delete r[f]; else r[f] = clone(to);
      events.push({ t: t, id: id, f: f, prev: prev, to: isEmpty(to) ? null : to, force: !!forced });
    }
    function revive(c) { change('cust', c, 'status', LIVE, true); delete w.cust[c].deletedAt; }
    // 주소가 바뀌거나 빠지면 보관해 둔 원래 좌표를 버립니다. 없는 위치에 핀이 표시되지 않게 합니다.
    function dropOldPoint(c) { var r = own(w.cust, c); if (r) { delete r['x:lat']; delete r['x:lng']; } }
    var trashing = {}, adding = {}, seenNow = {};
    ops.forEach(function (o) {
      if (o.t !== 'cust') return;
      if (o.k === 'add') adding['#' + o.id] = true;
      if (o.set && o.set.status && o.set.status[1] === TRASH) trashing['#' + o.id] = true;
      if (o.seen !== undefined) seenNow['#' + o.id] = contentDigest(w, o.id);
    });
    // 휴지통에 있는 고객사를 고쳐도 되는지 봅니다. 같은 묶음에서 내가 휴지통으로 보내는 중이면 허용합니다.
    function writable(o, c) {
      var s = statusOf(c);
      if (s === LIVE) return true;
      if (s === TRASH && (trashing['#' + c] || adding['#' + c])) return true;
      if (s === TRASH && force) { revive(c); return true; }
      if (s === TRASH) no(o, 'in-trash', true, { cid: c, current: custNow(c) });
      else no(o, 'no-customer', false, { cid: c, current: custNow(c) });
      return false;
    }

    ops.map(function (o, i) { return { o: o, i: i }; })
      .sort(function (a, b) { return opRank(a.o) - opRank(b.o) || a.i - b.i; })
      .forEach(function (x) {
        var o = x.o, r = own(w[o.t], o.id);
        if (o.k === 'add') return applyAdd(o, r);
        if (o.k === 'set') return applySet(o, r);
        if (o.k === 'del') return applyDel(o, r);
        if (o.k === 'merge') return applyMerge(o, r);
        return applyPurge(o, r);
      });
    return bad;

    function applyAdd(o, r) {
      var row = {};
      Object.keys(o.row).forEach(function (f) { put(row, f, o.row[f]); });
      if (o.t === 'cust' && !row.status) row.status = LIVE;
      if (o.t === 'addr' || o.t === 'log') {
        var asked = row.cid;
        row.cid = finalCustomer(w, asked);
        if (o.t === 'log' && statusOf(row.cid) === TRASH) {
          if (!trashing['#' + row.cid] && !adding['#' + row.cid]) notices.push({ kind: 'log-in-trash', t: o.t, id: o.id, cid: row.cid });
        } else if (!writable(o, row.cid)) return;
        if (row.cid !== asked) {
          notices.push({ kind: 'moved-to-merged', t: o.t, id: o.id, cid: row.cid, from: asked });
          if (o.t === 'addr') row.order = 1000000 + (row.order || 0); // 이전 고객사에서의 순서이므로 쓰지 않고 뒤에 둡니다.
        }
      }
      if (r && r.gone) { no(o, 'deleted', false, { current: null }); return; }
      if (r) {
        if (r.cid !== row.cid || !eq(comparable(r), comparable(row))) no(o, 'exists', false, { current: publicRow(o.t, r) });
        return;
      }
      w[o.t][o.id] = row;
      events.push({ t: o.t, id: o.id, add: row });
    }

    function applySet(o, r) {
      var names = Object.keys(o.set), soft = names.every(function (f) { return SOFT[f]; });
      if (!r || r.gone) { if (!soft) no(o, 'deleted', false, { current: null }); return; }
      if (o.t === 'cust') {
        if (r.status === MERGED || r.status === PURGED) {
          if (!soft) no(o, r.status === MERGED ? 'merged' : 'purged', false, { current: publicRow('cust', r) });
          return;
        }
        if (r.status === TRASH && !o.set.status) { if (soft) return; if (!writable(o, o.id)) return; }
      }
      if (o.t === 'addr') {
        var at = finalCustomer(w, r.cid);
        if (soft && statusOf(at) !== LIVE) return;
        // 분리 · 병합으로 옮기는 주소도 원래 고객사를 고치는 것이므로 같은 확인을 거칩니다.
        if (!o.set.cid || statusOf(at) === TRASH) { if (!writable(o, at)) return; }
      }
      var ok = true;
      names.forEach(function (f) {
        var from = o.set[f][0], to = o.set[f][1], now = isEmpty(r[f]) ? null : r[f];
        if (SOFT[f] || eq(now, from) || eq(now, to)) return;
        if (f === 'cid') {
          if (now === finalCustomer(w, to) || now === finalCustomer(w, from)) return;
          no(o, 'moved', false, { field: f, current: now, mine: to }); ok = false; return;
        }
        if (force) return;
        no(o, 'different', true, { field: f, current: clone(now), mine: clone(to) }); ok = false;
      });
      if (!ok) return;

      if (o.t === 'cust' && o.set.status && o.set.status[1] === TRASH && r.status === LIVE && seenNow['#' + o.id] !== o.seen) {
        notices.push({ kind: 'changed-by-other', t: 'cust', id: o.id });
      }
      if (o.set.address && !eq(r.address, o.set.address[1])) {
        change(o.t, o.id, 'address', o.set.address[1], force);
        change(o.t, o.id, 'lat', null, force); change(o.t, o.id, 'lng', null, force);
        dropOldPoint(r.cid);
      }
      names.forEach(function (f) {
        var to = o.set[f][1];
        if (f === 'address' || f === 'x:lat' || f === 'x:lng') return;
        if (o.t === 'addr' && (f === 'lat' || f === 'lng')) {
          // 그 좌표를 구한 주소가 지금 주소와 같을 때만 저장합니다.
          if (!isEmpty(to) && eq(o.geo, r.address)) { change(o.t, o.id, f, to, force); dropOldPoint(r.cid); }
          return;
        }
        if (f === 'cid') {
          to = finalCustomer(w, to);
          var s = statusOf(to);
          if (s !== LIVE && s !== TRASH) { no(o, 'no-customer', false, { cid: to, current: custNow(to) }); return; }
          if (r.cid === to) return;
          if (o.t === 'addr') dropOldPoint(r.cid);
          change(o.t, o.id, 'cid', to, force);
          return;
        }
        change(o.t, o.id, f, to, force);
      });
      if (o.t === 'cust' && r.status === LIVE) delete r.deletedAt;
      // 주소를 옮기면 그 주소의 이력도 함께 옮깁니다. 상대가 방금 남긴 이력이 원래 고객사에 남지 않게 합니다.
      if (o.t === 'addr' && o.set.cid) {
        entries(w.log).forEach(function (e) { if (!e.row.gone && e.row.addressId === o.id) change('log', e.id, 'cid', r.cid, force); });
      }
    }

    function applyDel(o, r) {
      if (!r || r.gone) return; // 이미 없으므로 뜻이 이루어졌습니다.
      if (o.t === 'cat' && o.id === UNCATEGORIZED_ID) { no(o, 'protected', false, { current: publicRow(o.t, r) }); return; }
      if (o.t === 'addr' && !writable(o, finalCustomer(w, r.cid))) return;
      if (!force && !eq(comparable(r), comparable(o.expect))) { no(o, 'different', true, { current: publicRow(o.t, r) }); return; }
      if (o.t === 'addr') dropOldPoint(r.cid);
      events.push({ t: o.t, id: o.id, del: clone(r) });
      w[o.t][o.id] = goneRow(r);
    }

    function applyMerge(o, r) {
      if (r && r.status === MERGED) {
        if (finalCustomer(w, o.id) !== finalCustomer(w, o.into)) no(o, 'merged', false, { current: publicRow('cust', r) });
        return; // 같은 곳으로 이미 합쳐졌습니다.
      }
      var to = finalCustomer(w, o.into);
      if (!r || r.status === PURGED) { no(o, 'no-customer', false, { cid: o.id, current: custNow(o.id) }); return; }
      if (to === o.id) { no(o, 'merged', false, { cid: o.into, current: custNow(o.into) }); return; }
      if (!writable(o, o.id) || !writable(o, to)) return;
      if (!force && !eq(comparable(r), comparable(o.expect))) { no(o, 'different', true, { current: publicRow('cust', r) }); return; }
      ['addr', 'log'].forEach(function (z) {
        entries(w[z]).forEach(function (e) {
          if (e.row.gone || e.row.cid !== o.id) return;
          change(z, e.id, 'cid', to, force);
          if (z === 'addr') e.row.order = 1000000 + (e.row.order || 0); // 합쳐진 고객사의 주소 뒤에 둡니다.
        });
      });
      events.push({ t: 'cust', id: o.id, merge: to, prev: clone(r) });
      r.status = MERGED; r.into = to;
    }

    function applyPurge(o, r) {
      if (!r || r.status === PURGED) return;
      if (r.status !== TRASH) { no(o, 'not-in-trash', false, { current: publicRow('cust', r) }); return; }
      if (!force && seenNow['#' + o.id] !== o.seen) { no(o, 'different', true, { current: publicRow('cust', r) }); return; }
      var ids = {}, kids = [];
      Object.keys(w.cust).forEach(function (c) { if (c === o.id || (w.cust[c].status === MERGED && finalCustomer(w, c) === o.id)) ids['#' + c] = c; });
      ['addr', 'log'].forEach(function (z) {
        entries(w[z]).forEach(function (e) {
          if (!own(ids, '#' + e.row.cid)) return;
          if (!e.row.gone) kids.push(e.id);
          w[z][e.id] = z === 'addr' ? goneRow(e.row) : { gone: true };
          if (options.purged) options.purged[z].push(e.id);
        });
      });
      Object.keys(ids).forEach(function (k) {
        w.cust[ids[k]] = { status: PURGED };
        if (options.purged) options.purged.cust.push(ids[k]);
      });
      events.push({ t: 'cust', id: o.id, purge: kids });
    }
  }
  function goneRow(r) { return r.cid ? { gone: true, cid: r.cid } : { gone: true }; }
  // 충돌 응답에 싣는 서버의 현재 값입니다.
  function publicRow(table, row) {
    var r = clone(row);
    Object.keys(SERVER_FIELDS).forEach(function (f) { delete r[f]; });
    return r;
  }

  // ── 요청 하나 처리 ─────────────────────────────────────────────────────────
  // 변경 전체를 표의 사본에 적용합니다. 충돌이 하나라도 있으면 conflicts 에 담으며, 부르는 쪽은 아무것도 저장하지 않습니다.
  //   context = { email, now } 기록 계정과 시각
  function applyRequest(tables, ops, context) {
    var groups = buildGroups(ops), good = [], conflicts = [], w, notices, purged;
    function reset() { w = clone(tables); notices = []; purged = { cust: [], addr: [], log: [] }; }
    function run(g) { return applyGroup(w, g.ops, { notices: notices, purged: purged }); }
    reset();
    groups.forEach(function (g) {
      var bad = run(g);
      if (!bad.length) { good.push(g); return; }
      conflicts.push({ ops: g.index, customers: g.customers, items: bad });
      // 어긋난 묶음이 남긴 일부 변경이 다음 묶음의 판정에 섞이지 않게 처음부터 다시 적용합니다.
      reset(); good.forEach(run);
    });
    tidy(tables, w, notices);
    stampRows(tables, w, context || {});
    return { tables: w, conflicts: conflicts, notices: notices, purged: purged };
  }

  // 요청을 적용한 뒤 서버가 맞추는 것: 없어진 분류와 폴더, 이동 경로 10건, 순서 번호
  function tidy(before, w, notices) {
    function wasLive(z, id) { return isLiveRow(before[z], id); }
    Object.keys(w.cust).forEach(function (id) {
      var c = w.cust[id], b = own(before.cust, id);
      if (c.status !== LIVE) return;
      [['cat', 'category', 'category-missing', UNCATEGORIZED_ID], ['folder', 'manualFolderId', 'folder-missing', null]].forEach(function (x) {
        var z = x[0], f = x[1], v = c[f];
        if (isEmpty(v) || v === x[3] || isLiveRow(w[z], v)) return;
        // 이번 요청과 관계없이 전부터 어긋나 있던 값은 건드리지 않습니다.
        if (b && b.status === LIVE && eq(b[f], v) && !wasLive(z, v)) return;
        if (x[3] === null) delete c[f]; else c[f] = x[3];
        notices.push({ kind: x[2], t: 'cust', id: id, from: v, to: x[3] });
      });
    });

    var fresh = Object.keys(w.route).filter(function (id) { return isLiveRow(w.route, id) && !wasLive('route', id); });
    if (fresh.length) {
      fresh.forEach(function (id) {
        if (w.route[id].gone) return;
        live(w.route).forEach(function (e) { if (e.id !== id && eq(e.row.label, w.route[id].label)) w.route[e.id] = goneRow(e.row); });
      });
      sortedDesc(live(w.route).map(function (e) { return { id: e.id, savedAt: e.row.savedAt }; }), 'savedAt').slice(ROUTE_LIMIT)
        .forEach(function (e) { w.route[e.id] = goneRow(w.route[e.id]); });
    }

    // 바뀐 묶음만 0 부터 다시 매깁니다. 화면은 목록의 위치를 순서로 쓰므로 서버의 순서도 빈 번호가 없어야 합니다.
    ['addr', 'cat', 'folder'].forEach(function (z) {
      var touched = {}, any = false, groups = {};
      function key(r) { return '#' + (r.cid || ''); }
      Object.keys(w[z]).forEach(function (id) {
        var a = w[z][id], b = own(before[z], id);
        if (b && b.order === a.order && b.cid === a.cid && !b.gone === !a.gone) return;
        touched[key(a)] = any = true;
        if (b) touched[key(b)] = true;
      });
      if (!any) return;
      live(w[z]).forEach(function (e) { var k = key(e.row); if (touched[k]) (groups[k] = groups[k] || []).push(e); });
      Object.keys(groups).forEach(function (k) { byOrder(groups[k]).forEach(function (e, i) { e.row.order = i; }); });
    });
  }

  // 기록 계정 · 기록 시각 · 수정 시각 · 수정 계정을 채웁니다.
  function stampRows(before, w, context) {
    var touched = {};
    Object.keys(w.log).forEach(function (id) {
      var r = w.log[id];
      if (!r.gone && !own(before.log, id)) { put(r, 'by', context.email); put(r, 'at', context.now); }
    });
    ['cust', 'addr'].forEach(function (z) {
      Object.keys(w[z]).forEach(function (id) {
        var b = own(before[z], id);
        if (b && stable(b) === stable(w[z][id])) return;
        touched['#' + (z === 'cust' ? id : w[z][id].cid)] = true;
        if (z === 'addr' && b) touched['#' + b.cid] = true;
      });
    });
    Object.keys(w.cust).forEach(function (id) {
      if (touched['#' + id]) { put(w.cust[id], 'updatedAt', context.now); put(w.cust[id], 'updatedBy', context.email); }
    });
  }

  // ── 요청 내용 확인 ─────────────────────────────────────────────────────────
  // 서버가 받은 변경 목록이 정해진 모양인지 봅니다. 다시 보내도 결과가 같은 잘못이므로, 어긋나면 그 까닭을 돌려줍니다.
  function checkOps(ops) {
    if (!Array.isArray(ops)) return 'ops';
    for (var i = 0; i < ops.length; i++) { var e = checkOp(ops[i]); if (e) return i + ':' + e; }
    return null;
  }
  function plain(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function checkOp(o) {
    if (!plain(o)) return 'op';
    if (TABLES.indexOf(o.t) === -1) return 'table';
    if (!validId(o.id)) return 'id';
    if (o.cid !== undefined && !validId(o.cid)) return 'cid';
    function field(f) { return FIELDS[o.t].indexOf(f) !== -1 || (TABS[o.t].extra && isExtra(f)); }
    function value(f, v) {
      if (isEmpty(v)) return f !== 'cid' && f !== 'status';
      if (f === 'status') return v === LIVE || v === TRASH;
      if (f === 'cid') return validId(v);
      if (NUMBER_FIELDS[f]) return typeof v === 'number' && isFinite(v);
      if (JSON_FIELDS[f] || isExtra(f)) return true;
      return typeof v === 'string';
    }
    var f, names;
    if (o.k === 'add') {
      if (!plain(o.row)) return 'row';
      names = Object.keys(o.row);
      for (var i = 0; i < names.length; i++) {
        f = names[i];
        if (!field(f)) return 'field ' + f;
        if (!value(f, o.row[f])) return 'value ' + f;
      }
      if ((o.t === 'addr' || o.t === 'log') && !validId(o.row.cid)) return 'row cid';
      return null;
    }
    if (o.k === 'set') {
      if (o.t === 'route' || !plain(o.set) || !Object.keys(o.set).length) return 'set';
      names = Object.keys(o.set);
      for (var j = 0; j < names.length; j++) {
        f = names[j];
        if (!field(f)) return 'field ' + f;
        if (!Array.isArray(o.set[f]) || o.set[f].length !== 2 || !value(f, o.set[f][1])) return 'value ' + f;
      }
      if (!o.set.lat !== !o.set.lng) return 'point';
      if (o.set.cid && !validId(o.set.cid[0])) return 'value cid';
      return null;
    }
    if (o.k === 'del') return o.t !== 'cust' && o.t !== 'log' && plain(o.expect) ? null : 'del';
    if (o.k === 'merge') return o.t === 'cust' && validId(o.into) && o.into !== o.id && plain(o.expect) ? null : 'merge';
    if (o.k === 'purge') return o.t === 'cust' && typeof o.seen === 'string' ? null : 'purge';
    return 'kind';
  }

  return {
    LIVE: LIVE, TRASH: TRASH, MERGED: MERGED, PURGED: PURGED, DELETED: DELETED,
    UNCATEGORIZED_ID: UNCATEGORIZED_ID, CELL_LIMIT: CELL_LIMIT, ROUTE_LIMIT: ROUTE_LIMIT,
    TABLES: TABLES, TABS: TABS,
    emptyTables: emptyTables, clone: clone, eq: eq, isEmpty: isEmpty, validId: validId, shortHash: shortHash, logIds: logIds,
    flatten: flatten, assemble: assemble, representativePoint: representativePoint,
    toCells: toCells, fromCells: fromCells,
    diff: diff, buildGroups: buildGroups, applyGroup: applyGroup, applyRequest: applyRequest,
    checkOps: checkOps, contentDigest: contentDigest, finalCustomer: finalCustomer
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StorageRules;
// ==== 저장 규칙 끝 ====
