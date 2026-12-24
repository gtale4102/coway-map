/**
 * 화면 저장 시험 - 화면(index.html)의 저장 대기 구간을 실제 서버 코드에 이어 상황마다 확인합니다. 더미 자료만 씁니다.
 *
 *   node "시험/화면 저장 시험.js"            전체
 *   node "시험/화면 저장 시험.js" 8 11       번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다(보호를 끈 사본을 시험할 때 씁니다).
 */
'use strict';
const vm = require('vm');
const { World, SR, SQ, VERSION, OLD_KEYS, html, copy, BEGIN, END, QUEUE_BEGIN, QUEUE_END } = require('./모의 기기.js');

const results = []; let current = '';
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }

// ── 더미 자료 ──
const addr = (id, more) => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', lat: 37.5, lng: 127.1, contactName: '담당' + id, contactPhone: '010-1111-1111' }, more);
const log = (id, more) => Object.assign({ id, type: 'call', date: '2026-12-01', memo: '이력' + id }, more);
const customer = (n, more) => Object.assign({ id: 'c' + n, name: '더미' + n, category: 'k1', memo: '메모' + n, owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: [addr('a' + n), addr('b' + n, { lat: 35.2, lng: 129 })], logs: [log('l' + n, { addressId: 'a' + n })] }, more);
const sample = () => ({
  customers: [1, 2, 3, 4, 5].map(n => customer(n)),
  categories: [{ id: 'k1', name: '분류1', color: '#111111' }, { id: 'k2', name: '분류2', color: '#222222' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  manualFolders: [{ id: 'f1', name: '폴더1' }, { id: 'f2', name: '폴더2' }], routeHistory: [], trash: []
});
const T = SQ.TIMES, MIN = 60000, KB50 = 'ㄱ'.repeat(50001);

// ── 준비와 도우미 ──
async function ready(options, data) { const W = new World(data || sample()), D = W.device(), w = D.open(options); await W.run(100); return { W, D, w }; }
const settle = async (W, p, ms) => { let r = null; p.then(x => { r = x; }); await W.run(ms === undefined ? 1000 : ms); return r && r.result; };
const memo = (id, v) => (d, i, c) => { c(id).memo = v; };
const phone = (id, v) => (d, i, c) => { c(id).addresses[0].contactPhone = v; };
const addLog = (id, l) => (d, i, c) => { c(id).logs.push(log(l)); };
function trash(id) { return (d, i, c) => { const x = c(id); d.customers = d.customers.filter(y => y !== x); d.trash.unshift(Object.assign({}, x, { deletedAt: '2026-12-24T00:00:00.000Z' })); }; }
function restore(id) { return (d, i, c) => { const x = c(id); d.trash = d.trash.filter(y => y !== x); delete x.deletedAt; d.customers.push(x); }; }
function merge(from, into) { return (d, i, c) => { const a = c(into), b = c(from); a.addresses = a.addresses.concat(b.addresses); a.logs = a.logs.concat(b.logs); d.customers = d.customers.filter(x => x !== b); i[from] = { into }; }; }
function purge(id) { return (d, i) => { d.trash = d.trash.filter(x => x.id !== id); i[id] = { purge: true }; }; }
function split(id, fresh) { return (d, i, c) => { const x = c(id), a = x.addresses.pop(); d.customers.push({ id: fresh, name: x.name, category: x.category, memo: '', owner: x.owner, addresses: [a], logs: [] }); }; }
const onServer = (W, id) => { const d = W.load(); return d.customers.find(c => c.id === id) || d.trash.find(c => c.id === id) || null; };
const inTrash = (W, id) => W.load().trash.some(c => c.id === id);
const answerAll = (w, choice) => w.queue.asks().map(a => w.queue.answer(a.id, a.rev, a.items.map(() => choice)));
const listOf = (D) => D.keys('list_').map(k => JSON.parse(D.map.get(k)));
const applies = (W, w) => W.requests.filter(r => r.action === 'apply' && (!w || r.win === w));
const saw = (w, kind) => w.notices.some(n => n.kind === kind);
const serverNotices = w => w.notices.filter(n => n.kind === 'server').flatMap(n => n.notices.map(x => x.kind));
const once = (f, plan) => { let n = 0; return (a, x) => a === f && n++ === 0 ? plan : null; };
const lastState = w => w.states[w.states.length - 1];
// 서버에 이 요청 번호의 변경 기록이 몇 번 적용됐는지: 이력의 수로 봅니다.
const logCount = (W, l) => W.load().customers.concat(W.load().trash).reduce((n, c) => n + c.logs.filter(x => x.id === l).length, 0);

const tests = {
  '1. 저장 1건 · 바뀐 것 없는 저장': async () => {
    const { W, w } = await ready();
    same('결과', await settle(W, w.save(memo('c1', 'A'))), 'saved');
    same('서버에 저장됨', onServer(W, 'c1').memo, 'A');
    const n = W.requests.length;
    same('바뀐 것 없음', await settle(W, w.save(() => {})), 'unchanged');
    same('요청을 보내지 않음', W.requests.length, n);
    same('남은 것 없음', [w.state().waiting, w.queue.canPurge().ok], [0, true]);
    same('이동 경로 저장', [await settle(W, w.save(d => { d.routeHistory.unshift({ id: 'r1', label: '더미 경로', origin: { lat: 37.5, lng: 127.1 }, stops: [{ id: 'c1', name: '더미1' }], savedAt: '2026-12-24T00:00:00.000Z' }); })), W.load().routeHistory.map(r => [r.id, r.label]), w.data.routeHistory.length], ['saved', [['r1', '더미 경로']], 1]);
    same('이동 경로 삭제', [await settle(W, w.save((d, i) => { d.routeHistory = []; i.r1 = { del: true }; })), W.load().routeHistory.length, w.data.routeHistory.length], ['saved', 0, 0]);
  },
  '2. 저장을 부른 직후 화면 자료를 바꿈': async () => {
    const { W, D, w } = await ready();
    const p = w.save(memo('c1', 'A'));
    same('부른 순간 기기에 기록됨', listOf(D)[0].q[0].ops[0].set.memo, ['메모1', 'A']);
    w.find('c1').memo = 'B';
    same('결과', await settle(W, p), 'saved');
    same('부른 순간의 내용만 저장', onServer(W, 'c1').memo, 'A');
    same('저장하지 않은 수정은 화면에 그대로', [w.find('c1').memo, w.state().edited], ['B', true]);
  },
  '3. 연속 저장 10건': async () => {
    const { W, w } = await ready(), before = W.count('load');
    const p = []; for (let i = 0; i < 10; i++) p.push(w.save(memo('c' + (1 + i % 3), '연속' + i)));
    await W.run(1000);
    same('결과', (await Promise.all(p)).map(r => r.result), Array(10).fill('saved'));
    same('순서대로 저장', applies(W).map(r => r.changes[0].set.memo[1]), Array.from({ length: 10 }, (_, i) => '연속' + i));
    same('조회는 1번', W.count('load') - before, 1);
    same('마지막 값', [1, 2, 3].map(n => onServer(W, 'c' + n).memo), ['연속9', '연속7', '연속8']);
  },
  '4. 요청이 끊김 · 응답이 끊김 · 30초 넘게 걸린 뒤 도착': async () => {
    for (const plan of ['cut', 'cut-reply', 'late']) {
      const { W, w } = await ready({ net: once('apply', plan) });
      same(plan + ' 결과', await settle(W, w.save((d, i, c) => { c('c1').memo = 'A'; c('c1').logs.push(log('새이력')); }), 2 * MIN), plan === 'late' ? 'waiting' : 'saved');
      const v = W.version(); W.deliver();
      same(plan + ' 한 번만 적용', [onServer(W, 'c1').memo, logCount(W, '새이력'), W.version()], ['A', 1, v]);
      same(plan + ' 같은 번호와 같은 내용', [new Set(applies(W).map(r => r.id + js(r.changes))).size, applies(W).length, applies(W)[0].limit], [1, 2, T.requestLimit]);
    }
  },
  '5. 기록 직후 · 전송 직전 · 전송 직후 · 저장됨 응답 직후 · 받은 자료 기록 직후에 앱이 닫힘': async () => {
    const isList = k => k.includes('list_'), points = {
      '기록 직후': (p, k) => p === 'write' && isList(k),
      '전송 직전': (p, a) => p === 'send' && a === 'apply',
      '전송 직후': (p, a) => p === 'served' && a === 'apply',
      '저장됨 응답 직후': (p, k, v) => p === 'write' && isList(k) && JSON.parse(v).confirmed.length > 0,
      '받은 자료 기록 직후': (p, k) => p === 'write' && k.includes('received')
    };
    for (const name of Object.keys(points)) {
      const { W, D, w } = await ready();
      w.killWhen = points[name];
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c1').logs.push(log('새이력')); });
      await W.run(100);
      check(name + ' 닫힘', w.dead);
      const off = D.open({ net: () => 'offline' }); await W.run(100);
      same(name + ' 연결 없이 다시 열어도 화면에 있음', [off.find('c1') && off.find('c1').memo, off.find('c1') && off.find('c1').logs.length], ['A', 2]);
      off.die();
      const on = D.open(); await W.run(1000);
      same(name + ' 한 번만 적용', [onServer(W, 'c1').memo, logCount(W, '새이력'), on.find('c1').memo, on.find('c1').logs.length, on.state().waiting], ['A', 1, 'A', 2, 0]);
      check(name + ' 저장된 번호는 하나', new Set(applies(W).map(r => r.id)).size === 1, applies(W).map(r => r.id));
      same(name + ' 목록이 남지 않음', D.keys('list_').length, 0);
    }
  },
  '6. 저장됨 응답 뒤 조회 전에 닫고 연결 없이 다시 엶': async () => {
    let { W, D, w } = await ready();
    w.killWhen = (p, a) => p === 'send' && a === 'load';
    w.save(memo('c1', 'A')); await W.run(100);
    check('조회 전에 닫힘', w.dead && onServer(W, 'c1').memo === 'A');
    let off = D.open({ net: () => 'offline' }); await W.run(100);
    same('저장한 내용이 화면에 있음', off.find('c1').memo, 'A');
    same('이전 자료 표시 상태', [off.state().oldData, off.state().waiting], [true, 0]);
    ({ W, D, w } = await ready());
    W.other(memo('c1', '상대'));
    await settle(W, w.save(memo('c1', 'A')));
    w.killWhen = (p, a) => p === 'send' && a === 'load';
    answerAll(w, 'mine'); await W.run(100);
    check('답한 뒤 저장되고 닫힘', w.dead && onServer(W, 'c1').memo === 'A', [w.dead, onServer(W, 'c1').memo]);
    off = D.open({ net: () => 'offline' }); await W.run(100);
    same('답해서 저장한 내용도 화면에 있음', off.find('c1').memo, 'A');
  },
  '7. 조회 도중 저장이 끝나고 조회 응답이 늦게 도착': async () => {
    const { W, w } = await ready(), shown = [];
    w.net = once('load', { hold: true });
    await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(10);
    same('조회가 진행 중', w.holds.length, 1);
    const before = W.count('load'), kept = w.device.map.get(SQ.PREFIX + 'received');
    w.onShow = () => shown.push(w.find('c1').memo);
    same('저장됨', await settle(W, w.save(memo('c1', 'A'))), 'saved');
    same('조회는 동시에 하나만', W.count('load'), before);
    w.net = once('load', { hold: true }); w.letGo(); await W.run(100);
    same('버린 조회의 자료를 받은 자료로 쓰지 않고 다시 조회', [w.device.map.get(SQ.PREFIX + 'received') === kept, W.count('load'), w.holds.length], [true, before + 1, 1]);
    w.letGo(); await W.run(100);
    same('다시 조회한 자료를 받음', [w.device.map.get(SQ.PREFIX + 'received') === kept, W.count('load')], [false, before + 1]);
    same('화면이 이전 값으로 돌아가지 않음', [w.find('c1').memo, shown.includes('메모1')], ['A', false]);
  },
  '8. 같은 항목 충돌': async () => {
    for (const mode of ['내 값', '상대 값', '답하는 사이 또 수정']) {
      const { W, w } = await ready();
      W.other(memo('c1', '상대'));
      same(mode + ' 결과', await settle(W, w.save(memo('c1', '나'))), 'asking');
      const a = w.queue.asks();
      same(mode + ' 두 값을 보여 줌', [a.length, a[0].items[0].customer, a[0].items[0].label, a[0].items[0].current, a[0].items[0].mine], [1, '더미1', '메모', '상대', '나']);
      same(mode + ' 기다리는 동안 내 값으로 표시', [w.find('c1').memo, w.state().asking], ['나', 1]);
      if (mode === '상대 값') { answerAll(w, 'theirs'); await W.run(1000); same(mode, [onServer(W, 'c1').memo, w.find('c1').memo, w.state().waiting], ['상대', '상대', 0]); continue; }
      if (mode === '내 값') { answerAll(w, 'mine'); await W.run(1000); same(mode, [onServer(W, 'c1').memo, w.find('c1').memo, w.state().waiting], ['나', '나', 0]); continue; }
      W.other(memo('c1', '상대가 또'));
      answerAll(w, 'mine'); await W.run(1000);
      same(mode + ' 덮지 않고 다시 물음', [onServer(W, 'c1').memo, w.queue.asks().map(x => x.items[0].current)], ['상대가 또', ['상대가 또']]);
      const old = w.queue.asks()[0];
      W.other(memo('c1', '세 번째')); await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      same(mode + ' 보여 준 값이 바뀌면 이전 답을 받지 않음', [w.queue.answer(old.id, old.rev, ['mine']).error, w.queue.asks()[0].items[0].current], ['changed', '세 번째']);
      answerAll(w, 'mine'); await W.run(1000);
      same(mode + ' 답하면 저장', onServer(W, 'c1').memo, '나');
    }
  },
  '9. 한 요청의 묶음 셋 가운데 하나만 충돌': async () => {
    const { W, w } = await ready();
    W.other(memo('c2', '상대'));
    same('결과', await settle(W, w.save((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; c('c3').memo = 'C'; })), 'asking');
    same('둘은 바로 저장, 하나는 답을 기다림', [['c1', 'c2', 'c3'].map(x => onServer(W, x).memo), w.queue.asks().length], [['A', '상대', 'C'], 1]);
    same('나머지는 새 번호의 한 요청', [applies(W).length, applies(W)[0].id !== applies(W)[1].id, applies(W)[1].changes.length], [2, true, 2]);
  },
  '10. 답을 기다리는 동안의 추가 수정': async () => {
    const { W, D, w } = await ready();
    W.other(memo('c1', '상대'));
    await settle(W, w.save(memo('c1', '나')));
    const n = applies(W).length;
    same('같은 고객사', await settle(W, w.save(phone('c1', '010-2222-2222'))), 'asking');
    w.save(split('c1', 'n1'));                       // 주소 하나를 새 고객사로 분리(c1 과 n1 이 한 묶음)
    same('이어진 고객사', await settle(W, w.save(memo('n1', '분리한 곳'))), 'asking');
    same('앞의 셋은 보내지 않음', [applies(W).length, w.state().asking, w.state().waiting], [n, 4, 4]);
    same('관계없는 고객사', await settle(W, w.save(memo('c3', '관계없음'))), 'saved');
    same('이어진 것과 관계없는 것이 섞인 저장', await settle(W, w.save((d, i, c) => { c('c1').name = '이름 바꿈'; c('c4').memo = '섞임'; })), 'asking');
    same('관계없는 묶음만 저장', [onServer(W, 'c4').memo, onServer(W, 'c1').name], ['섞임', '더미1']);
    w.die(); const w2 = D.open(); await W.run(1000);
    same('다시 열어도 함께 기다림', [w2.state().asking, onServer(W, 'c1').addresses.length, w2.find('n1').memo], [5, 2, '분리한 곳']);
    answerAll(w2, 'mine'); await W.run(1000);
    const c1 = onServer(W, 'c1');
    same('답한 뒤 모두 처리', [c1.memo, c1.addresses.length, c1.addresses[0].contactPhone, c1.name, onServer(W, 'n1').memo, w2.state().waiting], ['나', 1, '010-2222-2222', '이름 바꿈', '분리한 곳', 0]);
  },
  '11. 처리한 뒤 처음 요청이 뒤늦게 도착': async () => {
    const quiet = (W, name) => { const v = W.version(), r = W.deliver(); same(name + ' 뒤늦은 요청은 거부', [r.length, r.map(x => x.error), W.version()], [1, ['discarded'], v]); };
    { // 묶음 여럿
      const { W, w } = await ready({ net: once('apply', 'late') });
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; }); await W.run(100);
      W.other(memo('c2', '상대')); await W.run(MIN);
      same('여럿: 나누어 저장', [onServer(W, 'c1').memo, w.queue.asks().length], ['A', 1]);
      W.other((d, i, c) => { c('c1').memo = '메모1'; c('c2').memo = '메모2'; }); quiet(W, '여럿:');
      same('여럿: 되돌린 값 유지', ['c1', 'c2'].map(x => onServer(W, x).memo), ['메모1', '메모2']);
    }
    for (const choice of ['mine', 'theirs']) { // 묶음 하나
      const { W, w } = await ready({ net: once('apply', 'late') });
      w.save(memo('c1', 'A')); await W.run(100);
      W.other(memo('c1', '상대')); await W.run(MIN);
      same('하나 ' + choice + ': 물음', w.queue.asks().length, 1);
      answerAll(w, choice); await W.run(1000);
      same('하나 ' + choice + ': 처리', [onServer(W, 'c1').memo, w.state().waiting], [choice === 'mine' ? 'A' : '상대', 0]);
      W.other(memo('c1', '메모1')); quiet(W, '하나 ' + choice + ':');
      same('하나 ' + choice + ': 되돌린 값 유지', onServer(W, 'c1').memo, '메모1');
    }
    { // 고를 수 없는 충돌: 영구 삭제하려는 사이 상대가 복원했다가 다시 휴지통으로 보냄
      const { W, w } = await ready({ net: once('apply', 'late') }, Object.assign(sample(), { trash: [customer(9, { deletedAt: '2026-12-01T00:00:00.000Z' })] }));
      w.save(purge('c9')); await W.run(100);
      W.other(restore('c9')); await W.run(MIN);
      same('고를 수 없음: 옮김', [w.queue.failedList().map(f => f.reason), w.state().waiting], [['not-in-trash'], 0]);
      W.other(trash('c9')); quiet(W, '고를 수 없음:');
      check('고를 수 없음: 영구 삭제되지 않음', inTrash(W, 'c9'));
    }
    { // 전송 기록만 남기고 앱이 닫힘
      const { W, D, w } = await ready();
      w.killWhen = (p, a, f) => { if (p !== 'send' || a !== 'apply') return false; W.late.push({ body: Object.assign({ action: a }, copy(f)), email: w.email }); return true; };
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; }); await W.run(100);
      W.other(memo('c2', '상대'));
      const w2 = D.open(); await W.run(1000);
      same('닫힌 번호: 나누어 저장', [onServer(W, 'c1').memo, w2.queue.asks().length], ['A', 1]);
      W.other((d, i, c) => { c('c1').memo = '메모1'; c('c2').memo = '메모2'; }); quiet(W, '닫힌 번호:');
      same('닫힌 번호: 되돌린 값 유지', ['c1', 'c2'].map(x => onServer(W, x).memo), ['메모1', '메모2']);
    }
  },
  '12. 새 폴더 · 새 분류를 만들며 고객사를 넣은 요청이 거부되어 나뉨': async () => {
    const bad = (a, f) => a === 'apply' && f.changes.some(o => o.set && o.set.memo && o.set.memo[1] === '거부될 메모') ? { reply: { ok: false, outcome: 'reject', error: 'invalid-content' } } : null;
    const { W, w } = await ready({ net: bad });
    same('결과', await settle(W, w.save((d, i, c) => {
      c('c1').manualFolderId = 'f9'; d.manualFolders.push({ id: 'f9', name: '새 폴더' });
      c('c2').category = 'k9'; d.categories.push({ id: 'k9', name: '새 분류', color: '#333333' });
      c('c3').memo = '거부될 메모';
    })), 'failed');
    same('폴더와 분류가 고객사에 남음', [onServer(W, 'c1').manualFolderId, onServer(W, 'c2').category, serverNotices(w)], ['f9', 'k9', []]);
    same('원인이 된 묶음만 옮김', w.queue.failedList().map(f => [f.reason, f.lines[0].customer, f.lines[0].label, f.lines[0].after]), [['reject', '더미3', '메모', '거부될 메모']]);
    { // 충돌로 나뉠 때도 같은 순서: 고객사가 답을 기다려도 폴더는 먼저 저장
      const { W, w } = await ready(); W.other(memo('c1', '상대'));
      await settle(W, w.save((d, i, c) => { c('c1').manualFolderId = 'f9'; c('c2').memo = 'x'; d.manualFolders.push({ id: 'f9', name: '새 폴더' }); }));
      same('충돌 없음', onServer(W, 'c1').manualFolderId, 'f9');
      await settle(W, w.save((d, i, c) => { c('c1').memo = '나'; })); W.other(memo('c1', '상대2'));
      await settle(W, w.save((d, i, c) => { c('c1').memo = '나2'; d.manualFolders.push({ id: 'f8', name: '새 폴더2' }); c('c1').manualFolderId = 'f8'; }));
      check('폴더는 저장', W.load().manualFolders.some(f => f.id === 'f8'), W.load().manualFolders);
    }
  },
  '13. 설계안 「충돌 처리」 표': async () => {
    let W, w;
    // 줄2 상대가 수정한 고객사를 내가 휴지통으로
    ({ W, w } = await ready()); W.other(memo('c1', '상대'));
    same('줄2 이동', await settle(W, w.save(trash('c1'))), 'saved');
    same('줄2 이동하고 알림', [inTrash(W, 'c1'), onServer(W, 'c1').memo, serverNotices(w)], [true, '상대', ['changed-by-other']]);
    // 줄3 휴지통 고객사를 수정하거나 주소를 추가
    for (const [name, edit] of [['수정', memo('c1', '나')], ['주소 추가', (d, i, c) => { c('c1').addresses.push(addr('새주소')); }]]) for (const choice of ['mine', 'theirs']) {
      ({ W, w } = await ready()); W.other(trash('c1'));
      same('줄3 ' + name + ' 물음', await settle(W, w.save(edit)), 'asking');
      same('줄3 ' + name + ' 까닭', w.queue.asks()[0].items.map(x => [x.reason, x.customer]), [['in-trash', '더미1']]);
      answerAll(w, choice); await W.run(1000);
      const c = onServer(W, 'c1'), kept = choice === 'mine';
      same('줄3 ' + name + (kept ? ' 복원하고 저장' : ' 저장하지 않음'), [inTrash(W, 'c1'), c.memo === '나' || c.addresses.length === 3, w.state().waiting], [!kept, kept, 0]);
    }
    // 줄3 복원하고 저장하기로 한 뒤, 같은 항목도 상대가 고친 것이 드러남
    for (const choice of ['mine', 'theirs']) {
      ({ W, w } = await ready()); W.other(memo('c1', '상대')); W.other(trash('c1'));
      await settle(W, w.save(memo('c1', '나'))); answerAll(w, 'mine'); await W.run(1000);
      same('줄3 복원한 뒤 값도 물음', w.queue.asks()[0].items.map(x => [x.reason, x.current, x.mine]), [['different', '상대', '나']]);
      answerAll(w, choice); await W.run(1000);
      same('줄3 복원하고 ' + choice, [inTrash(W, 'c1'), onServer(W, 'c1').memo, w.state().waiting], [false, choice === 'mine' ? '나' : '상대', 0]);
    }
    // 줄4 휴지통 고객사에 이력 추가
    ({ W, w } = await ready()); W.other(trash('c1'));
    same('줄4 저장', await settle(W, w.save(addLog('c1', '새이력'))), 'saved');
    same('줄4 그 고객사에 저장하고 알림', [inTrash(W, 'c1'), logCount(W, '새이력'), serverNotices(w)], [true, 1, ['log-in-trash']]);
    // 줄5 병합된 고객사에 주소나 이력 추가. 보내기 전에 새 자료를 받아도 같음
    for (const loadFirst of [false, true]) {
      ({ W, w } = await ready());
      if (loadFirst) { w.net = a => a === 'apply' ? 'cut' : null; }
      else W.other(merge('c1', 'c2'));
      const p = w.save((d, i, c) => { c('c1').logs.push(log('새이력')); c('c1').addresses.push(addr('새주소')); });
      await W.run(100);
      if (loadFirst) { W.other(merge('c1', 'c2')); await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(50); w.net = null; w.queue.connection(true); }
      await W.run(2 * MIN);
      const c2 = onServer(W, 'c2');
      same('줄5 합쳐진 고객사에 저장' + (loadFirst ? '(먼저 조회)' : ''), [(await p).result, c2.logs.some(l => l.id === '새이력'), c2.addresses.some(a => a.id === '새주소'), w.queue.failedList().length, serverNotices(w).sort()], ['saved', true, true, 0, ['moved-to-merged', 'moved-to-merged']]);
    }
    // 줄6 병합된 고객사를 수정하거나 다른 곳에 병합
    ({ W, w } = await ready()); W.other(merge('c1', 'c2'));
    same('줄6 수정', await settle(W, w.save(memo('c1', '나'))), 'failed');
    same('줄6 입력을 보여 줌', w.queue.failedList().map(f => [f.reason, f.lines.map(l => [l.customer, l.label, l.before, l.after])]), [['merged', [['더미1', '메모', '메모1', '나']]]]);
    ({ W, w } = await ready()); W.other(merge('c1', 'c2'));
    same('줄6 다른 곳에 병합', await settle(W, w.save(merge('c1', 'c3'))), 'failed');
    same('줄6 먼저 실행한 병합 유지', [onServer(W, 'c1'), onServer(W, 'c2').addresses.length, onServer(W, 'c3').addresses.length, w.find('c3').addresses.length], [null, 4, 2, 2]);
    // 줄7 삭제한 주소 · 영구 삭제한 고객사를 수정
    ({ W, w } = await ready()); W.other((d, i, c) => { c('c1').addresses.shift(); i.a1 = { del: true }; });
    same('줄7 삭제한 주소', await settle(W, w.save(phone('c1', '010-2222-2222'))), 'failed');
    same('줄7 까닭과 입력', w.queue.failedList().map(f => [f.reason, f.lines[0].after]), [['deleted', '010-2222-2222']]);
    ({ W, w } = await ready()); W.other(trash('c1')); W.other(purge('c1'));
    same('줄7 영구 삭제한 고객사', [await settle(W, w.save(memo('c1', '나'))), w.queue.failedList().map(f => f.reason)], ['failed', ['purged']]);
    // 줄8 삭제한 분류나 폴더를 지정
    ({ W, w } = await ready()); W.other((d, i) => { d.categories = d.categories.filter(k => k.id !== 'k2'); i.k2 = { del: true }; d.manualFolders = d.manualFolders.filter(f => f.id !== 'f2'); i.f2 = { del: true }; });
    same('줄8 저장', await settle(W, w.save((d, i, c) => { c('c1').category = 'k2'; c('c1').manualFolderId = 'f2'; })), 'saved');
    same('줄8 미분류 · 미지정과 알림', [onServer(W, 'c1').category, onServer(W, 'c1').manualFolderId, w.find('c1').category, serverNotices(w)], ['cuc', undefined, 'cuc', ['category-missing', 'folder-missing']]);
    // 줄9 속한 분류를 삭제 · 복원했는데 분류가 이미 없음
    ({ W, w } = await ready());
    await settle(W, w.save(trash('c1')));
    await settle(W, w.save((d, i, c) => { for (const x of d.customers) x.category = 'k2'; d.categories = d.categories.filter(k => k.id !== 'k1'); i.k1 = { del: true }; }));
    same('줄9 분류 삭제', [W.load().categories.map(k => k.id), onServer(W, 'c2').category], [['k2', 'cuc'], 'k2']);
    same('줄9 복원', [await settle(W, w.save(restore('c1'))), onServer(W, 'c1').category, w.find('c1').category], ['saved', 'cuc', 'cuc']);
  },
  '14. 한 칸 5만 자 초과': async () => {
    { const { W, w } = await ready();
      same('화면에서 걸림', await settle(W, w.save((d, i, c) => { c('c1').memo = KB50; c('c2').memo = 'B'; })), 'failed');
      same('그 묶음만 옮기고 나머지는 저장', [onServer(W, 'c1').memo, onServer(W, 'c2').memo, w.queue.failedList().map(f => [f.reason, f.lines[0].after.length]), applies(W).flatMap(r => r.changes.map(o => o.id))], ['메모1', 'B', [['too-long', 50001]], ['c2']]);
      same('화면은 저장된 자료로', w.find('c1').memo, '메모1'); }
    { // 서버에서 거부: 화면의 확인을 지나간 경우. 저장소의 목록에 직접 넣어 만듭니다
      const { W, D, w } = await ready(); w.die();
      const e = { id: 'long1', account: 'user1@example.com', at: 1, origin: 'long1', sent: 0, unknown: 0, tries: 0, ops: [{ t: 'cust', k: 'set', id: 'c1', set: { memo: ['메모1', KB50] } }, { t: 'cust', k: 'set', id: 'c2', set: { memo: ['메모2', 'B'] } }] };
      D.map.set(SQ.PREFIX + 'list_x', js({ form: 1, rule: VERSION, q: [e], confirmed: [], took: [] }));
      const w2 = D.open(); await W.run(1000);
      same('서버에서 거부: 그 묶음만 옮기고 나머지는 저장', [onServer(W, 'c1').memo, onServer(W, 'c2').memo, w2.queue.failedList().map(f => [f.reason, f.error]), w2.state().waiting], ['메모1', 'B', [['reject', 'too-long']], 0]);
      same('옮기기 전에 폐기', W.count('discard'), 2); }
  },
  '15. 저장 뒤 확인이 다름': async () => {
    const spoil = (W, times) => { let n = 0; W.server.hooks.afterBatch = (k, reqs) => { if (n >= times) return; const v = W.server.book.values('고객사'), r = v.findIndex(x => x[0] === 'c1'), c = v[0].indexOf('메모'); if (v[r][c] !== 'A') return; n++; W.server.book.setCell('고객사', r, c, '다른 값'); }; };
    { const { W, w } = await ready(); spoil(W, 1000);
      same('결과', await settle(W, w.save(memo('c1', 'A')), T.saveWait), 'waiting');
      await W.run(10 * MIN);
      const at = applies(W).map(r => r.at), gap = at.slice(1).map((t, i) => t - at[i]);
      same('5회 다시 보낸 뒤 폐기하고 옮김', [at.length, new Set(applies(W).map(r => r.id)).size, W.count('discard'), w.queue.failedList().map(f => f.reason), w.state().waiting], [6, 1, 1, ['verify'], 0]);
      check('간격이 늘어남', gap.every((g, i) => g >= Math.min(60000 * 0.8, 5000 * 2 ** i) && g <= 60000), gap);
      same('서버는 저장 전 값', onServer(W, 'c1').memo, '메모1'); }
    { const { W, w } = await ready(); spoil(W, 2);
      same('3회째 성공', [await settle(W, w.save(memo('c1', 'A')), T.saveWait), onServer(W, 'c1').memo, applies(W).length, W.count('discard')], ['saved', 'A', 3, 0]); }
    { const { W, D, w } = await ready(); spoil(W, 1000);
      w.save(memo('c1', 'A')); await W.run(18000);
      const n = applies(W).length; w.die(); D.open(); await W.run(10 * MIN);
      same('다시 보낸 횟수는 다시 열어도 이어서 셈', [n > 1, applies(W).length], [true, n + 6 - n]); }
    { // 묶음이 여럿이면 나누어 한 번씩만 더 보냄
      const { W, w } = await ready(); spoil(W, 1000);
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; }); await W.run(10 * MIN);
      same('나누어 원인만 옮김', [onServer(W, 'c1').memo, onServer(W, 'c2').memo, w.queue.failedList().map(f => f.lines[0].customer), applies(W).length], ['메모1', 'B', ['더미1'], 8]); }
    { // 간격을 두는 중에는 앱으로 돌아와도 바로 보내지 않음
      const { W, w } = await ready(); spoil(W, 1000);
      w.save(memo('c1', 'A')); await W.run(100); w.queue.connection(true); w.queue.appReturned(); await W.run(100);
      same('확인이 다른 건은 간격을 지킴', applies(W).length, 1); }
  },
  '16. 폐기': async () => {
    // 응답이 끊긴 뒤 상대가 고쳐 충돌한 상태를 만듭니다
    const asked = async (edit) => { const x = await ready({ net: once('apply', 'late') }); x.w.save(edit || memo('c1', 'A')); await x.W.run(100); x.W.other(memo('c1', '상대')); return x; };
    for (const choice of ['mine', 'theirs']) { // 답하기 전에 처음 요청이 저장됨
      const { W, w } = await asked(); await W.run(MIN);
      W.other(memo('c1', '메모1')); W.deliver();
      same(choice + ': 늦게 도착한 요청이 저장됨', onServer(W, 'c1').memo, 'A');
      answerAll(w, choice); await W.run(1000);
      same(choice + ': 저장된 것으로 처리', [w.state().waiting, w.queue.failedList().length, onServer(W, 'c1').memo, w.find('c1').memo, saw(w, 'already-saved')], [0, 0, 'A', 'A', choice === 'theirs']);
    }
    { // 폐기가 끊김
      const { W, w } = await asked(); await W.run(MIN);
      let n = 0; w.net = a => a === 'discard' && n++ < 2 ? (n === 1 ? 'cut' : 'cut-reply') : null;
      answerAll(w, 'mine'); await W.run(100);
      same('폐기가 끊기면 아무것도 바꾸지 않음', [onServer(W, 'c1').memo, w.state().waiting, w.find('c1').memo], ['상대', 1, 'A']);
      await W.run(MIN);
      same('다시 폐기한 뒤 저장', [W.count('discard'), onServer(W, 'c1').memo, w.state().waiting], [3, 'A', 0]);
    }
    const afterDiscard = (p, a) => p === 'served' && a === 'discard';
    { // 나누기 전에 닫힘
      const { W, D, w } = await asked((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; });
      w.killWhen = afterDiscard; await W.run(MIN); check('폐기 뒤 나누기 전에 닫힘', w.dead);
      const w2 = D.open(); await W.run(1000);
      same('나누기를 이어서 함', [onServer(W, 'c2').memo, w2.queue.asks().map(a => a.items[0].current), w2.queue.failedList().length], ['B', ['상대'], 0]);
    }
    for (const choice of ['mine', 'theirs']) { // 답 반영 전에 닫힘
      const { W, D, w } = await asked(); await W.run(MIN);
      w.killWhen = afterDiscard; answerAll(w, choice); await W.run(100); check(choice + ': 답 반영 전에 닫힘', w.dead);
      const w2 = D.open(); await W.run(1000);
      same(choice + ': 답 반영을 이어서 함', [onServer(W, 'c1').memo, w2.queue.asks().length, w2.queue.failedList().length, w2.state().waiting], [choice === 'mine' ? 'A' : '상대', 0, 0, 0]);
    }
    { // 옮기기 전에 닫힘
      const rejectAll = (a) => a === 'apply' ? { reply: { ok: false, outcome: 'reject', error: 'invalid-content' } } : null;
      const { W, D, w } = await ready({ net: rejectAll }); w.killWhen = afterDiscard;
      w.save(memo('c1', 'A')); await W.run(100); check('옮기기 전에 닫힘', w.dead && D.keys('failed_').length === 0);
      const w2 = D.open(); await W.run(1000);
      same('옮기기를 이어서 함', [w2.queue.failedList().map(f => [f.reason, f.lines[0].after]), onServer(W, 'c1').memo, w2.state().waiting], [[['reject', 'A']], '메모1', 0]);
    }
    { // 목적 기록 없이 폐기된 번호
      const { W, w } = await ready({ net: once('apply', 'cut') });
      w.save(memo('c1', 'A')); await W.run(100);
      W.serve({ action: 'discard', requestId: applies(W)[0].id }, 'user1@example.com');
      await W.run(MIN);
      same('새 번호로 다시 보내 저장', [onServer(W, 'c1').memo, w.queue.failedList().length, new Set(applies(W).map(r => r.id)).size], ['A', 0, 2]);
    }
  },
  '17. 거부된 고객사 추가에 이어진 주소와 이력': async () => {
    const bad = (a, f) => a === 'apply' && f.changes.some(o => o.t === 'cust' && o.id === 'n1' && o.k === 'add') ? { reply: { ok: false, outcome: 'reject', error: 'invalid-content' } } : null;
    const { W, w } = await ready({ net: bad });
    const p = [w.save(d => { d.customers.push({ id: 'n1', name: '더미새', category: 'k1', memo: '', owner: '태일', addresses: [], logs: [] }); }),
      w.save((d, i, c) => { c('n1').addresses.push(addr('n1a')); c('c3').memo = '관계없음'; }), w.save(addLog('n1', 'n1l'))];
    await W.run(1000);
    same('결과', (await Promise.all(p)).map(r => r.result), ['failed', 'failed', 'failed']);
    same('함께 옮김', w.queue.failedList().map(f => [f.reason, f.lines[0].customer, f.ops.map(o => o.id)]).sort(), [['linked', '더미새', ['n1a']], ['linked', '더미새', ['n1l']], ['reject', '더미새', ['n1']]].sort());
    same('관계없는 것은 저장', [onServer(W, 'c3').memo, onServer(W, 'n1'), w.find('n1'), w.state().waiting], ['관계없음', null, undefined, 0]);
    { // 이어진 변경의 결과를 모르면 폐기한 뒤에 옮김(이어받은 목록에서 생깁니다)
      const { W, D, w } = await ready(); w.die();
      const e = (id, ops, unknown) => ({ id, account: 'user1@example.com', at: 1, origin: id, sent: 0, unknown, tries: 0, ops });
      const row = { cid: 'n1', type: 'call', date: '2026-12-01' };
      D.map.set(SQ.PREFIX + 'list_x', js({ form: 1, rule: VERSION, confirmed: [], took: [], q: [
        e('r1', [{ t: 'cust', k: 'add', id: 'n1', row: { name: '더미새', status: '사용' } }], 0),
        e('r2', [{ t: 'log', k: 'add', id: 'n1l', row }, { t: 'cust', k: 'set', id: 'c3', set: { memo: ['메모3', '관계없음'] } }], 1)] }));
      const w2 = D.open({ net: bad }); await W.run(1000);
      same('결과를 모르는 번호', [w2.queue.failedList().map(f => f.reason).sort(), W.requests.filter(r => r.action === 'discard').map(r => r.id), onServer(W, 'c3').memo, w2.state().waiting], [['linked', 'reject'], ['r1', 'r2'], '관계없음', 0]);
    }
  },
  '18. 버리지 않고 기다리는 응답': async () => {
    const wait = (error, more) => ({ reply: Object.assign({ ok: false, outcome: 'wait', error }, more) });
    const cases = [
      ['sheets-api', wait('sheets-api'), 15000, 30000, s => s.paused === 'sheets-api', false], ['lock-timeout', wait('lock-timeout'), 5000, 10000, s => s.paused === 'lock-timeout', true],
      ['previous-unverified', wait('previous-unverified'), 5000, 10000, s => s.paused === 'previous-unverified', true],
      ['halted', wait('halted'), 60000, 60000, s => s.halted === true, true], ['save-blocked', wait('save-blocked', { storageMode: '이전 중' }), 60000, 60000, s => s.blocked === '이전 중', true],
      ['모르는 오류', { reply: { ok: false, error: 'something-new' } }, 5000, 10000, s => s.paused === 'something-new', true], ['모르는 outcome', { reply: { ok: false, outcome: 'later', error: 'later' } }, 5000, 10000, s => s.paused === 'later', true],
      ['outcome 없는 server-error', { reply: { ok: false, error: 'server-error', kind: 'TypeError' } }, 5000, 10000, s => s.paused === 'server-error', true],
      ['no-token', { reply: { ok: false, error: 'no-token' } }, 60000, 60000, s => s.login === true, true], ['unauthorized', { reply: { ok: false, error: 'unauthorized', reason: 'expired' } }, 60000, 60000, s => s.login === true, true]
    ];
    for (const [name, plan, first, second, seen, hurry] of cases) {
      let n = 0; const { W, w } = await ready({ net: a => a === 'apply' && n++ < 2 ? plan : null });
      same(name + ' 저장 대기', await settle(W, w.save(memo('c1', 'A')), T.saveWait), first >= 25000 || second + first > 25000 ? 'waiting' : 'saved');
      check(name + ' 상태 알림', w.states.some(seen), lastState(w));
      await W.run(5 * MIN);
      const at = applies(W).map(r => r.at), fixed = first === 60000;
      check(name + ' 간격', at.length === 3 && at[1] - at[0] >= first && at[1] - at[0] <= (fixed ? first : first * 1.2) && at[2] - at[1] >= second && at[2] - at[1] <= (fixed ? second : second * 1.2), at.slice(1).map((t, i) => t - at[i]));
      same(name + ' 버리지 않고 저장', [onServer(W, 'c1').memo, w.queue.failedList().length, w.state().waiting, w.state().halted, w.state().blocked, w.state().login], ['A', 0, 0, false, null, false]);
      { // 연결이 돌아오거나 앱으로 돌아옴
        let m = 0; const { W, w } = await ready({ net: a => a === 'apply' && m++ < 1 ? plan : null });
        w.save(memo('c1', 'A')); await W.run(1000); w.queue.connection(true); await W.run(100);
        same(name + (hurry ? ' 연결되면 바로' : ' 남은 시간을 지킴'), applies(W).length, hurry ? 2 : 1);
      }
    }
    { // 간격의 최대
      const { W, w } = await ready({ net: a => a === 'apply' ? wait('lock-timeout') : null });
      w.save(memo('c1', 'A')); await W.run(20 * MIN);
      const at = applies(W).map(r => r.at), gap = at.slice(1).map((t, i) => t - at[i]);
      check('최대 60초이고 어긋나게 함', gap.every(g => g <= 60000) && gap.slice(5).every(g => g >= 48000) && new Set(gap.slice(5)).size > 3, gap);
    }
    { // 규칙 버전이 다름
      let old = true; const { W, D, w } = await ready({ net: a => a === 'apply' && old ? wait('rule-version', { ruleVersion: 'x' }) : null });
      w.save(memo('c1', 'A')); await W.run(1000); old = false; w.queue.connection(true); await W.run(10 * MIN);
      same('규칙 버전이 다르면 새로 열 때까지 멈춤', [applies(W).length, w.state().reload, w.state().waiting], [1, true, 1]);
      w.die(); const w2 = D.open(); await W.run(1000);
      same('새로 열면 이어 보냄', [onServer(W, 'c1').memo, w2.state().reload], ['A', false]);
    }
    { // 조회 응답의 규칙 버전이 다름
      const { W, w } = await ready();
      w.net = a => a === 'load' ? { reply: Object.assign({}, W.serve({ action: 'load' }), { ruleVersion: 'x' }) } : null;
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100); w.save(memo('c1', 'A')); await W.run(1000);
      same('조회 응답의 규칙 버전이 다르면 전송을 멈춤', [applies(W).length, w.state().reload, w.state().waiting], [0, true, 1]);
    }
    { // 저장됐을 수도 있는 대기는 결과를 모르는 것으로 봄
      const { W, w } = await ready();
      let hit = 0; W.server.hooks.apiRead = (k, m) => { if (hit === 1) { hit = 2; throw new Error('unavailable'); } }; W.server.hooks.afterBatch = () => { if (!hit) hit = 1; };
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c1').logs.push(log('새이력')); }); await W.run(2 * MIN);
      same('확인하지 못한 저장', [onServer(W, 'c1').memo, logCount(W, '새이력'), w.state().waiting, w.queue.failedList().length], ['A', 1, 0, 0]);
      let n = 0; const x = await ready({ net: a => a === 'apply' && n++ < 1 ? wait('sheets-api') : null });
      x.w.save((d, i, c) => { c('c1').memo = 'A'; c('c2').memo = 'B'; }); await x.W.run(100); x.W.other(memo('c1', '상대')); await x.W.run(MIN);
      same('그 번호를 나누기 전에 폐기', [x.W.count('discard'), onServer(x.W, 'c2').memo], [1, 'B']);
    }
  },
  '19. 창 두 개 · 이어받기': async () => {
    { const { W, D, w } = await ready(), w2 = D.open(); await W.run(100);
      const p = [w.save(memo('c1', 'A')), w2.save(memo('c2', 'B'))]; await W.run(1000);
      same('각자 전송', [(await Promise.all(p)).map(r => r.result), onServer(W, 'c1').memo, onServer(W, 'c2').memo, applies(W, w).length, applies(W, w2).length], [['saved', 'saved'], 'A', 'B', 1, 1]); }
    { // 한 창을 닫고 새 창 둘을 엶
      const { W, D, w } = await ready({ net: () => 'offline' }), alive = D.open({ net: () => 'offline' }); await W.run(100);
      w.net = a => a === 'load' ? null : 'offline'; w.queue.connection(true); await W.run(100);
      w.save(memo('c1', '첫째')); w.save(memo('c1', 'A')); await W.run(100); w.die();
      const n1 = D.open(), n2 = D.open(); await W.run(1000);
      same('한 창만 이어받음', [[n1, n2, alive].map(x => applies(W, x).filter(r => r.at > 0 && x !== alive).length).sort(), onServer(W, 'c1').memo], [[0, 0, 2], 'A']);
      same('기록한 순서대로', applies(W).filter(r => r.win !== w).map(r => r.changes[0].set.memo[1]), ['첫째', 'A']); }
    { // 새로고침 직후 이전 창의 잠금이 늦게 풀림
      const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null }); D.releaseDelay = 1500;
      w.save(memo('c1', 'A')); await W.run(100); w.die();
      const w2 = D.open(); await W.run(1000); same('아직 이어받지 못함', [onServer(W, 'c1').memo, applies(W, w2).length], ['메모1', 0]);
      await W.run(T.adoptAgain[1]); same('다시 확인해 이어받음', [onServer(W, 'c1').memo, w2.find('c1').memo], ['A', 'A']); }
    { // 공간이 부족해 이어받지 못한 목록
      const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null });
      w.save(memo('c1', 'A')); await W.run(100); w.die(); D.full = k => k.includes('list_');
      const w2 = D.open(); await W.run(15000); same('이어받지 못하면 그대로 두고 건수를 알림', [w2.state().leftBehind, D.keys('list_').length, onServer(W, 'c1').memo], [1, 1, '메모1']);
      D.full = null; w2.queue.appReturned(); await W.run(1000); same('앱으로 돌아오면 다시 확인해 이어받음', [w2.state().leftBehind, onServer(W, 'c1').memo, D.keys('list_').length], [0, 'A', 0]); }
    { // 확인된 변경만 남은 목록도 같음
      const { W, D, w } = await ready(); w.killWhen = (p, a) => p === 'send' && a === 'load'; w.save(memo('c1', 'A')); await W.run(100); D.full = k => k.includes('list_');
      const w2 = D.open(); await W.run(15000); same('확인된 변경을 이어받지 못함', [w.dead, D.keys('list_').length], [true, 1]);
      D.full = null; w2.queue.appReturned(); await W.run(1000); same('확인된 변경도 다시 확인해 정리', [D.keys('list_').length, w2.find('c1').memo], [0, 'A']); }
    for (const [name, point] of [['내 목록에 기록한 직후', (p, k, v) => p === 'write' && k.includes('list_') && JSON.parse(v).took.length > 0], ['원래 목록에서 지운 직후', (p, k) => p === 'erase' && k.includes('list_')]]) {
      const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null });
      w.save((d, i, c) => { c('c1').memo = 'A'; c('c1').logs.push(log('새이력')); }); await W.run(100); w.die();
      const mid = D.open({ killWhen: point }); await W.run(100); check(name + ' 닫힘', mid.dead);
      const w3 = D.open(); await W.run(1000);
      same(name + ' 한 번만 적용', [onServer(W, 'c1').memo, logCount(W, '새이력'), w3.state().waiting, applies(W, w3).length, D.keys('list_').length], ['A', 1, 0, 1, 0]);
    }
  },
  '20. 잠금 기능 없음': async () => {
    for (const [name, open, taken] of [['아니요', () => false, true], ['예', () => Promise.resolve(true), false], ['답이 없음', () => Promise.resolve(null), false], ['묻는 함수 없음', undefined, false]]) {
      const W = new World(sample()), D = W.device(); D.hasLocks = false;
      const w = D.open({ net: a => a === 'apply' ? 'offline' : null }); await W.run(100);
      w.save(memo('c1', 'A')); await W.run(100); w.die();
      const w2 = D.open({ otherOpen: open }); await W.run(15000);
      same(name, [onServer(W, 'c1').memo, w2.state().leftBehind, D.keys('list_').length], taken ? ['A', 0, 0] : ['메모1', 1, 1]);
    }
  },
  '21. 계정': async () => {
    { const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null });
      w.save(memo('c1', 'A')); await W.run(100); w.die();
      const other = D.open({ email: 'user2@example.com' }); await W.run(15000);
      same('다른 계정: 보내지 않고 건수만', [onServer(W, 'c1').memo, other.state().otherAccount, other.state().waiting, other.find('c1').memo, applies(W, other).length], ['메모1', 1, 0, '메모1', 0]);
      same('다른 계정의 저장은 전송', [await settle(W, other.save(memo('c2', 'B'))), onServer(W, 'c2').memo], ['saved', 'B']);
      other.die(); const back = D.open(); await W.run(1000);
      same('원래 계정으로 돌아오면 전송', [onServer(W, 'c1').memo, back.state().otherAccount], ['A', 0]); }
    { const { W, w } = await ready({ net: a => a === 'apply' ? 'offline' : null });
      w.save((d, i, c) => { c('c1').memo = 'A'; d.customers.push({ id: 'n1', name: '더미새', category: 'k1', memo: '', owner: '태일', addresses: [], logs: [] }); }); await W.run(100);
      w.email = 'user2@example.com'; w.net = null; w.queue.accountChanged(); await W.run(MIN);
      same('창이 열린 채 바뀜: 보내지 않고 화면을 다시 만듦', [onServer(W, 'c1').memo, w.find('c1').memo, w.find('n1'), w.state().otherAccount, w.state().waiting], ['메모1', '메모1', undefined, 1, 0]);
      w.email = 'user1@example.com'; w.queue.accountChanged(); await W.run(MIN);
      same('다시 바뀌면 전송', [onServer(W, 'c1').memo, !!onServer(W, 'n1'), w.find('c1').memo], ['A', true, 'A']); }
    { const { W, w } = await ready({ net: a => a === 'apply' ? 'offline' : null }); w.save(memo('c1', 'A')); await W.run(100);
      w.free = false; w.email = 'user2@example.com'; w.queue.accountChanged(); await W.run(100);
      same('화면을 바꿀 수 없으면 기다림', w.find('c1').memo, 'A'); w.free = true; w.queue.screenReady(); same('바꿀 수 있게 되면 바꿈', w.find('c1').memo, '메모1'); }
    { const { W, D, w } = await ready(); w.killWhen = (p, a) => p === 'send' && a === 'load'; w.save(memo('c1', 'A')); await W.run(100);
      const other = D.open({ email: 'user2@example.com', net: () => 'offline' }); await W.run(100);
      same('확인된 변경은 계정과 관계없이 표시', other.find('c1').memo, 'A'); }
  },
  '22. 기기 저장 공간 부족': async () => {
    { const { W, D, w } = await ready(); D.full = k => k.includes('list_'); w.net = a => a === 'apply' ? 'offline' : null;
      let r = null; w.save(memo('c1', 'A')).then(x => { r = x; }); await W.run(0);
      same('목록: 즉시 알림', [r && r.result, w.kinds(), w.state().recorded, w.find('c1').memo], ['unrecorded', ['not-recorded'], false, 'A']);
      w.save(memo('c4', 'D')); same('목록: 저장마다 부른 순간 알림', w.kinds(), ['not-recorded', 'not-recorded']);
      w.net = null; w.queue.connection(true); await W.run(1000);
      same('목록: 전송은 계속', [onServer(W, 'c1').memo, w.state().waiting], ['A', 0]);
      D.full = null; w.save(memo('c2', 'B')); await W.run(1000);
      same('목록: 공간이 생기면 다시 기록', w.state().recorded, true); }
    { // 기록에 실패한 저장이 이어지는 가운데, 저장 함수가 끝나기 전에 앱이 닫힘
      const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null }); D.full = k => k.includes('list_');
      w.save(memo('c1', 'A')); await W.run(100); w.killWhen = p => p === 'erase'; w.save(memo('c2', 'B'));
      same('목록: 기록에 실패한 바로 그때 알림', [w.dead, w.kinds()], [true, ['not-recorded', 'not-recorded']]); }
    { // 이미 기록된 건 뒤에 기록하지 못한 건이 있음: 기록된 건의 전송 여부는 기록됨
      const { W, D, w } = await ready({ net: a => a === 'apply' ? 'offline' : null });
      w.save(memo('c1', 'A')); await W.run(100);
      D.full = (k, v) => k.includes('list_') && v.includes('큰 변경'); w.save(memo('c2', '큰 변경')); await W.run(MIN);
      same('기록된 건은 유지', listOf(D)[0].q.map(e => [e.ops[0].set.memo[1], e.unknown]), [['A', 1]]); }
    { const { W, D, w } = await ready(); D.full = k => k.includes('received');
      same('받은 자료: 저장', await settle(W, w.save(memo('c1', 'A'))), 'saved');
      same('받은 자료: 알리고 확인된 변경을 유지', [saw(w, 'not-recorded'), w.state().recorded, listOf(D)[0].confirmed.length, w.find('c1').memo], [true, false, 1, 'A']);
      w.die(); const w2 = D.open({ net: () => 'offline' }); await W.run(100);
      same('받은 자료: 다시 열어도 화면에 있음', w2.find('c1').memo, 'A'); w2.die();
      D.full = null; const w3 = D.open(); await W.run(1000); same('받은 자료: 공간이 생기면 정리', [D.keys('list_').length, w3.state().recorded], [0, true]); }
    { const { W, D, w } = await ready({ net: a => a === 'apply' ? { reply: { ok: false, outcome: 'reject', error: 'invalid-content' } } : null }); D.full = k => k.includes('failed_');
      w.save(memo('c1', 'A')); await W.run(1000);
      same('저장하지 못한 내용: 목록에 남기고 알림', [w.state().waiting, w.queue.failedList().length, saw(w, 'not-recorded'), w.state().recorded, w.find('c1').memo], [1, 0, true, false, 'A']);
      D.full = null; w.queue.appReturned(); await W.run(1000);
      same('저장하지 못한 내용: 공간이 생기면 옮김', [w.state().waiting, w.queue.failedList().length, w.state().recorded], [0, 1, true]); }
    { const { W, D, w } = await ready(); OLD_KEYS.forEach((k, i) => D.map.set(k, '값' + i)); D.full = k => k.endsWith(OLD_KEYS[2]) && k.includes('old_');
      same('이전 자료 옮기기: 기록하지 못한 자리는 그대로', [w.queue.moveOldData(), OLD_KEYS.map(k => D.map.has(k))], [{ moved: 8, kept: 1, removed: 0 }, OLD_KEYS.map((_, i) => i === 2)]);
      check('이전 자료 옮기기: 알림', saw(w, 'not-recorded')); }
  },
  '23. 화면을 바꿀 수 없는 동안': async () => {
    { const { W, w } = await ready(); w.free = false; W.other((d, i, c) => { c('c1').memo = '상대'; c('c2').memo = '상대2'; });
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      same('화면 그대로', [w.find('c1').memo, w.state().stale], ['메모1', true]);
      same('화면에서 본 값을 기준으로 대조', await settle(W, w.save((d, i, c) => { c('c1').memo = '나'; c('c3').memo = 'C'; })), 'asking');
      same('덮지 않음', [onServer(W, 'c1').memo, onServer(W, 'c3').memo, w.find('c2').memo], ['상대', 'C', '메모2']);
      w.free = true; w.queue.screenReady();
      same('바꿀 수 있게 되면 새 자료와 내 변경이 함께 보임', [w.find('c1').memo, w.find('c2').memo, w.find('c3').memo], ['나', '상대2', 'C']); }
    { const { W, w } = await ready(); w.find('c1').memo = '저장하지 않은 수정'; W.other(memo('c2', '상대2'));
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      same('저장하지도 지우지도 않음', [w.find('c1').memo, w.find('c2').memo, onServer(W, 'c1').memo, w.state().edited, applies(W).length], ['저장하지 않은 수정', '메모2', '메모1', true, 0]);
      same('다음 저장에 함께 기록되고 화면이 바뀜', [await settle(W, w.save(() => {})), onServer(W, 'c1').memo, w.find('c2').memo, w.state().edited], ['saved', '저장하지 않은 수정', '상대2', false]); }
    { const { W, w } = await ready(); w.data.customers = w.data.customers.filter(c => c.id !== 'c4');
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      check('없어진 자료만 있으면 화면을 바꿈', !!w.find('c4')); }
  },
  '24. 실행하지 않은 자료가 없어짐': async () => {
    for (const [name, lose, back] of [['고객사', d => { d.customers = d.customers.filter(c => c.id !== 'c4'); }, w => !!w.find('c4')], ['주소', (d, c) => { c('c4').addresses = []; }, w => w.find('c4').addresses.length === 2], ['분류', d => { d.categories = d.categories.filter(k => k.id !== 'k2'); }, w => w.data.categories.length === 3]]) {
      const { W, w } = await ready(); let r = null;
      w.save((d, i, c) => { lose(d, c); c('c1').memo = 'A'; }).then(x => { r = x; });
      check(name + ' 바로 돌아옴', back(w)); await W.run(1000);
      same(name + ' 수정은 저장', [r, onServer(W, 'c1').memo, w.find('c1').memo, saw(w, 'damaged')], [{ result: 'saved', damaged: true }, 'A', 'A', true]);
      check(name + ' 서버에 그대로', onServer(W, 'c4').addresses.length === 2 && W.load().categories.length === 3);
    }
    const { W, w } = await ready(); let r = null; w.save(d => { d.customers = []; }).then(x => { r = x; }); await W.run(100);
    same('없어지기만 함', [r, w.data.customers.length, applies(W).length], [{ result: 'unchanged', damaged: true }, 5, 0]);
    w.data.customers.push(copy(w.data.customers[0])); const before = js(w.data);
    same('비교가 중단되면 그대로 두고 실패를 알림', [await settle(W, w.save(memo('c2', 'x'))), saw(w, 'save-error'), w.data.customers.length, applies(W).length], ['failed', true, 6, 0]);
    check('화면 자료를 바꾸지 않음', js(w.data) !== before && w.data.customers.length === 6);
  },
  '25. 조회 실패와 받아들이지 않는 응답': async () => {
    { const { W, D, w } = await ready(); w.die(); W.other(memo('c1', '상대'));
      let down = true; const w2 = D.open({ net: a => down ? 'offline' : null }); await W.run(100);
      same('처음 불러오기 실패', [w2.state().oldData, w2.state().loaded, w2.find('c1').memo], [true, false, '메모1']);
      await W.run(3 * MIN); const at = W.requests.filter(r => r.win === w2 && r.action === 'load').map(r => r.at), gap = at.slice(1).map((t, i) => t - at[i]);
      check('간격을 늘리며 다시 시도', gap.length >= 4 && gap[0] >= 5000 && gap[0] <= 6000 && gap[1] >= 10000 && gap.every(g => g <= 60000), gap);
      down = false; w2.queue.connection(true); await W.run(100);
      same('성공하면 새 자료', [w2.state().oldData, w2.state().loaded, w2.find('c1').memo], [false, true, '상대']); }
    for (const [name, reply] of [['이전 방식', W => { const r = W.serve({ action: 'load' }); return { ok: true, data: Object.assign(r.data, { customers: [] }) }; }], ['corrupt-data', () => ({ ok: false, error: 'corrupt-data' })]]) {
      const { W, w } = await ready(); let bad = true; W.other(memo('c1', '상대'));
      w.net = a => a === 'load' && bad ? { reply: reply(W) } : null;
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      same(name + ' 받아들이지 않음', [w.data.customers.length, w.find('c1').memo, w.state().blocked], [5, '메모1', name === '이전 방식' ? '이전 방식' : null]);
      bad = false; await W.run(2 * MIN); same(name + ' 재시도', [w.find('c1').memo, w.state().blocked], ['상대', null]);
    }
    { const { W, w } = await ready(); W.other(memo('c1', '상대')); W.server.properties.STORAGE_HALTED = '{}';
      await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100);
      same('저장 중단을 알리고 자료는 받음', [w.state().halted, w.find('c1').memo], [true, '상대']);
      delete W.server.properties.STORAGE_HALTED; await W.run(T.returnLoadGap); w.queue.appReturned(); await W.run(100); same('풀리면 알림', w.state().halted, false); }
    { const { W, D, w } = await ready(); W.clock.shift = -86400000; W.other(memo('c1', '상대')); w.queue.appReturned(); await W.run(100);
      w.die(); const w2 = D.open({ net: () => 'offline' }); await W.run(100);
      same('기기 시계가 뒤로 바뀌어도 새 자료를 받아 둠', w2.find('c1').memo, '상대'); }
    { // 먼저 시작한 조회의 자료로 덮어쓰지 않음
      const { W, D, w } = await ready(), w2 = D.open(); await W.run(T.returnLoadGap);
      w.net = once('load', { hold: true }); w.queue.appReturned(); await W.run(1000); W.other(memo('c1', '상대')); w2.queue.appReturned(); await W.run(100); w.letGo(); await W.run(100);
      w.die(); w2.die(); const w3 = D.open({ net: () => 'offline' }); await W.run(100); same('더 늦게 시작한 조회의 자료를 유지', w3.find('c1').memo, '상대'); }
    { const { W, w } = await ready(), n = W.count('load'); w.queue.appReturned(); await W.run(T.returnLoadGap - 200); w.queue.appReturned(); await W.run(50); same('15초 안에는 돌아와도 조회하지 않음', W.count('load') - n, 0);
      await W.run(200); w.queue.appReturned(); await W.run(50); same('15초가 지나면 조회', W.count('load') - n, 1); }
  },
  '26. 이전 형식 · 이전 규칙 버전 · 깨진 목록': async () => {
    const op = (id, v) => ({ t: 'cust', k: 'set', id, set: { memo: ['메모' + id.slice(1), v] } });
    const start = async text => { const { W, D, w } = await ready(); w.die(); D.map.set(SQ.PREFIX + 'list_old', text); const w2 = D.open(); await W.run(1000); return { W, D, w: w2 }; };
    { const { W, D } = await start(js({ q: [{ id: 'o1', account: 'user1@example.com', ops: [op('c1', 'A')] }] })); same('이전 형식', [onServer(W, 'c1').memo, D.keys('list_').length], ['A', 0]); }
    { const { W, D } = await start(js({ form: 1, rule: '이전', at: 1, q: [{ id: 'o1', account: 'user1@example.com', at: 1, origin: 'o1', sent: 0, unknown: 0, tries: 0, ops: [op('c1', 'A')] }], confirmed: [], took: [] })); same('이전 규칙 버전', [onServer(W, 'c1').memo, applies(W)[0].id, D.keys('list_').length], ['A', 'o1', 0]); }
    { const { D, w } = await start('{"form":1,"q":[{"id"'); same('깨진 목록', [w.queue.failedList().map(f => [f.reason, f.raw]), saw(w, 'unreadable'), D.keys('list_').length], [[['unreadable', '{"form":1,"q":[{"id"']], true, 0]); }
    { const bad = { id: 'o1', account: 'user1@example.com', ops: [{ t: 'cust', k: '모르는 동작', id: 'c1' }] }, { W, D, w } = await start(js({ form: 1, q: [bad, { id: 'o2', account: 'user1@example.com', ops: [op('c2', 'B')] }] }));
      same('읽을 수 없는 항목만 옮김', [w.queue.failedList().map(f => f.raw), onServer(W, 'c2').memo, saw(w, 'unreadable'), D.keys('list_').length], [[js(bad)], 'B', true, 0]);
      w.queue.removeFailed(w.queue.failedList()[0].id); same('확인하고 지움', w.queue.failedList().length, 0); }
  },
  '27. 주소를 바꾼 뒤 구한 좌표가 이전과 같음': async () => {
    const { W, w } = await ready();
    W.other(phone('c1', '010-3333-3333'));
    same('충돌', await settle(W, w.save((d, i, c) => { const a = c('c1').addresses[0]; a.address = '더미로 새 주소'; a.contactPhone = '010-2222-2222'; i.a1 = { geo: a.address }; })), 'asking');
    answerAll(w, 'mine'); await W.run(1000);
    const a = onServer(W, 'c1').addresses[0];
    same('답한 뒤에도 좌표 유지', [a.address, a.lat, a.lng, a.contactPhone], ['더미로 새 주소', 37.5, 127.1, '010-2222-2222']);
  },
  '28. 영구 삭제와 보조 기능': async () => {
    { const data = Object.assign(sample(), { trash: [customer(9, { deletedAt: '2026-12-01T00:00:00.000Z' })] });
      const W = new World(data), D = W.device(), off = D.open({ net: () => 'offline' }); await W.run(100);
      same('조회하지 못함', off.queue.canPurge(), { ok: false, reason: 'not-loaded' }); off.die();
      const w = D.open(); await W.run(100); same('할 수 있음', w.queue.canPurge().ok, true);
      w.net = a => a === 'load' ? 'offline' : null; w.save(memo('c1', 'A')); same('저장 대기가 있음', w.queue.canPurge().reason, 'waiting');
      await W.run(100); same('확인된 변경이 있거나 연결이 끊김', [w.queue.canPurge().ok, w.state().waiting], [false, 0]);
      w.net = null; w.queue.connection(true); await W.run(100); same('조회하면 다시 할 수 있음', w.queue.canPurge().ok, true);
      w.queue.connection(false); same('연결이 끊김', w.queue.canPurge().reason, 'not-connected'); w.queue.connection(true); await W.run(100);
      // 상대가 그 고객사에 이력을 추가한 뒤 영구 삭제
      W.other(addLog('c9', '상대이력'));
      same('물음', await settle(W, w.save(purge('c9'))), 'asking');
      const ask = w.queue.asks()[0];
      same('새로 조회한 자료를 보여 줌', [ask.ready, ask.items[0].kind, ask.items[0].shown.logs.map(l => l.id)], [true, 'purge', ['l9', '상대이력']]);
      W.other(addLog('c9', '또 추가')); answerAll(w, 'mine'); await W.run(1000);
      same('답하는 사이 또 추가되면 다시 물음', [inTrash(W, 'c9'), w.queue.asks()[0].items[0].shown.logs.length], [true, 3]);
      answerAll(w, 'mine'); await W.run(1000); same('답하면 영구 삭제', [onServer(W, 'c9'), w.state().waiting], [null, 0]); }
    { const { W, w } = await ready(undefined, Object.assign(sample(), { trash: [customer(9, { deletedAt: '2026-12-01T00:00:00.000Z' })] }));
      W.other(addLog('c9', '상대이력')); w.net = a => a === 'load' ? { hold: true } : null; w.save(purge('c9')); await W.run(100);
      const a = w.queue.asks()[0]; same('조회하기 전에는 답을 받지 않음', [a.ready, w.queue.answer(a.id, a.rev, ['mine']).error], [false, 'loading']);
      w.net = null; w.letGo(); await W.run(100); answerAll(w, 'theirs'); await W.run(1000); same('영구 삭제하지 않음', [inTrash(W, 'c9'), !!w.find('c9'), w.state().waiting], [true, true, 0]); }
    { const { W, D, w } = await ready(), w2 = W.device().open(); await W.run(10);
      const ids = new Set(); for (let i = 0; i < 2000; i++) { ids.add(w.queue.newId('cst')); ids.add(w2.queue.newId('cst')); }
      check('새 번호가 겹치지 않음', ids.size === 4000 && [...ids].every(x => SR.validId(x) && x.startsWith('cst_')), ids.size);
      OLD_KEYS.forEach((k, i) => D.map.set(k, '값' + i));
      same('이전 자료를 옮기고 비움', [w.queue.moveOldData().moved, OLD_KEYS.some(k => D.map.has(k)), D.keys('old_').map(k => D.map.get(k)).sort()], [9, false, OLD_KEYS.map((_, i) => '값' + i).sort()]);
      W.clock.shift = 29 * 86400000; same('30일 전에는 유지', [w.queue.moveOldData().removed, D.keys('old_').length], [0, 9]);
      W.clock.shift = 31 * 86400000; same('30일이 지나면 삭제', [w.queue.moveOldData().removed, D.keys('old_').length], [9, 0]);
      check('자리 이름이 겹치지 않음', OLD_KEYS.every(k => !k.startsWith(SQ.PREFIX)) && [...D.map.keys()].every(k => k.startsWith(SQ.PREFIX)), [...D.map.keys()]);
      W.clock.shift = 0; w.net = a => a === 'apply' ? 'offline' : null; w.save((d, i, c) => { c('c1').category = 'k2'; }); w.save(d => { d.customers.push(customer(8)); });
      const x = w.queue.exportWaiting(); same('내려받을 내용', [x.waiting.length, x.waiting[0].lines, x.waiting[1].lines.some(l => l.customer === '더미8' && l.label === '담당자 연락처' && l.after === '010-1111-1111')], [2, [{ customer: '더미1', table: '고객사', kind: '수정', label: '분류', before: '분류1', after: '분류2' }], true]); }
    { // 병합의 충돌에서 병합을 취소하면 반쪽 병합이 되지 않음
      const { W, w } = await ready(); W.other(memo('c2', '상대'));
      same('병합할 고객사를 상대가 수정', await settle(W, w.save(merge('c2', 'c1'))), 'asking');
      answerAll(w, 'theirs'); await W.run(1000);
      same('병합 취소', [onServer(W, 'c1').addresses.length, onServer(W, 'c2').addresses.length, onServer(W, 'c2').memo, w.find('c2').addresses.length], [2, 2, '상대', 2]); }
    { // 셋을 합치다 하나만 휴지통에 있음
      const { W, w } = await ready(); W.other(trash('c2'));
      same('세 곳 병합', await settle(W, w.save((d, i, c) => { merge('c2', 'c1')(d, i, c); merge('c3', 'c1')(d, i, c); })), 'asking');
      same('고객사마다 한 번만 물음', w.queue.asks()[0].items.map(x => [x.reason, x.customer]), [['in-trash', '더미2']]);
      answerAll(w, 'theirs'); await W.run(1000);
      same('그 고객사만 빼고 병합', [onServer(W, 'c1').addresses.length, onServer(W, 'c2').addresses.length, onServer(W, 'c3'), w.state().waiting], [4, 2, null, 0]); }
    { // 분리하려는 고객사가 휴지통에 있음
      const { W, w } = await ready(); W.other(trash('c1')); await settle(W, w.save(split('c1', 'n1'))); answerAll(w, 'theirs'); await W.run(1000);
      same('분리를 취소하면 새 고객사도 만들지 않음', [onServer(W, 'n1'), onServer(W, 'c1').addresses.length, w.state().waiting], [null, 2, 0]); }
    { const { W, w } = await ready(); W.other(trash('c1')); await settle(W, w.save(addLog('c1', '새이력')));
      same('알림을 그대로 전달', w.notices.filter(n => n.kind === 'server').map(n => n.notices), [[{ kind: 'log-in-trash', t: 'log', id: '새이력', cid: 'c1' }]]);
      check('알림과 상태에 고객 정보가 없음', !/더미\d|010-|메모\d/.test(js(w.notices) + js(w.states))); }
  },
  '29. 요청의 수': async () => {
    const W = new World(sample()), a = W.device().open(), b = W.device().open({ email: 'user2@example.com' }); await W.run(100);
    const n = [a, b].map(w => W.count('load', w));
    for (let i = 0; i < 5; i++) { a.save(memo('c1', 'a' + i)); b.save(memo('c2', 'b' + i)); }
    await W.run(1000);
    same('저장 5건씩, 조회는 기기마다 1번', [applies(W, a).length, applies(W, b).length, W.count('load', a) - n[0], W.count('load', b) - n[1], W.count('discard')], [5, 5, 1, 1, 0]);
    same('저장됨', [onServer(W, 'c1').memo, onServer(W, 'c2').memo], ['a4', 'b4']);
  },
  '30. 화면 파일의 문법과 이름': async () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    same('본문 스크립트 수', scripts.length, 2);
    scripts.forEach((s, i) => { let e = null; try { new vm.Script(s); } catch (err) { e = err.message; } check('문법 ' + (i + 1), !e, e); });
    let e = null; try { new vm.Script(scripts.join('\n;\n')); } catch (err) { e = err.message; } check('함께 놓아도 이름이 겹치지 않음', !e, e);
    const names = ['StorageRules', 'STORAGE_RULE_VERSION', 'StorageQueue'];
    check('본문에서 같은 이름을 만들지 않음', !new RegExp('\\b(?:const|let|var|function|class)\\s+(' + names.join('|') + ')\\b|(?:^|[^.\\w])(' + names.join('|') + ')\\s*=[^=]').test(scripts[1]));
    const touched = [], trap = new Proxy({}, { get(_, k) { touched.push(k); return () => null; } });
    const box = vm.createContext({ localStorage: trap, navigator: trap, document: trap, fetch: () => touched.push('fetch') }), before = Object.keys(box);
    new vm.Script(scripts[0]).runInContext(box);
    same('더하는 이름은 셋', Object.keys(box).filter(k => !before.includes(k)).sort(), names.slice().sort());
    same('불러오기만 해서는 아무것도 하지 않음', touched, []);
    check('구간의 순서', html.indexOf(BEGIN) < html.indexOf(END) && html.indexOf(END) < html.indexOf(QUEUE_BEGIN) && html.indexOf(QUEUE_BEGIN) < html.indexOf(QUEUE_END));
    check('콘솔을 쓰지 않음', !/console\./.test(scripts[0]));
  }
};

