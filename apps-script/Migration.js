/**
 * 이전 도구 - 「데이터」 탭의 자료를 종류별 탭으로 옮기고, 필요하면 다시 이전 방식으로 되돌립니다.
 *
 * Apps Script 편집기에서 사람이 함수를 골라 실행합니다. 웹 요청으로는 부를 수 없습니다(route_ 의 액션에 없습니다).
 *   이전      checkPermissions → prepareTabs → inspectData → setModeMoving → migrateData → setModeNew
 *   이전 취소  cancelMigration
 *   역변환    setModeMoving → reverseMigration → setModeOld
 *   되돌리기 중단(새 방식으로 복귀)  setModeMoving → setModeNew
 *
 * - 역변환을 시작한 뒤에는 「데이터 (전환 전)」 탭을 삭제하지 않습니다. 삭제하면 역변환을 이어서 할 수 없습니다.
 *   다시 전환할 때는 「이전 방식」으로 돌아간 뒤에 이 탭과 새 탭 8개를 정리하고 prepareTabs 부터 실행합니다.
 * - 모든 함수는 저장과 같은 잠금 안에서 동작합니다.
 * - 실행 기록과 반환값에는 건수와 순번만 남깁니다. 이름 · 주소 · 연락처 · 메모는 「이전 확인 목록」 탭에만 적습니다.
 * - 어디까지 진행했는지는 스크립트 속성 STORAGE_MIGRATION 에 적습니다.
 *     migrated  이전의 대조를 통과한 때의 「데이터」 탭(source)과 새 탭(tabs)의 해시
 *     usedNew   그 뒤 「새 방식」을 쓴 적이 있음 · writing 이전을 쓰다가 끝나지 않음
 *     reversing 역변환이 끝나지 않음. source 는 처음 시작할 때의 「데이터」 탭 해시이고, 「새 방식」으로 돌아가도 남습니다
 *     reversed  역변환의 대조를 통과한 때의 「데이터」 탭(data)과 새 탭(tabs)의 해시 · source 는 reversing 에서 옮긴 값
 *               done 은 그 뒤 「이전 방식」으로 바꾸어 되돌리기를 마쳤음
 * - 최신 자료가 어느 탭에 있는지와 그때 할 수 있는 일은 judge_ 한곳에서 판정합니다.
 */
var MIGRATION_PROPERTY_ = 'STORAGE_MIGRATION';
var DATA_TAB_ = '데이터', BACKUP_TAB_ = '데이터 (전환 전)', CHECK_TAB_ = '이전 확인 목록';
var CHECK_TITLES_ = ['종류', '위치', '고객사명', '내용', '처리 방법', '처리', '고객사ID'];
var KIND_BOTH_ = '목록과 휴지통에 모두 있는 고객사', PICK_LIST_ = '목록', PICK_TRASH_ = '휴지통';
var TRASH_KEEP_ = 200; // 이전 화면이 휴지통에 두는 최대 건수입니다.
// 최신 자료가 있는 곳입니다.
var AT_DATA_ = '「데이터」 탭', AT_NEW_ = '새 탭', AT_BOTH_ = '양쪽이 같음', AT_OTHER_ = '새 탭이 아님';
var GROUPS_ = { customers: '목록', trash: '휴지통', categories: '분류', manualFolders: '폴더', routeHistory: '이동 경로' };

// ── 편집기에서 실행하는 함수 ─────────────────────────────────────────────────

