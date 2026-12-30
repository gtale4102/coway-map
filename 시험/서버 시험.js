/**
 * 서버 시험 - 실제 서버 코드(apps-script\Code.js)를 모의 구글 시트에서 doPost 로 불러 확인합니다. 더미 자료만 씁니다.
 *
 *   node "시험/서버 시험.js"            전체
 *   node "시험/서버 시험.js" 9 17       번호를 골라서
 * 환경 변수 SERVER_CODE 로 다른 서버 코드 파일을 지정할 수 있습니다(보호 규칙을 끈 사본을 시험할 때 씁니다).
 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Server, KILL, apiError } = require('./모의 구글 시트.js');
const ROOT = path.join(__dirname, '..');
const SR = require('../저장규칙.js');
const { ruleVersion } = require('../도구/저장규칙 반영.js');

const CODE = fs.readFileSync(process.env.SERVER_CODE || path.join(ROOT, 'apps-script/Code.js'), 'utf8').replace(/\r/g, '');
const VERSION = ruleVersion(fs.readFileSync(path.join(ROOT, '저장규칙.js'), 'utf8'));
const BASE_COMMIT = '14d67a75c835a41ed149cddefdae703faecc15af', BASE_SHA = '0b1859a85985fb3eb7544b0e6bf75d5997036617d7c33bdd276e15cb24c0eb62';

const results = []; let current = '';
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : (typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }
const copy = v => JSON.parse(JSON.stringify(v));
// 항목 순서와 빈 값(빈 글자 · 값 없음)의 차이를 없앤 모양
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((r, k) => { const x = canon(v[k]); if (x !== null && x !== '') r[k] = x; return r; }, {}) : v === undefined ? null : v;

// ── 더미 자료 ──
const addr = (id, more) => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', lat: 37.5, lng: 127.1, contactName: '담당' + id, contactPhone: '010-1111-1111' }, more);
const log = (id, more) => Object.assign({ id, type: 'call', date: '2026-12-01', memo: '이력' + id }, more);
function customer(n, more) {
  const c = { id: 'c' + n, name: '더미' + n, category: 'k1', memo: '메모' + n, owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: [addr('a' + n), addr('b' + n, { lat: 35.2, lng: 129 })], logs: [log('l' + n, { addressId: 'a' + n })] };
  Object.assign(c, more);
  const p = c.addresses.find(a => a.lat); if (c.lat === undefined) { c.lat = p ? p.lat : null; c.lng = p ? p.lng : null; }
  return c;
}
const sample = () => ({
  customers: [1, 2, 3, 4].map(n => customer(n)),
  categories: [{ id: 'k1', name: '분류1', color: '#111111' }, { id: 'k2', name: '분류2', color: '#222222' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  manualFolders: [{ id: 'f1', name: '폴더1' }, { id: 'f2', name: '폴더2' }],
  routeHistory: [], trash: []
});

// ── 서버 준비 ──
// 표를 시트에 직접 넣습니다. 이전 도구(다음 묶음)가 할 일을 시험용으로 대신한 것입니다.
function fill(book, tables) {
  for (const t of SR.TABLES) {
    const def = SR.TABS[t], sheet = book.sheet(def.title), titles = sheet.rows[0];
    for (const id of Object.keys(tables[t])) { const c = SR.toCells(t, id, tables[t][id]); sheet.rows = sheet.rows.concat([titles.map(x => c[x])]); }
    sheet.rowCount = Math.max(sheet.rowCount, sheet.rows.length + 5);
  }
}
function newServer(data, options = {}) {
  const s = new Server(CODE, { name: '서버' });
  s.call('createStorageTabs_');
  if (options.shuffle) options.shuffle(s.book);
  fill(s.book, SR.flatten(data || sample()));
  if (options.mode !== null) s.call('setStorageMode_', options.mode || '새 방식');
  s.unlockedWrites = 0;
  return s;
}
const load = s => { const r = s.post({ action: 'load' }); if (!r.ok) throw new Error('조회 실패 ' + js(r)); return r.data; };
const versionOf = s => Number(s.book.values('저장 정보')[1][1]);
let seq = 0;
const send = (s, changes, more) => s.post(Object.assign({ action: 'apply', requestId: 'r' + (++seq), ruleVersion: VERSION, changes }, more));
// 기기: 마지막으로 받은 자료를 기억하고, 고친 것만 변경 목록으로 만듭니다.
class Device {
  constructor(server, email) { this.s = server; this.email = email || 'user1@example.com'; this.refresh(); }
  refresh() { this.state = load(this.s); return this; }
  ops(edit) {
    const base = SR.flatten(this.state), next = copy(this.state), intent = {};
    edit(next, intent, id => next.customers.find(c => c.id === id) || next.trash.find(c => c.id === id));
    this.next = next;
    const d = SR.diff(base, SR.flatten(next), intent);
    if (d.odd) throw new Error('까닭 없이 없어진 자료 ' + d.odd);
    return d.ops;
  }
  save(edit, more) { return this.s.post(Object.assign({ action: 'apply', requestId: 'r' + (++seq), ruleVersion: VERSION, changes: this.ops(edit) }, more), this.email); }
}
const two = (data) => { const s = newServer(data); return [s, new Device(s), new Device(s, 'user2@example.com')]; };
const find = (data, id) => data.customers.find(c => c.id === id);
const trashOf = (data, id) => data.trash.find(c => c.id === id);
const toTrash = id => (d) => { const c = d.customers.find(x => x.id === id); d.customers = d.customers.filter(x => x !== c); d.trash.unshift(Object.assign({}, c, { deletedAt: '2026-12-24T01:00:00.000Z' })); };
const restore = id => (d) => { const c = d.trash.find(x => x.id === id); d.trash = d.trash.filter(x => x !== c); delete c.deletedAt; d.customers.push(c); };
const purge = id => (d, intent) => { d.trash = d.trash.filter(x => x.id !== id); intent[id] = { purge: true }; };
const merge = (into, ...from) => (d, intent) => {
  const a = d.customers.find(c => c.id === into);
  from.forEach(id => { const b = d.customers.find(c => c.id === id); a.addresses = a.addresses.concat(b.addresses); a.logs = a.logs.concat(b.logs); a.memo += ' / ' + b.memo; d.customers = d.customers.filter(c => c !== b); intent[id] = { into }; });
};
const split = (from, addrId, newId) => (d) => {
  const c = d.customers.find(x => x.id === from), a = c.addresses.find(x => x.id === addrId);
  const own = c.logs.filter(l => l.addressId === addrId);
  c.addresses = c.addresses.filter(x => x !== a); c.logs = c.logs.filter(l => l.addressId !== addrId);
  d.customers.push({ id: newId, name: c.name, category: c.category, memo: '', owner: c.owner, addresses: [a], logs: own, createdAt: '2026-12-24T00:00:00.000Z' });
};
const reasons = r => (r.conflicts || []).flatMap(c => c.items.map(i => i.reason + (i.can ? '+' : '-') + (i.field ? ':' + i.field : ''))).sort();
const rowOf = (s, title, id) => { const v = s.book.values(title), at = v[0].indexOf(SR.TABS[SR.TABLES.find(t => SR.TABS[t].title === title)].idTitle), r = v.find((x, i) => i && x[at] === id); return r && Object.fromEntries(v[0].map((h, i) => [h, r[i] === undefined ? '' : r[i]])); };
const logRows = s => { const v = s.book.values('변경 기록'); return v.slice(1).filter(r => r.some(x => x !== '' && x !== undefined)).map(r => Object.fromEntries(v[0].map((h, i) => [h, r[i] === undefined ? '' : r[i]]))); };
// 「저장 정보」의 버전과 변경 기록을 뺀 자료 탭의 내용
const dataSnapshot = s => js(SR.TABLES.map(t => s.book.values(SR.TABS[t].title).map(r => { const o = r.slice(); while (o.length && (o[o.length - 1] === '' || o[o.length - 1] === undefined)) o.pop(); return o; }).filter(r => r.length)));
const blobOf = s => js(s.book.values('데이터') || []);

const TESTS = {};
TESTS[1] = ['이전 방식의 네 액션이 기준 코드와 같음', () => {
  const base = execFileSync('git', ['cat-file', 'blob', BASE_COMMIT + ':apps-script/Code.js'], { cwd: ROOT, maxBuffer: 1e8 }).toString('utf8');
  same('기준 코드 해시', crypto.createHash('sha256').update(base).digest('hex'), BASE_SHA);
  const old = JSON.stringify({ customers: [{ id: 'c1', name: '더미1', logs: [] }, { id: 'c2', name: '더미2' }], categories: [], routeHistory: [], trash: [{ id: 't1' }], extra: { a: 1 } });
  const big = JSON.stringify({ customers: Array.from({ length: 900 }, (_, i) => ({ id: 'c' + i, name: '더미' + i, memo: '가나다😀'.repeat(20) })) });
  const steps = [
    ['ping', { action: 'ping' }], ['처음 조회', { action: 'load' }], ['저장', { action: 'save', payload: old }], ['조회', { action: 'load' }],
    ['이력 추가', { action: 'appendLog', customerId: 'c1', addressId: 'a1', logType: 'call', logDate: '2026-12-24', logMemo: '=메모' }],
    ['이력 추가(주소 없음 · 이력 배열 없음)', { action: 'appendLog', customerId: 'c2', logType: 'sms', logDate: '2026-12-24' }],
    ['이력 추가(글자가 아닌 메모)', { action: 'appendLog', customerId: 'c2', logType: 'visit', logDate: '2026-12-24', logMemo: 12 }],
    ['이력 추가(고객사 없음)', { action: 'appendLog', customerId: 'zz', logType: 'call', logDate: '2026-12-24' }],
    ['이력 추가(고객사 번호 모양이 다름)', { action: 'appendLog', customerId: 7, logType: 'call', logDate: '2026-12-24' }],
    ['이력 추가(휴지통 고객사)', { action: 'appendLog', customerId: 't1', logType: 'call', logDate: '2026-12-24' }],
    ['이력 추가(유형 없음)', { action: 'appendLog', customerId: 'c1', logDate: '2026-12-24' }],
    ['이력 추가(날짜 없음)', { action: 'appendLog', customerId: 'c1', logType: 'call' }],
    ['조회 2', { action: 'load' }], ['저장(내용 없음)', { action: 'save' }], ['저장(잘못된 JSON)', { action: 'save', payload: '{"a":' }],
    ['큰 자료 저장', { action: 'save', payload: big }], ['큰 자료 조회', { action: 'load' }], ['줄어든 자료 저장', { action: 'save', payload: old }], ['줄어든 자료 조회', { action: 'load' }],
    ['글자가 아닌 저장 내용', { action: 'save', payload: 5 }], ['조회 3', { action: 'load' }], ['모르는 액션', { action: 'zzz' }],
    ['로그인 없음', { action: 'load' }, null], ['승인되지 않은 계정', { action: 'load' }, 'other@example.com']
  ];
  for (const withTabs of [false, true]) {
    const a = new Server(base, { name: '기준' }), b = new Server(CODE, { name: '서버' }), tag = withTabs ? '새 탭 있음 · ' : '';
    if (withTabs) b.call('createStorageTabs_');
    for (const [name, body, email] of steps) {
      const x = a.post(body, email === undefined ? undefined : email), y = b.post(body, email === undefined ? undefined : email);
      check(tag + name, js(x) === js(y) && blobOf(a) === blobOf(b), js([x, y]).slice(0, 300));
    }
    const both = (name, prepare, body) => { prepare(a); prepare(b); const x = a.post(body), y = b.post(body); check(tag + name, js(x) === js(y) && blobOf(a) === blobOf(b), js([x, y])); };
    const append = { action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' };
    for (const [n, body] of [['저장', { action: 'save', payload: old }], ['이력 추가', append], ['조회', { action: 'load' }]]) both('잠금 대기 초과 ' + n, s => { s.lockBusy = true; }, body);
    both('잠금 풀린 뒤 저장', s => { s.lockBusy = false; }, { action: 'save', payload: old });
    for (const [n, cell] of [['깨진 JSON', '{"customers":['], ['칸 번호 어긋남', '~1/3:{'], ['이전 한 칸 형식', old]]) {
      both(n + ' 조회', s => s.book.setCell('데이터', 0, 0, cell), { action: 'load' });
      both(n + ' 이력 추가', () => {}, append);
    }
    for (const body of [{ action: 'load' }, append, { action: 'save', payload: old }, { action: 'ping' }]) both('시트가 연결되지 않음 ' + body.action, s => { s.bound = false; }, body);
    a.bound = b.bound = true;
    same(tag + 'GET 요청', JSON.parse(a.run(() => a.context.doGet({})).getContent()), JSON.parse(b.run(() => b.context.doGet({})).getContent()));
    same(tag + '읽을 수 없는 본문', a.postRaw('{'), b.postRaw('{'));
    const before = blobOf(b), r = [send(b, []), b.post({ action: 'discard', requestId: 'x' })];
    check(tag + '새 저장 액션은 거부', r.every(x => !x.ok && x.outcome === 'wait') && blobOf(b) === before, r);
  }
}];
TESTS[2] = ['서로 다른 항목 수정', () => {
  const [s, A, B] = two();
  const r1 = A.save((d, i, c) => { c('c1').memo = 'A 메모'; }), r2 = B.save((d, i, c) => { c('c1').name = '더미1B'; c('c1').addresses[0].contactPhone = '010-2222-2222'; });
  check('둘 다 저장됨', r1.ok && r2.ok, [r1, r2]);
  const c = find(load(s), 'c1');
  same('두 수정이 모두 있음', [c.memo, c.name, c.addresses[0].contactPhone], ['A 메모', '더미1B', '010-2222-2222']);
  same('전체 버전이 저장마다 오름', r2.version, r1.version + 1);
  same('수정 계정', rowOf(s, '고객사', 'c1')['수정 계정'], 'user2@example.com');
  same('잠금 밖에서 쓴 횟수', s.unlockedWrites, 0);
}];
TESTS[3] = ['같은 항목을 다르게 수정', () => {
  const [s, A, B] = two();
  A.save((d, i, c) => { c('c1').memo = 'A 메모'; });
  const v = versionOf(s), r = B.save((d, i, c) => { c('c1').memo = 'B 메모'; c('c2').memo = '함께 보낸 수정'; });
  same('충돌 응답', [r.ok, r.outcome, reasons(r)], [false, 'conflict', ['different+:memo']]);
  const item = r.conflicts[0].items[0];
  same('항목과 서버의 현재 값', [r.conflicts[0].customers, item.id, item.field, item.current, item.mine], [['c1'], 'c1', 'memo', 'A 메모', 'B 메모']);
  same('시트는 먼저 저장한 값', [find(load(s), 'c1').memo, find(load(s), 'c2').memo, versionOf(s)], ['A 메모', '메모2', v]);
}];
TESTS[4] = ['설계안 「충돌 처리」 표', () => {
  let [s, A, B] = two(), r;
  A.save((d, i, c) => { c('c1').memo = 'A'; }); r = B.save((d, i, c) => { c('c1').memo = 'B'; });
  same('줄1 같은 항목 - 상대 값과 내 값', reasons(r), ['different+:memo']);
  [s, A, B] = two(); A.save((d, i, c) => { c('c1').addresses[0].contactName = '새 담당'; }); r = B.save(toTrash('c1'));
  same('줄2 상대가 수정한 고객사를 휴지통으로 - 이동하고 알림', [r.ok, r.notices.map(n => n.kind + n.id), trashOf(load(s), 'c1').addresses[0].contactName], [true, ['changed-by-otherc1'], '새 담당']);
  [s, A, B] = two(); r = B.save(toTrash('c1'));
  same('줄2 상대 수정이 없으면 알림 없음', [r.ok, r.notices], [true, []]);
  [s, A, B] = two(); A.save(toTrash('c1'));
  r = B.save((d, i, c) => { c('c1').memo = 'B'; }); same('줄3 휴지통 고객사 수정', reasons(r), ['in-trash+']);
  r = B.save((d, i, c) => { c('c1').addresses.push(addr('n1')); }); same('줄3 휴지통 고객사에 주소 추가', reasons(r), ['in-trash+']);
  r = B.save((d, i, c) => { c('c1').addresses[0].detail = '2층'; }); same('줄3 휴지통 고객사의 주소 수정', reasons(r), ['in-trash+']);
  r = B.save((d, i, c) => { c('c1').addresses.pop(); i.b1 = { del: true }; }); same('줄3 휴지통 고객사의 주소 삭제', reasons(r), ['in-trash+']);
  r = B.save(split('c1', 'a1', 'n9')); check('줄3 휴지통 고객사의 주소 분리', !r.ok && reasons(r).every(x => x === 'in-trash+'), r);
  r = B.save((d, i, c) => { c('c1').logs.push(log('n2')); });
  same('줄4 휴지통 고객사에 이력 추가 - 저장하고 알림', [r.ok, r.notices.map(n => n.kind), trashOf(load(s), 'c1').logs.map(l => l.id)], [true, ['log-in-trash'], ['l1', 'n2']]);
  B.refresh(); r = B.save(d => { restore('c1')(d); d.customers.find(c => c.id === 'c1').memo = '복원하고 저장'; });
  same('줄3 「복원하고 저장」', [r.ok, find(load(s), 'c1').memo], [true, '복원하고 저장']);
  [s, A, B] = two(); A.save(merge('c2', 'c1'));
  r = B.save((d, i, c) => { c('c1').addresses.push(addr('n1')); c('c1').logs.push(log('n2')); });
  const c2 = find(load(s), 'c2');
  same('줄5 병합된 고객사에 주소 · 이력 추가 - 합쳐진 고객사에', [r.ok, c2.addresses.map(a => a.id), c2.logs.map(l => l.id), r.notices.map(n => n.kind)], [true, ['a2', 'b2', 'a1', 'b1', 'n1'], ['l1', 'l2', 'n2'], ['moved-to-merged', 'moved-to-merged']]);
  r = B.save((d, i, c) => { c('c1').memo = 'B'; }); same('줄6 병합된 고객사 수정', reasons(r), ['merged-']);
  r = B.save(merge('c3', 'c1')); check('줄6 다른 곳에 병합 - 먼저 실행한 병합 유지', r.outcome === 'conflict' && reasons(r).includes('merged-') && find(load(s), 'c2').addresses.length === 5, r);
  // 병합하면 대상 고객사의 메모가 합쳐집니다. 두 기기의 결과가 같으면 바꿀 것이 없고, 다르면 같은 항목을 다르게 수정한 것입니다.
  r = B.save(merge('c2', 'c1')); same('줄6 같은 곳에 똑같이 병합 - 이미 이루어짐', [r.ok, find(load(s), 'c2').memo, find(load(s), 'c2').addresses.length], [true, '메모2 / 메모1', 5]);
  r = B.save((d, i, c) => { merge('c2', 'c1')(d, i); c('c2').memo += ' / B 가 더 적음'; }); same('줄6 같은 곳에 병합했으나 메모가 다름 - 메모만 충돌', [r.outcome, reasons(r)], ['conflict', ['different+:memo']]);
  [s, A, B] = two(); A.save((d, i, c) => { c('c1').addresses.pop(); i.b1 = { del: true }; });
  r = B.save((d, i, c) => { c('c1').addresses[1].detail = '9층'; }); same('줄7 삭제한 주소 수정', reasons(r), ['deleted-']);
  A.refresh().save(toTrash('c1')); A.refresh().save(purge('c1'));
  r = B.save((d, i, c) => { c('c1').memo = 'B'; }); same('줄7 영구 삭제한 고객사 수정', reasons(r), ['purged-']);
  r = B.save((d, i, c) => { c('c1').logs.push(log('n7')); }); same('줄7 영구 삭제한 고객사에 이력 추가', reasons(r), ['no-customer-']);
  [s, A, B] = two(); A.save((d, i) => { d.categories = d.categories.filter(k => k.id !== 'k2'); d.manualFolders = d.manualFolders.filter(f => f.id !== 'f1'); i.k2 = { del: true }; i.f1 = { del: true }; });
  r = B.save((d, i, c) => { c('c1').category = 'k2'; c('c1').manualFolderId = 'f1'; });
  const c1 = find(load(s), 'c1');
  same('줄8 삭제한 분류 · 폴더에 지정', [r.ok, r.notices.map(n => n.kind), c1.category, c1.manualFolderId], [true, ['category-missing', 'folder-missing'], 'cuc', undefined]);
  // 줄9(속한 분류 · 폴더 삭제, 복원)는 15번에서 확인합니다.
  [s, A, B] = two(); r = A.save((d, i) => { d.categories = d.categories.filter(k => k.id !== 'k1'); i.k1 = { del: true }; });
  same('줄9 속한 분류 삭제', [r.ok, load(s).customers.map(c => c.category)], [true, ['cuc', 'cuc', 'cuc', 'cuc']]);
  r = A.refresh().save((d, i) => { d.categories = d.categories.filter(k => k.id !== 'cuc'); i.cuc = { del: true }; }); same('미분류는 삭제하지 않음', reasons(r), ['protected-']);
}];
TESTS[5] = ['세 곳 병합 중 한 곳을 상대가 먼저 수정', () => {
  const [s, A, B] = two();
  A.save((d, i, c) => { c('c3').memo = '상대가 먼저 수정'; });
  const before = dataSnapshot(s), r = B.save((d, i, c) => { merge('c1', 'c2', 'c3')(d, i); c('c4').memo = '관계없는 수정'; });
  check('충돌', r.outcome === 'conflict' && reasons(r).includes('different+'), r);
  same('요청 전체가 저장되지 않음', dataSnapshot(s), before);
  same('충돌한 묶음의 고객사', r.conflicts.map(c => c.customers.slice().sort()), [['c1', 'c2', 'c3']]);
  const r2 = new Device(s).save(merge('c1', 'c2', 'c3')), c = find(load(s), 'c1');
  same('다시 받은 뒤에는 저장', [r2.ok, c.addresses.map(a => a.id), c.logs.length, load(s).customers.length], [true, ['a1', 'b1', 'a2', 'b2', 'a3', 'b3'], 3, 2]);
}];
TESTS[6] = ['주소를 별도 고객사로 분리', () => {
  let [s, A, B] = two();
  B.save((d, i, c) => { c('c1').logs.push(log('n1', { addressId: 'a1' })); });
  let r = A.save(split('c1', 'a1', 'c9')), d = load(s);
  same('두 고객사와 이력이 함께 저장(상대가 방금 남긴 이력 포함)', [r.ok, find(d, 'c1').addresses.map(a => a.id), find(d, 'c1').logs.map(l => l.id), find(d, 'c9').addresses.map(a => a.id), find(d, 'c9').logs.map(l => l.id)], [true, ['b1'], [], ['a1'], ['l1', 'n1']]);
  same('대표 좌표도 나뉨', [find(d, 'c1').lat, find(d, 'c9').lat], [35.2, 37.5]);
  [s, A, B] = two();
  B.save((x, i, c) => { c('c1').addresses.shift(); i.a1 = { del: true }; });
  const before = dataSnapshot(s); r = A.save(split('c1', 'a1', 'c9'));
  same('충돌하면 함께 저장되지 않음', [r.outcome, dataSnapshot(s) === before, r.conflicts.length], ['conflict', true, 1]);
}];
TESTS[7] = ['병합한 뒤 휴지통 · 다시 병합', () => {
  const [s, A] = two();
  A.save(merge('c2', 'c1')); A.refresh().save(toTrash('c2'));
  let t = trashOf(load(s), 'c2');
  same('병합 뒤 휴지통', [t.addresses.map(a => a.id), t.logs.map(l => l.id)], [['a2', 'b2', 'a1', 'b1'], ['l1', 'l2']]);
  A.refresh().save(restore('c2')); A.refresh().save(merge('c3', 'c2'));
  const c = find(load(s), 'c3');
  same('다시 병합', [c.addresses.map(a => a.id).sort(), c.logs.map(l => l.id).sort(), load(s).customers.map(x => x.id)], [['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], ['l1', 'l2', 'l3'], ['c3', 'c4']]);
  const B = new Device(s);
  check('한 번에 병합하고 휴지통으로', (() => { const r = B.save((d, i) => { merge('c4', 'c3')(d, i); toTrash('c4')(d); }); const x = trashOf(load(s), 'c4'); return r.ok && x.addresses.length === 8 && x.logs.length === 4; })(), load(s).trash);
}];
TESTS[8] = ['같은 요청 번호를 두 번 보냄', () => {
  const [s, A] = two(), changes = A.ops((d, i, c) => { c('c1').logs.push(log('n1')); c('c1').category = 'zz'; });
  const r1 = send(s, changes, { requestId: 'same' }), snap = s.book.snapshot(), r2 = send(s, changes, { requestId: 'same' });
  same('한 번만 적용', [r1.ok, r2.ok, r2.again, s.book.snapshot() === snap, find(load(s), 'c1').logs.length], [true, true, true, true, 2]);
  same('두 번째 응답에도 알림이 실림', [r1.notices.map(n => n.kind), r2.notices], [['category-missing'], r1.notices]);
  const e1 = send(s, [], { requestId: 'empty' }), v = versionOf(s), e2 = send(s, [], { requestId: 'empty' });
  same('바뀐 값이 없는 요청', [e1.ok, e2.ok, e2.again, versionOf(s), logRows(s).filter(r => r['요청 번호'] === 'empty').map(r => r['항목'])], [true, true, true, v, ['변경 없음']]);
}];
TESTS[9] = ['저장 도중에 멈춤', () => {
  const points = {
    '저장 직전': h => { h.beforeBatch = function () { this.kill(); }; },
    '저장 직후': h => { h.afterBatch = function () { this.kill(); }; },
    '확인 뒤 「확인 중」을 지우기 직전': h => { h.deleteProperty = function () { this.kill(); }; },
    '저장됐는데 API 가 오류로 답함': h => { h.afterBatch = function () { throw apiError(503, 'The service is currently unavailable.'); }; }
  };
  for (const name of Object.keys(points)) for (const next of ['같은 번호를 다시 보냄', '다음 저장이 먼저 옴', '이전 화면의 이력 추가가 먼저 옴']) {
    const [s, A, B] = two(), changes = A.ops((d, i, c) => { c('c1').memo = 'A 메모'; c('c1').logs.push(log('n1')); });
    points[name](s.hooks); for (const k of Object.keys(s.hooks)) s.hooks[k] = s.hooks[k].bind(s);
    const first = send(s, changes, { requestId: 'stop' }); s.hooks = {};
    const pending = !!s.properties.STORAGE_PENDING_REQUEST, written = name !== '저장 직전';
    check(name + ' · 「확인 중」이 남음', pending && (first === KILL || first.outcome === 'wait'), first);
    if (next !== '같은 번호를 다시 보냄') {
      const r = next.startsWith('다음') ? B.save((d, i, c) => { c('c2').memo = 'B 메모'; }) : s.post({ action: 'appendLog', customerId: 'c2', logType: 'call', logDate: '2026-12-24' });
      check(name + ' · ' + next, r.ok && !s.properties.STORAGE_PENDING_REQUEST, r);
      same(name + ' · ' + next + ' - 앞 요청의 자료', find(load(s), 'c1').memo, written ? 'A 메모' : '메모1');
    }
    const again = send(s, changes, { requestId: 'stop' }), c = find(load(s), 'c1');
    same(name + ' · ' + next + ' - 한 번만 적용', [again.ok, !!again.again, c.memo, c.logs.map(l => l.id), !!s.properties.STORAGE_PENDING_REQUEST], [true, written, 'A 메모', ['l1', 'n1'], false]);
  }
}];
// 저장한 값이 시트에서 다르게 읽히는 상황: 일괄 처리 직후 그 칸을 다른 값으로 바꿉니다.
const spoil = (s, title, id, column, times) => { let n = 0; s.hooks.afterBatch = () => { if (n++ >= times) return; const v = s.book.values(title), r = v.findIndex((x, i) => i && x[0] === id); s.book.setCell(title, r, v[0].indexOf(column), '다른 값'); }; };
TESTS[10] = ['저장 뒤 확인이 다름', () => {
  let [s, A] = two(), before = dataSnapshot(s), v = versionOf(s);
  spoil(s, '고객사', 'c1', '메모', 1);
  let r = A.save((d, i, c) => { c('c1').memo = 'A 메모'; c('c1').logs.push(log('n1')); }, { requestId: 'bad' });
  same('되돌리기 성공', [r.ok, r.outcome, r.error, dataSnapshot(s) === before, versionOf(s), !!s.properties.STORAGE_PENDING_REQUEST, !!s.properties.STORAGE_HALTED], [false, 'verify', 'verify-failed', true, v + 2, false, false]);
  same('요청 번호는 처리되지 않은 것으로', logRows(s).filter(x => x['요청 번호'] === 'bad').length, 0);
  s.hooks = {}; r = A.save((d, i, c) => { c('c1').memo = 'A 메모'; }, { requestId: 'bad' });
  same('다시 보내면 저장', [r.ok, !!r.again, find(load(s), 'c1').memo], [true, false, 'A 메모']);
  [s, A] = two(); spoil(s, '고객사', 'c1', '메모', 9);
  r = A.save((d, i, c) => { c('c1').memo = 'A 메모'; });
  same('되돌리기 실패 - 저장 중단', [r.outcome, r.error, !!s.properties.STORAGE_HALTED], ['wait', 'halted', true]);
  s.hooks = {}; const l = s.post({ action: 'load' }); same('조회는 정상이고 중단 여부가 실림', [l.ok, l.halted, l.data.customers.length], [true, true, 4]);
  // 저장 직후 멈춘 요청의 확인을 이어받았는데 값이 다른 경우
  [s, A] = two(); before = dataSnapshot(s);
  s.hooks.afterBatch = () => { s.book.setCell('고객사', 1, s.book.values('고객사')[0].indexOf('메모'), '다른 값'); s.kill(); };
  A.save((d, i, c) => { c('c1').memo = 'A 메모'; c('c1').addresses.push(addr('n1')); }, { requestId: 'late' }); s.hooks = {}; v = versionOf(s);
  r = s.post({ action: 'discard', requestId: 'other' });
  same('이어받은 확인이 다르면 변경 기록의 이전 값으로', [r.ok, dataSnapshot(s) === before, versionOf(s), logRows(s).map(x => x['요청 번호'])], [true, true, v + 2, ['other']]);
  // 영구 삭제는 이전 값을 남기지 않으므로 되돌리지 못합니다.
  [s, A] = two(); A.save(toTrash('c1')); A.refresh();
  s.hooks.afterBatch = () => { s.book.setCell('고객사', 1, s.book.values('고객사')[0].indexOf('메모'), '다른 값'); s.kill(); };
  A.save(purge('c1')); s.hooks = {}; r = send(s, []);
  same('이어받은 영구 삭제의 확인이 다르면 저장 중단', [r.outcome, r.error, !!s.properties.STORAGE_HALTED, s.post({ action: 'load' }).ok], ['wait', 'halted', true, true]);
  // 확인 자체를 하지 못함
  [s, A] = two(); s.hooks.afterBatch = () => { s.hooks.apiRead = () => { throw apiError(503, 'unavailable'); }; };
  r = A.save((d, i, c) => { c('c1').memo = 'A 메모'; }, { requestId: 'unread' });
  same('확인하지 못하면 「확인 중」으로 남김', [r.outcome, !!s.properties.STORAGE_PENDING_REQUEST], ['wait', true]);
  const still = send(s, []); same('앞 요청을 확인하지 못하면 다음 저장도 대기', [still.outcome, still.error], ['wait', 'previous-unverified']);
  s.hooks = {}; r = send(s, [], { requestId: 'unread' }); same('다시 보내면 저장됨', [r.ok, r.again], [true, true]);
}];
TESTS[11] = ['저장 중단 상태의 여섯 액션', () => {
  const [s, A] = two(); s.properties.STORAGE_HALTED = '{}'; const snap = s.book.snapshot();
  const r = [A.save((d, i, c) => { c('c1').memo = 'x'; }), s.post({ action: 'discard', requestId: 'q' }), s.post({ action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' }), s.post({ action: 'save', payload: '{}' })];
  same('넷은 거부', r.map(x => [x.ok, x.error]), [[false, 'halted'], [false, 'halted'], [false, 'halted'], [false, 'save-blocked']]);
  same('자료 변화 없음', s.book.snapshot(), snap);
  same('조회와 로그인 확인은 정상', [s.post({ action: 'load' }).ok, s.post({ action: 'load' }).halted, s.post({ action: 'ping' })], [true, true, { ok: true, email: 'user1@example.com' }]);
}];
TESTS[12] = ['폐기', () => {
  const [s, A] = two(), changes = A.ops((d, i, c) => { c('c1').memo = '늦게 도착'; });
  const d1 = s.post({ action: 'discard', requestId: 'gone' }), before = dataSnapshot(s), late = send(s, changes, { requestId: 'gone' });
  same('폐기한 번호가 뒤늦게 도착하면 거부', [d1.ok, d1.result, late.outcome, late.error, dataSnapshot(s) === before], [true, 'discarded', 'reject', 'discarded', true]);
  same('같은 번호를 다시 폐기', s.post({ action: 'discard', requestId: 'gone' }).result, 'discarded');
  send(s, changes, { requestId: 'done' }); const d2 = s.post({ action: 'discard', requestId: 'done' });
  same('이미 저장된 번호의 폐기는 저장됨으로', [d2.ok, d2.result, find(load(s), 'c1').memo], [true, 'saved', '늦게 도착']);
  s.hooks.afterBatch = () => s.kill(); const c2 = new Device(s).ops((d, i, c) => { c('c2').memo = '응답을 못 받음'; }); send(s, c2, { requestId: 'cut' }); s.hooks = {};
  same('저장 직후 멈춘 번호의 폐기도 저장됨으로', s.post({ action: 'discard', requestId: 'cut' }).result, 'saved');
  same('번호 없는 폐기', s.post({ action: 'discard' }).outcome, 'reject');
}];
TESTS[13] = ['거부와 대기의 구분', () => {
  const edit = (d, i, c) => { c('c1').memo = '수정'; };
  const run = (name, prepare, want, change) => {
    const [s, A] = two(), changes = A.ops(change || edit); prepare(s); const before = dataSnapshot(s), v = versionOf(s), r = send(s, changes);
    check(name, r.ok === false && r.outcome === want[0] && (!want[1] || r.error === want[1]) && dataSnapshot(s) === before && versionOf(s) === v, r);
    return [s, changes];
  };
  run('한 칸 5만 자 초과', () => {}, ['reject', 'too-long'], (d, i, c) => { c('c1').memo = '가'.repeat(50001); });
  { const [s, A] = two(); const r = A.save((d, i, c) => { c('c1').memo = '가'.repeat(50000); }); check('한 칸 5만 자는 저장', r.ok && find(load(s), 'c1').memo.length === 50000, r); }
  const failing = (code, message) => s => { s.hooks.beforeBatch = () => { throw apiError(code, message); }; };
  run('API 가 요청 내용이 잘못됐다고 답함', failing(400, 'Invalid requests[1].updateCells: 하나에 셀에 허용되는 최대 문자수 50000개를 초과해서 입력했습니다.'), ['reject', 'invalid-content']);
  run('일시 장애 503', failing(503, 'The service is currently unavailable.'), ['wait', 'sheets-api']);
  run('권한 오류 403', failing(403, 'The caller does not have permission'), ['wait', 'sheets-api']);
  run('한도 오류 429', failing(429, 'Quota exceeded'), ['wait', 'sheets-api']);
  run('탭이 없어졌다는 400', failing(400, 'Invalid requests[0].updateCells: No grid with id: 5'), ['wait', 'sheets-api']);
  run('행 범위를 벗어났다는 400', failing(400, 'Invalid requests[0].updateCells: GridCoordinate.rowIndex[50000] is after last row in grid[49999]'), ['wait', 'sheets-api']);
  run('종류를 알 수 없는 400', failing(400, 'Request contains an invalid argument.'), ['wait', 'sheets-api']);
  run('시트 크기 한도 400', failing(400, 'This action would increase the number of cells in the workbook above the limit of 10000000 cells.'), ['wait', 'sheets-api']);
  run('종류를 알 수 없는 오류', s => { s.hooks.beforeBatch = () => { throw new Error('?'); }; }, ['wait', 'sheets-api']);
  run('읽기 일시 장애', s => { s.hooks.apiRead = () => { throw apiError(500, 'Internal error'); }; }, ['wait', 'sheets-api']);
  run('스크립트 속성 장애', s => { s.hooks.setProperty = () => { throw new Error('properties'); }; }, ['wait', 'server-error']);
  run('열 제목 없음', s => s.book.setCell('고객사', 0, s.book.values('고객사')[0].indexOf('메모'), '비고'), ['wait', 'sheet-structure']);
  run('열 제목 중복', s => { s.book.sheet('주소').colCount++; s.book.setCell('주소', 0, s.book.values('주소')[0].length, '주소'); }, ['wait', 'sheet-structure']);
  run('변경 기록의 열 제목 없음', s => s.book.setCell('변경 기록', 0, 0, '번호'), ['wait', 'sheet-structure']);
  run('행 번호가 지워짐', s => s.book.setCell('고객사', 2, 0, ''), ['wait', 'sheet-structure']);
  run('행 번호 중복', s => s.book.setCell('고객사', 2, 0, 'c1'), ['wait', 'sheet-structure']);
  run('잠금 대기 초과', s => { s.lockBusy = true; }, ['wait', 'lock-timeout']);
  const [s] = two();
  for (const [name, changes] of [['목록이 아님', {}], ['모르는 표', [{ t: 'zz', k: 'add', id: 'a', row: {} }]], ['번호 없음', [{ t: 'cust', k: 'add', row: {} }]], ['정해진 이름과 겹치는 번호', [{ t: 'cust', k: 'add', id: 'constructor', row: {} }]], ['바꿀 수 없는 항목', [{ t: 'cust', k: 'set', id: 'c1', set: { into: [null, 'c2'] } }]], ['모르는 상태', [{ t: 'cust', k: 'set', id: 'c1', set: { status: ['사용', '영구 삭제'] } }]], ['고객사 없는 주소', [{ t: 'addr', k: 'add', id: 'z', row: { address: 'x' } }]]]) {
    const before = s.book.snapshot(), r = send(s, changes); check('모양이 잘못된 요청 - ' + name, r.outcome === 'reject' && r.error === 'invalid-request' && s.book.snapshot() === before, r);
  }
}];
TESTS[14] = ['규칙 버전', () => {
  const [s, A] = two(), changes = A.ops((d, i, c) => { c('c1').memo = 'x'; }), before = s.book.snapshot();
  const r = [send(s, changes, { ruleVersion: 'other' }), send(s, changes, { ruleVersion: undefined })];
  same('다르거나 없으면 거부', [r.map(x => [x.outcome, x.error, x.ruleVersion]), s.book.snapshot() === before], [[['wait', 'rule-version', VERSION], ['wait', 'rule-version', VERSION]], true]);
  const a = s.post({ action: 'appendLog', customerId: 'c1', addressId: 'a1', logType: 'visit', logDate: '2026-12-24', logMemo: '이전 화면' }, 'user2@example.com');
  const l = find(load(s), 'c1').logs[1], row = rowOf(s, '컨택 이력', l.id);
  same('이전 화면의 이력 추가는 저장', [a, l.type, l.date, l.memo, l.addressId, row['기록 계정'], !!row['기록 시각'], logRows(s).length > 0], [{ ok: true }, 'visit', '2026-12-24', '이전 화면', 'a1', 'user2@example.com', true, true]);
  A.save(merge('c2', 'c1')); A.refresh().save(toTrash('c3')); const add = id => s.post({ action: 'appendLog', customerId: id, logType: 'call', logDate: '2026-12-24', logMemo: '늦은 이력' });
  same('병합된 고객사 · 휴지통 고객사 · 없는 고객사', [add('c1'), add('c3'), add('zz'), s.post({ action: 'appendLog', customerId: 'c2' })], [{ ok: true }, { ok: true }, { ok: false, error: 'customer-not-found' }, { ok: false, error: 'invalid-params' }]);
  const d = load(s); same('저장된 위치', [find(d, 'c2').logs.filter(x => x.memo === '늦은 이력').length, trashOf(d, 'c3').logs.filter(x => x.memo === '늦은 이력').length], [1, 1]);
}];
TESTS[15] = ['분류 · 폴더 삭제와 복원', () => {
  const data = sample(); data.customers[0].manualFolderId = 'f1'; data.customers[1].manualFolderId = 'f1'; data.customers[1].category = 'k2';
  const [s, A, B] = two(data);
  A.save(toTrash('c2')); A.refresh();
  const r = A.save((d, i) => { d.categories = d.categories.filter(k => k.id === 'cuc'); d.manualFolders = d.manualFolders.filter(f => f.id !== 'f1'); i.k1 = i.k2 = i.f1 = { del: true }; });
  let d = load(s);
  same('속한 고객사가 바뀌고 알림에 실림', [r.ok, find(d, 'c1').category, find(d, 'c1').manualFolderId, r.notices.filter(n => n.id === 'c1').map(n => n.kind), d.categories.map(k => k.id), d.manualFolders.map(f => f.id)], [true, 'cuc', undefined, ['category-missing', 'folder-missing'], ['cuc'], ['f2']]);
  const r2 = A.refresh().save(restore('c2')); d = load(s);
  same('복원한 고객사', [r2.ok, find(d, 'c2').category, find(d, 'c2').manualFolderId, r2.notices.map(n => n.kind), find(d, 'c2').deletedAt], [true, 'cuc', undefined, ['category-missing', 'folder-missing'], undefined]);
  // 폴더 해체: 화면이 고객사의 폴더를 비우고 폴더를 지웁니다.
  const [s2, C] = two(data), r3 = C.save((x, i) => { x.customers.forEach(c => { if (c.manualFolderId === 'f1') delete c.manualFolderId; }); x.manualFolders = x.manualFolders.filter(f => f.id !== 'f1'); i.f1 = { del: true }; });
  same('폴더 해체', [r3.ok, r3.notices, load(s2).customers.map(c => c.manualFolderId)], [true, [], Array(4).fill(undefined)]);
}];
TESTS[16] = ['주소와 좌표', () => {
  let [s, A, B] = two();
  let r = A.save((d, i, c) => { const a = c('c1').addresses[0]; a.address = '새 주소'; delete a.lat; delete a.lng; });
  let c1 = find(load(s), 'c1'); same('주소만 바뀌고 새 좌표가 없으면 비움', [r.ok, c1.addresses[0].address, c1.addresses[0].lat, c1.lat], [true, '새 주소', undefined, 35.2]);
  r = B.save((d, i, c) => { const a = c('c1').addresses[0]; a.lat = 33.3; a.lng = 126.5; });
  c1 = find(load(s), 'c1'); same('이전 주소의 좌표가 뒤늦게 도착하면 저장하지 않음', [r.ok, c1.addresses[0].lat], [true, undefined]);
  [s, A] = two(); r = A.save((d, i, c) => { Object.assign(c('c1').addresses[0], { address: '새 주소', lat: 36.1, lng: 128.2 }); });
  c1 = find(load(s), 'c1'); same('주소와 새 좌표를 함께 저장', [r.ok, c1.addresses[0].lat, c1.addresses[0].lng, c1.lat], [true, 36.1, 128.2, 36.1]);
  [s, A] = two(); A.save((d, i, c) => { c('c1').addresses[0].address = '이전 좌표가 남은 수정'; });
  same('주소를 바꿨는데 이전 좌표가 그대로 있으면 비움', find(load(s), 'c1').addresses[0].lat, undefined);
  [s, A] = two(); A.save((d, i, c) => { c('c1').addresses[0].address = '같은 건물'; i.a1 = { geo: '같은 건물' }; });
  same('다시 구한 좌표가 같은 값이면 유지', find(load(s), 'c1').addresses[0].lat, 37.5);
  [s, A] = two(); A.save((d, i, c) => { const a = c('c1').addresses[0]; delete a.lat; delete a.lng; a.detail = '3층'; });
  c1 = find(load(s), 'c1'); same('좌표를 못 구했지만 주소가 그대로면 유지', [c1.addresses[0].detail, c1.addresses[0].lat], ['3층', 37.5]);
}];
TESTS[17] = ['병합으로 만들어진 고객사의 영구 삭제', () => {
  const data = sample(), words = [];
  data.customers.slice(0, 2).forEach((c, n) => { c.name = '지울이름' + n; c.memo = '지울메모' + n; c.contacts = [{ name: '지울옛담당' + n }]; c.addresses.forEach((a, i) => { a.address = '지울주소' + n + i; a.contactName = '지울담당' + n + i; a.contactPhone = '010-0000-77' + n + i; }); c.logs[0].memo = '지울이력' + n; });
  const [s, A] = two(data);
  A.save((d, i, c) => { c('c1').memo = '지울메모수정'; c('c1').addresses[0].contactName = '지울담당수정'; });
  A.refresh().save((d, i, c) => { c('c1').addresses.pop(); i.b1 = { del: true }; });
  s.post({ action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24', logMemo: '지울이력추가' });
  A.refresh().save(merge('c2', 'c1')); A.refresh().save((d, i, c) => { c('c3').memo = '남을메모'; }); A.refresh().save(toTrash('c2')); A.refresh();
  s.book.sheets.push({ id: 99, title: '데이터', rows: [['지울이름0']], rowCount: 10, colCount: 2, frozen: 0 });
  const ids = new Set(logRows(s).map(r => r['요청 번호'])), rows = logRows(s).length, r = A.save(purge('c2'), { requestId: 'purge' });
  const left = ['고객사', '주소', '컨택 이력', '변경 기록'].flatMap(t => s.book.values(t).flat().filter(x => /지울|0000-77/.test(String(x))));
  check('이름 · 메모 · 주소 · 연락처 · 이력과 변경 기록의 값이 없음', r.ok && left.length === 0, [r, left]);
  same('두 고객사의 행', ['c1', 'c2'].map(id => { const x = rowOf(s, '고객사', id); return [x['상태'], x['고객사명'], x['병합된 고객사ID'], x['기타']]; }), [['영구 삭제', '', '', ''], ['영구 삭제', '', '', '']]);
  const after = new Set(logRows(s).map(x => x['요청 번호']));
  check('요청 번호는 남음', [...ids].every(x => after.has(x)) && after.has('purge') && logRows(s).length > rows, [...after]);
  check('다른 고객사의 변경 기록은 유지', logRows(s).some(x => x['새 값'] === '남을메모'), '');
  const d = load(s); same('다른 고객사는 그대로', [d.customers.map(c => c.id), d.trash.length], [['c3', 'c4'], 0]);
  // 보던 내용이 달라졌으면 묻습니다.
  const [s2, C, D] = two(); C.save(toTrash('c1')); C.refresh(); D.refresh();
  s2.post({ action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' });
  same('휴지통에 새 이력이 더해졌으면 충돌', reasons(D.save(purge('c1'))), ['different+']);
  same('휴지통에 없는 고객사는 영구 삭제하지 않음', reasons(send(s2, [{ t: 'cust', k: 'purge', id: 'c2', seen: '' }])), ['not-in-trash-']);
}];
TESTS[18] = ['이동 경로', () => {
  const [s, A] = two(), route = (n, label) => ({ id: 'rh' + n, label: label || '경로' + n, origin: n % 2 ? null : { lat: 37, lng: 127, label: '출발' }, stops: [{ id: 'c1', name: '더미1', lat: 37.5, lng: 127.1 }], savedAt: '2026-12-24T00:00:' + String(n).padStart(2, '0') + '.000Z' });
  const add = (n, label) => A.refresh().save(d => { const e = route(n, label); d.routeHistory = d.routeHistory.filter(h => h.label !== e.label); d.routeHistory.unshift(e); d.routeHistory = d.routeHistory.slice(0, 10); });
  for (let n = 1; n <= 11; n++) { const r = add(n); if (!r.ok) check('저장 ' + n, false, r); }
  let list = load(s).routeHistory;
  same('최근 10건만', list.map(r => r.id), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map(n => 'rh' + n));
  same('내용이 그대로', canon(list[1]), canon(route(10)));
  add(12, '경로5'); list = load(s).routeHistory;
  same('같은 이름을 다시 저장하면 이전 경로 삭제', [list.length, list[0].id, list.some(r => r.id === 'rh5'), rowOf(s, '이동 경로', 'rh5')['상태']], [10, 'rh12', false, '삭제']);
  const r = A.refresh().save((d, i) => { d.routeHistory = d.routeHistory.filter(h => h.id !== 'rh9'); i.rh9 = { del: true }; });
  same('경로 삭제', [r.ok, load(s).routeHistory.length], [true, 9]);
}];
TESTS[19] = ['변경 기록 보관 기간', () => {
  const [s] = two(), day = n => new Date(Date.now() - n * 86400000).toISOString();
  [['old1', 91], ['old2', 91], ['keep1', 89], ['old3', 91], ['keep2', 0]].forEach(([id, n], i) => ['요청 번호', '시각', '항목'].forEach((h, k) => s.book.setCell('변경 기록', i + 1, s.book.values('변경 기록')[0].indexOf(h), [id, day(n), '변경 없음'][k])));
  const count = s.book.sheet('변경 기록').rowCount, r = send(s, [], { requestId: 'now' });
  same('91일 된 줄만 삭제', [r.ok, logRows(s).map(x => x['요청 번호']), s.book.sheet('변경 기록').rowCount], [true, ['keep1', 'keep2', 'now'], count - 3]);
  s.book.sheet('변경 기록').rowCount = 4; [1, 2, 3].forEach(i => s.book.setCell('변경 기록', i, 1, day(95)));
  const r2 = send(s, [], { requestId: 'full' }); same('빈 행이 없고 모두 지난 줄이어도 저장', [r2.ok, logRows(s).map(x => x['요청 번호'])], [true, ['full']]);
}];
TESTS[20] = ['조회 도중의 저장', () => {
  // 구글 시트 API 로 읽는 경로와, 그 API 를 쓸 수 없어 SpreadsheetApp 으로 읽는 경로에서 같은 것을 확인합니다.
  for (const [tag, viaApi] of [['API · ', true], ['SpreadsheetApp · ', false]]) {
    const block = s => { if (!viaApi) s.hooks.apiRead = () => { throw apiError(503, 'The service is currently unavailable.'); }; };
    const run = times => {
      const [s, A] = two(); let n = 0, reads = 0;
      // 주소 탭을 읽고 난 뒤에 상대가 고객사와 주소를 함께 저장하는 상황입니다.
      const middle = () => { reads++; if (n < times) { n++; const h = s.hooks; s.hooks = {}; const r = new Device(s).save((d, i, c) => { c('c1').memo = '도중' + n; c('c1').addresses[0].detail = '도중' + n; }); s.hooks = h; if (!r.ok) throw new Error(js(r)); } };
      if (viaApi) s.hooks.apiDone = (_, ranges) => { if (ranges.some(x => x.includes('컨택 이력'))) middle(); };
      else s.hooks.sheetRead = title => { if (title === '컨택 이력') middle(); };
      block(s);
      const r = s.post({ action: 'load' }); return [r, reads];
    };
    let [r, reads] = run(1), c = r.ok && find(r.data, 'c1');
    same(tag + '1회 바뀌면 다시 읽어 맞는 자료', [r.ok, c && c.memo, c && c.addresses[0].detail, reads], [true, '도중1', '도중1', 2]);
    [r, reads] = run(3); same(tag + '3회 연속 바뀌면 corrupt-data', [r, reads], [{ ok: false, error: 'corrupt-data' }, 3]);
    const [s] = two(); s.hooks.sheetRead = t => { if (t === '주소') throw new Error('일시 오류'); };
    if (viaApi) s.hooks.apiRead = (_, ranges) => { if (ranges && ranges.some(x => x.includes('주소'))) throw new Error('일시 오류'); };
    block(s);
    same(tag + '읽기 오류가 계속되면 corrupt-data', s.post({ action: 'load' }), { ok: false, error: 'corrupt-data' });
  }
  const [s] = two(); s.hooks.apiRead = () => { throw new Error('x'); }; same('구글 시트 API 가 막혀도 조회는 정상', s.post({ action: 'load' }).ok, true);
}];
TESTS[21] = ['값이 그대로 보관됨', () => {
  const data = sample();
  Object.assign(data.customers[0], { memo: '=1+1', name: '2026-12-24', contacts: [{ name: '옛담당', phone: '010-3333-3333', addressId: 'a1' }], extraNote: { b: [1, 'x', false], a: null }, flag: false, status: '화면 값' });
  Object.assign(data.customers[1], { memo: '첫째 줄\n둘째 줄\t탭 "따옴표" \\ 역슬래시 😀👨‍👩‍👧', contacts: [], name: '  앞뒤 공백  ' });
  Object.assign(data.customers[0].addresses[0], { contactPhone: '01044444444', lat: 37.123456789012345, lng: -127.00000000000001, label: 'TRUE', detail: '3월 4일', floor: 3 });
  data.customers[1].addresses[0] = { id: 'a2', label: '', address: '', detail: '', contactName: '담당만', contactPhone: '0012' };
  Object.assign(data.customers[0].logs[0], { memo: '+82 1e5', result: '완료' });
  // 대표 좌표는 좌표가 있는 첫 주소의 좌표입니다.
  data.customers[0].lat = data.customers[0].addresses[0].lat; data.customers[0].lng = data.customers[0].addresses[0].lng;
  data.customers[1].lat = 35.2; data.customers[1].lng = 129;
  const direct = newServer(data), viaApply = newServer({ customers: [] });
  same('시트에 옮긴 자료의 조회', canon(load(direct)), canon(data));
  const t = SR.flatten(data), r = send(viaApply, SR.diff(SR.emptyTables(), t, {}).ops);
  same('요청으로 저장한 자료의 조회', [r.ok, canon(load(viaApply))], [true, canon(data)]);
  same('좌표는 숫자', typeof load(viaApply).customers[0].addresses[0].lat, 'number');
  check('시트의 모든 칸은 글자', SR.TABLES.every(x => viaApply.book.values(SR.TABS[x].title).flat().every(v => typeof v === 'string' || v === undefined)), '');
  const A = new Device(viaApply); same('받은 자료를 그대로 다시 보내면 변경 없음', A.ops(() => {}), []);
  const r2 = A.save((d, i, c) => { c('c1').memo = ''; c('c1').contacts = []; c('c2').addresses[0].contactPhone = '0013'; });
  const d = load(viaApply); same('비우기와 정해진 열에 없는 값 수정', [r2.ok, find(d, 'c1').memo, find(d, 'c1').contacts, find(d, 'c1').extraNote, find(d, 'c2').addresses[0].contactPhone], [true, '', [], { b: [1, 'x', false], a: null }, '0013']);
  const issues = []; SR.flatten({ customers: [{ id: 'x', logs: [{ memo: '번호 없음' }], addresses: [{ id: 'y' }, { id: 'y' }] }], categories: [{ id: 'k', name: 'n', zz: 1 }] }, issues);
  same('옮길 수 없는 값은 목록으로 알림', issues.map(x => x.kind).sort(), ['duplicate-id', 'missing-id', 'no-column']);
}];
TESTS[22] = ['문자발송이 읽는 항목', () => {
  const data = sample(); data.customers[0].contacts = [{ name: '옛담당', phone: '010-3333-3333', addressId: 'a1' }]; data.trash = [customer(8, { deletedAt: '2026-12-01T00:00:00.000Z' })];
  const old = new Server(CODE); old.post({ action: 'save', payload: js(data) });
  const pick = r => ({ ok: r.ok, list: Array.isArray(r.data.customers), customers: r.data.customers.map(c => ({ name: c.name, owner: c.owner, id: c.id, category: c.category, memo: c.memo, addresses: c.addresses.map(a => [a.id, a.label, a.address, a.contactName, a.contactPhone]), contacts: (c.contacts || []).map(x => [x.name, x.phone, x.addressId]) })), trash: r.data.trash.map(t => t.id) });
  same('이전 방식과 새 방식의 조회가 같음', pick(newServer(data).post({ action: 'load' })), pick(old.post({ action: 'load' })));
}];
TESTS[23] = ['소유자', () => {
  const [s, , B] = two();
  B.save((d, i, c) => { c('c1').memo = '상대가 수정'; }); same('상대가 수정해도 소유자 유지', [find(load(s), 'c1').memo, find(load(s), 'c1').owner], ['상대가 수정', '태일']);
  B.refresh().save((d, i, c) => { c('c1').owner = '정열'; }); same('소유자를 직접 바꾸면 변경', find(load(s), 'c1').owner, '정열');
}];
TESTS[24] = ['열 순서를 바꾼 시트', () => {
  const s = newServer(sample(), { shuffle: book => book.sheets.forEach(x => { if (x.title !== '시트1') { x.rows = x.rows.map(r => { const o = r.slice().reverse(); return x.title === '저장 정보' ? o : ['사용자가 더한 열', ...o]; }); if (x.title !== '저장 정보') x.colCount++; } }) });
  same('조회', canon(load(s)), canon(newServerData()));
  const A = new Device(s), r = A.save((d, i, c) => { c('c1').memo = '수정'; c('c1').logs.push(log('n1')); merge('c2', 'c3')(d, i); }), d = load(s);
  same('저장', [r.ok, find(d, 'c1').memo, find(d, 'c1').logs.length, find(d, 'c2').addresses.length], [true, '수정', 2, 4]);
  A.refresh().save(toTrash('c1')); const p = A.refresh().save(purge('c1')); same('영구 삭제', [p.ok, load(s).trash.length], [true, 0]);
}];
function newServerData() { return load(newServer()); }
TESTS[25] = ['새 방식의 전체 저장 · 이전 중의 여섯 액션', () => {
  let s = newServer(), snap = s.book.snapshot();
  same('새 방식에서 전체 저장은 거부', [s.post({ action: 'save', payload: '{"customers":[]}' }), s.book.snapshot() === snap], [{ ok: false, error: 'save-blocked' }, true]);
  const ops = new Device(s).ops((d, i, c) => { c('c1').memo = 'x'; }); s.call('setStorageMode_', '이전 중'); snap = s.book.snapshot();
  const r = [send(s, ops), s.post({ action: 'discard', requestId: 'q' }), s.post({ action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' }), s.post({ action: 'save', payload: '{}' })];
  same('이전 중에 네 저장 액션은 거부', [r.map(x => [x.ok, x.error, x.outcome || '']), s.book.snapshot() === snap], [[[false, 'save-blocked', 'wait'], [false, 'save-blocked', 'wait'], [false, 'save-blocked', ''], [false, 'save-blocked', '']], true]);
  same('조회는 corrupt-data · 로그인 확인은 정상', [s.post({ action: 'load' }), s.post({ action: 'ping' }).ok], [{ ok: false, error: 'corrupt-data' }, true]);
  let thrown = ''; try { s.call('createStorageTabs_'); } catch (e) { thrown = e.message; } check('탭이 있으면 다시 만들지 않음', /이미 있음/.test(thrown) && s.book.snapshot() === snap, thrown);
  check('새 탭 8개에 경고만 하는 보호', s.book.sheets.filter(x => x.warningOnly).length === 8, '');
  same('탭 만들기와 저장 형식 변경은 웹 요청으로 부를 수 없음', ['createStorageTabs_', 'setStorageMode_', 'createStorageTabs', 'setStorageMode'].map(a => s.post({ action: a }).error), Array(4).fill('unknown-action'));
}];
TESTS[26] = ['저장 형식을 알 수 없음', () => {
  const cases = {
    '탭 없음': b => { b.sheets = b.sheets.filter(x => x.title !== '저장 정보'); }, '제목 없음': b => b.setCell('저장 정보', 0, 0, ''), '제목 중복': b => { b.sheet('저장 정보').colCount = 3; b.setCell('저장 정보', 0, 2, '저장 형식'); },
    '값 없음': b => b.setCell('저장 정보', 1, 0, ''), '모르는 값': b => b.setCell('저장 정보', 1, 0, '새방식'), '전체 버전 없음': b => b.setCell('저장 정보', 1, 1, ''), '행 전체가 없음': b => { b.sheet('저장 정보').rows = []; },
    '새 탭이 하나만 남음': b => { b.sheets = b.sheets.filter(x => ['시트1', '데이터', '폴더'].includes(x.title)); }
  };
  for (const name of Object.keys(cases)) {
    const s = newServer(); s.book.sheets.push({ id: 99, title: '데이터', rows: [['{"customers":[{"id":"c1","name":"이전"}]}']], rowCount: 10, colCount: 2, frozen: 0 });
    const ops = new Device(s).ops((d, i, c) => { c('c1').memo = 'x'; }); cases[name](s.book); const snap = s.book.snapshot();
    const r = [send(s, ops), s.post({ action: 'discard', requestId: 'q' })], o = [s.post({ action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' }), s.post({ action: 'save', payload: '{}' })];
    check(name, r.every(x => x.outcome === 'wait' && x.error === 'storage-info') && o.every(x => x.ok === false) && js(s.post({ action: 'load' })) === js({ ok: false, error: 'corrupt-data' }) && s.book.snapshot() === snap && s.post({ action: 'ping' }).ok, [r, o]);
  }
}];
TESTS[27] = ['잠금을 기다리는 동안 저장 형식이 바뀜', () => {
  for (const [from, name, body] of [['새 방식', 'apply', null], ['새 방식', 'appendLog', { action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' }], ['새 방식', 'discard', { action: 'discard', requestId: 'q' }], ['이전 방식', 'appendLog', { action: 'appendLog', customerId: 'c1', logType: 'call', logDate: '2026-12-24' }], ['이전 방식', 'save', { action: 'save', payload: '{"customers":[]}' }]]) {
    const s = newServer(sample(), { mode: from }); s.book.sheets.push({ id: 99, title: '데이터', rows: [['{"customers":[{"id":"c1"}]}']], rowCount: 10, colCount: 2, frozen: 0 });
    let after; s.hooks.tryLock = () => { s.hooks = {}; s.call('setStorageMode_', '이전 중'); after = s.book.snapshot(); };
    const r = body ? s.post(body) : send(s, [{ t: 'cust', k: 'set', id: 'c1', set: { memo: ['메모1', 'x'] } }]);
    check(from + '의 ' + name, r.ok === false && r.error === 'save-blocked' && s.book.snapshot() === after, r);
  }
}];
TESTS[28] = ['주소만 삭제', () => {
  const [s, A] = two(), r = A.save((d, i, c) => { c('c1').addresses.shift(); i.a1 = { del: true }; }), row = rowOf(s, '주소', 'a1');
  same('행의 주소와 담당자 정보가 비워짐', [r.ok, Object.keys(row).filter(k => row[k] !== '')], [true, ['주소ID', '고객사ID', '상태']]);
  const old = logRows(s).filter(x => x['행ID'] === 'a1').map(x => x['이전 값']);
  check('변경 기록에는 남음', ['더미로 a1', '담당a1', '010-1111-1111'].every(v => old.includes(v)), old);
  same('이력은 고객사에 남고 대표 좌표는 남은 주소로', [find(load(s), 'c1').logs.length, find(load(s), 'c1').lat, find(load(s), 'c1').addresses.map(a => a.id)], [1, 35.2, ['b1']]);
}];
TESTS[29] = ['분류 순서를 다르게 바꿈', () => {
  const [s, A, B] = two(), order = list => d => { d.categories = list.map(id => d.categories.find(k => k.id === id)); };
  const r = [A.save(order(['k2', 'k1', 'cuc'])), B.save(order(['cuc', 'k2', 'k1']))];
  same('충돌 없이 나중 순서', [r.map(x => x.ok), load(s).categories.map(k => k.id)], [[true, true], ['cuc', 'k2', 'k1']]);
  const [s2, C, D] = two(); C.save((d, i, c) => { c('c1').addresses.reverse(); }); const r2 = D.save((d, i, c) => { c('c1').addresses.push(addr('n1')); });
  same('주소 순서와 상대의 주소 추가', [r2.ok, find(load(s2), 'c1').addresses.map(a => a.id)], [true, ['b1', 'a1', 'n1']]);
}];
TESTS[30] = ['주소에 좌표가 없는 이전 고객사', () => {
  const make = () => { const data = sample(); data.customers[0].addresses.forEach(a => { delete a.lat; delete a.lng; }); data.customers[0].lat = 36.6; data.customers[0].lng = 127.7; return data; };
  let [s, A] = two(make()), c = find(load(s), 'c1'); same('원래 좌표로 조회', [c.lat, c.lng, c.addresses[0].lat], [36.6, 127.7, undefined]);
  A.save((d, i, x) => { x('c1').memo = '메모만 수정'; }); same('메모만 고치면 유지', find(load(s), 'c1').lat, 36.6);
  A.refresh().save((d, i, x) => { x('c1').addresses[0].address = '새 주소'; }); c = find(load(s), 'c1'); same('주소를 수정하면 버림', [c.lat, c.lng, rowOf(s, '고객사', 'c1')['기타']], [null, null, '']);
  [s, A] = two(make()); A.save((d, i, x) => { x('c1').addresses.pop(); i.b1 = { del: true }; }); c = find(load(s), 'c1'); same('주소를 삭제하면 버림', [c.lat, c.addresses.length], [null, 1]);
  [s, A] = two(make()); A.save((d, i, x) => { Object.assign(x('c1').addresses[1], { lat: 35.5, lng: 128.5 }); }); c = find(load(s), 'c1'); same('주소의 좌표를 구하면 그 좌표를 씀', [c.lat, rowOf(s, '고객사', 'c1')['기타']], [35.5, '']);
}];

// ── 컨택 자동 기록 ── 휴대폰은 구글 로그인 없이 전용 키로만 요청합니다. 날짜는 실행하는 날의 한국 날짜에서 셉니다.
const sha = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const ago = n => new Date(Date.now() + 9 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const PHONE = n => '010-0000-000' + n, digits = n => '0100000000' + n;
// 고객사마다 a 주소에 다른 번호가 있고, b 주소에는 번호가 없습니다.
const withPhones = () => { const d = sample(); d.customers.forEach((c, i) => { c.logs = []; c.addresses[0].contactPhone = PHONE(i + 1); c.addresses[1].contactPhone = ''; }); return d; };
class Phone {
  constructor(server, email) { this.s = server; this.email = email || 'user1@example.com'; this.issue(); }
  issue() { this.key = this.s.post({ action: 'deviceIssue' }, this.email).key; this.salt = this.ask('contactNumbers').salt; return this; }
  ask(action, more, key) { return this.s.post(Object.assign({ action, key: key || this.key }, more), null); }
  mark(n) { return sha(this.salt + ':' + digits(n)); }
  call(n, day, calls, seconds) { return { n: this.mark(n), date: ago(day), type: 'call', calls, seconds }; }
  sms(n, day, sent, received) { return { n: this.mark(n), date: ago(day), type: 'sms', sent, received }; }
  add(...days) { return this.ask('contactAdd', { v: 1, days }); }
  lastAt() { return this.s.post({ action: 'deviceStatus' }, this.email).device.lastAt; }
}
const counts = r => [r.ok, r.added, r.updated, r.skipped, r.invalid, r.more];
const logsOf = (s, id) => find(load(s), id).logs.map(l => [l.type, l.date, l.memo]);
TESTS[31] = ['컨택 자동 기록 - 등록과 다시 보내기', () => {
  const s = newServer(withPhones()), P = new Phone(s), days = [P.call(1, 1, 3, 661), P.sms(1, 1, 2, 1), P.sms(2, 0, 0, 4), P.call(2, 1500, 1, 60)];
  same('등록 전의 전송 시각', P.lastAt(), null);
  s.hooks.beforeBatch = () => { throw apiError(503, 'The service is currently unavailable.'); };
  same('저장하지 못하면 오류로 답하고 전송 시각은 그대로', [P.add(...days), P.lastAt()], [{ ok: false, error: 'sheets-api' }, null]);
  s.hooks = {}; same('등록', counts(P.add(...days)), [true, 4, 0, 0, 0, false]);
  same('메모', [logsOf(s, 'c1').sort(), logsOf(s, 'c2').sort()], [[['call', ago(1), '통화 3회 · 12분 (자동 기록)'], ['sms', ago(1), '문자 발신 2건 · 수신 1건 (자동 기록)']], [['call', ago(1500), '통화 1회 · 1분 (자동 기록)'], ['sms', ago(0), '문자 수신 4건 (자동 기록)']]]);
  const l = find(load(s), 'c1').logs.find(x => x.type === 'call'), row = rowOf(s, '컨택 이력', l.id);
  same('이력의 번호와 값', [l.id, l.auto, l.addressId, row['기록 계정']], ['auto_' + sha(['c1', ago(1), 'call', 'user1@example.com'].join('\n')), { numbers: [sha(digits(1)).slice(0, 16)], calls: 3, seconds: 661 }, undefined, 'user1@example.com']);
  const v = versionOf(s), before = dataSnapshot(s);
  same('같은 자료를 다시 보내면 그대로', [counts(P.add(...days)), versionOf(s), dataSnapshot(s) === before], [[true, 0, 0, 4, 0, false], v, true]);
  P.issue(); same('휴대폰을 다시 등록한 뒤에도 그대로', [counts(P.add(P.call(1, 1, 3, 661), P.sms(1, 1, 2, 1))), versionOf(s)], [[true, 0, 0, 2, 0, false], v]);
  same('빈 목록도 정상 요청', [counts(P.add()), !!P.lastAt(), versionOf(s)], [[true, 0, 0, 0, 0, false], true, v]);
  same('받은 자료를 화면이 다시 보낼 때 변경 없음', new Device(s).ops(() => {}), []);
  const many = Array.from({ length: 60 }, (_, i) => [P.call(3, i, 1, 30), P.sms(3, i, 1, 0)]).flat();
  same('120건은 100건씩 나누어 등록', [counts(P.add(...many)), find(load(s), 'c3').logs.length, find(load(s), 'c3').logs.every(x => x.date >= ago(49))], [[true, 100, 0, 0, 0, true], 100, true]);
  same('다시 보내면 나머지', [counts(P.add(...many)), find(load(s), 'c3').logs.length, s.unlockedWrites], [[true, 20, 0, 100, 0, false], 120, 0]);
}];
TESTS[32] = ['컨택 자동 기록 - 등록하지 않는 것', () => {
  const data = withPhones(); data.customers[0].logs = [log('m1', { type: 'call', date: ago(1), memo: '직접 등록' })]; data.customers[3].addresses[1].contactPhone = PHONE(5) + ' / ' + PHONE(3);
  data.customers[1].addresses[1].contactPhone = PHONE(6);
  const s = newServer(data), P = new Phone(s), good = P.call(4, 2, 1, 60);
  let r = P.add(P.call(1, 1, 3, 600), P.sms(1, 1, 1, 0), P.call(3, 1, 1, 60), P.sms(3, 1, 1, 0), P.call(9, 1, 1, 60));
  same('직접 등록한 이력 · 두 고객사의 번호 · 등록되지 않은 번호', [counts(r), r.shared, logsOf(s, 'c1').sort(), logsOf(s, 'c3'), logsOf(s, 'c4')], [[true, 1, 0, 1, 0, false], [P.mark(3)], [['call', ago(1), '직접 등록'], ['sms', ago(1), '문자 발신 1건 (자동 기록)']], [], []]);
  const bad = [null, 'x', {}, Object.assign({}, good, { type: 'visit' }), Object.assign({}, good, { type: 'constructor' }), Object.assign({}, good, { date: ago(-1) }), Object.assign({}, good, { date: '1999-12-31' }), Object.assign({}, good, { date: '2026-02-30' }), Object.assign({}, good, { date: '어제' }), Object.assign({}, good, { calls: -1 }), Object.assign({}, good, { calls: 1.5 }), Object.assign({}, good, { calls: '1' }), P.call(4, 2, 0, 0)];
  r = P.add(...bad, good, good); same('어긋난 줄만 건너뜀', [counts(r), logsOf(s, 'c4')], [[true, 1, 0, 0, bad.length + 1, false], [['call', ago(2), '통화 1회 · 1분 (자동 기록)']]]);
  const v = versionOf(s), refused = [{ v: 2, days: [good] }, { days: [good] }, { v: 1, days: {} }, { v: 1 }, { v: 1, days: Array(3001).fill(good) }].map(x => P.ask('contactAdd', x));
  same('요청의 모양이 잘못되면 거부', [refused, versionOf(s)], [Array(5).fill({ ok: false, error: 'invalid-request' }), v]);
  // 자동 이력이 다른 고객사의 것이 된 뒤, 원래 고객사의 다른 번호로 같은 날짜와 유형의 기록이 온 경우
  P.add(P.call(2, 3, 1, 60)); const id = find(load(s), 'c2').logs[0].id; r = send(s, [{ t: 'log', k: 'set', id, cid: 'c3', set: { cid: ['c2', 'c3'] } }]);
  same('계산한 번호가 다른 고객사의 이력에 쓰였으면 그 묶음만 건너뜀', [r.ok, counts(P.add(P.call(6, 3, 1, 60), P.sms(2, 3, 1, 0))), logsOf(s, 'c2')], [true, [true, 1, 0, 1, 0, false], [['sms', ago(3), '문자 발신 1건 (자동 기록)']]]);
  // 담당자가 다른 고객사로 옮긴 경우
  r = new Device(s).save((d, i, c) => { c('c4').addresses[0].contactPhone = ''; c('c1').addresses[1].contactPhone = PHONE(4); });
  same('번호를 옮긴 뒤 다시 보내도 지난 기록은 새 고객사에 추가하지 않음', [r.ok, counts(P.add(good, P.call(4, 0, 1, 60))), logsOf(s, 'c4').length, logsOf(s, 'c1').filter(l => l[0] === 'call').map(l => l[1]).sort()], [true, [true, 1, 0, 0, 0, false], 1, [ago(1), ago(0)]]);
}];
TESTS[33] = ['컨택 자동 기록 - 늦은 통화의 반영', () => {
  const data = withPhones(); data.customers[0].addresses[1].contactPhone = PHONE(7);
  const s = newServer(data), P = new Phone(s), get = day => find(load(s), 'c1').logs.find(l => l.date === ago(day));
  P.add(P.call(1, 1, 1, 50), P.call(1, 7, 1, 50), P.call(1, 8, 1, 50)); const first = get(1);
  send(s, [{ t: 'log', k: 'set', id: first.id, cid: 'c1', set: { 'x:auto': [first.auto, Object.assign({ summary: '요약' }, first.auto)] } }]);
  const r = P.add(P.call(1, 1, 2, 130), P.call(7, 1, 1, 60), P.call(1, 7, 2, 130), P.call(1, 8, 2, 130));
  same('어제와 7일 전은 반영하고 8일 전은 그대로', [counts(r), [1, 7, 8].map(n => get(n).memo)], [[true, 0, 2, 1, 0, false], ['통화 3회 · 4분 (자동 기록)', '통화 2회 · 3분 (자동 기록)', '통화 1회 · 1분 (자동 기록)']]);
  same('이력의 번호 · 모르는 항목 · 연락처 번호', [get(1).id, get(1).auto], [first.id, { summary: '요약', numbers: [1, 7].map(n => sha(digits(n)).slice(0, 16)), calls: 3, seconds: 190 }]);
  const v = versionOf(s); same('값이 줄어도 그대로', [counts(P.add(P.call(1, 1, 1, 10))), versionOf(s)], [[true, 0, 0, 1, 0, false], v]);
  P.add(P.call(1, 1, 1, 999)); same('항목마다 큰 값', [get(1).auto.calls, get(1).auto.seconds, get(1).memo], [3, 999, '통화 3회 · 17분 (자동 기록)']);
}];
TESTS[36] = ['컨택 자동 기록 - 통화별 한마디', () => {
  const s = newServer(withPhones()), P = new Phone(s), get = n => find(load(s), 'c1').logs.find(l => l.date === ago(n) && l.type === 'call');
  const call = (n, calls, seconds, ...topics) => Object.assign(P.call(1, n, calls, seconds), topics.length ? { topics: topics.map(([at, text]) => ({ at, text })) } : {});
  const A = ['09:00:00', '더미 견적을 요청함'], B = ['15:30:00', '더미 방문 날짜를 의논함'];
  P.add(call(1, 1, 60, A), call(30, 1, 60)); same('새 이력의 메모', [get(1).memo, get(1).auto.topics], ['더미 견적을 요청함 · 통화 1회 · 1분 (자동 기록)', [{ at: A[0], text: A[1] }]]);
  P.add(call(1, 2, 120, B, A)); same('같은 날의 다음 통화는 시각순으로 이음', get(1).memo, '더미 견적을 요청함 / 더미 방문 날짜를 의논함 · 통화 2회 · 2분 (자동 기록)');
  same('같은 것을 다시 보내면 고치지 않음', counts(P.add(call(1, 2, 120, A, B))), [true, 0, 0, 1, 0, false]);
  same('한마디가 없는 앞 버전의 앱이 보내도 남음', [counts(P.add(call(1, 3, 180))), get(1).memo], [[true, 0, 1, 0, 0, false], '더미 견적을 요청함 / 더미 방문 날짜를 의논함 · 통화 3회 · 3분 (자동 기록)']);
  same('7일이 지나면 한마디만 더함', [counts(P.add(call(30, 5, 999, A))), get(30).memo, get(30).auto.calls], [[true, 0, 1, 0, 0, false], '더미 견적을 요청함 · 통화 1회 · 1분 (자동 기록)', 1]);
  P.add(call(1, 3, 180, ['09:00:00', '더미 견적을 다시 보냄'])); same('다시 만든 한마디로 바꿈', get(1).memo, '더미 견적을 다시 보냄 / 더미 방문 날짜를 의논함 · 통화 3회 · 3분 (자동 기록)');
  const d = new Device(s); d.save(x => { find(x, 'c1').logs.find(l => l.date === ago(1)).memo = '직접 고친 메모'; });
  P.add(call(1, 4, 240, ['18:00:00', '더미 설치를 확인함'])); same('직접 고친 메모는 그대로 두고 값은 보관', [get(1).memo, get(1).auto.calls, get(1).auto.topics.length], ['직접 고친 메모', 4, 3]);
  const wrong = [[{ at: '9:00', text: '가' }], [{ at: '25:00:00', text: '가' }], [{ at: '09:00:00' }], [null], '가', Array(101).fill({ at: '09:00:00', text: '가' })].map(topics => Object.assign(P.call(1, 2, 1, 60), { topics }));
  same('어긋난 한마디가 든 줄은 등록하지 않음', counts(P.add(...wrong)), [true, 0, 0, 0, wrong.length, false]);
  P.add(call(3, 1, 60, ['10:00:00', '  더미\n줄바꿈  ' + '가'.repeat(200)], ['11:00:00', '  '])); same('줄바꿈을 없애고 100자까지, 빈 한마디는 제외', [get(3).auto.topics.length, get(3).auto.topics[0].text.length, get(3).memo.startsWith('더미 줄바꿈 가')], [1, 100, true]);
  const many = h => Array.from({ length: 60 }, (_, i) => [h + ':' + String(i).padStart(2, '0') + ':00', '더미 ' + h + i]);
  P.add(call(4, 1, 60, ...many('10'))); P.add(call(4, 1, 60, ...many('11'))); same('나누어 받아도 이력 1건에 100개까지, 먼저 있던 것을 남김', [get(4).auto.topics.length, get(4).auto.topics.filter(t => t.at.startsWith('10')).length, counts(P.add(call(4, 1, 60, ...many('11'))))], [100, 60, [true, 0, 0, 1, 0, false]]);
}];
TESTS[37] = ['컨택 자동 기록 - 문자와 카카오톡의 건수 구분', () => {
  const s = newServer(withPhones()), P = new Phone(s), get = n => find(load(s), 'c1').logs.find(l => l.date === ago(n) && l.type === 'sms');
  const day = (n, sent, received, kakao, topics) => Object.assign(P.sms(1, n, sent, received), kakao === undefined ? {} : { kakao }, topics ? { topics } : {});
  P.add(day(1, 1, 2, 3), day(2, 0, 0, 4), day(3, 0, 2), day(9, 1, 0));
  same('문자와 카카오톡 · 카카오톡만 · 문자만', [1, 2, 3].map(n => get(n).memo), ['문자 발신 1건 · 수신 2건 · 카톡 3건 (자동 기록)', '카톡 4건 (자동 기록)', '문자 수신 2건 (자동 기록)']);
  same('카카오톡이 없으면 값에도 넣지 않음', Object.keys(get(3).auto).sort(), ['numbers', 'received', 'sent']);
  same('앞 버전의 앱이 보내도 카카오톡 건수가 남음', [counts(P.add(day(1, 1, 3))), get(1).memo], [[true, 0, 1, 0, 0, false], '문자 발신 1건 · 수신 3건 · 카톡 3건 (자동 기록)']);
  same('문자만 있던 이력에 카카오톡을 더함', [counts(P.add(day(3, 0, 2, 1))), get(3).memo], [[true, 0, 1, 0, 0, false], '문자 수신 2건 · 카톡 1건 (자동 기록)']);
  const v = versionOf(s); same('같은 것을 다시 보내면 그대로', [counts(P.add(day(1, 1, 3, 3), day(2, 0, 0, 4), day(3, 0, 2, 1))), versionOf(s)], [[true, 0, 0, 3, 0, false], v]);
  P.add(day(2, 0, 0, 4, [{ at: '10:00:00', text: '카톡: 더미 견적을 요청함' }])); same('한마디와 함께', get(2).memo, '카톡: 더미 견적을 요청함 · 카톡 4건 (자동 기록)');
  same('어긋난 건수와 0건은 등록하지 않음', counts(P.add(day(4, 0, 0, 0), day(5, 0, 0), day(6, 1, 0, -1), day(7, 1, 0, '1'), Object.assign(P.call(1, 4, 0, 0), { kakao: 2 }))), [true, 0, 0, 0, 5, false]);
}];
TESTS[38] = ['컨택 자동 기록 - 두 계정의 기록이 서로 영향을 주지 않음', () => {
  const s = newServer(withPhones()), P = new Phone(s), Q = new Phone(s, 'user2@example.com');
  const topic = (d, at, text) => Object.assign(d, { topics: [{ at, text }] });
  const mine = (id, email) => find(load(s), id).logs.filter(l => rowOf(s, '컨택 이력', l.id)['기록 계정'] === email).map(l => l.memo).sort();
  same('같은 고객사 · 날짜 · 유형을 각각 등록', [counts(Q.add(topic(Q.call(1, 1, 9, 900), '09:00:00', '상대의 한마디'))), counts(P.add(topic(P.call(1, 1, 3, 600), '10:00:00', '나의 한마디')))], [[true, 1, 0, 0, 0, false], [true, 1, 0, 0, 0, false]]);
  same('건수와 한마디가 섞이지 않음', [mine('c1', 'user1@example.com'), mine('c1', 'user2@example.com')], [['나의 한마디 · 통화 3회 · 10분 (자동 기록)'], ['상대의 한마디 · 통화 9회 · 15분 (자동 기록)']]);
  same('한쪽의 수정은 자기 이력에만 반영', [counts(P.add(P.call(1, 1, 5, 900))), mine('c1', 'user2@example.com')], [[true, 0, 1, 0, 0, false], ['상대의 한마디 · 통화 9회 · 15분 (자동 기록)']]);
  const v = versionOf(s); same('다시 보내도 늘지 않음', [counts(P.add(P.call(1, 1, 5, 900))), counts(Q.add(Q.call(1, 1, 9, 900))), versionOf(s)], [[true, 0, 0, 1, 0, false], [true, 0, 0, 1, 0, false], v]);
  s.post({ action: 'appendLog', customerId: 'c2', logType: 'call', logDate: ago(1), logMemo: '상대가 직접 등록' }, 'user2@example.com');
  same('상대가 직접 등록한 이력은 막지 않고, 본인이 직접 등록한 이력은 막음', [counts(P.add(P.call(2, 1, 1, 60))), counts(Q.add(Q.call(2, 1, 1, 60))), mine('c2', 'user2@example.com')], [[true, 1, 0, 0, 0, false], [true, 0, 0, 1, 0, false], ['상대가 직접 등록']]);
}];
TESTS[39] = ['조회 - 이력을 등록한 사람', () => {
  const data = withPhones(); data.customers[0].logs = [log('old', { type: 'visit' })];
  const s = newServer(data), P = new Phone(s), Q = new Phone(s, 'user2@example.com'); P.add(P.call(1, 1, 1, 60)); Q.add(Q.call(1, 1, 2, 60));
  const seen = email => { const r = s.post({ action: 'load' }, email), l = find(r.data, 'c1').logs; return [l.map((x, i) => (x.id === 'old' ? 'old' : x.auto.calls) + ':' + r.loggers.c1[i]).sort(), js(r).includes('@example.com')]; };
  same('조회한 계정에 따라 표시가 바뀌고, 계정이 없는 이전 이력은 알 수 없음, 이메일은 보내지 않음', [seen('user1@example.com'), seen('user2@example.com')], [[['1:m', '2:o', 'old:-'], false], [['1:o', '2:m', 'old:-'], false]]);
}];
TESTS[34] = ['컨택 자동 기록 - 전용 키의 권한', () => {
  const data = withPhones(); data.customers[1].addresses[1].contactPhone = PHONE(3); data.trash = [customer(8, { addresses: [addr('a8', { contactPhone: PHONE(8) })], deletedAt: '2026-12-20T00:00:00.000Z' })];
  const s = newServer(data), P = new Phone(s), NO = { ok: false, error: 'device-unauthorized' }, both = (key) => [P.ask('contactNumbers', {}, key), P.ask('contactAdd', { v: 1, days: [] }, key)], KEY = Object.keys(s.properties).find(k => k.startsWith('CONTACT_DEVICE_'));
  const got = P.ask('contactNumbers'), text = js(got);
  same('대조용 번호', got, { ok: true, salt: P.salt, numbers: [1, 2, 4].map(n => P.mark(n)).sort(), shared: [P.mark(3)] });
  check('고객사명 · 담당자명 · 원래 번호가 없음', !/더미|담당|0000000|010-|"c\d"/.test(text), text);
  same('전용 키로 다른 액션은 거부', ['load', 'ping', 'save', 'apply', 'discard', 'appendLog', 'deviceStatus', 'deviceIssue', 'deviceRevoke'].map(a => P.ask(a).error), Array(9).fill('unauthorized'));
  same('키가 없거나 다르면 거부(구글 로그인이 있어도)', [s.post({ action: 'contactNumbers' }), s.post({ action: 'contactAdd', v: 1, days: [] }), ...both(P.key.slice(0, -1) + (P.key.endsWith('0') ? '1' : '0')), ...both('ALLOWED_EMAILS'), ...both({ a: 1 })], Array(8).fill(NO));
  check('키 원문을 보관하지 않음', !js(s.properties).includes(P.key.split('.')[1]) && KEY.slice(15) === P.key.split('.')[0], Object.keys(s.properties));
  const kept = s.properties[KEY]; s.properties[KEY] = js(Object.assign(JSON.parse(kept), { scope: ['other'] })); same('용도가 다른 키는 거부', both(), [NO, NO]); s.properties[KEY] = kept;
  const list = s.properties.ALLOWED_EMAILS; s.properties.ALLOWED_EMAILS = 'user2@example.com'; same('승인 목록에서 뺀 계정의 키는 거부', both(), [NO, NO]);
  delete s.properties.ALLOWED_EMAILS; same('승인 목록을 읽지 못하면 거부', both(), [NO, NO]); s.properties.ALLOWED_EMAILS = list;
  s.lockBusy = true; same('잠금 대기 초과', [P.add(), s.post({ action: 'deviceIssue' }), s.post({ action: 'deviceRevoke' })], Array(3).fill({ ok: false, error: 'lock-timeout' })); s.lockBusy = false;
  const old = P.key; P.issue(); same('다시 발급하기 전의 키는 거부하고 새 키는 허용', [both(old), P.add().ok], [[NO, NO], true]);
  s.hooks.tryLock = () => { delete s.properties[KEY]; }; same('잠금을 기다리는 동안 해제한 키는 되살아나지 않음', [P.add(P.call(1, 1, 1, 60)), KEY in s.properties, logsOf(s, 'c1')], [NO, false, []]); s.hooks = {};
  P.issue(); same('해제', [s.post({ action: 'deviceRevoke' }), s.post({ action: 'deviceStatus' }), both()], [{ ok: true, device: null }, { ok: true, device: null }, [NO, NO]]);
  P.issue(); s.hooks.apiRead = () => { throw apiError(500, 'Internal error'); }; same('자료를 읽지 못함', both(), Array(2).fill({ ok: false, error: 'sheets-api' })); s.hooks = {};
  s.call('setStorageMode_', '이전 중'); same('새 방식이 아니면 거부', both(), Array(2).fill({ ok: false, error: 'save-blocked' }));
  same('음수가 섞인 바이트도 같은 16진수', [s.context.hexOf_([-1, -128, 0, 15, 127]), s.context.hexOf_([255, 128, 0, 15, 127])], ['ff80000f7f', 'ff80000f7f']);
}];
TESTS[35] = ['컨택 자동 기록 - 번호 정리', () => {
  const s = newServer(); [['010-1111-1111', ['01011111111']], ['+82 10-1111-1111', ['01011111111']], ['02-000-0002 / 010-2222-2222', ['020000002', '01022222222']], ['내선 12', []]].forEach(([text, want]) => same(text, s.context.contactPhones_(text), want));
}];

TESTS[40] = ['길찾기 - 서버가 키를 붙여 대신 요청', () => {
  const s = newServer(), LEG = [127, 37.5, 127.1, 37.5], ask = legs => s.post({ action: 'directions', legs }), KEY = 'dummy-navi-key'; let asked = [];
  const ok = { routes: [{ result_code: 0, summary: { distance: 900, duration: 60 }, sections: [{ roads: [{ vertexes: [127, 37.5, 127.05, 37.5] }, { vertexes: [127.1, 37.5] }] }] }] };
  s.naviReply = (q, i) => { asked.push(q); return { code: 200, body: i === 1 ? { routes: [{ result_code: 104 }] } : ok }; };
  same('키가 없으면 요청하지 않음', [ask([LEG]), asked.length], [{ ok: false, error: 'navi-key' }, 0]); s.properties.KAKAO_REST_KEY = ' ' + KEY + '\n';
  const v = versionOf(s), r = ask([LEG, LEG, LEG]), leg = { time: 60, dist: 900, path: [127, 37.5, 127.05, 37.5, 127.1, 37.5] };
  same('구간 순서대로 답하고 찾지 못한 구간만 비움', r, { ok: true, legs: [leg, null, leg] }); same('자료를 바꾸지 않음', versionOf(s), v);
  same('카카오에 보낸 요청', [asked.length, asked[0].headers.Authorization, asked[0].url], [3, 'KakaoAK ' + KEY, 'https://apis-navi.kakaomobility.com/v1/directions?origin=127,37.5&destination=127.1,37.5&summary=false']);
  asked = []; same('잘못된 구간은 거부', [undefined, [], [[127, 37.5, 127.1]], [[127, 37.5, 127.1, '37.5&x=1']], [[127, 37.5, 127.1, null]], Array(51).fill(LEG)].map(l => ask(l).error), Array(6).fill('invalid-content')); same('거부한 것은 요청하지 않음', asked.length, 0);
  s.naviReply = () => ({ code: 401, body: { msg: KEY } }); same('카카오가 거부하면 빈 구간', ask([LEG]), { ok: true, legs: [null] });
  s.naviReply = () => ({ code: 200, body: '<html>' }); same('읽을 수 없는 응답도 빈 구간', ask([LEG]), { ok: true, legs: [null] });
  s.naviReply = () => { throw new Error('Address unavailable ' + KEY); }; same('연결하지 못함', ask([LEG]), { ok: false, error: 'navi' });
  check('로그에 키가 없음', !js(s.errors).includes(KEY), s.errors);
  s.naviReply = () => { throw new Error('요청하면 안 됨'); }; same('로그인하지 않으면 거부', s.context.doPost ? JSON.parse(s.context.doPost({ postData: { contents: js({ action: 'directions', legs: [LEG] }) } }).getContent()).error : '', 'unauthorized');
}];

const picked = process.argv.slice(2).map(Number), list = Object.keys(TESTS).map(Number).filter(n => !picked.length || picked.includes(n));
let errors = 0;
for (const n of list) {
  const [title, run] = TESTS[n]; current = n; const from = results.length;
  let stopped = false;
  try { run(); } catch (e) { errors++; stopped = true; console.log('[오류] ' + n + '. ' + title + ' — ' + (e && e.stack || e)); }
  const mine = results.slice(from), bad = mine.filter(r => !r.ok);
  console.log((stopped ? '[오류] ' : bad.length ? '[실패] ' : '[통과] ') + n + '. ' + title + ' — 확인 ' + mine.length + (bad.length ? ' · 실패 ' + bad.length : ''));
  bad.forEach(r => console.log('    ✗ ' + r.name + ' — ' + String(r.got).slice(0, 600)));
}
const failed = results.filter(r => !r.ok).length;
console.log('합계 항목 ' + list.length + ' · 확인 ' + results.length + ' · 실패 ' + failed + ' · 오류 ' + errors + ' · 생략 ' + (Object.keys(TESTS).length - list.length));
process.exitCode = failed || errors ? 1 : 0;
