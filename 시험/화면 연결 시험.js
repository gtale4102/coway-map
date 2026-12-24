/**
 * 화면 연결 시험 - 화면(index.html)의 기능이 저장 대기 기능을 거쳐 서버에 저장되는지, 화면의 스크립트 전체를 실행해 확인합니다.
 *
 *   node "시험/화면 연결 시험.js"            전체
 *   node "시험/화면 연결 시험.js" 4 9-1      번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다(보호를 끈 사본을 시험할 때 씁니다). 더미 자료만 씁니다.
 */
'use strict';
const vm = require('vm');
const { World, SR, SQ, OLD_KEYS, copy } = require('./모의 기기.js');
const { Screen, scripts } = require('./모의 화면.js');

const results = []; let current = '', screens = [];
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }
function has(name, text, part) { check(name, String(text).includes(part), '「' + text + '」에 「' + part + '」이 없음'); }

// ── 더미 자료 ──
const addr = (id, more) => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', lat: 37.5, lng: 127.1, contactName: '담당' + id, contactPhone: '010-1111-1111' }, more);
const log = (id, more) => Object.assign({ id, type: 'call', date: '2026-12-01', memo: '이력' + id }, more);
const customer = (n, more) => Object.assign({ id: 'c' + n, name: '더미' + n, category: 'k1', memo: '메모' + n, owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: [addr('a' + n), addr('b' + n, { lat: 35.2, lng: 129 })], logs: [log('l' + n, { addressId: 'a' + n }), log('m' + n, { addressId: 'b' + n })] }, more);
const sample = () => ({
  customers: [customer(1), customer(2), customer(3), customer(4, { manualFolderId: 'f1' }), customer(5, { manualFolderId: 'f1', category: 'k2' })],
  categories: [{ id: 'k1', name: '분류1', color: '#111111' }, { id: 'k2', name: '분류2', color: '#222222' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  manualFolders: [{ id: 'f1', name: '폴더1' }, { id: 'f2', name: '폴더2' }],
  routeHistory: [{ id: 'r1', label: '더미 경로', origin: { lat: 37.5, lng: 127.1 }, stops: [{ id: 'c1', name: '더미1' }], savedAt: '2026-12-20T00:00:00.000Z' }],
  trash: [customer(8, { deletedAt: '2026-12-20T00:00:00.000Z' })]
});
const AUTH = 'coway_auth_ok_v1', RECEIVED = SQ.PREFIX + 'received';

// ── 준비와 도우미 ──
function screen(D, options) { D.map.set('coway_user_v2', (options && options.user) || '태일'); const s = new Screen(D, options).start(); screens.push(s); return s; }
async function ready(data, options) { const W = new World(data || sample()), D = W.device(), s = screen(D, options); await W.run(3000); return { W, D, s }; }
const onServer = (W, id) => { const d = W.load(); return d.customers.find(c => c.id === id) || d.trash.find(c => c.id === id) || null; };
const isLive = (W, id) => W.load().customers.some(c => c.id === id);
const inTrash = (W, id) => W.load().trash.some(c => c.id === id);
const applies = W => W.requests.filter(r => r.action === 'apply');
const last = s => s.toasts[s.toasts.length - 1];
const offline = () => 'offline';
const WAITING = '저장 대기 중이며 연결되면 자동으로 저장됩니다', ASKING = '상대가 먼저 고친 내용이 있어 확인이 필요합니다';
const ids = list => list.map(x => x.id);
// 화면으로 돌아왔을 때처럼 새 자료를 조회하게 합니다.
async function comeBack(W, s, ms) { await W.run(16000); s.doc.fire('visibilitychange'); await W.run(ms === undefined ? 100 : ms); }
async function openEdit(W, s, id) { s.run(`openDetail('${id}')`); await W.run(1200); s.run(`openEditSheet('${id}')`); await W.run(300); }
const rowOf = (s, n) => s.doc.querySelectorAll('#f-addresses .addr-wrap')[n];
const setAddr = (s, n, cls, v) => { rowOf(s, n).querySelector('.addr-' + cls).value = v; };
const pick = (s, ...list) => { s.run("openSheet('list-sheet')"); s.run(`listSelectMode = true; selectedListIds = new Set(${js(list)})`); };
const menu = (s, id) => s.run(`contextMenuFolderId = '${id}'`);
function addForm(s, name, address) { s.run('openAddSheet()'); if (!s.doc.querySelectorAll('#f-addresses .addr-wrap').length) s.run('addAddressRow()'); s.set('f-name', name); if (address) setAddr(s, 0, 'addr', address); }
// 상대의 변경
const setMemo = (id, v) => (d, i, c) => { c(id).memo = v; };
const setPhone = (id, v) => (d, i, c) => { c(id).addresses[0].contactPhone = v; };
const trashIt = id => (d, i, c) => { const x = c(id); d.customers = d.customers.filter(y => y !== x); d.trash.unshift(Object.assign({}, x, { deletedAt: '2026-12-24T00:00:00.000Z' })); };
const purgeIt = id => (d, i) => { d.trash = d.trash.filter(x => x.id !== id); i[id] = { purge: true }; };
const mergeIt = (from, into) => (d, i, c) => { const a = c(into), b = c(from); a.addresses = a.addresses.concat(b.addresses); a.logs = a.logs.concat(b.logs); d.customers = d.customers.filter(x => x !== b); i[from] = { into }; };
const dropAddr = (id, a) => (d, i, c) => { c(id).addresses = c(id).addresses.filter(x => x.id !== a); i[a] = { del: true }; };
const splitIt = (id, a, fresh) => (d, i, c) => { const x = c(id); d.customers.push({ id: fresh, name: x.name, category: x.category, memo: '', owner: x.owner, addresses: x.addresses.filter(y => y.id === a), logs: x.logs.filter(l => l.addressId === a) }); x.addresses = x.addresses.filter(y => y.id !== a); x.logs = x.logs.filter(l => l.addressId !== a); };
const dropCat = id => (d, i) => { d.categories = d.categories.filter(k => k.id !== id); i[id] = { del: true }; };
// 자료 파일과 엑셀 파일
async function chooseFile(W, s, data) { const el = s.$('import-file'); el.files = [{ text: typeof data === 'string' ? data : js(data) }]; el.value = 'x'; el.fire('change'); await W.run(100); }
async function importFile(W, s, data, ms) { await chooseFile(W, s, data); s.tap('confirmImport()'); await W.run(ms === undefined ? 4000 : ms); }
function exported(s) { s.run('exportData()'); return JSON.parse(s.download.text); }
const texts = (s, id) => s.$(id).children.map(r => r.children.map(c => c.textContent));
const skippedRows = s => s.open('skipped-items-popup') ? texts(s, 'skipped-items-list').map(r => r.join(' | ')).sort() : null;
function excel(s, edit) { const r = copy(s.run('buildExportRows(customers, categories)')), book = { '기존 고객사': r.rowsOut, '신규 추가': [], '_메타': r.metaRows }; edit(book['기존 고객사'], book['신규 추가'], (c, a) => book['기존 고객사'].find(x => x._고객사ID === c && (!a || x._주소ID === a)), book); return book; }
async function chooseExcel(W, s, book) { const el = s.$('reimport-file'); el.files = [{ text: book }]; el.fire('change'); await W.run(500); }
const checkAll = s => s.doc.querySelectorAll('.reimport-check').forEach(x => { x.checked = true; });
async function applyExcel(W, s, ms) { s.tap('applyReimportChanges()'); await W.run(ms === undefined ? 3000 : ms); }
const newRow = more => Object.assign({ 고객사명: '', 소유자: '태일', 분류: '분류1', 메모: '', 주소구분: '', 주소: '', 상세주소: '', 담당자명: '', '담당자 전화번호': '', 컨택날짜: '', 컨택유형: '', 컨택메모: '' }, more);
// 두 자료가 같은지 표로 봅니다. 순서와 빈 값의 차이는 보지 않습니다.
const sameData = (a, b) => SR.eq(SR.flatten(a), SR.flatten(b));

// ── 자료를 바꾸는 기능 ── [이름, 실행, 서버 자료에서 볼 값, 기대, 성공 문구]
const byName = (d, n) => d.customers.filter(c => c.name === n);
const ACTIONS = [
  ['주소 분리', async (s) => { s.run("splitAddress('c1', 'b1')"); }, d => [ids(d.customers.find(c => c.id === 'c1').addresses), ids(d.customers.find(c => c.id === 'c1').logs), byName(d, '더미1').filter(c => c.id !== 'c1').map(c => [ids(c.addresses), ids(c.logs), c.lat, 'contacts' in c])], [['a1'], ['l1'], [[['b1'], ['m1'], 35.2, false]]], '별도 고객사로 분리되었습니다'],
  ['고객사 수정', async (s, W) => { await openEdit(W, s, 'c1'); s.set('f-memo', '고침'); s.tap('submitForm()'); }, d => d.customers.find(c => c.id === 'c1').memo, '고침', '수정되었습니다'],
  ['고객사 등록', async (s) => { addForm(s, '새고객', '더미로 새길'); s.tap('submitForm()'); }, d => byName(d, '새고객').map(c => [c.owner, c.addresses.map(a => [a.address, a.lat, a.lng]), c.lat, 'contacts' in c]), [['태일', [['더미로 새길', 36, 128]], 36, false]], '고객사가 추가되었습니다'],
  ['이름 중복 - 새로 등록', async (s, W) => { addForm(s, '더미2', '더미로 새길'); s.tap('submitForm()'); await W.run(100); s.tap("nameDupChoose('new')"); }, d => byName(d, '더미2').length, 2, '고객사가 추가되었습니다'],
  ['이름 중복 - 주소만 추가', async (s, W) => { addForm(s, '더미2', '더미로 새길'); s.tap('submitForm()'); await W.run(100); s.tap("nameDupChoose('merge')"); }, d => byName(d, '더미2').map(c => c.addresses.map(a => [a.address, a.lat])), [[['더미로 a2', 37.5], ['더미로 b2', 35.2], ['더미로 새길', 36]]], '기존 고객사에 주소가 추가되었습니다'],
  ['고객사 삭제', async (s, W) => { s.run("openDetail('c2')"); await W.run(50); s.run("deleteCustomer('c2')"); }, d => [ids(d.customers).includes('c2'), ids(d.trash).includes('c2')], [false, true], '삭제되었습니다 (휴지통에서 복원 가능)'],
  ['컨택 기록', async (s, W) => { s.run("openSheet('daily-sheet', 'c1', '더미1', 'b1')"); await W.run(50); s.run("selectLogType('visit')"); s.set('daily-memo', '방문함'); s.run('submitDailyLog()'); }, d => d.customers.find(c => c.id === 'c1').logs.slice(2).map(l => [l.type, l.memo, l.addressId, l.date, /^log/.test(l.id)]), [['visit', '방문함', 'b1', '2026-12-25', true]], '기록되었습니다'],
  ['폴더 이름', async (s) => { menu(s, 'f1'); s.run('openFolderRenamePopup()'); s.set('folder-rename-input', '바뀐 폴더'); s.run('confirmFolderRename()'); }, d => d.manualFolders.map(f => f.name), ['바뀐 폴더', '폴더2'], '폴더 이름을 바꿨습니다'],
  ['폴더와 고객사 삭제', async (s) => { menu(s, 'f1'); s.run('deleteManualFolderWithMembers()'); s.tap('genericConfirmOk()'); }, d => [ids(d.manualFolders), ids(d.customers), ids(d.trash).sort()], [['f2'], ['c1', 'c2', 'c3'], ['c4', 'c5', 'c8']], '폴더와 고객사 2개를 삭제했습니다 (휴지통에서 복원 가능)'],
  ['폴더로 이동', async (s) => { pick(s, 'c1', 'c2'); s.run('openFolderPicker()'); s.run("assignSelectedToFolder('f2')"); }, d => d.customers.map(c => c.manualFolderId || ''), ['f2', 'f2', '', 'f1', 'f1'], '폴더로 이동했습니다'],
  ['폴더에서 빼기', async (s) => { pick(s, 'c4'); s.run('openFolderPicker()'); s.run('assignSelectedToFolder(null)'); }, d => d.customers.map(c => c.manualFolderId || ''), ['', '', '', '', 'f1'], '폴더에서 뺐습니다'],
  ['폴더 만들기', async (s) => { s.run('openFolderCreatePopup()'); s.set('folder-create-input', '새 폴더'); s.run('createManualFolderStandalone()'); }, d => d.manualFolders.map(f => f.name), ['폴더1', '폴더2', '새 폴더'], '폴더를 만들었습니다'],
  ['폴더를 만들어 이동', async (s) => { pick(s, 'c1'); s.run('openFolderPicker()'); s.set('folder-picker-new-name', '새 폴더'); s.run('createManualFolderFromPicker()'); }, d => { const f = d.manualFolders.find(x => x.name === '새 폴더'); return !!f && d.customers.find(c => c.id === 'c1').manualFolderId === f.id; }, true, '폴더로 이동했습니다'],
  ['폴더 해체', async (s) => { s.run("dissolveManualFolder('f1')"); s.tap('genericConfirmOk()'); }, d => [ids(d.manualFolders), ids(d.customers), d.customers.filter(c => c.manualFolderId).length], [['f2'], ['c1', 'c2', 'c3', 'c4', 'c5'], 0], '폴더를 해체했습니다'],
  ['병합', async (s) => { pick(s, 'c1', 'c2'); s.run('openMergeConfirm()'); s.run('confirmMergeCustomers()'); }, d => { const c = d.customers.find(x => x.id === 'c1'); return [ids(c.addresses), ids(c.logs).sort(), c.memo, ids(d.customers), ids(d.trash)]; }, [['a1', 'b1', 'a2', 'b2'], ['l1', 'l2', 'm1', 'm2'], '메모1 / 메모2', ['c1', 'c3', 'c4', 'c5'], ['c8']], '2개 고객사가 합쳐졌습니다'],
  ['여러 건 삭제', async (s) => { pick(s, 'c1', 'c3'); s.run('bulkDeleteSelected()'); }, d => [ids(d.customers), ids(d.trash).sort()], [['c2', 'c4', 'c5'], ['c1', 'c3', 'c8']], '2개 삭제되었습니다 (휴지통에서 복원 가능)'],
  ['복원', async (s) => { s.run("openSheet('trash-sheet')"); s.run("restoreFromTrash('c8')"); }, d => [ids(d.customers).includes('c8'), d.trash.length, 'deletedAt' in (d.customers.find(c => c.id === 'c8') || {})], [true, 0, false], '복원되었습니다'],
  ['자료 파일 가져오기', async (s, W) => { await chooseFile(W, s, { customers: [{ id: 'c1', memo: '파일 메모' }, customer(9)] }); s.tap('confirmImport()'); }, d => [d.customers.find(c => c.id === 'c1').memo, d.customers.find(c => c.id === 'c9') !== undefined, d.customers.length], ['파일 메모', true, 6], '데이터를 가져왔습니다'],
  ['엑셀 가져오기', async (s, W) => { await chooseExcel(W, s, excel(s, (rows, add, of) => { rows.filter(r => r._고객사ID === 'c1').forEach(r => { r.메모 = '엑셀 메모'; }); })); s.tap('applyReimportChanges()'); }, d => d.customers.find(c => c.id === 'c1').memo, '엑셀 메모', '가져오기 반영 완료'],
  ['분류 관리', async (s) => { s.run("openSheet('category-sheet')"); s.run('addCategory()'); const i = s.doc.querySelectorAll('.category-name-input')[0]; i.value = '바뀐 분류'; i.fire('change'); s.tap('saveCategories()'); }, d => d.categories.map(k => k.name), ['바뀐 분류', '분류2', '미분류', '새 분류'], '분류가 저장되었습니다'],
  ['이동 경로 저장', async (s) => { s.run("customOrigin = { lat: 37, lng: 127, label: '출발' }; routeStops = [{ id: 'c2', name: '더미2', lat: 37.5, lng: 127.1 }]; saveCurrentRouteToHistory()"); }, d => d.routeHistory.map(r => r.label), ['출발 → 더미2', '더미 경로'], null],
  ['이동 경로 삭제', async (s) => { s.run("removeRouteHistory('r1')"); }, d => d.routeHistory.length, 0, null],
  ['영구 삭제', async (s) => { s.run("openSheet('trash-sheet')"); s.run("permanentlyDeleteFromTrash('c8')"); }, d => d.trash.length, 0, '영구 삭제되었습니다']
];

const tests = {
  '1. 저장하는 곳마다 실행': async () => {
    for (const [name, act, see, want, text] of ACTIONS) {
      const { W, s } = await ready();
      await act(s, W); await W.run(3000);
      const d = W.load();
      same(name + ' - 서버에 저장', see(d), want);
      check(name + ' - 문구', text ? s.toasts.includes(text) : !s.toasts.includes(WAITING), s.toasts);
      check(name + ' - 손상 알림 없음', !s.toasts.some(t => /되돌렸습니다|저장하지 못/.test(t)), s.toasts);
      const other = screen(W.device(), { login: 'user2@example.com' }); await W.run(3000);
      check(name + ' - 다시 불러온 화면이 같음', sameData(other.data, s.data), [other.data, s.data]);
      same(name + ' - 남은 것 없음', [s.state().waiting, s.state().failed, s.status()], [0, 0, '']);
      check(name + ' - 요청의 종류', W.requests.every(r => ['ping', 'load', 'apply'].includes(r.action)), W.requests.map(r => r.action));
    }
    // 저장되지 않았으면 성공 문구를 표시하지 않습니다.
    const { W, s } = await ready();
    W.other(setMemo('c1', '상대')); await openEdit(W, s, 'c1'); s.set('f-memo', '나'); s.tap('submitForm()'); await W.run(3000);
    same('확인 필요이면 성공 문구 없음', [s.toasts.includes('수정되었습니다'), s.toasts.includes(ASKING), onServer(W, 'c1').memo, s.status()], [false, true, '상대', '확인 필요 1건 · 저장 대기 1건']);
    const u = await ready(); await openEdit(u.W, u.s, 'c1'); u.s.tap('submitForm()'); await u.W.run(3000);
    same('바꾼 것 없이 저장', [last(u.s), applies(u.W).length], ['변경된 내용이 없습니다', 0]);
    const f = await ready(); f.D.full = k => k.startsWith(SQ.PREFIX); f.s.net = offline; await openEdit(f.W, f.s, 'c1'); f.s.set('f-memo', '기록 못 함'); f.s.tap('submitForm()'); await f.W.run(2000);
    check('기기에 기록하지 못함', f.s.toasts.some(t => t.includes('기기에 기록하지 못했습니다')) && !f.s.toasts.includes('수정되었습니다'), f.s.toasts);
    has('기기에 기록하지 못함 표시', f.s.status(), '기기에 기록하지 못함');
  },
  '2. 연결이 끊긴 채 실행하고 다시 엶': async () => {
    for (const [name, act, see, want, text] of ACTIONS.filter(a => a[0] !== '영구 삭제')) {
      const { W, D, s } = await ready();
      s.net = offline; const t0 = W.clock.t;
      await act(s, W); await W.run(1000);
      if (text) check(name + ' - 바로 저장 대기 안내', s.toasts.some(t => t.includes('저장 대기 중')) && !s.toasts.includes(text) && W.clock.t - t0 < 4000, s.toasts);
      has(name + ' - 상태 표시', s.status(), '저장 대기');
      const mine = s.data; s.die();
      const again = screen(D, { net: offline }); await W.run(3000);
      check(name + ' - 다시 열어도 내용이 있음', sameData(again.data, mine), [again.data, mine]);
      check(name + ' - 아직 저장되지 않음', js(see(W.load())) !== js(want));
      again.net = null; again.emit('online'); await W.run(3000);
      same(name + ' - 연결되면 저장', [see(W.load()), again.state().waiting, again.status()], [want, 0, '']);
    }
  },
  '3. 설계안 2절의 네 상황': async () => {
    const { W, s } = await ready(), s2 = screen(W.device(), { login: 'user2@example.com', user: '정열' }); await W.run(3000);
    await openEdit(W, s2, 'c2'); s2.set('f-memo', '상대 수정'); s2.tap('submitForm()'); await W.run(2000);
    await openEdit(W, s, 'c1'); s.set('f-memo', '내 수정'); s.tap('submitForm()'); await W.run(2000);
    same('다른 고객사 저장 - 둘 다 남음', [onServer(W, 'c1').memo, onServer(W, 'c2').memo], ['내 수정', '상대 수정']);
    for (const [x, m] of [[s, '내 이력'], [s2, '상대 이력']]) { x.run("openSheet('daily-sheet', 'c3', '더미3', 'a3')"); x.run("selectLogType('call')"); x.set('daily-memo', m); x.run('submitDailyLog()'); }
    await W.run(2000);
    same('이력 - 둘 다 남음', onServer(W, 'c3').logs.map(l => l.memo).filter(m => /내 이력|상대 이력/.test(m)).sort(), ['내 이력', '상대 이력']);
    s.run("closeAllSheets(); openDetail('c2')"); s.run("deleteCustomer('c2')"); await W.run(2000);
    await openEdit(W, s2, 'c4'); s2.set('f-memo', '뒤의 저장'); s2.tap('submitForm()'); await W.run(2000);
    same('삭제 - 다시 나타나지 않음', [isLive(W, 'c2'), inTrash(W, 'c2'), onServer(W, 'c4').memo], [false, true, '뒤의 저장']);
    const k = await ready(); k.s.net = offline; await openEdit(k.W, k.s, 'c1'); k.s.set('f-memo', '끊긴 때의 수정'); k.s.tap('submitForm()'); await k.W.run(1000); k.s.die();
    k.W.other(setPhone('c1', '010-2222-2222'));
    const again = screen(k.D); await k.W.run(4000);
    same('끊긴 뒤 다시 실행 - 수정이 남음', [onServer(k.W, 'c1').memo, onServer(k.W, 'c1').addresses[0].contactPhone, again.customer('c1').memo], ['끊긴 때의 수정', '010-2222-2222', '끊긴 때의 수정']);
  },
  '4. 입력 창과 좌표를 구하는 동안': async () => {
    const start = async () => { const x = await ready(); x.s.geo = () => new Promise(r => { x.s.found = r; }); await openEdit(x.W, x.s, 'c1'); x.s.set('f-memo', '내 메모'); setAddr(x.s, 0, 'addr', '더미로 새길'); x.s.tap('submitForm()'); await x.W.run(300); return x; };
    { // 다른 고객사의 상세를 엶
      const { W, s } = await start(), before = onServer(W, 'c2');
      s.back(); await W.run(100); s.back(); s.run("openDetail('c2'); openSheet('detail-sheet')"); await W.run(100);
      s.found({ lat: 36, lng: 128 }); await W.run(3000);
      const c = onServer(W, 'c1');
      same('다른 상세 - 처음 고객사만 수정', [c.memo, c.addresses[0].address, c.addresses[0].lat, W.load().customers.length], ['내 메모', '더미로 새길', 36, 5]);
      same('다른 상세 - 다른 고객사 그대로', onServer(W, 'c2'), before);
      same('다른 상세 - 연 창 그대로', [s.open('detail-sheet'), s.run('editingCustomerId')], [true, 'c2']);
    }
    { // 「고객사 추가」를 엶
      const { W, s } = await start();
      s.back(); await W.run(100); s.back(); s.run('openAddSheet()'); await W.run(300); s.set('f-name', '입력 중');
      s.found({ lat: 36, lng: 128 }); await W.run(3000);
      same('추가를 엶 - 새 고객사가 생기지 않음', [W.load().customers.length, onServer(W, 'c1').memo, onServer(W, 'c1').name], [5, '내 메모', '더미1']);
      same('추가를 엶 - 입력 창 그대로', [s.open('form-sheet'), s.$('f-name').value], [true, '입력 중']);
    }
    // 새 자료가 도착하는 때마다 화면이 바뀌지 않고, 고치지 않은 항목은 상대 값이 남고, 같은 항목은 확인 필요가 됩니다.
    const change = W => W.other((d, i, c) => { c('c1').memo = '상대 메모'; c('c1').addresses[1].contactPhone = '010-2222-2222'; });
    const after = async (name, W, s) => {
      const c = onServer(W, 'c1');
      same(name + ' - 상대 값이 남음', [c.memo, c.addresses[1].contactPhone], ['상대 메모', '010-2222-2222']);
      same(name + ' - 같은 항목은 확인 필요', [s.state().asking, s.toasts.includes(ASKING), s.toasts.includes('수정되었습니다')], [1, true, false]);
    };
    { // 수정 창이 열려 있을 때
      const { W, s } = await ready(); await openEdit(W, s, 'c1'); change(W); await comeBack(W, s, 5000);
      same('수정 창 - 화면이 바뀌지 않음', [s.customer('c1').memo, s.state().stale], ['메모1', true]);
      s.set('f-memo', '내 메모'); s.tap('submitForm()'); await W.run(3000); await after('수정 창', W, s);
    }
    for (const [name, let1] of [['옮기는 사이', 100], ['옮긴 직후', 260], ['닫고 0.5초 뒤', 0]]) { // 상세 창에서 수정 창으로 옮기는 사이
      const { W, s } = await ready(); s.run("openDetail('c1')"); await W.run(1500);
      change(W); s.net = a => a === 'load' ? { hold: true } : null; await comeBack(W, s, 100); s.net = null;
      if (let1) { s.run("openEditSheet('c1')"); await W.run(let1); s.letGo(); await W.run(500); }
      else { s.back(); await W.run(500); s.letGo(); await W.run(100); s.run("openEditSheet('c1')"); await W.run(500); }
      same(name + ' - 화면이 바뀌지 않음', s.customer('c1').memo, '메모1');
      s.set('f-memo', '내 메모'); s.tap('submitForm()'); await W.run(3000); await after(name, W, s);
    }
    { // 좌표를 구하는 동안 창을 닫음
      const { W, s } = await ready(); s.geo = () => new Promise(r => { s.found = r; });
      s.run('GEOCODE_WAIT_MS'); await openEdit(W, s, 'c1'); s.set('f-memo', '내 메모'); setAddr(s, 0, 'addr', '더미로 새길');
      change(W); await W.run(16000); s.net = a => a === 'load' ? { hold: true } : null; s.doc.fire('visibilitychange'); await W.run(100); s.net = null;
      s.tap('submitForm()'); await W.run(100); s.back(); await W.run(100); s.back(); s.run('closeAllSheets()'); s.letGo(); await W.run(4000);
      same('좌표를 구하는 동안 - 화면이 바뀌지 않음', [s.customer('c1').memo, s.state().stale], ['메모1', true]);
      s.found({ lat: 36, lng: 128 }); await W.run(3000); await after('좌표를 구하는 동안', W, s);
    }
    { // 창을 닫으면 새 자료가 저절로 표시됨
      const { W, s } = await ready(); await openEdit(W, s, 'c2'); W.other(setMemo('c1', '상대 메모')); await comeBack(W, s, 2000);
      s.run('closeAllSheets()'); await W.run(3000);
      same('창을 닫은 뒤 새 자료 표시', [s.customer('c1').memo, s.state().stale], ['상대 메모', false]);
      s.run("document.getElementById('route-panel').classList.add('open')"); await W.run(1500); W.other(setMemo('c1', '또 상대')); await comeBack(W, s, 2000);
      same('이동 경로 패널만 열려 있으면 표시', s.customer('c1').memo, '또 상대');
    }
    { // 지도 서비스가 답하지 않아도 저장이 멈추지 않음
      const { W, s } = await start(); await W.run(12000);
      same('좌표 답이 없음', [onServer(W, 'c1').memo, onServer(W, 'c1').addresses[0].address, onServer(W, 'c1').addresses[0].lat === undefined || onServer(W, 'c1').addresses[0].lat === null, s.run('isSaving')], ['내 메모', '더미로 새길', true, false]);
    }
  },
  '4-1. 좌표를 구하는 동안 삭제 · 병합': async () => {
    const start = async () => { const x = await ready(); x.s.geo = () => new Promise(r => { x.s.found = r; }); await openEdit(x.W, x.s, 'c1'); x.s.set('f-memo', '내 메모'); setAddr(x.s, 0, 'addr', '더미로 새길'); x.s.tap('submitForm()'); await x.W.run(300); x.s.back(); await x.W.run(100); return x; };
    { const { W, s } = await start(); s.run("deleteCustomer('c1')"); await W.run(500); s.found({ lat: 36, lng: 128 }); await W.run(3000);
      same('삭제가 유지됨', [isLive(W, 'c1'), inTrash(W, 'c1'), onServer(W, 'c1').memo, W.load().customers.length], [false, true, '메모1', 4]);
      check('저장하지 않았다고 알림', s.toasts.includes('저장할 고객사가 없어 저장하지 않았습니다') && !s.toasts.includes('수정되었습니다'), s.toasts); }
    { const { W, s } = await start(); s.run('closeAllSheets()'); pick(s, 'c2', 'c1'); s.run('openMergeConfirm()'); s.run('confirmMergeCustomers()'); await W.run(500); s.found({ lat: 36, lng: 128 }); await W.run(3000);
      same('병합이 유지됨', [onServer(W, 'c1'), ids(onServer(W, 'c2').addresses), onServer(W, 'c2').addresses[2].address, W.load().customers.length], [null, ['a2', 'b2', 'a1', 'b1'], '더미로 a1', 4]);
      check('저장하지 않았다고 알림(병합)', s.toasts.includes('저장할 고객사가 없어 저장하지 않았습니다') && !s.toasts.includes('수정되었습니다'), s.toasts); }
  },
  '5. 수정 창의 값': async () => {
    const data = sample(); Object.assign(data.customers[0], { owner: '정열', 모르는값: { a: 1 } }); data.customers[0].addresses[0].모르는주소값 = '남김';
    data.customers[0].memo = '첫 줄\r\n둘째 줄 '; data.customers[0].addresses[1].label = '"따옴표" <본점>'; data.customers[1].category = 'k없음';
    const { W, s } = await ready(data); const c = () => onServer(W, 'c1');
    await openEdit(W, s, 'c1'); setAddr(s, 0, 'contact-name', '새 담당'); s.tap('submitForm()'); await W.run(3000);
    same('소유자와 모르는 값 유지', [c().owner, c().모르는값, c().addresses[0].모르는주소값, c().addresses[0].contactName], ['정열', { a: 1 }, '남김', '새 담당']);
    same('고치지 않은 항목은 보내지 않음', applies(W).flatMap(r => r.changes).map(o => [o.t, o.id, Object.keys(o.set)]), [['addr', 'a1', ['contactName']]]);
    await openEdit(W, s, 'c2'); s.set('f-memo', '분류는 그대로'); s.tap('submitForm()'); await W.run(3000);
    same('모르는 분류를 다른 분류로 바꾸지 않음', applies(W)[1].changes.map(o => Object.keys(o.set)), [['memo']]);
    // 담당자만 있는 주소 · 뺀 주소 · 모두 빈 칸
    await openEdit(W, s, 'c3'); s.run('addAddressRow()'); setAddr(s, 2, 'contact-name', '담당자만'); rowOf(s, 1).remove(); s.run('addAddressRow()'); s.tap('submitForm()'); await W.run(3000);
    same('담당자만 있는 주소는 남고 뺀 주소는 삭제', onServer(W, 'c3').addresses.map(a => [a.id === 'a3', a.contactName]), [[true, '담당a3'], [false, '담당자만']]);
    await openEdit(W, s, 'c4'); ['label', 'addr', 'detail', 'contact-name', 'contact-phone'].forEach(k => setAddr(s, 1, k, '')); s.tap('submitForm()'); await W.run(3000);
    same('모두 비운 주소는 삭제', ids(onServer(W, 'c4').addresses), ['a4']);
    // 좌표
    const g = sample(); g.customers[1].addresses[0].lat = null; g.customers[1].addresses[0].lng = null;
    const x = await ready(g); x.s.geo = () => null;
    await openEdit(x.W, x.s, 'c1'); setAddr(x.s, 0, 'detail', '2층'); x.s.tap('submitForm()'); await x.W.run(3000);
    same('변환 실패 - 주소 그대로이면 좌표 유지', [onServer(x.W, 'c1').addresses[0].detail, onServer(x.W, 'c1').addresses[0].lat, x.s.customer('c1').lat], ['2층', 37.5, 37.5]);
    await openEdit(x.W, x.s, 'c1'); setAddr(x.s, 0, 'addr', '더미로 못 찾는 길'); x.s.tap('submitForm()'); await x.W.run(3000);
    const a = onServer(x.W, 'c1').addresses[0];
    same('변환 실패 - 주소가 바뀌면 좌표 비움', [a.address, SR.isEmpty(a.lat), SR.isEmpty(x.s.customer('c1').addresses[0].lat), x.s.customer('c1').lat], ['더미로 못 찾는 길', true, true, 35.2]);
    x.s.geo = () => ({ lat: 37.5, lng: 127.1 });
    await openEdit(x.W, x.s, 'c3'); setAddr(x.s, 0, 'addr', '더미로 같은 자리'); x.s.tap('submitForm()'); await x.W.run(3000);
    same('새 좌표가 이전과 같아도 저장', [onServer(x.W, 'c3').addresses[0].address, onServer(x.W, 'c3').addresses[0].lat], ['더미로 같은 자리', 37.5]);
    await openEdit(x.W, x.s, 'c2'); x.s.tap('submitForm()'); await x.W.run(3000);
    same('좌표가 없던 주소는 구해서 저장', onServer(x.W, 'c2').addresses[0].lat, 37.5);
    // 메모의 줄바꿈만 없앰
    const m = sample(); m.customers[0].memo = '첫 줄\n둘째 줄'; const y = await ready(m);
    await openEdit(y.W, y.s, 'c1'); y.s.set('f-memo', '첫 줄둘째 줄'); y.s.tap('submitForm()'); await y.W.run(3000);
    same('메모의 줄바꿈을 없앤 것도 저장', [onServer(y.W, 'c1').memo, last(y.s)], ['첫 줄둘째 줄', '수정되었습니다']);
  },
  '6. 분류 관리': async () => {
    const { W, s } = await ready(), before = s.data.categories, n = W.requests.length;
    s.run("openSheet('category-sheet')"); s.run('addCategory(); removeCategory(1); moveCat(0, 1)'); s.run("openColorPicker({ clientX: 0, clientY: 0, stopPropagation() {} }, 0); pickColor('#abcdef')");
    const input = s.doc.querySelectorAll('.category-name-input')[1]; input.value = '바꾼 이름'; input.fire('change');
    same('고치는 동안 화면 자료 그대로', s.data.categories, before);
    s.back(); await W.run(2000);
    same('닫으면 그대로', [s.data.categories, W.load().categories.map(k => k.name), W.requests.length], [before, ['분류1', '분류2', '미분류'], n]);
    s.run("openSheet('category-sheet')"); same('다시 열면 처음 값', s.doc.querySelectorAll('.category-name-input').map(x => x.value), ['분류1', '분류2', '미분류']);
    s.doc.querySelectorAll('.category-name-input')[0].value = '새 이름'; s.run("openColorPicker({ clientX: 0, clientY: 0, stopPropagation() {} }, 0)"); s.doc.querySelectorAll('.category-name-input')[0].fire('change'); s.run("pickColor('#abcdef')"); s.run('moveCat(0, 1)'); s.run('addCategory()');
    s.tap('saveCategories()'); await W.run(3000);
    same('한 번에 반영', [W.load().categories.map(k => [k.name, k.name === '새 이름' ? k.color : '']), applies(W).length], [[['분류2', ''], ['새 이름', '#abcdef'], ['미분류', ''], ['새 분류', '']], 1]);
    s.run("openSheet('category-sheet')"); s.run('removeCategory(0)'); s.tap('saveCategories()'); await W.run(9000);
    same('속한 고객사는 미분류', [onServer(W, 'c5').category, s.customer('c5').category, W.load().categories.length], ['cuc', 'cuc', 3]);
    check('미분류 안내', s.toasts.some(t => t.includes('「미분류」로 바꾸었습니다')), s.toasts);
  },
  '7. 휴지통 201건': async () => {
    const data = sample(); data.trash = Array.from({ length: 201 }, (_, i) => customer(100 + i, { logs: [], deletedAt: new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString() }));
    const { W, s } = await ready(data);
    s.run("openSheet('trash-sheet')"); has('전체 건수 표시', s.$('trash-body').textContent, '전체 201건 가운데 최근 200건');
    same('200건만 표시', s.$('trash-body').querySelectorAll('button').filter(b => /restoreFromTrash/.test(b.attrs.onclick)).length, 200);
    s.run('closeAllSheets()'); s.run("deleteCustomer('c1')"); await W.run(3000);
    same('삭제 뒤', [W.load().trash.length, s.data.trash.length, isLive(W, 'c1')], [202, 202, false]);
    s.run("restoreFromTrash('c100')"); await W.run(3000);
    same('복원 뒤', [W.load().trash.length, s.data.trash.length, isLive(W, 'c100')], [201, 201, true]);
    s.run("permanentlyDeleteFromTrash('c101')"); await W.run(3000);
    same('영구 삭제 뒤', [W.load().trash.length, onServer(W, 'c101'), W.load().customers.length], [200, null, 5]);
    pick(s, 'c2', 'c3'); s.run('bulkDeleteSelected()'); await W.run(3000); menu(s, 'f1'); s.run('deleteManualFolderWithMembers()'); s.tap('genericConfirmOk()'); await W.run(3000);
    same('여러 건 · 폴더 삭제 뒤', [W.load().trash.length, s.data.trash.length], [204, 204]);
    check('되돌린 자료 없음', !s.toasts.some(t => t.includes('되돌렸습니다')), s.toasts);
  },
  '8. 영구 삭제의 조건': async () => {
    const { W, s } = await ready(); s.net = offline; await openEdit(W, s, 'c1'); s.set('f-memo', '대기'); s.tap('submitForm()'); await W.run(1000); s.run('closeAllSheets()');
    s.net = null; s.net = a => a === 'apply' ? 'offline' : null;
    s.run("permanentlyDeleteFromTrash('c8')"); await W.run(500);
    check('저장 대기가 있거나 연결이 없음', /영구 삭제할 수 있습니다/.test(last(s)) && inTrash(W, 'c8') && s.data.trash.length === 1, last(s));
    const k = await ready(); k.W.other(setMemo('c1', '상대')); await openEdit(k.W, k.s, 'c1'); k.s.set('f-memo', '나'); k.s.tap('submitForm()'); await k.W.run(2000);
    k.s.run("permanentlyDeleteFromTrash('c8')"); await k.W.run(500);
    same('저장 대기가 있음', [last(k.s), inTrash(k.W, 'c8')], ['저장 대기 중인 내용이 모두 저장된 뒤에 영구 삭제할 수 있습니다', true]);
    const m = await ready(); m.s.emit('offline'); m.s.run("permanentlyDeleteFromTrash('c8')"); await m.W.run(500);
    same('연결이 없음', [last(m.s), inTrash(m.W, 'c8'), m.s.shown.length], ['서버에 연결되어 있을 때만 영구 삭제할 수 있습니다', true, 0]);
    m.s.emit('online'); await m.W.run(2000); m.s.run("permanentlyDeleteFromTrash('c8')"); await m.W.run(2000);
    same('정상', [last(m.s), onServer(m.W, 'c8')], ['영구 삭제되었습니다', null]);
  },
  '9. 자료 파일 가져오기': async () => {
    const { W, s } = await ready(), before = W.load();
    const file = { customers: [{ id: 'c1', name: '더미1', memo: '파일', addresses: [addr('a1', { detail: '9층' })], logs: [] }], categories: [{ id: 'k2', name: '파일 분류', color: '#222222' }] };
    await importFile(W, s, file);
    const d = W.load();
    same('파일에 없는 것 유지', [d.customers.length, ids(onServer(W, 'c1').addresses), ids(onServer(W, 'c1').logs), d.categories.map(k => k.name), d.manualFolders, d.trash.length], [5, ['a1', 'b1'], ['l1', 'm1'], ['분류1', '파일 분류', '미분류'], before.manualFolders, 1]);
    same('파일 값으로 갱신', [onServer(W, 'c1').memo, onServer(W, 'c1').addresses[0].detail], ['파일', '9층']);
    same('저장 요청은 한 번', applies(W).length, 1);
    // 번호 없는 이력과 주소를 두 번
    const noId = { customers: [{ id: 'c2', name: '더미2', addresses: [{ address: '더미로 번호없음', label: '지점', lat: 36.1, lng: 128.1 }, copy(sample().customers[1].addresses[0])].map((a, i) => { if (i) delete a.id; return a; }), logs: [{ type: 'visit', date: '2026-11-11', memo: '번호 없음' }, { type: 'visit', date: '2026-11-11', memo: '번호 없음' }] }, { id: 'c20', name: '번호없음', addresses: [{ address: '더미로 20' }], logs: [{ type: 'call', date: '2026-11-12', memo: '새' }] }] };
    await importFile(W, s, noId); const once = W.load();
    same('번호 없는 이력과 주소 추가', [onServer(W, 'c2').addresses.length, onServer(W, 'c2').logs.length, onServer(W, 'c20').addresses.length, onServer(W, 'c20').logs.length], [3, 4, 1, 1]);
    await importFile(W, s, noId);
    same('같은 파일을 두 번 - 중복 없음', [last(s), sameData(W.load(), once)], ['변경된 내용이 없습니다', true]);
    same('입력 칸을 비움', s.$('import-file').value, '');
    // 휴지통 고객사 · 병합된 고객사
    const x = await ready(), all = exported(x.s); all.customers.push(customer(8)); all.customers[0].memo = '함께 저장';
    pick(x.s, 'c3', 'c4'); x.s.run('openMergeConfirm()'); x.s.run('confirmMergeCustomers()'); await x.W.run(2000); x.s.run('closeAllSheets()'); await x.W.run(1500);
    await importFile(x.W, x.s, all);
    same('휴지통 · 병합된 고객사는 건너뛰고 목록', skippedRows(x.s), ['더미4 | 고객사 | 다른 고객사에 있음', '더미8 | 고객사 | 휴지통에 있음']);
    same('나머지는 저장', [onServer(x.W, 'c1').memo, ids(x.W.load().customers), inTrash(x.W, 'c8')], ['함께 저장', ['c1', 'c2', 'c3', 'c5'], true]);
    // 깨진 파일
    const n = x.W.requests.length, was = x.s.data; x.s.tap('confirmSkippedItems()');
    for (const bad of ['{깨짐', '[]', '{"customers": 3}', js({ customers: [{ name: '번호 없음' }] }), js({ customers: [{ id: 'c1', addresses: 'x' }] }), js({ customers: [customer(1), customer(1)] })]) {
      await chooseFile(x.W, x.s, bad);
      same('깨진 파일 ' + bad.slice(0, 14), [last(x.s), x.s.open('import-confirm-popup'), x.s.run('importState')], ['파일 형식이 올바르지 않습니다', false, null]);
    }
    await x.W.run(3000); same('깨진 파일 - 바뀌는 것 없음', [sameData(x.s.data, was), x.W.requests.length], [true, n]);
  },
  '9-1. 건너뛴 항목 - 삭제 · 병합 · 분리한 뒤의 파일': async () => {
    const lid = (cid, a, m) => SR.logIds([{ cid, addressId: a, type: 'call', date: '2026-12-01', memo: m }])[0];
    const data = () => {
      const d = sample();
      d.customers.push(customer(6, { logs: [log(lid('c6', 'a6', '육'), { addressId: 'a6', memo: '육' }), log(lid('c6', 'b6', '육둘'), { addressId: 'b6', memo: '육둘' })] }));
      d.customers.push(customer(7, { addresses: [addr('a7')], logs: [] }));
      // 새 방식으로 이전하기 전에 분리한 주소 - 새 고객사의 번호로 이력 번호를 계산했습니다.
      d.customers.push({ id: 's7', name: '더미7', category: 'k1', memo: '', owner: '태일', addresses: [addr('b7')], logs: [log(lid('s7', 'b7', '칠둘'), { addressId: 'b7', memo: '칠둘' })] });
      d.categories.push({ id: 'k3', name: '분류3', color: '#333333' });
      return d;
    };
    const changes = W => { W.other(mergeIt('c2', 'c3')); W.other(dropAddr('c3', 'a2')); W.other(dropAddr('c3', 'b2')); W.other(d => { d.customers.find(c => c.id === 'c3').logs.length; }); W.other(trashIt('c4')); W.other(purgeIt('c4')); W.other(dropAddr('c1', 'b1')); W.other(dropCat('k3')); W.other(splitIt('c5', 'b5', 's5')); W.other(splitIt('c6', 'b6', 's6')); };
    const want = ['더미1 | 더미로 b1 | 삭제된 주소', '더미4 | 고객사 | 영구 삭제됨', '더미5 | 2026-12-01 전화 | 다른 고객사에 있음', '더미5 | 더미로 b5 | 다른 고객사에 있음', '더미6 | 2026-12-01 전화 | 다른 고객사에 있음', '더미6 | 더미로 b6 | 다른 고객사에 있음', '더미7 | 2026-12-01 전화 | 다른 고객사에 있음', '더미7 | 더미로 b7 | 다른 고객사에 있음', ' | 분류3 | 삭제된 분류'];
    for (const mode of ['연결됨', '연결 끊김 뒤 연결', '앱을 닫았다 다시 엶', '응답 끊김']) {
      const W = new World(data()), D = W.device(), first = screen(D); await W.run(3000);
      const file = exported(first);
      file.customers.find(c => c.id === 'c6').logs.forEach(l => { delete l.id; });
      const seven = file.customers.find(c => c.id === 'c7'); seven.addresses.push(addr('b7')); seven.logs = [{ type: 'call', date: '2026-12-01', memo: '칠둘', addressId: 'b7' }];
      file.customers = file.customers.filter(c => c.id !== 's7'); file.customers[0].memo = '함께 저장';
      changes(W); await comeBack(W, first, 3000);
      const before = W.load(); let s = first, seen = [];
      const collect = () => { const r = skippedRows(s); if (r) { seen = seen.concat(r); s.tap('confirmSkippedItems()'); } };
      if (mode === '응답 끊김') { let n = 0; s.net = a => a === 'apply' && n++ === 0 ? 'cut-reply' : null; }
      if (mode === '연결 끊김 뒤 연결' || mode === '앱을 닫았다 다시 엶') s.net = offline;
      await importFile(W, s, file);
      collect(); await W.run(3000);
      if (mode === '연결 끊김 뒤 연결') { s.net = null; s.emit('online'); await W.run(5000); }
      if (mode === '앱을 닫았다 다시 엶') { s.die(); s = screen(D); await W.run(6000); }
      if (mode === '응답 끊김') await W.run(60000);
      collect(); await W.run(3000); collect();
      // 병합된 고객사(c2)의 이력은 남은 고객사(c3)에 있으므로 화면에서 건너뜁니다.
      same(mode + ' - 사유와 함께 모두 표시', seen.slice().sort(), want.concat('더미2 | 고객사 | 다른 고객사에 있음').sort());
      const d = W.load();
      same(mode + ' - 나머지는 저장', [onServer(W, 'c1').memo, s.state().waiting, s.state().failed], ['함께 저장', 0, 0]);
      same(mode + ' - 다시 나타나지 않음', [ids(d.customers), ids(onServer(W, 'c1').addresses), d.categories.length], [ids(before.customers), ['a1'], before.categories.length]);
      same(mode + ' - 분리한 주소와 이력이 중복되지 않음', ['c5', 's5', 'c6', 's6', 'c7', 's7'].map(id => [onServer(W, id).addresses.length, onServer(W, id).logs.length]), ['c5', 's5', 'c6', 's6', 'c7', 's7'].map(id => { const c = before.customers.find(x => x.id === id); return [c.addresses.length, c.logs.length]; }));
      check(mode + ' - 전체 실패로 안내하지 않음', !s.toasts.includes('저장하지 못한 내용이 있습니다'), s.toasts);
    }
    { // 병합된 고객사의 주소와 이력이 화면에 하나도 없으면 서버가 거부합니다.
      const d0 = sample(); d0.customers.push({ id: 'c30', name: '더미30', category: 'k1', memo: '', owner: '태일', addresses: [addr('a30')], logs: [] });
      const { W, s } = await ready(d0), file = exported(s); W.other(mergeIt('c30', 'c1')); W.other(dropAddr('c1', 'a30')); await comeBack(W, s, 3000);
      await importFile(W, s, file);
      same('합쳐진 주소도 삭제한 고객사는 「병합됨」', [skippedRows(s), isLive(W, 'c30')], [['더미30 | 고객사 | 병합됨'], false]);
    }
  },
  '9-2. 건너뛴 항목 창': async () => {
    const make = async () => {
      const d = sample(); d.customers[1].name = '<b>더미</b>2'; d.customers[1].logs = [];
      const x = await ready(d), file = exported(x.s); x.W.other(trashIt('c2')); x.W.other(purgeIt('c2')); await comeBack(x.W, x.s, 3000);
      // 5만 자를 넘은 새 이력은 저장하지 못한 내용으로 옮겨집니다.
      x.s.run("openSheet('daily-sheet', 'c1', '더미1', 'a1')"); x.s.run("selectLogType('call')"); x.s.set('daily-memo', 'ㄱ'.repeat(50001)); x.s.run('submitDailyLog()'); await x.W.run(3000); x.s.run('closeAllSheets()'); await x.W.run(3000);
      return Object.assign(x, { file });
    };
    { const { W, s, file } = await make();
      same('5만 자를 넘은 이력은 창에 표시하지 않음', [s.state().failed, s.open('skipped-items-popup'), s.toasts.includes('저장하지 못한 내용이 있습니다')], [1, false, true]);
      await importFile(W, s, file);
      same('글자 그대로 보임', skippedRows(s), ['<b>더미</b>2 | 고객사 | 영구 삭제됨']);
      s.tap('confirmSkippedItems()'); await W.run(3000);
      const left = copy(s.run('saveQueue.failedList()'));
      same('확인 - 표시한 건만 지움', [left.length, left[0] && left[0].ops[0].t, s.open('skipped-items-popup'), s.status()], [1, 'log', false, '저장하지 못한 내용 1건']); }
    { const { W, D, s, file } = await make();
      await importFile(W, s, file); same('뒤로가기로 닫음', [s.open('skipped-items-popup'), s.back(), s.open('skipped-items-popup'), s.state().failed], [true, true, false, 2]);
      await comeBack(W, s, 5000); same('다시 뜨지 않음', s.open('skipped-items-popup'), false);
      s.die(); const again = screen(D); await W.run(6000);
      same('앱을 다시 열면 표시', skippedRows(again), ['<b>더미</b>2 | 고객사 | 영구 삭제됨']); }
    { const { W, s, file } = await make(); s.net = offline; await importFile(W, s, file); await W.run(1500);
      await openEdit(W, s, 'c3'); s.net = null; s.emit('online'); await W.run(5000);
      same('수정 창이 열려 있으면 기다림', [s.open('form-sheet'), s.open('skipped-items-popup'), s.state().failed], [true, false, 2]);
      s.run('closeAllSheets()'); await W.run(3000);
      same('수정 창을 닫은 뒤 표시', skippedRows(s), ['<b>더미</b>2 | 고객사 | 영구 삭제됨']); }
  },
  '9-3. 자료 파일의 값': async () => {
    const d = sample(); const old = d.trash[0]; old.addresses.forEach(a => { a.contactName = ''; a.contactPhone = ''; });
    old.contacts = [{ id: 'p1', name: '이전담당', phone: '010-3333-3333', addressId: 'b8' }, { id: 'p2', name: '둘째담당', phone: '010-4444-4444', addressId: 'b8' }];
    d.customers[2].addresses.forEach(a => { a.lat = null; a.lng = null; }); d.customers[2].lat = 37.7; d.customers[2].lng = 127.7;
    const { W, s } = await ready(d);
    const four = copy(sample().customers[3]); delete four.manualFolderId; four.owner = '정열'; four.contacts = []; four.addresses[0].address = '더미로 옮긴 길'; Object.assign(four.addresses[0], { lat: 36.6, lng: 128.6 }); four.addresses[1].address = '더미로 모르는 길'; delete four.addresses[1].lat; delete four.addresses[1].lng;
    const one = copy(sample().customers[0]); one.addresses.forEach(a => { delete a.lat; delete a.lng; }); one.memo = '좌표 없는 파일';
    const five = { id: 'c50', name: '새고객', owner: '정열', category: 'k1', memo: '', addresses: [{ id: 'a50', address: '더미로 50', label: '', detail: '' }], logs: [], contacts: [{ name: '새담당', phone: '010-5555-5555' }] };
    await importFile(W, s, { customers: [four, one, five] });
    const c4 = onServer(W, 'c4'), c1 = onServer(W, 'c1'), c50 = onServer(W, 'c50');
    same('폴더와 소유자 유지', [c4.manualFolderId, c4.owner], ['f1', '태일']);
    same('달라진 주소의 좌표', c4.addresses.map(a => [a.address, SR.isEmpty(a.lat) ? null : a.lat]), [['더미로 옮긴 길', 36.6], ['더미로 모르는 길', null]]);
    same('주소가 그대로이면 좌표 유지', [c1.memo, c1.addresses.map(a => a.lat)], ['좌표 없는 파일', [37.5, 35.2]]);
    same('빈 담당자 목록은 남지 않음', 'contacts' in c4, false);
    same('담당자 목록은 주소로', [c50.addresses[0].contactName, c50.addresses[0].contactPhone, 'contacts' in c50, c50.owner], ['새담당', '010-5555-5555', false, '정열']);
    s.run("restoreFromTrash('c8')"); await W.run(3000); const c8 = onServer(W, 'c8');
    same('복원 - 담당자를 옮기고 나머지는 남김', [c8.addresses.map(a => a.contactName), c8.contacts.map(x => x.name)], [['', '이전담당'], ['둘째담당']]);
    await openEdit(W, s, 'c3'); s.geo = () => null; s.set('f-memo', '메모만'); s.tap('submitForm()'); await W.run(3000);
    same('좌표 없는 이전 고객사의 핀 유지', [onServer(W, 'c3').memo, onServer(W, 'c3').lat, s.customer('c3').lat], ['메모만', 37.7, 37.7]);
  },
  '9-4. 확인 창에서 취소': async () => {
    for (const way of ['취소', '뒤로가기']) {
      const { W, s } = await ready(), was = s.data, n = W.requests.length;
      await chooseFile(W, s, { customers: [customer(9), { id: 'c1', memo: 'x' }] }); check(way + ' - 창이 열림', s.open('import-confirm-popup'));
      if (way === '취소') s.tap('cancelImport()'); else s.back();
      await W.run(3000);
      same(way + ' - 바뀌는 것 없음', [s.data, W.requests.length, s.open('import-confirm-popup'), s.run('importState')], [was, n, false, null]);
    }
  },
  '9-5. 확인 창의 내용': async () => {
    const { W, s } = await ready();
    const file = { customers: [customer(21, { name: '새<b>하나</b>' }), customer(22), Object.assign(customer(1), { memo: '달라짐' }), customer(2), { id: 'c3', name: '더미3', addresses: [addr('a3'), addr('n3', { label: '새 지점' })] }, customer(8)], categories: [{ id: 'k9', name: '새분류', color: '#999999' }, { id: 'k1', name: '분류1', color: '#111111' }] };
    await chooseFile(W, s, file);
    same('새 고객사의 수와 이름', [s.$('import-confirm-added').textContent, texts(s, 'import-confirm-names').flat()], ['새로 추가되는 고객사 2곳', ['새<b>하나</b>', '더미22']]);
    same('건수', texts(s, 'import-confirm-counts').flat(), ['내용이 달라지는 기존 고객사 2곳', '기존 고객사에 추가되는 주소 1개', '새로 추가되는 분류 1개', '건너뛰는 항목 1건']);
    same('이전에 삭제한 고객사 확인 안내', s.$('import-confirm-warning').style.display, 'block');
    await W.run(5000); same('누르기 전에는 저장하지 않음', [applies(W).length, W.load().customers.length, s.data.customers.length], [0, 5, 5]);
    s.tap('confirmImport()'); await W.run(4000);
    same('누른 뒤 저장', [W.load().customers.length, onServer(W, 'c1').memo, onServer(W, 'c3').addresses.length, W.load().categories.length, onServer(W, 'c21').name], [7, '달라짐', 3, 4, '새<b>하나</b>']);
  },
  '9-6. 확인 창이 열려 있는 동안 상대의 수정': async () => {
    const { W, s } = await ready(); await chooseFile(W, s, { customers: [{ id: 'c1', memo: '파일 메모' }] });
    W.other((d, i, c) => { c('c1').memo = '상대 메모'; c('c1').addresses[0].detail = '상대 층'; }); await comeBack(W, s, 3000);
    same('화면이 바뀌지 않음', [s.customer('c1').memo, s.state().stale], ['메모1', true]);
    s.tap('confirmImport()'); await W.run(4000);
    same('묻지 않고 덮지 않음', [onServer(W, 'c1').memo, onServer(W, 'c1').addresses[0].detail, s.state().asking], ['상대 메모', '상대 층', 1]);
    const x = await ready(); x.W.other(setMemo('c1', '상대 메모')); await x.W.run(16000); x.s.readTime = 5000;
    await chooseFile(x.W, x.s, { customers: [{ id: 'c1', memo: '파일 메모' }] }); await x.W.run(1500); x.s.doc.fire('visibilitychange'); await x.W.run(2000);
    same('파일을 읽는 동안에도 화면이 바뀌지 않음', [x.s.customer('c1').memo, x.s.state().stale, x.s.open('import-confirm-popup')], ['메모1', true, false]);
    check('일부 확인 안내', s.toasts.some(t => t.includes('일부는 상대가 먼저 고쳐 확인이 필요합니다')), s.toasts);
  },
  '9-7. 가져오기와 다른 저장': async () => {
    { const { W, s } = await ready(); s.geo = () => new Promise(r => { s.found = r; }); await openEdit(W, s, 'c1'); setAddr(s, 0, 'addr', '더미로 새길'); s.tap('submitForm()'); await W.run(100);
      await chooseFile(W, s, { customers: [customer(9)] });
      same('시작하지 않고 알림', [last(s), s.open('import-confirm-popup')], ['다른 저장을 처리하는 중입니다. 잠시 뒤 다시 가져와주세요', false]);
      s.found({ lat: 36, lng: 128 }); await W.run(3000); same('처리하던 저장은 그대로', [onServer(W, 'c1').addresses[0].address, isLive(W, 'c9')], ['더미로 새길', false]); }
    { const { W, s } = await ready(); await chooseFile(W, s, { customers: [{ id: 'c1', memo: '파일 메모' }] });
      s.run("customers.find(c => c.id === 'c1').name = '그 사이 이름'; saveScreen({}, null)"); await W.run(1000); s.tap('confirmImport()'); await W.run(4000);
      same('그 사이 바뀐 값이 되돌아가지 않음', [onServer(W, 'c1').name, onServer(W, 'c1').memo], ['그 사이 이름', '파일 메모']); }
    { const { W, s } = await ready(); await chooseFile(W, s, { customers: [customer(2), customer(9)] });
      s.run("const x9 = customers.find(c => c.id === 'c2'); customers = customers.filter(c => c !== x9); trash.unshift({ ...x9, deletedAt: '2026-12-25T00:00:00.000Z' }); customers.push({ id: 'c9', name: '먼저 생김', addresses: [], logs: [] }); saveScreen({}, null)"); await W.run(1000);
      s.tap('confirmImport()'); await W.run(300);
      same('새 고객사 목록이 달라지면 다시 확인', [s.open('import-confirm-popup'), s.$('import-confirm-added').textContent, onServer(W, 'c9').name], [true, '새로 추가되는 고객사 0곳', '먼저 생김']); }
  },
  '9-8. 새 고객사가 없는 파일 · 깨진 파일': async () => {
    const { W, s } = await ready(); await chooseFile(W, s, { customers: [{ id: 'c1', memo: 'x' }] });
    same('새로 추가 0곳', [s.$('import-confirm-added').textContent, s.$('import-confirm-warning').style.display], ['새로 추가되는 고객사 0곳', 'none']); s.back();
    await chooseFile(W, s, '깨짐'); same('확인 창 없이 알림', [s.open('import-confirm-popup'), last(s)], [false, '파일 형식이 올바르지 않습니다']);
    s.$('import-file').files = [{ broken: true }]; s.$('import-file').fire('change'); await W.run(100);
    same('읽지 못한 파일', [last(s), s.run('importState')], ['파일을 읽지 못했습니다', null]);
  },
  '9-9. 설정 창에서 가져오기': async () => {
    const { W, s } = await ready(); s.run("openSheet('settings-sheet')"); await W.run(2000);
    await chooseFile(W, s, { customers: [customer(8), customer(9)] }); same('설정 창이 닫힘', [s.open('settings-sheet'), s.open('import-confirm-popup')], [false, true]);
    s.tap('confirmImport()'); await W.run(4000);
    same('다른 조작 없이 표시', [skippedRows(s), isLive(W, 'c9'), s.toasts.includes('데이터를 가져왔습니다')], [['더미8 | 고객사 | 휴지통에 있음'], true, true]);
  },
  '10. 엑셀 가져오기': async () => {
    { const { W, s } = await ready();
      const book = excel(s, (rows, add, of, b) => {
        of('c1', 'a1').주소 = '더미로 바뀐 길'; of('c1', 'a1').컨택날짜 = '2026-12-24'; of('c1', 'a1').컨택유형 = '방문'; of('c1', 'a1').컨택메모 = '엑셀 이력';
        rows.push(Object.assign({}, of('c1', 'a1'), { _주소ID: '', _체크섬: '', 주소: '더미로 더한 길', 주소구분: '새 지점', 컨택날짜: '' }));
        b['기존 고객사'] = rows.filter(r => r._주소ID !== 'b2' && r._고객사ID !== 'c3');
        add.push(newRow({ 고객사명: '엑셀새것', 주소: '더미로 엑셀', 컨택날짜: '2026-12-23', 컨택유형: '전화', 컨택메모: '첫 이력' }), newRow({ 고객사명: '더미5', 주소: '더미로 병합 길' }));
      });
      await chooseExcel(W, s, book); checkAll(s); s.doc.querySelectorAll('.reimport-nc').find(r => r.attrs.value === 'merge').checked = true;
      await applyExcel(W, s);
      const c1 = onServer(W, 'c1'), fresh = W.load().customers.find(c => c.name === '엑셀새것');
      same('수정 · 주소 추가 · 이력', [c1.addresses.map(a => [a.address, a.lat]), c1.logs.length, c1.logs[2] && [c1.logs[2].memo, c1.logs[2].addressId], c1.lat], [[['더미로 바뀐 길', 36], ['더미로 b1', 35.2], ['더미로 더한 길', 36]], 3, ['엑셀 이력', 'a1'], 36]);
      same('주소 삭제 · 고객사 삭제', [ids(onServer(W, 'c2').addresses), inTrash(W, 'c3')], [['a2'], true]);
      same('추가', fresh && [fresh.addresses[0].lat, fresh.logs[0].memo, fresh.logs[0].addressId === fresh.addresses[0].id, 'contacts' in fresh], [36, '첫 이력', true, false]);
      same('이름 중복 병합', onServer(W, 'c5').addresses.map(a => a.address), ['더미로 a5', '더미로 b5', '더미로 병합 길']);
      same('저장 요청 한 번과 문구', [applies(W).length, last(s), s.$('reimport-body').textContent.includes('반영 완료')], [1, '가져오기 반영 완료', true]);
      check('손상 알림 없음', !s.toasts.some(t => t.includes('되돌렸습니다')), s.toasts); }
    { const { W, s } = await ready(); await chooseExcel(W, s, excel(s, rows => { rows.forEach(r => { r.메모 = '엑셀 ' + r._고객사ID; }); }));
      W.other(setMemo('c2', '상대 메모')); await applyExcel(W, s);
      same('상대가 고친 고객사만 확인 필요', [onServer(W, 'c1').memo, onServer(W, 'c2').memo, onServer(W, 'c3').memo, s.state().asking], ['엑셀 c1', '상대 메모', '엑셀 c3', 1]);
      has('확인 필요 안내', s.$('reimport-body').textContent, '상대가 먼저 고친 고객사만 확인이 필요하고, 나머지는 저장됩니다'); }
    { const { W, s } = await ready(); s.net = offline; await chooseExcel(W, s, excel(s, rows => { rows.filter(r => r._고객사ID === 'c1').forEach(r => { r.메모 = '대기'; }); })); await applyExcel(W, s, 1000);
      has('저장 대기 안내', s.$('reimport-body').textContent, '파일을 다시 가져오지 않아도 됩니다'); check('저장 완료로 안내하지 않음', !s.toasts.includes('가져오기 반영 완료'), s.toasts);
      s.net = null; s.emit('online'); await W.run(3000); same('연결되면 저장', onServer(W, 'c1').memo, '대기'); }
    { const { W, s } = await ready(); s.geo = () => null; await chooseExcel(W, s, excel(s, (rows, add, of) => { of('c1', 'a1').주소 = '더미로 못 찾는 길'; })); await applyExcel(W, s);
      same('좌표를 구하지 못하면 비움', [onServer(W, 'c1').addresses[0].address, SR.isEmpty(onServer(W, 'c1').addresses[0].lat), s.customer('c1').lat], ['더미로 못 찾는 길', true, 35.2]); }
  },
  '11. 로그인과 계정': async () => {
    const expired = async () => { const x = await ready(); x.s.login = null; await x.W.run(3600 * 1000); return x; };
    { const { W, s } = await ready(); s.net = offline; await openEdit(W, s, 'c1'); s.set('f-memo', '대기'); s.tap('submitForm()'); await W.run(1000); s.run('closeAllSheets()'); s.login = null; await W.run(3600 * 1000); s.net = null;
      const n = s.prompts; s.emit('online'); s.doc.fire('visibilitychange'); await W.run(120000);
      same('재전송과 조회로는 로그인 화면이 뜨지 않음', [s.open('auth-screen'), s.prompts, s.state().login], [false, n, true]); has('로그인 필요 표시', s.status(), '로그인 필요');
      s.tap('tapSaveStatus()'); await W.run(500); check('상태 표시를 누르면 로그인 화면', s.open('auth-screen'));
      s.signIn('user1@example.com'); await W.run(3000); same('로그인하면 전송', [onServer(W, 'c1').memo, s.open('auth-screen'), s.status()], ['대기', false, '']); }
    { const { W, s } = await expired(); await openEdit(W, s, 'c1'); s.set('f-memo', '만료 뒤'); const t = W.clock.t; s.tap('submitForm()'); await W.run(1000);
      check('바로 저장 대기 안내 뒤 로그인 화면', s.toasts.includes(WAITING) && s.open('auth-screen') && W.clock.t - t <= 1000, [s.toasts, s.open('auth-screen')]);
      W.other(setPhone('c1', '010-2222-2222')); s.signIn('user1@example.com'); await W.run(4000);
      same('로그인하면 전송됨', [onServer(W, 'c1').memo, onServer(W, 'c1').addresses[0].contactPhone], ['만료 뒤', '010-2222-2222']); }
    { const { W, s } = await expired(); await openEdit(W, s, 'c1'); s.set('f-memo', '앞 계정'); s.tap('submitForm()'); await W.run(1000);
      s.pingNet = { after: 2000 }; s.signIn('user2@example.com'); await W.run(1000); s.emit('online'); await W.run(8000);
      same('다른 계정 - 새 계정으로 나가지 않음', [applies(W).length, onServer(W, 'c1').memo, s.state().otherAccount], [0, '메모1', 1]); has('다른 계정의 저장 대기 표시', s.status(), '다른 계정의 저장 대기 1건'); }
    { const { W, s } = await expired(); await openEdit(W, s, 'c1'); s.set('f-memo', '앞 계정'); s.tap('submitForm()'); await W.run(1000);
      s.signIn('stranger@example.com'); await W.run(8000);
      same('승인되지 않은 계정 - 나가지 않음', [applies(W).length, onServer(W, 'c1').memo, s.open('auth-screen'), s.state().otherAccount, s.state().waiting], [0, '메모1', true, 0, 1]);
      s.signIn('user1@example.com'); await W.run(3000); same('앞 계정으로 다시 로그인하면 전송', [onServer(W, 'c1').memo, applies(W).map(r => r.email)], ['앞 계정', ['user1@example.com']]); }
    { const { W, D, s } = await ready(); D.map.set(AUTH, js({ email: 'user2@example.com' })); await openEdit(W, s, 'c1'); s.set('f-memo', '이 창'); s.tap('submitForm()'); await W.run(3000);
      same('다른 창에서 계정 전환 - 이 창은 그대로', [applies(W).map(r => r.email), onServer(W, 'c1').memo, s.state().otherAccount], [['user1@example.com'], '이 창', 0]); }
    { const { W, s } = await ready(); s.net = a => a === 'apply' ? { expired: 'bad-token' } : null; s.login = null; await openEdit(W, s, 'c1'); s.set('f-memo', '거부'); s.tap('submitForm()'); await W.run(1000);
      same('서버가 토큰을 거부', [s.toasts.includes(WAITING), s.open('auth-screen'), applies(W).length], [true, true, 1]); }
  },
  '12. 저장 형식 전환 · 오프라인 · 이전 자료': async () => {
    { const { W, s } = await ready(); W.server.call('setStorageMode_', '이전 중'); await openEdit(W, s, 'c1'); s.set('f-memo', '전환 중'); s.tap('submitForm()'); await W.run(1000);
      check('전환 중 - 바로 저장 대기 안내', s.toasts.includes(WAITING) && !s.toasts.includes('수정되었습니다'), s.toasts); has('전환 중 표시', s.status(), '저장 형식 전환 중 · 저장 대기 1건'); }
    { const W = new World(sample()), D = W.device(); OLD_KEYS.forEach((k, i) => D.map.set(k, i < 5 ? '[{"id":"옛"}]' : '["옛"]')); D.map.set(AUTH, js({ email: 'user1@example.com' })); D.map.set(SQ.PREFIX + 'old_1_x', '[]'); D.map.set(SQ.PREFIX + 'failed_x', '{}');
      const s = screen(D, { pingNet: 'offline' }); await W.run(3000);
      same('보관 자료만 있는 기기 - 오프라인을 쓸 수 없음', [s.open('auth-screen'), s.$('auth-offline-btn').style.display, s.$('auth-retry-btn').style.display], [true, 'none', 'block']); }
    { const W = new World(sample()), D = W.device(); OLD_KEYS.forEach((k, i) => D.map.set(k, i < 5 ? '[{"id":"옛"}]' : '["옛"]')); const s = screen(D); await W.run(3000);
      same('이전 화면의 자료를 보관 자리로', [OLD_KEYS.filter(k => D.map.has(k)).length, D.keys('old_').length > 0, s.data.customers.length, s.data.customers.some(c => c.id === '옛')], [0, true, 5, false]); }
    { const { W, D, s } = await ready(); s.die(); const n = screen(D, { net: offline }); await W.run(3000);
      same('불러오기 실패 - 이전 자료로 표시 중', [n.status(), n.data.customers.length, n.pins.size > 0], ['이전 자료로 표시 중', 5, true]);
      n.net = null; n.emit('online'); await W.run(3000); same('성공하면 정상', n.status(), ''); }
    { const { W, D, s } = await ready(); s.die(); const n = screen(D, { pingNet: 'offline', net: offline }); await W.run(3000);
      same('오프라인으로 계속을 쓸 수 있음', n.$('auth-offline-btn').style.display, 'block'); n.tap('continueOffline()'); await W.run(3000);
      await openEdit(W, n, 'c1'); n.set('f-memo', '오프라인'); n.tap('submitForm()'); await W.run(2000);
      same('저장할 때 로그인 화면을 띄우지 않음', [n.open('auth-screen'), n.toasts.includes(WAITING)], [false, true]);
      has('로그인 필요와 이전 자료로 표시 중', n.status(), '로그인 필요 · 이전 자료로 표시 중 · 저장 대기 1건');
      n.pingNet = null; n.net = null; n.login = null; n.tap('tapSaveStatus()'); await W.run(500); check('누르면 로그인 화면', n.open('auth-screen')); n.signIn('user1@example.com'); await W.run(4000);
      same('로그인하면 전송하고 오프라인을 품', [onServer(W, 'c1').memo, n.status(), n.run('offlineMode')], ['오프라인', '', false]); }
  },
  '13. 상태 표시와 서버 알림': async () => {
    const { W, s } = await ready(); const zero = Object.assign(s.state(), {});
    const show = more => s.run(`saveStatusItems(${js(Object.assign({}, zero, more))}).map(x => x.text)`).join(' · ');
    const all = { halted: true, reload: true, recorded: false, login: true, blocked: '이전 중', oldData: true, asking: 2, failed: 3, waiting: 4, leftBehind: 1, otherAccount: 6 };
    const order = [['halted', false, '저장 중단'], ['reload', false, '새로고침 필요'], ['recorded', true, '기기에 기록하지 못함'], ['login', false, '로그인 필요'], ['blocked', null, '저장 형식 전환 중'], ['oldData', false, '이전 자료로 표시 중'], ['asking', 0, '확인 필요 2건'], ['failed', 0, '저장하지 못한 내용 3건']];
    const now = Object.assign({}, all);
    order.forEach(([k, off, text], i) => { same('우선순위 ' + text, show(now), [text].concat(now.oldData && k !== 'oldData' ? ['이전 자료로 표시 중'] : [], ['저장 대기 5건']).join(' · ')); now[k] = off; });
    same('저장 대기', show(now), '저장 대기 5건'); now.waiting = 0; now.leftBehind = 0; same('다른 계정', show(now), '다른 계정의 저장 대기 6건'); now.otherAccount = 0; same('알릴 것 없음', show(now), '');
    s.run(`onQueueState(${js(Object.assign({}, zero, { reload: true }))})`); s.tap('tapSaveStatus()'); same('새로고침 필요를 누르면 새로 고침', s.reloads, 1);
    s.run(`onQueueState(${js(Object.assign({}, zero, { asking: 1, waiting: 1 }))})`); s.tap('tapSaveStatus()'); same('나머지는 누르면 아무 일도 없음', [s.reloads, s.open('auth-screen')], [1, false]); s.run('onQueueState(saveQueue.state())');
    const say = async (name, other, act, part) => { const x = await ready(); x.W.other(other); await act(x.s, x.W); await x.W.run(9000); same(name + ' - 안내 하나', x.s.toasts.filter(t => t.includes(part)).length, 1); };
    const record = id => async (x) => { x.run(`openSheet('daily-sheet', '${id}', '더미', 'a${id.slice(1)}')`); x.run("selectLogType('call')"); x.set('daily-memo', '알림'); x.run('submitDailyLog()'); };
    await say('휴지통 고객사에 이력', trashIt('c1'), record('c1'), '휴지통에 있는 고객사에 컨택 이력을 저장했습니다');
    await say('합쳐진 고객사에 저장', mergeIt('c2', 'c3'), record('c2'), '합쳐진 고객사에 저장했습니다');
    await say('상대가 수정한 고객사 삭제', setMemo('c2', '상대'), async x => { x.run("deleteCustomer('c2')"); }, '상대가 수정한 내용이 있습니다');
    await say('없어진 분류', dropCat('k2'), async (x, W2) => { await openEdit(W2, x, 'c1'); x.set('f-category', 'k2'); x.tap('submitForm()'); }, '「미분류」로 바꾸었습니다');
    await say('없어진 폴더', (d, i) => { d.manualFolders = d.manualFolders.filter(f => f.id !== 'f2'); i.f2 = { del: true }; }, async x => { pick(x, 'c1'); x.run('openFolderPicker()'); x.run("assignSelectedToFolder('f2')"); }, '폴더 미지정으로 바꾸었습니다');
    const d = await ready(); d.s.run("customers = customers.filter(c => c.id !== 'c1'); saveScreen({}, '수정되었습니다')"); await d.W.run(6000);
    same('뜻하지 않게 없어진 자료', [d.s.toasts.filter(t => t.includes('없어진 자료를 되돌렸습니다')).length, d.s.toasts.includes('수정되었습니다'), isLive(d.W, 'c1')], [1, false, true]);
    const e = await ready(); e.s.run("customers.push(JSON.parse(JSON.stringify(customers[0]))); customers[5].id = 'c77'; saveScreen({}, '수정되었습니다')"); await e.W.run(6000);
    same('저장을 실행하지 못함', [e.s.toasts.filter(t => t.includes('화면을 새로 고쳐주세요')).length, e.s.toasts.includes('수정되었습니다'), e.s.toasts.includes('저장하지 못한 내용이 있습니다'), e.W.load().customers.length], [1, false, false, 5]);
  },
  '14. 남은 코드': async () => {
    const code = scripts[1];
    const gone = ['mergeAndSaveToSheet', 'saveToSheet', 'fetchSheetData', 'fetchSheetDataRetry', 'appendLogViaServer', 'loadFromLocal', 'loadData', 'saveData', 'saveRouteHistory', 'saveTrash', 'saveCats', 'markDeleted', 'markManyDeleted', 'unmarkDeleted', 'markRouteHistDeleted', 'markFolderDeleted', 'markTrashPurged', 'loadDeletedIds', 'loadDeletedRouteHistIds', 'loadDeletedFolderIds', 'loadPurgedTrashIds', 'ensureAddressIds', 'migrateContactsToAddresses', 'DEFAULT_CATEGORIES', 'sleep', 'offlineSaveNotified', 'getFreshIdToken', 'authEmail'];
    same('없앤 이름', gone.filter(n => new RegExp('\\b' + n + '\\b').test(code)), []);
    same('이전 저장 요청', ['appendLog', "'save'", '"save"'].filter(t => code.includes(t)), []);
    same('서버를 부르는 곳', [...code.matchAll(/(?:postSheet|callSheet)\(([^,)]*)/g)].map(m => m[1]), ["'ping'", 'action', 'action', 'action']);
    scripts.forEach((s, i) => { let e = null; try { new vm.Script(s); } catch (x) { e = x.message; } check('문법 ' + (i + 1), !e, e); });
    same('자료를 기기 저장소에 직접 쓰지 않음', OLD_KEYS.filter(k => new RegExp("setItem\\((?:'" + k + "')").test(code)).concat([...code.matchAll(/setItem\((\w+)/g)].map(m => m[1]).filter(n => ['STORAGE_KEY', 'CAT_KEY', 'ROUTE_HIST_KEY', 'TRASH_KEY', 'MANUAL_FOLDER_KEY'].includes(n))), []);
    // 화면에서 부르는 함수가 모두 있는지 봅니다.
    const { s } = await ready(); const names = new Set(); s.doc.all().forEach(n => Object.keys(n.attrs).filter(k => /^on/.test(k)).forEach(k => { for (const m of n.attrs[k].matchAll(/(?<![.\w])([a-zA-Z_]\w*)\(/g)) names.add(m[1]); }));
    same('태그가 부르는 함수가 모두 있음', [...names].filter(n => n !== 'if' && s.run(`typeof ${n}`) !== 'function'), []);
    same('뒤로가기 목록의 창이 모두 있음', s.run('SCREEN_LAYERS.map(l => l.id)').filter(id => !s.doc.getElementById(id)), []);
  }
};

(async () => {
  const chosen = process.argv.slice(2), names = Object.keys(tests).filter(n => !chosen.length || chosen.includes(n.split('.')[0]));
  let errors = 0, done = false; const stray = [];
  process.on('exit', () => { if (!done) { console.log('[오류] ' + current + ' — 시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray.push(String(e && e.stack || e)); });
  for (const name of names) {
    current = name; screens = []; let error = null;
    try { await tests[name](); } catch (e) { error = e; errors++; }
    // 깨진 파일을 넣는 시험이 남기는 기록은 뜻한 것입니다.
    const thrown = screens.flatMap(s => s.errors).filter(e => !/^import error /.test(e));
    check('화면에서 난 오류 없음', !thrown.length, [...new Set(thrown)].join(' | '));
    screens.forEach(s => s.die());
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
