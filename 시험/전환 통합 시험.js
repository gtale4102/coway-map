/**
 * 전환 통합 시험 - 하나의 모의 시트에서 이전 → v7.00 화면 사용 → 역변환 → v6.05 화면 사용 → 다시 전환을 이어서 실행합니다.
 * 단계마다의 개별 상황은 「이전 시험.js」에 있습니다. 더미 자료만 씁니다.
 *
 *   node "시험/전환 통합 시험.js"
 * v6.05 화면은 git 의 rollback/v6.05 브랜치에서 읽습니다. 브랜치가 없으면 생략하지 않고 실패로 처리합니다.
 * 환경 변수 SCREEN_HTML · SERVER_CODE 로 다른 화면과 서버 파일을, MIGRATION_CODE 로 다른 이전 도구 파일을 지정할 수 있습니다.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), { execFileSync } = require('child_process');
const { World, SR, copy } = require('./모의 기기.js');
const { Screen } = require('./모의 화면.js');
const { Server, KILL } = require('./모의 구글 시트.js');
const ROOT = path.join(__dirname, '..');

const js = v => JSON.stringify(v), results = []; let current = '';
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }
const read = file => fs.readFileSync(file, 'utf8').replace(/\r/g, '');
const blank = v => v === undefined || v === null || v === '';
const byId = list => new Map((list || []).map(x => [x.id, x]));

// ── 「이전 방식」의 더미 자료 ──
const addr = (id, more) => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', lat: 37.5, lng: 127.1, contactName: '담당' + id, contactPhone: '010-1111-1111' }, more);
const log = (addressId, memo, more) => Object.assign({ type: 'call', date: '2026-12-01', memo, addressId }, more);
const cust = (n, more) => Object.assign({ id: 'c' + n, name: '더미' + n, category: 'k1', memo: '메모' + n, contacts: [], owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', lat: 37.5, lng: 127.1, addresses: [addr('a' + n)], logs: [log('a' + n, '이력' + n)] }, more);
const oldData = () => ({
  customers: [
    cust(1, { manualFolderId: 'f1', addresses: [addr('a1'), addr('b1', { label: '지점', lat: 35.2, lng: 129 })], logs: [log('a1', '첫 이력'), log('b1', '둘째 줄\n있는 이력', { id: 'l1', type: 'visit' })] }),
    cust(2, { addresses: [addr('a2'), addr('b2', { label: '담당자만', address: '', detail: '', lat: null, lng: null })] }),
    cust(3, { owner: '정열', lat: 36.6, lng: 127.7, addresses: [addr('a3', { lat: undefined, lng: undefined })] }),                                   // 좌표가 고객사에만 있는 이전 고객사
    cust(4, { manualFolderId: 'f1', addresses: [{ id: 'a4', label: '', address: '더미로 a4', detail: '', lat: 37.5, lng: 127.1 }], contacts: [{ name: '이전담당', phone: '010-2222-2222', addressId: 'a4' }, { name: '공용담당', phone: '' }] }),
    cust(5, { addresses: [addr('a1', { address: '더미로 겹친 번호' }), addr(undefined, { address: '더미로 번호 없음' })], logs: [log('a1', '겹친 번호의 이력'), log('', '주소 없는 이력')], contacts: [{ name: '남은담당', phone: '010-3333-3333', addressId: 'a1' }] }),
    cust(6, { lat: 33.3, lng: 126.5, memo: '' }),                                                                                                     // 대표 좌표가 첫 주소와 다른 고객사
    cust(7, { memo: '목록의 자료' })
  ],
  categories: [{ id: 'k2', name: '001', color: '#222222' }, { id: 'k1', name: '분류1', color: '#111111' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
  routeHistory: [{ id: 'r1', label: '더미 경로', origin: { lat: 37, lng: 127, label: '출발' }, stops: [{ id: 'c1', name: '더미1', lat: 37.5, lng: 127.1 }], savedAt: '2026-12-20T00:00:00.000Z' }, { id: 'r2', label: '경로2', origin: null, stops: [], savedAt: '2026-12-10T00:00:00.000Z' }],
  trash: [cust(8, { deletedAt: '2026-12-20T00:00:00.000Z' }), cust(7, { memo: '휴지통의 자료', deletedAt: '2026-12-10T00:00:00.000Z', addresses: [addr('t7')], logs: [] }), cust(9, { deletedAt: '2026-12-01T00:00:00.000Z', logs: [log(null, '')] })],
  manualFolders: [{ id: 'f2', name: '폴더2' }, { id: 'f1', name: '폴더1' }]
});

// ── 두 자료의 비교 ──
// 이전 도구의 대조와 따로 만든 것입니다. 설계안 7절의 다섯 가지 차이는 종류마다 세고, 그 밖의 차이는 위치를 적습니다.
// dropped 는 대표가 정한 중복 처리로 옮기지 않은 고객사입니다(「목록/번호」 또는 「휴지통/번호」).
function compare(before, after, dropped = []) {
  const out = { 새번호: 0, 가리키는값: 0, 중복처리: 0, 대표좌표: [], 빈값: 0, 그밖: [] }, used = new Set(), given = new Set();
  const no = (where, a, b) => out.그밖.push(where + ' ' + js(a) + ' → ' + js(b));
  const walk = (a, b, where) => {
    const empty = v => blank(v) || (Array.isArray(v) && !v.length);
    if (empty(a) && empty(b)) { if (js(a) !== js(b)) out.빈값++; return; }
    if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null) return no(where, a, b);
    if (Array.isArray(a)) { if (a.length !== b.length) return no(where + ' 개수', a.length, b.length); a.forEach((v, i) => walk(v, b[i], where + '/' + i)); return; }
    if (typeof a === 'object') return fields(a, b, [], where);
    if (a !== b) no(where, a, b);
  };
  const fields = (a, b, skip, where) => new Set(Object.keys(a).concat(Object.keys(b))).forEach(k => { if (!skip.includes(k)) walk(a[k], b[k], where + '.' + k); });
  // 번호는 비어 있거나 앞에서 이미 쓴 것일 때만 새로 부여합니다.
  const number = (a, b, where) => {
    if (blank(a) || used.has(a)) { if (blank(b) || used.has(b) || given.has(b)) no(where + ' 번호', a, b); else out.새번호++; given.add(b); } else { if (a !== b) no(where + ' 번호', a, b); used.add(a); }
  };
  const pairs = (a, b, where) => { a = a || []; b = b || []; if (a.length !== b.length) { no(where + ' 개수', a.length, b.length); return []; } return a.map((x, i) => [x, b[i], where + '/' + i]); };
  const customer = (a, b, where) => {
    const refer = (x, y, w) => { const i = blank(x) ? -1 : (a.addresses || []).findIndex(q => q.id === x), want = i === -1 ? x : b.addresses[i].id; if (blank(want) && blank(y)) { if (x !== y) out.빈값++; } else if (y !== want) no(w, x, y); else if (x !== y) out.가리키는값++; };
    if (a.id !== b.id) return no(where + ' 번호', a.id, b.id);
    fields(a, b, ['addresses', 'logs', 'contacts', 'lat', 'lng'], where);
    pairs(a.addresses, b.addresses, where + ' 주소').forEach(([x, y, w]) => { number(x.id, y.id, w); fields(x, y, ['id'], w); });
    pairs(a.logs, b.logs, where + ' 이력').forEach(([x, y, w]) => { number(x.id, y.id, w); refer(x.addressId, y.addressId, w); fields(x, y, ['id', 'addressId'], w); });
    pairs(a.contacts, b.contacts, where + ' 이전 담당자').forEach(([x, y, w]) => { refer(x.addressId, y.addressId, w); fields(x, y, ['addressId'], w); });
    const first = (a.addresses || []).find(x => !blank(x.lat)) || a, at = x => [blank(x.lat) ? null : x.lat, blank(x.lng) ? null : x.lng];
    if (js(at(b)) !== js(at(first))) no(where + ' 대표 좌표', at(first), at(b)); else if (js(at(a)) !== js(at(b))) out.대표좌표.push(a.id);
  };
  const keep = (list, group) => (list || []).filter(c => { if (!dropped.includes(group + '/' + c.id)) return true; out.중복처리++; return false; });
  const list = keep(before.customers, '목록'), trash = keep(before.trash, '휴지통'), other = byId(after.trash);
  same('고객사의 수와 순서', after.customers.map(c => c.id), list.map(c => c.id)); same('휴지통의 고객사', after.trash.map(c => c.id).sort(), trash.map(c => c.id).sort());
  list.forEach((c, i) => { if (after.customers[i]) customer(c, after.customers[i], '목록 ' + c.id); });
  trash.forEach(c => { if (other.has(c.id)) customer(c, other.get(c.id), '휴지통 ' + c.id); });
  walk(before.categories, after.categories, '분류'); walk(before.manualFolders, after.manualFolders, '폴더');
  const routes = d => (d.routeHistory || []).slice().sort((x, y) => x.id < y.id ? -1 : 1); walk(routes(before), routes(after), '이동 경로');
  return out;
}
const NOTHING = { 새번호: 0, 가리키는값: 0, 중복처리: 0, 대표좌표: [], 그밖: [] };
const strict = d => { const x = Object.assign({}, d); delete x.빈값; return x; };

// 문자발송이 읽는 값입니다(문자발송 업무 규칙의 「의존 필드 목록」). [위치, 값의 형식, 값] 으로 펼칩니다. 주소 번호는 새로 부여될 수
// 있으므로 그 고객사 안의 순서로 바꿉니다.
function contract(data) {
  const out = [], put = (where, o, names) => names.forEach(k => { if (!blank(o[k])) out.push([where + '.' + k, typeof o[k], o[k]]); });
  data.customers.forEach(c => {
    const at = id => (c.addresses || []).findIndex(a => a.id === id), w = 'customers[' + c.id + ']';
    put(w, c, ['name', 'owner', 'id', 'category', 'memo']);
    (c.addresses || []).forEach((a, i) => { put(w + '.addresses[' + i + ']', a, ['label', 'address', 'contactName', 'contactPhone']); if (!blank(a.id)) out.push([w + '.addresses[' + i + '].id', typeof a.id, '주소 ' + at(a.id)]); });
    (c.contacts || []).forEach((x, i) => { put(w + '.contacts[' + i + ']', x, ['name', 'phone']); if (!blank(x.addressId)) out.push([w + '.contacts[' + i + '].addressId', typeof x.addressId, '주소 ' + at(x.addressId)]); });
  });
  (data.trash || []).forEach(c => out.push(['trash[].id', typeof c.id, c.id]));
  return out.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] < b[2] ? -1 : 1);
}

// ── v6.05 화면 ── 이전 도구를 만들 때 쓴 「v6.05 시험」의 것입니다. handler 는 요청을 받아 서버의 응답을 돌려줍니다.
class App {
  constructor(html, handler, saved) {
    const self = this; this.toasts = []; this.notices = []; this.bar = null; this.sent = []; this.store = Object.assign({}, saved); this.els = {}; this.lists = {}; this.busy = 0;
    const element = id => {
      let text = '';
      const e = { id, value: '', innerHTML: '', className: '', dataset: {}, options: [], children: [], childElementCount: 0, checked: false, scrollLeft: 0,
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, remove() {}, focus() {}, blur() {}, click() {}, setAttribute() {}, getAttribute: () => null, closest: () => null, getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }) };
      Object.defineProperty(e, 'textContent', { get: () => text, set: v => { text = String(v); if (id === 'toast') self.toasts.push(text); } });
      e.style = new Proxy({}, { set(o, k, v) { o[k] = v; if (k === 'display') { if (id === 'save-fail-notice' && v === 'block') self.notices.push(text); if (id === 'load-fail-bar') self.bar = v === 'block' ? text : null; } return true; } });
      return e;
    };
    const get = id => this.els[id] || (this.els[id] = element(id));
    let now = Date.parse('2026-12-25T03:00:00.000Z'), seq = 0;
    class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(FakeDate.now()); } static now() { return now++; } }
    const math = Object.fromEntries(Object.getOwnPropertyNames(Math).map(k => [k, Math[k]])); math.random = () => (++seq % 997) / 997;
    const none = () => {};
    const context = {
      document: { getElementById: get, querySelector: () => null, querySelectorAll: q => this.lists[q] || [], createElement: () => element('새 요소'), addEventListener() {}, body: element('body'), hidden: false },
      localStorage: { getItem: k => k in self.store ? self.store[k] : null, setItem: (k, v) => { self.store[k] = String(v); }, removeItem: k => { delete self.store[k]; } },
      navigator: { userAgent: 'test' }, location: { href: 'test' }, history: { pushState() {}, back() {} }, addEventListener() {}, confirm: () => true, alert() {},
      console: { log: none, warn: none, error: none, info: none }, Date: FakeDate, Math: math, AbortController, URL, Blob, atob,
      // 재시도 간격은 기다리지 않고, 요청 제한 시간(10초 이상)과 안내를 거두는 시간은 울리지 않습니다.
      setTimeout: (f, ms) => { if (ms >= 1900) return 0; self.busy++; return setTimeout(() => { self.busy--; f(); }, 0); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
      kakao: { maps: { services: { Status: { OK: 'OK' }, Geocoder: class { addressSearch(a, done) { done([{ x: '127.2', y: '37.6' }], 'OK'); } } } } },
      fetch: async (url, o) => {
        self.busy++; const body = JSON.parse(o.body); self.sent.push(body); await null; self.busy--;
        const text = js(handler(body)); return { ok: true, status: 200, json: async () => JSON.parse(text) };
      }
    };
    context.window = context; context.globalThis = context; this.context = vm.createContext(context);
    vm.runInContext(html.match(/<script>\n([\s\S]*?)<\/script>/)[1], this.context);
    this.run("idToken = 'token:user1@example.com'; idTokenExp = 4102444800; currentUser = '태일';");
  }
  run(code) { return vm.runInContext(code, this.context); }
  el(id) { return this.context.document.getElementById(id); }
  async idle() { for (let quiet = 0; quiet < 5;) { await new Promise(r => setImmediate(r)); quiet = this.busy ? 0 : quiet + 1; } }
  async start() { await this.run('loadData()'); await this.idle(); }
  get data() { return JSON.parse(this.run('JSON.stringify({ customers, categories, routeHistory, trash, manualFolders })')); }
  // 수정 창에 고객사의 지금 값을 채운 뒤 일부를 고치고 저장합니다.
  async edit(id, more, phone) {
    const c = this.data.customers.find(x => x.id === id), v = Object.assign({ name: c.name, memo: c.memo || '', category: c.category }, more);
    this.el('f-name').value = v.name; this.el('f-memo').value = v.memo; this.el('f-category').value = v.category;
    this.lists['#f-addresses .addr-wrap'] = c.addresses.map((a, i) => { const f = { '.addr-label': a.label || '', '.addr-addr': a.address || '', '.addr-detail': a.detail || '', '.addr-contact-name': a.contactName || '', '.addr-contact-phone': i === 0 && phone ? phone : a.contactPhone || '' }; return { dataset: { addrId: a.id }, querySelector: q => ({ value: f[q] }) }; });
    this.run(`editingCustomerId = '${id}'`); await this.run('submitForm()'); await this.idle();
  }
}

// ── 이어서 쓰는 것 ──
const SCREEN_605 = 'rollback/v6.05:index.html', NEW_TABS = SR.TABLES.map(t => SR.TABS[t].title).concat('변경 기록', '저장 정보'), BACKUP = '데이터 (전환 전)';
const at = {}; // 앞 단계의 결과를 뒤 단계가 씁니다
const tool = name => { const r = at.server.call(name); if (r === KILL) throw new Error(name + ' 실행이 끊김'); return copy(r); };
const mode = () => at.server.book.values('저장 정보')[1][0];
const load = () => { const r = at.server.post({ action: 'load' }); if (!r.ok) throw new Error('조회 실패 ' + js(r)); return r; };
const TWO = [['user1@example.com', '태일'], ['user2@example.com', '정열']];
// 같은 기기 2대에서 v7.00 화면을 엽니다.
async function openScreens() {
  at.screens = at.devices.map((D, i) => { D.map.set('coway_user_v2', TWO[i][1]); return new Screen(D, { login: TWO[i][0] }).start(); }); at.all.push(...at.screens);
  await at.W.run(4000);
}
async function refresh() { await at.W.run(16000); for (const s of at.screens) { s.run('closeAllSheets()'); await at.W.run(1500); s.doc.fire('visibilitychange'); } await at.W.run(4000); }
const shownSame = (name, want) => at.screens.forEach((s, i) => { const d = compare(want, s.data); same(name + ' - 화면 ' + (i + 1), strict(d), NOTHING); });
const settled = name => at.screens.forEach((s, i) => { const x = s.state(); same(name + ' - 남은 것이 없음 ' + (i + 1), [x.waiting, x.asking, x.failed, s.device.keys('list_').length], [0, 0, 0, 0]); });
async function act(s, name, f, text) {
  s.toasts.length = 0; await f(s); await at.W.run(4000);
  check(name + ' - 성공 문구', s.toasts.some(t => t.includes(text)), s.toasts); await refresh();
}
async function editMemo(s, id, memo, phone) { s.run(`openDetail('${id}')`); await at.W.run(1200); s.run(`openEditSheet('${id}')`); await at.W.run(300); s.set('f-memo', memo); if (phone) s.doc.querySelectorAll('#f-addresses .addr-wrap')[0].querySelector('.addr-contact-phone').value = phone; s.tap('submitForm()'); }
const select = (s, ...ids) => { s.run("openSheet('list-sheet')"); s.run(`listSelectMode = true; selectedListIds = new Set(${js(ids)})`); };

const STEPS = {
  '1. 「이전 방식」 자료와 조회 응답': async () => {
    at.html605 = execFileSync('git', ['cat-file', 'blob', SCREEN_605], { cwd: ROOT, maxBuffer: 1e8 }).toString('utf8').replace(/\r/g, '');
    check('v6.05 화면', at.html605.includes('v6.05'), at.html605.length);
    const code = read(process.env.SERVER_CODE || path.join(ROOT, 'apps-script/Code.js')) + '\n' + read(process.env.MIGRATION_CODE || path.join(ROOT, 'apps-script/Migration.js'));
    const s = at.server = new Server(code, { name: '서버' });
    s.book.sheets.push({ id: 5, title: '데이터', rows: [['~1/1:' + js(oldData())]], rowCount: 1000, colCount: 26, frozen: 0, warningOnly: false });
    at.before = load(); same('조회 응답이 넣은 자료와 같음', js(at.before.data), js(oldData()));
  },
  '2. 이전 순서와 「새 방식」 조회 응답': async () => {
    ['checkPermissions', 'prepareTabs', 'inspectData'].forEach(tool);
    // 목록과 휴지통에 모두 있는 고객사는 대표가 「이전 확인 목록」에서 정합니다.
    const list = at.server.book.values('이전 확인 목록'), row = list.findIndex(r => r[6] === 'c7' && /모두 있는/.test(r[0])); check('정할 고객사가 목록에 있음', row > 0, list);
    at.server.book.setCell('이전 확인 목록', row, 5, '목록'); same('정한 뒤의 점검', tool('inspectData')['확인이 필요한 것'], 0);
    tool('setModeMoving'); same('「이전 중」에는 저장하지 않음', at.server.post({ action: 'save', payload: js(oldData()) }).error, 'save-blocked');
    tool('migrateData'); tool('setModeNew'); at.after = load(); same('저장 형식', [mode(), at.after.storageMode], ['새 방식', '새 방식']);
    same('자료의 묶음', Object.keys(at.after.data).sort(), Object.keys(at.before.data).sort());
    const d = compare(at.before.data, at.after.data, ['휴지통/c7']); at.diff = d;
    // 새 번호: 겹친 주소 1 · 번호 없는 주소 1 · 번호 없는 이력 10(목록 c1 ~ c7 의 8건, 휴지통 c8 · c9 의 2건).
    // 가리키는 값: 겹친 주소의 이력 1 · 이전 담당자 1
    same('허용하는 다섯 가지 차이만 있음', strict(d), { 새번호: 12, 가리키는값: 2, 중복처리: 1, 대표좌표: ['c6'], 그밖: [] }); check('빈 글자와 값 없음의 차이가 자료에 있음', d.빈값 > 0, d);
  },
  '2-1. 문자발송이 읽는 값': async () => {
    const kept = copy(at.before.data); kept.trash = kept.trash.filter(c => c.id !== 'c7');
    const r = at.server.postRaw(js({ action: 'load', idToken: 'token:user2@example.com' })), was = contract(kept), now = contract(r.data);
    same('요청과 응답의 형식', [r.ok, Array.isArray(r.data.customers), Array.isArray(r.data.trash)], [true, true, true]);
    check('비교한 값이 있음', ['name', 'owner', 'id', 'category', 'memo', 'label', 'address', 'contactName', 'contactPhone', 'phone', 'addressId'].every(k => was.some(x => x[0].endsWith('.' + k))), was.length);
    // 번호가 없던 주소 1개에 번호가 생기는 것은 허용하는 차이입니다. 그 밖에는 이름 · 형식 · 값이 모두 같아야 합니다.
    const only = (a, b) => { const has = new Set(b.map(js)); return a.filter(x => !has.has(js(x))); };
    same('이름 · 형식 · 값이 같음', [only(was, now), only(now, was), now.length - was.length], [[], [['customers[c5].addresses[1].id', 'string', '주소 1']], 1]); same('형식은 모두 글자', [...new Set(now.map(x => x[1]))], ['string']);
    // 값이 비어 있던 항목은 응답에 없거나 비어 있습니다. 다른 형식(숫자 · 참거짓)으로 바뀌지 않습니다.
    same('확인용 접속', at.server.postRaw(js({ action: 'ping', idToken: 'token:user2@example.com' })).ok, true);
  },
  '3. v7.00 화면 2대에서 사용': async () => {
    at.W = new World(null, null, at.server); at.devices = [at.W.device(), at.W.device()]; await openScreens(); shownSame('이전한 자료를 표시', at.after.data);
    const [A, B] = at.screens;
    await act(A, '수정', s => editMemo(s, 'c1', '새 방식 메모', '010-5555-5555'), '수정되었습니다');
    await act(B, '병합', s => { select(s, 'c2', 'c3'); s.run('openMergeConfirm()'); s.run('confirmMergeCustomers()'); }, '2개 고객사가 합쳐졌습니다');
    await act(A, '휴지통 이동', async s => { s.run("openDetail('c6')"); await at.W.run(50); s.run("deleteCustomer('c6')"); }, '삭제되었습니다');
    await act(B, '이력 추가', async s => { s.run("openSheet('daily-sheet', 'c1', '더미1', 'b1')"); await at.W.run(50); s.run("selectLogType('visit')"); s.set('daily-memo', '새 방식 이력'); s.run('submitDailyLog()'); }, '기록되었습니다');
    await act(A, '폴더로 이동', s => { select(s, 'c5'); s.run('openFolderPicker()'); s.run("assignSelectedToFolder('f2')"); }, '폴더로 이동했습니다');
    await act(B, '폴더 이름', s => { s.run("contextMenuFolderId = 'f1'; openFolderRenamePopup()"); s.set('folder-rename-input', '바뀐 폴더'); s.run('confirmFolderRename()'); }, '폴더 이름을 바꿨습니다');
    const d = at.used = load().data, c = byId(d.customers);
    same('남은 고객사와 휴지통', [d.customers.map(x => x.id), d.trash.map(x => x.id).sort()], [['c1', 'c2', 'c4', 'c5', 'c7'], ['c6', 'c8', 'c9']]);
    same('수정과 이력', [c.get('c1').memo, c.get('c1').addresses[0].contactPhone, c.get('c1').logs.map(l => l.memo).sort()], ['새 방식 메모', '010-5555-5555', ['둘째 줄\n있는 이력', '새 방식 이력', '첫 이력'].sort()]);
    same('병합', [c.get('c2').addresses.map(a => a.id), c.get('c2').logs.map(l => l.memo).sort()], [['a2', 'b2', 'a3'], ['이력2', '이력3']]);
    same('폴더', [c.get('c5').manualFolderId, d.manualFolders.map(f => f.name)], ['f2', ['폴더2', '바뀐 폴더']]);
    shownSame('두 화면이 서버와 같음', d); settled('사용한 뒤');
  },
  '4. 역변환과 v6.05 화면': async () => {
    at.version = at.W.version(); at.screens.forEach(s => s.die()); tool('setModeMoving'); tool('reverseMigration'); tool('setModeOld'); same('저장 형식', mode(), '이전 방식');
    const old = load().data; same('조회 응답이 3 의 마지막 자료와 같음', strict(compare(at.used, old)), NOTHING);
    // 첫째 기기에서 v6.05 화면을 엽니다. 기기의 저장소를 v7.00 화면과 함께 씁니다.
    const D = at.devices[0], open = () => new App(at.html605, b => copy(at.server.postRaw(js(b))), Object.fromEntries(D.map)), a = open(); await a.start();
    same('자료를 불러옴', [a.run('serverLoaded'), a.bar], [true, null]);
    // v6.05 화면은 불러온 뒤 이전 담당자 목록(contacts)을 주소의 담당자로 옮기고 목록을 비웁니다. 주소에 담당자가 이미 있으면 비우기만 합니다.
    const want = copy(at.used), c = byId(want.customers); Object.assign(c.get('c4').addresses[0], { contactName: '이전담당', contactPhone: '010-2222-2222' }); want.customers.forEach(x => { x.contacts = []; });
    same('화면의 자료가 3 의 마지막 자료와 같음', strict(compare(want, a.data)), NOTHING);
    a.toasts.length = 0; await a.edit('c1', { memo: '되돌린 뒤 메모' }, '010-6666-6666'); check('수정 1건 저장', a.toasts.includes('수정되었습니다') && !a.notices.length, [a.toasts, a.notices]);
    const next = at.old = load().data, one = next.customers.find(x => x.id === 'c1'); same('서버에 저장됨', [one.memo, one.addresses[0].contactPhone], ['되돌린 뒤 메모', '010-6666-6666']);
    // 수정한 고객사 외에는 그대로입니다. 수정한 고객사의 좌표는 저장할 때 다시 구한 값입니다.
    const rest = d => Object.assign({}, d, { customers: d.customers.filter(x => x.id !== 'c1') }); same('다른 고객사는 그대로', strict(compare(rest(want), rest(next))), NOTHING); same('이력은 그대로', one.logs, old.customers.find(x => x.id === 'c1').logs);
    const again = open(); await again.start(); same('다시 열어도 같음', strict(compare(next, again.data)), NOTHING);
    Object.keys(again.store).forEach(k => D.map.set(k, again.store[k]));
  },
  '5. 다시 전환하고 v7.00 화면': async () => {
    // 새 탭 8개와 「데이터 (전환 전)」 탭의 이름을 바꾸고 처음부터 실행합니다.
    const book = at.server.book, moved = NEW_TABS.concat(BACKUP); same('정리할 탭이 모두 있음', moved.filter(t => !book.sheet(t)), []);
    book.sheets = book.sheets.map(s => moved.includes(s.title) ? Object.assign({}, s, { title: s.title + ' (보관)' }) : s);
    ['prepareTabs', 'inspectData', 'setModeMoving', 'migrateData', 'setModeNew'].forEach(tool); const d = load(); same('저장 형식', d.storageMode, '새 방식');
    same('4 의 자료가 그대로 이전됨', strict(compare(at.old, d.data)), NOTHING);
    check('자료의 버전 번호가 앞의 전환 때보다 작음', at.W.version() < at.version, [at.W.version(), at.version]); // 같은 기기에 앞의 자료가 남아 있는 조건입니다.
    await at.W.run(60000); await openScreens();
    at.screens.forEach((s, i) => { const c = s.customer('c1'); same('v6.05 의 수정을 표시 - 화면 ' + (i + 1), [c.memo, c.addresses[0].contactPhone], ['되돌린 뒤 메모', '010-6666-6666']); });
    shownSame('모든 자료가 서버와 같음', d.data); settled('다시 전환한 뒤');
    await act(at.screens[1], '다시 전환한 뒤 수정', s => editMemo(s, 'c1', '다시 전환한 뒤 메모'), '수정되었습니다');
    same('서버와 다른 화면에 표시', [load().data.customers.find(c => c.id === 'c1').memo, at.screens[0].customer('c1').memo], ['다시 전환한 뒤 메모', '다시 전환한 뒤 메모']); settled('마지막');
  }
};

(async () => {
  let errors = 0, skipped = 0, done = false; const stray = [], names = Object.keys(STEPS); at.all = [];
  process.on('exit', () => { if (!done) { console.log('[오류] ' + current + ' — 시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray.push(String(e && e.stack || e)); });
  for (const name of names) {
    if (errors) { skipped++; console.log('[생략] ' + name + ' — 앞 단계의 오류로 실행하지 못함'); continue; }
    current = name; let error = null; const from = at.all.length;
    try { await STEPS[name](); } catch (e) { error = e; errors++; }
    const thrown = at.all.flatMap(s => s.errors.splice(0)); check('화면에서 난 오류 없음', !thrown.length, [...new Set(thrown)].join(' | '));
    if (stray.length) { errors += stray.length; console.log('[오류] ' + name + ' — 처리하지 않은 예외 ' + stray.splice(0).join(' | ')); }
    const mine = results.filter(r => r.no === name), bad = mine.filter(r => !r.ok);
    if (error) console.log('[오류] ' + name + ' — ' + (process.env.V ? error.stack : String(error).slice(0, 600)));
    console.log((bad.length || error ? '[실패] ' : '[통과] ') + name + ' — 확인 ' + mine.length + (bad.length ? ' · 실패 ' + bad.length : ''));
    bad.forEach(b => console.log('    ✗ ' + b.name + ' — ' + b.got.slice(0, 900)));
  }
  at.all.forEach(s => s.die()); done = true;
  const failed = results.filter(r => !r.ok).length;
  if (at.diff) console.log('이전의 허용한 차이 ' + js(at.diff));
  console.log('합계 단계 ' + names.length + ' · 확인 ' + results.length + ' · 실패 ' + failed + ' · 오류 ' + errors + ' · 생략 ' + skipped);
  process.exitCode = failed || errors || skipped ? 1 : 0;
})();
