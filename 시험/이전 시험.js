/**
 * 이전 시험 - 이전 도구(apps-script\Migration.js)와 새 방식의 조회를 모의 구글 시트에서 확인합니다. 더미 자료만 씁니다.
 *
 *   node "시험/이전 시험.js"            전체
 *   node "시험/이전 시험.js" 5 12       번호를 골라서
 * 번호는 지시문의 시험 표와 같습니다. 화면이 필요한 16 · 19 ~ 21 · 26 번은 v6.05 시험에 있습니다.
 * 환경 변수 MIGRATION_CODE 로 다른 이전 도구 파일을 지정할 수 있습니다(고치기 전 코드에서 결함을 확인할 때 씁니다).
 * 38번(무작위 순서)은 MIGRATION_SEED 로 첫 종자를, MIGRATION_ROUNDS 로 횟수를 정합니다(정하지 않으면 1 · 200).
 */
'use strict';
const fs = require('fs'), path = require('path');
const { Server, KILL, apiError, trim } = require('./모의 구글 시트.js');
const ROOT = path.join(__dirname, '..');
const SR = require('../저장규칙.js');
const { ruleVersion } = require('../도구/저장규칙 반영.js');

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r/g, '');
const MIGRATION = process.env.MIGRATION_CODE ? fs.readFileSync(process.env.MIGRATION_CODE, 'utf8').replace(/\r/g, '') : read('apps-script/Migration.js');
const CODE = read('apps-script/Code.js') + '\n' + MIGRATION;
const VERSION = ruleVersion(read('저장규칙.js'));
const results = []; let current = '';
const js = v => JSON.stringify(v), copy = v => JSON.parse(JSON.stringify(v));
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : (typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((r, k) => { const x = canon(v[k]); if (x !== null && x !== '') r[k] = x; return r; }, {}) : v === undefined ? null : v;
// 도구의 대조와 따로 만든 비교 모양입니다. 번호는 자리로, 주소를 가리키는 값은 그 고객사 안의 위치로 바꿉니다.
function shape(data) {
  const cust = c => {
    const at = id => { if (id === undefined || id === null || id === '') return id; const i = (c.addresses || []).findIndex(a => a.id === id); return i === -1 ? id : '주소' + i; }, o = copy(c);
    const point = (c.addresses || []).find(a => a.lat !== undefined && a.lat !== null && a.lat !== '');
    if (point) { delete o.lat; delete o.lng; }
    o.addresses = (o.addresses || []).map(a => { delete a.id; return a; });
    o.logs = (o.logs || []).map(l => { delete l.id; l.addressId = at(l.addressId); return l; });
    if (o.contacts) o.contacts.forEach(x => { x.addressId = at(x.addressId); });
    return o;
  };
  const byId = (a, b) => a.id < b.id ? -1 : 1;
  return js(canon({ customers: data.customers.map(cust), trash: (data.trash || []).map(cust).sort(byId), categories: data.categories, manualFolders: data.manualFolders || [], routeHistory: (data.routeHistory || []).map(r => Object.assign({ stops: [] }, r)).sort(byId) }));
}

// ── 더미 자료 ──
const addr = (id, more) => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', lat: 37.5, lng: 127.1, contactName: '담당' + id, contactPhone: '010-1111-1111' }, more);
const log = more => Object.assign({ type: 'call', date: '2026-12-01', memo: '통화 메모' }, more);
const cust = (n, more) => Object.assign({ id: 'c' + n, name: '더미' + n, category: 'k1', memo: '메모' + n, owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', lat: 37.5, lng: 127.1, addresses: [addr('a' + n)], logs: [log({ addressId: 'a' + n })] }, more);
const base = more => Object.assign({
  customers: [cust(1), cust(2)], categories: [{ id: 'k1', name: '분류1', color: '#111111' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  manualFolders: [], routeHistory: [], trash: []
}, more);
const rich = () => base({
  customers: [
    cust(1, { name: '  앞뒤 공백 ', memo: '=1+1', manualFolderId: 'f1', contacts: [{ name: '옛담당', phone: '010-1111-1111', addressId: 'a1' }, { name: '공용', phone: '' }], extraNote: { b: [1, 'x', false], 빈: '' }, flag: false, status: '화면 값',
      addresses: [addr('a1', { floor: 3, label: 'TRUE' }), addr('b1', { lat: 35.2, lng: 129, detail: '3월 4일' })],
      logs: [log({ addressId: 'a1' }), log({ addressId: 'a1' }), log({ addressId: null, memo: '' }), log({ id: '남은번호', memo: '첫째 줄\n둘째 "줄" 😀', type: 'visit' })] }),
    cust(2, { addresses: [addr('a2', { lat: undefined, lng: undefined }), addr('b2', { address: '', lat: null, lng: null, contactName: '담당만' })], lat: 36.6, lng: 127.7, logs: [log({ addressId: '없는주소' })] }),
    cust(3, { addresses: [addr(undefined), addr('', { address: '더미로 번호 없음', lat: 36 })], logs: [log({ result: '완료' })], lat: 33.3, lng: 126.5 }),
    { id: 'c4', name: '주소 없음' }, cust(5, { addresses: [], logs: [], lat: null, lng: null })
  ],
  manualFolders: [{ id: 'f2', name: '1/2' }, { id: 'f1', name: '폴더1' }],
  categories: [{ id: 'k2', name: '001', color: '#222222' }, { id: 'k1', name: '분류1', color: '#111111' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  routeHistory: [{ id: 'r1', label: '12:30', origin: { lat: 37, lng: 127, label: '출발' }, stops: [{ id: 'c1', name: '더미1', lat: 37.5 }], savedAt: '2026-12-20T00:00:00.000Z' }, { id: 'r2', label: '경로2', origin: null, stops: [], savedAt: '2026-12-24T00:00:00.000Z' }],
  trash: [cust(8, { deletedAt: '2026-11-01T00:00:00.000Z' }), cust(9, { deletedAt: '2026-12-01T00:00:00.000Z', addresses: [addr(undefined)], logs: [log(), log({ addressId: '' })] })]
});

// ── 서버 ──
function chunks(text) { const n = Math.ceil(text.length / 40000) || 1; return Array.from({ length: n }, (_, i) => ['~' + (i + 1) + '/' + n + ':' + text.slice(i * 40000, (i + 1) * 40000)]); }
const dataRows = data => chunks(typeof data === 'string' ? data : js(data));
function newServer(data, stage) {
  const s = new Server(CODE, { name: '서버' });
  s.book.sheets.push({ id: 5, title: '데이터', rows: dataRows(data), rowCount: 1000, colCount: 26, frozen: 0, warningOnly: false });
  for (const step of { 탭: ['prepareTabs'], 이전중: ['prepareTabs', 'setModeMoving'], 이전: ['prepareTabs', 'setModeMoving', 'migrateData'], 새방식: ['prepareTabs', 'setModeMoving', 'migrateData', 'setModeNew'] }[stage || '탭']) s.call(step);
  return s;
}
// 도구를 실행합니다. 중단하면 { stop: 이유 }, 실행이 끊기면 KILL 입니다.
const tool = (s, name) => { try { const r = s.call(name); return r === KILL ? KILL : copy(r); } catch (e) { return { stop: e.message }; } };
const refused = r => r !== KILL && typeof r.stop === 'string' && !/예상하지 못한/.test(r.stop);
const load = s => { const r = s.post({ action: 'load' }); if (!r.ok) throw new Error('조회 실패 ' + js(r)); return r.data; };
const modeOf = s => s.book.values('저장 정보')[1][0];
const old = s => { const v = s.book.values('데이터').map(r => r[0]).filter(x => x); return JSON.parse(v.map(x => x.replace(/^~\d+\/\d+:/, '')).join('')); };
const tabRows = s => SR.TABLES.reduce((n, t) => n + trim(s.book.values(SR.TABS[t].title)).length - 1, 0);
const tabs = s => js(s.book.sheets.filter(x => !['저장 정보', '이전 확인 목록'].includes(x.title)).map(x => [x.title, trim(x.rows)]));
const list = s => { const v = s.book.values('이전 확인 목록'); return v.slice(1).filter(r => r.some(x => x)).map(r => Object.fromEntries(v[0].map((h, i) => [h, r[i] || '']))); };
function pick(s, id, value) { const v = s.book.values('이전 확인 목록'), i = v.findIndex(r => r[6] === id && /모두 있는/.test(r[0])); s.book.setCell('이전 확인 목록', i, 5, value); }
const setCell = (s, title, rowId, column, f) => { const v = s.book.values(title), r = v.findIndex((x, i) => i && x[0] === rowId), c = v[0].indexOf(column); s.book.setCell(title, r, c, f(v[r][c])); };
let seq = 0;
function apply(s, edit) {
  const now = load(s), next = copy(now), intent = {}; edit(next, intent);
  const d = SR.diff(SR.flatten(now), SR.flatten(next), intent); if (d.odd) throw new Error('까닭 없이 없어진 자료');
  const r = s.post({ action: 'apply', requestId: 'm' + (++seq), ruleVersion: VERSION, changes: d.ops }); if (!r.ok) throw new Error(js(r)); return r;
}

const TESTS = {};
const down = (code, message) => () => { throw apiError(code, message); };
TESTS[1] = ['API 조회와 SpreadsheetApp 조회', () => {
  const s = newServer(rich(), '새방식'), api = s.count.get, a = s.post({ action: 'load' }), used = s.count.get - api;
  s.hooks.sheetRead = () => { throw new Error('쓰지 않아야 함'); }; same('API 로 읽을 때는 SpreadsheetApp 으로 값을 읽지 않음', s.post({ action: 'load' }), a);
  s.hooks = { apiRead: down(503, 'x') }; const b = s.post({ action: 'load' });
  check('응답 전체가 같음', a.ok && js(a) === js(b), [a, b]); same('API 를 부른 횟수', used, 3);
  const empty = newServer(base({ customers: [] }), '새방식'), x = empty.post({ action: 'load' }); empty.hooks.apiRead = down(503, 'x'); same('고객사가 없을 때도 같음', empty.post({ action: 'load' }), x);
}];
TESTS[2] = ['API 를 쓸 수 없을 때의 조회', () => {
  const s = newServer(rich(), '새방식'), want = js(s.post({ action: 'load' }));
  for (const [name, hook] of [['일시 장애', down(503, 'The service is currently unavailable.')], ['권한 오류', down(403, 'The caller does not have permission')], ['한도 오류', down(429, 'Quota exceeded')]]) {
    s.hooks = { apiRead: hook }; same(name, js(s.post({ action: 'load' })), want);
    let n = 0; s.hooks = { apiRead: () => { if (++n === 2) hook(); } }; same(name + ' - 자료를 읽을 때부터', js(s.post({ action: 'load' })), want);
    n = 0; s.hooks = { apiRead: () => { if (++n === 3) hook(); } }; same(name + ' - 버전을 다시 읽을 때', js(s.post({ action: 'load' })), want);
  }
  s.hooks = {}; const real = s.context.Sheets; s.context.Sheets = undefined; same('사용할 수 없음', js(s.post({ action: 'load' })), want); s.context.Sheets = real;
  const o = newServer(rich(), '탭'), w = js(o.post({ action: 'load' })); o.hooks.apiRead = down(503, 'x'); same('이전 방식의 조회', js(o.post({ action: 'load' })), w);
}];
TESTS[3] = ['API 조회 도중의 저장', () => {
  for (const [times, name] of [[1, '1회'], [3, '3회 연속']]) {
    const s = newServer(base(), '새방식'); let n = 0, reads = 0;
    s.hooks.apiDone = (_, ranges) => { if (!ranges.some(r => r.includes('컨택 이력'))) return; reads++; if (n >= times) return; n++; const h = s.hooks; s.hooks = {}; apply(s, d => { d.customers[0].memo = '도중' + n; d.customers[0].addresses[0].detail = '도중' + n; }); s.hooks = h; };
    const r = s.post({ action: 'load' });
    if (times === 1) same(name + ' - 다시 읽어 맞는 자료', [r.ok, r.data.customers[0].memo, r.data.customers[0].addresses[0].detail, reads], [true, '도중1', '도중1', 2]);
    else same(name + ' - corrupt-data', [r, reads], [{ ok: false, error: 'corrupt-data' }, 3]);
  }
}];
TESTS[4] = ['이력 번호 계산', () => {
  const l = (memo, more) => Object.assign({ cid: 'c1', addressId: 'a1', type: 'call', date: '2026-12-01', memo }, more), items = [l('가'), l('나'), l('가'), l('가', { cid: 'c2' }), l('가', { addressId: undefined }), l('가', { type: 'sms' }), l('가', { date: '2026-12-02' })];
  const a = SR.logIds(items);
  same('두 번 계산하면 같은 번호', SR.logIds(copy(items)), a); check('모두 다른 번호', new Set(a).size === items.length && a.every(SR.validId), a);
  same('순서를 바꾸면 같은 번호 묶음', SR.logIds(items.slice().reverse()).sort(), a.slice().sort());
  same('주소 없음은 빈 글자 · null 과 같음', SR.logIds([l('가', { addressId: '' })]).concat(SR.logIds([l('가', { addressId: null })])), [a[4], a[4]]);
  const used = { [a[0]]: items[0] }; check('이미 쓰는 번호와 같은 내용이면 다음 순번', SR.logIds([l('가')], used)[0] === a[2], SR.logIds([l('가')], used));
  let e = ''; try { SR.logIds([l('가')], { [a[0]]: l('다른 내용') }); } catch (x) { e = x.message; } same('다른 내용이 같은 번호가 되면 중단', e, 'storage-rules-log-id');
  const ids = data => load(newServer(data, '새방식')).customers.flatMap(c => c.logs.map(x => x.id)); same('이전을 두 번 해도 같은 번호', ids(rich()), ids(rich()));
}];
TESTS[5] = ['여러 모양이 든 자료의 이전', () => {
  const s = newServer(rich(), '이전중'), before = s.book.values('데이터'), r = tool(s, 'migrateData');
  check('대조 통과', !r.stop, r); same('「데이터」 탭 변화 없음 · 저장 형식', [js(s.book.values('데이터')) === js(before), modeOf(s)], [true, '이전 중']);
  same('허용하는 차이', r['허용하는 차이'], { '새 번호': 3 + 8 /* 주소 · 이력 */, '새 번호를 가리키는 값': 0, '중복 처리로 옮기지 않은 고객사': 0, '대표 좌표': 1, '빈 글자와 값 없음': r['허용하는 차이']['빈 글자와 값 없음'] });
  same('대표 좌표가 달라진 고객사', r['대표 좌표가 달라진 고객사'], ['목록 3번째']);
  same('새 방식으로 바뀜', tool(s, 'setModeNew'), { '저장 형식': '새 방식' });
  const now = load(s); same('따로 만든 비교로도 같음', shape(now), shape(rich()));
  const ids = now.customers.concat(now.trash).flatMap(c => c.addresses.concat(c.logs).map(x => x.id)); check('번호가 모두 있고 겹치지 않음', ids.every(SR.validId) && new Set(ids).size === ids.length, ids);
  same('대표 좌표 - 첫 주소의 좌표 · 주소에 없으면 원래 좌표', [now.customers[2].lat, now.customers[1].lat], [37.5, 36.6]);
}];
TESTS[6] = ['이전하고 역변환', () => {
  const s = newServer(rich(), '이전'), r = tool(s, 'reverseMigration');
  check('역변환 통과', !r.stop, r); same('처음 자료와 같음', shape(old(s)), shape(rich()));
  same('다시 이전 방식', [tool(s, 'setModeOld')['저장 형식'], js(load(s)) === js(old(s))], ['이전 방식', true]);
  // 크기가 줄어 남는 칸이 생기는 경우와 한 칸에 통째로 든 예전 형식
  const big = base(); big.customers[0].memo = '가'.repeat(45000); big.extra = []; const b = newServer(big, '새방식'); apply(b, d => { d.customers[0].memo = '짧게'; }); tool(b, 'setModeMoving'); check('칸이 줄어드는 역변환', !tool(b, 'reverseMigration').stop && old(b).customers[0].memo === '짧게' && b.book.values('데이터')[1][0] === '', b.logs);
  const one = newServer(base(), '탭'); one.book.sheet('데이터').rows = [[js(base())]]; for (const f of ['setModeMoving', 'migrateData', 'reverseMigration']) check('한 칸 형식 ' + f, !tool(one, f).stop, one.logs); same('한 칸 형식의 결과', shape(old(one)), shape(base()));
}];
TESTS[7] = ['이전한 뒤 저장하고 역변환', () => {
  const s = newServer(rich(), '새방식');
  apply(s, d => { d.customers[0].memo = '고친 메모'; d.customers[0].addresses[1].contactPhone = '010-2222-2222'; });
  apply(s, d => { d.customers.push(cust(11, { addresses: [addr('n1')], logs: [log({ id: 'nl', addressId: 'n1' })] })); });
  apply(s, (d, i) => { const [a, b] = d.customers; a.addresses = a.addresses.concat(b.addresses); a.logs = a.logs.concat(b.logs); d.customers = d.customers.filter(c => c !== b); i[b.id] = { into: a.id }; });
  apply(s, (d, i) => { d.trash = d.trash.filter(c => c.id !== 'c8'); i.c8 = { purge: true }; });
  apply(s, d => { const c = d.customers.find(x => x.id === 'c5'); d.customers = d.customers.filter(x => x !== c); d.trash.unshift(Object.assign(c, { deletedAt: '2026-12-24T00:00:00.000Z' })); });
  s.post({ action: 'appendLog', customerId: 'c3', logType: 'sms', logDate: '2026-12-24', logMemo: '이전 화면' });
  const want = load(s); tool(s, 'setModeMoving'); const r = tool(s, 'reverseMigration');
  same('새 방식 조회와 같음', js(old(s)), js(want)); same('소속 없는 행', r['소속 고객사가 없어 옮기지 않은 행'], 0);
  same('이전 방식의 조회도 같음', [tool(s, 'setModeOld')['저장 형식'], js(load(s)) === js(want)], ['이전 방식', true]);
}];
TESTS[8] = ['같은 번호의 주소가 두 고객사에 있음', () => {
  const data = base({ customers: [cust(1, { logs: [log({ addressId: 'a1', memo: '앞 이력' }), log({ id: '같은이력', memo: '앞 번호' })] }), cust(2, { addresses: [addr('a1', { address: '더미로 뒤' }), addr('b2')], logs: [log({ addressId: 'a1', memo: '뒤 이력' }), log({ addressId: 'b2' }), log({ id: '같은이력', memo: '뒤 번호' })] })] });
  const s = newServer(data, '새방식'), [a, b] = load(s).customers;
  same('앞의 고객사는 그대로', [a.addresses[0].id, a.logs[0].addressId], ['a1', 'a1']);
  same('양쪽 내용이 모두 남음', shape(load(s)), shape(data));
  check('뒤의 고객사는 새 번호이고 이력이 자기 주소를 가리킴', b.addresses[0].id !== 'a1' && b.logs[0].addressId === b.addresses[0].id && b.logs[1].addressId === 'b2' && b.addresses[0].address === '더미로 뒤' && b.logs[2].id !== '같은이력', b);
  const t = newServer(data, '탭'); tool(t, 'inspectData'); same('점검 목록에 적힘', list(t).map(x => [x['종류'], x['위치']]), [['같은 번호의 주소', '목록 1번째 · 목록 2번째'], ['같은 번호의 컨택 이력', '목록 1번째 · 목록 2번째']]);
}];
TESTS[9] = ['목록과 휴지통에 모두 있는 고객사', () => {
  const data = base({ trash: [cust(1, { name: '더미1 휴지통', deletedAt: '2026-12-01T00:00:00.000Z' })] });
  const s = newServer(data, '이전중'); let snap = tabs(s);
  check('점검하지 않으면 중단', refused(tool(s, 'migrateData')) && tabs(s) === snap, s.logs);
  tool(s, 'inspectData'); same('점검 목록', list(s).map(x => [x['종류'], x['고객사명'], x['처리']]), [['목록과 휴지통에 모두 있는 고객사', '더미1 / 더미1 휴지통', '']]);
  check('「처리」가 비어 있으면 중단', refused(tool(s, 'migrateData')) && tabs(s) === snap && tabRows(s) === 0, s.logs);
  pick(s, 'c1', '모름'); check('뜻을 알 수 없는 값이면 중단', refused(tool(s, 'migrateData')) && tabs(s) === snap, s.logs);
  for (const [value, want] of [['목록', [['c1', 'c2'], []]], ['휴지통', [['c2'], ['c1']]]]) {
    const t = newServer(data, '이전중'); tool(t, 'inspectData'); pick(t, 'c1', ' ' + value + ' '); tool(t, 'inspectData'); same(value + ' - 다시 점검해도 「처리」 유지', list(t)[0]['처리'], value);
    const r = tool(t, 'migrateData'); tool(t, 'setModeNew'); const d = load(t);
    same(value, [d.customers.map(c => c.id), d.trash.map(c => c.id), r['허용하는 차이']['중복 처리로 옮기지 않은 고객사']], [...want, 1]);
    same(value + ' - 주소 번호는 그대로', d.customers.concat(d.trash).find(c => c.id === 'c1').addresses[0].id, 'a1');
  }
}];
TESTS[10] = ['자동으로 정할 수 없는 자료', () => {
  const cases = {
    '목록 안에 같은 번호의 고객사': [base({ customers: [cust(1), cust(1, { addresses: [addr('z')], logs: [] })] }), '같은 번호의 고객사'],
    '휴지통 안에 같은 번호의 고객사': [base({ trash: [cust(7), cust(7, { addresses: [] })] }), '같은 번호의 고객사'],
    '고객사 번호가 숫자': [base({ customers: [cust(1, { id: 7 })] }), '번호로 쓸 수 없는 값'], '고객사 번호 없음': [base({ customers: [cust(1, { id: '' })] }), '번호로 쓸 수 없는 값'],
    '주소 번호가 예약된 이름': [base({ customers: [cust(1, { addresses: [addr('constructor')], logs: [] })] }), '번호로 쓸 수 없는 값'],
    '이력 번호가 숫자': [base({ customers: [cust(1, { logs: [log({ id: 3 })] })] }), '번호로 쓸 수 없는 값'], '폴더 번호 없음': [base({ manualFolders: [{ name: '폴더' }] }), '번호로 쓸 수 없는 값'],
    '한 고객사 안에 같은 번호의 주소': [base({ customers: [cust(1, { addresses: [addr('a1'), addr('a1')] })] }), '같은 번호의 주소'], '같은 번호의 폴더': [base({ manualFolders: [{ id: 'f', name: '1' }, { id: 'f', name: '2' }] }), '같은 번호의 폴더'],
    '분류 탭에 남는 값': [base({ categories: [{ id: 'k1', name: '분류1', color: '#1', icon: '별' }] }), '옮길 자리가 없는 값'], '정해지지 않은 묶음': [base({ 새묶음: [1] }), '옮길 자리가 없는 값'],
    '5만 자 초과': [base({ customers: [cust(1, { memo: '가'.repeat(50001) })] }), '5만 자를 넘는 칸'], '5만 자 초과(기타 열)': [base({ customers: [cust(1, { 부가: '가'.repeat(49995) })] }), '5만 자를 넘는 칸'],
    '빈 분류 목록': [base({ categories: [] }), '비어 있는 분류 목록'], '분류 목록 없음': [base({ categories: undefined }), '비어 있는 분류 목록'],
    '숫자로 든 이름': [base({ customers: [cust(1, { name: 123 })] }), '옮기면 달라지는 값'], '글자로 든 좌표': [base({ customers: [cust(1, { addresses: [addr('a1', { lat: '37.5' })] })] }), '옮기면 달라지는 값'],
    '주소 목록의 모양': [base({ customers: [cust(1, { addresses: { a: 1 } })] }), '모양이 다른 자료']
  };
  for (const [name, [data, kind]] of Object.entries(cases)) {
    const s = newServer(data, '이전중'), snap = tabs(s), r = tool(s, 'migrateData');
    check(name + ' - 아무것도 쓰지 않고 중단', refused(r) && r.stop.includes(kind) && tabs(s) === snap && s.count.batch === 2, [r, s.count.batch]);
    const v = tool(s, 'inspectData'); check(name + ' - 점검 목록에 있음', !v.stop && v['확인이 필요한 것'] >= 1 && list(s).some(x => x['종류'] === kind) && tabs(s) === snap, [v, s.logs]);
  }
  for (const [name, text] of [['읽을 수 없는 자료', '{"customers":[{"name":"더미비밀'], ['빈 탭', '']]) { const s = newServer(base(), '이전중'); s.book.sheet('데이터').rows = [[text]]; check(name, refused(tool(s, 'migrateData')) && refused(tool(s, 'inspectData')) && tabRows(s) === 0, s.logs); }
  const clean = newServer(base(), '탭'); same('처리할 것이 없으면 0건', [tool(clean, 'inspectData')['확인이 필요한 것'], list(clean).length], [0, 1]);
}];
TESTS[11] = ['할 수 없는 때의 이전과 역변환', () => {
  const no = (name, s, f) => { const snap = tabs(s), m = modeOf(s), r = tool(s, f); check(name, refused(r) && tabs(s) === snap && modeOf(s) === m, r); };
  no('이전 방식일 때 이전', newServer(base(), '탭'), 'migrateData'); no('이전 방식일 때 역변환', newServer(base(), '탭'), 'reverseMigration');
  no('새 방식일 때 이전', newServer(base(), '새방식'), 'migrateData'); no('새 방식일 때 역변환', newServer(base(), '새방식'), 'reverseMigration'); no('새 방식일 때 점검', newServer(base(), '새방식'), 'inspectData');
  no('새 탭에 자료가 있을 때 이전', newServer(base(), '이전'), 'migrateData'); no('이전하지 않고 역변환', newServer(base(), '이전중'), 'reverseMigration'); no('탭을 다시 만들기', newServer(base(), '탭'), 'prepareTabs');
  const s = newServer(base(), '이전'); s.book.sheets.push({ id: 77, title: '데이터 (전환 전)', rows: [['앞의 자료']], rowCount: 10, colCount: 2, frozen: 0 }); no('「데이터 (전환 전)」이 있을 때 역변환', s, 'reverseMigration');
  const t = newServer(base(), '이전'); tool(t, 'reverseMigration'); no('역변환을 마친 뒤 다시 역변환', t, 'reverseMigration');
  const b = newServer(base(), '이전중'); b.lockBusy = true; no('다른 저장이 진행 중', b, 'migrateData');
}];
TESTS[12] = ['이전 도중의 문제', () => {
  const run = hooks => { const s = newServer(rich(), '이전중'), first = s.count.batch + 1, before = js(s.book.values('데이터')); s.hooks = hooks(s, first); const r = tool(s, 'migrateData'); s.hooks = {}; return [s, r, js(s.book.values('데이터')) === before && modeOf(s) === '이전 중']; };
  const retry = (name, s, cancel) => { const c = cancel ? tool(s, 'cancelMigration') : {}, r = tool(s, 'migrateData'); check(name + ' - 다시 이전하면 통과', !c.stop && !r.stop && !tool(s, 'setModeNew').stop && shape(load(s)) === shape(rich()), [c, r]); };
  let [s, r, kept] = run((x, n) => ({ beforeBatch: i => { if (i === n) x.kill(); } })); same('쓰기 직전에 멈춤', [r === KILL, kept, tabRows(s)], [true, true, 0]); check('대조하지 않았으므로 새 방식 거부', refused(tool(s, 'setModeNew')), ''); retry('쓰기 직전에 멈춤', s, true);
  [s, r, kept] = run((x, n) => ({ afterBatch: i => { if (i === n) x.kill(); } })); same('쓰기 직후에 멈춤', [r === KILL, kept, tabRows(s) > 0], [true, true, true]); check('새 방식 · 바로 다시 이전은 거부', refused(tool(s, 'setModeNew')) && refused(tool(s, 'migrateData')) && refused(tool(s, 'reverseMigration')), s.logs); retry('쓰기 직후에 멈춤', s, true);
  [s, r, kept] = run((x, n) => ({ beforeBatch: i => { if (i === n) throw apiError(503, 'x'); } })); same('쓰기 오류', [refused(r), kept, tabRows(s)], [true, true, 0]); retry('쓰기 오류', s, true);
  [s, r, kept] = run((x, n) => ({ afterBatch: i => { if (i === n) throw apiError(503, 'x'); } })); same('쓴 뒤에 온 오류', [refused(r), kept, tabRows(s)], [true, true, 0]); retry('쓴 뒤에 온 오류', s, false);
  [s, r, kept] = run((x, n) => ({ afterBatch: i => { if (i === n) setCell(x, '고객사', 'c1', '메모', () => '다른 값'); } })); same('다시 읽은 값 한 칸이 다름', [refused(r) && /memo/.test(r.stop), kept, tabRows(s)], [true, true, 0]); retry('다시 읽은 값이 다름', s, true);
  [s, r, kept] = run((x, n) => ({ afterBatch: i => { if (i === n) setCell(x, '고객사', 'c1', '메모', () => '다른 값'); }, beforeBatch: i => { if (i > n) throw apiError(503, 'x'); } })); same('비우지도 못함', [refused(r) && /cancelMigration/.test(r.stop), kept, tabRows(s) > 0], [true, true, true]); retry('비우지도 못함', s, true);
  [s, r, kept] = run((x, n) => ({ apiRead: () => { if (x.count.batch === n) throw apiError(503, 'x'); } })); check('다시 읽지 못함', refused(r) && kept, r); retry('다시 읽지 못함', s, true);
  [s, r, kept] = run((x, n) => ({ apiRead: () => { if (x.count.batch === n) throw apiError(429, 'x'); } })); check('분당 요청 한도 초과 - 다시 실행할 때를 알림', refused(r) && kept && /1분 뒤/.test(r.stop), r); retry('분당 요청 한도 초과', s, true);
}];
TESTS[13] = ['역변환 도중의 문제', () => {
  const run = hooks => {
    const s = newServer(rich(), '새방식'), first = js(trim(s.book.values('데이터'))); apply(s, d => { d.customers[0].memo = '새 방식에서 고침'; }); const want = js(load(s)); tool(s, 'setModeMoving');
    s.hooks = hooks(s, s.count.batch); const r = tool(s, 'reverseMigration'); s.hooks = {}; return { s, r, first, want };
  };
  const backup = s => js(trim(s.book.values('데이터 (전환 전)') || []));
  // 묶음 1 은 복사, 2 는 「데이터」 탭 쓰기입니다.
  for (const [name, hooks, killed] of [
    ['복사하기 전에 멈춤', (x, n) => ({ beforeBatch: i => { if (i === n + 1) x.kill(); } }), true], ['복사한 뒤 멈춤', (x, n) => ({ afterBatch: i => { if (i === n + 1) x.kill(); } }), true],
    ['쓰기 전에 멈춤', (x, n) => ({ beforeBatch: i => { if (i === n + 2) x.kill(); } }), true], ['쓴 뒤 멈춤', (x, n) => ({ afterBatch: i => { if (i === n + 2) x.kill(); } }), true],
    ['쓰기 오류', (x, n) => ({ beforeBatch: i => { if (i === n + 2) throw apiError(503, 'x'); } }), false], ['다시 읽은 값이 다름', (x, n) => ({ afterBatch: i => { if (i === n + 2) x.book.setCell('데이터', 0, 0, x.book.values('데이터')[0][0].replace('새 방식에서 고침', '다른 값')); } }), false],
    ['되돌리지도 못함', (x, n) => ({ beforeBatch: i => { if (i === n + 3) throw apiError(503, 'x'); }, afterBatch: i => { if (i === n + 2) x.book.setCell('데이터', 0, 0, '깨짐'); } }), false]]) {
    const { s, r, first, want } = run(hooks), copied = name !== '복사하기 전에 멈춤';
    check(name + ' - 중단하고 「이전 중」', (killed ? r === KILL : refused(r)) && modeOf(s) === '이전 중', r);
    check(name + ' - 처음 자료가 남아 있음', copied ? backup(s) === first : js(trim(s.book.values('데이터'))) === first, '');
    if (!killed && name !== '되돌리지도 못함') check(name + ' - 「데이터」 탭을 처음 자료로 되돌림', js(trim(s.book.values('데이터'))) === first, '');
    check(name + ' - 끝나지 않은 채로는 저장 형식을 바꾸지 않음', refused(tool(s, 'setModeOld')) && refused(tool(s, 'cancelMigration')), s.logs);
    const again = tool(s, 'reverseMigration'); check(name + ' - 다시 실행하면 통과', !again.stop && js(old(s)) === want && backup(s) === first && !tool(s, 'setModeOld').stop, again);
  }
}];
TESTS[14] = ['휴지통 201건의 역변환', () => {
  const day = i => new Date(Date.UTC(2026, 0, 1) + i * 3600000).toISOString(), s = newServer(base({ trash: Array.from({ length: 200 }, (_, i) => ({ id: 't' + i, name: '더미', deletedAt: day(i), addresses: [], logs: [] })) }), '새방식');
  apply(s, d => { const c = d.customers.pop(); d.trash.unshift(Object.assign(c, { deletedAt: day(500) })); });
  tool(s, 'setModeMoving'); const r = tool(s, 'reverseMigration'), d = old(s);
  same('최근 200건', [d.trash.length, d.trash[0].id, d.trash[199].id, r['새 탭에만 남은 휴지통']], [200, 'c2', 't1', 1]);
  same('새 탭에는 201건', s.book.values('고객사').filter(x => x[1] === '휴지통').length, 201);
}];
TESTS[15] = ['「확인 중」 · 저장 중단과 「이전 중」', () => {
  const pend = () => { const s = newServer(base(), '새방식'), n = s.count.batch + 1; s.hooks.afterBatch = i => { if (i === n) s.kill(); }; try { apply(s, d => { d.customers[0].memo = '멈춘 저장'; }); } catch (e) {} s.hooks = {}; return s; };
  let s = pend(); check('「확인 중」이 남음', !!s.properties.STORAGE_PENDING_REQUEST, s.properties);
  let r = tool(s, 'setModeMoving'); same('마무리한 뒤 바뀜', [r['확인 중인 요청'], modeOf(s), s.properties.STORAGE_PENDING_REQUEST === undefined], ['없음', '이전 중', true]);
  check('저장된 값이 역변환에 들어감', !tool(s, 'reverseMigration').stop && old(s).customers[0].memo === '멈춘 저장', s.logs);
  s = pend(); setCell(s, '고객사', 'c1', '메모', () => '섞인 값'); r = tool(s, 'setModeMoving'); same('어긋나 있으면 저장 전 값으로 되돌린 뒤 바뀜', [r['확인 중인 요청'], modeOf(s), s.book.values('고객사')[1][5]], ['없음', '이전 중', '메모1']);
  s = pend(); s.hooks.apiRead = (_, ranges) => { if (ranges && ranges.some(x => x.includes('변경 기록'))) throw apiError(503, 'x'); }; r = tool(s, 'setModeMoving'); s.hooks = {}; same('마무리하지 못해도 바뀌고 기록이 남음', [r['확인 중인 요청'], modeOf(s)], ['남음', '이전 중']);
  check('역변환 · 이전 방식 거부', refused(tool(s, 'reverseMigration')) && refused(tool(s, 'setModeOld')), s.logs); same('다시 실행하면 마무리', [tool(s, 'setModeMoving')['확인 중인 요청'], !tool(s, 'reverseMigration').stop], ['없음', true]);
  s = pend(); s.properties.STORAGE_HALTED = '{"requestId":"x"}'; const p = s.properties.STORAGE_PENDING_REQUEST; r = tool(s, 'setModeMoving');
  same('저장 중단 상태에서 바뀌고 두 기록이 남음', [r['저장 중단'], modeOf(s), s.properties.STORAGE_PENDING_REQUEST === p, !!s.properties.STORAGE_HALTED], ['남음', '이전 중', true, true]);
  let snap = tabs(s); check('역변환 거부', refused(tool(s, 'reverseMigration')) && tabs(s) === snap, s.logs);
  delete s.properties.STORAGE_HALTED; delete s.properties.STORAGE_PENDING_REQUEST; check('복구한 뒤에는 역변환', !tool(s, 'reverseMigration').stop && !tool(s, 'setModeOld').stop, s.logs);
  s = newServer(base(), '새방식'); s.book.setCell('주소', 0, 3, '바뀐 제목'); same('자료 탭의 제목이 바뀌어도 저장을 막을 수 있음', [tool(s, 'setModeMoving')['저장 형식'], modeOf(s)], ['이전 중', '이전 중']); check('이때 역변환은 거부', !!tool(s, 'reverseMigration').stop && !s.book.sheet('데이터 (전환 전)'), s.logs);
}];
TESTS[17] = ['실행 기록과 반환값', () => {
  const words = ['비밀이름', '비밀주소', '비밀담당', '010-7777-7777', '비밀메모'], secret = more => base(Object.assign({ customers: [cust(1, { name: '비밀이름', memo: '비밀메모', lat: 1, addresses: [addr('a1', { address: '비밀주소', contactName: '비밀담당', contactPhone: '010-7777-7777' })], logs: [log({ memo: '비밀메모' })], 비밀메모: { 비밀이름: 1 } })] }, more));
  const said = []; const run = (s, ...names) => { for (const n of names) said.push(js(tool(s, n))); said.push(...s.logs, ...s.errors); };
  let s = newServer(secret(), '탭'); run(s, 'checkPermissions', 'inspectData', 'setModeMoving', 'migrateData', 'setModeNew', 'setModeMoving', 'reverseMigration', 'setModeOld', 'cancelMigration', 'migrateData');
  check('모두 끝까지 실행됨', s.logs.filter(x => x.startsWith('[완료]')).length === 9, s.logs); // 탭 만들기를 더해 아홉이고, 마지막 둘은 거부입니다.
  s = newServer(secret(), '이전중'); let n = s.count.batch + 1; s.hooks.afterBatch = i => { if (i === n) setCell(s, '고객사', 'c1', '기타', v => v.replace('1}', '2}')); }; run(s, 'migrateData'); check('다른 값의 이름도 「기타」로만 적음', s.logs.some(x => /기타/.test(x)), s.logs);
  s = newServer(secret({ trash: [cust(1, { name: '비밀이름' })], categories: [], 새묶음: ['비밀이름'] }), '이전중'); run(s, 'migrateData', 'inspectData', 'migrateData');
  s = newServer(base(), '이전중'); s.book.sheet('데이터').rows = [['비밀이름 비밀메모{']]; run(s, 'migrateData', 'inspectData');
  s = newServer(secret(), '이전중'); s.hooks.beforeBatch = () => { throw apiError(400, 'Invalid value 비밀이름'); }; run(s, 'migrateData', 'inspectData', 'setModeOld');
  s = newServer(secret(), '이전'); s.book.setCell('고객사', 1, 1, '비밀이름'); run(s, 'reverseMigration', 'setModeNew', 'setModeOld');
  // 「새 방식」 복귀와 새로 더한 거부 문구
  s = newServer(secret(), '새방식'); n = s.count.batch + 3; s.hooks.beforeBatch = i => { if (i === n) throw apiError(400, 'Invalid value 비밀이름'); }; run(s, 'setModeMoving', 'reverseMigration'); s.hooks = {};
  run(s, 'setModeOld', 'cancelMigration', 'setModeNew', 'setModeMoving', 'reverseMigration', 'reverseMigration', 'setModeNew', 'setModeMoving'); drop(s, BACKUP); run(s, 'reverseMigration', 'setModeNew');
  s = newServer(secret(), '새방식'); run(s, 'setModeMoving', 'reverseMigration', 'setModeOld', 'inspectData', 'setModeMoving', 'reverseMigration', 'setModeNew', 'cancelMigration', 'migrateData');
  s = newServer(secret(), '이전'); run(s, 'setModeOld'); saveOld(s, d => { d.customers[0].memo = '비밀메모 2'; }); run(s, 'setModeMoving', 'reverseMigration', 'setModeNew');
  s = newServer(secret(), '이전중'); addBackup(s); run(s, 'migrateData', 'inspectData');
  const hit = said.filter(x => words.some(w => x.includes(w))); check('이름 · 주소 · 연락처 · 메모가 없음(' + said.length + '줄)', said.length > 40 && !hit.length, hit);
}];
TESTS[18] = ['이전 도구를 웹 요청으로 부름', () => {
  const s = newServer(base(), '탭'), names = [...MIGRATION.matchAll(/^function (\w+)\(/gm)].map(m => m[1]), snap = s.book.snapshot();
  const open = names.filter(n => !n.endsWith('_')); same('편집기에서 고를 수 있는 함수', open, ['checkPermissions', 'prepareTabs', 'inspectData', 'setModeMoving', 'migrateData', 'setModeNew', 'cancelMigration', 'reverseMigration', 'setModeOld']);
  const bad = names.concat('createStorageTabs_', 'setStorageMode_').filter(n => js(s.post({ action: n })) !== js({ ok: false, error: 'unknown-action' })); check('모두 unknown-action', !bad.length && s.book.snapshot() === snap, bad);
  check('인수가 없음', open.every(n => s.context[n].length === 0), open);
  check('Code.js 와 이름이 겹치지 않음', names.every(n => !new RegExp('^function ' + n + '\\(', 'm').test(read('apps-script/Code.js'))), names);
}];
TESTS[22] = ['편집기용 함수로 「새 방식」', () => {
  const no = (name, s) => { const m = modeOf(s), r = tool(s, 'setModeNew'); check(name, refused(r) && modeOf(s) === m, r); };
  no('이전하지 않음', newServer(base(), '이전중')); no('이전 방식에서 바로', newServer(base(), '탭'));
  let s = newServer(base(), '이전중'), n = s.count.batch + 1; s.hooks.afterBatch = i => { if (i === n) setCell(s, '고객사', 'c1', '고객사명', () => '다름'); }; tool(s, 'migrateData'); s.hooks = {}; no('대조 실패', s);
  s = newServer(base(), '이전'); s.book.sheet('데이터').rows = dataRows(base({ customers: [cust(1)] })); no('이전 뒤 「데이터」가 바뀜', s);
  s = newServer(base(), '이전'); setCell(s, '주소', 'a1', '주소', () => '직접 고침'); no('이전 뒤 새 탭이 바뀜', s);
  s = newServer(base(), '이전'); same('대조 통과', [tool(s, 'setModeNew'), modeOf(s), load(s).customers.length], [{ '저장 형식': '새 방식' }, '새 방식', 2]);
  s = newServer(base(), '이전'); s.hooks.beforeBatch = () => { throw apiError(503, 'x'); }; check('바꾸지 못하면 다시 할 수 있음', !!tool(s, 'setModeNew').stop && modeOf(s) === '이전 중', s.logs); s.hooks = {}; check('다시 실행하면 바뀜', !tool(s, 'setModeNew').stop && modeOf(s) === '새 방식', s.logs);
}];
TESTS[23] = ['편집기용 함수로 「이전 방식」', () => {
  let s = newServer(base(), '새방식'); check('새 방식에서 바로는 거부', refused(tool(s, 'setModeOld')) && modeOf(s) === '새 방식', s.logs);
  apply(s, d => { d.customers[0].memo = 'x'; }); tool(s, 'setModeMoving'); check('새 방식을 쓴 뒤 역변환하지 않음', refused(tool(s, 'setModeOld')) && modeOf(s) === '이전 중', s.logs);
  const rec = s.properties.STORAGE_MIGRATION; delete s.properties.STORAGE_MIGRATION; check('기록이 없어도 변경 기록이 있으면 거부', refused(tool(s, 'setModeOld')) && refused(tool(s, 'cancelMigration')), s.logs); s.properties.STORAGE_MIGRATION = rec;
  tool(s, 'reverseMigration'); same('역변환 통과', [tool(s, 'setModeOld')['저장 형식'], modeOf(s)], ['이전 방식', '이전 방식']);
  s.post({ action: 'save', payload: js(base()) }); tool(s, 'setModeMoving'); same('되돌린 뒤에는 다시 오갈 수 있음', tool(s, 'setModeOld')['저장 형식'], '이전 방식');
  s = newServer(base(), '이전'); same('이전만 하고 전환하지 않음', [tool(s, 'setModeOld')['저장 형식'], load(s).customers.length], ['이전 방식', 2]);
  s = newServer(base(), '이전'); tool(s, 'setModeNew'); tool(s, 'setModeMoving'); tool(s, 'reverseMigration'); s.book.sheet('데이터').rows = dataRows(base({ customers: [] })); check('역변환한 뒤 「데이터」가 바뀜', refused(tool(s, 'setModeOld')) && modeOf(s) === '이전 중', s.logs);
  s = newServer(base(), '새방식'); s.book.sheets = s.book.sheets.filter(x => ['시트1', '데이터'].includes(x.title)); check('새 방식을 쓰던 탭을 지운 뒤 탭 만들기는 거부', refused(tool(s, 'prepareTabs')), s.logs);
}];
TESTS[24] = ['이전 취소', () => {
  let s = newServer(base(), '새방식'), snap = tabs(s); check('새 방식일 때 거부', refused(tool(s, 'cancelMigration')) && tabs(s) === snap, s.logs);
  tool(s, 'setModeMoving'); check('새 방식을 쓴 뒤 거부(저장한 것이 없어도)', refused(tool(s, 'cancelMigration')) && tabs(s) === snap, s.logs);
  for (const back of [false, true]) {
    s = newServer(rich(), '이전'); const data = js(s.book.values('데이터')); if (back) tool(s, 'setModeOld');
    const r = tool(s, 'cancelMigration'); same((back ? '이전 방식' : '이전 중') + ' - 새 탭이 비고 「데이터」는 그대로', [r['비운 행'] > 0, tabRows(s), js(s.book.values('데이터')) === data, s.book.values('고객사')[0][0]], [true, 0, true, '고객사ID']);
    if (back) tool(s, 'setModeMoving'); check('취소한 뒤 새 방식은 거부 · 다시 이전하면 통과', refused(tool(s, 'setModeNew')) && !tool(s, 'migrateData').stop && !tool(s, 'setModeNew').stop && shape(load(s)) === shape(rich()), s.logs);
  }
  s = newServer(base(), '이전중'); same('이전하기 전', tool(s, 'cancelMigration'), { '비운 행': 0 });
}];
TESTS[25] = ['휴지통 고객사의 옛 담당자 목록', () => {
  const data = base({ trash: [cust(9, { addresses: [addr('b9'), addr('a1')], contacts: [{ name: '옛담당', phone: '010-1111-1111', addressId: 'a1' }, { name: '다른', phone: '', addressId: 'b9' }], logs: [log({ addressId: 'a1' })], deletedAt: '2026-12-01T00:00:00.000Z' })] });
  const s = newServer(data, '이전중'), r = tool(s, 'migrateData'); tool(s, 'setModeNew'); const t = load(s).trash[0];
  check('새 번호를 가리킴', t.addresses[1].id !== 'a1' && t.contacts[0].addressId === t.addresses[1].id && t.contacts[1].addressId === 'b9' && t.logs[0].addressId === t.addresses[1].id, t);
  same('가리키는 값의 수', r['허용하는 차이']['새 번호를 가리키는 값'], 2); same('나머지는 그대로', shape(load(s)), shape(data));
}];
TESTS['대조'] = ['대조가 어긋남을 잡는지', () => {
  const change = { '이름': ['고객사', 'c1', '고객사명', () => '다른 이름'], '전화번호': ['주소', 'a1', '담당자 연락처', () => '010-2222-2222'], '이력 메모': ['컨택 이력', '남은번호', '메모', v => v + '.'], '주소 순서': ['주소', 'a1', '순서', () => '9'], '분류 색상': ['분류', 'k1', '색상', () => '#111112'], '옛 담당자 목록': ['고객사', 'c1', '기타', v => v.replace('옛담당', '새담당')],
    '좌표': ['주소', 'b1', '위도', () => '35.21'], '휴지통 상태': ['고객사', 'c9', '상태', () => '사용'], '이력의 주소': ['컨택 이력', '남은번호', '주소ID', () => 'a1'], '폴더 순서': ['폴더', 'f2', '순서', () => '5'], '경유지': ['이동 경로', 'r1', '경유지', () => '[]'], '이력의 고객사': ['컨택 이력', '남은번호', '고객사ID', () => 'c2'], '원래 좌표': ['고객사', 'c2', '기타', () => ''] };
  for (const [name, [title, id, column, f]] of Object.entries(change)) {
    const s = newServer(rich(), '이전중'), n = s.count.batch + 1; let hit = false; s.hooks.afterBatch = i => { if (i === n) { const was = js(s.book.values(title)); setCell(s, title, id, column, f); hit = js(s.book.values(title)) !== was; } };
    const r = tool(s, 'migrateData'); check(name, hit && refused(r) && /다릅니다/.test(r.stop) && tabRows(s) === 0, [hit, r]);
  }
}];

// ── 되돌리기와 「새 방식」 복귀 ──
const BACKUP = '데이터 (전환 전)', NEW_TABS = SR.TABLES.map(t => SR.TABS[t].title).concat('변경 기록', '저장 정보');
const drop = (s, ...titles) => { s.book.sheets = s.book.sheets.filter(x => !titles.includes(x.title)); };
const rename = (s, from, to) => { s.book.sheets = s.book.sheets.map(x => x.title === from ? Object.assign({}, x, { title: to }) : x); };
const pass = (s, ...names) => names.every(n => { const r = tool(s, n); return r !== KILL && !r.stop; });
const record = s => s.properties.STORAGE_MIGRATION || '{}';
const rowsText = (s, title) => js(trim(s.book.values(title) || []));
// 이전 방식의 화면처럼 전체를 저장하고 저장한 자료를 돌려줍니다.
function saveOld(s, edit) { const d = load(s); edit(d); const r = s.post({ action: 'save', payload: js(d) }); if (!r.ok) throw new Error(js(r)); return d; }
// 거부하고 모든 탭과 진행 기록이 그대로인지 봅니다.
function refuse(name, s, ...names) { for (const n of names) { const snap = s.book.snapshot(), rec = record(s), r = tool(s, n); check(name + ' - ' + n + ' 거부 · 변화 없음', refused(r) && s.book.snapshot() === snap && record(s) === rec, r); } }
const killAtRecord = (s, name) => { s.hooks.setProperty = k => { if (k === 'STORAGE_MIGRATION') s.kill(); }; const r = tool(s, name); s.hooks = {}; return r === KILL; };
const addBackup = s => { s.book.sheets.push({ id: 77, title: BACKUP, rows: [['앞의 자료']], rowCount: 10, colCount: 2, frozen: 0 }); };
const editOld = d => { d.customers[0].memo = '되돌린 뒤 고침'; d.customers.push(cust(21)); };

TESTS[27] = ['되돌리기를 마친 뒤의 역변환', () => {
  for (const [name, act] of [['탭을 삭제', s => drop(s, BACKUP)], ['탭 이름을 바꿈', s => rename(s, BACKUP, '보관')], ['탭을 그대로 둠', () => {}]]) {
    const s = newServer(rich(), '새방식'); apply(s, d => { d.customers[0].memo = '새 방식에서 고침'; });
    check(name + ' - 되돌리기', pass(s, 'setModeMoving', 'reverseMigration', 'setModeOld'), s.logs); const want = js(saveOld(s, editOld));
    act(s); tool(s, 'setModeMoving'); refuse(name, s, 'reverseMigration', 'setModeNew');
    check(name + ' - 갈 수 있는 함수와 다시 전환하는 순서를 알림', /setModeOld/.test(s.logs[s.logs.length - 1]) && /prepareTabs/.test(s.logs[s.logs.length - 1]), s.logs);
    check(name + ' - 마지막으로 저장한 자료가 조회됨', pass(s, 'setModeOld') && js(load(s)) === want, s.logs);
  }
}];
const memo = text => d => { d.customers[0].memo = text; };
const FULL = ['setModeMoving', 'reverseMigration', 'setModeOld'];
// 역변환 도중의 일곱 가지 멈춤입니다. from 은 「다시 읽은 값이 다름」에서 바꿀 글자, changed 는 「데이터」 탭이 바뀐 채로 남는지입니다.
const HALTS = from => [
  ['복사하기 전에 멈춤', (x, n) => ({ beforeBatch: i => { if (i === n + 1) x.kill(); } }), false], ['복사한 뒤 멈춤', (x, n) => ({ afterBatch: i => { if (i === n + 1) x.kill(); } }), false],
  ['쓰기 전에 멈춤', (x, n) => ({ beforeBatch: i => { if (i === n + 2) x.kill(); } }), false], ['쓴 뒤 멈춤', (x, n) => ({ afterBatch: i => { if (i === n + 2) x.kill(); } }), true],
  ['쓰기 오류', (x, n) => ({ beforeBatch: i => { if (i === n + 2) throw apiError(503, 'x'); } }), false],
  ['다시 읽은 값이 다름', (x, n) => ({ afterBatch: i => { if (i === n + 2) { const v = x.book.values('데이터')[0][0]; if (!v.includes(from)) throw new Error('바꿀 글자가 없음'); x.book.setCell('데이터', 0, 0, v.replace(from, '다른 값')); } } }), false],
  ['되돌리지도 못함', (x, n) => ({ beforeBatch: i => { if (i === n + 3) throw apiError(503, 'x'); }, afterBatch: i => { if (i === n + 2) x.book.setCell('데이터', 0, 0, '깨짐'); } }), true]];
// 역변환을 멈추게 합니다. 멈추지 않으면 시험이 성립하지 않으므로 오류로 냅니다.
function halt(s, hooks) { s.hooks = hooks(s, s.count.batch); const r = tool(s, 'reverseMigration'); s.hooks = {}; if (r !== KILL && !r.stop) throw new Error('역변환이 멈추지 않음'); }

TESTS[28] = ['「새 방식」 복귀', () => {
  const s = newServer(rich(), '새방식'), first = rowsText(s, '데이터'); apply(s, memo('첫 저장'));
  for (const n of [1, 2]) {
    const was = js(load(s)); check(n + '번째 - 돌아가면 조회가 그대로', pass(s, 'setModeMoving', 'setModeNew') && modeOf(s) === '새 방식' && js(load(s)) === was, s.logs);
    apply(s, d => { d.customers[0].memo = '돌아간 뒤 ' + n; d.customers.push(cust(30 + n, { logs: [log({ id: 'nl' + n, addressId: 'a' + (30 + n) })] })); }); check(n + '번째 - 저장됨', load(s).customers[0].memo === '돌아간 뒤 ' + n, '');
  }
  const want = js(load(s)); check('되돌린 자료가 마지막 새 방식 조회와 같음', pass(s, ...FULL) && js(load(s)) === want && rowsText(s, BACKUP) === first, s.logs);
}];
// 돌아가서 저장하고 되돌리기 전체를 두 번 되풀이합니다.
function returnAndReverse(name, s, first) {
  for (const n of [1, 2]) {
    const was = shape(load(s)), r = apply(s, memo('돌아간 뒤 저장 ' + n)); check(name + ' - ' + n + '번째 저장', r.ok && shape(load(s)) !== was, r);
    const want = js(load(s)); tool(s, 'setModeMoving'); refuse(name + ' - ' + n + '번째 역변환하기 전', s, 'setModeOld');
    check(name + ' - ' + n + '번째 역변환 통과', pass(s, 'reverseMigration') && js(old(s)) === want && rowsText(s, BACKUP) === first, s.logs);
    if (n === 1) check(name + ' - 다시 돌아감', pass(s, 'setModeNew') && js(load(s)) === want, s.logs);
    else check(name + ' - 되돌린 자료가 마지막 새 방식 조회와 같음', pass(s, 'setModeOld') && js(load(s)) === want, s.logs);
  }
}
TESTS[29] = ['역변환이 멈춘 뒤의 「새 방식」 복귀', () => {
  for (const [name, hooks] of HALTS('새 방식에서 고침')) {
    const s = newServer(rich(), '새방식'), first = rowsText(s, '데이터'); apply(s, memo('새 방식에서 고침')); const want = js(load(s)); tool(s, 'setModeMoving'); halt(s, hooks);
    const r = tool(s, 'setModeNew'); check(name + ' - 돌아가면 조회가 그대로이고 탭을 삭제하지 말라고 안내', !r.stop && js(load(s)) === want && /삭제하면 다시 되돌릴 수 없습니다/.test(r['안내']), r);
    returnAndReverse(name, s, first);
  }
}];
TESTS[30] = ['역변환을 통과한 뒤의 「새 방식」 복귀', () => {
  const s = newServer(rich(), '새방식'), first = rowsText(s, '데이터'); apply(s, memo('새 방식에서 고침')); const want = js(load(s)); check('역변환 통과', pass(s, 'setModeMoving', 'reverseMigration'), s.logs);
  const r = tool(s, 'setModeNew'); check('돌아가면 조회가 그대로이고 탭을 삭제하지 말라고 안내', !r.stop && js(load(s)) === want && /삭제하면 다시 되돌릴 수 없습니다/.test(r['안내']), r); returnAndReverse('통과한 뒤', s, first);
}];
TESTS[31] = ['「새 방식」 복귀의 거부와 멈춤', () => {
  for (const reversed of [false, true]) {
    const make = () => { const s = newServer(rich(), '새방식'), first = rowsText(s, '데이터'); apply(s, memo('새 방식에서 고침')); const want = js(load(s)); tool(s, 'setModeMoving'); if (reversed) tool(s, 'reverseMigration'); return { s, first, want }; };
    const at = reversed ? '역변환을 통과한 뒤 - ' : '역변환하기 전 - ', kept = (name, s) => { const snap = s.book.snapshot(), rec = record(s), r = tool(s, 'setModeNew'); check(at + name + ' - 거부 · 변화 없음', r !== KILL && !!r.stop && s.book.snapshot() === snap && record(s) === rec && modeOf(s) === '이전 중', r); };
    for (const [name, act] of [['「확인 중」', s => { s.properties.STORAGE_PENDING_REQUEST = js({ requestId: 'x', at: '2026-12-24T00:00:00.000Z' }); }], ['저장 중단', s => { s.properties.STORAGE_HALTED = '{"requestId":"x"}'; }], ['새 탭의 제목이 바뀜', s => s.book.setCell('주소', 0, 3, '바뀐 제목')], ['읽을 수 없는 값', s => setCell(s, '고객사', 'c1', '기타', () => '{깨짐')]]) { const { s } = make(); act(s); kept(name, s); }
    for (const [name, hooks] of [
      ['저장 형식을 쓰기 전의 오류', () => ({ beforeBatch: () => { throw apiError(503, 'x'); } })], ['저장 형식을 쓴 뒤의 오류', () => ({ afterBatch: () => { throw apiError(503, 'x'); } })],
      ['진행 기록을 적은 직후에 멈춤', s => { let wrote = false; return { setProperty: k => { if (k === 'STORAGE_MIGRATION') wrote = true; }, apiRead: () => { if (wrote) s.kill(); } }; }], ['저장 형식을 쓴 직후에 멈춤', s => ({ afterBatch: () => s.kill() })]]) {
      const { s, first, want } = make(), before = record(s); s.hooks = hooks(s); const r = tool(s, 'setModeNew'); s.hooks = {}; check(at + name + ' - 멈춤', r === KILL || !!r.stop, r);
      if (name === '진행 기록을 적은 직후에 멈춤') { check(at + name + ' - 기록만 바뀜', record(s) !== before || !reversed, [before, record(s)]); check(at + name + ' - 바로 「이전 방식」은 거부', refused(tool(s, 'setModeOld')), s.logs); }
      check(at + name + ' - 다시 실행하면 「새 방식」이고 자료가 그대로', pass(s, 'setModeNew') && modeOf(s) === '새 방식' && js(load(s)) === want, s.logs);
      apply(s, memo('멈춘 뒤 저장')); const last = js(load(s)); check(at + name + ' - 되돌리기 전체', pass(s, ...FULL) && js(load(s)) === last && rowsText(s, BACKUP) === first, s.logs);
    }
  }
}];
TESTS[32] = ['「새 방식」을 쓰지 않고 돌아가 저장한 뒤의 역변환', () => {
  const s = newServer(rich(), '이전'); tool(s, 'setModeOld'); const want = js(saveOld(s, editOld)); tool(s, 'setModeMoving'); refuse('저장한 뒤', s, 'reverseMigration', 'setModeNew');
  check('마지막으로 저장한 자료가 조회됨', pass(s, 'setModeOld') && js(load(s)) === want, s.logs);
  const t = newServer(rich(), '이전'); check('저장하지 않았으면 통과', pass(t, 'setModeOld', 'setModeMoving', 'reverseMigration', 'setModeOld') && shape(load(t)) === shape(rich()), t.logs);
}];
TESTS[33] = ['「새 방식」을 쓰지 않고 시작한 역변환', () => {
  for (const [name, hooks, changed] of HALTS('메모2').concat([['통과한 뒤', null, true]])) {
    const make = () => { const s = newServer(rich(), '이전'), first = rowsText(s, '데이터'); if (hooks) halt(s, hooks); else tool(s, 'reverseMigration'); check(name + ' - 「데이터」 탭의 상태', (rowsText(s, '데이터') !== first) === changed, ''); return { s, first }; };
    let { s, first } = make(); check(name + ' - 「새 방식」으로 감', pass(s, 'setModeNew') && shape(load(s)) === shape(rich()), s.logs); returnAndReverse(name, s, first);
    s = make().s; if (changed && hooks) refuse(name, s, 'setModeOld', 'cancelMigration'); else check(name + ' - 「이전 방식」으로 감', pass(s, 'setModeOld') && shape(load(s)) === shape(rich()), s.logs);
    s = make().s; setCell(s, '주소', 'a1', '주소', () => '직접 고침'); refuse(name + ' · 새 탭을 직접 고침', s, 'setModeNew', 'reverseMigration');
    if (changed) refuse(name + ' · 새 탭을 직접 고침', s, 'setModeOld'); setCell(s, '주소', 'a1', '주소', () => '더미로 a1'); check(name + ' · 고친 값을 되돌리면 「새 방식」으로 감', pass(s, 'setModeNew') && shape(load(s)) === shape(rich()), s.logs);
  }
}];
TESTS[34] = ['앞의 되돌리기에서 남은 탭이 있을 때의 이전', () => {
  const listed = s => list(s).filter(r => r['종류'] === '앞의 되돌리기에서 남은 탭').length, inspect = s => tool(s, 'inspectData')['확인이 필요한 것'];
  const s = newServer(rich(), '탭'); same('남은 탭이 없을 때의 점검', [inspect(s), listed(s)], [0, 0]); addBackup(s); same('저장을 막기 전의 점검', [inspect(s), listed(s)], [1, 1]);
  tool(s, 'setModeMoving'); refuse('남은 탭', s, 'migrateData'); same('저장을 막은 뒤의 점검', [inspect(s), listed(s)], [1, 1]);
  drop(s, BACKUP); same('정리한 뒤의 점검', [inspect(s), listed(s)], [0, 0]); check('정리하면 통과', pass(s, 'migrateData', 'setModeNew') && shape(load(s)) === shape(rich()), s.logs);
  // 되돌리기를 마친 뒤 처음부터 다시 전환합니다.
  apply(s, memo('다시 전환하기 전')); tool(s, 'setModeMoving'); tool(s, 'reverseMigration'); inspect(s); check('되돌리기 도중의 점검은 삭제하지 말라고 안내', list(s).some(r => /삭제하지 마십시오/.test(r['처리 방법'])), list(s));
  tool(s, 'setModeOld'); const want = shape(saveOld(s, editOld)); drop(s, ...NEW_TABS); check('새 탭을 다시 만듦', pass(s, 'prepareTabs', 'setModeMoving'), s.logs); refuse('다시 전환 - 남은 탭', s, 'migrateData');
  rename(s, BACKUP, '보관'); check('이름을 바꾸면 통과', pass(s, 'migrateData', 'setModeNew') && shape(load(s)) === want, s.logs); const last = js((apply(s, memo('두 번째 전환')), load(s))); check('다시 되돌리기 전체', pass(s, ...FULL) && js(load(s)) === last, s.logs);
}];
TESTS[35] = ['새 탭이 비어 있을 때의 역변환', () => {
  const cancelled = () => { const s = newServer(rich(), '이전'); check('이전 취소가 새 탭을 비운 직후 멈춤', killAtRecord(s, 'cancelMigration') && tabRows(s) === 0 && record(s) !== '{}', s.logs); return s; };
  const prepared = () => { const s = newServer(rich(), '이전'); tool(s, 'setModeOld'); drop(s, ...NEW_TABS); check('탭 만들기가 기록을 비우기 전에 멈춤', killAtRecord(s, 'prepareTabs') && tabRows(s) === 0 && record(s) !== '{}', s.logs); tool(s, 'setModeMoving'); return s; };
  for (const [name, make] of [['이전 취소', cancelled], ['탭 만들기', prepared]]) {
    let s = make(); refuse(name, s, 'reverseMigration', 'setModeNew'); check(name + ' - setModeOld 로 나감', pass(s, 'setModeOld') && js(load(s)) === js(rich()), s.logs);
    s = make(); refuse(name, s, 'reverseMigration'); check(name + ' - cancelMigration 뒤 다시 이전', pass(s, 'cancelMigration', 'migrateData', 'setModeNew') && shape(load(s)) === shape(rich()), s.logs);
  }
  const s = newServer(rich(), '새방식'); tool(s, 'setModeMoving'); tool(s, 'reverseMigration'); tool(s, 'setModeOld'); const want = shape(saveOld(s, editOld)); drop(s, BACKUP, ...NEW_TABS);
  check('되돌리기를 마친 뒤의 탭 만들기가 멈춤', killAtRecord(s, 'prepareTabs'), s.logs); tool(s, 'setModeMoving'); refuse('되돌리기를 마친 뒤의 탭 만들기', s, 'reverseMigration', 'setModeNew');
  check('이어서 이전하면 마지막으로 저장한 자료', pass(s, 'migrateData', 'setModeNew') && shape(load(s)) === want, s.logs);
}];

TESTS[36] = ['「이전 방식」으로 돌아간 뒤에 남은 탭과 「새 방식」', () => {
  const s = newServer(rich(), '이전'); halt(s, HALTS('메모2')[1][1]); check('탭을 복사한 뒤 멈춤 → 「이전 방식」', !!s.book.sheet(BACKUP) && pass(s, 'setModeOld') && js(load(s)) === js(rich()), s.logs);
  tool(s, 'setModeMoving'); refuse('남은 탭', s, 'setModeNew', 'reverseMigration'); check('정리하라고 안내', /삭제한 뒤 다시 실행/.test(s.logs[s.logs.length - 1]), s.logs);
  const first = rowsText(s, '데이터'); drop(s, BACKUP); check('정리하면 바뀜', pass(s, 'setModeNew') && shape(load(s)) === shape(rich()), s.logs); returnAndReverse('정리한 뒤', s, first);
}];
TESTS[37] = ['역변환을 시작한 뒤에 「데이터 (전환 전)」 탭을 삭제', () => {
  for (const used of [true, false]) for (const [name, hooks, changed] of HALTS(used ? '새 방식에서 고침' : '메모2').concat([['통과한 뒤', null, true]])) {
    const at = (used ? '저장한 뒤 · ' : '쓰지 않음 · ') + name, s = newServer(rich(), used ? '새방식' : '이전'), first = rowsText(s, '데이터'); if (used) { apply(s, memo('새 방식에서 고침')); }
    const want = used ? shape(load(s)) : shape(rich()); if (used) tool(s, 'setModeMoving'); if (hooks) halt(s, hooks); else tool(s, 'reverseMigration'); drop(s, BACKUP);
    if (changed) refuse(at, s, 'reverseMigration');
    const r = tool(s, 'setModeNew'); check(at + ' - 「새 방식」으로 돌아가고 자료가 그대로', !r.stop && shape(load(s)) === want && (changed ? /역변환을 할 수 없습니다/ : /삭제하지 마십시오/).test(r['안내']), r);
    apply(s, memo('돌아간 뒤 저장')); const last = js(load(s)); tool(s, 'setModeMoving');
    if (changed) { refuse(at + ' · 다시', s, 'reverseMigration', 'setModeOld'); check(at + ' - 다시 「새 방식」으로 돌아감', pass(s, 'setModeNew') && js(load(s)) === last, s.logs); }
    else check(at + ' - 되돌리기 전체', pass(s, 'reverseMigration', 'setModeOld') && js(load(s)) === last && rowsText(s, BACKUP) === first, s.logs);
  }
}];

// ── 무작위 순서 ──
function random(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const TOOLS = ['checkPermissions', 'prepareTabs', 'inspectData', 'setModeMoving', 'migrateData', 'setModeNew', 'cancelMigration', 'reverseMigration', 'setModeOld'];
const small = () => base({ customers: [cust(1, { addresses: [addr('a1'), addr('b1', { lat: 35.2, lng: 129 })] }), cust(2), { id: 'c4', name: '주소 없음' }], trash: [cust(9, { deletedAt: '2026-12-01T00:00:00.000Z' })] });
const cloneServer = s => { const c = new Server(CODE, { name: '서버', properties: s.properties }); c.book.sheets = s.book.sheets.map(x => Object.assign({}, x, { rows: x.rows.slice() })); return c; };
const nowMode = s => s.book.sheet('저장 정보') ? modeOf(s) : '이전 방식';
// 한 회차입니다. 조회할 수 있는 모든 때에 마지막으로 저장한 자료(truth)와 견줍니다.
function randomRound(seed, tally) {
  const next = random(seed), int = n => Math.floor(next() * n), choose = a => a[int(a.length)], s = new Server(CODE, { name: '서버' }), trail = [];
  s.book.sheets.push({ id: 5, title: '데이터', rows: dataRows(small()), rowCount: 1000, colCount: 26, frozen: 0, warningOnly: false });
  let truth = shape(small()), moved = null, label = '기타', began = '기타', n = 0;
  const lost = what => { tally.lost++; tally.by[label] = (tally.by[label] || 0) + 1; if (tally.shown.length < 3 || label === '기타') tally.shown.push('종자 ' + seed + ' ' + label + ' ' + what + ': ' + trail.join(' → ')); };
  const look = () => { if (nowMode(s) === '이전 중') return; let got; try { got = shape(load(s)); } catch (e) { got = '조회 실패'; } if (got !== truth) { lost('조회'); truth = got; } };
  const edit = d => { const text = '저장 ' + (++n), c = d.customers.length ? choose(d.customers) : null, kind = int(5);
    if (!c || kind === 0) d.customers.push(cust(100 + n, { memo: text, logs: [log({ id: 'nl' + n, addressId: 'a' + (100 + n) })] }));
    else if (kind === 1 && d.customers.length > 2) { d.customers = d.customers.filter(x => x !== c); (d.trash = d.trash || []).unshift(Object.assign(c, { deletedAt: new Date(Date.UTC(2026, 11, 24) + n * 1000).toISOString() })); }
    else if (kind === 2) { c.logs = (c.logs || []).concat(log({ id: 'nl' + n, memo: text })); } else c.memo = text; };
  const save = () => { const mode = nowMode(s); if (mode === '이전 중') return; let d; trail.push('저장'); try { d = load(s); if (mode === '이전 방식') d = saveOld(s, edit); else apply(s, x => { edit(x); d = x; }); } catch (e) { return lost('저장'); } truth = shape(d); };
  const use = (name, stop) => {
    const rec = JSON.parse(record(s)), tabsThere = !!s.book.sheet('고객사'), emptyTabs = tabsThere && tabRows(s) === 0, data = rowsText(s, '데이터');
    if (stop) { let k = stop[1]; const cut = () => { if (--k === 0) s.kill(); }; s.hooks = { [stop[0]]: stop[0] === 'setProperty' ? key => { if (key === 'STORAGE_MIGRATION') cut(); } : cut }; }
    const r = tool(s, name); s.hooks = {}; trail.push(name + (r === KILL ? '(멈춤 ' + stop.join(' ') + ')' : r.stop ? '(거부)' : ''));
    if (r === KILL) tally.stops++;
    if (r !== KILL && !r.stop && name === 'migrateData') moved = data;
    // 어느 결함의 순서인지는 역변환을 시작한 때의 상태로 가립니다. 멈춘 역변환을 이어서 하면 시작한 때의 것을 그대로 씁니다.
    if (name === 'reverseMigration' && !rec.reversing) began = rec.reversed && rec.reversed.done ? '결함 1' : !rec.usedNew && emptyTabs ? '결함 3' : !rec.usedNew && data !== moved ? '결함 2' : '기타';
    if (r !== KILL && !r.stop && name === 'reverseMigration') { tally.reversed++; label = began; }
    if (r !== KILL && !r.stop && name === 'setModeNew') { if (rec.usedNew || rec.reversing || rec.reversed) tally.returned++; }
    const ways = r !== KILL && r.stop && /지금 실행할 수 있는 함수: (.+?\))\. ?/.exec(r.stop + ' ');
    if (ways && next() < 0.2) for (const w of ways[1].split(' · ')) { const c = cloneServer(s), q = tool(c, w.split('(')[0]); tally.guided++; if (q.stop) { tally.misled++; if (tally.shown.length < 3) tally.shown.push('종자 ' + seed + ' 안내한 ' + w + ' — ' + q.stop + ': ' + trail.join(' → ')); } }
    look();
  };
  // 그때 허용될 만한 일을 더 자주 뽑습니다.
  const likely = () => {
    const mode = nowMode(s), rec = JSON.parse(record(s)), there = !!s.book.sheet('저장 정보');
    if (mode === '새 방식') return ['저장', '저장', 'setModeMoving', 'setModeMoving'];
    if (mode === '이전 방식') return !there ? ['prepareTabs', 'prepareTabs', '저장', ...(s.book.sheet(BACKUP) ? ['남은 탭 삭제'] : [])] : ['저장', 'setModeMoving', 'setModeMoving', 'setModeMoving', 'inspectData', ...(s.book.sheet(BACKUP) ? ['남은 탭 삭제', '남은 탭 삭제'] : []), ...(rec.reversed ? ['새 탭 정리'] : [])];
    if (rec.reversed && !rec.reversed.done) return ['setModeOld', 'setModeOld', 'setModeNew'];
    if (tabRows(s) === 0) return ['migrateData', 'migrateData', 'migrateData', 'setModeOld', 'reverseMigration'];
    return rec.usedNew ? ['reverseMigration', 'reverseMigration', 'setModeNew', 'setModeOld'] : ['setModeNew', 'setModeOld', 'reverseMigration', 'reverseMigration', 'cancelMigration'];
  };
  for (let i = 0; i < 60; i++) {
    const what = next() < 0.8 ? choose(likely()) : choose(TOOLS.concat('저장', '남은 탭 삭제', '새 탭 정리'));
    if (what === '저장') { save(); look(); }
    else if (what === '남은 탭 삭제') { if (nowMode(s) === '이전 방식') { trail.push(what); drop(s, BACKUP); } }
    else if (what === '새 탭 정리') { if (nowMode(s) === '이전 방식') { trail.push(what); drop(s, ...NEW_TABS); look(); } }
    else use(what, next() < 0.2 ? choose([['setProperty', 1], ['setProperty', 1], ['beforeBatch', 1 + int(2)], ['afterBatch', 1 + int(2)], ['apiRead', 1 + int(8)]]) : null);
  }
  // 끝에는 편집기용 함수만으로 조회와 저장이 되는 상태로 돌아올 수 있어야 합니다.
  for (const name of ['setModeOld', 'setModeNew', 'reverseMigration', 'setModeOld', 'cancelMigration', 'setModeOld']) { if (nowMode(s) !== '이전 중') break; use(name); }
  if (nowMode(s) === '이전 중') { tally.stuck++; if (tally.shown.length < 3) tally.shown.push('종자 ' + seed + ' 막힘: ' + trail.join(' → ')); } else { save(); look(); }
}
TESTS[38] = ['무작위 순서', () => {
  const first = Number(process.env.MIGRATION_SEED || 1), rounds = Number(process.env.MIGRATION_ROUNDS || 200), tally = { lost: 0, stuck: 0, by: {}, stops: 0, reversed: 0, returned: 0, guided: 0, misled: 0, shown: [] };
  for (let i = 0; i < rounds; i++) randomRound(first + i, tally);
  console.log('    종자 ' + first + ' ~ ' + (first + rounds - 1) + ' · ㉮ 다른 자료 ' + tally.lost + ' ' + js(tally.by) + ' · ㉯ 돌아오지 못함 ' + tally.stuck + ' · 멈춤 ' + tally.stops + ' · 역변환 통과 ' + tally.reversed + ' · 「새 방식」 복귀 ' + tally.returned + ' · 안내한 함수 실행 ' + tally.guided + '(거부 ' + tally.misled + ')');
  same('㉮ 마지막으로 저장한 자료가 나옴', tally.lost, 0); same('㉯ 조회와 저장이 되는 상태로 돌아옴', tally.stuck, 0); same('안내한 함수가 실제로 실행됨', tally.misled, 0);
  tally.shown.forEach(x => console.log('    ' + x.slice(0, 900)));
}];

const picked = process.argv.slice(2), names = Object.keys(TESTS).filter(n => !picked.length || picked.includes(n));
let errors = 0;
for (const n of names) {
  const [title, run] = TESTS[n]; current = n; const from = results.length; let stopped = false;
  try { run(); } catch (e) { errors++; stopped = true; console.log('[오류] ' + n + '. ' + title + ' — ' + (e && e.stack || e)); }
  const mine = results.slice(from), bad = mine.filter(r => !r.ok);
  console.log((stopped ? '[오류] ' : bad.length ? '[실패] ' : '[통과] ') + n + '. ' + title + ' — 확인 ' + mine.length + (bad.length ? ' · 실패 ' + bad.length : ''));
  bad.forEach(r => console.log('    ✗ ' + r.name + ' — ' + String(r.got).slice(0, 700)));
}
const failed = results.filter(r => !r.ok).length;
console.log('합계 항목 ' + names.length + ' · 확인 ' + results.length + ' · 실패 ' + failed + ' · 오류 ' + errors + ' · 생략 ' + (Object.keys(TESTS).length - names.length));
process.exitCode = failed || errors ? 1 : 0;
