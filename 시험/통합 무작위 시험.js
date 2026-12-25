/**
 * 통합 무작위 시험 - 기기 3대(하나는 창 두 개)에서 화면(index.html) 전체를 실행하고, 화면의 기능과 버튼으로 무작위 동작을
 * 반복합니다. 통신이 끊기고 앱이 닫히는 상황을 함께 만들며, 서버는 실제 코드(apps-script\Code.js)입니다. 더미 자료만 씁니다.
 *
 *   node "시험/통합 무작위 시험.js" 2000 1       횟수 · 첫 종자
 * 환경 변수 V=1 이면 어긋난 사례를 보이고, SCREEN_HTML · SERVER_CODE 로 다른 화면과 서버 파일을 지정할 수 있습니다.
 *
 * 앞의 12개 판정은 「화면 무작위 시험.js」와 같은 정의입니다. 그 시험은 저장 대기 구간에 자료를 직접 넣고, 이 시험은 사용자가
 * 화면에서 실행하는 순서(창을 열고 · 입력하고 · 저장하고 · 확인 필요 창에서 고름)를 그대로 거칩니다.
 */
'use strict';
const crypto = require('crypto');
const { World, SR, SQ, copy } = require('./모의 기기.js');
const { Screen } = require('./모의 화면.js');

const js = v => JSON.stringify(v);
const so = o => Object.keys(o).sort().reduce((r, k) => (o[k] === undefined || o[k] === null || (r[k] = o[k]), r), {});
const rng = s => () => (s = (s * 48271) % 2147483647) / 2147483647;
const none = v => v === undefined || v === null || v === '';
const keyOf = (t, id, f, v) => [t, id, f, none(v) ? '' : typeof v === 'object' ? js(v) : String(v)].join('|');
let uid = 0;

// 주소마다 다른 좌표를 줍니다. 좌표에서 주소를 되찾아 「좌표어긋남」을 판정합니다.
const points = new Map(), labels = new Map();
function point(address) {
  if (!points.has(address)) { const n = points.size + 1, p = { lat: 33 + n / 1e6, lng: 126 + n / 1e6 }; points.set(address, p); labels.set(p.lat + '/' + p.lng, address); }
  return points.get(address);
}

const JUDGED = ['유실이력', '유실수정', '묻지않고덮음', '부활', '고아', '기기불일치', '반쪽병합', '의도없는주소삭제', '미전송', '막힘', '다시열기오류', '좌표어긋남', '화면오류', '태그실행', '입력변경', '잘못된성공', '이력중복'];
const COUNTED = ['회차', '추적한이력', '추적한수정', '성공문구확인', '기록못함을알린뒤닫힘', '저장실행전닫힘', '저장하지않는다고알림', '엑셀제외알림', '엑셀충돌선택', '오래된화면이력', '교체뒤손상문구', '요청끊김', '응답끊김', '나중에도착', '닫힘', '다시열기비교', '저장뒤확인실패', '공간부족', '손상주입', '손상감지', '충돌응답', '좌표지연', '좌표실패', '분류삭제로바뀜'];
// 한 번도 실행되지 않은 동작이 있으면 실패로 처리합니다.
const ACTS = ['고객사추가', '이름중복새로등록', '이름중복주소추가', '수정창저장', '이름수정', '메모수정', '분류수정', '소유자수정', '주소값수정', '주소추가', '주소삭제', '컨택기록', '휴지통이동', '여러건삭제', '복원', '영구삭제', '병합', '주소분리', '폴더생성', '폴더이동', '폴더에서빼기', '폴더를만들어이동', '폴더이름변경', '폴더해체', '폴더와고객사삭제', '분류저장', '분류추가', '분류이름변경', '분류삭제', '경로저장', '경로삭제', '자료내보내기', '자료가져오기', '이전파일가져오기', '엑셀가져오기', '이전엑셀가져오기', '신규주소이력', '공용이력', '확인필요선택', '건너뛴항목확인', '앱복귀', '다시열기', '수정창을연뒤다른기기가저장', '관리창을연뒤다른기기가저장'];
const t = {}, did = {}; JUDGED.concat(COUNTED).forEach(k => { t[k] = 0; }); ACTS.forEach(k => { did[k] = 0; });
const say = (k, s, ...m) => { t[k]++; if (t[k] <= 3 && process.env.V) console.log(k, '종자', s, ...m); };

// 시트에 저장된 행 그대로입니다. 조회 응답은 소속을 잃은 행을 보여 주지 않으므로 판정에는 시트를 씁니다.
function raw(server) {
  const out = SR.emptyTables();
  for (const z of SR.TABLES) {
    const def = SR.TABS[z], v = server.book.values(def.title);
    for (const r of v.slice(1)) {
      const cells = Object.fromEntries(v[0].map((x, i) => [x, r[i] === undefined ? '' : r[i]]));
      if (cells[def.idTitle] !== '') out[z][cells[def.idTitle]] = SR.fromCells(z, cells);
    }
  }
  return out;
}
const byId = a => a.map(so).sort((x, y) => x.id < y.id ? -1 : 1);
const canon = d => js([d.customers, d.trash].map(q => byId(q.map(c => Object.assign({}, c, { addresses: byId(c.addresses), logs: byId(c.logs) })))).concat([byId(d.categories), byId(d.manualFolders), byId(d.routeHistory)]));
const screenOf = data => canon(SR.assemble(SR.flatten(data)));
// 다시 열기 비교에만 씁니다. 분류를 삭제한 뒤 저장이 끝날 때까지는 고객사 자료에 이전 분류가 남아 있을 수 있고, 다시 열면 「미분류」로
// 만들어질 수 있습니다. 화면에는 두 경우 모두 「미분류」로 표시되므로 같은 값으로 봅니다.
const asShown = data => { const d = copy(data); d.customers.forEach(c => { if (!none(c.category) && !d.categories.some(x => x.id === c.category)) c.category = 'cuc'; }); return d; };
function gap(a, b) { if (!a || !b) return '자료 없음 ' + !!a + ' ' + !!b; let i = 0; while (a[i] === b[i]) i++; return i + '\n  ' + a.slice(Math.max(0, i - 160), i + 160) + '\n  ' + b.slice(Math.max(0, i - 160), i + 160); }

