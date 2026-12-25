/**
 * 모의 기기 - 화면(index.html)의 저장 규칙 구간과 저장 대기 구간을 그대로 잘라 내어 Node 에서 실행하는 환경입니다.
 *
 * 흉내 내는 것
 *  - 기기 저장소: 같은 기기의 창들이 함께 씁니다. 공간 부족으로 기록이 실패하게 할 수 있습니다.
 *  - 잠금(Web Locks): 창이 닫히면 풀립니다. 새로고침 직후처럼 늦게 풀리게 할 수 있습니다.
 *  - 시각과 타이머: 시험이 직접 움직입니다.
 *  - 통신: 실제 서버 코드를 모의 구글 시트에서 부릅니다. 요청과 응답을 끊거나 나중에 도착하게 할 수 있습니다.
 *  - 앱이 닫힘: 정한 시점부터 그 창의 기록과 통신이 모두 멈춥니다.
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다(보호를 끈 사본을 시험할 때 씁니다).
 * 환경 변수 SERVER_CODE 로 다른 서버 코드 파일을 지정할 수 있습니다.
 * 고객 정보와 시험용 서버의 주소 · 번호 · 키는 넣지 않습니다.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { Server } = require('./모의 구글 시트.js');
const { BEGIN, END } = require('../도구/저장규칙 반영.js');
const ROOT = path.join(__dirname, '..');
const HTML = process.env.SCREEN_HTML || path.join(ROOT, 'index.html');
const QUEUE_BEGIN = '// ==== 저장 대기 시작 ====', QUEUE_END = '// ==== 저장 대기 끝 ====';

const html = fs.readFileSync(HTML, 'utf8').replace(/\r/g, '');
function cut(begin, end) {
  if (html.split(begin).length !== 2 || html.split(end).length !== 2) throw new Error('화면의 표시 구간이 하나가 아닙니다: ' + begin.slice(0, 20));
  return html.slice(html.indexOf('\n', html.indexOf(begin)) + 1, html.indexOf(end));
}
const { StorageRules: SR, STORAGE_RULE_VERSION: VERSION, StorageQueue: SQ } =
  new vm.Script('(function () {\n' + cut(BEGIN, END) + '\n' + cut(QUEUE_BEGIN, QUEUE_END) + '\nreturn { StorageRules, STORAGE_RULE_VERSION, StorageQueue };\n})()', { filename: '화면 구간' }).runInThisContext();
const SERVER_CODE = fs.readFileSync(process.env.SERVER_CODE || path.join(ROOT, 'apps-script/Code.js'), 'utf8').replace(/\r/g, '');

const OLD_KEYS = ['STORAGE_KEY', 'CAT_KEY', 'ROUTE_HIST_KEY', 'TRASH_KEY', 'MANUAL_FOLDER_KEY', 'DELETED_IDS_KEY', 'DELETED_ROUTE_HIST_KEY', 'DELETED_FOLDER_IDS_KEY', 'PURGED_TRASH_IDS_KEY']
  .map(name => { const m = new RegExp('const ' + name + " = '([^']+)'").exec(html); if (!m) throw new Error('이전 화면의 자리 이름을 찾지 못함: ' + name); return m[1]; });

const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const flush = () => new Promise(r => setImmediate(r));
const never = () => new Promise(() => {});

class Clock {
  constructor() { this.t = Date.parse('2026-12-25T00:00:00Z'); this.shift = 0; this.timers = new Map(); this.n = 0; }
  now() { return this.t + this.shift; }
  set(f, ms) { this.timers.set(++this.n, { f, at: this.t + ms, n: this.n }); return this.n; }
  clear(id) { this.timers.delete(id); }
  // ms 만큼 시간을 보냅니다. 그 사이의 타이머를 순서대로 실행합니다.
  async run(ms) {
    const end = this.t + ms;
    for (;;) {
      await flush();
      let next = null;
      for (const [id, x] of this.timers) if (x.at <= end && (!next || x.at < next.at || (x.at === next.at && x.n < next.n))) next = Object.assign({ id }, x);
      if (!next) break;
      this.timers.delete(next.id); this.t = Math.max(this.t, next.at); next.f();
    }
    this.t = end;
    await flush();
  }
}

class World {
  // data 처음 자료(중첩 모양) · server 이미 준비한 서버(넘기면 data 를 쓰지 않고 그 서버의 자료로 시작합니다)
  constructor(data, random, server) {
    this.clock = new Clock(); this.random = random || Math.random; this.requests = []; this.late = []; this.seq = 0;
    if (server) { this.server = server; return; }
    this.server = new Server(SERVER_CODE);
    this.server.call('createStorageTabs_');
    const t = SR.flatten(data);
    for (const z of SR.TABLES) {
      const def = SR.TABS[z], sheet = this.server.book.sheet(def.title), titles = sheet.rows[0];
      sheet.rows = [titles].concat(Object.keys(t[z]).map(id => { const c = SR.toCells(z, id, t[z][id]); return titles.map(x => c[x]); }));
      sheet.rowCount = Math.max(sheet.rowCount, sheet.rows.length + 5);
    }
    this.server.call('setStorageMode_', '새 방식');
  }
  device() { return new Device(this); }
  run(ms) { return this.clock.run(ms === undefined ? 0 : ms); }
  serve(body, email) { return this.server.post(body, email); }
  load() { const r = this.server.post({ action: 'load' }); if (!r.ok) throw new Error('조회 실패 ' + JSON.stringify(r)); return r.data; }
  version() { return Number(this.server.book.values('저장 정보')[1][1]); }
  // 다른 사람이 다른 기기에서 고친 것을 서버에 바로 저장합니다.
  other(edit) {
    const before = this.load(), next = copy(before), intent = {};
    edit(next, intent, id => next.customers.find(c => c.id === id) || next.trash.find(c => c.id === id));
    const d = SR.diff(SR.flatten(before), SR.flatten(next), intent);
    if (d.odd) throw new Error('시험의 잘못: 까닭 없이 없어진 자료');
    const r = this.server.post({ action: 'apply', requestId: 'other' + (++this.seq), ruleVersion: VERSION, changes: d.ops }, 'user2@example.com');
    if (!r.ok) throw new Error('시험의 잘못: 상대의 저장 실패 ' + JSON.stringify(r));
    return r;
  }
  // 늦게 도착하는 요청을 이제 서버에 전합니다.
  deliver() { const list = this.late; this.late = []; return list.map(x => this.serve(x.body, x.email)); }
  count(action, win) { return this.requests.filter(r => r.action === action && (!win || r.win === win)).length; }
}

class Device {
  constructor(world) { this.world = world; this.map = new Map(); this.full = null; this.hasLocks = true; this.releaseDelay = 0; this.held = new Map(); this.waiting = []; }
  // 창을 엽니다. options 는 Win 의 항목을 덮어씁니다.
  open(options) { const w = new Win(this, options); w.started = w.queue.start(); return w; }
  keys(prefix) { return [...this.map.keys()].filter(k => k.startsWith(SQ.PREFIX + prefix)); }
  storeFor(win) {
    const map = this.map, dev = this;
    return {
      get length() { return map.size; },
      key: i => [...map.keys()][i] ?? null,
      getItem: k => map.has(k) ? map.get(k) : null,
      setItem(k, v) {
        if (win.dead) return;
        if (dev.full && dev.full(k, v)) { win.refused++; const e = new Error('저장 공간 부족'); e.name = 'QuotaExceededError'; throw e; }
        map.set(k, String(v)); win.writes++;
        win.at('write', k, String(v));
      },
      removeItem(k) { if (win.dead) return; map.delete(k); win.writes++; win.at('erase', k); }
    };
  }
  locksFor(win) {
    const dev = this;
    const grant = q => {
      dev.held.set(q.name, q.win);
      Promise.resolve().then(() => q.win.dead ? never() : q.f({ name: q.name })).then(q.ok, q.no).then(() => { if (!q.win.dead) dev.release(q.name); });
    };
    this.grant = grant;
    return { request(name, options, f) {
      if (win.dead) return never();
      return new Promise((ok, no) => {
        const q = { name, win, f, ok, no };
        if (!dev.held.has(name)) grant(q);
        else if (options && options.ifAvailable) Promise.resolve().then(() => win.dead ? never() : f(null)).then(ok, no);
        else dev.waiting.push(q);
      });
    } };
  }
  release(name) {
    this.held.delete(name);
    const i = this.waiting.findIndex(q => q.name === name && !q.win.dead);
    if (i !== -1) this.grant(this.waiting.splice(i, 1)[0]);
  }
  closed(win) {
    const names = [...this.held].filter(([, w]) => w === win).map(([n]) => n);
    const go = () => names.forEach(n => { if (this.held.get(n) === win) this.release(n); });
    if (this.releaseDelay) this.world.clock.set(go, this.releaseDelay); else go();
  }
}

class Win {
  constructor(device, options) {
    Object.assign(this, {
      device, world: device.world, dead: false, writes: 0, refused: 0,
      email: 'user1@example.com', free: true, data: { customers: [], categories: [], routeHistory: [], trash: [], manualFolders: [] },
      net: null, killWhen: null, holds: [], notices: [], states: [], shows: 0, otherOpen: undefined
    }, options);
    const clock = this.world.clock;
    this.queue = SQ.create({
      oldKeys: OLD_KEYS,
      call: (action, fields, ms) => this.call(action, fields, ms),
      readScreen: () => this.data,
      showScreen: d => { this.data = d; this.shows++; if (this.onShow) this.onShow(); },
      canReplace: () => this.free,
      account: () => this.email,
      store: device.storeFor(this), locks: device.hasLocks ? device.locksFor(this) : null,
      now: () => clock.now(), setTimer: (f, ms) => clock.set(() => { if (!this.dead) f(); }, ms), clearTimer: id => clock.clear(id), random: () => this.world.random(),
      onState: s => { if (!this.dead) this.states.push(s); }, onNotice: n => { if (!this.dead) this.notices.push(copy(n)); },
      otherWindowOpen: this.otherOpen
    });
  }
  // 앱이 닫힘. 그 뒤로는 기록도 통신도 하지 못합니다.
  die() { if (this.dead) return; this.dead = true; this.device.closed(this); }
  at(point, a, b) { if (!this.dead && this.killWhen && this.killWhen(point, a, b)) this.die(); }
  // net(action, fields) 이 돌려주는 것: 없음 정상 · 'cut' 요청이 끊김 · 'cut-reply' 응답이 끊김 · 'late' 시간 초과 뒤 나중에 도착 ·
  // 'offline' 연결 없음 · { before, after } 요청과 응답이 걸리는 시간(ms), 여기에 cut 또는 cutReply 를 더할 수 있음 · { reply } 서버를 부르지 않고 그 답을 받음 · { hold } 서버는 처리하고 답은 release 할 때 받음
  async call(action, fields, ms) {
    if (this.dead) return never();
    this.at('send', action, fields);
    if (this.dead) { return never(); }
    const w = this.world, body = Object.assign({ action }, copy(fields)), email = this.email, plan = this.net && this.net(action, fields);
    w.requests.push({ win: this, action, id: fields.requestId, changes: copy(fields.changes), at: w.clock.t, limit: ms });
    let r;
    const wait = async ms => { if (ms) await new Promise(ok => w.clock.set(ok, ms)); };
    if (plan && plan.before) { await wait(plan.before); if (this.dead && !plan.arrives) return never(); }
    if (plan && plan.cut) r = { ok: false, error: 'network' };
    else if (plan === 'offline' || plan === 'cut') r = { ok: false, error: 'network' };
    else if (plan === 'late') { w.late.push({ body, email }); await new Promise(ok => w.clock.set(ok, ms)); r = { ok: false, error: 'timeout' }; }
    else if (plan && plan.reply) r = copy(plan.reply);
    else {
      r = w.serve(body, email);
      this.at('served', action, r);
      if (plan && plan.after) await wait(plan.after);
      if (plan === 'cut-reply' || (plan && plan.cutReply)) r = { ok: false, error: 'network' };
      if (plan && plan.hold) await new Promise(ok => this.holds.push(ok));
    }
    await null;
    return this.dead ? never() : r;
  }
  letGo() { const h = this.holds; this.holds = []; h.forEach(f => f()); }
  find(id) { return this.data.customers.find(c => c.id === id) || this.data.trash.find(c => c.id === id); }
  // 화면의 자료를 고치고 저장을 실행합니다. edit 이 돌려준 것이 실행한 동작(intent)입니다.
  save(edit) { const intent = {}; edit(this.data, intent, id => this.find(id)); return this.queue.save(intent); }
  state() { return this.queue.state(); }
  kinds() { return this.notices.map(n => n.kind); }
}

module.exports = { World, Device, Win, Clock, SR, SQ, VERSION, OLD_KEYS, HTML, html, copy, flush, BEGIN, END, QUEUE_BEGIN, QUEUE_END };
