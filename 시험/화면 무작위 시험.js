/**
 * 화면 무작위 시험 - 기기 3대(하나는 창 두 개)가 무작위로 고치고 끊기고 닫히는 상황을, 화면(index.html)의 저장 대기 구간과
 * 실제 서버 코드(apps-script\Code.js)로 반복합니다. 더미 자료만 씁니다.
 *
 *   node "시험/화면 무작위 시험.js" 2000 1       횟수 · 첫 종자
 * 환경 변수 V=1 이면 어긋난 사례를 보이고, SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다.
 *
 * 「서버 무작위 시험.js」의 기기 역할을 실제 StorageQueue 로 바꾼 것입니다. 판정 항목은 그대로이고, 기기 구조가 달라 고친 줄에는
 * 「// 바꿈」과 까닭을 적었습니다. 판정을 느슨하게 한 곳은 없으며, 「기록 못 함을 알린 뒤 닫힘」만 따로 셉니다.
 */
'use strict';
const { World, SR, SQ, copy } = require('./모의 기기.js');

const so = o => Object.keys(o).sort().reduce((r, k) => (o[k] === undefined || o[k] === null || (r[k] = o[k]), r), {});
const rng = s => () => (s = (s * 48271) % 2147483647) / 2147483647;
const vals = o => o.set ? Object.values(o.set).map(x => x[1]) : o.row ? Object.values(o.row) : [];
let uid = 0;

// 주소마다 다른 좌표를 줍니다. 좌표에서 주소를 되찾아 「좌표어긋남」을 판정합니다.
const points = new Map(), labels = new Map();
function point(address) {
  if (!points.has(address)) { const n = points.size + 1, p = { lat: 33 + n / 1e6, lng: 126 + n / 1e6 }; points.set(address, p); labels.set(p.lat + '/' + p.lng, address); }
  return points.get(address);
}

const JUDGED = ['유실이력', '유실수정', '묻지않고덮음', '부활', '고아', '기기불일치', '반쪽병합', '의도없는주소삭제', '미전송', '막힘', '다시열기오류', '좌표어긋남'];
const COUNTED = ['회차', '이력', '수정', '기록못함을알린뒤닫힘', '요청끊김', '응답끊김', '나중에도착', '닫힘', '다시열기비교', '이어받기', '답을기다림', '답', '답을기다리는동안수정', '화면고정중새자료', '저장뒤확인실패', '공간부족', '폴더와함께', '손상주입', '손상감지', '충돌응답', '폐기', '버린조회', '저장하지못함'];
const t = {}; JUDGED.concat(COUNTED).forEach(k => { t[k] = 0; });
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
const canon = data => { const k = a => a.map(so).sort((x, y) => x.id < y.id ? -1 : 1); return JSON.stringify([data.customers, data.trash].map(q => q.map(c => so(Object.assign({}, c, { addresses: k(c.addresses), logs: k(c.logs) }))).sort((x, y) => x.id < y.id ? -1 : 1)).concat([k(data.categories), k(data.manualFolders)])); };
const screenOf = data => canon(SR.assemble(SR.flatten(data)));
// 다시 열기 비교에만 씁니다. 분류를 삭제한 뒤 저장이 끝날 때까지는 고객사 자료에 이전 분류가 남아 있을 수 있고, 다시 열면 「미분류」로
// 만들어질 수 있습니다. 화면에는 두 경우 모두 「미분류」로 표시되므로 같은 값으로 봅니다.
const asShown = data => { const d = JSON.parse(JSON.stringify(data)); d.customers.forEach(c => { if (c.category && !d.categories.some(x => x.id === c.category)) c.category = 'cuc'; }); return d; };

// 두 자료에서 처음 달라지는 곳
function gap(a, b) { if (!a || !b) return '자료 없음 ' + !!a + ' ' + !!b; let i = 0; while (a[i] === b[i]) i++; return i + '\n  ' + a.slice(Math.max(0, i - 160), i + 160) + '\n  ' + b.slice(Math.max(0, i - 160), i + 160); }