// 자료를 바꾸지 않고 이 서버가 쓰는 권한을 모두 부릅니다. 배포하기 전에 실행해 권한 승인을 마칩니다.
function checkPermissions() {
  return runTool_('권한 확인', function () {
    var ss = openSpreadsheet_(), first = ss.getSheets()[0];
    first.getDataRange().getValues();
    properties_().getProperty(MIGRATION_PROPERTY_);
    CacheService.getScriptCache().get('permission-check');
    Sheets.Spreadsheets.get(ss.getId(), { fields: 'sheets.properties(sheetId,title)' });
    readRanges_(ss.getId(), ["'" + first.getName().replace(/'/g, "''") + "'!A1:A1"]);
    var code = UrlFetchApp.fetch(TOKENINFO_URL + 'permission-check', { muteHttpExceptions: true }).getResponseCode();
    return { '시트 읽기': '정상', '구글 시트 API': '정상', '외부 요청': code > 0 ? '정상' : '응답 없음' };
  });
}

// 새 탭 8개를 만듭니다. 저장 형식은 「이전 방식」으로 시작하므로 앱의 동작은 그대로입니다.
function prepareTabs() {
  return runTool_('새 탭 만들기', function () {
    var rec = readRecord_();
    // 새 방식으로 저장한 자료를 되돌리지 않은 채 탭만 새로 만들면 낡은 「데이터」 탭으로 앱이 열립니다.
    if (rec.usedNew && !(rec.reversed && rec.reversed.done)) throw stop_('「새 방식」을 쓴 뒤 역변환을 마치지 않았습니다.');
    var titles = newTabTitles_();
    openSpreadsheet_().getSheets().forEach(function (s) { if (titles.indexOf(s.getName()) !== -1) throw stop_('「' + s.getName() + '」 탭이 이미 있습니다.'); });
    makeStorageTabs_();
    writeRecord_({});
    return { '만든 탭': titles.length };
  });
}

// 「데이터」 탭을 읽어 처리가 필요한 것을 「이전 확인 목록」 탭에 적습니다. 「데이터」 탭은 바꾸지 않습니다.
function inspectData() {
  return runTool_('점검', function () {
    var ss = openSpreadsheet_(), id = ss.getId();
    if (readStorageInfo_(ss).mode === MODE_NEW_) throw stop_('저장 형식이 「새 방식」입니다. 「데이터」 탭은 전환 전 자료이므로 점검하지 않습니다.');
    var tabs = readTabs_(id, [DATA_TAB_, CHECK_TAB_, BACKUP_TAB_]), picks = readPicks_(tabs[CHECK_TAB_]);
    var plan = planMigration_(parseOldData_(tabs[DATA_TAB_]), picks);
    if (tabs[BACKUP_TAB_]) plan.findings.unshift(backupFinding_(readRecord_()));
    writeCheckTab_(id, tabs[CHECK_TAB_], plan.findings, picks);
    return Object.assign(summary_(plan), { '확인이 필요한 것': plan.findings.filter(function (f) { return f.blocks; }).length });
  });
}

// 저장을 모두 막습니다. 앱과 문자발송의 조회도 이 동안에는 되지 않습니다.
function setModeMoving() {
  return runTool_('「이전 중」으로 바꾸기', function () {
    changeStorageMode_(MODE_MOVING_);
    return { '저장 형식': MODE_MOVING_, '확인 중인 요청': hasPending_() ? '남음' : '없음', '저장 중단': isHalted_() ? '남음' : '없음' };
  });
}

// 「데이터」 탭의 자료를 새 탭으로 옮기고 전체를 대조합니다. 저장 형식은 「이전 중」으로 남깁니다.
function migrateData() {
  return runTool_('이전', function () {
    var id = openSpreadsheet_().getId(), store = readStore_(id, true), rec = readRecord_();
    requireMode_(store, [MODE_MOVING_]);
    requireSettled_();
    var tabs = readTabs_(id, [DATA_TAB_, CHECK_TAB_, BACKUP_TAB_]), now = judge_(rec, store, tabs);
    if (filledRows_(store, true)) throw stop_('새 탭에 이미 자료가 있습니다.' + (now.cancel ? guide_(now) : ' 이전을 다시 하려면 cancelMigration 을 먼저 실행하십시오.'));
    if (now.at === AT_NEW_ || rec.reversing) throw stop_('역변환을 마치지 않아 「데이터」 탭이 낡은 자료일 수 있습니다.' + guide_(now));
    if (tabs[BACKUP_TAB_]) throw stop_('앞의 되돌리기에서 남은 「' + BACKUP_TAB_ + '」 탭이 있어 옮기지 않았습니다. 이 탭의 이름을 바꾸거나 탭을 삭제한 뒤 다시 실행하십시오.');
    var data = parseOldData_(tabs[DATA_TAB_]), source = tabDigest_(tabs[DATA_TAB_].values);
    var plan = planMigration_(data, readPicks_(tabs[CHECK_TAB_]));
    var blocks = plan.findings.filter(function (f) { return f.blocks; });
    if (blocks.length) throw stop_('처리가 필요한 자료가 있어 옮기지 않았습니다(' + countText_(countBy_(blocks)) + '). inspectData 를 실행한 뒤 「' + CHECK_TAB_ + '」 탭을 확인하십시오.');

    // 여기까지 왔으면 최신 자료는 「데이터」 탭에 있고 새 탭은 비어 있으므로, 앞의 기록은 필요하지 않습니다.
    writeRecord_({ writing: true });
    var result, tabsDigest, failure = null;
    try {
      Sheets.Spreadsheets.batchUpdate({ requests: fillRequests_(store, plan.tables) }, id);
    } catch (err) { failure = '새 탭에 쓰지 못했습니다(' + errorKind_(err) + ').'; }
    if (!failure) {
      try {
        var fresh = readStore_(id, true);
        parseStoreTables_(fresh);
        result = compareMoved_(data, StorageRules.assemble(fresh.tables), plan.allowed);
        tabsDigest = storeDigest_(fresh);
        if (result.differences.length) failure = '옮긴 자료가 「데이터」 탭과 다릅니다(' + result.differences.length + '건: ' + result.differences.slice(0, 10).join(', ') + ').';
      } catch (err2) { failure = '옮긴 자료를 다시 읽어 대조하지 못했습니다(' + errorKind_(err2) + ').'; }
    }
    if (failure) {
      var cleared = false;
      try { cleared = clearDataTabs_(id); } catch (err3) { logKind_('clear', err3); }
      if (!cleared) throw stop_(failure + ' 새 탭을 비우지도 못했습니다. cancelMigration 을 실행하십시오.');
      writeRecord_(rec);
      throw stop_(failure + ' 새 탭을 다시 비웠습니다.');
    }
    writeRecord_({ migrated: { source: source, tabs: tabsDigest, at: new Date().toISOString() } });
    return Object.assign(summary_(plan), { '허용하는 차이': allowedCounts_(result), '대표 좌표가 달라진 고객사': result.points });
  });
}

// 최신 자료가 새 탭에 있을 때만 「새 방식」으로 바꿉니다. 이전을 마친 뒤의 전환과, 되돌리기를 중단하고 돌아가는 때에 씁니다.
function setModeNew() {
  return runTool_('「새 방식」으로 바꾸기', function () {
    var id = openSpreadsheet_().getId(), store = readStore_(id, true), rec = readRecord_();
    if (store.info.mode === MODE_NEW_) return { '저장 형식': MODE_NEW_, '바꾼 것': '없음' };
    requireMode_(store, [MODE_MOVING_]);
    requireSettled_();
    var now = judge_(rec, store, readTabs_(id, [DATA_TAB_, BACKUP_TAB_]));
    if (now.toNew) throw stop_(now.toNew + guide_(now));
    parseStoreTables_(store); // 읽을 수 없는 자료이면 기록을 바꾸기 전에 멈춥니다.
    // 바꾸다가 멈춰도 「새 방식」을 쓴 것으로 봅니다. 그래야 새로 저장한 자료를 두고 되돌아가지 않습니다.
    // 앞의 역변환 결과(reversed)는 지웁니다. 역변환을 시작할 때의 해시는 남겨, 있던 「데이터 (전환 전)」 탭으로 이어서 하게 합니다.
    var next = { migrated: rec.migrated, usedNew: true };
    if (rec.reversing || rec.reversed) next.reversing = { source: (rec.reversing || rec.reversed).source };
    writeRecord_(next);
    try {
      changeStorageMode_(MODE_NEW_);
    } catch (err) {
      if (readInfoStore_(id).info.mode === MODE_MOVING_) writeRecord_(rec);
      throw err;
    }
    var out = { '저장 형식': MODE_NEW_ };
    if (next.reversing) {
      out['안내'] = now.lost ? '「' + BACKUP_TAB_ + '」 탭이 없거나 바뀌어, 이 탭을 처음 상태로 되돌리기 전에는 역변환을 할 수 없습니다.'
        : '「' + BACKUP_TAB_ + '」 탭을 삭제하지 마십시오. 삭제하면 다시 되돌릴 수 없습니다.';
    }
    return out;
  });
}

// 새 탭의 자료 행을 비웁니다. 「새 방식」을 쓴 뒤에는 새로 저장한 자료가 있을 수 있으므로 하지 않습니다.
function cancelMigration() {
  return runTool_('이전 취소', function () {
    var id = openSpreadsheet_().getId(), store = readStore_(id, true), rec = readRecord_();
    requireMode_(store, [MODE_MOVING_, MODE_OLD_]);
    var now = judge_(rec, store, readTabs_(id, [DATA_TAB_, BACKUP_TAB_]));
    if (now.cancel) throw stop_(now.cancel + guide_(now));
    var rows = filledRows_(store, false);
    if (rows && !clearDataTabs_(id)) throw stop_('새 탭을 비우지 못했습니다. 다시 실행하십시오.');
    writeRecord_({});
    return { '비운 행': rows };
  });
}

// 새 탭의 자료를 이전 방식으로 「데이터」 탭에 씁니다. 최신 자료가 새 탭에 있을 때만 하며, 새 탭은 지우지 않습니다.
function reverseMigration() {
  return runTool_('역변환', function () {
    var id = openSpreadsheet_().getId(), store = readStore_(id, true), rec = readRecord_();
    requireMode_(store, [MODE_MOVING_]);
    requireSettled_();
    var tabs = readTabs_(id, [DATA_TAB_, BACKUP_TAB_]), now = judge_(rec, store, tabs);
    if (now.reverse) throw stop_(now.reverse + guide_(now));
    parseStoreTables_(store);
    var old = needTab_(tabs, DATA_TAB_), backup = tabs[BACKUP_TAB_];

    // 기록을 먼저 남기고 복사합니다. 어디에서 멈춰도 다시 실행하면 처음의 자료로 이어집니다.
    if (!rec.reversing) { rec.reversing = { source: tabDigest_(old.values) }; writeRecord_(rec); }
    if (!backup) {
      Sheets.Spreadsheets.batchUpdate({ requests: [{ duplicateSheet: { sourceSheetId: old.sheetId, newSheetName: BACKUP_TAB_ } }] }, id);
      backup = needTab_(readTabs_(id, [BACKUP_TAB_]), BACKUP_TAB_);
    }
    if (tabDigest_(backup.values) !== rec.reversing.source) throw stop_('복사한 「' + BACKUP_TAB_ + '」 탭이 「데이터」 탭과 다릅니다.' + guide_(judge_(rec, store, tabs)));

    var next = StorageRules.assemble(store.tables), trash = next.trash.length, failure = null, written;
    next.trash = next.trash.slice(0, TRASH_KEEP_); // assemble 이 삭제일이 최근인 순서로 돌려줍니다.
    try {
      var chunks = splitChunks_(JSON.stringify(next));
      writeFirstColumn_(id, old, chunks.map(function (c, i) { return '~' + (i + 1) + '/' + chunks.length + ':' + c; }));
      written = needTab_(readTabs_(id, [DATA_TAB_]), DATA_TAB_);
      var result = compareMoved_(next, parseOldData_(written), { ids: {}, refs: {}, dropped: {} });
      if (result.differences.length) failure = '「데이터」 탭에 쓴 자료가 새 탭과 다릅니다(' + result.differences.length + '건: ' + result.differences.slice(0, 10).join(', ') + ').';
    } catch (err) { failure = '「데이터」 탭에 쓰거나 다시 읽지 못했습니다(' + (err && err.stop ? err.message : errorKind_(err)) + ').'; }
    if (failure) {
      var restored = false;
      try {
        writeFirstColumn_(id, needTab_(readTabs_(id, [DATA_TAB_]), DATA_TAB_), backup.values.map(function (r) { return cellText_(r[0]); }));
        restored = tabDigest_(needTab_(readTabs_(id, [DATA_TAB_]), DATA_TAB_).values) === rec.reversing.source;
      } catch (err2) { logKind_('restore', err2); }
      throw stop_(failure + (restored ? ' 「데이터」 탭을 처음 자료로 되돌렸습니다.' : ' 「데이터」 탭을 되돌리지 못했습니다. 처음 자료는 「' + BACKUP_TAB_ + '」 탭에 있습니다. 이 탭을 삭제하지 마십시오.')
        + ' reverseMigration 을 다시 실행할 수 있습니다. 되돌리기를 그만두려면 setModeNew 로 「새 방식」'
        + (restored && !usedNew_(rec, store) ? ' 또는 setModeOld 로 「이전 방식」' : '') + '으로 갈 수 있습니다.');
    }
    rec.reversed = { data: tabDigest_(written.values), tabs: storeDigest_(store), source: rec.reversing.source };
    delete rec.reversing;
    writeRecord_(rec);
    return {
      '고객사': next.customers.length, '휴지통': next.trash.length, '새 탭에만 남은 휴지통': trash - next.trash.length,
      '주소': countNested_(next, 'addresses'), '컨택 이력': countNested_(next, 'logs'), '소속 고객사가 없어 옮기지 않은 행': orphanRows_(store.tables)
    };
  });
}

// 최신 자료가 「데이터」 탭에 있을 때만 「이전 방식」으로 바꿉니다. 역변환의 대조를 통과했거나, 「새 방식」을 쓴 적이 없고 「데이터」 탭이 그대로인 때입니다.
function setModeOld() {
  return runTool_('「이전 방식」으로 바꾸기', function () {
    var id = openSpreadsheet_().getId(), store = readStore_(id, true), rec = readRecord_();
    if (store.info.mode === MODE_OLD_) return { '저장 형식': MODE_OLD_, '바꾼 것': '없음' };
    requireMode_(store, [MODE_MOVING_]);
    requireSettled_();
    var now = judge_(rec, store, readTabs_(id, [DATA_TAB_, BACKUP_TAB_]));
    if (now.toOld) throw stop_(now.toOld + guide_(now));
    if (rec.reversing) {
      delete rec.reversing; // 「데이터」 탭이 시작할 때 그대로이므로 역변환을 시작하지 않은 것으로 돌립니다.
      writeRecord_(rec);
    } else if (rec.reversed && !rec.reversed.done) {
      rec.reversed.done = true; // 이후의 「데이터」 탭은 앱이 저장하므로 다시 견주지 않습니다.
      writeRecord_(rec);
    }
    changeStorageMode_(MODE_OLD_);
    return { '저장 형식': MODE_OLD_ };
  });
}

// ── 실행 공통 ────────────────────────────────────────────────────────────────
// 화면에 그대로 보여도 되는 중단 이유입니다.
function stop_(message) { var e = new Error(message); e.stop = true; return e; }
// 예외 문구에는 자료의 일부가 섞일 수 있어(JSON 해석 오류 등) 종류와 코드 위치만 남깁니다.
function errorKind_(err) {
  if (err && err.structure) return '시트의 탭이나 제목이 정해진 모양과 다름';
  var code = err && err.details && Number(err.details.code);
  if (code === 429) return '구글 시트 API 의 분당 요청 한도 초과 - 1분 뒤 다시 실행하십시오';
  return safeErrName_(err) + (code ? ' ' + code : '');
}
function logKind_(where, err) {
  var at = String(err && err.stack || '').split('\n').filter(function (line) { return /^\s+at /.test(line); }).slice(0, 5).join('\n');
  console.log(where + ': ' + errorKind_(err) + (at ? '\n' + at : ''));
}
function runTool_(name, work) {
  var out;
  try {
    out = withStorageLock_(work, function () { throw stop_('다른 저장이 진행 중입니다. 잠시 후 다시 실행하십시오.'); });
  } catch (err) {
    if (!(err && err.stop)) logKind_(name, err);
    var text = err && err.stop ? err.message : '예상하지 못한 오류로 멈췄습니다(' + errorKind_(err) + ').';
    console.log('[중단] ' + name + ' — ' + text);
    throw new Error(text);
  }
  console.log('[완료] ' + name + ' — ' + JSON.stringify(out));
  return out;
}

function readRecord_() { return JSON.parse(properties_().getProperty(MIGRATION_PROPERTY_) || '{}'); }
function writeRecord_(rec) { properties_().setProperty(MIGRATION_PROPERTY_, JSON.stringify(rec)); }
function hasPending_() { return !!properties_().getProperty(PENDING_PROPERTY_); }
function requireMode_(store, modes) {
  if (modes.indexOf(store.info.mode) === -1) throw stop_('저장 형식이 「' + store.info.mode + '」입니다. 「' + modes.join('」 또는 「') + '」일 때만 할 수 있습니다.');
}
function requireSettled_() {
  if (isHalted_()) throw stop_('저장 중단 상태입니다. 어긋난 행을 먼저 복구하십시오.');
  if (hasPending_()) throw stop_('확인을 마치지 못한 저장 요청이 있습니다. setModeMoving 을 다시 실행하십시오.');
}
// 변경 기록은 새 방식으로 저장할 때만 쌓이므로, 줄이 있으면 기록이 없어도 쓴 것으로 봅니다.
function usedNew_(rec, store) { return !!rec.usedNew || rowsOf_(store.tabs[LOG_TAB_].values) > 0; }

// 최신 자료가 있는 곳(at)과 지금 할 수 있는 일을 판정합니다. 시트와 기록은 바꾸지 않습니다.
//   reverse · toNew · toOld · cancel  역변환 · 「새 방식」 · 「이전 방식」 · 이전 취소를 할 수 없는 이유. 빈 글자이면 할 수 있습니다.
//   lost      역변환을 시작했는데 처음 자료의 사본이 없음 · backup 「데이터 (전환 전)」 탭이 있음
//   tidy      그 탭이 앞의 되돌리기에서 남은 것이어서 먼저 정리해야 함 · unknown 진행 기록이 없음
function judge_(rec, store, tabs) {
  function digest(title) { return tabs[title] ? tabDigest_(tabs[title].values) : ''; }
  var data = digest(DATA_TAB_), backup = digest(BACKUP_TAB_), now = storeDigest_(store), used = usedNew_(rec, store);
  var started = rec.reversing || rec.reversed, passed = rec.reversed, done = !!(passed && passed.done);
  var kept = !!rec.migrated && now === rec.migrated.tabs;
  var at = done ? AT_DATA_ : used ? AT_NEW_ : !kept ? AT_OTHER_ : started ? AT_NEW_ : data === rec.migrated.source ? AT_BOTH_ : AT_OTHER_;
  var out = { at: at, lost: !!started && !done && (backup || data) !== started.source, backup: !!backup, tidy: !!backup && !started, unknown: !rec.migrated };

  var stale = !rec.migrated ? '이전의 대조를 통과한 기록이 없습니다.'
    : done ? '되돌리기를 마쳤으므로 최신 자료는 「데이터」 탭에 있습니다.'
    : at !== AT_OTHER_ ? ''
    : !kept ? '새 탭이 비어 있거나 이전한 뒤 새 탭의 자료가 바뀌었습니다.' : '이전한 뒤 「데이터」 탭이 바뀌어, 최신 자료는 「데이터」 탭에 있습니다.';
  out.toNew = stale || (out.tidy ? '「' + BACKUP_TAB_ + '」 탭이 이미 있습니다. 그대로 전환하면 나중에 되돌릴 수 없습니다.' : '');
  out.reverse = stale || (out.tidy ? '「' + BACKUP_TAB_ + '」 탭이 이미 있습니다. 앞의 자료를 덮어쓰지 않도록 중단했습니다.'
    : passed ? '역변환의 대조를 이미 통과했습니다.'
    : !out.lost ? ''
    : backup ? '「' + BACKUP_TAB_ + '」 탭이 역변환을 시작할 때의 「데이터」 탭과 다릅니다.' : '「' + BACKUP_TAB_ + '」 탭이 없고 「데이터」 탭이 역변환을 시작할 때와 다릅니다.');
  out.toOld = done ? ''
    : passed ? (data !== passed.data ? '역변환한 뒤 「데이터」 탭이 바뀌었습니다.' : now !== passed.tabs ? '역변환한 뒤 새 탭의 자료가 바뀌었습니다.' : '')
    : rec.reversing ? (used || data !== rec.reversing.source ? '역변환이 끝나지 않았습니다.' : '')
    : used ? '「새 방식」을 쓴 뒤 역변환하지 않았습니다.' : '';
  out.cancel = used ? '이전한 뒤 「새 방식」을 쓴 적이 있어 새 탭을 비우지 않습니다.'
    : rec.reversing ? '역변환이 끝나지 않았습니다.'
    : at === AT_NEW_ ? '역변환의 대조를 통과한 뒤 「이전 방식」으로 바꾸지 않았습니다.' : '';
  return out;
}
// 거부할 때 덧붙이는 안내입니다. 지금 갈 수 있는 함수와 다시 전환하는 순서를 알립니다.
function guide_(now) {
  var ways = [];
  if (!now.reverse) ways.push('reverseMigration(역변환)');
  if (!now.toNew) ways.push('setModeNew(「새 방식」으로)');
  if (!now.toOld) ways.push('setModeOld(「이전 방식」으로)');
  if (!now.cancel) ways.push('cancelMigration(새 탭 비우기)');
  var MOVE = '이름을 바꾸거나 탭을 삭제', text = ways.length ? ' 지금 실행할 수 있는 함수: ' + ways.join(' · ') + '.'
    : now.unknown ? ' 진행 기록이 없어 자동으로 처리할 수 없습니다. 작업 담당에게 알려 주십시오.'
    : now.tidy ? '' : ' 새 탭의 값을 직접 고쳤으면 원래 값으로 되돌린 뒤 다시 실행하십시오.';
  if (now.at === AT_DATA_) return text + ' 다시 전환하려면 「이전 방식」으로 돌아간 뒤, 새 탭 8개와 「' + BACKUP_TAB_ + '」 탭의 ' + MOVE + '하고 prepareTabs 부터 실행하십시오.';
  if (now.at === AT_OTHER_) return now.cancel ? text : text + ' 다시 전환하려면 ' + (now.backup ? '「' + BACKUP_TAB_ + '」 탭의 ' + MOVE + '하고 ' : '') + 'cancelMigration 부터 실행한 뒤 migrateData 를 실행하십시오.';
  return now.tidy ? text + ' 「' + BACKUP_TAB_ + '」 탭은 앞의 되돌리기에서 남은 것입니다. ' + MOVE + '한 뒤 다시 실행하십시오.' : text;
}
// 「이전 확인 목록」에 적을, 앞의 되돌리기에서 남은 탭입니다.
function backupFinding_(rec) {
  var open = rec.reversing || (rec.reversed && !rec.reversed.done);
  return { kind: '앞의 되돌리기에서 남은 탭', place: '「' + BACKUP_TAB_ + '」 탭', name: '', detail: '이 탭이 있으면 이전하지 않습니다.', blocks: true,
    action: open ? '되돌리기가 끝나지 않았으므로 삭제하지 마십시오. 되돌리기를 마친 뒤 정리합니다.' : '탭의 이름을 바꾸거나 탭을 삭제해 주십시오.' };
}

// ── 시트 읽기 · 쓰기 ─────────────────────────────────────────────────────────
// 정해진 새 탭이 아닌 탭을 읽습니다. 없는 탭은 결과에 없습니다.
function readTabs_(id, titles) {
  var tabs = {};
  Sheets.Spreadsheets.get(id, { fields: 'sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))' }).sheets.forEach(function (s) {
    var p = s.properties;
    if (titles.indexOf(p.title) !== -1) tabs[p.title] = { title: p.title, sheetId: p.sheetId || 0, rowCount: p.gridProperties.rowCount };
  });
  var found = titles.filter(function (t) { return tabs[t]; });
  if (found.length) readRanges_(id, found.map(function (t) { return "'" + t + "'"; })).forEach(function (values, i) { tabs[found[i]].values = values; });
  return tabs;
}
function needTab_(tabs, title) { if (!tabs[title]) throw stop_('「' + title + '」 탭이 없습니다.'); return tabs[title]; }
function filled_(row) { return (row || []).some(function (v) { return cellText_(v) !== ''; }); }
function rowsOf_(values) { return values.slice(1).filter(filled_).length; }
function filledRows_(store, withLog) {
  return dataTabTitles_().concat(withLog ? [LOG_TAB_] : []).reduce(function (n, title) { return n + rowsOf_(store.tabs[title].values); }, 0);
}
// 뒤쪽의 빈 칸과 빈 행을 뺀 내용의 해시입니다.
function digest_(tabs) {
  var text = JSON.stringify(tabs.map(function (values) {
    var rows = values.map(function (r) { var o = r.map(cellText_); while (o.length && o[o.length - 1] === '') o.pop(); return o; });
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    return rows;
  }));
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}
function tabDigest_(values) { return digest_([values]); }
function storeDigest_(store) { return digest_(dataTabTitles_().concat([LOG_TAB_]).map(function (title) { return store.tabs[title].values; })); }

// 「데이터」 탭의 값을 자료로 바꿉니다. 칸을 잇는 방법은 이전 방식의 조회와 같습니다.
function parseOldData_(tab) {
  if (!tab) throw stop_('「' + DATA_TAB_ + '」 탭이 없습니다.');
  function cell(r) { return tab.values[r] && tab.values[r][0] !== undefined ? tab.values[r][0] : ''; }
  var data;
  try {
    data = JSON.parse(readBlob_({ getRange: function (row, col, rows) {
      return {
        getValue: function () { return cell(row - 1); },
        getValues: function () { var out = []; for (var i = 0; i < rows; i++) out.push([cell(row - 1 + i)]); return out; }
      };
    } }));
  } catch (err) { throw stop_('「데이터」 탭의 자료를 읽을 수 없습니다.'); }
  if (!plainObject_(data)) throw stop_('「데이터」 탭의 자료가 정해진 모양이 아닙니다.');
  return data;
}
function growRequest_(tab, rows) {
  return rows > tab.rowCount ? [{ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: rows - tab.rowCount + 200 } }] : [];
}
// 여섯 탭의 자료와 전체 버전을 일괄 처리 한 번으로 쓸 요청입니다.
function fillRequests_(store, tables) {
  var cells = [], grow = [];
  StorageRules.TABLES.forEach(function (t) {
    var title = StorageRules.TABS[t].title, tab = store.tabs[title], ids = Object.keys(tables[t]);
    grow = grow.concat(growRequest_(tab, ids.length + 1));
    ids.forEach(function (rowId, i) {
      var c = StorageRules.toCells(t, rowId, tables[t][rowId]);
      tableTitles_(t).forEach(function (x) { cells.push({ tab: title, row: i + 1, col: tab.header[x], value: c[x] }); });
    });
  });
  versionCell_(store, store.info.version + 1, cells, []);
  return grow.concat(cellRequests_(store, cells));
}
// 여섯 탭의 자료 행을 비우고 다시 읽어 확인합니다. 제목 행은 그대로 둡니다.
function clearDataTabs_(id) {
  var store = readStore_(id, true), cells = [];
  dataTabTitles_().forEach(function (title) {
    store.tabs[title].values.forEach(function (row, r) {
      if (r > 0 && filled_(row)) row.forEach(function (v, c) { cells.push({ tab: title, row: r, col: c, value: '' }); });
    });
  });
  if (!cells.length) return true;
  versionCell_(store, store.info.version + 1, cells, []);
  Sheets.Spreadsheets.batchUpdate({ requests: cellRequests_(store, cells) }, id);
  return filledRows_(readStore_(id, true), false) === 0;
}
// 탭의 A열을 values 로 바꿉니다. 남는 뒤쪽 칸은 같은 요청에서 비웁니다.
function writeFirstColumn_(id, tab, values) {
  var store = { tabs: {} }, cells = [], rows = Math.max(values.length, tab.values.length);
  store.tabs[tab.title] = tab;
  for (var i = 0; i < rows; i++) cells.push({ tab: tab.title, row: i, col: 0, value: i < values.length ? values[i] : '' });
  Sheets.Spreadsheets.batchUpdate({ requests: growRequest_(tab, rows).concat(cellRequests_(store, cells)) }, id);
}

// ── 이전 확인 목록 ───────────────────────────────────────────────────────────
// 대표가 「처리」 칸에 적은 값입니다. { 고객사ID: 값 }
function readPicks_(tab) {
  var picks = {};
  if (!tab || !tab.values.length) return picks;
  var h;
  try { h = headerMap_(CHECK_TAB_, tab.values[0], CHECK_TITLES_); } catch (err) { throw stop_('「' + CHECK_TAB_ + '」 탭의 제목이 바뀌었습니다. 제목을 되돌리거나 탭을 지운 뒤 inspectData 를 실행하십시오.'); }
  tab.values.slice(1).forEach(function (row) {
    if (cellText_(row[h['종류']]) === KIND_BOTH_) picks['#' + cellText_(row[h['고객사ID']])] = cellText_(row[h['처리']]).trim();
  });
  return picks;
}
function writeCheckTab_(id, tab, findings, picks) {
  var rows = findings.map(function (f) {
    return [f.kind, f.place, String(f.name || '').slice(0, 200), f.detail, f.action, f.kind === KIND_BOTH_ ? picks['#' + f.cid] || '' : '', String(f.cid || '').slice(0, 300)];
  });
  if (!rows.length) rows.push(['없음', '', '', '처리가 필요한 자료가 없습니다.', '', '', '']);
  rows.unshift(CHECK_TITLES_);
  var requests = [], store = { tabs: {} }, cells = [], head = {};
  if (tab) {
    requests = growRequest_(tab, rows.length);
    head = tab.values.length ? headerMap_(CHECK_TAB_, tab.values[0], CHECK_TITLES_) : {};
  } else {
    var used = {}, sheetId = 70271224;
    openSpreadsheet_().getSheets().forEach(function (s) { used[s.getSheetId()] = true; });
    while (used[sheetId]) sheetId++;
    tab = { sheetId: sheetId, values: [] };
    requests.push({ addSheet: { properties: { sheetId: sheetId, title: CHECK_TAB_, gridProperties: { rowCount: rows.length + 200, columnCount: CHECK_TITLES_.length, frozenRowCount: 1 } } } });
  }
  store.tabs[CHECK_TAB_] = tab;
  for (var r = 0; r < Math.max(rows.length, tab.values.length); r++) {
    CHECK_TITLES_.forEach(function (title, c) { cells.push({ tab: CHECK_TAB_, row: r, col: head[title] === undefined ? c : head[title], value: rows[r] ? rows[r][c] : '' }); });
  }
  Sheets.Spreadsheets.batchUpdate({ requests: requests.concat(cellRequests_(store, cells)) }, id);
}

// ── 이전 계획 ────────────────────────────────────────────────────────────────
function plainObject_(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

// 이전 방식의 자료를 어떻게 옮길지 정합니다. 시트는 건드리지 않습니다.
//   findings 처리가 필요하거나 알려야 할 것. blocks 가 true 인 것이 하나라도 있으면 옮기지 않습니다.
//   allowed  이전 때문에 달라져도 되는 값(대조에 씁니다). 자리는 「묶음/순번」으로 적습니다.
//     ids { '자리/a|l/순번': 새 번호 } · refs { 자리: { 이전 주소 번호: 새 번호 } } · dropped { 자리: true }
function planMigration_(data, picks) {
  var plan = { findings: [], tables: null, counts: {}, allowed: { ids: {}, refs: {}, dropped: {} } };
  function find(kind, place, name, detail, action, blocks, cid) {
    plan.findings.push({ kind: kind, place: place, name: name, detail: detail, action: action, blocks: blocks, cid: cid });
  }
  var FIX = '앱에서 고친 뒤 다시 점검해 주십시오.', ASK = '자동으로 처리할 수 없습니다. 작업 담당에게 알려 주십시오.', AUTO = '자동으로 새 번호를 부여합니다.';
  function nth(group, i) { return GROUPS_[group] + ' ' + (i + 1) + '번째'; }

  // 모양 - 정해진 묶음과 목록이 아니면 더 볼 수 없습니다.
  Object.keys(data).forEach(function (k) {
    if (!GROUPS_[k] && !blank_(data[k]) && !(Array.isArray(data[k]) && !data[k].length)) find('옮길 자리가 없는 값', '전체', '', '정해지지 않은 묶음 「' + k + '」', ASK, true);
  });
  Object.keys(GROUPS_).forEach(function (g) {
    if (!blank_(data[g]) && !Array.isArray(data[g])) { find('모양이 다른 자료', GROUPS_[g], '', '목록이 아닙니다.', ASK, true); return; }
    (data[g] || []).forEach(function (item, i) {
      if (!plainObject_(item)) { find('모양이 다른 자료', nth(g, i), '', '항목이 아닙니다.', ASK, true); return; }
      if (g !== 'customers' && g !== 'trash') return;
      ['addresses', 'logs'].forEach(function (k) {
        if (!blank_(item[k]) && (!Array.isArray(item[k]) || !item[k].every(plainObject_))) find('모양이 다른 자료', nth(g, i), item.name, (k === 'logs' ? '컨택 이력' : '주소') + ' 목록의 모양이 다릅니다.', ASK, true, item.id);
      });
    });
  });
  if (plan.findings.some(function (f) { return f.kind === '모양이 다른 자료'; })) return plan;
  if (!(data.categories || []).length) find('비어 있는 분류 목록', '분류', '', '분류 목록이 비어 있어 앱이 기본 분류를 대신 보여 주고 있습니다.', '앱의 분류 관리에서 저장을 한 번 누른 뒤 다시 점검해 주십시오.', true);

  // 고객사 번호와 중복
  var next = StorageRules.clone(data), kept = [], at = { customers: {}, trash: {} };
  ['customers', 'trash'].forEach(function (g) {
    (next[g] || []).forEach(function (c, i) {
      var key = '#' + c.id;
      if (!StorageRules.validId(c.id)) { find('번호로 쓸 수 없는 값', nth(g, i), c.name, blank_(c.id) ? '고객사 번호가 없습니다.' : '고객사 번호로 쓸 수 없는 값입니다.', ASK, true); return; }
      if (has_(at[g], key)) { find('같은 번호의 고객사', nth(g, at[g][key]) + ' · ' + (i + 1) + '번째', c.name, GROUPS_[g] + ' 안에 같은 번호가 있습니다.', g === 'trash' ? '앱의 휴지통에서 하나를 복원한 뒤 다시 점검해 주십시오.' : ASK, true, c.id); return; }
      at[g][key] = i;
    });
  });
  Object.keys(at.customers).forEach(function (key) {
    if (!has_(at.trash, key)) return;
    var i = at.customers[key], j = at.trash[key], a = data.customers[i], b = data.trash[j], pick = picks[key] || '', known = pick === PICK_LIST_ || pick === PICK_TRASH_;
    find(KIND_BOTH_, nth('customers', i) + ' · ' + nth('trash', j), a.name === b.name ? a.name : String(a.name || '') + ' / ' + String(b.name || ''),
      known ? '「' + pick + '」 쪽만 옮깁니다.' : '목록과 휴지통 가운데 어느 쪽을 남길지 정해야 합니다.', '「처리」 칸에 「목록」 또는 「휴지통」을 적어 주십시오.', !known, a.id);
    plan.allowed.dropped[pick === PICK_TRASH_ ? 'customers/' + i : 'trash/' + j] = true;
  });
  ['customers', 'trash'].forEach(function (g) {
    (next[g] || []).forEach(function (c, i) { if (!plan.allowed.dropped[g + '/' + i]) kept.push({ g: g, i: i, c: c, slot: g + '/' + i, place: nth(g, i) }); });
  });

  // 주소 번호 - 두 고객사에 있으면 뒤의 것에, 없으면 그 자리에 새 번호를 줍니다.
  var usedAddr = {}, ownerAddr = {}, pairs = {};
  function pair(kind, first, later) {
    var k = kind + '\n' + first.slot + '\n' + later.slot;
    if (!pairs[k]) pairs[k] = { kind: kind, first: first, later: later, n: 0 };
    pairs[k].n++;
  }
  kept.forEach(function (x) { (x.c.addresses || []).forEach(function (a) { if (!blank_(a.id)) usedAddr['#' + a.id] = true; }); });
  function newAddressId(x, j) {
    for (var n = 0; ; n++) {
      var id = 'addr_' + StorageRules.shortHash(JSON.stringify(['주소', x.c.id, j, n]));
      if (!usedAddr['#' + id]) { usedAddr['#' + id] = true; return id; }
    }
  }
  kept.forEach(function (x) {
    var here = {}, map = {};
    (x.c.addresses || []).forEach(function (a, j) {
      var key = '#' + a.id;
      if (blank_(a.id)) { a.id = plan.allowed.ids[x.slot + '/a/' + j] = newAddressId(x, j); return; }
      if (!StorageRules.validId(a.id)) { find('번호로 쓸 수 없는 값', x.place, x.c.name, '주소 ' + (j + 1) + '번째의 번호로 쓸 수 없는 값입니다.', ASK, true, x.c.id); return; }
      if (here[key]) { find('같은 번호의 주소', x.place, x.c.name, '한 고객사 안에 같은 번호의 주소가 있습니다(주소 ' + (j + 1) + '번째). 이력이 어느 쪽의 것인지 정할 수 없습니다.', FIX, true, x.c.id); return; }
      here[key] = true;
      if (!ownerAddr[key]) { ownerAddr[key] = x; return; }
      pair('같은 번호의 주소', ownerAddr[key], x);
      map[key] = plan.allowed.ids[x.slot + '/a/' + j] = newAddressId(x, j);
      a.id = map[key];
    });
    if (!Object.keys(map).length) return;
    plan.allowed.refs[x.slot] = map;
    [x.c.logs, x.c.contacts].forEach(function (list) {
      if (Array.isArray(list)) list.forEach(function (o) { if (plainObject_(o) && has_(map, '#' + o.addressId)) o.addressId = map['#' + o.addressId]; });
    });
  });

  // 이력 번호 - 이력 번호를 가리키는 값은 없으므로, 겹치면 뒤의 것에 새 번호를 줍니다.
  var usedLog = {}, ownerLog = {}, waiting = [];
  function entry(x, l) { return { cid: x.c.id, addressId: l.addressId, type: l.type, date: l.date, memo: l.memo }; }
  kept.forEach(function (x) {
    (x.c.logs || []).forEach(function (l, j) {
      if (!blank_(l.id) && !StorageRules.validId(l.id)) { find('번호로 쓸 수 없는 값', x.place, x.c.name, '컨택 이력 ' + (j + 1) + '번째의 번호로 쓸 수 없는 값입니다.', ASK, true, x.c.id); return; }
      if (!blank_(l.id) && !ownerLog['#' + l.id]) { ownerLog['#' + l.id] = x; usedLog[l.id] = entry(x, l); return; }
      if (!blank_(l.id)) pair('같은 번호의 컨택 이력', ownerLog['#' + l.id], x);
      waiting.push({ x: x, j: j, l: l });
    });
  });
  try {
    StorageRules.logIds(waiting.map(function (w) { return entry(w.x, w.l); }), usedLog).forEach(function (id, i) {
      var w = waiting[i];
      w.l.id = plan.allowed.ids[w.x.slot + '/l/' + w.j] = id;
    });
  } catch (err) { find('이력 번호를 정할 수 없음', '전체', '', '서로 다른 내용의 이력이 같은 번호가 됩니다.', ASK, true); }
  Object.keys(pairs).forEach(function (k) {
    var p = pairs[k];
    find(p.kind, p.first.place + ' · ' + p.later.place, String(p.first.c.name || '') + ' / ' + String(p.later.c.name || ''), p.n + '건이 겹칩니다. 뒤의 고객사 쪽 번호를 바꾸며 내용은 모두 남습니다. 합친 뒤 다시 나타난 고객사이면 앱에서 정리해 주십시오.', AUTO, false, p.later.c.id);
  });

  // 표로 바꾸기
  ['customers', 'trash'].forEach(function (g) { next[g] = kept.filter(function (x) { return x.g === g; }).map(function (x) { return x.c; }); });
  var issues = [], known = plan.findings.some(function (f) { return f.blocks && /번호/.test(f.kind); });
  plan.tables = StorageRules.flatten(next, issues);
  issues.forEach(function (x) {
    var title = StorageRules.TABS[x.t].title;
    if (x.kind === 'no-column') find('옮길 자리가 없는 값', title, '', '정해진 열에 없는 항목 「' + x.field + '」', ASK, true);
    // 고객사 · 주소 · 이력의 번호는 위에서 이미 적었습니다.
    else if (['cust', 'addr', 'log'].indexOf(x.t) === -1 || !known) find(x.kind === 'duplicate-id' ? '같은 번호의 ' + title : '번호로 쓸 수 없는 값', title, '', x.kind === 'missing-id' ? '번호가 없습니다.' : '번호가 겹치거나 번호로 쓸 수 없는 값입니다.', ASK, true);
  });
  plan.counts = { '고객사': next.customers.length, '휴지통': next.trash.length };
  StorageRules.TABLES.slice(1).forEach(function (t) { plan.counts[StorageRules.TABS[t].title] = Object.keys(plan.tables[t]).length; });

  var placeOf = {};
  kept.forEach(function (x) { placeOf['#' + x.c.id] = x; });
  StorageRules.TABLES.forEach(function (t) {
    Object.keys(plan.tables[t]).forEach(function (id) {
      var row = plan.tables[t][id], c = StorageRules.toCells(t, id, row), x = placeOf['#' + (t === 'cust' ? id : row.cid)];
      Object.keys(c).forEach(function (title) {
        if (c[title].length > StorageRules.CELL_LIMIT) find('5만 자를 넘는 칸', x ? x.place : StorageRules.TABS[t].title, x ? x.c.name : '', '「' + StorageRules.TABS[t].title + '」 탭의 「' + title + '」 칸에 들어갈 값이 5만 자를 넘습니다.', FIX, true, x ? x.c.id : '');
      });
    });
  });

  // 시트에 쓰기 전에, 글자로 바꾸었다가 되돌린 결과를 같은 대조로 미리 봅니다.
  if (!plan.findings.some(function (f) { return f.blocks && f.kind !== KIND_BOTH_ && f.kind !== '비어 있는 분류 목록' && f.kind !== '5만 자를 넘는 칸'; })) {
    try {
      compareMoved_(data, StorageRules.assemble(throughCells_(plan.tables)), plan.allowed).differences.forEach(function (where) {
        find('옮기면 달라지는 값', where, '', '시트에 옮겼다가 읽으면 값이나 순서가 달라집니다.', ASK, true);
      });
    } catch (err2) { find('옮기면 달라지는 값', '전체', '', '시트에 옮긴 값을 다시 읽을 수 없습니다.', ASK, true); }
  }
  return plan;
}
function throughCells_(tables) {
  var out = StorageRules.emptyTables();
  StorageRules.TABLES.forEach(function (t) { Object.keys(tables[t]).forEach(function (id) { out[t][id] = StorageRules.fromCells(t, StorageRules.toCells(t, id, tables[t][id])); }); });
  return out;
}
function summary_(plan) { return { '옮길 자료': plan.counts, '확인 목록': countBy_(plan.findings) }; }
function countBy_(findings) { var n = {}; findings.forEach(function (f) { n[f.kind] = (n[f.kind] || 0) + 1; }); return n; }
function countText_(n) { return Object.keys(n).map(function (k) { return k + ' ' + n[k] + '건'; }).join(', '); }
function countNested_(data, field) { return data.customers.concat(data.trash).reduce(function (n, c) { return n + c[field].length; }, 0); }
function allowedCounts_(r) { return { '새 번호': r.ids, '새 번호를 가리키는 값': r.refs, '중복 처리로 옮기지 않은 고객사': r.dropped, '대표 좌표': r.points.length, '빈 글자와 값 없음': r.blanks }; }
// 목록이나 휴지통에 없는 고객사에 달린 주소와 이력의 수입니다. 조립할 때 빠지므로 숨기지 않고 알립니다.
function orphanRows_(tables) {
  var n = 0;
  ['addr', 'log'].forEach(function (t) {
    Object.keys(tables[t]).forEach(function (id) {
      var row = tables[t][id], c = has_(tables.cust, row.cid) ? tables.cust[row.cid] : null;
      if (!row.gone && !(c && (c.status === StorageRules.LIVE || c.status === StorageRules.TRASH))) n++;
    });
  });
  return n;
}

// ── 대조 ─────────────────────────────────────────────────────────────────────
// 옮기기 전 자료(before)와 옮긴 뒤 다시 읽은 자료(after)를 처음부터 끝까지 견줍니다. 변환에 쓴 비교 함수를 쓰면 같은
// 잘못을 함께 놓치므로, 저장규칙.js 의 비교 함수를 쓰지 않습니다. 허용하는 차이는 종류별로 셉니다.
//   differences 허용하지 않는 차이의 위치(값은 적지 않습니다) · points 대표 좌표가 달라진 고객사의 순번
function blank_(v) { return v === undefined || v === null || v === ''; }
function compareMoved_(before, after, allowed) {
  var out = { differences: [], ids: 0, refs: 0, dropped: 0, points: [], blanks: 0 };
  // 정해진 항목 이름만 적고, 자료에서 온 이름은 「기타」로 적습니다.
  var NAMES = ['name', 'owner', 'category', 'memo', 'manualFolderId', 'createdAt', 'deletedAt', 'label', 'address', 'detail', 'lat', 'lng', 'contactName', 'contactPhone', 'type', 'date', 'color', 'origin', 'stops', 'savedAt', 'contacts'];
  function differ(where) { out.differences.push(where); }
  function walk(a, b, where) {
    if (blank_(a) && blank_(b)) { if (a !== b) out.blanks++; return; }
    if (blank_(a) || blank_(b)) { differ(where); return; }
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) { differ(where); return; }
      a.forEach(function (v, i) { walk(v, b[i], where); });
      return;
    }
    if (typeof a === 'object' || typeof b === 'object') {
      if (typeof a !== 'object' || typeof b !== 'object') { differ(where); return; }
      fields(a, b, [], where, true);
      return;
    }
    if (a !== b) differ(where);
  }
  function fields(a, b, skip, where, inner) {
    var names = Object.keys(a);
    Object.keys(b).forEach(function (k) { if (!has_(a, k)) names.push(k); });
    names.forEach(function (k) {
      if (skip.indexOf(k) !== -1) return;
      walk(has_(a, k) ? a[k] : undefined, has_(b, k) ? b[k] : undefined, inner ? where : where + ' · ' + (NAMES.indexOf(k) === -1 ? '기타' : k));
    });
  }
  // 목록이 없는 것과 빈 목록은 같은 것으로 봅니다. 개수가 다르면 null 입니다.
  function pairLists(a, b, where) {
    if (blank_(a) !== blank_(b) && !(a || b).length) out.blanks++;
    a = a || []; b = b || [];
    if (a.length !== b.length) { differ(where + ' 개수'); return null; }
    return a.map(function (v, i) { return [v, b[i]]; });
  }
  function number(a, b, slot, where) {
    var given = allowed.ids[slot];
    if (given !== undefined) { if (b === given) out.ids++; else differ(where + ' · 번호'); } else if (blank_(a) || a !== b) differ(where + ' · 번호');
  }
  function reference(a, b, slot, where) {
    var map = allowed.refs[slot] || {}, moved = !blank_(a) && has_(map, '#' + a);
    if (moved) { if (b === map['#' + a]) out.refs++; else differ(where + ' · 주소 번호'); } else walk(a, b, where + ' · 주소 번호');
  }
  function samePoint(p, b) { return ['lat', 'lng'].every(function (k) { return blank_(p[k]) ? blank_(b[k]) : p[k] === b[k]; }); }

  function customer(a, b, slot, where) {
    if (blank_(a.id) || a.id !== b.id) { differ(where + ' · 번호'); return; }
    fields(a, b, ['id', 'addresses', 'logs', 'contacts', 'lat', 'lng'], where);
    (pairLists(a.addresses, b.addresses, where + ' · 주소') || []).forEach(function (p, i) {
      var w = where + ' · 주소 ' + (i + 1);
      number(p[0].id, p[1].id, slot + '/a/' + i, w);
      fields(p[0], p[1], ['id'], w);
    });
    (pairLists(a.logs, b.logs, where + ' · 컨택 이력') || []).forEach(function (p, i) {
      var w = where + ' · 컨택 이력 ' + (i + 1);
      number(p[0].id, p[1].id, slot + '/l/' + i, w);
      reference(p[0].addressId, p[1].addressId, slot, w);
      fields(p[0], p[1], ['id', 'addressId'], w);
    });
    if (Array.isArray(a.contacts) && Array.isArray(b.contacts)) {
      (pairLists(a.contacts, b.contacts, where + ' · 담당자 목록') || []).forEach(function (p, i) {
        var w = where + ' · 담당자 목록 ' + (i + 1);
        if (!plainObject_(p[0]) || !plainObject_(p[1])) { walk(p[0], p[1], w); return; }
        reference(p[0].addressId, p[1].addressId, slot, w);
        fields(p[0], p[1], ['addressId'], w);
      });
    } else walk(a.contacts, b.contacts, where + ' · 담당자 목록');
    // 대표 좌표는 좌표가 있는 첫 주소의 것으로 다시 계산한 값일 때만 달라도 됩니다.
    if (samePoint(a, b)) return;
    var first = (a.addresses || []).filter(function (x) { return !blank_(x.lat); })[0];
    if (first && samePoint(first, b)) out.points.push(where); else differ(where + ' · 대표 좌표');
  }

  function keep(g) {
    return (before[g] || []).map(function (v, i) { return { v: v, i: i, slot: g + '/' + i, where: GROUPS_[g] + ' ' + (i + 1) + '번째' }; })
      .filter(function (x) { if (!allowed.dropped[x.slot]) return true; out.dropped++; return false; });
  }
  // 순서가 있는 묶음은 같은 위치끼리, 날짜순으로 다시 정렬되는 묶음은 같은 번호끼리 견줍니다.
  function group(g, ordered, compare) {
    var list = keep(g), other = after[g] || [], byId = {};
    if (list.length !== other.length) { differ(GROUPS_[g] + ' 개수'); return; }
    other.forEach(function (v) { byId['#' + v.id] = v; });
    list.forEach(function (x, i) {
      var b = ordered ? other[i] : byId['#' + x.v.id];
      if (!b) { differ(x.where + ' 없음'); return; }
      compare(x.v, b, x.slot, x.where);
    });
  }
  function simple(a, b, slot, where) {
    if (blank_(a.id) || a.id !== b.id) { differ(where + ' · 번호'); return; }
    var x = a, y = b;
    if (Array.isArray(b.stops) && !b.stops.length && blank_(a.stops)) { out.blanks++; y = Object.assign({}, b); delete y.stops; }
    fields(x, y, ['id'], where);
  }
  group('customers', true, customer);
  group('trash', false, customer);
  group('categories', true, simple);
  group('manualFolders', true, simple);
  group('routeHistory', false, simple);
  return out;
}
