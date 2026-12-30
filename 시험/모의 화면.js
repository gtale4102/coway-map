/**
 * 모의 화면 - 화면(index.html)의 스크립트 전체를 Node 에서 실행하는 환경입니다. 통신은 「모의 기기.js」의 모의 서버로 잇습니다.
 *
 * 흉내 내는 것
 *  - 화면 요소: index.html 의 태그를 읽어 만들고, onclick 같은 태그 안의 동작도 실행합니다. 배치와 그림은 다루지 않습니다.
 *  - 카카오 지도 · 구글 로그인: 화면이 부르는 기능만 있습니다. 좌표 변환과 로그인의 결과는 시험이 정합니다. 지도의 배율은
 *    실제 카카오 지도의 수도권에서 잰 값입니다. 지도의 동작(누르기 등)은 mapFire 로 일으킵니다.
 *  - 화면과 분리된 작업(Worker): 넘긴 코드를 실행합니다. 배치 계산은 오래 걸리므로 workers 를 켠 시험에서만 답합니다.
 *  - 길찾기: navi 를 정한 시험에서만 답합니다. 정하지 않으면 연결되지 않은 것과 같습니다. 실제 서버에는 요청하지 않습니다.
 *  - 화면 테마: 본문보다 먼저 실행하는 테마 스크립트를 함께 실행합니다. 기기의 설정은 deviceDark 로 정하고 setDeviceDark 로 바꿉니다.
 *  - 글자의 너비: 실제 브라우저에서 잰 비율로 어림합니다.
 *  - 시각과 타이머: 모의 기기의 시계를 씁니다.
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다. 고객 정보와 키는 넣지 않습니다.
 */
'use strict';
const vm = require('vm');
const { html, copy, flush, VERSION, SR } = require('./모의 기기.js');

// ── 화면 요소 ──
const VOID = new Set(['area', 'base', 'br', 'col', 'hr', 'img', 'input', 'link', 'meta', 'path', 'circle']);
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');
const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

class Text { constructor(text) { this.text = text; this.parentElement = null; } get textContent() { return this.text; } }

