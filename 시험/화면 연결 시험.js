/**
 * 화면 연결 시험 - 화면(index.html)의 기능이 저장 대기 기능을 거쳐 서버에 저장되는지, 화면의 스크립트 전체를 실행해 확인합니다.
 *
 *   node "시험/화면 연결 시험.js"            전체
 *   node "시험/화면 연결 시험.js" 4 9-1      번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다(보호를 끈 사본을 시험할 때 씁니다). 더미 자료만 씁니다.
 */
'use strict';
const vm = require('vm');
const { World, SR, SQ, OLD_KEYS, copy, html } = require('./모의 기기.js');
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
const WAITING = '저장 대기 중이며 연결되면 자동으로 저장됩니다', ASKING = '상대방이 먼저 고친 내용이 있어 확인이 필요합니다';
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
const conflictRows = s => s.$('reimport-body').querySelectorAll('.contact-row').filter(r => r.querySelectorAll('.reimport-check').some(x => x.dataset.kind === 'conflict'));
const pickConflicts = s => conflictRows(s).forEach(r => { r.querySelector('.reimport-check').checked = true; });
const fileMemo = (rows, v) => rows.filter(r => r._고객사ID === 'c1').forEach(r => { r.메모 = v; });
const addLog = (a, memo) => (d, i, c) => { c('c1').logs.push({ id: 'x1', type: 'visit', date: '2026-12-20', memo, addressId: a }); };
const checkAll = s => s.doc.querySelectorAll('.reimport-check').forEach(x => { x.checked = true; });
async function applyExcel(W, s, ms) { s.tap('applyReimportChanges()'); await W.run(ms === undefined ? 3000 : ms); }
const newRow = more => Object.assign({ 고객사명: '', 소유자: '태일', 분류: '분류1', 메모: '', 주소구분: '', 주소: '', 상세주소: '', 담당자명: '', '담당자 전화번호': '', 컨택날짜: '', 컨택유형: '', 컨택메모: '' }, more);
// 엑셀 「기존 고객사」 시트에서 주소 번호가 없는 행. c9 는 주소와 이력이 없는 고객사이고, 이 행을 쓰는 시험에서만 자료에 넣습니다.
const withBare = () => { const d = sample(); d.customers.push(customer(9, { addresses: [], logs: [] })); return d; };
const freshRow = (n, more) => newRow(Object.assign({ 고객사명: '더미' + n, 메모: '메모' + n, _고객사ID: 'c' + n, _주소ID: '', _체크섬: '' }, more));
const BRANCH = { 주소구분: '분점', 주소: '더미로 새길', 상세주소: '2층', 담당자명: '새담당', '담당자 전화번호': '010-4444-4444' };
const visited = memo => ({ 컨택날짜: '2026-12-24', 컨택유형: '방문', 컨택메모: memo });
const addrValues = a => [a.label, a.address, a.detail, a.contactName, a.contactPhone];
const itemRows = (s, kind) => s.$('reimport-body').querySelectorAll('.contact-row').filter(r => r.querySelectorAll('.reimport-check').some(x => x.dataset.kind === kind));
const itemText = (s, kind) => itemRows(s, kind).map(r => r.textContent).join();
const asList = (s, kind) => ({ textContent: itemText(s, kind), querySelectorAll: q => itemRows(s, kind).flatMap(r => r.querySelectorAll(q)) });
// 미리보기의 「참고」 구역에 표시된 문구
function notes(s) { const all = s.$('reimport-body').children, from = all.findIndex(x => x.textContent === '참고'), out = []; for (let i = from + 1; from >= 0 && i < all.length && !/section-divider|empty-state/.test(all[i].className) && !all[i].querySelectorAll('button').length; i++) out.push(all[i].textContent); return out; }
const sizes = (W, id) => { const c = onServer(W, id); return [c.addresses.length, c.logs.length]; };
// 새 화면
const two = n => String(n).padStart(2, '0');
const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const cards = s => s.$(s.open('failed-sheet') ? 'failed-list' : 'asks-list').querySelectorAll('.record-card');
const askText = s => s.$('asks-sheet').textContent;
const itemsOf = card => card.querySelectorAll('.ask-item');
const choose = (s, card, item, how) => itemsOf(cards(s)[card])[item].querySelector(`[data-choice="${how}"]`).click();
const picked = s => cards(s).map(c => itemsOf(c).map(x => { const on = x.querySelectorAll('.ask-choice.on'); return on.length ? on.map(o => o.dataset.choice).join() : null; }));
const askRows = s => cards(s).flatMap(c => itemsOf(c)).map(x => [x.querySelector('.record-name').textContent].concat(x.querySelectorAll('.ask-choice').map(o => o.querySelector('.ask-choice-name').textContent.replace(/^[○●]/, '') + ': ' + o.querySelector('.ask-choice-value').textContent)));
const buttons = (el, text) => el.querySelectorAll('button').filter(b => b.textContent === text);
const press = (s, el, text) => { const b = buttons(el, text)[0]; if (!b) throw new Error('누를 것이 없음: ' + text); b.click(); };
async function saveMemo(W, s, id, v) { await openEdit(W, s, id); s.set('f-memo', v); s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()'); await W.run(100); }
// 5만 자를 넘은 메모는 저장하지 못한 내용으로 옮겨집니다. 저장을 실행한 시각을 돌려줍니다.
async function tooLong(W, s, id, text) { await openEdit(W, s, id); s.set('f-memo', text || '가'.repeat(50001)); const t = W.clock.t; s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()'); await W.run(100); return t; }
// 잠금 기능이 없는 기기에 닫힌 창의 저장 대기(c1 의 메모)를 남깁니다.
async function lockless() { const W = new World(sample()), D = W.device(); D.hasLocks = false; const s = screen(D); await W.run(3000); s.net = offline; await saveMemo(W, s, 'c1', '닫힌 창'); s.die(); return { W, D, s }; }
// 화면에 넣는 값
const ODDS = ['<b>굵게</b>', '"><b>x</b>', "');HIT=1;('", '&#39;);HIT=1;(&#39;', '끝\\', 'O\'Brien "큰" & <작은>'];
const ODD = ODDS.slice(0, 4).concat(ODDS[5], ODDS[4]).join(' '); // 역슬래시로 끝나는 글이 맨 뒤에 옵니다
const TWICE = /&(lt|gt|amp|quot);/;                                // 두 번 바꾼 값이면 글자로 보입니다
// 앞의 확인에서 오류가 나도 뒤의 확인이 이어지게 합니다.
async function part(name, f) { try { await f(); } catch (e) { check(name + ' - 확인을 마침', false, process.env.V ? e.stack : String(e)); } }
// 목록이 표시되고, 값이 글자 그대로 보이며, 태그가 생기거나 실행되지 않았는지 봅니다.
function shown(s, name, el, row, count, parts) {
  const t = el.textContent; same(name + ' - 줄 수', el.querySelectorAll(row).length, count);
  Object.keys(parts).forEach(k => has(name + ' - ' + k, t, parts[k]));
  same(name + ' - 태그가 생기지 않음', el.querySelectorAll('b').length, 0); check(name + ' - 두 번 바꾸지 않음', !TWICE.test(t), t); same(name + ' - 실행되지 않음', s.run('typeof HIT'), 'undefined');
}
const asPage = (s, text) => { const el = s.doc.createElement('div'); el.innerHTML = text; return el; };
// 화면의 함수에 넘어간 값을 적고 원래 함수를 이어서 부릅니다. undefined 는 null 과 구분해 적습니다.
const WATCHED = ['openDetail', 'selectDetailAddress', 'callTel', 'openKakaoNavi', 'splitAddress', 'openQuickLog', 'openEditSheet', 'moveToMarker', 'openRoadview', 'deleteCustomer', 'toggleListFolder', 'toggleListSelect', 'assignSelectedToFolder', 'restoreFromTrash', 'permanentlyDeleteFromTrash', 'selectSearchResultAddr', 'selectDailyCustomer', 'selectOriginCustomer', 'addRouteStop', 'loadRouteFromHistory', 'removeRouteHistory'];
const watch = s => s.run('var CALLS = [];' + WATCHED.map(f => `{ const old = ${f}; ${f} = (...a) => { CALLS.push(['${f}', ...a.map(x => x === undefined ? '(undefined)' : x)]); return old(...a); }; }`).join(''));
const calls = s => copy(s.run('CALLS'));
const hit = (s, el) => { s.run('CALLS.length = 0'); el.fire(el.attrs.onmousedown ? 'mousedown' : 'click'); return calls(s)[0]; };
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
    check('일부 확인 안내', s.toasts.some(t => t.includes('일부는 상대방이 먼저 고쳐 확인이 필요합니다')), s.toasts);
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
      has('확인 필요 안내', s.$('reimport-body').textContent, '상대방이 먼저 고친 고객사만 확인이 필요하고, 나머지는 저장됩니다'); }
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
      same('불러오기 실패 - 이전 자료로 표시 중', [n.status(), n.data.customers.length, n.dots().length > 0], ['이전 자료로 표시 중', 5, true]);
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
    order.forEach(([k, off, text], i) => { same('우선순위 ' + text, show(now), [text].concat(now.login && k !== 'login' ? ['로그인 필요'] : [], now.oldData && k !== 'oldData' ? ['이전 자료로 표시 중'] : [], ['저장 대기 5건']).join(' · ')); now[k] = off; });
    same('저장 대기', show(now), '저장 대기 5건'); now.waiting = 0; now.leftBehind = 0; same('다른 계정', show(now), '다른 계정의 저장 대기 6건'); now.otherAccount = 0; same('알릴 것 없음', show(now), '');
    s.run(`onQueueState(${js(Object.assign({}, zero, { reload: true }))})`); s.tap('tapSaveStatus()'); same('새로고침 필요를 누르면 새로 고침', s.reloads, 1);
    s.run(`onQueueState(${js(Object.assign({}, zero, { waiting: 1 }))})`); s.tap('tapSaveStatus()'); same('나머지는 누르면 아무 일도 없음', [s.reloads, s.open('auth-screen')], [1, false]); s.run('onQueueState(saveQueue.state())');
    const say = async (name, other, act, part) => { const x = await ready(); x.W.other(other); await act(x.s, x.W); await x.W.run(9000); same(name + ' - 안내 하나', x.s.toasts.filter(t => t.includes(part)).length, 1); };
    const record = id => async (x) => { x.run(`openSheet('daily-sheet', '${id}', '더미', 'a${id.slice(1)}')`); x.run("selectLogType('call')"); x.set('daily-memo', '알림'); x.run('submitDailyLog()'); };
    await say('휴지통 고객사에 이력', trashIt('c1'), record('c1'), '휴지통에 있는 고객사에 컨택 이력을 저장했습니다');
    await say('합쳐진 고객사에 저장', mergeIt('c2', 'c3'), record('c2'), '합쳐진 고객사에 저장했습니다');
    await say('상대가 수정한 고객사 삭제', setMemo('c2', '상대'), async x => { x.run("deleteCustomer('c2')"); }, '상대방이 수정한 내용이 있습니다');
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
    same('서버를 부르는 곳', [...code.matchAll(/(?:postSheet|callSheet)\(([^,)]*)/g)].map(m => m[1]), ["'load'", "'ping'", 'action', 'action', 'action', 'action', "'directions'"]);
    scripts.forEach((s, i) => { let e = null; try { new vm.Script(s); } catch (x) { e = x.message; } check('문법 ' + (i + 1), !e, e); });
    same('자료를 기기 저장소에 직접 쓰지 않음', OLD_KEYS.filter(k => new RegExp("setItem\\((?:'" + k + "')").test(code)).concat([...code.matchAll(/setItem\((\w+)/g)].map(m => m[1]).filter(n => ['STORAGE_KEY', 'CAT_KEY', 'ROUTE_HIST_KEY', 'TRASH_KEY', 'MANUAL_FOLDER_KEY'].includes(n))), []);
    // 화면에서 부르는 함수가 모두 있는지 봅니다.
    const { s } = await ready(); const names = new Set(); s.doc.all().forEach(n => Object.keys(n.attrs).filter(k => /^on/.test(k)).forEach(k => { for (const m of n.attrs[k].matchAll(/(?<![.\w])([a-zA-Z_]\w*)\(/g)) names.add(m[1]); }));
    same('태그가 부르는 함수가 모두 있음', [...names].filter(n => n !== 'if' && s.run(`typeof ${n}`) !== 'function'), []);
    same('뒤로가기 목록의 창이 모두 있음', s.run('SCREEN_LAYERS.map(l => l.id)').filter(id => !s.doc.getElementById(id)), []);
  },
  '15. 확인 필요 - 항목마다 선택': async () => {
    const { W, s } = await ready(); await openEdit(W, s, 'c1');
    W.other((d, i, c) => { Object.assign(c('c1'), { memo: '상대 메모', category: 'k2', owner: '다른 담당' }); });
    s.set('f-memo', '내 메모'); s.set('f-category', 'cuc'); s.set('f-owner', '정열'); const at = W.clock.t; s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()');
    s.tap('tapSaveStatus()'); await W.run(100);
    same('창이 열림', [s.open('asks-sheet'), cards(s).length], [true, 1]);
    same('두 값이 나란히 보임', askRows(s).sort(), [['고객사 · 메모', '상대방 수정 내용: 상대 메모', '내 수정 내용: 내 메모'], ['고객사 · 분류', '상대방 수정 내용: 분류2', '내 수정 내용: 미분류'], ['고객사 · 소유자', '상대방 수정 내용: 다른 담당', '내 수정 내용: 정열']]);
    has('고객사명', askText(s), '더미1'); has('저장을 실행한 시각', askText(s), '저장 실행 ' + stamp(at));
    same('처음에는 선택이 없음', picked(s), [[null, null, null]]);
    const order = askRows(s).map(r => r[0]);
    order.forEach((name, i) => choose(s, 0, i, name === '고객사 · 메모' ? 'theirs' : 'mine'));
    same('선택한 것이 표시됨', picked(s), [order.map(n => n === '고객사 · 메모' ? 'theirs' : 'mine')]);
    s.tap('confirmAsks()'); same('확인하면 창이 닫힘', [s.open('asks-sheet'), last(s)], [false, '선택한 내용을 반영했습니다']); await W.run(3000);
    const c = onServer(W, 'c1'); same('선택한 대로 저장', [c.memo, c.category, c.owner, s.state().waiting, s.status()], ['상대 메모', 'cuc', '정열', 0, '']);
  },
  '15-1. 확인 필요 - 물음이 둘': async () => {
    const two = async () => { const x = await ready(); x.W.other(setMemo('c1', '상대1')); x.W.other(setMemo('c2', '상대2')); await saveMemo(x.W, x.s, 'c1', '나1'); await saveMemo(x.W, x.s, 'c2', '나2'); x.s.tap('tapSaveStatus()'); await x.W.run(100); return x; };
    const memos = W => [onServer(W, 'c1').memo, onServer(W, 'c2').memo];
    { const { W, s } = await two(); same('물음 둘', cards(s).length, 2); choose(s, 0, 0, 'theirs'); choose(s, 1, 0, 'mine'); s.tap('confirmAsks()'); await W.run(3000);
      same('한 번에 확인', [memos(W), s.open('asks-sheet'), s.state().waiting], [['상대1', '나2'], false, 0]); }
    { const { W, s } = await two(); choose(s, 1, 0, 'mine'); s.tap('confirmAsks()'); has('선택하지 않은 항목 안내', last(s), '선택하지 않은 항목이 있습니다'); await W.run(3000);
      same('선택한 것만 저장', [memos(W), s.open('asks-sheet'), cards(s).length, s.state().asking], [['상대1', '나2'], true, 1, 1]); }
    { const { W, s } = await two(), n = applies(W).length; s.tap('confirmAsks()'); await W.run(3000);
      same('선택 없이 확인', [applies(W).length, memos(W), cards(s).length, s.toasts.includes('선택하지 않은 항목이 있습니다'), s.toasts.includes('선택한 내용을 반영했습니다')], [n, ['상대1', '상대2'], 2, true, false]); }
    { const { W, s } = await two(), n = applies(W).length; choose(s, 0, 0, 'mine'); s.tap("closeSheet('asks-sheet')"); await W.run(3000);
      same('닫아도 남음', [s.open('asks-sheet'), s.state().asking, applies(W).length], [false, 2, n]); s.tap('tapSaveStatus()'); same('다시 열면 선택이 비어 있음', picked(s), [[null], [null]]); }
    { // 이어진 저장
      const { W, s } = await two(); s.run('closeAllSheets()'); await saveMemo(W, s, 'c1', '나1 다시'); s.tap('tapSaveStatus()');
      same('이어진 저장의 안내', [s.state().asking, cards(s).length, s.$('asks-rest').textContent], [3, 2, '함께 수정한 다른 항목 1건은 선택을 마친 뒤 이어서 처리하며, 다시 확인이 필요할 수 있습니다']); }
  },
  '15-2. 확인 필요 - 상대가 다시 수정': async () => {
    const two = async () => { const x = await ready(); x.W.other(setMemo('c1', '상대1')); x.W.other(setMemo('c2', '상대2')); await saveMemo(x.W, x.s, 'c1', '나1'); await saveMemo(x.W, x.s, 'c2', '나2'); await comeBack(x.W, x.s, 3000); x.s.tap('tapSaveStatus()'); return x; };
    { const { W, s } = await two(); choose(s, 0, 0, 'mine'); choose(s, 1, 0, 'mine'); W.other(setMemo('c1', '상대1 다시')); const n = s.state().asking; await comeBack(W, s, 3000);
      same('새 값이 보이고 그 묶음의 선택만 비워짐', [s.state().asking, askRows(s)[0][1], picked(s)], [n, '상대방 수정 내용: 상대1 다시', [[null], ['mine']]]);
      has('바뀌었다고 표시', cards(s)[0].textContent, '상대방이 다시 수정했습니다'); check('다른 묶음에는 표시하지 않음', !cards(s)[1].textContent.includes('다시 수정했습니다'));
      s.tap('confirmAsks()'); await W.run(3000); same('선택이 남은 것만 저장', [onServer(W, 'c1').memo, onServer(W, 'c2').memo], ['상대1 다시', '나2']); }
    { // 새 자료를 받아 물음이 바뀐 직후, 창을 다시 그리기 전에 확인을 누름
      const { W, s } = await two(); choose(s, 0, 0, 'mine'); W.other(setMemo('c1', '상대1 다시')); let pressed = 0;
      s.at = (kind, key, text) => { if (kind === 'write' && !pressed && key.includes('list_') && text.includes('상대1 다시')) { pressed++; s.tap('confirmAsks()'); } };
      await comeBack(W, s, 3000); s.at = () => {};
      same('묻지 않고 덮지 않음', [pressed, onServer(W, 'c1').memo, s.open('asks-sheet'), askRows(s)[0][1], picked(s)[0]], [1, '상대1 다시', true, '상대방 수정 내용: 상대1 다시', [null]]);
      check('다시 선택하라고 안내', s.toasts.some(t => t.includes('변경된 내용을 확인한 뒤 다시 선택해주세요')), s.toasts); }
    const lost = async () => {
      const { W, s } = await ready(); s.net = a => a === 'load' ? 'offline' : null; await openEdit(W, s, 'c1'); W.other(trashIt('c1')); s.set('f-memo', '내 메모'); s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()'); s.tap('tapSaveStatus()'); choose(s, 0, 0, 'mine'); s.net = null; return { W, s };
    };
    { // 상대가 고치지 않았으면 새로 조회해도 선택을 유지합니다.
      const { W, s } = await lost(); await comeBack(W, s, 40000);
      same('선택이 유지되고 안내하지 않음', [picked(s), askText(s).includes('다시 수정했습니다'), askText(s).includes('서버의 자료를 새로 조회했습니다')], [[['mine']], false, false]);
      s.tap('confirmAsks()'); await W.run(3000); same('다시 선택하지 않고 확인하면 저장', [isLive(W, 'c1'), onServer(W, 'c1').memo], [true, '내 메모']); }
    { // 물음의 내용은 같고 rev 만 달라진 때
      const { s } = await two(); choose(s, 0, 0, 'mine'); choose(s, 1, 0, 'mine'); s.run("{ const asks = saveQueue.asks; saveQueue.asks = () => asks().map((a, i) => i ? a : Object.assign({}, a, { rev: a.rev + '-다시' })); } renderAsks()");
      same('rev 만 다름 - 선택을 비우고 새로 조회했다고 안내', [picked(s), cards(s).map(c => c.textContent.includes(s.run('ASK_RESET_TEXT'))), askText(s).includes('다시 수정했습니다')], [[[null], ['mine']], [true, false], false]); }
    { // 같은 물음에서 상대가 복원하고 고친 뒤 다시 휴지통으로 이동
      const { W, s } = await lost(); W.other((d, i, c) => { const x = c('c1'); d.trash = d.trash.filter(y => y !== x); delete x.deletedAt; d.customers.push(x); }); W.other(setMemo('c1', '상대 새 메모')); W.other(trashIt('c1')); const n = applies(W).length, memo = () => s.run('saveQueue.asks()')[0].items[0].currentRow.memo, before = memo(); await comeBack(W, s, 40000);
      same('상대가 고치고 다시 이동 - 물음이 새 값으로 바뀌고 알림', [before, memo(), askText(s).includes('상대방이 다시 수정했습니다')], ['메모1', '상대 새 메모', true]); same('상대가 고치고 다시 이동 - 선택이 비워짐', [cards(s).length, picked(s).flat().filter(Boolean)], [1, []]);
      s.tap('confirmAsks()'); await W.run(3000); same('상대가 고치고 다시 이동 - 묻지 않고 덮지 않음', [inTrash(W, 'c1'), onServer(W, 'c1').memo, applies(W).length, s.state().asking], [true, '상대 새 메모', n, 1]); }
    { // 서버에서만 바뀐 때에는 서버가 다시 어긋남을 알림
      const { W, s } = await two(); choose(s, 0, 0, 'mine'); W.other(setMemo('c1', '상대1 다시')); s.tap('confirmAsks()'); await W.run(3000);
      same('상대의 새 값을 덮지 않고 다시 물음', [onServer(W, 'c1').memo, s.state().asking, askRows(s)[0][1], picked(s)[0]], ['상대1 다시', 2, '상대방 수정 내용: 상대1 다시', [null]]); }
  },
  '15-3. 확인 필요 - 휴지통으로 이동한 고객사': async () => {
    const make = async () => { const x = await ready(); await openEdit(x.W, x.s, 'c1'); x.W.other(trashIt('c1')); x.s.set('f-memo', '내 메모'); setAddr(x.s, 0, 'contact-phone', '010-3333-3333'); x.s.tap('submitForm()'); await x.W.run(3000); x.s.run('closeAllSheets()'); await comeBack(x.W, x.s, 3000); x.s.tap('tapSaveStatus()'); await x.W.run(100); return x; };
    for (const how of ['theirs', 'mine']) {
      const { W, s } = await make(), before = onServer(W, 'c1'); let seen = '', n = 0;
      has(how + ' - 설명', askText(s), '상대방이 휴지통으로 이동한 고객사입니다.'); has(how + ' - 삭제된다는 안내', askText(s), '「저장하지 않음」을 선택하면 입력한 내용이 삭제됩니다.');
      while (s.state().asking && n++ < 4) { if (!s.open('asks-sheet')) s.tap('tapSaveStatus()'); seen += askText(s); cards(s).forEach((c, i) => choose(s, i, 0, how)); s.tap('confirmAsks()'); await W.run(3000); }
      const c = onServer(W, 'c1');
      check(how + ' - 입력한 내용이 선택 전에 보임', seen.includes('메모: 내 메모') && (how === 'mine' || seen.includes('010-3333-3333')), seen);
      if (how === 'theirs') same('저장하지 않음', [isLive(W, 'c1'), c, s.state().waiting, s.state().failed], [false, before, 0, 0]);
      else same('복원하고 저장', [isLive(W, 'c1'), c.memo, c.addresses[0].contactPhone, s.state().waiting], [true, '내 메모', '010-3333-3333', 0]);
    }
  },
  '15-3-1. 확인 필요 - 휴지통 고객사의 주소 삭제 · 병합 · 분리': async () => {
    const cases = [
      ['주소 삭제', 'c1', async (s, W) => { await openEdit(W, s, 'c1'); rowOf(s, 1).querySelector('.remove-btn').click(); W.other(trashIt('c1')); s.tap('submitForm()'); }, ['삭제하려는 내용', '더미로 b1', '010-1111-1111'], d => [ids(d.customers).includes('c1'), ids((d.customers.find(c => c.id === 'c1') || { addresses: [] }).addresses)], [true, ['a1']]],
      ['병합', 'c2', async (s, W) => { pick(s, 'c1', 'c2'); s.run('openMergeConfirm()'); W.other(trashIt('c2')); s.run('confirmMergeCustomers()'); }, ['합쳐질 고객사: 더미1'], d => [ids(d.customers).includes('c2'), ids(d.trash).includes('c2'), ids(d.customers.find(c => c.id === 'c1').addresses)], [false, false, ['a1', 'b1', 'a2', 'b2']]],
      ['주소 분리', 'c1', async (s, W) => { W.other(trashIt('c1')); s.run("splitAddress('c1', 'b1')"); }, ['추가하려는 내용', '고객사명: 더미1'], d => byName(d, '더미1').map(c => ids(c.addresses)).sort(), [['a1'], ['b1']]]
    ];
    for (const [name, id, act, parts, see, want] of cases) for (const how of ['theirs', 'mine']) {
      const { W, s } = await ready(); await act(s, W); await W.run(3000); s.run('closeAllSheets()'); const before = W.load();
      s.tap('tapSaveStatus()'); parts.forEach(p => has(name + ' - 실행한 내용', askText(s), p)); check(name + ' - 빈 값으로만 보이지 않음', !/(주소|병합|합쳐질 고객사|담당자 연락처): \(값 없음\)/.test(askText(s)), askText(s));
      for (let n = 0; s.state().asking && n < 4; n++) { if (!s.open('asks-sheet')) s.tap('tapSaveStatus()'); cards(s).forEach((c, i) => c.querySelectorAll('.ask-item').forEach((x, k) => choose(s, i, k, how))); s.tap('confirmAsks()'); await W.run(4000); }
      const d = W.load();
      if (how === 'theirs') check(name + ' - 저장하지 않음', sameData(d, before) && !s.state().waiting && d.trash.some(c => c.id === id), [d, s.state()]);
      else same(name + ' - 복원하고 저장', [see(d), s.state().waiting], [want, 0]);
    }
  },
  '15-4. 확인 필요 - 삭제 · 병합 · 영구 삭제': async () => {
    const cases = [
      ['주소', async (s, W) => { await openEdit(W, s, 'c1'); rowOf(s, 1).querySelector('.remove-btn').click(); W.other((d, i, c) => { Object.assign(c('c1').addresses[1], { detail: '상대 9층', contactPhone: '010-4444-4444' }); }); s.tap('submitForm()'); }, ['더미1', '삭제하려는 주소를 상대방이 수정했습니다.', '상세주소: 상대 9층', '담당자 연락처: 010-4444-4444', '삭제하지 않음'], d => ids(d.customers.find(c => c.id === 'c1').addresses).includes('b1')],
      ['분류', async (s, W) => { s.run("openSheet('category-sheet')"); s.run('removeCategory(1)'); W.other(d => { d.categories.find(k => k.id === 'k2').name = '상대 분류'; }); s.tap('saveCategories()'); }, ['삭제하려는 분류를 상대방이 수정했습니다.', '상대 분류'], d => d.categories.some(k => k.id === 'k2')],
      ['폴더', async (s, W) => { W.other(d => { d.manualFolders.find(f => f.id === 'f2').name = '상대 폴더'; }); s.run("dissolveManualFolder('f2')"); s.tap('genericConfirmOk()'); }, ['삭제하려는 폴더를 상대방이 수정했습니다.', '상대 폴더'], d => d.manualFolders.some(f => f.id === 'f2')],
      ['병합', async (s, W) => { const k = s.run("newId('c')"); pick(s, 'c1', 'c2'); s.run('openMergeConfirm()'); W.other((d, i, c) => { d.categories.push({ id: k, name: '상대의 새 분류', color: '#333333' }); Object.assign(c('c2'), { memo: '상대 메모', category: k }); }); s.net = a => a === 'load' ? 'offline' : null; s.run('confirmMergeCustomers()'); s.newId = k; }, ['병합하려는 고객사를 상대방이 수정했습니다.', '메모: 상대 메모', '분류: (이름을 확인할 수 없음)', '합쳐질 고객사: 더미1'], d => d.customers.some(c => c.id === 'c2')]
    ];
    for (const [name, act, parts, kept] of cases) for (const how of ['theirs', 'mine']) {
      const { W, s } = await ready(); await act(s, W); await W.run(3000); s.run('closeAllSheets()'); s.tap('tapSaveStatus()'); await W.run(100);
      parts.forEach(p => has(name + ' - 표시', askText(s), p)); check(name + ' - 번호가 보이지 않음', !s.newId || !askText(s).includes(s.newId), askText(s));
      if (s.newId) { s.net = null; await comeBack(W, s, 40000); check(name + ' - 조회만으로 다시 수정했다고 하지 않음', !askText(s).includes('다시 수정했습니다'), askText(s)); s.back(); await W.run(3000); s.tap('tapSaveStatus()'); has(name + ' - 조회한 뒤 다시 열면 이름이 보임', askText(s), '분류: 상대의 새 분류'); }
      choose(s, 0, 0, how); s.tap('confirmAsks()'); await W.run(4000);
      same(name + ' - ' + how, [kept(W.load()), s.state().waiting, s.open('asks-sheet')], [how === 'theirs', 0, false]);
    }
    for (const how of ['theirs', 'mine']) {
      const { W, s } = await ready(); s.run("openSheet('trash-sheet')"); W.other((d, i, c) => { const x = c('c8'); d.trash = []; delete x.deletedAt; d.customers.push(x); }); W.other(setMemo('c8', '상대 메모')); W.other(trashIt('c8'));
      s.net = a => a === 'load' ? 'offline' : null; s.run("permanentlyDeleteFromTrash('c8')"); await W.run(3000); s.run('closeAllSheets()'); s.tap('tapSaveStatus()');
      const n = applies(W).length; choose(s, 0, 0, how); s.tap('confirmAsks()'); await W.run(500);
      same('영구 삭제 - 조회 전에는 선택할 수 없음', [askText(s).includes('서버의 자료를 조회한 뒤 선택할 수 있습니다'), picked(s), applies(W).length, last(s)], [true, [[null]], n, '서버의 자료를 조회한 뒤 선택할 수 있습니다']);
      s.net = null; s.emit('online'); await comeBack(W, s, 40000);
      ['영구 삭제하려는 고객사의 내용이 변경되었습니다.', '고객사명: 더미8', '메모: 상대 메모', '더미로 a8', '더미로 b8', '담당자: 담당a8', '연락처: 010-1111-1111', '2026-12-01 전화 · 이력l8', '이력m8', '영구 삭제한 고객사는 복원할 수 없습니다.'].forEach(p => has('영구 삭제 - 조회 뒤 표시', askText(s), p));
      check('영구 삭제 - 상대가 다시 수정했다고 하지 않음', !askText(s).includes('다시 수정했습니다'), askText(s));
      choose(s, 0, 0, how); s.tap('confirmAsks()'); await W.run(4000);
      same('영구 삭제 - ' + how, [inTrash(W, 'c8'), s.state().waiting], [how === 'theirs', 0]);
    }
  },
  '15-5. 확인 필요 - 이미 저장된 내용': async () => {
    const { W, s } = await ready(); let n = 0; s.net = a => a === 'apply' && !n++ ? 'late' : null;
    await openEdit(W, s, 'c1'); s.set('f-memo', 'A'); s.tap('submitForm()'); await W.run(100); W.other(setMemo('c1', '상대')); await W.run(60000); s.run('closeAllSheets()');
    W.other(setMemo('c1', '메모1')); W.deliver(); same('늦게 도착한 요청이 저장됨', onServer(W, 'c1').memo, 'A');
    s.tap('tapSaveStatus()'); choose(s, 0, 0, 'theirs'); s.tap('confirmAsks()'); await W.run(9000);
    same('문구', [s.toasts.includes('저장하지 않기로 선택했으나 내 수정 내용이 이미 저장되어 있었습니다'), s.state().waiting], [true, 0]);
  },
  '16. 상태 표시 누르기': async () => {
    const opened = s => ['asks-sheet', 'failed-sheet', 'auth-screen'].filter(id => s.open(id));
    const ask = async (more) => { const x = await ready(); x.W.other(setMemo('c1', '상대')); await saveMemo(x.W, x.s, 'c1', '나'); return x; };
    { const { W, D, s } = await ask(); s.die(); const n = screen(D, { net: offline }); await W.run(3000); has('이전 자료로 표시 중이 앞에 있음', n.status(), '이전 자료로 표시 중'); n.tap('tapSaveStatus()'); same('이전 자료 · 확인 필요', opened(n), ['asks-sheet']); }
    { const { W, s } = await ask(); await tooLong(W, s, 'c2'); same('둘 다 있음', [s.state().asking, s.state().failed], [1, 1]); s.tap('tapSaveStatus()'); same('확인 필요 · 저장하지 못한 내용', opened(s), ['asks-sheet']); }
    { const { W, s } = await ready(); await tooLong(W, s, 'c2'); s.tap('tapSaveStatus()'); same('저장하지 못한 내용만', opened(s), ['failed-sheet']); }
    { const { W, s } = await ready(); s.net = offline; await saveMemo(W, s, 'c1', '대기'); has('저장 대기만 있음', s.status(), '저장 대기 1건'); s.tap('tapSaveStatus()'); same('저장 대기만', opened(s), []); }
    { const { W, s } = await ask(); s.login = null; await W.run(3600 * 1000); s.emit('online'); await comeBack(W, s, 60000); has('로그인 필요가 앞에 있음', s.status(), '로그인 필요'); s.tap('tapSaveStatus()'); await W.run(500); same('로그인 필요 · 확인 필요', opened(s), ['auth-screen']); }
    { const { W, D, s } = await ready(); D.full = k => k.includes('failed_'); s.net = a => a === 'apply' ? { reply: { ok: false, outcome: 'reject', error: 'invalid-content' } } : null; await saveMemo(W, s, 'c1', '거부'); await saveMemo(W, s, 'c1', '이어진 수정');
      same('이어진 저장만 있음', [s.state().asking, s.run('saveQueue.asks().length')], [1, 0]); s.tap('tapSaveStatus()'); same('물음이 없으면 열지 않음', opened(s), []); }
  },
  '17. 저장하지 못한 내용 창': async () => {
    const { W, D, s } = await ready(), long = '가'.repeat(50000) + '끝'; const F = SQ.PREFIX + 'failed_';
    await openEdit(W, s, 'c1'); W.other(dropAddr('c1', 'a1')); setAddr(s, 0, 'detail', '9층'); const at1 = W.clock.t; s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()'); await W.run(60000);
    const at2 = await tooLong(W, s, 'c2', long); s.die();
    const one = JSON.parse(D.map.get(D.keys('failed_')[0]));
    D.map.set(F + 'other', js(Object.assign({}, one, { id: 'other', account: 'user2@example.com', savedAt: at1 - 60000, at: at1 - 60000 })));
    D.map.set(F + 'broken', '{"form":1,"깨진 기록"'); D.map.set(SQ.PREFIX + 'list_w_old', '{"form":1,"q":[{"id":"깨진 목록"');
    const n = screen(D); await W.run(20000); n.tap('tapSaveStatus()');
    const t = cards(n).map(c => c.textContent); same('건수', [n.open('failed-sheet'), t.length, n.state().failed], [true, 5, 5]);
    has('최근 것부터 - 깨진 목록', t[0], '깨진 목록'); has('깨진 목록의 사유', t[0], '사유: 기기에 기록된 내용을 읽을 수 없음');
    ['더미2', stamp(at2), '사유: 한 칸에 저장할 수 있는 글자 수(5만 자)를 넘음', '고객사 · 메모: ' + '가'.repeat(200) + '… (전체 50001자)'].forEach(p => has('긴 메모', t[1], p)); check('긴 값을 모두 표시하지 않음', t[1].length < 600, t[1].length);
    ['더미1', stamp(at1), '사유: 상대방이 삭제한 항목', '주소 · 상세주소: 9층'].forEach(p => has('삭제된 주소의 수정', t[2], p)); check('지금 계정은 표시하지 않음', !t[2].includes('user1@example.com'));
    has('다른 계정의 기록', t[3], '입력 계정 user2@example.com');
    has('깨진 기록', t[4], '{"form":1,"깨진 기록"'); check('시각이 0 이면 표시하지 않음', !/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t[4]), t[4]);
    n.clipboard = 'ok'; press(n, cards(n)[1], '내용 복사'); await W.run(100); check('복사는 전체', n.copied.includes('더미2') && n.copied.includes('고객사 · 메모: ' + long), n.copied && n.copied.length); same('복사 안내', last(n), '내용을 복사했습니다');
    press(n, cards(n)[0], '내용 복사'); await W.run(100); same('읽을 수 없는 기록의 복사', n.copied, '{"form":1,"q":[{"id":"깨진 목록"');
    n.run("closeAllSheets(); openSheet('settings-sheet')"); same('설정의 건수', n.$('failed-count-desc').textContent, '삭제 전까지 이 기기에 보관 · 5건');
    n.tap("openSheet('failed-sheet')", 'settings-sheet'); same('설정에서 엶', [n.open('failed-sheet'), cards(n).length], [true, 5]);
  },
  '17-1. 저장하지 못한 내용의 삭제와 복사': async () => {
    const { W, s } = await ready(); await tooLong(W, s, 'c1'); await tooLong(W, s, 'c2'); s.tap('tapSaveStatus()'); same('두 건', cards(s).length, 2); const first = cards(s)[0].textContent;
    press(s, cards(s)[1], '삭제'); same('확인받음', [s.open('generic-confirm-popup'), s.$('generic-confirm-message').textContent.includes('되돌릴 수 없습니다')], [true, true]);
    s.tap('genericConfirmCancel()'); same('취소하면 남음', [cards(s).length, s.state().failed], [2, 2]);
    press(s, cards(s)[1], '삭제'); s.tap('genericConfirmOk()'); same('그 건만 없어짐', [cards(s).map(c => c.textContent), s.state().failed, last(s)], [[first], 1, '삭제되었습니다']);
    press(s, cards(s)[0], '내용 복사'); await W.run(100); check('복사 기능이 전혀 없으면 실패를 알림', last(s).includes('복사하지 못했습니다') && s.copied === null, [last(s), s.copied]);
    s.execCopy = true; press(s, cards(s)[0], '내용 복사'); await W.run(100); same('이전 방식으로 복사', [last(s), s.copied.includes('더미2'), s.doc.querySelectorAll('.copy-area').length], ['내용을 복사했습니다', true, 0]);
    s.copied = null; s.clipboard = 'fail'; press(s, cards(s)[0], '내용 복사'); await W.run(100); check('실패하면 이전 방식', s.copied && s.copied.includes('더미2'), s.copied);
    s.copied = null; s.execCopy = false; press(s, cards(s)[0], '내용 복사'); await W.run(100); check('둘 다 실패하면 알림', last(s).includes('복사하지 못했습니다'), last(s));
    s.run('saveQueue.removeFailed = () => false'); press(s, cards(s)[0], '삭제'); s.tap('genericConfirmOk()'); same('삭제하지 못하면 알림', [last(s), cards(s).length], ['삭제하지 못했습니다', 1]);
    const e = await ready(); e.s.run("openSheet('failed-sheet')"); has('없을 때', e.s.$('failed-list').textContent, '저장하지 못한 내용이 없습니다');
  },
  '17-2. 저장하지 못한 내용과 건너뛴 항목': async () => {
    const make = async mixed => { const x = await ready(), file = exported(x.s); x.W.other(trashIt('c2')); x.W.other(purgeIt('c2')); await comeBack(x.W, x.s, 3000); if (mixed) await tooLong(x.W, x.s, 'c1'); await importFile(x.W, x.s, file); return x; };
    { const { W, s } = await make(false); check('건너뛴 항목 창', skippedRows(s) !== null); s.back(); await W.run(3000); same('뒤로가기로 닫으면 남고 다시 뜨지 않음', [skippedRows(s), s.state().failed], [null, 1]);
      s.tap('tapSaveStatus()'); same('목록에 나오지 않음', [s.open('failed-sheet'), cards(s).length, s.$('failed-skipped-text').textContent, s.$('failed-skipped').style.display], [true, 0, '가져오기에서 건너뛴 항목 1건', 'flex']);
      s.tap('openSkippedFromFailed()'); same('보기로 열림', [s.open('failed-sheet'), skippedRows(s)], [false, ['더미2 | 고객사 | 영구 삭제됨']]);
      s.tap('confirmSkippedItems()'); await W.run(1000); same('확인하면 없어짐', [s.state().failed, skippedRows(s)], [0, null]); }
    { const { W, s } = await make(true); s.back(); await W.run(1000); s.tap('tapSaveStatus()'); same('섞여 있음', [cards(s).length, s.state().failed], [1, 2]);
      press(s, cards(s)[0], '삭제'); s.tap('genericConfirmOk()'); same('삭제해도 건너뛴 항목은 남음', [cards(s).length, s.state().failed, s.$('failed-skipped').style.display], [0, 1, 'flex']); }
    { const { W, s } = await make(true); s.tap('confirmSkippedItems()'); await W.run(1000); s.tap('tapSaveStatus()'); same('건너뛴 항목을 확인해도 저장하지 못한 내용은 남음', [cards(s).length, s.state().failed, s.$('failed-skipped').style.display], [1, 1, 'none']); }
  },
  '18. 저장 대기 내용 내려받기': async () => {
    const long = '나'.repeat(50000) + '끝', { W, D, s } = await lockless(); const old = '{"form":1,"q":[{"id":"깨진 목록"';
    D.map.set(SQ.PREFIX + 'list_w_old', old); D.map.set(SQ.PREFIX + 'failed_broken', '{"깨진 기록"');
    const n = screen(D); await W.run(3000); n.tap('answerOtherWindow(true)'); await W.run(20000); n.net = offline;
    await openEdit(W, n, 'c2'); n.set('f-memo', '첫 줄\n둘째 줄'); const at = W.clock.t; n.tap('submitForm()'); await W.run(1000); n.run('closeAllSheets()'); await tooLong(W, n, 'c3', long);
    const before = [n.state(), D.map.size]; n.run("openSheet('settings-sheet')"); n.tap('downloadWaiting()', 'settings-sheet');
    has('고객 정보 안내', n.$('generic-confirm-message').textContent, '고객 정보가 들어 있습니다'); n.tap('genericConfirmCancel()'); same('취소하면 파일 없음', n.download === undefined, true);
    n.tap('downloadWaiting()', 'failed-sheet'); const now = W.clock.t; n.tap('genericConfirmOk()'); const text = n.download.text;
    same('맨 앞이 BOM 이고 이름이 맞음', [text.charCodeAt(0), n.savedAs], [0xFEFF, '저장대기내용_' + stamp(now).replace(' ', '_').replace(':', '') + '.txt']);
    ['저장 대기 2건 · 저장하지 못한 내용 2건 · 읽을 수 없는 기록 1건', '내려받은 시각: ' + stamp(now), '시각: ' + stamp(at), '계정: user1@example.com', '고객사: 더미1', '고객사: 더미2', '수정 전: 메모2', '첫 줄\r\n둘째 줄', '입력한 내용: 닫힌 창', '입력한 내용: ' + long, '사유: 한 칸에 저장할 수 있는 글자 수(5만 자)를 넘음', old, '{"깨진 기록"'].forEach(p => check('파일에 있음 - ' + p.slice(0, 40), text.includes(p), text.slice(0, 900)));
    check('순서', text.indexOf('==== 저장 대기') < text.indexOf('==== 저장하지 못한 내용') && text.indexOf('==== 저장하지 못한 내용') < text.indexOf('==== 읽을 수 없는 기록'));
    check('줄 끝이 한 가지', !/[^\r]\n/.test(text)); await W.run(100); same('건수가 그대로', [n.state().waiting, n.state().failed, n.state().leftBehind, D.map.size], [before[0].waiting, before[0].failed, before[0].leftBehind, before[1]]);
    const e = await ready(); e.s.tap('downloadWaiting()', 'settings-sheet'); same('비었으면 안내만', [last(e.s), e.s.open('generic-confirm-popup'), e.s.download === undefined], ['내려받을 내용이 없습니다', false, true]);
  },
  '19. 휴지통 더 보기': async () => {
    const d = sample(); d.trash = Array.from({ length: 450 }, (_, i) => ({ id: 't' + i, name: '지운' + i, category: 'k1', memo: '', owner: '태일', addresses: [], logs: [], deletedAt: new Date(Date.parse('2026-12-20T00:00:00Z') - i * 60000).toISOString() }));
    const { W, s } = await ready(d), rows = () => s.doc.querySelectorAll('#trash-body .contact-row').length, more = () => buttons(s.$('trash-body'), '더 보기').length;
    s.run("openSheet('trash-sheet')"); same('처음', [rows(), more()], [200, 1]); has('안내', s.$('trash-body').textContent, '전체 450건 가운데 최근 200건을 표시합니다');
    press(s, s.$('trash-body'), '더 보기'); same('한 번', [rows(), more()], [400, 1]);
    // 휴지통 목록에서 그 번호의 줄에 있는 단추를 누릅니다.
    const inRow = (id, text) => press(s, s.doc.querySelectorAll('#trash-body .contact-row').find(r => r.querySelectorAll('button').some(b => b.dataset.id === id)), text);
    inRow('t300', '복원'); await W.run(4000); same('복원', [isLive(W, 't300'), rows(), more()], [true, 400, 1]);
    inRow('t301', '−'); await W.run(4000); same('영구 삭제', [W.load().trash.length, inTrash(W, 't301'), rows()], [448, false, 400]);
    press(s, s.$('trash-body'), '더 보기'); same('두 번', [rows(), more()], [448, 0]);
    s.run("closeAllSheets(); openSheet('trash-sheet')"); same('다시 엶', rows(), 200);
    const e = await ready(d); e.s.run("openSheet('trash-sheet')"); press(e.s, e.s.$('trash-body'), '더 보기'); press(e.s, e.s.$('trash-body'), '더 보기'); same('450건 모두', [e.s.doc.querySelectorAll('#trash-body .contact-row').length, buttons(e.s.$('trash-body'), '더 보기').length], [450, 0]);
  },
  '20. 소유자 선택 칸': async () => {
    const make = async owner => { const d = sample(); d.customers[0].owner = owner; const x = await ready(d, { user: '정열' }); await openEdit(x.W, x.s, 'c1'); return x; };
    const options = s => s.$('f-owner').options.map(o => [o.value, o.textContent]), sent = W => js(applies(W).map(r => r.changes)).includes('owner'), two = [['태일', '김태일'], ['정열', '정열']];
    { const { W, s } = await make('태일'); same('선택지', [options(s), s.$('f-owner').value, s.$('f-owner-group').style.display], [two, '태일', 'block']); has('안내', s.$('f-owner-group').textContent, '소유자를 변경하면 문자발송의 발송 대상도 변경됩니다');
      s.set('f-owner', '정열'); s.tap('submitForm()'); await W.run(3000); same('바꿔 저장', [onServer(W, 'c1').owner, last(s)], ['정열', '수정되었습니다']); }
    { const { W, s } = await make('태일'); s.set('f-memo', '메모만'); same('바꾸지 않은 소유자는 저장할 내용에 넣지 않음', s.run('Object.keys(readForm(formState).changes)').join(), 'memo'); s.tap('submitForm()'); await W.run(3000); same('메모만 저장', [onServer(W, 'c1').memo, onServer(W, 'c1').owner, sent(W)], ['메모만', '태일', false]); }
    for (const [owner, name] of [['', '지정 없음'], [undefined, '지정 없음'], ['다른 담당', '다른 담당']]) { const { W, s } = await make(owner), before = onServer(W, 'c1').owner; same('다른 소유자의 선택지', [options(s), s.$('f-owner').value], [two.concat([[owner || '', name]]), owner || '']);
      s.set('f-memo', '메모만'); s.tap('submitForm()'); await W.run(3000); same('원래 값 유지', [onServer(W, 'c1').memo, onServer(W, 'c1').owner, sent(W)], ['메모만', before, false]); }
    { const { W, s } = await make('태일'); W.other((d, i, c) => { c('c1').owner = '정열'; }); s.set('f-memo', '메모만'); s.tap('submitForm()'); await W.run(3000); same('상대의 소유자 유지', [onServer(W, 'c1').memo, onServer(W, 'c1').owner, s.state().waiting], ['메모만', '정열', 0]); }
    { const { W, s } = await make('태일'); W.other((d, i, c) => { c('c1').owner = '다른 담당'; }); s.set('f-owner', '정열'); s.tap('submitForm()'); await W.run(3000); same('둘이 다르게 바꾸면 확인 필요', [onServer(W, 'c1').owner, s.state().asking], ['다른 담당', 1]); }
    { const { W, s } = await make('태일'); s.run('closeAllSheets()'); addForm(s, '새고객', '더미로 새길'); same('추가 창에는 보이지 않음', s.$('f-owner-group').style.display, 'none'); s.tap('submitForm()'); await W.run(3000); same('등록한 사람이 소유자', byName(W.load(), '새고객').map(c => c.owner), ['정열']); }
  },
  '21. 다른 창 사용 여부 확인': async () => {
    const P = 'other-window-popup', loads = (W, s) => W.count('load', s);
    const make = async pin => { const x = await lockless(); x.W.other(setMemo('c2', '상대 메모')); if (pin) { x.D.map.set('coway_pin_v1', '123456'); x.D.map.set('coway_pin_on_v1', '1'); } const n = screen(x.D); await x.W.run(3000); return { W: x.W, D: x.D, s: n }; };
    const after = (W, s) => [onServer(W, 'c1').memo, s.state().leftBehind, s.customer('c2').memo, s.open(P)];
    { const { W, s } = await make(); same('지도보다 먼저 표시', [s.open(P), s.open('other-window-backdrop'), s.run('!!map'), loads(W, s)], [true, true, false, 0]); has('건수', s.$(P).textContent, '이 기기에 저장 대기 1건이 남아 있습니다.');
      const [yes, no] = ['예', '아니요'].map(t => buttons(s.$(P), t)[0]); same('두 단추가 같은 모양', [yes.className, yes.attrs.style], [no.className, no.attrs.style]);
      no.click(); await W.run(20000); same('아니요', after(W, s), ['닫힌 창', 0, '상대 메모', false]); }
    { const { W, s } = await make(); buttons(s.$(P), '예')[0].click(); await W.run(20000); same('예', after(W, s), ['메모1', 1, '상대 메모', false]); has('건수가 남음', s.status(), '저장 대기 1건'); check('안내', s.toasts.some(t => t.includes('다른 창을 닫은 뒤 앱을 다시 실행하면')), s.toasts); }
    { const { W, s } = await make(); same('뒤로가기로 닫힘', [s.back(), s.open(P)], [true, false]); await W.run(20000); same('뒤로가기는 예와 같음', after(W, s), ['메모1', 1, '상대 메모', false]); }
    { const { W, s } = await make(); await W.run(20000); same('답하기 전', [s.open(P), loads(W, s), s.run('!!map')], [true, 0, true]); s.tap('answerOtherWindow(false)'); await W.run(5000); same('20초 뒤에 답함', after(W, s), ['닫힌 창', 0, '상대 메모', false]); check('조회됨', loads(W, s) > 0 && s.dots().length > 0); }
    { const { W, s } = await make(true); same('PIN 잠금', [s.open('lock-screen'), s.open(P)], [true, true]); s.back(); s.back(); await W.run(1000); same('잠금 화면의 뒤로가기로 답하지 않음', [s.open(P), s.open('lock-screen'), loads(W, s)], [true, true, 0]);
      '123456'.split('').concat('ok').forEach(k => s.tap(`pinInput('${k}')`)); same('잠금을 풀면 보임', [s.open('lock-screen'), s.open(P)], [false, true]); s.tap('answerOtherWindow(false)'); await W.run(5000); same('잠금을 푼 뒤 답함', after(W, s), ['닫힌 창', 0, '상대 메모', false]); }
    const { s } = await make(), z = name => Number(s.$(name).style.zIndex || new RegExp('#' + name + ' \\{[^}]*?z-index:\\s*(\\d+)').exec(html)[1]);
    check('로그인 · 사용자 선택 · 잠금 화면보다 뒤에 있음', ['auth-screen', 'user-screen', 'lock-screen'].every(n => z(n) > Number(s.$(P).style.zIndex)) && Number(s.$(P).style.zIndex) > 901, s.$(P).style.zIndex);
  },
  '21-1. 다른 창 사용 여부 - 묻지 않는 때와 계정 전환': async () => {
    const P = 'other-window-popup';
    { const W = new World(sample()), D = W.device(); D.hasLocks = false; const s = screen(D); await W.run(5000); same('목록이 없는 기기', [s.open(P), s.state().loaded], [false, true]); }
    { const { W, D, s } = await ready(); s.net = offline; await saveMemo(W, s, 'c1', '닫힌 창'); s.die(); const n = screen(D); await W.run(5000); same('잠금 기능이 있는 기기', [n.open(P), onServer(W, 'c1').memo], [false, '닫힌 창']); }
    { const { W, D } = await lockless(); const b = screen(D, { login: 'user2@example.com' }); await W.run(5000); same('다른 계정의 목록만 있음', b.open(P), false); b.net = offline; await saveMemo(W, b, 'c2', '둘째 계정'); b.die();
      const s = screen(D); await W.run(3000); same('물음', s.open(P), true); s.signIn('user2@example.com'); await W.run(3000);
      same('계정이 바뀌어도 창은 하나', [s.open(P), s.doc.querySelectorAll('#' + P).length, W.count('load', s)], [true, 1, 0]);
      s.tap('answerOtherWindow(true)'); await W.run(3000); same('새 계정의 저장 대기로 한 번 더 물음', s.open(P), true); has('새 계정의 건수', s.$('other-window-count').textContent, '1건');
      s.tap('answerOtherWindow(false)'); await W.run(20000); same('답하면 진행', [s.open(P), s.state().loaded, onServer(W, 'c2').memo, onServer(W, 'c1').memo], [false, true, '둘째 계정', '메모1']); }
    { const { W, D } = await lockless(); const s = screen(D); await W.run(3000); same('함께 부르면 같은 답', s.run('askOtherWindow() === askOtherWindow()'), true); s.tap('answerOtherWindow(false)'); await W.run(5000); same('답은 한 번', [s.open(P), onServer(W, 'c1').memo], [false, '닫힌 창']); }
  },
  '22. 창이 열려 있는 동안 새 자료': async () => {
    for (const id of ['asks-sheet', 'failed-sheet']) {
      const { W, s } = await ready(); if (id === 'asks-sheet') { W.other(setMemo('c1', '상대')); await saveMemo(W, s, 'c1', '나'); } else await tooLong(W, s, 'c1'); await W.run(3000);
      const count = () => [s.state().asking, s.state().failed], before = count(); s.tap('tapSaveStatus()'); same(id + ' - 열림', s.open(id), true);
      W.other(setMemo('c3', '새 자료')); await comeBack(W, s, 3000); same(id + ' - 열려 있으면 바뀌지 않음', [s.customer('c3').memo, s.open(id)], ['메모3', true]);
      s.back(); same(id + ' - 뒤로가기로 닫힘', [s.open(id), count()], [false, before]); await W.run(3000); same(id + ' - 닫으면 바뀜', s.customer('c3').memo, '새 자료');
      s.run("openSheet('settings-sheet')"); s.run(`openSheet('${id}')`); s.back(); same(id + ' - 그 창만 닫힘', [s.open(id), s.open('settings-sheet')], [false, true]);
    }
  },
  '23. 글자 그대로 표시': async () => {
    const odd = '<b>굵게</b> "큰" \'작은\' &amp;', d = sample(); d.customers[0].name = '이름' + odd; d.categories[1].name = '분류' + odd;
    const { W, D, s } = await ready(d); await openEdit(W, s, 'c1'); W.other((x, i, c) => { c('c1').memo = '상대' + odd; c('c1').category = 'k2'; }); s.set('f-memo', '나' + odd); s.set('f-category', 'cuc'); s.tap('submitForm()'); await W.run(3000); s.run('closeAllSheets()');
    s.tap('tapSaveStatus()'); ['이름' + odd, '상대' + odd, '나' + odd, '분류' + odd].forEach(p => has('확인 필요', askText(s), p)); same('확인 필요 - 태그가 생기지 않음', s.$('asks-sheet').querySelectorAll('b').length, 0); s.back();
    D.map.set(SQ.PREFIX + 'failed_x', '{깨진' + odd); await openEdit(W, s, 'c1'); s.set('f-memo', odd + '가'.repeat(50001)); s.tap('submitForm()'); await W.run(3000); s.run("closeAllSheets(); openSheet('failed-sheet')");
    const t = s.$('failed-list').textContent; ['이름' + odd, '메모: ' + odd, '{깨진' + odd].forEach(p => has('저장하지 못한 내용', t, p)); same('저장하지 못한 내용 - 태그가 생기지 않음', s.$('failed-sheet').querySelectorAll('b').length, 0);
    s.tap('downloadWaiting()', 'failed-sheet'); s.tap('genericConfirmOk()'); ['이름' + odd, '나' + odd, '{깨진' + odd].forEach(p => has('내려받은 파일', s.download.text, p));
  },
  '24. 글자 그대로 표시 - 모든 화면': async () => {
    const N = n => '이름' + n + ODD, when = v => '2026-' + v, box = (s, id) => s.$(id);
    const make = async () => {
      const a = (id, more) => addr(id, Object.assign({ label: '구분' + id + ODD, address: '주소' + id + ODD, detail: '상세' + id + ODD, contactName: '담당' + id + ODD, contactPhone: '010-1111-1111' + ODD }, more));
      const l = (id, type, date, more) => log(id, Object.assign({ type, date, memo: '이력' + id + ODD }, more));
      const c = (n, more) => customer(n, Object.assign({ name: N(n), memo: '메모' + n + ODD, addresses: [a('a' + n, { lat: 37 + n, lng: 127 + n })], logs: [] }, more));
      return ready({
        customers: [
          c(1, { addresses: [a('a1', { lat: 37.5, lng: 127.1 }), a('b1', { label: '', lat: 35.2, lng: 129 })], logs: [l('l1', 'visit', when('방문' + ODD)), l('m1', 'call', when('전화' + ODD)), l('n1', 'sms', when('메시지' + ODD))] }),
          c(2, { category: 'k2', addresses: [a('a2', { lat: 37.5, lng: 127.1 })] }),
          c(3, { name: N(3), logs: [l('l3', 'visit', when('묶음' + ODD))] }), c(4, { name: N(3), addresses: [a('a4', { label: '', lat: 41, lng: 131 })] }),
          c(5, { manualFolderId: 'f1' }), c(6, { logs: [l('l6', 'visit', '2026-11-01')] })
        ],
        categories: [{ id: 'k1', name: '분류1' + ODD, color: '#111111' }, { id: 'k2', name: '분류2' + ODD, color: '#222222' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
        manualFolders: [{ id: 'f1', name: '폴더1' + ODD }],
        routeHistory: [{ id: 'r1', label: '경로' + ODD, origin: { lat: 37.5, lng: 127.1 }, stops: [{ id: 'c1', name: '경유' + ODD }], savedAt: '2026-12-20T00:00:00.000Z' }],
        trash: [c(8, { deletedAt: '"><b>x</b>' })]
      });
    };
    // [화면, 여는 방법, 요소, 줄, 줄 수, 보여야 하는 글자]
    const K1 = '분류1' + ODD, K2 = '분류2' + ODD, list = s => { s.run("openSheet('list-sheet')"); s.run(`toggleListFolder('mfolder_f1'); toggleListFolder(${js('folder_' + encodeURIComponent(N(3)))})`); };
    const cases = [
      ['지도 범례', s => s.run('renderLegend()'), 'legend-bar', '.legend-chip', 4, { 분류: K1, '둘째 분류': K2 }],
      ['같은 주소 핀의 선택 창', s => s.run('openMergedChooser(customers.slice(0, 2).map(c => ({ c, addr: c.addresses[0] })))'), 'merged-pin-list', '.contact-row', 2, { 이름: N(1) + ' (구분a1' + ODD + ')', '둘째 이름': N(2) }],
      ['상세(주소 여러 개)', s => s.run("openDetail('c1')"), 'detail-sheet', '.log-row', 3, { 이름: N(1), 분류: K1, 메모: '메모1' + ODD, 구분: '구분a1' + ODD, 주소: '주소b1' + ODD, 상세주소: '상세a1' + ODD, 담당자: '담당b1' + ODD, 연락처: '010-1111-1111' + ODD, '이력 날짜': when('전화' + ODD), '이력 메모': '이력n1' + ODD }],
      ['상세(주소 1개)', s => s.run("openDetail('c2')"), 'detail-sheet', '.contact-stat', 3, { 이름: N(2), 분류: K2, 메모: '메모2' + ODD, 구분: '구분a2' + ODD, 주소: '주소a2' + ODD }],
      ['수정 창의 분류', async (s, W) => openEdit(W, s, 'c1'), 'f-category', 'option', 3, { 분류: K1, '둘째 분류': K2 }],
      ['오늘 기록', s => { s.run("openSheet('daily-sheet')"); s.set('daily-date-input', '2026-11-01'); s.run('renderTodayLogs()'); }, 'today-logs', '.log-row', 1, { 이름: N(6), 메모: '이력l6' + ODD }],
      ['목록', list, 'list-body', '.list-item-row', 6, { 이름: N(1), '구분과 주소': '구분a1' + ODD + ' · 주소b1' + ODD, '최근 날짜': '최근: ' + when('전화' + ODD), 분류: K2, 폴더: '폴더1' + ODD, '폴더의 고객사': N(5), '같은 이름 묶음': N(3), '묶음의 최근 날짜': '최근 컨택: ' + when('묶음' + ODD), '묶음의 구분': '구분a3' + ODD, '묶음의 주소': '주소a4' + ODD, '묶음의 분류와 담당자': K1 + ' · 담당a3' + ODD }],
      ['목록(선택 모드)', s => { list(s); s.run('listSelectMode = true; renderListBody()'); }, 'list-body', '.list-item-checkbox', 6, { 이름: N(1), 묶음: N(3) }],
      ['폴더 이동', s => { pick(s, 'c1'); s.run('openFolderPicker()'); }, 'folder-picker-list', 'button', 1, { 폴더: '폴더1' + ODD }],
      ['병합 확인', s => { pick(s, 'c1', 'c2'); s.run('openMergeConfirm()'); }, 'merged-pin-list', 'input', 2, { '이름 목록': `"${N(1)}", "${N(2)}"의`, '기준 이름': `이력이 "${N(1)}" 하나로`, '분류와 이름': K1 + ' (' + N(1) + ')', '둘째 분류': K2 + ' (' + N(2) + ')' }],
      ['휴지통', s => s.run("openSheet('trash-sheet')"), 'trash-body', '.contact-row', 1, { 이름: N(8), '분류와 삭제일': K1 + ' · 삭제일: "><b>x</b>' }],
      ['검색 결과', s => { s.set('search-input', '이름'); s.run('onSearch()'); }, 'search-results', '.result-item', 8, { '주소 여러 개': N(1), 구분: '구분a1' + ODD, 주소: '주소b1' + ODD, '주소 1개': N(2), '주소 1개의 구분': '구분a2' + ODD, '주소 1개의 주소': '주소a4' + ODD }],
      ['검색 표시줄', s => { s.set('search-input', '찾기' + ODD); s.run('applyMapSearchFilter()'); }, 'map-search-chip', 'button', 1, { 검색어: '"' + ('찾기' + ODD).toLowerCase() + '" 검색' }],
      ['컨택 기록의 고객사 검색', s => { s.run("openSheet('daily-sheet')"); s.set('daily-search', '이름'); s.run('filterDailyCustomers()'); }, 'daily-search-results', '[onmousedown]', 7, { '주소 여러 개': N(1) + ' · 2개 주소', 구분: '└ 구분a1' + ODD, 주소: '└ 주소b1' + ODD, '주소 1개': N(2) }],
      ['컨택 기록의 주소 선택', s => { s.run("openSheet('daily-sheet')"); s.run("selectDailyCustomer('c1', customers[0].name, null)"); }, 'daily-address-select', 'option', 2, { 구분: '구분a1' + ODD, 주소: '주소b1' + ODD }],
      ['전체 이력(날짜순)', s => s.run("openSheet('history-sheet'); setHistorySort('date')"), 'history-body', '.log-row', 5, { 이름: N(1), 날짜: when('방문' + ODD), 메모: '이력n1' + ODD }],
      ['전체 이력(고객사순)', s => s.run("openSheet('history-sheet'); setHistorySort('customer')"), 'history-body', '.log-row', 5, { 이름: N(1) + '\n', 날짜: when('방문' + ODD), 메모: '이력n1' + ODD }],
      ['컨택 리마인드', s => s.run("openSheet('remind-sheet')"), 'remind-list', '.contact-row', 1, { 이름: N(6), 날짜: '마지막 컨택: 2026-11-01 (' }],
      ['출발지 검색', s => { s.set('origin-customer-search', '이름'); s.run('filterOriginCustomers()'); }, 'origin-customer-results', '[onmousedown]', 7, { '이름과 구분': N(1) + ' (구분a1' + ODD + ')' }],
      ['경유지 선택', s => { s.set('route-picker-search', ''); s.run('renderRoutePicker()'); }, 'route-picker-list', '.route-stop-row', 8, { '주소 1개': N(2) + ' (구분a2' + ODD + ')', '주소 여러 개': N(1) + '\n', 구분: '구분a1' + ODD + '\n' }],
      ['경유지 목록', s => s.run("addRouteStop('c1', 0, '37.5', '127.1', customers[0].name)"), 'route-stops', '.route-stop-row', 1, { 이름: N(1) }],
      ['최근 경로', s => s.run('renderRouteHistory()'), 'route-history', '.route-hist-label', 1, { 경로: '경로' + ODD }]
    ];
    for (const [name, open, id, row, count, parts] of cases) await part(name, async () => { const { W, s } = await make(); await open(s, W); await W.run(300); shown(s, name, box(s, id), row, count, parts); });
    await part('상세의 최종 날짜', async () => { const { s } = await make(); s.run("openDetail('c1')"); s.doc.querySelectorAll('#detail-body .contact-stat-value').forEach((x, i) => { const t = ['방문', '전화', '메시지'][i]; same('상세의 최종 날짜 - ' + t, x.textContent, t + ODD); }); });
    await part('리마인드의 날짜', async () => { // 형식은 맞지 않으나 날짜로 읽히는 값입니다. 괄호 안은 날짜로 읽지 않습니다.
      const { W, s } = await make(); W.other((d, i, c) => { c('c6').logs[0].date = '2026-11-01 (<b>x</b>)'; }); await comeBack(W, s, 3000); s.run("openSheet('remind-sheet')"); shown(s, '리마인드의 날짜', box(s, 'remind-list'), '.contact-row', 1, { 날짜: '마지막 컨택: 2026-11-01 (<b>x</b>) (' }); });
    await part('분류 관리', async () => { const { s } = await make(); s.run("openSheet('category-sheet')"); same('분류 관리 - 입력 칸의 이름', s.doc.querySelectorAll('.category-name-input').map(x => x.value), [K1, K2, '미분류']); shown(s, '분류 관리', box(s, 'category-list'), '.category-row', 3, {}); });
  },
  '24-1. 값이 든 단추의 동작': async () => {
    const press1 = (s, id, code, text) => { const el = s.$(id).all().find(n => (n.attrs.onclick || n.attrs.onmousedown || '').includes(code) && (!text || n.textContent.includes(text))); if (!el) throw new Error('누를 것이 없음: ' + code); return hit(s, el); };
    for (const v of ODDS) {
      const x = t => t + v, name = n => x('이름' + n), tag = '[' + v + '] ';
      const a = (id, more) => addr(x(id), Object.assign({ label: '', address: x('주소' + id), contactPhone: x('010-1111-1111') }, more));
      const c = (n, more) => customer(n, Object.assign({ id: x('c' + n), name: name(n), category: x('k1'), addresses: [a('a' + n, { lat: 30 + n, lng: 120 + n })], logs: [] }, more));
      const l = (n, a1) => log(x('l' + n), { addressId: a1 && x(a1), date: '2026-11-0' + n });
      const make = () => ready({
        customers: [c(1, { addresses: [a('a1', { lat: 31, lng: 121 }), a('b1', { lat: 35.2, lng: 129 })], logs: [l(1, 'a1')] }), c(2, { category: 'cuc', logs: [l(2)] }), c(3, { addresses: [] }), c(4), c(5, { name: name(4) }), c(6, { manualFolderId: x('f1') })],
        categories: [{ id: x('k1'), name: '분류1', color: '#111111' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }], manualFolders: [{ id: x('f1'), name: '폴더1' }],
        routeHistory: [{ id: x('r1'), label: '경로1', origin: { lat: 37.5, lng: 127.1 }, stops: [{ id: x('c2'), name: name(2), lat: 32, lng: 122 }], savedAt: '2026-12-20T00:00:00.000Z' }], trash: [c(8, { deletedAt: '2026-12-20T00:00:00.000Z' }), c(9, { deletedAt: '2026-12-19T00:00:00.000Z' })]
      });
      // [동작, 여는 방법, 누를 요소를 찾아 누름, 넘어간 값, 누른 뒤의 상태, 기대]
      const detail = (id, a1) => s => s.run(`openDetail(${js(x(id))}, null, ${js(a1 ? x(a1) : null)})`), find = q => s => { s.set('search-input', q); s.run('onSearch()'); };
      const daily = s => { s.run("openSheet('daily-sheet')"); s.set('daily-search', '이름'); s.run('filterDailyCustomers()'); }, picker = s => { s.set('route-picker-search', ''); s.run('renderRoutePicker()'); };
      const listed = s => s.run("openSheet('list-sheet')"), select = s => { listed(s); s.run(`listFolderState[${js('folder_' + encodeURIComponent(name(4)))}] = true; listSelectMode = true; renderListBody()`); };
      const title = s => s.$('detail-title').textContent, center = s => s.run('[map.center.a, map.center.b]'), checked = s => s.run('[...selectedListIds]'), stop = s => s.run('routeStops.map(r => [r.id, r.name, r.lat, r.lng])'), href = s => s.run('location.href');
      const chooser = drop => s => s.run(`openMergedChooser([{ c: customers[0], addr: Object.assign({}, customers[0].addresses[1], ${drop ? '{ id: undefined }' : '{}'}) }])`);
      const nth = (id, n, more) => s => hit(s, s.$(id).all().filter(e => e.attrs.onclick || e.attrs.onmousedown).filter(more || (() => true))[n]);
      const cases = [
        ['같은 주소 핀의 선택 창', chooser(false), nth('merged-pin-list', 0), ['openDetail', x('c1'), null, x('b1')], s => [title(s), s.run('detailSelectedAddrId')], [name(1), x('b1')]],
        ['같은 주소 핀의 선택 창(주소 번호 없음)', chooser(true), nth('merged-pin-list', 0), ['openDetail', x('c1'), null, null], s => [title(s), s.run('detailSelectedAddrId')], [name(1), null]],
        ['상세 - 주소 선택', detail('c1'), nth('detail-body', 0, e => /selectDetailAddress\((?!null)/.test(e.attrs.onclick)), ['selectDetailAddress', x('a1')], s => s.run('detailSelectedAddrId'), x('a1')],
        ['상세 - 전화', detail('c1'), s => press1(s, 'detail-body', 'callTel'), ['callTel', x('01011111111')], href, 'tel:' + x('01011111111')],
        ['상세 - 길찾기', detail('c1'), s => press1(s, 'detail-body', 'openKakaoNavi'), ['openKakaoNavi', x('주소a1')], href, 'https://map.kakao.com/?q=' + encodeURIComponent(x('주소a1'))],
        ['상세 - 주소 분리', detail('c1'), s => press1(s, 'detail-body', 'splitAddress'), ['splitAddress', x('c1'), x('a1')], (s, W) => byName(W.load(), name(1)).map(y => ids(y.addresses)).sort(), [[x('a1')], [x('b1')]].sort()],
        ['상세 - 컨택 기록', detail('c1'), s => press1(s, 'detail-body', 'openQuickLog'), ['openQuickLog', x('c1'), null], s => [s.$('daily-customer').value, s.$('daily-search').value], [x('c1'), name(1)]],
        ['상세 - 컨택 기록(주소 선택)', detail('c1', 'b1'), s => press1(s, 'detail-body', 'openQuickLog'), ['openQuickLog', x('c1'), x('b1')], s => [s.$('daily-customer').value, s.$('daily-address-select').value], [x('c1'), x('b1')]],
        ['상세 - 수정', detail('c1'), s => press1(s, 'detail-body', 'openEditSheet'), ['openEditSheet', x('c1')], s => [s.$('f-name').value, s.$('f-category').value], [name(1), x('k1')]],
        ['상세 - 지도에서 보기', detail('c1'), s => press1(s, 'detail-body', 'moveToMarker'), ['moveToMarker', x('c1'), null], s => s.open('detail-sheet'), false],
        ['상세 - 지도에서 보기(주소 선택)', detail('c1', 'b1'), s => press1(s, 'detail-body', 'moveToMarker'), ['moveToMarker', x('c1'), x('b1')], center, [35.2, 129]],
        ['상세 - 로드뷰', detail('c2'), s => press1(s, 'detail-body', 'openRoadview'), ['openRoadview', x('c2')], s => href(s).startsWith('https://map.kakao.com/link/roadview/32,122'), true],
        ['상세 - 삭제', detail('c2'), s => press1(s, 'detail-body', 'deleteCustomer'), ['deleteCustomer', x('c2')], (s, W) => [isLive(W, x('c2')), inTrash(W, x('c2'))], [false, true]],
        ['목록 - 폴더 열기', listed, s => press1(s, 'list-body', 'toggleListFolder', '폴더1'), ['toggleListFolder', x('mfolder_f1')], s => s.$('list-body').textContent.includes(name(6)), true],
        ['목록 - 폴더 열기(화살표)', listed, nth('list-body', 1, e => e.attrs.onclick.includes('toggleListFolder')), ['toggleListFolder', x('mfolder_f1')], s => s.$('list-body').textContent.includes(name(6)), true],
        ['목록 - 같은 이름 묶음', listed, nth('list-body', 2, e => e.attrs.onclick.includes('toggleListFolder')), ['toggleListFolder', 'folder_' + encodeURIComponent(name(4))], s => s.doc.querySelectorAll('#list-body .list-item-row').length, 5],
        ['목록 - 고객사 열기', listed, s => { s.run('CALLS.length = 0'); s.doc.querySelectorAll('#list-body .list-item-row')[1].click(); return calls(s)[0]; }, ['openDetail', x('c2'), 'list'], title, name(2)],
        ['목록 - 선택', select, nth('list-body', 0, e => e.attrs.onclick.includes('toggleListSelect')), ['toggleListSelect', x('c1')], checked, [x('c1')]],
        ['목록 - 묶음 안에서 선택', select, nth('list-body', 4, e => e.attrs.onclick.includes('toggleListSelect')), ['toggleListSelect', x('c5')], checked, [x('c5')]],
        ['폴더 이동 - 이름', s => { pick(s, x('c1')); s.run('openFolderPicker()'); }, nth('folder-picker-list', 0), ['assignSelectedToFolder', x('f1')], (s, W) => onServer(W, x('c1')).manualFolderId, x('f1')],
        ['폴더 이동 - 단추', s => { pick(s, x('c1')); s.run('openFolderPicker()'); }, nth('folder-picker-list', 1), ['assignSelectedToFolder', x('f1')], (s, W) => onServer(W, x('c1')).manualFolderId, x('f1')],
        ['휴지통 - 복원', s => s.run("openSheet('trash-sheet')"), s => press1(s, 'trash-body', 'restoreFromTrash'), ['restoreFromTrash', x('c8')], (s, W) => [isLive(W, x('c8')), inTrash(W, x('c9'))], [true, true]],
        ['휴지통 - 영구 삭제', s => s.run("openSheet('trash-sheet')"), s => press1(s, 'trash-body', 'permanentlyDeleteFromTrash'), ['permanentlyDeleteFromTrash', x('c8')], (s, W) => ids(W.load().trash), [x('c9')]],
        ['검색 결과 - 주소 여러 개', find('이름1'), s => press1(s, 'search-results', 'selectSearchResultAddr', x('주소b1')), ['selectSearchResultAddr', x('c1'), x('b1')], center, [35.2, 129]],
        ['검색 결과 - 주소 1개', find('이름2'), s => press1(s, 'search-results', 'selectSearchResultAddr'), ['selectSearchResultAddr', x('c2'), x('a2')], center, [32, 122]],
        ['검색 결과 - 주소 없음', find('이름3'), s => press1(s, 'search-results', 'selectSearchResultAddr'), ['selectSearchResultAddr', x('c3'), ''], s => s.$('search-input').value, ''],
        ['컨택 기록의 고객사 검색 - 주소 여러 개', daily, s => press1(s, 'daily-search-results', 'selectDailyCustomer', x('주소b1')), ['selectDailyCustomer', x('c1'), name(1), x('b1')], s => [s.$('daily-customer').value, s.$('daily-search').value, s.$('daily-address-select').value], [x('c1'), name(1), x('b1')]],
        ['컨택 기록의 고객사 검색 - 주소 1개', daily, s => press1(s, 'daily-search-results', 'selectDailyCustomer', name(2)), ['selectDailyCustomer', x('c2'), name(2), x('a2')], s => [s.$('daily-customer').value, s.$('daily-search').value], [x('c2'), name(2)]],
        ['컨택 기록의 고객사 검색 - 주소 없음', daily, s => press1(s, 'daily-search-results', 'selectDailyCustomer', name(3)), ['selectDailyCustomer', x('c3'), name(3), null], s => s.$('daily-customer').value, x('c3')],
        ['전체 이력(날짜순)', s => s.run("openSheet('history-sheet'); setHistorySort('date')"), nth('history-body', 0), ['openDetail', x('c2')], s => [title(s), s.open('history-sheet')], [name(2), false]],
        ['전체 이력(고객사순)', s => s.run("openSheet('history-sheet'); setHistorySort('customer')"), nth('history-body', 0), ['openDetail', x('c1')], s => [title(s), s.open('history-sheet')], [name(1), false]],
        ['컨택 리마인드', s => s.run("openSheet('remind-sheet')"), nth('remind-list', 1), ['openDetail', x('c2')], s => [title(s), s.open('remind-sheet')], [name(2), false]],
        ['출발지 검색', s => { s.set('origin-customer-search', '이름1'); s.run('filterOriginCustomers()'); }, nth('origin-customer-results', 1), ['selectOriginCustomer', 35.2, 129, name(1)], s => [s.run('customOrigin'), s.$('origin-customer-search').value], [{ lat: 35.2, lng: 129, label: name(1) }, name(1)]],
        ['경유지 선택 - 주소 1개', picker, s => press1(s, 'route-picker-list', 'addRouteStop', name(2)), ['addRouteStop', x('c2'), 0, '32', '122', name(2)], stop, [[x('c2'), name(2), 32, 122]]],
        ['경유지 선택 - 주소 여러 개', picker, nth('route-picker-list', 1, e => e.attrs.onclick.includes('addRouteStop')), ['addRouteStop', x('c1'), 1, '35.2', '129', name(1) + ' (주소2)'], stop, [[x('c1'), name(1) + ' (주소2)', 35.2, 129]]],
        ['최근 경로 - 불러오기', s => s.run('renderRouteHistory()'), s => press1(s, 'route-history', 'loadRouteFromHistory'), ['loadRouteFromHistory', x('r1')], stop, [[x('c2'), name(2), 32, 122]]],
        ['최근 경로 - 삭제', s => s.run('renderRouteHistory()'), s => press1(s, 'route-history', 'removeRouteHistory'), ['removeRouteHistory', x('r1')], (s, W) => W.load().routeHistory.length, 0]
      ];
      for (const [what, open, act, args, see, want] of cases) await part(tag + what, async () => {
        const { W, s } = await make(); watch(s); await open(s, W); await W.run(50); const got = act(s); await W.run(3000);
        same(tag + what + ' - 실행되지 않음', s.run('typeof HIT'), 'undefined'); same(tag + what + ' - 넘어간 값', got, args); same(tag + what + ' - 동작', see(s, W), want);
      });
      await part(tag + '밀어서 본 경로', async () => { const { s } = await make(); watch(s); s.run('renderRouteHistory()'); const el = s.doc.querySelectorAll('.route-hist-label')[0]; el.dataset.dragMoved = '1'; same(tag + '밀어서 본 경로는 불러오지 않음', [hit(s, el), el.dataset.dragMoved], [undefined, '']); });
      await part(tag + '번호를 값으로 넣는 곳', async () => {
        const { s } = await make(); s.run("openSheet('list-sheet')"); same(tag + '목록 줄의 번호', [s.doc.querySelectorAll('.list-item-row').map(r => r.dataset.cid), s.doc.querySelectorAll('.manual-folder-header').map(r => r.dataset.folderId)], [[x('c1'), x('c2'), x('c3')], [x('f1')]]);
        pick(s, x('c1'), x('c2')); s.run('openMergeConfirm()'); same(tag + '병합의 분류 번호', s.doc.querySelectorAll('#merged-pin-list input').map(i => i.value), [x('k1'), 'cuc']); });
    }
  },
  '24-2. 분류 색상': async () => {
    const COLORS = ['red"><b>x</b>', 'red;x', '', '#abc', '#A1B2C3'], WANT = ['#8b91b5', '#8b91b5', '#8b91b5', '#abc', '#A1B2C3'];
    const make = async () => ready({
      customers: COLORS.map((_, i) => customer(i + 1, { category: 'k' + i, addresses: [addr('a' + (i + 1), { lat: 31 + i, lng: 121 + i }), addr('b' + (i + 1), { lat: 41 + i, lng: 131 + i })], logs: [log('l' + (i + 1), { date: '2026-12-0' + (9 - i) })] })),
      categories: COLORS.map((color, i) => ({ id: 'k' + i, name: '분류' + i, color })).concat({ id: 'cuc', name: '미분류', color: '#9ca3af' }),
      manualFolders: [], routeHistory: [], trash: COLORS.map((_, i) => customer(i + 11, { category: 'k' + i, addresses: [], logs: [], deletedAt: '2026-12-0' + (9 - i) + 'T00:00:00.000Z' }))
    });
    const dots = (id, sel) => s => s.$(id).querySelectorAll(sel || '.legend-dot').map(d => d.style.background);
    const ownColor = el => el.style.borderColor || el.style.color || '테마 색', THEMED = COLORS.map(() => '테마 색'); // 테두리와 글자에는 분류 색을 쓰지 않습니다
    const each = f => s => COLORS.map((_, i) => f(s, i)), all = ids(COLORS.map((_, i) => ({ id: 'c' + (i + 1) })));
    const cases = [
      ['지도 범례', () => {}, s => dots('legend-bar')(s).slice(1, 6)], ['지도 범례의 테두리와 글자', () => {}, s => s.doc.querySelectorAll('#legend-bar .legend-chip').slice(1, 6).map(ownColor), THEMED],
      ['같은 주소 핀의 선택 창', s => s.run('openMergedChooser(customers.map(c => ({ c, addr: c.addresses[0] })))'), s => s.doc.querySelectorAll('#merged-pin-list .contact-row').map(r => r.children[0].style.background)],
      ['상세', () => {}, each((s, i) => { s.run(`openDetail('c${i + 1}')`); return dots('detail-sheet')(s)[0]; })], ['상세의 테두리와 글자', () => {}, each((s, i) => { s.run(`openDetail('c${i + 1}')`); return ownColor(s.doc.querySelectorAll('.customer-badge')[0]); }), THEMED],
      ['상세의 선택한 주소', () => {}, each((s, i) => { s.run(`openDetail('c${i + 1}', null, 'a${i + 1}')`); return s.$('detail-body').querySelectorAll('.addr-card').find(n => /(^| )on( |$)/.test(n.attrs.class)).style.border.replace('1px solid ', ''); })],
      ['목록', s => s.run("openSheet('list-sheet')"), dots('list-body')], ['목록의 같은 이름 묶음', s => s.run("customers.forEach(c => { c.name = '같은 이름'; }); openSheet('list-sheet'); toggleListFolder('folder_' + encodeURIComponent('같은 이름'))"), dots('list-body')],
      ['병합 확인', s => { pick(s, ...all); s.run('openMergeConfirm()'); }, dots('merged-pin-list')], ['휴지통', s => s.run("openSheet('trash-sheet')"), dots('trash-body')],
      ['검색 결과(주소 여러 개)', s => { s.set('search-input', '더미'); s.run('onSearch()'); }, dots('search-results')], ['검색 결과(주소 1개)', s => { s.run('customers.forEach(c => { c.addresses.length = 1; })'); s.set('search-input', '더미'); s.run('onSearch()'); }, dots('search-results')],
      ['분류 관리', s => s.run("openSheet('category-sheet')"), s => dots('category-list', '.color-swatch')(s).slice(0, 5)],
      ['색상 선택 창', s => s.run("openSheet('category-sheet')"), each((s, i) => { s.run(`openColorPicker({ clientX: 0, clientY: 0, stopPropagation() {} }, ${i})`); const a = s.$('cp-preview').style.background, b = s.$('cp-custom-color').value; return a === b ? a : [a, b]; })],
      ['컨택 기록의 고객사 검색', s => { s.run("openSheet('daily-sheet')"); s.set('daily-search', '더미'); s.run('filterDailyCustomers()'); }, dots('daily-search-results')],
      ['전체 이력(날짜순)', s => s.run("openSheet('history-sheet'); setHistorySort('date')"), dots('history-body')], ['전체 이력(고객사순)', s => s.run("openSheet('history-sheet'); setHistorySort('customer')"), dots('history-body')],
      ['경유지 선택(주소 여러 개)', s => { s.set('route-picker-search', ''); s.run('renderRoutePicker()'); }, dots('route-picker-list')], ['경유지 선택(주소 1개)', s => { s.run('customers.forEach(c => { c.addresses.length = 1; })'); s.set('route-picker-search', ''); s.run('renderRoutePicker()'); }, dots('route-picker-list')]
    ];
    for (const [name, open, see, want] of cases) await part(name, async () => { const { W, s } = await make(); await open(s, W); same(name, see(s), want || WANT); same(name + ' - 태그가 생기지 않음', s.doc.querySelectorAll('b').length, 0); });
    await part('이력에 같은 이름의 항목이 있음', async () => { // 자료 파일의 이력에 든 다른 항목도 저장되므로, 화면이 쓰는 이름과 같아도 고객사의 값을 덮지 않아야 합니다.
      const d = sample(); d.customers = [customer(1, { logs: [log('l1', { color: 'red"><b>x</b>', customerName: '다른 이름', customerId: 'c99' })] })]; const { s } = await ready(d); same('이력에 같은 이름의 항목이 있음 - 저장됨', s.customer('c1').logs[0].color, 'red"><b>x</b>');
      for (const sort of ['date', 'customer']) { s.run(`openSheet('history-sheet'); setHistorySort('${sort}')`); same('이력에 같은 이름의 항목이 있음 - 전체 이력 ' + sort, [dots('history-body')(s), s.$('history-body').textContent.includes('더미1'), s.$('history-body').querySelectorAll('b').length], [['#111111'], true, 0]); }
      s.run("openSheet('daily-sheet')"); s.set('daily-date-input', '2026-12-01'); s.run('renderTodayLogs()'); check('이력에 같은 이름의 항목이 있음 - 오늘 기록', s.$('today-logs').textContent.includes('더미1'), s.$('today-logs').textContent); });
    await part('핀 그림', async () => { const { s } = await make(); const fills = s.dots().map(x => x.attrs.fill);
      same('핀 그림', WANT.concat('red').map(c => fills.filter(f => f === c).length), [6, 6, 6, 2, 2, 0]); check('핀 그림 - 태그가 생기지 않음', fills.length > 0 && !fills.some(t => t.includes('<b>')), fills.find(t => t.includes('<b>'))); });
    await part('이름만 고쳐 저장', async () => { const { W, s } = await make(), before = W.load().categories.map(k => k.color); s.run("openSheet('category-sheet')"); s.doc.querySelectorAll('.category-name-input').forEach((i, n) => { if (n < 5) { i.value = '바뀐' + n; i.fire('change'); } }); s.tap('saveCategories()'); await W.run(3000);
      const d = W.load().categories; same('이름만 고쳐 저장', [d.map(k => k.name).slice(0, 5), d.map(k => k.color)], [['바뀐0', '바뀐1', '바뀐2', '바뀐3', '바뀐4'], before]); same('서버의 색상은 처음 값', before.slice(0, 2).concat(before.slice(3, 5)), COLORS.slice(0, 2).concat(COLORS.slice(3, 5))); });
    await part('색상 검사', async () => { const { s } = await make(); s.run("openSheet('category-sheet')"); s.run('openColorPicker({ clientX: 0, clientY: 0, stopPropagation() {} }, 0)');
      const typed = v => { s.run(`pendingCustomColor = null; previewCustomColor(${js(v)})`); return s.run('pendingCustomColor'); }; same('직접 입력한 색상', ['#abc', ' #A1B2C3 ', '#abcd', 'red', '#abc;x', ''].map(typed), ['#abc', '#A1B2C3', null, null, null, null]); });
  },
  '24-3. 컨택 유형': async () => {
    const TYPES = ['x"><b>', '', 'visit', 'call', 'sms'], WANT = [['미확인', 'unknown'], ['미확인', 'unknown'], ['방문', 'visit'], ['전화', 'call'], ['메시지', 'sms']], d = sample();
    d.customers = [customer(1, { logs: TYPES.map((type, i) => log('t' + i, { type, date: '2026-12-01', memo: '유형' + i })) })];
    const badges = (el, base) => el.querySelectorAll('.' + base).map(b => [b.textContent, b.attrs.class.split(/\s+/).filter(c => c !== base).join(' ').replace(/^(log-type|b)-/, '')]);
    const cases = [
      ['상세', s => s.run("openDetail('c1')"), s => badges(s.$('detail-body'), 'log-type-badge')], ['오늘 기록', s => { s.run("openSheet('daily-sheet')"); s.set('daily-date-input', '2026-12-01'); s.run('renderTodayLogs()'); }, s => badges(s.$('today-logs'), 'log-type-badge')],
      ['전체 이력(날짜순)', s => s.run("openSheet('history-sheet'); setHistorySort('date')"), s => badges(s.$('history-body'), 'log-type-badge')], ['전체 이력(고객사순)', s => s.run("openSheet('history-sheet'); setHistorySort('customer')"), s => badges(s.$('history-body'), 'log-type-badge')],
      ['내려받는 파일', s => s.run('exportHistoryPDF()'), s => badges(asPage(s, s.download.text), 'badge')]
    ];
    for (const [name, open, see] of cases) await part(name, async () => { const { W, s } = await ready(d); await open(s); const got = see(s); same(name + ' - 알 수 없는 유형', got.slice(0, 2), WANT.slice(0, 2)); same(name + ' - 방문 · 전화 · 메시지', got.slice(2), WANT.slice(2)); same(name + ' - 태그가 생기지 않음', (s.download ? asPage(s, s.download.text) : s.doc).querySelectorAll('b').length, 0); same(name + ' - 저장된 값은 그대로', onServer(W, 'c1').logs.map(l => l.type || ''), TYPES); });
    check('화면의 모양이 있음', /\.log-type-unknown \{/.test(html)); check('내려받는 파일의 모양이 있음', /\.b-unknown \{/.test(html));
  },
  '24-4. 자료 파일의 색상과 유형': async () => {
    const BAD = '색상 형식이 올바르지 않음', NO = '컨택 유형을 확인할 수 없음', cat = (d, id) => d.categories.find(k => k.id === id) || {};
    const make = async file => { const d = sample(); d.categories[1].color = 'red;x'; d.customers[1].logs[0].type = 'x"><b>'; const x = await ready(d); await chooseFile(x.W, x.s, file); const count = texts(x.s, 'import-confirm-counts').flat()[3]; x.s.tap('confirmImport()'); await x.W.run(4000); return Object.assign(x, { count, d: x.W.load() }); };
    await part('새 분류의 잘못된 색상', async () => { const { s, d, count } = await make({ categories: [{ id: 'k9', name: '새<b>분류</b>', color: 'red"><b>x</b>' }, { id: 'k8', name: '맞는 분류', color: '#abc' }, { id: 'k7', name: '색상 없음' }] }); const first = s.run('PALETTE[0]');
      same('새 분류의 잘못된 색상', [cat(d, 'k9').color, cat(d, 'k8').color, cat(d, 'k7').color], [first, '#abc', first]); same('새 분류의 잘못된 색상 - 안내', [count, skippedRows(s)], ['건너뛰는 항목 1건', ['새<b>분류</b> | 분류 색상 | ' + BAD]]); });
    await part('있는 분류의 잘못된 색상', async () => { const { s, d, count } = await make({ categories: [{ id: 'k1', name: '바뀐 분류', color: 'red;x' }, { id: 'cuc', color: '#123456' }] });
      same('있는 분류의 잘못된 색상', [cat(d, 'k1').color, cat(d, 'k1').name, cat(d, 'cuc').color], ['#111111', '바뀐 분류', '#123456']); same('있는 분류의 잘못된 색상 - 안내', [count, skippedRows(s)], ['건너뛰는 항목 1건', ['바뀐 분류 | 분류 색상 | ' + BAD]]); });
    await part('새 이력', async () => { const { s, d, count } = await make({ customers: [{ id: 'c1', memo: '파일 메모', logs: [log('n1', { type: 'x"><b>', date: '2026-12-02' }), log('n2', { type: '', date: '2026-12-03' }), log('n3', { type: 'visit' })] }] }), c = d.customers.find(x => x.id === 'c1');
      same('새 이력의 잘못된 유형과 빈 유형', [ids(c.logs), c.memo], [['l1', 'm1', 'n3'], '파일 메모']); same('새 이력 - 안내', [count, skippedRows(s)], ['건너뛰는 항목 2건', ['더미1 | 2026-12-02 컨택 이력 | ' + NO, '더미1 | 2026-12-03 컨택 이력 | ' + NO]]); });
    await part('있는 이력의 잘못된 유형', async () => { const { s, d, count } = await make({ customers: [{ id: 'c1', memo: '파일 메모', logs: [log('l1', { type: 'email', memo: '바뀐 이력' }), log('m1', { type: 'sms', memo: '맞는 이력' })] }] }), c = d.customers.find(x => x.id === 'c1');
      same('있는 이력의 잘못된 유형', [c.logs.map(l => [l.id, l.type, l.memo]), c.memo], [[['l1', 'call', '이력l1'], ['m1', 'sms', '맞는 이력']], '파일 메모']); same('있는 이력의 잘못된 유형 - 안내', [count, skippedRows(s)], ['건너뛰는 항목 1건', ['더미1 | 2026-12-01 컨택 이력 | ' + NO]]); });
    await part('유형이 없는 이력', async () => { const { s, d, count } = await make({ customers: [{ id: 'c1', logs: [{ id: 'l1', memo: '메모만' }, { id: 'm1', type: '', memo: '빈 유형' }] }] }), c = d.customers.find(x => x.id === 'c1');
      same('있는 이력에 유형이 없음', [c.logs.map(l => [l.id, l.type, l.memo, l.date]), count, skippedRows(s)], [[['l1', 'call', '메모만', '2026-12-01'], ['m1', 'call', '빈 유형', '2026-12-01']], '건너뛰는 항목 0건', null]); });
    await part('저장된 값과 같음', async () => { const { s, d, count } = await make({ customers: [{ id: 'c2', logs: [{ id: 'l2', type: 'x"><b>', memo: '메모만 다름' }] }], categories: [{ id: 'k2', name: '이름만 다름', color: 'red;x' }] }), l = d.customers.find(x => x.id === 'c2').logs[0];
      same('이미 저장된 잘못된 값과 같음', [l.type, l.memo, cat(d, 'k2').color, cat(d, 'k2').name, count, skippedRows(s)], ['x"><b>', '메모만 다름', 'red;x', '이름만 다름', '건너뛰는 항목 0건', null]); });
  },
  '24-5. 내려받는 이력 파일': async () => {
    const d = sample(); d.customers = [customer(1, { name: '이름1' + ODD, logs: [log('l1', { date: '2026-12-' + ODD, memo: '이력' + ODD })] })]; const { s } = await ready(d); s.run('exportHistoryPDF()');
    const page = asPage(s, s.download.text), cells = page.querySelectorAll('td').map(t => t.textContent);
    same('줄 수', page.querySelectorAll('tr').length, 2); has('고객사명', page.querySelectorAll('.company-name').map(x => x.textContent).join(), '이름1' + ODD + ' (1건)'); same('날짜', cells[0], '2026-12-' + ODD); same('메모', cells[3], '이력' + ODD);
    same('태그가 생기지 않음', page.querySelectorAll('b').length, 0); check('두 번 바꾸지 않음', !TWICE.test(page.textContent), page.textContent.slice(-300));
  },
  '24-6. 엑셀 미리보기': async () => {
    const N = n => '이름' + n + ODD, make = async () => {
      const d = sample(); d.manualFolders = []; d.customers = [1, 2, 3, 4, 5].map(n => customer(n, { name: N(n), memo: '메모' + n + ODD, addresses: [addr('a' + n, { label: '구분a' + n + ODD, detail: '상세' + ODD }), addr('b' + n, { label: '구분b' + n + ODD })] })); d.categories[1].name = '분류2' + ODD;
      const x = await ready(d), blank = r => { ['고객사명', '소유자', '분류', '메모', '주소구분', '주소', '상세주소', '담당자명', '담당자 전화번호', '컨택날짜', '컨택유형', '컨택메모'].forEach(k => { r[k] = ''; }); };
      const book = excel(x.s, (rows, add, of, all) => {
        rows.filter(r => r._고객사ID === 'c1').forEach(r => { r.메모 = '새 메모' + ODD; r.분류 = '분류2' + ODD; }); Object.assign(of('c1', 'a1'), { 상세주소: '새 상세' + ODD, 담당자명: '새 담당' + ODD, 컨택날짜: '날짜' + ODD, 컨택유형: '방문', 컨택메모: '새 이력' + ODD });
        rows.push(Object.assign({}, newRow({ 고객사명: '새 메모 행', 주소구분: '새 구분' + ODD, 주소: '새 주소' + ODD }), { 고객사명: N(1), 분류: '분류2' + ODD, 메모: '새 메모' + ODD, _고객사ID: 'c1', _주소ID: '', _체크섬: '' }));
        blank(of('c2', 'b2')); all['기존 고객사'] = rows.filter(r => r._고객사ID !== 'c3'); of('c4', 'a4')._체크섬 = '다름';
        all['기존 고객사'].push(Object.assign(newRow({ 고객사명: '번호 없음' + ODD, 주소: '더미로' }), { _고객사ID: '', _주소ID: '', _체크섬: '' }), Object.assign(newRow({ 고객사명: '없어진' + ODD, 주소: '더미로' }), { _고객사ID: 'c99', _주소ID: 'a99', _체크섬: '' }));
        add.push(newRow({ 고객사명: '추가' + ODD, 소유자: '담당' + ODD, 주소: '더미로 추가' }), newRow({ 고객사명: N(5), 주소: '더미로 병합' }), newRow({ 고객사명: '유형' + ODD, 주소: '더미로 유형', 컨택날짜: '2026-12-01', 컨택유형: '방문함' }));
      });
      await chooseExcel(x.W, x.s, book); return x;
    };
    const body = s => s.$('reimport-body'), of = (s, kind) => body(s).querySelectorAll('.contact-row').filter(r => r.querySelectorAll('input').some(i => (kind === 'nc' ? i.classList.contains('reimport-nc') : i.dataset.kind === kind)));
    const kinds = [
      ['추가', 'added', 2, { 이름: '추가' + ODD, 소유자: '소유자: 담당' + ODD }], ['이름 중복', 'nc', 1, { 이름: N(5), '기존 이름': `이미 '${N(5)}' 고객사가` }],
      ['수정', 'changed', 1, { 이름: N(1), 메모: `메모: 메모1${ODD} → 새 메모${ODD}`, 분류: `분류: 분류1 → 분류2${ODD}`, 상세주소: `상세주소: 상세${ODD} → 새 상세${ODD}`, 담당자: '→ 새 담당' + ODD, '새 주소': `(신규 주소) 새 구분${ODD}: 새 주소${ODD}`, 이력: `(컨택이력 추가) 날짜${ODD} 방문: 새 이력${ODD}` }],
      ['주소 삭제', 'addrDeleted', 1, { '이름과 주소': `${N(2)} — 주소 '구분b2${ODD}'` }], ['고객사 삭제', 'deleted', 1, { 이름: N(3) }], ['충돌', 'conflict', 2, { 이름: N(4), '없어진 고객사': '없어진' + ODD }]
    ];
    for (const [name, kind, count, parts] of kinds) await part(name, async () => { const { s } = await make(), rows = of(s, kind); same(name + ' - 줄 수', rows.length, count); const t = rows.map(r => r.textContent).join('\n'); Object.keys(parts).forEach(k => has(name + ' - ' + k, t, parts[k])); same(name + ' - 태그가 생기지 않음', rows.reduce((n, r) => n + r.querySelectorAll('b').length, 0), 0); check(name + ' - 두 번 바꾸지 않음', !TWICE.test(t), t); });
    await part('참고 문구', async () => { const { s } = await make(), t = body(s).textContent; has('참고 문구 - 번호 없는 행', t, `처리하지 않았습니다(번호 없음${ODD})`); has('참고 문구 - 유형', t, `'유형${ODD}' 고객사의 컨택날짜`); same('참고 문구 - 태그가 생기지 않음', body(s).children.filter(r => r.textContent.includes('처리하지 않았습니다(') || r.textContent.includes('고객사의 컨택날짜')).map(r => r.querySelectorAll('b').length), [0, 0]); });
    // 지금은 정해진 문구만 들어오는 자리입니다.
    await part('충돌 사유', async () => { const { s } = await make(); s.run(`renderReimportPreview({ warnings: [], addedCustomers: [], nameConflicts: [], customerChanges: [], addressDeletions: [], deletedCustomers: [], conflicts: [{ customerName: '가', reason: ${js('사유' + ODD)} }, { customerId: 'c1', customerName: '나', addrConflicts: [{ reason: ${js('주소 사유' + ODD)} }, { reason: '둘째' }] }] })`); shown(s, '충돌 사유', body(s), '.contact-row', 2, { 사유: '사유' + ODD, '주소의 사유': '주소 사유' + ODD }); });
    await part('결과 안내', async () => { const { s } = await make(); s.run(`REIMPORT_RESULT.saved = { icon: '', text: ${js('결과' + ODD)}, more: ${js('설명' + ODD)} }`); const el = s.doc.createElement('div'); el.innerHTML = s.run(`_reimportSummary('saved', { count: {}, skipped: [${js('제외' + ODD)}] })`); shown(s, '결과 안내', el, 'button', 1, { 결과: '결과' + ODD, 설명: '설명' + ODD, 제외: '제외' + ODD }); });
    await part('선택해 반영', async () => {
      const { W, s } = await make(); checkAll(s); body(s).querySelectorAll('.reimport-check').filter(i => i.dataset.kind === 'conflict').forEach(i => { i.checked = false; }); body(s).querySelectorAll('.reimport-nc').find(i => i.attrs.value === 'merge').checked = true; await applyExcel(W, s, 5000);
      const d = W.load(), c1 = onServer(W, 'c1'), fresh = byName(d, '추가' + ODD);
      same('선택해 반영 - 추가와 병합', [fresh.length, fresh[0] && fresh[0].owner, byName(d, '유형' + ODD).length, onServer(W, 'c5').addresses.length], [1, '태일', 1, 3]); // 정해진 두 이름이 아닌 소유자는 가져온 사람으로 저장됩니다
      same('선택해 반영 - 수정', [c1.memo, c1.category, c1.addresses.map(a => a.detail || ''), c1.addresses[0].contactName, c1.addresses[2] && [c1.addresses[2].label, c1.addresses[2].address], c1.logs.filter(l => l.memo === '새 이력' + ODD).map(l => [l.type, l.date])], ['새 메모' + ODD, 'k2', ['새 상세' + ODD, '1층', ''], '새 담당' + ODD, ['새 구분' + ODD, '새 주소' + ODD], [['visit', '날짜' + ODD]]]);
      same('선택해 반영 - 삭제와 선택하지 않은 충돌', [ids(onServer(W, 'c2').addresses), inTrash(W, 'c3'), onServer(W, 'c4').memo], [['a2'], true, '메모4' + ODD]);
      has('선택해 반영 - 결과', body(s).textContent, '반영 완료'); });
  },
  '24-7. 오류 문구': async () => {
    await part('엑셀', async () => { const { W, s } = await ready(); s.box.XLSX.read = () => { throw new Error('읽기 <b>오류</b>' + ODD); }; await chooseExcel(W, s, {}); shown(s, '읽을 수 없는 엑셀 파일', s.$('reimport-body'), 'small', 1, { 문구: '읽기 <b>오류</b>' + ODD });
      s.errors = s.errors.filter(e => !/^reimport parse error /.test(e)); }); // 뜻한 오류입니다.
    await part('지도', async () => { const { s } = await ready(); s.run(`showMapErrorOverlay(${js('지도 <b>오류</b>' + ODD)})`); shown(s, '지도 오류', s.$('map-error-overlay'), 'button', 1, { 문구: '지도 <b>오류</b>' + ODD }); });
  },
  '24-8. 동작 글자에 넣는 값': async () => {
    const found = [...html.matchAll(/(?<![\w.-])on[a-z]+="([^"]*)/g)].flatMap(m => [...m[1].matchAll(/\$\{([^}]*)/g)].map(x => x[1].trim()));
    check('찾은 곳이 있음', found.length >= 4, found); same('순번과 정해진 색상뿐', [...new Set(found)].sort(), ['col', 'i']);
  },
  '25. 버전': async () => {
    const { s } = await ready(); s.run("openSheet('settings-sheet')"); same('설정 화면의 버전', s.$('settings-sheet').querySelectorAll('.sheet-title')[0].textContent, '설정 v8.50');
  },
  '26. 고객사명이 자바스크립트의 정해진 이름과 같음': async () => {
    const names = ['constructor', '일반1', '__proto__', 'constructor', 'toString', '일반2'], all = names.map((_, i) => 'c' + (i + 1));
    const make = async () => { const d = sample(); d.manualFolders = []; d.trash = []; d.customers = names.map((name, i) => customer(i + 1, { name })); const x = await ready(d); x.s.run("openSheet('list-sheet')"); return x; };
    const rows = s => s.doc.querySelectorAll('#list-body .list-item-row'), group = s => s.doc.querySelectorAll('#list-body [data-key]').filter(r => r.dataset.key === 'folder_constructor');
    await part('목록', async () => { const { s } = await make(); same('목록 - 혼자인 이름은 처음 나온 순서로 표시', rows(s).map(r => r.dataset.cid), ['c2', 'c3', 'c5', 'c6']); same('목록 - 같은 이름은 한 묶음', group(s).map(r => /constructor\s*2개 주소/.test(r.textContent)), [true]);
      same('목록 - 이름', ['일반1', '__proto__', 'toString', '일반2'].filter(n => !s.$('list-body').textContent.includes(n)), []); });
    await part('묶음을 펼침', async () => { const { s } = await make(); group(s)[0].click(); same('묶음을 펼침 - 고객사 6건', rows(s).map(r => r.dataset.cid), ['c1', 'c4', 'c2', 'c3', 'c5', 'c6']); });
    await part('선택 모드', async () => { const { s } = await make(); group(s)[0].click(); s.run('listSelectMode = true; renderListBody()'); const boxes = () => s.doc.querySelectorAll('#list-body .list-item-checkbox'); same('선택 모드 - 고객사 6건', boxes().map(b => b.dataset.id).sort(), all);
      boxes().forEach(b => { b.click(); }); same('선택 모드 - 모두 선택', s.run('[...selectedListIds].sort()'), all); });
    for (const id of all) await part('누름 ' + id, async () => { const { W, s } = await make(); group(s)[0].click(); rows(s).find(r => r.dataset.cid === id).click(); await W.run(1200); same('누르면 맞는 고객사가 열림 ' + id, [s.open('detail-sheet'), s.run('editingCustomerId'), s.$('detail-title').textContent], [true, id, names[all.indexOf(id)]]); });
  },
  '27. 엑셀 미리보기의 배경색': async () => {
    const { W, s } = await ready(); await chooseExcel(W, s, excel(s, (rows, add, of) => { of('c2', 'a2')._체크섬 = '다름'; rows.filter(r => r._고객사ID === 'c2').forEach(r => { r.메모 = '엑셀'; }); add.push(newRow({ 고객사명: '더미5', 주소: '더미로 같은 이름' })); }));
    const of = (sel, more) => s.$('reimport-body').querySelectorAll('.contact-row').filter(r => r.querySelectorAll(sel).some(more || (() => true))).map(r => r.style.background);
    same('이름 중복 구역', of('.reimport-nc'), ['rgba(255,179,71,0.12)']); same('충돌 구역', of('.reimport-check', x => x.dataset.kind === 'conflict'), ['rgba(255,179,71,0.12)']);
    check('화면 원문에 이전 색이 없음', !/#FFFBEA/i.test(html));
  },
  '28. 엑셀 충돌 항목 - 선택하면 표시한 값을 모두 저장': async () => {
    const { W, s } = await ready(), book = excel(s, (rows, add, of) => { fileMemo(rows, '파일 메모'); Object.assign(of('c1', 'a1'), { 주소: '더미로 파일 길', 담당자명: '파일 담당', '담당자 전화번호': '010-3333-3333', 컨택날짜: '2026-12-24', 컨택유형: '방문', 컨택메모: '파일 이력' }); });
    W.other(setMemo('c1', '상대 메모')); await comeBack(W, s, 3000); await chooseExcel(W, s, book); const b1 = js(onServer(W, 'c1').addresses[1]);
    const rows = conflictRows(s), t = rows.map(r => r.textContent).join(); same('충돌 항목 하나와 기본 선택 해제', rows.map(r => r.querySelector('.reimport-check').checked), [false]);
    [['메모', '메모: 상대 메모 → 파일 메모'], ['주소', '주소: 더미로 a1 → 더미로 파일 길'], ['담당자명', '담당자명: 담당a1 → 파일 담당'], ['연락처', '담당자 전화번호: 010-1111-1111 → 010-3333-3333'], ['이력', '(컨택이력 추가) 2026-12-24 방문: 파일 이력']].forEach(([k, v]) => has('미리보기 - ' + k, t, v));
    same('같은 사유는 한 번만 표시', t.split('이미 변경된 것으로 보입니다').length - 1, 1); has('안내 문구', s.$('reimport-body').textContent, '선택하면 현재 값을 아래에 표시한 파일의 값으로 변경합니다. 선택하지 않으면 현재 값을 유지합니다.');
    pickConflicts(s); await applyExcel(W, s);
    const c1 = onServer(W, 'c1'), a1 = c1.addresses[0];
    same('저장 - 고객사와 주소', [c1.memo, a1.id, a1.address, a1.contactName, a1.contactPhone], ['파일 메모', 'a1', '더미로 파일 길', '파일 담당', '010-3333-3333']);
    same('좌표를 새로 구함', [a1.lat, a1.lng, c1.lat], [36, 128, 36]); same('다른 주소는 그대로', js(c1.addresses[1]), b1);
    same('이력은 1건만 늘어남', [c1.logs.length, c1.logs.filter(l => l.memo === '파일 이력').map(l => [l.type, l.date, l.addressId])], [3, [['visit', '2026-12-24', 'a1']]]);
    same('저장 요청 한 번과 문구', [applies(W).length, last(s)], [1, '가져오기 반영 완료']); has('건수', s.$('reimport-body').textContent, '컨택이력 1건 · 이름중복 병합 0건 · 주소추가 0건 · 수정 2건');
  },
  '28-1. 엑셀 충돌 항목 - 상대방이 이력을 추가함': async () => {
    const { W, s } = await ready(), book = excel(s, rows => { fileMemo(rows, '파일 메모'); });
    W.other(addLog('a1', '상대 이력')); W.other(setPhone('c1', '010-2222-2222')); await comeBack(W, s, 3000); await chooseExcel(W, s, book);
    const t = conflictRows(s).map(r => r.textContent).join(); has('연락처가 바뀐다고 표시', t, '담당자 전화번호: 010-2222-2222 → 010-1111-1111'); check('이전 이력을 추가한다고 표시하지 않음', !t.includes('컨택이력 추가'), t);
    pickConflicts(s); await applyExcel(W, s); const c1 = onServer(W, 'c1');
    same('메모와 연락처를 저장', [c1.memo, c1.addresses[0].contactPhone], ['파일 메모', '010-1111-1111']); same('이전 이력이 추가되지 않음', c1.logs.map(l => l.memo).sort(), ['상대 이력', '이력l1', '이력m1']);
  },
  '28-2. 엑셀 충돌 항목 - 선택하지 않음': async () => {
    const { W, s } = await ready(), book = excel(s, (rows, add, of) => { fileMemo(rows, '파일 메모'); Object.assign(of('c1', 'a1'), { 주소: '더미로 파일 길', 담당자명: '파일 담당', '담당자 전화번호': '010-3333-3333', 컨택날짜: '2026-12-24', 컨택유형: '방문', 컨택메모: '파일 이력' }); rows.filter(r => r._고객사ID === 'c3').forEach(r => { r.메모 = '파일 메모3'; }); });
    W.other(setMemo('c1', '상대 메모')); await comeBack(W, s, 3000); const before = js(onServer(W, 'c1')); await chooseExcel(W, s, book); await applyExcel(W, s);
    same('충돌한 고객사는 바뀌지 않음', js(onServer(W, 'c1')), before); same('다른 고객사는 저장', [onServer(W, 'c3').memo, last(s)], ['파일 메모3', '가져오기 반영 완료']);
  },
  '28-3. 엑셀 충돌 항목 - 상대방이 주소를 삭제함': async () => {
    for (const [name, address] of [['주소 그대로', '더미로 a1'], ['주소에도 태그', '주소' + ODD]]) await part(name, async () => {
      const { W, s } = await ready(), book = excel(s, (rows, add, of) => { fileMemo(rows, '메모' + ODD); Object.assign(of('c1', 'a1'), { 주소: address, 담당자명: '파일 담당' }); Object.assign(of('c1', 'b1'), { 컨택날짜: '2026-12-24', 컨택유형: '전화', 컨택메모: '이력' + ODD }); });
      W.other(dropAddr('c1', 'a1')); await comeBack(W, s, 3000); await chooseExcel(W, s, book);
      shown(s, name + ' - 미리보기', { textContent: conflictRows(s).map(r => r.textContent).join(), querySelectorAll: q => conflictRows(s).flatMap(r => r.querySelectorAll(q)) }, '.reimport-check', 1, { 삭제된주소: `파일의 주소 '${address}' — 내보내기 이후 다른 곳에서 이미 삭제되었거나 ID가 훼손되어 반영하지 않습니다.`, 메모: `메모: 메모1 → 메모${ODD}`, 이력: `(컨택이력 추가) 2026-12-24 전화: 이력${ODD}` });
      pickConflicts(s); await applyExcel(W, s); const c1 = onServer(W, 'c1');
      same(name + ' - 삭제된 주소가 다시 나타나지 않음', ids(c1.addresses), ['b1']); same(name + ' - 메모와 이력을 저장', [c1.memo, c1.logs.filter(l => l.addressId === 'b1').map(l => l.memo).sort()], ['메모' + ODD, ['이력m1', '이력' + ODD].sort()]);
      shown(s, name + ' - 결과', s.$('reimport-body'), '.submit-btn', 1, { 제외: '반영에서 제외됨', 주소: `'더미1' — 주소 '${address}': 이미 삭제되어 반영하지 않음` });
    });
  },
  '28-4. 엑셀 충돌 항목 - 상대방이 같은 값으로 수정함': async () => {
    const { W, s } = await ready(), book = excel(s, rows => { fileMemo(rows, '같은 메모'); });
    W.other(setMemo('c1', '같은 메모')); await comeBack(W, s, 3000); await chooseExcel(W, s, book); const rows = conflictRows(s);
    same('충돌 항목이 표시됨', rows.length, 1); has('변경되는 내용이 없다고 표시', rows.map(r => r.textContent).join(), '변경되는 내용이 없습니다.');
    const before = js(W.load()), n = W.version(); pickConflicts(s); await applyExcel(W, s);
    same('저장 요청이 없음', [applies(W).length, W.version(), js(W.load()) === before], [0, n, true]); has('수정 건수가 0', s.$('reimport-body').textContent, '· 수정 0건 ·'); has('컨택이력 건수가 0', s.$('reimport-body').textContent, '컨택이력 0건');
    check('저장했다고 표시하지 않음', !s.toasts.includes('가져오기 반영 완료'), s.toasts);
  },
  '28-5. 엑셀 충돌 항목 - 화면 자료보다 나중에 만든 파일': async () => {
    const { W, s } = await ready(); W.other(addLog('a1', '나중 이력')); const other = screen(W.device()); await W.run(3000);
    const book = excel(other, () => {}), old = s.customer('c1').logs.length; same('파일에만 이력이 있음', [book['기존 고객사'].find(r => r._주소ID === 'a1').컨택메모, old], ['나중 이력', 2]);
    await chooseExcel(W, s, book); const t = conflictRows(s).map(r => r.textContent).join(); same('화면 자료는 그대로', s.customer('c1').logs.length, old); has('변경되는 내용이 없다고 표시', t, '변경되는 내용이 없습니다.'); check('이력을 추가한다고 표시하지 않음', !t.includes('컨택이력 추가'), t);
    pickConflicts(s); await applyExcel(W, s); same('이력이 추가되지 않음', onServer(W, 'c1').logs.filter(l => l.memo === '나중 이력').length, 1);
    s.run('closeAllSheets()'); await comeBack(W, s, 3000); same('새 자료를 조회한 화면에도 1건', s.customer('c1').logs.filter(l => l.memo === '나중 이력').length, 1);
  },
  '28-6. 엑셀 신규 주소 - 주소와 이력을 함께 적음': async () => {
    const { W, s } = await ready(), before = onServer(W, 'c1'); await chooseExcel(W, s, excel(s, rows => { rows.push(freshRow(1, Object.assign({}, BRANCH, visited('새 이력')))); }));
    const t = itemText(s, 'changed'); same('수정 항목 하나와 기본 선택', itemRows(s, 'changed').map(r => r.querySelector('.reimport-check').checked), [true]); has('미리보기 - 신규 주소', t, '(신규 주소) 분점: 더미로 새길'); has('미리보기 - 이력', t, '(컨택이력 추가) 2026-12-24 방문: 새 이력');
    await applyExcel(W, s); const c1 = onServer(W, 'c1'), a = c1.addresses[2] || {};
    same('신규 주소를 저장', [c1.addresses.length, addrValues(a), a.lat, a.lng], [3, Object.values(BRANCH), 36, 128]); same('이력을 새 주소의 번호로 저장', c1.logs.slice(2).map(l => [l.type, l.date, l.memo, l.addressId === a.id, /^log/.test(l.id)]), [['visit', '2026-12-24', '새 이력', true, true]]);
    same('기존 주소와 이력은 그대로', js([c1.addresses.slice(0, 2), c1.logs.slice(0, 2)]), js([before.addresses, before.logs])); same('저장 요청 한 번과 문구', [applies(W).length, last(s)], [1, '가져오기 반영 완료']); has('건수', s.$('reimport-body').textContent, '컨택이력 1건 · 이름중복 병합 0건 · 주소추가 1건 · 수정 0건');
  },
  '28-7. 엑셀 신규 주소 - 주소가 없는 고객사와 글자 그대로 표시': async () => {
    const { W, s } = await ready(withBare()); await chooseExcel(W, s, excel(s, (rows, add, of) => { Object.assign(of('c9'), BRANCH, visited('이력' + ODD), { 메모: '메모' + ODD }); }));
    same('기본 선택', itemRows(s, 'changed').map(r => r.querySelector('.reimport-check').checked), [true]);
    shown(s, '미리보기', asList(s, 'changed'), '.reimport-check', 1, { 메모: `메모: 메모9 → 메모${ODD}`, 주소: '(신규 주소) 분점: 더미로 새길', 이력: `(컨택이력 추가) 2026-12-24 방문: 이력${ODD}` });
    await applyExcel(W, s); const c9 = onServer(W, 'c9'), a = c9.addresses[0] || {};
    same('메모와 신규 주소를 저장', [c9.memo, c9.addresses.map(addrValues), a.lat, a.lng, c9.lat], ['메모' + ODD, [Object.values(BRANCH)], 36, 128, 36]); same('이력을 새 주소의 번호로 저장', c9.logs.map(l => [l.type, l.date, l.memo, l.addressId === a.id]), [['visit', '2026-12-24', '이력' + ODD, true]]);
    same('저장 요청 한 번과 문구', [applies(W).length, last(s)], [1, '가져오기 반영 완료']); has('건수', s.$('reimport-body').textContent, '컨택이력 1건 · 이름중복 병합 0건 · 주소추가 1건 · 수정 1건');
  },
  '28-8. 엑셀 신규 주소 - 주소가 없는 고객사의 이력만 적음': async () => {
    const { W, s } = await ready(withBare()), book = excel(s, (rows, add, of) => { Object.assign(of('c9'), visited('공용 이력')); });
    await chooseExcel(W, s, copy(book)); has('미리보기 - 이력', itemText(s, 'changed'), '(컨택이력 추가) 2026-12-24 방문: 공용 이력'); check('신규 주소로 표시하지 않음', !itemText(s, 'changed').includes('신규 주소'), itemText(s, 'changed'));
    await applyExcel(W, s); const c9 = onServer(W, 'c9'); same('공용 이력으로 저장', [c9.addresses.length, c9.logs.map(l => [l.type, l.date, l.memo, l.addressId || null])], [0, [['visit', '2026-12-24', '공용 이력', null]]]); has('건수', s.$('reimport-body').textContent, '컨택이력 1건');
    await chooseExcel(W, s, copy(book)); has('다시 가져오기 - 변경할 내용이 없음', s.$('reimport-body').textContent, '변경할 내용이 없습니다'); await applyExcel(W, s); same('다시 가져와도 1건', [sizes(W, 'c9'), applies(W).length], [[0, 1], 1]);
  },
  '28-9. 엑셀 신규 주소 - 컨택유형이 명확하지 않음': async () => {
    const { W, s } = await ready(); await chooseExcel(W, s, excel(s, rows => { rows.push(freshRow(1, Object.assign({}, BRANCH, visited('새 이력'), { 컨택유형: '방문예정' }))); }));
    same('「참고」 구역의 안내', notes(s), ["'더미1' 고객사의 컨택날짜(2026-12-24) 행은 컨택유형이 방문/전화/메시지 중 하나로 명확하지 않아 컨택이력을 추가하지 않았습니다."]); check('이력을 추가한다고 표시하지 않음', !itemText(s, 'changed').includes('컨택이력 추가'), itemText(s, 'changed'));
    await applyExcel(W, s); same('주소만 저장', [sizes(W, 'c1'), addrValues(onServer(W, 'c1').addresses[2] || {})], [[3, 2], Object.values(BRANCH)]);
  },
  '28-10. 엑셀 신규 주소 - 주소 없이 담당자 정보만 적음': async () => {
    const { W, s } = await ready(withBare()), before = js(W.load()); await chooseExcel(W, s, excel(s, (rows, add, of) => { Object.assign(of('c9'), { 담당자명: '새담당', '담당자 전화번호': '010-4444-4444' }); }));
    same('「참고」 구역의 안내', notes(s), ["'더미9' 고객사는 주소가 입력되지 않은 행의 주소구분 · 상세주소 · 담당자 정보를 추가하지 않았습니다. 주소를 함께 입력하십시오."]);
    checkAll(s); await applyExcel(W, s); same('저장되지 않음', [applies(W).length, js(W.load()) === before], [0, true]);
  },
  '28-11. 엑셀 신규 주소 - 상대방이 메모를 수정함': async () => {
    for (const select of [false, true]) { const name = select ? '선택함' : '선택하지 않음'; await part(name, async () => {
      const { W, s } = await ready(withBare()), book = excel(s, (rows, add, of) => { Object.assign(of('c9'), BRANCH, visited('새 이력')); rows.filter(r => r._고객사ID === 'c3').forEach(r => { r.메모 = '파일 메모3'; }); });
      W.other(setMemo('c9', '상대 메모')); await comeBack(W, s, 3000); const before = js(onServer(W, 'c9')); await chooseExcel(W, s, book); const t = conflictRows(s).map(r => r.textContent).join();
      same(name + ' - 충돌 항목 하나와 기본 선택 해제', conflictRows(s).map(r => r.querySelector('.reimport-check').checked), [false]); [['메모', '메모: 상대 메모 → 메모9'], ['주소', '(신규 주소) 분점: 더미로 새길'], ['이력', '(컨택이력 추가) 2026-12-24 방문: 새 이력']].forEach(([k, v]) => has(name + ' - 미리보기 - ' + k, t, v));
      if (select) pickConflicts(s); await applyExcel(W, s); const c9 = onServer(W, 'c9'); same(name + ' - 다른 고객사는 저장', [onServer(W, 'c3').memo, last(s)], ['파일 메모3', '가져오기 반영 완료']);
      if (!select) same(name + ' - 서버의 값이 바뀌지 않음', js(c9), before);
      else same(name + ' - 표시한 값을 모두 저장', [c9.memo, c9.addresses.map(addrValues), c9.logs.map(l => [l.type, l.date, l.memo, l.addressId === (c9.addresses[0] || {}).id])], ['메모9', [Object.values(BRANCH)], [['visit', '2026-12-24', '새 이력', true]]]);
    }); }
  },
  '28-12. 엑셀 신규 주소 - 저장한 파일을 다시 가져옴': async () => {
    const files = [['주소가 있는 고객사', 'c1', [3, 3], (rows) => { rows.push(freshRow(1, Object.assign({}, BRANCH, visited('새 이력')))); }], ['주소가 없는 고객사', 'c9', [1, 1], (rows, add, of) => { Object.assign(of('c9'), BRANCH, visited('이력' + ODD), { 메모: '메모' + ODD }); }]];
    for (const [name, id, want, edit] of files) await part(name, async () => {
      const { W, s } = await ready(withBare()), book = excel(s, edit); await chooseExcel(W, s, copy(book)); await applyExcel(W, s); same(name + ' - 처음 저장', sizes(W, id), want); const before = js(W.load());
      const other = screen(W.device()); await W.run(3000);
      for (const [where, x] of [['같은 화면', s], ['다른 기기', other]]) {
        await chooseExcel(W, x, copy(book)); const t = x.$('reimport-body').textContent, label = name + ' - ' + where; check(label + ' - 신규 주소와 이력을 표시하지 않음', !t.includes('(신규 주소)') && !t.includes('컨택이력 추가'), t);
        check(label + ' - 바뀌는 내용이 없다고 표시', t.includes('변경할 내용이 없습니다') || (conflictRows(x).length === 1 && t.includes('변경되는 내용이 없습니다.')), t); same(label + ' - 수정 항목이 없음', itemRows(x, 'changed').length, 0);
        checkAll(x); await applyExcel(W, x); same(label + ' - 주소와 이력이 늘지 않음', [sizes(W, id), js(W.load()) === before], [want, true]);
      }
    });
  },
  '28-13. 엑셀 신규 주소 - 날짜 없이 이력을 적음': async () => {
    const { W, s } = await ready(withBare()), before = js(W.load()); await chooseExcel(W, s, excel(s, (rows, add, of) => { Object.assign(of('c9'), visited('날짜 없음'), { 컨택날짜: '' }); }));
    same('「참고」 구역의 안내', notes(s), ["'더미9' 고객사는 컨택날짜가 입력되지 않은 행의 컨택이력을 추가하지 않았습니다. 날짜를 함께 입력하십시오."]);
    checkAll(s); await applyExcel(W, s); same('저장되지 않음', [applies(W).length, js(W.load()) === before], [0, true]);
  },
  '28-14. 엑셀 신규 주소 - 같은 주소를 두 행에 적음': async () => {
    const files = [['주소가 있는 고객사', 'c1', 2, 2, rows => { rows.push(freshRow(1, Object.assign({}, BRANCH, visited('이력 가'))), freshRow(1, Object.assign({}, BRANCH, visited('이력 나'), { 컨택유형: '전화' }))); }], ['주소가 없는 고객사', 'c9', 0, 0, (rows, add, of) => { Object.assign(of('c9'), BRANCH, visited('이력 가')); rows.push(freshRow(9, Object.assign({}, BRANCH, visited('이력 나'), { 컨택유형: '전화' }))); }]];
    for (const [name, id, addrs, logs, edit] of files) await part(name, async () => {
      const { W, s } = await ready(withBare()), book = excel(s, edit); await chooseExcel(W, s, copy(book)); same(name + ' - 신규 주소를 한 번만 표시', itemText(s, 'changed').split('(신규 주소)').length - 1, 1); await applyExcel(W, s); const c = onServer(W, id), fresh = c.addresses.slice(addrs);
      same(name + ' - 주소 1개', fresh.map(addrValues), [Object.values(BRANCH)]); same(name + ' - 이력 2건', c.logs.slice(logs).map(l => [l.type, l.memo, l.addressId === (fresh[0] || {}).id]), [['visit', '이력 가', true], ['call', '이력 나', true]]);
      await chooseExcel(W, s, copy(book)); has(name + ' - 다시 가져오기 - 변경할 내용이 없음', s.$('reimport-body').textContent, '변경할 내용이 없습니다'); checkAll(s); await applyExcel(W, s); same(name + ' - 다시 가져와도 늘지 않음', sizes(W, id), [addrs + 1, logs + 2]);
    });
  },
  '28-15. 엑셀 - 같은 이력을 여러 행에 적음': async () => {
    const d = sample(); d.customers.push(customer(7, { addresses: [], logs: [] })); const { W, s } = await ready(d), L = { 컨택날짜: '2026-12-24', 컨택유형: '방문', 컨택메모: '같은 이력' };
    await chooseExcel(W, s, excel(s, (rows, add, of) => { for (const r of [of('c1', 'a1'), of('c7')]) { Object.assign(r, L); rows.push(Object.assign({}, r)); } })); await applyExcel(W, s, 4000);
    same('1건씩 저장', ['c1', 'c7'].map(c => onServer(W, c).logs.filter(l => l.memo === '같은 이력').length), [1, 1]); has('건수', s.$('reimport-body').textContent, '컨택이력 2건');
  },
  '29. 다른 표시가 앞에 있어도 로그인할 수 있음': async () => {
    const full = k => k.startsWith(SQ.PREFIX);
    await part('저장할 때', async () => { const { W, D, s } = await ready(); s.login = null; await W.run(3600 * 1000); D.full = full; await openEdit(W, s, 'c1'); s.set('f-memo', '공간 부족'); s.tap('submitForm()'); await W.run(1500);
      same('로그인 화면이 열리고 함께 표시', [s.open('auth-screen'), s.status().includes('기기에 기록하지 못함'), s.status().includes('로그인 필요')], [true, true, true]);
      s.signIn('user1@example.com'); await W.run(5000); same('로그인하면 저장', [onServer(W, 'c1').memo, s.open('auth-screen')], ['공간 부족', false]); });
    await part('상태 표시를 누름', async () => { const { W, D, s } = await ready(); D.full = full; s.net = offline; await openEdit(W, s, 'c1'); s.set('f-memo', '먼저 저장'); s.tap('submitForm()'); await W.run(2000); s.run('closeAllSheets()'); s.login = null; await W.run(3700 * 1000); s.net = null; s.emit('online'); await W.run(3000);
      same('누르기 전', [s.open('auth-screen'), s.status()], [false, '기기에 기록하지 못함 · 로그인 필요 · 저장 대기 1건']); s.run('tapSaveStatus()'); same('누르면 로그인 화면이 열림', s.open('auth-screen'), true); s.signIn('user1@example.com'); await W.run(90000); same('로그인하면 저장', onServer(W, 'c1').memo, '먼저 저장'); });
  },
  '31. 첫 화면의 선택을 따르는 컨택 이력': async () => {
    const day = '2026-12-01', A = 'user1@example.com', B = 'user2@example.com', d = () => Object.assign(sample(), { customers: [customer(1, { logs: [log('old1', { date: day, memo: '이전1' })] }), customer(2, { owner: '정열', logs: [log('old2', { date: day, memo: '이전2' })] })] });
    const add = (W, email, cid, memo) => W.server.post({ action: 'appendLog', customerId: cid, logType: 'call', logDate: day, logMemo: memo }, email);
    // 두 사람이 두 고객사에 모두 컨택한 자료입니다
    const opened = async user => { const x = await ready(d(), { user }); [[A, 'c1', '갑1'], [A, 'c2', '갑2'], [B, 'c1', '을1'], [B, 'c2', '을2']].forEach(a => add(x.W, ...a)); await comeBack(x.W, x.s, 3000); return x; };
    const memos = (s, id) => s.$(id).querySelectorAll('.log-row').map(r => ['이전1', '이전2', '갑1', '갑2', '을1', '을2'].find(n => r.textContent.includes(n)) + '/' + r.querySelectorAll('.log-by').map(x => x.textContent).join('')).sort();
    const daily = (s, id) => { s.run(id ? `openSheet('daily-sheet', '${id}', '더미')` : "openSheet('daily-sheet')"); s.set('daily-date-input', day); s.run('renderTodayLogs()'); };
    const mine = ['갑1/김태일', '갑2/김태일', '이전1/'], theirs = ['을1/정열', '을2/정열', '이전2/'];
    await part('선택마다 그 사람이 컨택한 것만', async () => {
      const { s } = await opened('태일');
      for (const [view, name, want] of [['me', '김태일', mine], ['partner', '정열', theirs], ['all', '전체', mine.concat(theirs).sort()]]) {
        s.run(`setOwnerFilter('${view}'); openSheet('history-sheet')`); same(name + ' - 컨택 이력', [s.$('history-title').textContent, memos(s, 'history-body')], [`컨택 이력 (${name})`, want]);
        s.run("setHistorySort('customer')"); same(name + ' - 고객사순', memos(s, 'history-body'), want); s.run("setHistorySort('date'); closeAllSheets()");
        daily(s); same(name + ' - 그날 기록', [s.$('today-logs-title').textContent.endsWith(`기록된 컨택 (${name})`), memos(s, 'today-logs')], [true, want]); s.run('closeAllSheets()');
      }
      s.run("setOwnerFilter('me'); openDetail('c1')"); same('고객사 상세는 두 사람의 이력을 모두 표시', memos(s, 'detail-body'), ['갑1/김태일', '을1/정열', '이전1/']); s.run('closeAllSheets()');
      s.run("openSheet('history-sheet'); exportHistoryPDF()"); const t = s.download.text; same('내려받는 파일도 선택을 따름', [t.includes('갑2'), t.includes('을1'), t.includes('등록자: 김태일')], [true, false, true]);
      same('이력을 보기만 해서는 저장할 것이 생기지 않음', s.run('saveQueue.state()').waiting, 0);
    });
    await part('컨택 알림', async () => { const { s } = await opened('태일'); s.run("localStorage.setItem(REMIND_KEY, '1')"); const at = v => { s.run(`setOwnerFilter('${v}'); openSheet('remind-sheet')`); const r = [s.$('remind-title').textContent, s.$('remind-list').querySelectorAll('.contact-row').length]; s.run('closeAllSheets()'); return r; }; same('선택한 사람의 고객사', [at('me'), at('partner'), at('all')], [['컨택 리마인드 (김태일)', 1], ['컨택 리마인드 (정열)', 1], ['컨택 리마인드 (전체)', 2]]); });
    await part('컨택 등록', async () => {
      const { W, s } = await ready(d()); daily(s, 'c2'); s.run("selectLogType('visit')"); s.set('daily-memo', '갑1'); s.tap('submitDailyLog()'); same('상대방의 고객사에 등록해도 내 것으로 바로 표시', [s.run('ownerFilter'), memos(s, 'today-logs')], ['me', ['갑1/김태일', '이전1/']]); await W.run(3000); same('저장한 뒤에도 같음', memos(s, 'today-logs'), ['갑1/김태일', '이전1/']);
      s.run("closeAllSheets(); setOwnerFilter('partner')"); daily(s, 'c2'); s.run("selectLogType('visit')"); s.set('daily-memo', '갑2'); s.tap('submitDailyLog()'); await W.run(3000); same('상대방을 선택한 동안 등록하면 전체로 바뀜', [s.run('ownerFilter'), memos(s, 'today-logs').length], ['all', 4]);
    });
    await part('줄바꿈', async () => { const { s } = await ready(d()); same('자동 기록의 메모만 붙임', [s.run("logMemoHtml('<b> · 통화 2회 · 8분 (자동 기록)')"), s.run("logMemoHtml('문자 발신 1건 (자동 기록)')"), s.run("logMemoHtml('가 · 통화 2회')")], ['&lt;b&gt; ·\u00a0통화\u00a02회 ·\u00a08분 (자동\u00a0기록)', '문자\u00a0발신\u00a01건 (자동\u00a0기록)', '가 · 통화 2회']); });
  },
  '30. 컨택 자동 기록의 휴대폰 등록': async () => {
    const desc = s => s.$('contact-device-desc').textContent, shows = s => ['check', 'issue', 'revoke'].filter(x => s.$('contact-device-' + x).style.display !== 'none').map(x => s.$('contact-device-' + x).textContent), open = async (W, s) => { s.run("openSheet('settings-sheet')"); await W.run(100); };
    const devices = W => Object.keys(W.server.properties).filter(k => k.startsWith('CONTACT_DEVICE_')).length, kept = (D, s, key) => [s.doc.textContent, s.run('contactKey'), js([...D.map])].map(t => t.includes(key)), area = s => s.$('contact-key-area').style.display !== 'none';
    await part('발급과 해제', async () => { const { W, D, s } = await ready(); await open(W, s); same('등록 전', [desc(s), shows(s), area(s)], ['등록된 휴대폰 없음', ['휴대폰 등록'], false]);
      s.tap('issueContactDevice()'); await W.run(100); const key = s.$('contact-key').textContent; same('발급하면 키와 단추 2개', [/^[0-9a-f]{16}\.[0-9a-f-]{72}$/.test(key), area(s), s.$('contact-key-area').querySelectorAll('button').map(b => b.textContent), desc(s), shows(s)], [true, true, ['앱에 등록', '키 복사'], '등록됨 · 전송 기록 없음', ['다시 등록', '해제']]);
      s.clipboard = 'ok'; s.tap('copyContactKey()'); await W.run(10); s.tap('openContactApp()'); same('키 복사와 앱에 등록', [s.copied === key, s.box.location.href], [true, 'intent://register?key=' + key + '#Intent;scheme=b2bccontact;package=com.b2bc.contact;end']);
      s.run('closeAllSheets()'); same('설정을 닫으면 화면 · 변수 · 기기에 없음', [kept(D, s, key), area(s)], [[false, false, false], false]);
      same('서버가 키를 확인', W.server.post({ action: 'contactAdd', key, v: 1, days: [] }, null).ok, true); await open(W, s); check('마지막 전송 시각', /^마지막 전송 \d{4}-\d\d-\d\d \d\d:\d\d$/.test(desc(s)), desc(s));
      s.tap('issueContactDevice()'); same('다시 등록은 먼저 확인받음', [s.open('generic-confirm-popup'), W.count('deviceIssue')], [true, 1]); s.tap('genericConfirmOk()'); await W.run(100); const next = s.$('contact-key').textContent; same('다시 등록하면 새 키', [next.length, next !== key], [89, true]);
      s.run("closeSheet('settings-sheet')"); same('다른 방법으로 닫아도 없음', kept(D, s, next), [false, false, false]); await open(W, s); s.tap('revokeContactDevice()'); s.tap('genericConfirmOk()'); await W.run(100); same('해제', [desc(s), shows(s), devices(W)], ['등록된 휴대폰 없음', ['휴대폰 등록'], 0]); });
    await part('닫은 뒤에 도착', async () => { const { W, s } = await ready(); await open(W, s); s.net = a => a === 'deviceIssue' ? { after: 2000 } : null; s.tap('issueContactDevice()'); await W.run(100); same('처리하는 동안 단추를 숨김', shows(s), []); s.run('closeAllSheets()'); await W.run(3000); same('늦게 도착한 키는 버림', [devices(W), s.run('contactKey'), s.$('contact-key').textContent, area(s)], [1, '', '', false]); });
    await part('실패', async () => { const { W, s } = await ready(); s.net = offline; await open(W, s); same('확인하지 못함', [desc(s), shows(s)], ['상태를 확인하지 못했습니다', ['다시 확인']]); s.net = null; s.tap('loadContactDevice(true)'); await W.run(100); same('다시 확인', shows(s), ['휴대폰 등록']);
      s.net = a => a === 'deviceIssue' ? 'cut-reply' : null; s.tap('issueContactDevice()'); await W.run(100); same('응답을 받지 못하면 알리고 상태를 다시 확인', [last(s), desc(s), area(s)], ['처리하지 못했습니다. 다시 시도하십시오', '등록됨 · 전송 기록 없음', false]); });
    await part('로그인 만료', async () => { const { W, s } = await ready(); s.login = null; await open(W, s); await W.run(3600 * 1000); s.tap('issueContactDevice()'); await W.run(100); same('단추를 누르면 로그인 화면', s.open('auth-screen'), true); s.signIn('user1@example.com'); await W.run(1000); same('로그인하면 이어서 발급', [s.open('auth-screen'), area(s), devices(W)], [false, true, 1]);
      s.run('closeAllSheets()'); await W.run(3600 * 1000); await open(W, s); same('설정을 여는 것만으로는 로그인 화면을 띄우지 않음', [s.open('auth-screen'), shows(s)], [false, ['다시 확인']]); s.tap('loadContactDevice(true)'); await W.run(100); s.signIn('user1@example.com'); await W.run(1000); same('다시 확인', shows(s), ['다시 등록', '해제']);
      await W.run(3600 * 1000); s.tap('issueContactDevice()'); s.tap('genericConfirmOk()'); await W.run(100); s.signIn('user2@example.com'); await W.run(1000); same('로그인하면서 계정이 바뀌면 발급하지 않고 상태를 다시 확인', [devices(W), area(s), desc(s)], [1, false, '등록된 휴대폰 없음']); });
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