class Run {
  constructor(seed) {
    const R = this.R = rng(seed * 7919 + 3); this.seed = seed;
    const init = { customers: [...Array(6)].map((_, i) => ({ id: 'c' + i, name: 'n' + i, category: 'c', memo: '', owner: '태일', addresses: [{ id: 'a' + i, address: 'x' }, { id: 'b' + i, address: 'z' }], logs: [{ id: 'l' + i, type: 'call', memo: '' }] })), trash: [], categories: [{ id: 'c', name: '다' }, { id: 'k1', name: '가' }, { id: 'k2', name: '나' }], manualFolders: [], routeHistory: [] };
    this.W = new World(init, R); this.calm = false; this.h = [];
    this.S = { ed: [], half: [], told: new Set(), logs: new Set(), delA: new Set(), restored: new Set(), shown: new Map() };
    const serve = this.W.serve.bind(this.W); this.W.serve = (body, email) => this.serve(serve, body, email);
    const one = (device, name, email) => ({ device, name, email, win: null, saves: [], fixed: false });
    const [d1, d2, d3] = [0, 0, 0].map(() => this.W.device());
    this.slots = [one(d1, 'A', 'user1@example.com'), one(d2, 'B', 'user2@example.com'), one(d3, 'C1', 'user2@example.com'), one(d3, 'C2', 'user2@example.com')];
    this.devices = [d1, d2, d3]; this.byAt = new Map(); this.names = new Map();
  }
  pick(a) { return a[Math.floor(this.R() * a.length)]; }