(async () => {
  const pick = process.argv.slice(2), names = Object.keys(tests).filter(n => !pick.length || pick.includes(n.split('.')[0]));
  let errors = 0, done = false; const stray = [];
  process.on('exit', () => { if (!done) { console.log('[오류] ' + current + ' — 시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray.push(String(e && e.stack || e)); });
  for (const name of names) {
    current = name; let error = null;
    try { await tests[name](); } catch (e) { error = e; errors++; }
    if (stray.length) { errors += stray.length; console.log('[오류] ' + name + ' — 처리하지 않은 예외 ' + stray.splice(0).join(' | ')); }
    const mine = results.filter(r => r.no === name), bad = mine.filter(r => !r.ok);
    if (error) console.log('[오류] ' + name + ' — ' + (process.env.V ? error.stack : error));
    console.log((bad.length || error ? '[실패] ' : '[통과] ') + name + ' — 확인 ' + mine.length + (bad.length ? ' · 실패 ' + bad.length : ''));
    bad.forEach(b => console.log('    ✗ ' + b.name + ' — ' + b.got.slice(0, 600)));
  }
  done = true;
  const failed = results.filter(r => !r.ok).length;
  console.log('합계 항목 ' + names.length + ' · 확인 ' + results.length + ' · 실패 ' + failed + ' · 오류 ' + errors + ' · 생략 ' + (Object.keys(tests).length - names.length));
  process.exitCode = failed || errors ? 1 : 0;
})();