// 화면의 함수가 불리는 때를 알기 위한 것입니다. 원래 함수를 그대로 부르고 값은 바꾸지 않습니다.
const HOOKS = `{
  Math.random = () => __hook.random(); // 같은 종자가 언제나 같은 순서로 실행되게 합니다.
  const wrap = (f, name) => function (...a) { return __hook[name](() => f.apply(this, a), a); };
  ensureUncategorized = wrap(ensureUncategorized, 'shown');
  saveEditedCustomer = wrap(saveEditedCustomer, 'form');
  saveNewCustomer = wrap(saveNewCustomer, 'form');
  _finishSubmitFormAfterDupChoice = wrap(_finishSubmitFormAfterDupChoice, 'form');
  renderReimportPreview = wrap(renderReimportPreview, 'preview');
  _planReimport = wrap(_planReimport, 'excel');
  planImport = wrap(planImport, 'plan');
  serverNoticeText = wrap(serverNoticeText, 'notices');
  saveQueue.start = wrap(saveQueue.start, 'start');
  saveQueue.save = wrap(saveQueue.save, 'save');
  saveQueue.answer = wrap(saveQueue.answer, 'answer');
}`;
const GEO_FAIL = '의도한 좌표 변환 실패';
const DAMAGED = '없어진 자료를 되돌렸습니다';
const BROKEN = ['저장하지 못했습니다. 화면을 새로 고쳐주세요', '화면을 다시 그리지 못했습니다. 새로 고쳐주세요', '읽을 수 없는 저장 대기를 따로 보관했습니다'];
const SUCCESS = [/^수정되었습니다$/, /^고객사가 추가되었습니다$/, /^기존 고객사에 주소가 추가되었습니다$/, /^삭제되었습니다 \(휴지통/, /^기록되었습니다$/, /^별도 고객사로 분리되었습니다$/, /^폴더 이름을 바꿨습니다$/, /^폴더와 고객사 \d+개를 삭제했습니다/, /^폴더로 이동했습니다$/, /^폴더에서 뺐습니다$/, /^폴더를 만들었습니다$/, /^폴더를 해체했습니다$/, /^\d+개 고객사가 합쳐졌습니다$/, /^\d+개 삭제되었습니다/, /^복원되었습니다$/, /^영구 삭제되었습니다$/, /^분류가 저장되었습니다$/, /^데이터를 가져왔습니다/, /^가져오기 반영 완료$/];
// 누른 뒤 좌표를 구하고 나서 저장하는 기능의 성공 문구입니다.
const SUCCESS_OF = { edit: /^수정되었습니다$/, add: /^고객사가 추가되었습니다$|^기존 고객사에 주소가 추가되었습니다$/, excel: /^가져오기 반영 완료$/ };
// 저장하지 않는다고 알리는 문구입니다.
const REFUSED = ['저장할 고객사가 없어 저장하지 않았습니다', '수정하던 주소가 다른 고객사로 옮겨져 저장하지 않았습니다', '저장 처리 중입니다. 잠시 기다려주세요', '다른 저장을 처리하는 중입니다', '이름을 바꿀 폴더가 없습니다', '선택된 항목이 없습니다', '파일 내용을 반영할 수 없어 아무것도 바꾸지 않았습니다'];
const ADDR = { label: 'addr-label', address: 'addr-addr', detail: 'addr-detail', contactName: 'addr-contact-name', contactPhone: 'addr-contact-phone' };
const TRACKED = { cust: ['name', 'memo', 'category', 'owner', 'manualFolderId'], addr: Object.keys(ADDR), cat: ['name', 'color'], folder: ['name'], log: ['memo', 'type', 'date'], route: ['label'] };

class Run {
  constructor(seed) {
    const R = this.R = rng(seed * 7919 + 3); this.seed = seed;
    this.R2 = rng(seed * 6007 + 11); // 저장을 실행하기 전에 앱이 닫히는 상황에만 씁니다. 다른 동작의 순서를 바꾸지 않기 위함입니다.
    const a = id => Object.assign({ id, label: '본점', address: '더미로 ' + id, detail: '1층', contactName: '담당' + id, contactPhone: '010-1111-1111' }, /^b[03]$/.test(id) ? {} : point('더미로 ' + id));
    const init = {
      customers: [...Array(6)].map((_, i) => Object.assign({ id: 'c' + i, name: i === 1 ? '처음1 <b>굵게</b>' : '처음' + i, category: i % 2 ? 'k1' : 'k2', memo: '처음메모' + i, owner: i % 3 ? '태일' : '정열', createdAt: '2026-01-01T00:00:00.000Z', addresses: [a('a' + i), a('b' + i)], logs: [{ id: 'l' + i, type: 'call', date: '2026-12-01', memo: '처음이력' + i, addressId: 'a' + i }] }, i === 4 ? { manualFolderId: 'f1' } : {})),
      trash: [], categories: [{ id: 'k1', name: '처음분류1', color: '#111111' }, { id: 'k2', name: '처음분류2', color: '#222222' }, { id: 'k3', name: '처음분류3', color: '#333333' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }],
      manualFolders: [{ id: 'f1', name: '처음폴더1' }], routeHistory: []
    };
    // 주소와 이력이 없는 고객사입니다. 엑셀에는 주소 번호가 없는 행 하나로 내보냅니다.
    init.customers.push({ id: 'c6', name: '처음6', category: 'k1', memo: '처음메모6', owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: [], logs: [] });
    const W = this.W = new World(init, R), clock = W.clock;
    // 서버의 시각과 번호도 종자를 따르게 합니다.
    W.server.context.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.now()); } static now() { return clock.now(); } };
    let n = 0; crypto.randomUUID = () => 'uuid' + (++n);
    this.calm = false; this.h = []; this.tick = 0; this.lastAt = 0; this.once = new Set();
    this.S = { want: [], ed: new Map(), half: [], toldKeys: new Set(), toldValues: new Set(), delA: new Set(), restored: new Set(), shown: new Map(), changedByServer: new Set(), oldLogs: new Set() };
    this.files = []; this.books = []; this.names = new Map(); this.byAt = new Map();
    // 화면은 여기서 난 오류를 통신 오류로 처리하므로, 처음 난 오류를 보관했다가 그 회차를 오류로 셉니다.
    this.odd = null;
    const serve = this.W.serve.bind(this.W); this.W.serve = (body, email) => { try { return this.serve(serve, body, email); } catch (e) { this.odd = this.odd || e; throw e; } };
    const one = (device, name, email, user) => ({ device, name, email, user, win: null, saves: [], ui: null, sub: null, doing: null, saving: null, cap: null, view: null });
    const [d1, d2, d3] = [0, 0, 0].map(() => this.W.device());
    this.slots = [one(d1, 'A', 'user1@example.com', '태일'), one(d2, 'B', 'user2@example.com', '정열'), one(d3, 'C1', 'user2@example.com', '정열'), one(d3, 'C2', 'user2@example.com', '정열')];
    this.devices = [d1, d2, d3];
  }
  pick(a) { return a[Math.floor(this.R() * a.length)]; }
  first(k, id, ...m) { if (!this.once.has(k + id)) { this.once.add(k + id); say(k, this.seed, ...m); } }
  // 서로 겹치지 않는 값입니다. 일부에는 태그 · 따옴표 · 줄바꿈을 넣습니다.
  value(lines) {
    const v = 'v' + (++uid), x = this.R();
    if (x < .15) return v + ' <b>굵게</b>';
    if (x < .25) return v + ' "><b>굵게</b>';
    if (x < .35) return v + " ');HIT=1;('끝";
    if (x < .5 && lines) return v + '\n둘째 줄 <b>굵게</b>';
    return v;
  }
  phone() { const n = ++uid; return `010-${String(n % 10000).padStart(4, '0')}-${String(Math.floor(n / 10000) % 10).repeat(4)}`; }

  // ── 서버 ── 「화면 무작위 시험.js」와 같습니다.
  serve(serve, body, email) {
    if (body.action !== 'apply') return serve(body, email);
    const W = this.W, before = raw(W.server);
    if (!this.calm && this.R() < .03) this.spoil(body);
    const r = serve(body, email); W.server.hooks.afterBatch = null;
    if (!r.ok && !['conflict', 'reject', 'verify'].includes(r.outcome)) throw new Error('예상하지 않은 응답 ' + js(r) + ' ' + W.server.errors.slice(-1));
    if (!r.ok && r.outcome === 'reject' && r.error !== 'discarded') throw new Error('예상하지 않은 거부 ' + js(r));
    if (r.outcome === 'conflict') t.충돌응답++;
    if (r.outcome === 'verify') t.저장뒤확인실패++;
    (r.notices || []).forEach(x => this.S.changedByServer.add(x.kind + x.id));
    this.record(before, raw(W.server), r.ok, r.notices);
    if (r.ok && !r.again) for (const o of body.changes) if (o.set && o.set.cid) {
      const [from, to] = o.set.cid;
      if (!body.changes.some(p => p.t === 'cust' && ((p.k === 'merge' && p.id === from) || (p.k === 'add' && p.id === to)))) this.S.half.push(o);
    }
    return r;
  }
  // 저장 뒤 확인 실패: 이번에 쓴 칸 하나를 다른 값으로 바꿔 놓습니다.
  spoil(body) {
    // 서버의 값이 이미 요청의 값과 같으면 서버는 그 칸을 쓰지 않으므로 고르지 않습니다. 쓰지 않은 칸이 바뀌면 서버가 되돌릴 수 없어
    // 저장을 중단하며, 이는 시트를 직접 고친 경우이므로 이 시험의 상황이 아닙니다.
    const book = this.W.server.book, list = [], now = raw(this.W.server);
    for (const o of body.changes) if (o.k === 'set') for (const f of ['memo', 'name', 'contactPhone', 'contactName', 'address']) if (o.set[f] && o.set[f][1] && now[o.t][o.id] && !SR.eq(now[o.t][o.id][f], o.set[f][1])) list.push([o, f]);
    if (!list.length) return;
    const [o, f] = this.pick(list), def = SR.TABS[o.t], title = def.columns.find(x => x[1] === f)[0];
    let done = false;
    this.W.server.hooks.afterBatch = () => {
      if (done) return; done = true;
      const v = book.values(def.title), c = v[0].indexOf(title), r = v.findIndex((x, i) => i && x[v[0].indexOf(def.idTitle)] === o.id);
      if (r > 0 && v[r][c] === o.set[f][1]) book.setCell(def.title, r, c, '다른 값');
    };
  }
  // 저장 전후의 시트를 비교해 저장 기록(h)을 만듭니다.
  // 삭제된 분류의 고객사를 서버가 「미분류」로 바꾼 것은 사용자의 수정이 아닙니다. 서버의 알림과 고객사 · 새 값이 같은 변경만 대상으로
  // 합니다. 알림의 이전 값이 저장하기 전의 값이면 byServer 를 표시하고, 이번 요청이 넣은 값이면 그 값(want)으로 판정합니다.
  record(before, after, ok, notices) {
    const auto = (id, f, from, to) => {
      const n = f === 'category' && (notices || []).find(x => x.kind === 'category-missing' && x.id === id && SR.eq(x.to, to));
      return !n ? {} : SR.eq(n.from, from) ? { byServer: true } : { want: n.from };
    };
    const h = [], skip = new Set(['updatedAt', 'updatedBy', 'by', 'at', 'order', 'gone', 'into', 'deletedAt', 'lat', 'lng']), cleared = new Set();
    for (const id of Object.keys(before.cust)) {
      if (!after.cust[id]) throw new Error('고객사 행이 없어짐');
      if (after.cust[id].status !== SR.PURGED || before.cust[id].status === SR.PURGED) continue;
      const kids = ['addr', 'log'].flatMap(z => Object.keys(before[z]).filter(i => before[z][i].cid === id && !before[z][i].gone));
      kids.forEach(i => cleared.add(i)); h.push({ t: 'cust', id, purge: kids });
    }
    for (const z of ['cust', 'addr', 'log', 'cat', 'folder']) for (const id of Object.keys(after[z])) {
      const b = before[z][id], a = after[z][id];
      if (!b) { h.push({ t: z, id, add: a }); continue; }
      if (a.gone) { if (!b.gone && !cleared.has(id)) h.push({ t: z, id, del: b }); continue; }
      if (z === 'cust' && a.status === SR.PURGED) continue;
      for (const f of new Set(Object.keys(b).concat(Object.keys(a)))) {
        if (skip.has(f) || SR.eq(b[f], a[f]) || (f === 'status' && a.status === SR.MERGED)) continue;
        h.push(Object.assign({ t: z, id, f, prev: b[f] ?? null, to: a[f] ?? null }, z === 'cust' ? auto(id, f, b[f], a[f]) : {}));
      }
      if (z === 'cust' && a.status === SR.MERGED && b.status !== SR.MERGED) h.push({ t: z, id, merge: a.into, prev: b });
    }
    if (!ok && h.length) throw new Error('저장하지 않은 요청이 시트를 바꿈');
    this.h.push(...h);
  }

  // ── 창 ──
  open(slot) {
    const run = this, R = this.R, D = slot.device; D.releaseDelay = this.calm || R() < .7 ? 0 : 1500;
    D.map.set('coway_user_v2', slot.user);
    const w = slot.win = new Screen(D, {
      login: slot.email, seenErrors: 0, began: false, seenFirst: false, injected: false,
      pingNet: this.calm || R() < .95 ? null : 'cut',
      net(action) {
        const before = Math.floor(R() * 900), after = Math.floor(R() * 900), x = R();
        if (run.calm) return { before, after };
        if (x < .1) { if (action === 'apply') t.요청끊김++; return { before, cut: true }; }
        if (x < .2) { if (action === 'apply') t.응답끊김++; return { before, after, cutReply: true }; }
        if (x < .27 && action === 'apply') { t.나중에도착++; return 'late'; }
        return { before, after };
      },
      geo(address) {
        const x = R(), p = point(address);
        if (run.calm) return p;
        if (x < .1) { t.좌표실패++; if (x < .05) throw new Error(GEO_FAIL); return null; }
        if (x < .4) { t.좌표지연++; return new Promise(ok => run.W.clock.set(() => ok(p), Math.floor(R() * 4000))); }
        return p;
      },
      // 기록 직후 앱 종료
      at(kind, key) { if (kind !== 'write' || !key.startsWith(SQ.PREFIX) || this.dead || run.calm || R() >= .006) return; run.closing(slot); this.die(); }
    });
    const push = w.toasts.push.bind(w.toasts);
    w.toasts.push = text => { if (!w.dead) this.toasted(slot, w, text); return push(text); };
    const during = (go, rec) => { const old = slot.doing; slot.doing = rec; try { return go(); } finally { slot.doing = old; } };
    w.box.__hook = {
      random: R,
      shown: go => { const r = go(); this.shown(slot, w); return r; },
      form: go => during(go, slot.sub),
      preview: (go, a) => { slot.view = copy(a[0]); return go(); },
      excel: go => { const r = go(); slot.next = slot.sub; return r; }, // 바로 이어지는 저장이 엑셀 가져오기의 저장입니다
      plan: go => (slot.plan = go()),
      notices: (go, a) => { this.noticed(w, copy(a[0])); return go(); },
      start: go => { w.began = true; return go(); },
      save: (go, a) => this.saved(slot, w, copy(a[0] || {}), go),
      answer: (go, a) => this.answered(slot, w, a, go)
    };
    w.run(HOOKS);
    w.start();
    return w;
  }
  // 화면의 자료가 새것으로 바뀐 때입니다.
  shown(slot, w) {
    const data = w.data; slot.cap = SR.flatten(data); w.injected = false;
    if (!w.began || w.seenFirst) return;
    w.seenFirst = true;
    if (slot.before) { t.다시열기비교++; const first = screenOf(asShown(data)); if (first !== slot.before) say('다시열기오류', this.seed, slot.name, gap(first, slot.before)); }
    slot.before = null;
  }
  // 서버가 없어진 분류나 폴더를 바꾸어 저장하고 화면이 알린 것입니다. 서버에 있다가 삭제된 분류나 폴더이고 알림을 받은 그 값만 알린 것으로 봅니다.
  noticed(w, notices) {
    const T = raw(this.W.server);
    for (const x of notices || []) if (x.kind === 'category-missing' || x.kind === 'folder-missing') {
      const f = x.kind === 'category-missing' ? 'category' : 'manualFolderId', z = f === 'category' ? 'cat' : 'folder';
      for (const q of this.W.requests) if (q.win === w && q.action === 'apply') for (const o of q.changes) {
        if (o.t !== 'cust' || o.id !== x.id) continue;
        const v = o.row ? o.row[f] : o.set && o.set[f] && o.set[f][1];
        if (v && T[z][v] && T[z][v].gone) this.S.toldKeys.add(keyOf('cust', o.id, f, v));
      }
    }
  }
  toasted(slot, w, text) {
    if (BROKEN.includes(text)) say('다시열기오류', this.seed, slot.name, text); // 읽지 못하는 목록과 저장 실행의 오류도 오류로 셉니다.
    // 손상을 넣은 뒤 화면 자료가 교체될 때까지 표시된 문구는 넣은 손상의 것입니다(완화한 판정 - 사유: 손상을 찾은 저장은 화면
    // 자료를 바로 교체하고, 문구는 서버의 답을 받은 뒤에 표시합니다. 교체된 뒤의 문구는 교체되기 전에 실행한 그 저장이 끝날
    // 때까지, 그 저장이 표시할 수 있는 횟수까지만 받아들이고 따로 셉니다).
    if (text === DAMAGED) {
      t.손상감지++; const mine = slot.saves.find(s => s.win === w && s.texts > 0); if (mine) mine.texts--;
      if (!w.injected) { if (mine) t.교체뒤손상문구++; else say('화면오류', this.seed, slot.name, '손상을 넣지 않았는데 ' + text); }
    }
    if (SUCCESS.some(x => x.test(text))) this.succeeded(slot, w, text);
  }
  // 성공 문구가 표시된 때에, 그 저장의 변경이 서버나 이 기기의 목록에 모두 있는지 봅니다.
  succeeded(slot, w, text) {
    t.성공문구확인++;
    const s = slot.saves.filter(x => x.win === w && x.done && !x.acked && (x.result === 'saved' || (x.result === 'failed' && /^데이터를 가져왔습니다/.test(text)))).sort((a, b) => b.done - a.done)[0];
    if (!s) { say('잘못된성공', this.seed, slot.name, text, '저장된 것이 없음'); return; }
    s.acked = true;
    const T = raw(this.W.server), kept = this.keptOps(slot.device), S = this.S;
    const waits = (o, f, v) => kept.some(p => p.t === o.t && p.id === o.id && p.k === o.k && (f === undefined || (p.set && p.set[f] && SR.eq(p.set[f][1], v))));
    const lost = [];
    for (const o of s.ops) {
      const row = T[o.t][o.id];
      if (o.k === 'set') {
        for (const f of TRACKED[o.t].concat(o.t === 'cust' ? ['status'] : [])) {
          if (!o.set[f]) continue;
          const v = o.set[f][1];
          if ((row && SR.eq(row[f], v)) || this.h.some(x => x.t === o.t && x.id === o.id && x.f === f && SR.eq(x.to, v)) || waits(o, f, v)) continue;
          if ((f === 'category' && S.changedByServer.has('category-missing' + o.id)) || (f === 'manualFolderId' && S.changedByServer.has('folder-missing' + o.id))) continue;
          lost.push([o.t, o.id, f, v]);
        }
      } else if (o.k === 'add' ? !row && o.t !== 'route' : o.k === 'del' ? row && !row.gone && !this.h.some(x => x.t === o.t && x.id === o.id && x.del) : o.k === 'merge' ? !row || ![SR.MERGED, SR.PURGED].includes(row.status) : !row || row.status !== SR.PURGED) { if (!waits(o)) lost.push([o.t, o.id, o.k]); }
    }
    // 사용자가 입력했으나 저장 함수에 넘어가지 않은 값
    const passed = this.keysOfOps(s.ops);
    s.wants.forEach(x => { if (x.id ? !passed.keys.has(keyOf(x.t, x.id, x.f, x.v)) : !passed.values.has(x.v)) lost.push(['넘기지 않음', x.t, x.id, x.f, x.v]); });
    if (lost.length) say('잘못된성공', this.seed, slot.name, text, js(lost.slice(0, 3)));
  }
  keptOps(D) {
    const out = [];
    for (const k of D.keys('list_')) { const l = JSON.parse(D.map.get(k)); l.q.concat(l.confirmed).forEach(e => out.push(...e.ops)); }
    for (const k of D.keys('failed_')) { const f = JSON.parse(D.map.get(k)); if (f.ops) out.push(...f.ops); }
    return out;
  }
  keysOfOps(ops) {
    const keys = new Set(), values = new Set();
    const put = (o, f, v) => { keys.add(keyOf(o.t, o.id, f, v)); if (typeof v === 'string') values.add(v); };
    ops.forEach(o => { keys.add(o.k + '|' + o.t + '|' + o.id); if (o.set) Object.keys(o.set).forEach(f => put(o, f, o.set[f][1])); if (o.row) Object.keys(o.row).forEach(f => put(o, f, o.row[f])); });
    return { keys, values };
  }
  tell(ops) { const x = this.keysOfOps(ops); x.keys.forEach(k => this.S.toldKeys.add(k)); x.values.forEach(v => this.S.toldValues.add(v)); }

  // 화면이 저장 함수를 부른 때입니다. 이 저장으로 바뀌는 항목마다 사용자가 본 값을 적어 둡니다.
  saved(slot, w, intent, go) {
    const S = this.S, before = slot.cap, cur = SR.flatten(w.data), rec = slot.doing || slot.next || null;
    slot.next = null;
    // 모든 창의 저장마다 시각을 다르게 하여, 확인 필요 창의 물음이 어느 저장의 것인지 구별합니다.
    this.W.clock.t = this.lastAt = Math.max(this.W.clock.t, this.lastAt) + 1;
    const d = SR.diff(before, cur, intent), ops = copy(d.ops);
    // 손상을 찾은 저장 하나는 문구를 두 번까지 표시합니다. 자신의 결과와, 같은 때 처리하던 다른 저장의 결과입니다.
    const damaged = d.odd > 0;
    if (damaged && !w.injected) say('화면오류', this.seed, slot.name, '손상을 넣지 않았는데 까닭 없이 없어진 자료 ' + d.odd + '건');
    if (rec && rec.oldLogs) ops.forEach(o => { if (o.k === 'add' && o.t === 'log' && rec.oldLogs.has(this.logKey(o.row))) S.oldLogs.add(o.id); });
    slot.cap = cur;
    for (const x of [before, cur]) for (const z of ['cat', 'folder']) for (const id in x[z]) this.names.set(x[z][id].name, id); // 이름은 서로 겹치지 않습니다.
    // 병합을 실행하지 않았는데 고객사에서 떨어져 나온 주소나 이력
    for (const g of SR.buildGroups(ops)) for (const o of g.ops) if (o.set && o.set.cid && !cur.cust[o.set.cid[0]] && before.cust[o.set.cid[0]] && !g.ops.some(p => p.k === 'merge' && p.id === o.set.cid[0])) S.half.push(o);
    const seen = rec && rec.seen;
    for (const o of ops) if (o.k === 'set') for (const f of TRACKED[o.t]) {
      if (!o.set[f] || none(o.set[f][1])) continue;
      // 수정 창과 분류 관리 창은 창을 연 때 입력 칸에 표시된 값이, 엑셀 가져오기는 미리보기에 표시된 현재 값이 사용자가 본
      // 값입니다. 그 밖의 동작은 실행한 때의 화면 값입니다.
      const at = o.t + '|' + o.id + '|' + f, k = keyOf(o.t, o.id, f, o.set[f][1]);
      if (!S.ed.has(k)) S.ed.set(k, []);
      S.ed.get(k).push(seen && seen.has(at) ? this.same(f, seen.get(at)) : rec && rec.kind === 'excel' ? '미리보기에 표시되지 않음' : this.same(f, o.set[f][0]));
      // 이 화면에서 이미 삭제한 분류의 고객사는 수정 창에 「미분류」로 표시됩니다. 그때는 화면 자료에 있던 값도 본 값입니다.
      const from = o.set[f][0], gone = f === 'category' && !none(from) && (!before.cat[from] || before.cat[from].gone);
      if (gone && seen && seen.has(at) && this.same(f, seen.get(at)) === js('cuc')) S.ed.get(k).push(this.same(f, from));
    }
    const s = { at: this.W.clock.t, win: w, ops, wants: rec ? rec.wants.slice() : [], told: false, result: null, lost: false, done: 0, acked: false, refused: w.refused, texts: damaged && w.injected ? 2 : 0 };
    if (rec) { S.want.push(...rec.wants); rec.saves.push(s); rec.wants = []; }
    slot.saves.push(s); this.byAt.set(s.at, s); slot.saving = s;
    let p; try { p = go(); } finally { slot.saving = null; }
    p.then(r => { s.result = r.result; s.done = ++this.tick; if (r.result === 'unrecorded') s.told = true; setImmediate(() => { s.texts = 0; }); });
    return p;
  }
  // 값의 비교 모양입니다. 분류가 없는 고객사는 화면에 「미분류」로 표시됩니다.
  same(f, v) { return js(none(v) ? (f === 'category' ? 'cuc' : null) : typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : v); }

  // 창이 닫힐 때, 기기에 기록하지 못했다고 이미 알렸고 서버에도 없는 저장을 따로 셉니다.
  closing(slot) {
    const w = slot.win, D = slot.device, kept = new Set();
    t.닫힘++;
    for (const k of D.keys('list_')) { const l = JSON.parse(D.map.get(k)); l.q.concat(l.confirmed).forEach(e => kept.add(e.at)); }
    if (slot.saving && w.refused > slot.saving.refused) slot.saving.told = true; // 저장 함수 안에서 기록하지 못했다고 알린 뒤 닫힌 경우입니다.
    for (const s of slot.saves) if (s.win === w && s.told && !kept.has(s.at)) s.lost = true;
    this.drop(slot);
  }
  // 좌표를 구하는 동안처럼 저장 함수를 부르기 전에 앱이 닫히면 입력한 내용은 기기에 없습니다. 성공 문구도 표시되지 않았으므로
  // 유실로 보지 않고 따로 셉니다(완화한 판정 - 사유: 저장 대기는 저장 함수를 부른 때부터 보장합니다). 성공 문구가 표시되었으면
  // 「잘못된성공」입니다.
  drop(slot) {
    const rec = slot.sub;
    if (rec && !rec.saves.length) { t.저장실행전닫힘++; if (rec.w.toasts.slice(rec.from).some(x => SUCCESS_OF[rec.kind].test(x))) say('잘못된성공', this.seed, slot.name, rec.kind, '저장을 실행하기 전에 성공 문구를 표시함'); }
    slot.sub = null; slot.ui = null; slot.next = null; slot.doing = null; slot.view = null;
  }
  die(slot) { this.look(slot); this.closing(slot); slot.win.die(); }
  reopen(slot) {
    const w = slot.win, D = slot.device; slot.before = null;
    if (w && !w.dead) {
      const s = w.state(), alone = !this.slots.some(x => x !== slot && x.device === D);
      // 그 앞의 창이 남긴 저장 대기 목록을 이 창이 아직 이어받지 않았으면(잠금이 늦게 풀림) 이 창에는 그 내용이 표시되지 않으므로 비교하지 않습니다.
      const others = D.keys('list_').some(k => D.held.get(k) !== w);
      const calm = alone && s.loaded && s.recorded && !s.leftBehind && !others && !s.stale && !s.edited && !s.sending && !s.loading && !slot.sub && !D.full && w.run('canReplaceScreen()');
      if (calm) slot.before = screenOf(asShown(w.data));
      if (calm) D.releaseDelay = 0; // 이전 창의 잠금이 늦게 풀리면 첫 화면에는 이어받을 것이 아직 없으므로, 바로 풀릴 때만 비교합니다.
      this.die(slot);
      if (calm) { this.open(slot); D.releaseDelay = 0; did.다시열기++; return; }
    }
    this.open(slot); did.다시열기++;
  }

  // ── 창마다 늘 보는 것 ──
  look(slot) {
    const w = slot.win; if (!w || w.dead) return;
    for (; w.seenErrors < w.errors.length; w.seenErrors++) if (!w.errors[w.seenErrors].includes(GEO_FAIL)) say('화면오류', this.seed, slot.name, w.errors[w.seenErrors]);
    const tag = w.doc.all().find(n => n.tagName === 'B' && n.textContent.includes('굵게'));
    if (tag) this.first('태그실행', slot.name, slot.name, tag.parentElement.id || tag.parentElement.className, tag.textContent);
    if (w.run('typeof HIT') !== 'undefined') this.first('태그실행', slot.name + '실행', slot.name, '값이 코드로 실행됨');
    const ui = slot.ui;
    if (ui && ui.input && ui.stands() && ui.input() !== ui.snap) { say('입력변경', this.seed, slot.name, ui.kind, ui.snap, ui.input()); ui.snap = ui.input(); }
  }

  // ── 사용자의 동작 ──
  record1(slot, kind, wants, seen) { return { kind, wants: wants || [], saves: [], from: slot.win.toasts.length, w: slot.win, seen: seen || null }; }
  // 화면의 동작을 실행합니다. 그 안에서 부르는 저장 함수를 이 동작의 저장으로 봅니다.
  perform(slot, rec, f) { slot.doing = rec; try { f(slot.win); } finally { slot.doing = null; } if (!slot.win.dead) this.finish(slot, rec); return rec.saves.length > 0; }
  // 저장 함수를 부르지 않았으면 저장하지 않는다고 알렸어야 합니다.
  finish(slot, rec) {
    if (rec.saves.length || !rec.wants.length) return;
    if (rec.w.toasts.slice(rec.from).some(x => REFUSED.some(y => x.startsWith(y)))) t.저장하지않는다고알림++;
    else say('유실수정', this.seed, slot.name, rec.kind, '저장하지도 알리지도 않음', js(rec.wants.slice(0, 2)), js(rec.w.toasts.slice(rec.from)));
    rec.wants = [];
  }
  want(z, id, f, v) { return { t: z, id, f, v }; }
  // 열린 창을 뒤로가기로 모두 닫습니다.
  closeAll(w) { for (let i = 0; i < 12 && w.run('isAnyLayerOpen()'); i++) w.back(); }
  async wait(max) { await this.W.run(Math.floor(this.R() * max)); }

  formNow(w) {
    return { name: w.$('f-name').value, memo: w.$('f-memo').value, category: w.$('f-category').value, owner: w.$('f-owner').value,
      rows: w.doc.querySelectorAll('#f-addresses .addr-wrap').map(el => Object.assign({ id: el.dataset.addrId, el }, ...Object.keys(ADDR).map(f => ({ [f]: el.querySelector('.' + ADDR[f]).value })))) };
  }
  formUi(slot, kind, id) {
    const w = slot.win, state = w.run('formState'), input = () => JSON.stringify(this.formNow(w), (k, v) => k === 'el' ? undefined : v);
    const now = this.formNow(w), seen = new Map();
    if (id) ['name', 'memo', 'category', 'owner'].forEach(f => seen.set(`cust|${id}|${f}`, now[f]));
    now.rows.forEach(r => Object.keys(ADDR).forEach(f => seen.set(`addr|${r.id}|${f}`, r[f])));
    slot.ui = { kind, id, seen, had: new Set(id ? now.rows.map(r => r.id) : []), input, snap: '', stands: () => w.run('formState') === state && w.open('form-sheet'), marks: this.h.length, mine: slot, others: this.others(slot), done: new Set() };
    return slot.ui;
  }
  // 이 창이 아닌 창이 지금까지 서버에 저장한 건수입니다.
  others(slot) { return this.slots.filter(x => x !== slot).reduce((n, x) => n + x.saves.filter(s => s.result === 'saved').length, 0); }
  // 선택 칸은 고른 선택지에 표시합니다. 화면이 선택지를 다시 만들면 브라우저처럼 화면이 정한 선택으로 돌아갑니다. 모의 화면은
  // 선택 칸에 직접 넣은 값을 선택지가 바뀐 뒤에도 유지하므로 값을 직접 넣지 않습니다.
  choose(el, v) { el.options.forEach(o => { if (o.value === v) o.attrs.selected = ''; else delete o.attrs.selected; }); }
  fillRow(slot, el, f) { const v = f === 'contactPhone' ? this.phone() : f === 'address' ? '더미로 ' + this.value() : this.value(); el.querySelector('.' + ADDR[f]).value = v; }

  async startEdit(slot) {
    const w = slot.win, cs = w.data.customers; if (!cs.length) return;
    const id = this.pick(cs).id;
    w.run(`openDetail(${js(id)})`); await this.wait(1500); if (w.dead) return;
    w.run(`openEditSheet(${js(id)})`); await this.W.run(250);
    if (w.dead || !w.open('form-sheet') || w.run('formState.id') !== id) return;
    const ui = this.formUi(slot, 'edit', id), R = this.R, now = this.formNow(w);
    for (let n = 1 + Math.floor(R() * 3); n > 0; n--) {
      const x = R(), rows = this.formNow(w).rows;
      if (x < .14) { w.set('f-name', this.value()); ui.done.add('이름수정'); }
      else if (x < .36) { w.set('f-memo', this.value(true)); ui.done.add('메모수정'); }
      else if (x < .46) { const o = w.$('f-category').options.map(e => e.value).filter(v => v !== now.category); if (o.length) { this.choose(w.$('f-category'), this.pick(o)); ui.done.add('분류수정'); } }
      else if (x < .52) { w.set('f-owner', w.$('f-owner').value === '태일' ? '정열' : '태일'); ui.done.add('소유자수정'); }
      else if (x < .8 && rows.length) { this.fillRow(slot, this.pick(rows).el, this.pick(['contactPhone', 'contactName', 'address', 'address', 'detail', 'label'])); ui.done.add('주소값수정'); }
      else if (x < .92) { w.run('addAddressRow()'); const el = this.formNow(w).rows.slice(-1)[0].el; this.fillRow(slot, el, 'address'); this.fillRow(slot, el, 'contactName'); ui.done.add('주소추가'); }
      else if (rows.length > 1) { this.pick(rows).el.querySelector('.remove-btn').click(); ui.done.add('주소삭제'); }
    }
    ui.snap = ui.input();
  }
  async startAdd(slot) {
    const w = slot.win, cs = w.data.customers;
    w.run('openAddSheet()');
    const ui = this.formUi(slot, 'add', null), dup = cs.length && this.R() < .3;
    w.set('f-name', dup ? this.pick(cs).name : this.value()); w.set('f-memo', this.value(true));
    this.choose(w.$('f-category'), this.pick(w.$('f-category').options.map(e => e.value)));
    const el = this.formNow(w).rows[0].el;
    this.fillRow(slot, el, 'address'); this.fillRow(slot, el, 'contactName'); this.fillRow(slot, el, 'contactPhone');
    ui.snap = ui.input();
  }
  // 입력 칸에 있는 값 가운데 창을 연 때와 다른 것이 저장되어야 할 값입니다.
  submit(slot) {
    const w = slot.win, ui = slot.ui, now = this.formNow(w), wants = [];
    const cust = ['name', 'memo', 'category', 'owner'], id = ui.id;
    if (id) cust.forEach(f => { if (now[f] !== ui.seen.get(`cust|${id}|${f}`)) wants.push(this.want('cust', id, f, now[f].trim())); });
    else ['name', 'memo'].forEach(f => wants.push(this.want('cust', null, f, now[f].trim())));
    now.rows.forEach(r => Object.keys(ADDR).forEach(f => { const old = ui.had.has(r.id) ? ui.seen.get(`addr|${r.id}|${f}`) : ''; if (r[f] !== old) wants.push(this.want('addr', r.id, f, r[f].trim())); }));
    ui.had.forEach(a => { if (!now.rows.some(r => r.id === a)) this.S.delA.add(a); });
    if (this.others(slot) > ui.others && id) { did.수정창을연뒤다른기기가저장++; }
    const rec = slot.sub = this.record1(slot, ui.kind, wants, ui.seen);
    ui.sub = rec;
    w.tap('submitForm()');
  }
  // 열려 있는 창을 이어서 씁니다.
  async goOn(slot) {
    const w = slot.win, ui = slot.ui, R = this.R, busy = w.run('isSaving');
    if (busy && ui.sub && !ui.sub.saves.length && !this.calm && this.R2() < .3) return this.die(slot); // 좌표를 구하는 동안 앱이 닫힘
    if (ui.kind === 'edit' || ui.kind === 'add') {
      if (ui.sub) {
        if (w.open('name-dup-popup')) return this.chooseDup(slot);
        // 저장하는 동안 창을 닫고 다른 고객사를 엽니다.
        if (busy) { if (R() < .3) { this.closeAll(w); const cs = w.data.customers; if (cs.length) w.run(`openDetail(${js(this.pick(cs).id)})`); } return; }
        if (ui.sub.saves.length) { if (ui.id) { did.수정창저장++; ui.done.forEach(k => { did[k]++; }); } else if (!ui.dup) did.고객사추가++; else did[ui.dup]++; }
        this.finish(slot, ui.sub); slot.sub = null; slot.ui = null;
        return;
      }
      if (busy) return;
      const x = this.calm ? R() * .8 : R();
      if (x < .75) this.submit(slot); else if (x < .87) { this.closeAll(w); slot.ui = null; }
      return;
    }
    if (ui.kind === 'cat') {
      const x = this.calm ? 0 : R();
      if (x < .7) {
        const others = this.others(slot) > ui.others, rec = this.record1(slot, 'cat', ui.wants(), ui.seen);
        if (this.perform(slot, rec, () => w.tap('saveCategories()'))) { did.분류저장++; ui.done.forEach(k => { did[k]++; }); if (others) did.관리창을연뒤다른기기가저장++; }
        slot.ui = null;
      } else if (x < .8) { this.closeAll(w); slot.ui = null; }
      return;
    }
    if (ui.kind === 'merge') {
      const x = this.calm ? 0 : R();
      if (x < .75) { if (this.perform(slot, this.record1(slot, 'merge'), () => w.tap('confirmMergeCustomers()'))) did.병합++; slot.ui = null; }
      else if (x < .85) { this.closeAll(w); slot.ui = null; }
      return;
    }
    if (ui.kind === 'import') {
      if (busy) return;
      if (!w.open('import-confirm-popup')) { slot.ui = null; return; }
      if (!this.calm && R() < .1) { w.back(); slot.ui = null; return; }
      const rec = this.record1(slot, 'import', ui.wants), names = SR.flatten(w.data).cust;
      slot.doing = rec; try { w.tap('confirmImport()'); } finally { slot.doing = null; }
      if (w.dead) return;
      if (!rec.saves.length && w.open('import-confirm-popup')) return; // 새로 추가되는 고객사가 달라져 다시 확인하는 경우입니다.
      // 화면이 건너뛰고 알린 항목은 저장하지 않는다고 알린 것으로 봅니다.
      const skipped = slot.plan ? copy(slot.plan.skipped) : [];
      const told = x => skipped.some(k => x.names.concat(names[x.cid] ? names[x.cid].name : []).includes(k.customer) && (k.item === '고객사' || k.item === x.title));
      this.S.want.concat(rec.wants).filter(x => x.names && ui.wants.includes(x) && told(x)).forEach(x => { this.S.toldValues.add(x.v); if (x.id) this.S.toldKeys.add(keyOf(x.t, x.id, x.f, x.v)); });
      rec.saves.forEach(s => { s.wants = s.wants.filter(x => !told(x)); });
      rec.wants = rec.wants.filter(x => !told(x));
      if (rec.saves.length) did[ui.old ? '이전파일가져오기' : '자료가져오기']++;
      rec.wants = rec.wants.filter(x => !rec.w.toasts.slice(rec.from).length); // 저장 함수를 부르지 않고 오류를 알린 경우입니다.
      slot.ui = null;
      return;
    }
    if (ui.kind === 'excel') {
      if (ui.sub) { if (busy) return; if (ui.sub.saves.length) { did[ui.old ? '이전엑셀가져오기' : '엑셀가져오기']++; ui.acts.forEach(k => { did[k]++; }); } this.finish(slot, ui.sub); slot.sub = null; slot.ui = null; this.closeAll(w); return; }
      if (busy) return;
      const boxes = w.doc.querySelectorAll('.reimport-check');
      if (!boxes.length && !w.doc.querySelectorAll('.reimport-nc').length) { this.closeAll(w); slot.ui = null; return; }
      boxes.forEach(b => { if (R() < (b.checked ? .1 : .4)) b.checked = !b.checked; });
      const nc = new Map(); w.doc.querySelectorAll('.reimport-nc').forEach(r => { if (R() < .5) r.checked = true; });
      w.doc.querySelectorAll('.reimport-nc').forEach(r => { if (r.checked) nc.set(decodeURIComponent(r.dataset.key), r.attrs.value); });
      const on = (kind, key) => boxes.some(b => b.checked && b.dataset.kind === kind && decodeURIComponent(b.dataset.key) === key);
      boxes.forEach(b => { if (b.checked && b.dataset.kind === 'addrDeleted') this.S.delA.add(decodeURIComponent(b.dataset.key).split('|')[1]); });
      const rowOf = (kind, key) => boxes.find(b => b.dataset.kind === kind && decodeURIComponent(b.dataset.key) === key).parentElement.textContent;
      // 미리보기에 반영하지 않는다고 표시된 주소의 값만 저장하지 않는다고 알린 값으로 봅니다.
      const left = x => { const no = !!x.said && rowOf('conflict', x.cid).includes(`파일의 주소 '${x.said}' —`); if (no) t.엑셀제외알림++; return no; };
      const wants = ui.wants.filter(x => x.key ? on('added', x.key) || nc.get(x.key) === 'new' || (nc.get(x.key) === 'merge' && x.t === 'addr') : on('changed', x.cid) || (on('conflict', x.cid) && !left(x)));
      ui.acts = wants.map(x => x.act).filter(Boolean);
      const rec = ui.sub = slot.sub = this.record1(slot, 'excel', wants, new Map());
      this.previewed(slot, rec, (kind, c) => on(kind, c.customerId) && rowOf(kind, c.customerId));
      w.tap('applyReimportChanges()'); if (!w.dead && !w.run('isSaving')) { this.finish(slot, rec); slot.sub = null; slot.ui = null; }
    }
  }
  logKey(l) { return js([l.addressId || null, l.type, l.date, (l.memo || '').trim()]); }
  // 선택한 항목마다 미리보기에 표시된 현재 값을 적어 두고, 오래된 화면에서 이전 이력을 다시 추가하는 경우를 찾습니다.
  previewed(slot, rec, chosen) {
    const w = slot.win, ui = slot.ui, server = raw(this.W.server).log, cs = w.data.customers;
    rec.oldLogs = new Set();
    for (const [kind, list] of [['changed', slot.view.customerChanges], ['conflict', slot.view.conflicts]]) for (const c of list) {
      const text = c.customerId && chosen(kind, c); if (!text) continue;
      if (kind === 'conflict') t.엑셀충돌선택++;
      const live = cs.find(x => x.id === c.customerId);
      for (const f in c.custChanges) rec.seen.set(`cust|${c.customerId}|${f}`, f === 'category' ? live.category : c.custChanges[f].old);
      c.modifiedAddresses.forEach(a => { for (const f in a.changes) rec.seen.set(`addr|${a.addressId}|${f}`, a.changes[f].old); });
      // 완화한 판정 - 사유: 파일만으로는 새로 적은 이력과 구별할 수 없습니다. 세 조건을 모두 확인한 이력만 따로 셉니다.
      for (const l of c.addedLogs || []) {
        const now = ui.rows.find(r => r._주소ID === l.addressId), old = ui.made.rows.find(r => r._주소ID === l.addressId), id = ui.made.logs[l.addressId];
        if (!now || !old || !id || old.컨택메모.trim() !== l.memo || now.컨택메모 !== old.컨택메모 || now.컨택날짜 !== old.컨택날짜) continue;
        const older = !(live.logs || []).some(x => x.id === id) && !(server[id] && server[id].gone);                       // 화면 자료가 파일보다 이전 것
        const edited = Object.keys(old).some(k => k[0] !== '_' && !k.startsWith('컨택') && now[k] !== old[k]);                // 내보낸 뒤 그 행의 다른 칸을 수정함
        if (older && edited && text.includes(`(컨택이력 추가) ${l.date} `) && text.includes(l.memo)) rec.oldLogs.add(this.logKey(l)); // 미리보기에 표시됨
      }
    }
  }
  chooseDup(slot) {
    const w = slot.win, ui = slot.ui, x = this.R(), how = x < .45 ? 'new' : x < .9 ? 'merge' : 'cancel';
    if (how === 'merge') ui.sub.wants = ui.sub.wants.filter(y => y.t === 'addr'); // 주소만 추가하는 선택입니다.
    if (how === 'cancel') { ui.sub.wants = []; slot.sub = null; ui.sub = null; }
    ui.dup = how === 'new' ? '이름중복새로등록' : '이름중복주소추가';
    w.tap(`nameDupChoose('${how}')`);
  }
  select(w, ids) { w.run("openSheet('list-sheet')"); w.run(`enterListSelectMode(${js(ids[0])})`); ids.slice(1).forEach(id => w.run(`toggleListSelect(${js(id)})`)); }
  some(list, n) { const a = list.slice(), out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(this.R() * a.length), 1)[0]); return out; }

  // 확인 필요 창에 표시된 것만으로 고릅니다. 표시된 상대방의 값을 판정에 쓰려고 적어 둡니다.
  async ask(slot) {
    const w = slot.win;
    this.closeAll(w); w.run('tapSaveStatus()');
    if (!w.open('asks-sheet')) return;
    if (!this.calm) { await this.wait(3000); if (w.dead || !w.open('asks-sheet')) return; }
    const asks = copy(w.run('saveQueue.asks()')), view = copy(w.run('askView')), cards = w.$('asks-list').querySelectorAll('.record-card');
    const info = slot.askInfo = new Map();
    view.forEach((v, i) => {
      const a = asks.find(x => x.id === v.id && x.rev === v.rev), items = cards[i].querySelectorAll('.ask-item');
      if (a) info.set(v.id + '/' + v.rev, { ask: a, shown: items.map(el => { const x = el.querySelector('[data-choice="theirs"]').querySelector('.ask-choice-value'); return x ? x.textContent : null; }) });
      if (v.ready && (this.calm || this.R() < .85)) items.forEach(el => el.querySelector(`[data-choice="${this.R() < .5 ? 'mine' : 'theirs'}"]`).click());
    });
    w.tap('confirmAsks()');
    if (!w.dead) this.closeAll(w);
  }
  answered(slot, w, [id, rev, choices], go) {
    const info = slot.askInfo && slot.askInfo.get(id + '/' + rev), r = go();
    if (!r.ok) return r;
    if (!info) throw new Error('표시하지 않은 물음에 답함');
    did.확인필요선택++;
    const s = this.byAt.get(info.ask.at), S = this.S;
    info.ask.items.forEach((x, i) => {
      const g = SR.buildGroups(s.ops).find(g => g.ops.some(o => o.id === x.id && o.k === x.kind)) || { ops: [] };
      const o = g.ops.find(o => o.id === x.id && o.k === x.kind && (!x.field || (o.set && o.set[x.field])));
      if (x.field) {
        if (!o) return;
        const k = keyOf(o.t, o.id, x.field, o.set[x.field][1]);
        if (choices[i] === 'theirs') { S.toldKeys.add(k); return; }
        if (!S.shown.has(k)) S.shown.set(k, new Set());
        S.shown.get(k).add(this.same(x.field, this.shownValue(x, info.shown[i])));
      } else if (choices[i] === 'theirs') this.tell(g.ops);
      else if (x.reason === 'in-trash') S.restored.add(x.cid);
    });
    return r;
  }
  // 확인 필요 창에 표시된 글자를 저장된 값으로 바꿉니다.
  shownValue(x, text) {
    if (text === '(값 없음)') return null;
    if (x.field === 'category' || x.field === 'manualFolderId') return this.names.has(text) ? this.names.get(text) : x.current;
    if (x.field === 'owner') return text === '김태일' ? '태일' : text;
    return text;
  }
  // 가져오기에서 건너뛴 항목의 창입니다. 「확인」을 누르면 저장하지 못한 내용에서 지워지므로 먼저 적어 둡니다.
  skipped(slot) {
    const w = slot.win, shown = copy(w.run('skippedShown || []'));
    copy(w.run('saveQueue.failedList()')).forEach(f => { if (shown.includes(f.id) && f.ops) this.tell(f.ops); });
    if (this.R() < .8) w.tap('confirmSkippedItems()'); else w.back();
    did.건너뛴항목확인++;
  }

  exportFile(slot) { const w = slot.win; w.run('exportData()'); this.files.push(w.download.text); if (this.files.length > 6) this.files.shift(); did.자료내보내기++; return w.download.text; }
  async startImport(slot) {
    const w = slot.win, R = this.R, old = this.files.length && R() < .5;
    const file = JSON.parse(old ? this.pick(this.files) : this.exportFile(slot)), wants = [];
    if (!old || R() < .4) for (let n = 1 + Math.floor(R() * 3); n > 0; n--) {
      const x = R(), c = file.customers.length ? this.pick(file.customers) : null;
      const add = (z, id, f, v, title) => wants.push(Object.assign(this.want(z, id, f, v), { cid: c.id, names: [c.name], title }));
      if (x < .25) { const v = this.value(), address = '더미로 ' + this.value(); file.customers.push(Object.assign({ id: 'F' + (++uid), name: v, category: 'k1', memo: '', owner: slot.user, addresses: [Object.assign({ id: 'G' + (++uid), address }, point(address))], logs: [] })); wants.push(Object.assign(this.want('cust', null, 'name', v), { cid: null, names: [v], title: '' })); }
      else if (!c) continue;
      else if (x < .5) { const v = this.value(true); for (let i = wants.length; i--;) if (wants[i].t === 'cust' && wants[i].id === c.id) wants.splice(i, 1); c.memo = v; add('cust', c.id, 'memo', v, ''); }
      else if (x < .75) { const v = this.value(); (c.logs = c.logs || []).push({ type: 'visit', date: '2026-12-20', memo: v }); add('log', null, 'memo', v, ''); }
      else { const v = this.value(), address = '더미로 ' + this.value(); (c.addresses = c.addresses || []).push({ address, contactName: v }); add('addr', null, 'contactName', v, address); }
    }
    this.closeAll(w);
    const el = w.$('import-file'); el.files = [{ text: js(file) }]; el.value = 'x'; el.fire('change');
    await this.W.run(100);
    if (!w.dead && w.open('import-confirm-popup')) slot.ui = { kind: 'import', wants, old };
  }
  async startExcel(slot) {
    const w = slot.win, R = this.R, old = this.books.length && R() < .35, wants = []; let made;
    if (old) made = this.pick(this.books);
    else {
      // 내보낸 때의 행과, 주소마다 표시된 이력의 번호를 함께 보관합니다.
      const x = copy(w.run('buildExportRows(customers, categories)')), logs = copy(w.run('Object.fromEntries(customers.flatMap(c => (c.addresses || []).map(a => [a.id, (_mostRecentLogForAddress(c, a.id) || {}).id || null])))'));
      made = { rows: x.rowsOut, meta: x.metaRows, logs };
      this.books.push(made); if (this.books.length > 5) this.books.shift();
    }
    const book = { '기존 고객사': copy(made.rows), '신규 추가': [], '_메타': copy(made.meta) };
    const rows = book['기존 고객사'], ids = [...new Set(rows.map(r => r._고객사ID))];
    // said 는 그 값이 있는 주소를 미리보기가 부르는 이름입니다.
    const put = (z, cid, id, f, v, row) => wants.push(Object.assign(this.want(z, id, f, v), { cid, said: row && (row.주소.trim() || row.주소구분.trim() || '주소 없음') }));
    // 주소 번호가 없는 행에 적는 이력입니다. act 는 저장을 실행했을 때 셀 동작의 이름입니다.
    const freshLog = (cid, row, act) => { const v = this.value(); Object.assign(row, { 컨택날짜: '2026-12-22', 컨택유형: '전화', 컨택메모: v }); put('log', cid, null, 'memo', v); wants[wants.length - 1].act = act; };
    for (const cid of this.some(ids, 1 + Math.floor(R() * 3))) {
      const mine = rows.filter(r => r._고객사ID === cid), x = R(), one = this.pick(mine);
      if (x < .3) { const v = this.value(true); mine.forEach(r => { r.메모 = v; }); put('cust', cid, cid, 'memo', v); }
      else if (x < .4) { const v = this.value(); mine.forEach(r => { r.고객사명 = v; }); put('cust', cid, cid, 'name', v); }
      else if (x < .85 && !one._주소ID) { // 주소가 없는 고객사의 행
        if (R() < .5) { const v = this.value(); Object.assign(one, { 주소: '더미로 ' + this.value(), 담당자명: v }); put('addr', cid, null, 'contactName', v); freshLog(cid, one, '신규주소이력'); }
        else freshLog(cid, one, '공용이력');
      }
      else if (x < .6 && one._주소ID) { const v = '더미로 ' + this.value(); one.주소 = v; put('addr', cid, one._주소ID, 'address', v, one); }
      else if (x < .75 && one._주소ID) { const v = this.value(); Object.assign(one, { 컨택날짜: '2026-12-21', 컨택유형: '방문', 컨택메모: v }); put('log', cid, null, 'memo', v, one); }
      else if (x < .85 && mine.length > 1) Object.keys(one).forEach(k => { if (k[0] !== '_') one[k] = ''; });
      else if (x < .92) mine.forEach(r => rows.splice(rows.indexOf(r), 1));
      else if (one._주소ID) { const v = this.value(), address = '더미로 ' + this.value(); rows.push(Object.assign({}, one, { 주소구분: '', 주소: address, 상세주소: '', 담당자명: v, 컨택날짜: '', 컨택유형: '', 컨택메모: '', _주소ID: '', _체크섬: '' })); put('addr', cid, null, 'contactName', v); if (R() < .7) freshLog(cid, rows[rows.length - 1], '신규주소이력'); }
    }
    if (R() < .5) {
      const cs = w.data.customers, name = cs.length && R() < .4 ? this.pick(cs).name : this.value(), v = this.value(), address = '더미로 ' + this.value(), key = 'name:' + name.trim();
      book['신규 추가'].push({ 고객사명: name, 소유자: slot.user, 분류: '처음분류1', 메모: '', 주소구분: '', 주소: address, 상세주소: '', 담당자명: v, '담당자 전화번호': this.phone(), 컨택날짜: '', 컨택유형: '', 컨택메모: '' });
      wants.push(Object.assign(this.want('addr', null, 'contactName', v), { key }));
    }
    this.closeAll(w);
    const el = w.$('reimport-file'); el.files = [{ text: book }]; el.fire('change');
    await this.W.run(400);
    if (!w.dead && w.open('reimport-sheet')) slot.ui = { kind: 'excel', wants, old, sub: null, rows, made };
  }
  startCategories(slot) {
    const w = slot.win, R = this.R, seen = new Map(), mine = new Map(), done = new Set();
    w.run("openSheet('category-sheet')");
    const drafts = () => copy(w.run('categoryDraft')), inputs = () => w.doc.querySelectorAll('.category-name-input');
    drafts().forEach((k, i) => seen.set(`cat|${k.id}|name`, inputs()[i].value));
    const rename = i => { const v = this.value(), el = inputs()[i]; el.value = v; el.fire('change'); mine.set(drafts()[i].id, v); };
    for (let n = 1 + Math.floor(R() * 2); n > 0; n--) {
      const x = R(), list = drafts(), free = list.map((k, i) => i).filter(i => list[i].id !== 'cuc');
      if (x < .4) { w.tap('addCategory()'); rename(drafts().length - 1); done.add('분류추가'); }
      else if (x < .8 && free.length) { rename(this.pick(free)); done.add('분류이름변경'); }
      else if (free.length > 1) { const i = this.pick(free); w.tap(`removeCategory(${i})`); mine.delete(list[i].id); done.add('분류삭제'); }
    }
    const input = () => js(inputs().map(x => x.value));
    slot.ui = { kind: 'cat', seen, done, wants: () => [...mine].map(([id, v]) => this.want('cat', id, 'name', v)), input, snap: input(), stands: () => w.open('category-sheet'), others: this.others(slot) };
  }
  // 기기의 자료가 손상된 채 저장이 실행되는 경우입니다.
  damage(slot) {
    const w = slot.win; this.closeAll(w); w.run('layerChangedAt = 0');
    if (!w.run('canReplaceScreen()') || !w.data.customers.length) return;
    t.손상주입++; w.injected = true;
    w.run(this.R() < .5 ? 'customers.forEach(c => { c.addresses = []; })' : 'customers = []');
    this.perform(slot, this.record1(slot, 'damage'), () => this.route(w));
  }
  route(w) { w.run(`customOrigin = { lat: 37, lng: 127, label: ${js(this.value())} }; routeStops = [{ id: 'c1', name: '더미', lat: 37.5, lng: 127.1 }]; saveCurrentRouteToHistory()`); }

  async start(slot) {
    const w = slot.win, R = this.R, d = w.data, cs = d.customers, c = cs.length ? this.pick(cs) : null, S = this.S, x = R() * 100;
    const run = (kind, wants, code, ok) => { if (w.dead) return; if (this.perform(slot, this.record1(slot, kind, wants), () => w.run(code))) did[ok || kind]++; };
    const f = d.manualFolders.length ? this.pick(d.manualFolders) : null;
    if (x < 5) return this.reopen(slot);
    if (x < 9) { w.doc.fire('visibilitychange'); did.앱복귀++; return; }
    if (x < 10.5) return this.damage(slot);
    if (R() < .8) this.closeAll(w); // 상세 창에서 이어서 쓰는 경우를 남깁니다.
    if (w.dead) return; // 창을 닫는 동안 앱이 종료되면 종료된 창에 입력하지 않습니다.
    if (x < 31) return this.startEdit(slot);
    if (x < 37) return this.startAdd(slot);
    if (x < 42) return this.startCategories(slot);
    if (x < 47) return this.startImport(slot);
    if (x < 53) return this.startExcel(slot);
    if (x < 55) { this.exportFile(slot); return; }
    if (x < 57.5) { this.route(w); did.경로저장++; return; }
    if (x < 59 && d.routeHistory.length) return run('경로삭제', [], `removeRouteHistory(${js(this.pick(d.routeHistory).id)})`);
    if (x < 62.5) {
      const v = this.value(); w.run('openFolderCreatePopup()'); w.set('folder-create-input', v);
      run('폴더생성', [this.want('folder', null, 'name', v)], 'createManualFolderStandalone()'); if (!w.dead) this.closeAll(w); return;
    }
    if (x < 64 && f) {
      const v = this.value(); w.run(`openFolderContextMenu(${js(f.id)}); openFolderRenamePopup()`); await this.wait(2000); if (w.dead) return;
      w.set('folder-rename-input', v); return run('폴더이름변경', [this.want('folder', f.id, 'name', v)], 'confirmFolderRename()');
    }
    if (x < 65 && f) { w.run(`dissolveManualFolder(${js(f.id)})`); await this.wait(1500); if (w.dead) return; return run('폴더해체', [], 'genericConfirmOk()'); }
    if (x < 66 && f) { w.run(`openFolderContextMenu(${js(f.id)}); deleteManualFolderWithMembers()`); await this.wait(1500); if (w.dead) return; return run('폴더와고객사삭제', [], 'genericConfirmOk()'); }
    if (x < 68.5 && d.trash.length) { const k = this.pick(d.trash); w.run("openSheet('trash-sheet')"); await this.wait(2000); if (w.dead) return; S.restored.add(k.id); return run('복원', [], `restoreFromTrash(${js(k.id)})`); }
    if (x < 73 && d.trash.length) { const k = this.pick(d.trash); w.run("openSheet('trash-sheet')"); await this.wait(2000); if (w.dead) return; return run('영구삭제', [], `permanentlyDeleteFromTrash(${js(k.id)})`); }
    if (!c) return;
    if (x < 85) {
      const v = this.value(true), a = c.addresses.length ? this.pick(c.addresses).id : null;
      w.run(`openDetail(${js(c.id)})`); await this.wait(800); if (w.dead) return;
      w.run(`openQuickLog(${js(c.id)}, ${js(a)})`); await this.W.run(250); if (w.dead || !w.open('daily-sheet')) return;
      w.run(`selectLogType('${this.pick(['visit', 'call', 'sms'])}')`); w.set('daily-memo', v);
      run('컨택기록', [this.want('log', null, 'memo', v)], 'submitDailyLog()'); if (!w.dead && R() < .5) w.back(); return;
    }
    if (x < 88.5) { w.run(`openDetail(${js(c.id)})`); await this.wait(1500); if (w.dead) return; return run('휴지통이동', [], `deleteCustomer(${js(c.id)})`); }
    if (x < 91.5 && c.addresses.length > 1) { w.run(`openDetail(${js(c.id)})`); await this.wait(1500); if (w.dead) return; return run('주소분리', [], `splitAddress(${js(c.id)}, ${js(this.pick(c.addresses).id)})`); }
    if (x < 95 && cs.length > 3) { this.select(w, this.some(cs, R() < .8 ? 2 : 3).map(k => k.id)); w.run('openMergeConfirm()'); if (w.open('merged-pin-overlay')) { const r = w.doc.querySelectorAll('input[name="merge-cat-choice"]'); if (r.length) this.pick(r).checked = true; slot.ui = { kind: 'merge' }; } return; }
    const two = this.some(cs, 1 + Math.floor(R() * 2)).map(k => k.id);
    if (x < 95.8 && cs.length > 4) { this.select(w, two); return run('여러건삭제', [], 'bulkDeleteSelected()'); }
    this.select(w, two); w.run('openFolderPicker()'); await this.wait(1500); if (w.dead) return;
    if (x < 97.8 && f) return run('폴더이동', two.map(id => this.want('cust', id, 'manualFolderId', f.id)).filter(y => cs.find(k => k.id === y.id).manualFolderId !== f.id), `assignSelectedToFolder(${js(f.id)})`);
    if (x < 98.8) return run('폴더에서빼기', [], 'assignSelectedToFolder(null)');
    const v = this.value(); w.set('folder-picker-new-name', v);
    run('폴더를만들어이동', [this.want('folder', null, 'name', v)], 'createManualFolderFromPicker()');
  }

  // 창 하나에서 사용자가 다음에 할 일입니다.
  async act(slot) {
    const w = slot.win, R = this.R;
    if (w.open('auth-screen')) { // 로그인 확인이 끊긴 때입니다.
      if (w.run('authPending') === null) return;
      if (!this.calm && R() < .4 && w.$('auth-offline-btn').style.display === 'block') w.run('continueOffline()');
      else { w.pingNet = null; w.run('retryGoogleAuth()'); }
      await this.W.run(500); return;
    }
    if (!w.state().loaded && !this.calm && R() < .5) return; // 처음 불러오기를 기다립니다.
    if (w.open('skipped-items-popup')) return this.skipped(slot);
    if (slot.ui) return this.goOn(slot);
    if (w.run('isSaving || !!importState')) return;
    if (w.state().login && R() < .5) { this.closeAll(w); w.run('tapSaveStatus()'); return; }
    if (R() < .3 && w.run('saveQueue.asks().length')) return this.ask(slot);
    return this.start(slot);
  }

  async go() {
    const R = this.R, W = this.W;
    for (const s of this.slots) this.open(s);
    await W.run(3000);
    for (let i = 0; i < 60; i++) {
      const slot = this.pick(this.slots), D = slot.device;
      if (slot.win.dead) { if (R() < .6) this.reopen(slot); }
      else if (R() < .06) { if (D.full) D.full = null; else { const what = this.pick(['list_', 'received', 'failed_', '']); D.full = k => { const hit = k.startsWith(SQ.PREFIX) && k.includes(what); if (hit) t.공간부족++; return hit; }; } }
      else { if (R() < .1) slot.win.emit('online'); await this.act(slot); }
      if (W.late.length && R() < .15) this.deliverOne();
      await W.run(this.pick([0, 0, 1, 300, 900, 3000, 12000, 40000]));
      this.slots.forEach(s => this.look(s));
      if (W.requests.length > 20000) throw new Error('요청이 끝없이 이어짐');
    }
    await this.settle();
    this.judge();
  }
  deliverOne() { const i = Math.floor(this.R() * this.W.late.length), x = this.W.late.splice(i, 1)[0]; this.W.serve(x.body, x.email); }
  left() { return this.slots.some(s => s.win.dead || s.win.state().waiting) || this.devices.some(d => d.keys('list_').length); }
  // 열린 창을 마치거나 닫고 지도 화면으로 돌아갑니다.
  async tidy(slot) {
    for (let i = 0; i < 30; i++) {
      const w = slot.win;
      if (w.dead) { this.reopen(slot); await this.W.run(3000); continue; }
      if (w.open('auth-screen') || w.open('skipped-items-popup') || slot.ui) { await this.act(slot); await this.W.run(3000); this.look(slot); continue; }
      if (w.run('isSaving || !!importState')) { await this.W.run(9000); continue; }
      if (w.state().login) { w.run('tapSaveStatus()'); await this.W.run(2000); continue; }
      if (!w.run('isAnyLayerOpen()')) return;
      this.closeAll(w); await this.W.run(1500);
    }
    throw new Error('창을 닫지 못함 ' + slot.name + ' ' + js(slot.ui && slot.ui.kind));
  }
  async settle() {
    const W = this.W; this.calm = true;
    this.devices.forEach(d => { d.full = null; d.releaseDelay = 0; });
    while (W.late.length && this.R() < .7) this.deliverOne();
    let n = 0;
    for (; n < 40; n++) {
      for (const s of this.slots) { await this.tidy(s); s.win.emit('online'); s.win.doc.fire('visibilitychange'); }
      await W.run(70000);
      for (const s of this.slots) for (let k = 0; k < 50 && s.win.run('saveQueue.asks().some(a => a.ready)'); k++) { await this.tidy(s); await this.ask(s); await W.run(5000); }
      if (!this.left()) break;
    }
    if (n === 40) say('막힘', this.seed, js(this.slots.map(s => s.win.state())));
    if (this.left()) say('미전송', this.seed);
    while (W.late.length) this.deliverOne();
    for (let k = 0; k < 2; k++) { for (const s of this.slots) await this.tidy(s); await W.run(20000); for (const s of this.slots) s.win.doc.fire('visibilitychange'); }
    await W.run(20000);
    this.slots.forEach(s => this.look(s));
  }

  // ── 판정 ──
  judge() {
    const S = this.S, s = this.seed, W = this.W, T = raw(W.server), h = this.h;
    for (const id of Object.keys(T.log)) if (T.log[id].gone) delete T.log[id];
    const want = canon(SR.assemble(copy(T)));
    for (const x of this.slots) if (screenOf(x.win.data) !== want) say('기기불일치', s, x.name, gap(screenOf(x.win.data), want));
    for (const d of this.devices) for (const k of d.keys('failed_')) { const f = JSON.parse(d.map.get(k)); if (f.ops) this.tell(f.ops); }
    const purged = new Set(h.filter(x => x.purge).flatMap(x => x.purge)), keys = new Set(), values = new Set(), logOf = new Map();
    h.forEach(x => {
      if (x.f) { keys.add(keyOf(x.t, x.id, x.f, x.to)); values.add(x.to); }
      if (x.add) { Object.keys(x.add).forEach(f => { keys.add(keyOf(x.t, x.id, f, x.add[f])); values.add(x.add[f]); }); if (x.t === 'log') logOf.set(x.add.memo, x.id); }
    });
    const lost = this.keysOfOps(this.slots.flatMap(x => x.saves.filter(v => v.lost).flatMap(v => v.ops)));
    let excused = 0;
    const within = (x, k, v) => x.id ? k.has(keyOf(x.t, x.id, x.f, x.v)) : v.has(x.v);
    for (const x of S.want) {
      if (none(x.v)) continue;
      if (x.t === 'log') { const id = logOf.get(x.v); if (id && (T.log[id] || purged.has(id))) continue; } else if (within(x, keys, values)) continue;
      if (within(x, S.toldKeys, S.toldValues)) continue;
      if (within(x, lost.keys, lost.values)) excused++; else say(x.t === 'log' ? '유실이력' : '유실수정', s, js(x));
    }
    t.기록못함을알린뒤닫힘 += excused;
    // 묻지 않고 덮음: 서버의 직전 값이, 사용자가 창을 연 때 본 값도 확인 필요 창에 표시된 상대방의 값도 아닌 것
    h.forEach(x => {
      if (!x.f || none(x.to) || !TRACKED[x.t].includes(x.f)) return;
      // 「미분류」는 값이 하나뿐이라, 분류 삭제에 따른 변경이 같은 고객사를 직접 「미분류」로 바꾼 다른 저장과 짝지어질 수 있어 따로 셉니다.
      if (x.byServer) { t.분류삭제로바뀜++; return; }
      const k = keyOf(x.t, x.id, x.f, x.want || x.to), saw = S.ed.get(k); if (!saw) return;
      const prev = this.same(x.f, x.prev), shown = S.shown.get(k);
      if (!saw.includes(prev) && !(shown && shown.has(prev))) say('묻지않고덮음', s, k, '서버의 직전 값', prev, '본 값', js(saw), shown ? js([...shown]) : '');
    });
    for (const id in T.cust) if (T.cust[id].status === '사용') {
      let last = '사용';
      h.filter(x => x.t === 'cust' && x.id === id).forEach(x => { if (x.merge) last = '병합'; if (x.purge) last = '영구'; if (x.f === 'status') { if (x.to === '사용' && !S.restored.has(id)) say('부활', s, id); last = x.to; } });
      if (last !== '사용') say('부활', s, id, last);
    }
    for (const z of ['addr', 'log']) for (const i in T[z]) { if (T[z][i].gone) continue; const c = T.cust[T[z][i].cid]; if (!c || (c.status !== '사용' && c.status !== '휴지통')) say('고아', s, z, i); }
    h.forEach(x => { if (x.del && x.t === 'addr' && !S.delA.has(x.id)) say('의도없는주소삭제', s, x.id); });
    for (const i in T.addr) { const q = T.addr[i]; if (!q.gone && typeof q.lat === 'number' && labels.get(q.lat + '/' + q.lng) !== q.address) say('좌표어긋남', s, i, q.address); }
    const alike = new Map();
    for (const i in T.log) { const l = T.log[i], k = js([l.cid, this.logKey({ addressId: l.addressId, type: l.type, date: l.date, memo: l.memo })]); alike.set(k, (alike.get(k) || []).concat(i)); }
    alike.forEach((list, k) => {
      if (list.length < 2) return;
      const again = list.filter(i => S.oldLogs.has(i)), rest = list.length - again.length;
      t.오래된화면이력 += Math.min(again.length, list.length - 1);
      if (rest > 1) say('이력중복', s, k, js(list));
    });
    if (S.half.length) say('반쪽병합', s, js(S.half[0]));
    t.회차++; t.추적한이력 += S.want.filter(x => x.t === 'log').length; t.추적한수정 += S.want.filter(x => x.t !== 'log').length;
  }
}

(async () => {
  const N = +process.argv[2] || 100, A = +process.argv[3] || 1, began = Date.now();
  let stray = null, done = false; process.on('exit', () => { if (!done) { console.log('시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray = e; });
  t.오류 = 0;
  for (let s = A; s < A + N; s++) {
    uid = 0; points.clear(); labels.clear();
    const run = new Run(s);
    try { await run.go(); } catch (e) { stray = stray || e; }
    stray = run.odd || stray;
    if (stray) { console.log('오류 종자', s, process.env.V ? stray.stack || stray : String(stray)); t.오류++; stray = null; }
  }
  done = true;
  const missing = ACTS.filter(k => !did[k]);
  console.log('판정과 상황 ' + js(t));
  console.log('실행한 동작 ' + js(did));
  console.log(`첫 종자 ${A} · ${N}회 · ${Math.round((Date.now() - began) / 1000)}초` + (missing.length ? ' · 한 번도 실행되지 않은 동작: ' + missing.join(' · ') : ''));
  if (t.오류 || missing.length || JUDGED.some(k => t[k])) process.exitCode = 1;
})();