class Element {
  constructor(doc, tag) {
    this.doc = doc; this.tagName = tag.toUpperCase(); this.nodes = []; this.parentElement = null; this.attrs = {}; this.listeners = {};
    this.style = {}; this.dataset = {}; this._value = undefined; this._checked = undefined; this.disabled = false; this.files = [];
    this.scrollTop = 0; this.scrollLeft = 0; this.offsetWidth = 100; this.offsetHeight = 20;
    const el = this;
    this.classList = {
      list: () => (el.attrs.class || '').split(/\s+/).filter(Boolean),
      contains: c => el.classList.list().includes(c),
      add: (...cs) => { el.attrs.class = [...new Set(el.classList.list().concat(cs))].join(' '); },
      remove: (...cs) => { el.attrs.class = el.classList.list().filter(c => !cs.includes(c)).join(' '); },
      toggle: (c, on) => { const want = on === undefined ? !el.classList.contains(c) : !!on; el.classList[want ? 'add' : 'remove'](c); return want; }
    };
  }
  setAttribute(k, v) {
    v = String(v); this.attrs[k] = v;
    if (k.startsWith('data-')) this.dataset[camel(k.slice(5))] = v;
    if (k === 'style') v.split(';').forEach(x => { const i = x.indexOf(':'); if (i > 0) this.style[camel(x.slice(0, i).trim())] = x.slice(i + 1).trim(); });
    if (k === 'disabled') this.disabled = true;
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = v; }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get children() { return this.nodes.filter(n => n instanceof Element); }
  get childElementCount() { return this.children.length; }
  get nextElementSibling() { const s = this.parentElement ? this.parentElement.children : []; return s[s.indexOf(this) + 1] || null; }
  get textContent() { return this.nodes.map(n => n.textContent).join(''); }
  set textContent(v) { this.nodes = []; if (String(v) !== '') this.add(new Text(String(v))); }
  get innerHTML() { return this.source || ''; }
  set innerHTML(v) { this.source = String(v); this.nodes = []; parse(this.doc, String(v), this); }
  get value() {
    if (this.tagName === 'SELECT') {
      const o = this.options; if (this._value !== undefined && o.some(x => x.value === this._value)) return this._value;
      const s = o.find(x => 'selected' in x.attrs) || o[0]; return s ? s.value : '';
    }
    if (this._value !== undefined) return this._value;
    if (this.tagName === 'TEXTAREA' || (this.tagName === 'OPTION' && !('value' in this.attrs))) return this.textContent;
    return this.attrs.value || '';
  }
  // 브라우저처럼 한 줄 입력 칸은 줄바꿈을 없애고, 여러 줄 입력 칸은 줄바꿈을 한 가지로 맞춥니다.
  set value(v) { v = v === null || v === undefined ? '' : String(v); this._value = this.tagName === 'INPUT' ? v.replace(/[\r\n]/g, '') : this.tagName === 'TEXTAREA' ? v.replace(/\r\n?/g, '\n') : v; }
  get checked() { return this._checked !== undefined ? this._checked : 'checked' in this.attrs; }
  set checked(v) {
    if (v && this.attrs.type === 'radio') this.doc.querySelectorAll('input').forEach(x => { if (x.attrs.name === this.attrs.name) x._checked = false; });
    this._checked = !!v;
  }
  get options() { return this.querySelectorAll('option'); }
  add(n) { if (n.parentElement) n.remove ? n.remove() : 0; n.parentElement = this; this.nodes.push(n); return n; }
  appendChild(n) { return this.add(n); }
  insertBefore(n, ref) { if (n.parentElement) n.remove(); n.parentElement = this; const i = ref ? this.nodes.indexOf(ref) : -1; if (i === -1) this.nodes.push(n); else this.nodes.splice(i, 0, n); return n; }
  remove() { const p = this.parentElement; if (p) p.nodes = p.nodes.filter(x => x !== this); this.parentElement = null; }
  removeChild(n) { n.remove(); return n; }
  contains(n) { for (; n; n = n.parentElement) if (n === this) return true; return false; }
  addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); }
  removeEventListener(k, f) { this.listeners[k] = (this.listeners[k] || []).filter(x => x !== f); }
  focus() {} select() { this.doc.selected = this; } blur() {} scrollIntoView() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }; }
  // 태그 안의 동작과 등록한 동작을 실행합니다.
  fire(kind, more) {
    const e = Object.assign({ type: kind, target: this, stopPropagation() {}, preventDefault() {}, touches: [], clientX: 0, clientY: 0, pageX: 0 }, more);
    if (kind === 'click' && this.tagName === 'A' && this.download) this.doc.onSave(this.download); // 파일 내려받기
    const code = this.attrs['on' + kind];
    if (code) this.doc.run(code, this, e);
    (this.listeners[kind] || []).slice().forEach(f => f.call(this, e));
  }
  click() { this.fire('click'); }
  matches(sel) { return sel.split(',').some(s => matchChain(this, s.trim().split(/\s+/))); }
  closest(sel) { for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n; return null; }
  all() { return this.children.flatMap(c => [c].concat(c.all())); }
  querySelectorAll(sel) { return this.all().filter(n => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matchOne(el, s) {
  const re = /([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|:(checked|last-child)/y;
  let i = 0;
  while (i < s.length) {
    re.lastIndex = i; const m = re.exec(s);
    if (!m) throw new Error('모의 화면이 모르는 찾기 방법: ' + s);
    i = re.lastIndex;
    if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
    if (m[2] && el.id !== m[2]) return false;
    if (m[3] && !el.classList.contains(m[3])) return false;
    if (m[4] && (!(m[4] in el.attrs) || (m[5] !== undefined && el.attrs[m[4]] !== m[5]))) return false;
    if (m[6] === 'checked' && !el.checked) return false;
    if (m[6] === 'last-child' && el.parentElement.children.slice(-1)[0] !== el) return false;
  }
  return true;
}
function matchChain(el, parts) {
  if (!matchOne(el, parts[parts.length - 1])) return false;
  if (parts.length === 1) return true;
  for (let p = el.parentElement; p; p = p.parentElement) if (matchChain(p, parts.slice(0, -1))) return true;
  return false;
}
function parse(doc, text, root) {
  const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  let at = root, last = 0, m;
  const words = s => { if (s) { const t = new Text(decode(s)); t.parentElement = at; at.nodes.push(t); } };
  while ((m = re.exec(text))) {
    words(text.slice(last, m.index)); last = re.lastIndex;
    if (m[1]) { let n = at; while (n !== root && n.tagName !== m[1].toUpperCase()) n = n.parentElement; if (n !== root) at = n.parentElement; continue; }
    if (!m[2]) continue;
    const el = new Element(doc, m[2]), ar = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g; let a;
    while ((a = ar.exec(m[3]))) el.setAttribute(a[1], decode(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] || ''));
    el.parentElement = at; at.nodes.push(el);
    if (!m[4] && !VOID.has(m[2].toLowerCase())) at = el;
  }
  words(text.slice(last));
}

// ── 화면의 원문 ──
const scripts = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map(m => m[1]);
const early = [...html.matchAll(/<script id="[\w-]+">\n([\s\S]*?)<\/script>/g)].map((m, i) => new vm.Script(m[1], { filename: '먼저 실행하는 스크립트 ' + (i + 1) }));
const compiled = scripts.map((s, i) => new vm.Script(s, { filename: '화면 스크립트 ' + (i + 1) }));
const bodyHtml = html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const jwt = (email, exp) => 'x.' + Buffer.from(JSON.stringify({ email, exp })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.x';

// 화면 하나(창 하나)입니다. device 는 모의 기기, options 는 아래 항목을 덮어씁니다.
class Screen {
  constructor(device, options) {
    Object.assign(this, {
      device, world: device.world, dead: false, writes: 0, refused: 0,
      user: '태일',
      login: 'user1@example.com', // 로그인 화면이 뜨면 고를 계정. null 이면 고르지 않고 기다립니다
      tokenLife: 3600,            // 새로 받는 토큰의 수명(초)
      net: null,                  // 모의 기기의 net 과 같습니다. 로그인 확인(ping)에는 pingNet 을 씁니다
      pingNet: null,
      geo: address => ({ lat: 36, lng: 128 }), // 주소 글자 → 좌표. null 이면 구하지 못함, Promise 이면 기다립니다
      navi: null,                 // 길찾기의 응답. (출발지, 도착지) → 응답 본문이며 Promise 이면 기다립니다
      naviCalls: [],              // 길찾기를 요청한 [출발지, 도착지]
      confirm: true,
      clipboard: null,            // 복사 기능. null 이면 없음, 'ok' 이면 됨, 'fail' 이면 실패
      execCopy: null,             // 이전 복사 방식. null 이면 없음, 아니면 true(됨) · false(실패)
      copied: null, savedAs: null, // 복사한 글자와 내려받은 파일의 이름
      workers: false,             // 분리된 작업이 답하는지. false 이면 계산 중인 채로 남고, 'none' 이면 이 기능이 없는 브라우저입니다
      works: [],                  // 분리된 작업에 맡긴 내용
      deviceDark: null,           // 기기의 화면 설정이 어두운지. null 이면 알려 주지 않는 브라우저입니다
      storeBlocked: null,         // 이 이름의 저장소를 읽고 쓰지 못하게 합니다
      readTime: 10,               // 파일을 읽는 데 걸리는 시간(ms)
      toasts: [], prompts: 0, reloads: 0, errors: [], shown: [], holds: [], listeners: {}
    }, options);
    this.build();
  }
  at() {}
  build() {
    const me = this, clock = this.world.clock;
    const doc = this.doc = new Element(null, 'document');
    doc.doc = doc; doc.visibilityState = 'visible';
    doc.body = new Element(doc, 'body'); doc.body.parentElement = doc; doc.nodes.push(doc.body);
    doc.documentElement = doc.body;
    parse(doc, bodyHtml, doc.body);
    doc.getElementById = id => doc.all().find(n => n.id === id) || null;
    doc.createElement = tag => {
      const el = new Element(doc, tag);
      if (tag === 'canvas') el.getContext = () => ({ font: '', measureText(text) { const px = Number(/(\d+)px/.exec(this.font)[1]); return { width: [...String(text)].reduce((n, c) => n + px * (c > '\u007f' ? 0.92 : 0.5), 0) }; } });
      return el;
    };
    doc.createElementNS = (ns, tag) => new Element(doc, tag);
    doc.onSave = name => { me.savedAs = name; };
    Object.defineProperty(doc, 'execCommand', { get: () => me.execCopy === null ? undefined : () => { if (me.execCopy) me.copied = doc.selected.value; return me.execCopy; } });
    const guard = f => (...a) => { if (me.dead) return; try { return f(...a); } catch (e) { me.errors.push(String(e && e.stack || e)); } };
    const timer = (f, ms) => clock.set(guard(f), ms || 0);
    // 같은 간격으로 되풀이하는 타이머입니다.
    const every = new Map(); let n = 0;
    const setEvery = (f, ms) => { const id = 'e' + (++n), go = () => { every.set(id, clock.set(() => { if (me.dead || !every.has(id)) return; go(); guard(f)(); }, ms)); }; go(); return id; };
    class MockDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.now()); } static now() { return clock.now(); } }

    class Drawn { constructor(o) { this.o = o; } setMap(m) { this.map = m; me.pins && this.pin && (m ? me.pins.add(this) : me.pins.delete(this)); } setPosition() {} setContent() {} getPosition() { return this.o.position; } setZIndex() {} setCenter() {} setRadius() {} getElement() { return null; } }
    class Pin extends Drawn { constructor(o) { super(o); this.pin = true; } }
    this.pins = new Set(); this.mapEvents = [];
    const point = (x, y) => ({ x, y });
    // 카카오 좌표는 위도 · 경도 1도의 길이이고, 단계가 1 늘면 픽셀 거리가 절반이 됩니다.
    const EAST = 220600, NORTH = 277860, hear = new Map(), overlays = new Set();
    const fire = (m, k, e) => ((hear.get(m) || {})[k] || []).forEach(f => guard(f)(e));
    this.mapFire = (k, e) => fire(me.run('map'), k, e);
    const redraw = m => overlays.forEach(o => { if (o.on === m) o.draw(); });
    const maps = {
      load: f => { timer(f, 0); },
      LatLng: class { constructor(a, b) { this.a = a; this.b = b; } getLat() { return this.a; } getLng() { return this.b; } toCoords() { return { getX: () => this.b * EAST, getY: () => this.a * NORTH }; } },
      LatLngBounds: class { extend() {} isEmpty() { return false; } }, Size: class {}, Point: class { constructor(x, y) { this.x = x; this.y = y; } }, MarkerImage: class { constructor(src) { this.src = src; } },
      Map: class {
        constructor(el, o) { this.el = el; while (el.childElementCount < 2) el.appendChild(new Element(doc, 'div')); this.panel = el.appendChild(new Element(doc, 'div')); this.level = o.level; this.center = o.center; }
        getLevel() { return this.level; } setLevel(v) { if (v === this.level) return; this.level = v; redraw(this); fire(this, 'zoom_changed'); fire(this, 'idle'); }
        setCenter(p) { this.center = p; redraw(this); fire(this, 'center_changed'); fire(this, 'idle'); } getCenter() { return this.center; } setBounds() {} relayout() {} setCursor(v) { this.cursor = v; }
        getProjection() {
          const k = 3.2 / 2 ** this.level, at = p => point(p.b * EAST * k, -p.a * NORTH * k);
          return { pointFromCoords: at, coordsFromPoint: p => new maps.LatLng(-p.y / NORTH / k, p.x / EAST / k), containerPointFromCoords: p => { const a = at(p), c = at(this.center); return point(a.x - c.x + (this.el.clientWidth || 0) / 2, a.y - c.y + (this.el.clientHeight || 0) / 2); } };
        }
      },
      AbstractOverlay: class { setMap(m) { if (this.on) { overlays.delete(this); this.onRemove(); } this.on = m; if (m) { overlays.add(this); this.onAdd(); this.draw(); } } getPanels() { return { overlayLayer: this.on.panel }; } getProjection() { return this.on.getProjection(); } },
      MarkerClusterer: class { addMarkers(ms) { ms.forEach(m => { if (m.pin) me.pins.add(m); }); } clear() { me.pins.clear(); } },
      Marker: Pin, CustomOverlay: Drawn, Polyline: Drawn, Circle: Drawn,
      event: { addListener(m, k, f) { if (!hear.has(m)) hear.set(m, {}); const on = hear.get(m); (on[k] = on[k] || []).push(f); }, trigger: (m, k) => { me.mapEvents.push(k); fire(m, k); } },
      services: { Status: { OK: 'OK' }, Geocoder: class { addressSearch(a, f) {
        me.geocoded = (me.geocoded || []).concat(a);
        Promise.resolve(me.geo(a)).then(g => { if (!me.dead) f(g ? [{ y: String(g.lat), x: String(g.lng) }] : [], g ? 'OK' : 'ZERO_RESULT'); });
      } } }
    };
    let credential = null;
    const signIn = () => { me.prompts++; if (me.login) me.signIn(me.login); };
    const google = { accounts: { id: { initialize: o => { credential = o.callback; }, renderButton() {}, prompt: signIn, disableAutoSelect() {} } } };
    this.credential = r => credential(r);

    const codes = [];
    class MockWorker {
      constructor(url) { this.code = codes[Number(url.slice(5))]; }
      postMessage(data) {
        const work = copy(data); me.works.push(work);
        if (!me.workers) return;
        timer(() => {
          if (this.stopped) return;
          // 화면의 값은 볼 수 없습니다. 계산이 많아 vm 보다 빠른 방법으로 실행합니다.
          this.work = this.work || new Function('postMessage', 'var onmessage;' + this.code + '\nreturn onmessage;')(v => { this.answer = v; });
          this.work({ data: work }); const answer = copy(this.answer);
          timer(() => { if (!this.stopped) this.onmessage({ data: answer }); }, 1);
        }, 1);
      }
      terminate() { this.stopped = true; }
    }

    const kept = this.device.storeFor(this), blocked = f => (k, ...a) => { if (k === this.storeBlocked) throw new Error('저장소를 쓸 수 없음'); return kept[f](k, ...a); };
    const store = this.storeBlocked === null ? kept : { getItem: blocked('getItem'), setItem: blocked('setItem'), removeItem: blocked('removeItem') };
    this.deviceTheme = { matches: !!this.deviceDark, heard: [], addEventListener(k, f) { this.heard.push(f); } };
    const box = this.box = {
      document: doc, localStorage: store, kakao: { maps }, google,
      console: { log() {}, warn() {}, info() {}, error: (...a) => me.errors.push(a.map(x => String(x && x.stack || x)).join(' ')) },
      setTimeout: timer, clearTimeout: id => clock.clear(id), setInterval: setEvery, clearInterval: id => { clock.clear(every.get(id)); every.delete(id); }, requestAnimationFrame: f => timer(f, 16),
      Date: MockDate, AbortController, atob, btoa, URL: { createObjectURL: b => { if (b.type === 'text/javascript') { codes.push(b.text); return 'blob:' + (codes.length - 1); } me.download = b; return 'blob:'; }, revokeObjectURL() {} }, Blob: class { constructor(p, o) { this.text = p.join(''); this.type = o && o.type || ''; } },
      Worker: this.workers === 'none' ? undefined : MockWorker, getComputedStyle: () => ({ fontFamily: 'sans-serif' }),
      navigator: { get clipboard() { return me.clipboard === null ? undefined : { writeText: async t => { if (me.clipboard !== 'ok') throw new Error('복사 거부'); me.copied = t; } }; }, locks: this.device.hasLocks ? this.device.locksFor(this) : undefined, userAgent: 'Mozilla/5.0 (Windows NT 10.0)', vibrate() {} },
      location: { href: 'https://example.com/', reload: () => { me.reloads++; } }, history: { pushState() {}, back() {} },
      innerWidth: 400, innerHeight: 800, addEventListener: (k, f) => { (me.listeners[k] = me.listeners[k] || []).push(f); }, removeEventListener() {}, open() {}, print() {},
      confirm: text => { me.shown.push(text); return me.confirm; }, alert() {},
      fetch: (url, o) => { if (!url.startsWith('https://script.google.com/')) throw new Error('서버가 아닌 곳에 요청함: ' + url); return me.fetch(o); },
      FileReader: class { readAsText(f) { this.read(f); } readAsArrayBuffer(f) { this.read(f); } read(f) { timer(() => { if (f.broken) this.onerror({}); else this.onload({ target: { result: f.text } }); }, me.readTime); } },
      // 엑셀 파일은 { 시트 이름: [행] } 을 그대로 넘깁니다.
      XLSX: { read: book => { if (!book || typeof book !== 'object') throw new Error('엑셀 파일이 아닙니다'); return { SheetNames: Object.keys(book), Sheets: book }; }, utils: { sheet_to_json: rows => copy(rows) } }
    };
    if (this.deviceDark !== null) box.matchMedia = () => this.deviceTheme;
    box.window = box; box.self = box;
    this.context = vm.createContext(box);
    doc.run = (code, el, e) => guard(() => vm.runInContext('(function (event) {' + code + '\n})', this.context).call(el, e))();
    early.concat(compiled).forEach(s => s.runInContext(this.context));
    // 저장 상태와 알림 문구를 차례로 적습니다.
    const toast = doc.getElementById('toast'), add = toast.classList.add;
    toast.classList.add = c => { add(c); if (c === 'show') me.toasts.push(toast.textContent); };
  }
  // 토큰은 화면이 읽을 수 있는 모양으로 만들고, 서버에는 그 안의 계정으로 전합니다.
  signIn(email) { return this.credential({ credential: jwt(email, Math.floor(this.world.clock.now() / 1000) + this.tokenLife) }); }
  // 길찾기 요청입니다. 구간마다 navi 의 답을 받아 두고, 실제 서버 코드가 그것을 카카오의 응답으로 받아 처리합니다.
  async directions(body, email) {
    const calls = body.legs.map(l => [{ lat: l[1], lng: l[0] }, { lat: l[3], lng: l[2] }]), server = this.world.server; this.naviCalls.push(...calls);
    if (!this.navi) throw new Error('network');
    const replies = copy(await Promise.all(calls.map(c => this.navi(...c))));
    server.properties.KAKAO_REST_KEY = 'mock-navi-key'; server.naviReply = (_, i) => ({ code: 200, body: replies[i] });
    const r = this.world.serve(body, email);
    return { ok: true, status: 200, json: async () => copy(r) };
  }
  async fetch(o) {
    if (this.dead) return new Promise(() => {});
    const w = this.world, body = JSON.parse(o.body), token = body.idToken; delete body.idToken;
    const { email, exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
    if (body.action === 'directions' && exp * 1000 > w.clock.now()) return this.directions(body, email);
    const wait = ms => ms ? new Promise(ok => w.clock.set(ok, ms)) : null;
    const plan = body.action === 'ping' ? this.pingNet : this.net && this.net(body.action, body);
    w.requests.push({ win: this, action: body.action, id: body.requestId, changes: copy(body.changes), email, at: w.clock.t });
    const answer = r => ({ ok: true, status: 200, json: async () => copy(r) });
    if (plan && plan.before) await wait(plan.before);
    if (plan === 'offline' || plan === 'cut' || (plan && plan.cut)) throw new Error('network');
    if (plan === 'late') { w.late.push({ body, email }); await new Promise((_, no) => o.signal.addEventListener('abort', () => { const e = new Error('abort'); e.name = 'AbortError'; no(e); })); }
    if (plan && plan.reply) return answer(plan.reply);
    const r = exp * 1000 <= w.clock.now() || (plan && plan.expired) ? { ok: false, error: 'unauthorized', reason: (plan && plan.expired) || 'expired' } : w.serve(body, email);
    if (plan && plan.after) await wait(plan.after);
    if (plan && plan.hold) await new Promise(ok => this.holds.push(ok));
    if (plan === 'cut-reply' || (plan && plan.cutReply)) throw new Error('network');
    if (this.dead) return new Promise(() => {});
    return answer(r);
  }
  setDeviceDark(on) { this.deviceTheme.matches = on; this.deviceTheme.heard.forEach(f => f({ matches: on })); }
  letGo() { const h = this.holds; this.holds = []; h.forEach(f => f()); }
  emit(kind, e) { (this.listeners[kind] || []).forEach(f => f(e || {})); }
  start() { this.emit('load'); return this; }
  die() { if (this.dead) return; this.dead = true; this.device.closed(this); }
  // 화면의 스크립트에서 글을 실행합니다. 화면이 실제로 부르는 함수를 부를 때 씁니다.
  run(code) { return vm.runInContext(code, this.context); }
  $(id) { const el = this.doc.getElementById(id); if (!el) throw new Error('화면에 없는 요소: ' + id); return el; }
  set(id, v) { this.$(id).value = v; }
  get data() { return copy(this.run('({ customers, categories, routeHistory, trash, manualFolders })')); }
  state() { return copy(this.run('saveQueue.state()')); }
  open(id) { return this.run(`isVisible(${JSON.stringify(id)})`); }
  customer(id) { const d = this.data; return d.customers.find(c => c.id === id) || d.trash.find(c => c.id === id) || null; }
  status() { const el = this.$('save-status'); return el.style.display === 'none' ? '' : el.textContent; }
  back() { return this.run('closeTopmostLayer()'); }
  // 지도에 표시된 점입니다.
  dots() { return this.doc.querySelectorAll('.map-dot'); }
  // 태그 안의 onclick 이 이 글인 요소를 누릅니다.
  tap(code, within) { const el = (within ? this.$(within) : this.doc).all().find(n => n.attrs.onclick === code); if (!el) throw new Error('누를 것이 없음: ' + code); el.click(); }
}

module.exports = { Screen, scripts, jwt, flush, VERSION, SR };