  // ── 서버 ──
  serve(serve, body, email) {
    if (body.action !== 'apply') return serve(body, email);
    const W = this.W, before = raw(W.server);
    if (!this.calm && this.R() < .03) this.spoil(body);
    const r = serve(body, email); W.server.hooks.afterBatch = null;
    if (!r.ok && !['conflict', 'reject', 'verify'].includes(r.outcome)) throw new Error('예상하지 않은 응답 ' + JSON.stringify(r) + ' ' + W.server.errors.slice(-1));
    if (!r.ok && r.outcome === 'reject' && r.error !== 'discarded') throw new Error('예상하지 않은 거부 ' + JSON.stringify(r));
    if (r.outcome === 'conflict') t.충돌응답++;
    if (r.outcome === 'verify') t.저장뒤확인실패++;
    this.record(before, raw(W.server), r.ok);
    // 바꿈: 반쪽병합은 화면이 만든 변경뿐 아니라, 나뉘고 답을 거쳐 실제로 저장된 요청도 봅니다(더 엄격).
    if (r.ok && !r.again) for (const o of body.changes) if (o.set && o.set.cid) {
      const [from, to] = o.set.cid;
      if (!body.changes.some(p => p.t === 'cust' && ((p.k === 'merge' && p.id === from) || (p.k === 'add' && p.id === to)))) this.S.half.push(o);
    }
    return r;
  }
  // 저장 뒤 확인 실패: 이번에 쓴 칸 하나를 다른 값으로 바꿔 놓습니다.
  spoil(body) {
    const book = this.W.server.book, list = [];
    for (const o of body.changes) if (o.k === 'set') for (const f of ['memo', 'name', 'contactPhone', 'contactName', 'address']) if (o.set[f] && o.set[f][1]) list.push([o, f]);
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
  record(before, after, ok) {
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
        h.push({ t: z, id, f, prev: b[f] ?? null, to: a[f] ?? null });
      }
      if (z === 'cust' && a.status === SR.MERGED && b.status !== SR.MERGED) h.push({ t: z, id, merge: a.into, prev: b });
    }
    if (!ok && h.length) throw new Error('저장하지 않은 요청이 시트를 바꿈');
    this.h.push(...h);
  }

  // ── 창 ──
  open(slot) {
    const run = this, R = this.R, D = slot.device; D.releaseDelay = this.calm || R() < .7 ? 0 : 1500;
    const w = slot.win = D.open({
      email: slot.email, free: this.calm || R() < .85,
      net(action, fields) {
        if (action === 'discard') t.폐기++;
        const before = Math.floor(R() * 900), after = Math.floor(R() * 900), x = R();
        if (run.calm) return { before, after };
        if (x < .1) { if (action === 'apply') t.요청끊김++; return { before, cut: true }; }
        if (x < .2) { if (action === 'apply') t.응답끊김++; return { before, after, cutReply: true }; }
        if (x < .27 && action === 'apply') { t.나중에도착++; return 'late'; }
        return { before, after };
      },
      killWhen(point, a, b) {
        if (point === 'write' && a.includes('list_') && b.includes('"took":[{')) t.이어받기++;
        if (run.calm || R() >= .006) return false;
        run.closing(slot, true); return true;
      }
    });
    w.slot = slot;
    if (slot.fixed) w.queue.moveOldData();
    const note = w.notices.push.bind(w.notices);
    w.notices.push = n => { this.noticed(slot, w, n); return note(n); };
    return w;
  }
  noticed(slot, w, n) {
    if (['save-error', 'screen-error', 'unreadable'].includes(n.kind)) say('다시열기오류', this.seed, '알림 ' + n.kind); // 바꿈: 읽지 못하는 목록과 화면 오류도 오류로 셉니다(더 엄격).
    if (n.kind === 'not-recorded' && this.saving) this.saving.told = true;
    if (n.kind === 'damaged') t.손상감지 += n.count;
    if (n.kind === 'failed') t.저장하지못함 += n.count;
    // 바꿈: 설계안 「충돌 처리」 표대로, 상대가 삭제한 분류나 폴더를 지정한 값은 미분류나 미지정이 되고 알림이 옵니다. 서버에 있다가 삭제된 분류나 폴더이고 알림을 받은 그 값만 알린 것으로 봅니다.
    if (n.kind === 'server') for (const x of n.notices) if (x.kind === 'category-missing' || x.kind === 'folder-missing') {
      const f = x.kind === 'category-missing' ? 'category' : 'manualFolderId';
      const q = this.W.requests.filter(r => r.action === 'apply' && r.win === w).reverse().flatMap(r => r.changes).find(o => o.t === 'cust' && o.id === x.id && ((o.set && o.set[f]) || (o.row && o.row[f])));
      const v = q && (q.row ? q.row[f] : q.set[f][1]);
      if (q && this.h.some(y => y.add && y.id === v && y.t === (f === 'category' ? 'cat' : 'folder'))) this.S.told.add(v);
    }
  }
  // 창이 닫힐 때, 기기에 기록하지 못했다고 이미 알렸고 서버에도 없는 저장을 따로 셉니다.
  closing(slot) {
    const w = slot.win, D = slot.device, kept = new Set();
    t.닫힘++;
    for (const k of D.keys('list_')) { const l = JSON.parse(D.map.get(k)); l.q.concat(l.confirmed).forEach(e => kept.add(e.at)); }
    for (const s of slot.saves) if (s.win === w && s.told && !kept.has(s.at)) s.lost = true;
  }
  die(slot) { this.closing(slot); slot.win.die(); }
  async reopen(slot) {
    const old = slot.win, D = slot.device; let before = null;
    if (old && !old.dead) {
      const s = old.state(), alone = !this.slots.some(x => x !== slot && x.device === D);
      if (alone && s.loaded && s.recorded && !s.leftBehind && !s.stale && !s.edited && !s.sending && !s.loading && old.free && !D.full) { before = screenOf(asShown(old.data)); D.releaseDelay = 0; } // 이전 창의 잠금이 늦게 풀리면 첫 화면에는 이어받을 것이 아직 없으므로, 바로 풀릴 때만 비교합니다.
      this.die(slot);
    }
    const w = this.open(slot);
    // 바꿈: 모형은 다시 만들 때 적용하지 못한 묶음을 셌습니다. 실제 구간은 안을 볼 수 없으므로, 닫기 직전의 화면과 다시 연 첫 화면이 같은지 봅니다.
    if (before !== null) {
      w.free = true; D.releaseDelay = 0; let first = null;
      w.onShow = () => { if (first === null) first = screenOf(asShown(w.data)); };
      await this.W.run(0); w.onShow = null; t.다시열기비교++;
      if (!w.dead && first !== before) say('다시열기오류', this.seed, slot.name, gap(first, before));
    }
  }

  // ── 사용자 ──
  save(slot, edit) {
    const w = slot.win, before = SR.flatten(w.data), intent = {}, held = w.state().asking;
    this.W.clock.t++; // 저장마다 시각이 달라 어느 저장의 변경인지 찾을 수 있습니다.
    edit(w.data, intent);
    w.data.customers.concat(w.data.trash).forEach(c => { delete c.lat; delete c.lng; }); // 대표 좌표는 주소에서 다시 구합니다(모형과 같음).
    const ops = SR.diff(before, SR.flatten(w.data), intent).ops, cur = SR.flatten(w.data), at = this.W.clock.t;
    for (const x of [before, cur]) for (const z of ['cat', 'folder']) for (const id in x[z]) this.names.set(x[z][id].name, id); // 이름은 서로 겹치지 않습니다.
    // 병합을 실행하지 않았는데 고객사에서 떨어져 나온 주소나 이력
    for (const g of SR.buildGroups(ops)) for (const o of g.ops) if (o.set && o.set.cid && !cur.cust[o.set.cid[0]] && before.cust[o.set.cid[0]] && !g.ops.some(p => p.k === 'merge' && p.id === o.set.cid[0])) this.S.half.push(o);
    if (ops.length && held) t.답을기다리는동안수정++;
    const s = { at, win: w, ops: copy(ops), told: false, result: null, lost: false };
    slot.saves.push(s); this.byAt.set(at, s); this.saving = s;
    w.queue.save(intent).then(r => { s.result = r.result; if (r.result === 'unrecorded') s.told = true; });
    this.saving = null;
  }
  tell(ops) { ops.forEach(o => { vals(o).forEach(v => this.S.told.add(v)); this.S.told.add(o.k + o.t + o.id); }); }
  // 화면에 보인 것만으로 답합니다. 보여 준 현재 값과, 저장하지 않기로 한 내용을 판정에 쓰려고 적어 둡니다.
  answer(slot) {
    const w = slot.win, a = this.pick(w.queue.asks().filter(x => x.ready)); if (!a) return;
    const choices = a.items.map(() => this.R() < .5 ? 'mine' : 'theirs'), s = this.byAt.get(a.at);
    a.items.forEach((x, i) => {
      const g = SR.buildGroups(s.ops).find(g => g.ops.some(o => o.id === x.id && o.k === x.kind)) || { ops: [] }, o = g.ops.find(o => o.id === x.id && o.k === x.kind);
      if (x.field) {
        const v = o && o.set[x.field] ? o.set[x.field][1] : null;
        // 바꿈: 모형은 거절한 묶음 전체를 알린 것으로 봤습니다. 여기서는 그 항목의 값만 알린 것으로 봅니다(더 엄격).
        if (choices[i] === 'theirs') { if (v !== null) this.S.told.add(v); return; }
        const now = x.current === '' ? null : (x.field === 'category' || x.field === 'manualFolderId') && this.names.has(x.current) ? this.names.get(x.current) : x.current;
        if (!this.S.shown.has(v)) this.S.shown.set(v, new Set()); this.S.shown.get(v).add(JSON.stringify(now));
      } else if (choices[i] === 'theirs') this.tell(g.ops);
      else if (x.reason === 'in-trash') this.S.restored.add(x.cid);
    });
    const r = w.queue.answer(a.id, a.rev, choices); if (!r.ok) throw new Error('답을 받지 않음 ' + JSON.stringify(r));
    t.답++;
  }
  act(slot) {
    const R = this.R, S = this.S, w = slot.win, st = w.data, cs = st.customers, x = R(), c = cs.length ? this.pick(cs) : null;
    const ed = (z, o, f, cid) => { const v = 'v' + (++uid); S.ed.push({ v, key: z + o.id, f, d: slot.name, cid, saw: o[f] || null }); o[f] = v; return v; };
    const go = f => this.save(slot, f);
    if (x < .04 && st.categories.length) return go(d => ed('cat', this.pick(d.categories), 'name'));
    if (x < .05) return go(d => { d.categories.push({ id: 'K' + (++uid), name: '분류' + uid }); });
    if (x < .055 && st.categories.length > 1) return go((d, i) => { const k = d.categories.pop(); i[k.id] = { del: true }; });
    if (x < .09) return this.reopen(slot);
    if (x < .13) { w.queue.appReturned(); return; }
    if (x < .145) { t.손상주입++; return go(d => { if (R() < .5) d.customers.forEach(k => { k.addresses = []; }); else d.customers = []; }); }
    if (!c) return;
    if (x < .28) return go(d => { const f = this.pick(['memo', 'name', 'category']), v = ed('cust', c, f, c.id); if (f === 'category') d.categories.push({ id: v, name: '분류' + v }); });
    if (x < .32) return go(d => { const v = ed('cust', c, 'manualFolderId', c.id); d.manualFolders.push({ id: v, name: '폴더' + v }); t.폴더와함께++; });
    if (x < .48 && c.addresses.length) return go((d, i) => { const a = this.pick(c.addresses); ed('addr', a, this.pick(['contactPhone', 'contactName', 'address']), c.id); Object.assign(a, point(a.address)); i[a.id] = { geo: a.address }; });
    if (x < .68) return go(() => { const id = 'L' + (++uid); c.logs.push(Object.assign({ id, type: 'call', memo: 'm' + uid }, c.addresses[0] && R() < .5 ? { addressId: c.addresses[0].id } : {})); S.logs.add(id); });
    if (x < .74) return go(() => { c.addresses.push({ id: 'A' + (++uid), address: 'x' + uid }); });
    if (x < .77 && c.addresses.length > 1) return go((d, i) => { const a = c.addresses.pop(); i[a.id] = { del: true }; S.delA.add(a.id); });
    if (x < .82) return go(d => { const id = 'C' + (++uid); d.customers.push({ id, name: 'n' + uid, category: 'c', memo: '', owner: '태일', addresses: [{ id: 'A' + (++uid), address: 'y' }], logs: [] }); });
    if (x < .87) return go(d => { d.customers = cs.filter(z => z !== c); d.trash.unshift(Object.assign({}, c, { deletedAt: 't' + (++uid) })); });
    if (x < .90 && st.trash.length) return go(d => { const k = d.trash.shift(); delete k.deletedAt; d.customers.push(k); S.restored.add(k.id); });
    if (x < .92 && st.trash.length) { if (!w.queue.canPurge().ok) return; return go((d, i) => { const k = d.trash.pop(); i[k.id] = { purge: true }; }); }
    if (x < .965 && cs.length > 3) { const b = this.pick(cs); if (b !== c) go((d, i) => { c.addresses = c.addresses.concat(b.addresses); c.logs = c.logs.concat(b.logs); d.customers = cs.filter(z => z !== b); i[b.id] = { into: c.id }; }); return; }
    if (c.addresses.length > 1) return go(d => { const a = c.addresses[c.addresses.length - 1], own = c.logs.filter(l => l.addressId === a.id); c.addresses = c.addresses.filter(z => z !== a); c.logs = c.logs.filter(l => l.addressId !== a.id); d.customers.push({ id: 'C' + (++uid), name: c.name, category: c.category, memo: '', owner: c.owner, addresses: [a], logs: own }); });
  }

  async go() {
    const R = this.R, W = this.W;
    for (const s of this.slots) this.open(s);
    await W.run(3000);
    for (let i = 0; i < 80; i++) {
      const slot = this.pick(this.slots), w = slot.win;
      if (w.dead) { if (R() < .6) await this.reopen(slot); }
      else if (!w.state().loaded && R() < .7) { /* 처음 불러오기를 기다립니다 */ }
      else {
        const x = R(), D = slot.device;
        if (x < .06) { if (D.full) D.full = null; else { const what = this.pick(['list_', 'received', 'failed_', '']); D.full = k => { const hit = k.includes(what); if (hit) t.공간부족++; return hit; }; } }
        else if (x < .16) { if (w.free) w.free = false; else { if (w.state().stale) t.화면고정중새자료++; w.free = true; w.queue.screenReady(); } }
        else if (x < .19) w.queue.connection(true);
        else if (x < .32 && w.queue.asks().length) this.answer(slot);
        else await this.act(slot);
      }
      if (W.late.length && R() < .15) this.deliverOne();
      await W.run(this.pick([0, 0, 1, 300, 900, 3000, 12000, 40000]));
      if (W.requests.length > 20000) throw new Error('요청이 끝없이 이어짐');
    }
    await this.settle();
    this.judge();
  }
  deliverOne() { const i = Math.floor(this.R() * this.W.late.length), x = this.W.late.splice(i, 1)[0]; this.W.serve(x.body, x.email); }
  left() { return this.slots.some(s => s.win.dead || s.win.state().waiting) || this.devices.some(d => d.keys('list_').length); }
  async settle() {
    const W = this.W; this.calm = true;
    this.devices.forEach(d => { d.full = null; d.releaseDelay = 0; });
    while (W.late.length && this.R() < .7) this.deliverOne();
    let n = 0;
    for (; n < 40; n++) {
      for (const s of this.slots) {
        if (s.win.dead) await this.reopen(s);
        s.win.free = true; s.win.queue.screenReady(); s.win.queue.connection(true); s.win.queue.appReturned();
      }
      await W.run(70000);
      for (const s of this.slots) for (let k = 0; k < 50 && s.win.queue.asks().some(a => a.ready); k++) { this.answer(s); await W.run(5000); }
      if (!this.left()) break;
    }
    if (n === 40) say('막힘', this.seed, JSON.stringify(this.slots.map(s => s.win.state()))); // 바꿈: 모형은 한 번의 전송 안에서 40번을, 여기서는 끊김이 없는 상태로 40차례를 돌아도 남는 것을 막힘으로 봅니다.
    if (this.left()) say('미전송', this.seed);
    while (W.late.length) this.deliverOne();
    await W.run(20000);
    for (const s of this.slots) s.win.queue.appReturned();
    await W.run(20000);
    t.답을기다림 += W.requests.length ? this.slots.reduce((k, s) => k + s.saves.filter(x => x.result === 'asking').length, 0) : 0;
  }

  // ── 판정 ──
  judge() {
    const S = this.S, s = this.seed, W = this.W, T = raw(W.server), h = this.h;
    for (const id of Object.keys(T.log)) if (T.log[id].gone) delete T.log[id];
    const want = canon(SR.assemble(copy(T)));
    for (const x of this.slots) if (screenOf(x.win.data) !== want) say('기기불일치', s, x.name, gap(screenOf(x.win.data), want));
    // 바꿈: 저장하지 못한 내용으로 옮긴 것은 그 보관 자리의 기록으로 확인합니다.
    for (const d of this.devices) for (const k of d.keys('failed_')) { const f = JSON.parse(d.map.get(k)); if (f.ops) this.tell(f.ops); }
    const purged = new Set(h.filter(x => x.purge).flatMap(x => x.purge)), arrived = new Map();
    h.forEach(x => { if (x.f) arrived.set(x.to, x); if (x.add) Object.values(x.add).forEach(v => arrived.set(v, x)); });
    const lostValues = new Set();
    for (const x of this.slots) for (const v of x.saves) if (v.lost) v.ops.forEach(o => { vals(o).forEach(y => lostValues.add(y)); lostValues.add(o.k + o.t + o.id); });
    const excused = new Set();
    for (const l of S.logs) if (!T.log[l] && !purged.has(l) && !S.told.has('addlog' + l)) { if (lostValues.has('addlog' + l)) excused.add(l); else say('유실이력', s, l); }
    // 바꿈: 모형에는 「같은 기기가 다시 고침 · 그 뒤에 직접 삭제하거나 병합함」의 예외가 있었습니다. 실제 구간은 저장마다 따로 보내므로 예외를 두지 않습니다(더 엄격).
    S.ed.forEach(e => { if (arrived.has(e.v) || S.told.has(e.v)) return; if (lostValues.has(e.v)) excused.add(e.v); else say('유실수정', s, JSON.stringify(e)); });
    t.기록못함을알린뒤닫힘 += excused.size;
    // 묻지 않고 덮음: 서버의 직전 값이, 그 값을 넣을 때 화면에서 본 값도 답할 때 보여 준 현재 값도 아닌 것
    // 바꿈: 모형은 「내 값」으로 답한 값을 모두 제외했습니다. 여기서는 답할 때 보여 준 현재 값과 같을 때만 인정합니다(더 엄격).
    h.forEach(x => {
      if (!x.f || typeof x.to !== 'string' || x.to[0] !== 'v') return;
      const e = S.ed.find(y => y.v === x.to && y.f === x.f); if (!e || e.key.replace(/^(cust|addr|cat)/, '') !== x.id) return;
      const prev = JSON.stringify(x.prev ?? null), shown = S.shown.get(e.v);
      if (prev !== JSON.stringify(e.saw) && !(shown && shown.has(prev))) say('묻지않고덮음', s, JSON.stringify(e), prev);
    });
    for (const id in T.cust) if (T.cust[id].status === '사용') {
      let last = '사용';
      h.filter(x => x.t === 'cust' && x.id === id).forEach(x => { if (x.merge) last = '병합'; if (x.purge) last = '영구'; if (x.f === 'status') { if (x.to === '사용' && !S.restored.has(id)) say('부활', s, id); last = x.to; } });
      if (last !== '사용') say('부활', s, id, last);
    }
    for (const z of ['addr', 'log']) for (const i in T[z]) { if (T[z][i].gone) continue; const c = T.cust[T[z][i].cid]; if (!c || (c.status !== '사용' && c.status !== '휴지통')) say('고아', s, z, i); }
    h.forEach(x => { if (x.del && x.t === 'addr' && !S.delA.has(x.id)) say('의도없는주소삭제', s, x.id); });
    for (const i in T.addr) { const q = T.addr[i]; if (!q.gone && typeof q.lat === 'number' && labels.get(q.lat + '/' + q.lng) !== q.address) say('좌표어긋남', s, i); }
    if (S.half.length) say('반쪽병합', s, JSON.stringify(S.half[0]));
    t.회차++; t.이력 += S.logs.size; t.수정 += S.ed.length;
    const mine = W.requests; // 저장이 끝나기 전에 시작한 조회를 버리고 바로 다시 조회한 횟수의 어림
    for (let i = 1; i < mine.length; i++) if (mine[i].action === 'load' && mine.slice(Math.max(0, i - 6), i).some(r => r.action === 'load' && r.win === mine[i].win && mine[i].at - r.at < 2000)) t.버린조회++;
  }
}

(async () => {
  const N = +process.argv[2] || 1000, A = +process.argv[3] || 1;
  let stray = null, done = false; process.on('exit', () => { if (!done) { console.log('시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray = e; });
  for (let s = A; s < A + N; s++) {
    uid = 0; const run = new Run(s);
    try { await run.go(); } catch (e) { stray = stray || e; }
    if (stray) { console.log('오류 종자', s, process.env.V ? stray.stack || stray : String(stray)); process.exitCode = 1; t.오류 = (t.오류 || 0) + 1; stray = null; }
  }
  done = true;
  console.log(JSON.stringify(t));
  if (JUDGED.some(k => t[k])) process.exitCode = 1;
})();
