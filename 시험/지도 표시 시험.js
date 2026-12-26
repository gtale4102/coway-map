/**
 * 지도 표시 시험 - 점과 상호명의 배치 · 보관 · 누르기를 화면(index.html)의 스크립트 전체를 실행해 확인합니다.
 *
 *   node "시험/지도 표시 시험.js"        전체(1 ~ 10단계의 전체 배치를 만들므로 수십 초 걸립니다)
 *   node "시험/지도 표시 시험.js" 2 5    번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다. 더미 자료만 씁니다.
 */
'use strict';
const { World, copy } = require('./모의 기기.js');
const { Screen } = require('./모의 화면.js');

const results = []; let current = '', screens = [];
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }

// ── 더미 자료 ── 실제 고객사 자료가 아니며, 난수 종자가 고정되어 언제나 같은 자료입니다. 자리는 150곳입니다.
function mapDummy() {
  let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const colors = ['#ff0000', '#ff6600', '#ffff00', '#00cc00', '#0000ff', '#000080', '#8b00ff', '#8b4513', '#444444'];
  const A = ['가온', '나래', '다솜', '라온', '마루', '바른', '새봄', '아람', '자람', '차오름', '한결', '해솔', '누리', '도담', '미르', '보람', '슬기', '온새', '이음', '하람'];
  const B = ['상사', '산업', '테크', '물산', '의원', '학원', '전자', '건설', '푸드', '연구소', '법률사무소', '디자인스튜디오'];
  const hubs = [[37.4985, 127.0276, 30, 0.010], [37.5665, 126.9780, 18, 0.010], [37.5215, 126.9243, 14, 0.008], [37.4785, 126.8820, 14, 0.007], [37.5445, 127.0557, 10, 0.008], [37.3947, 127.1112, 14, 0.010], [37.6360, 127.2165, 8, 0.02], [37.2636, 127.0286, 8, 0.03], [37.4563, 126.7052, 8, 0.03], [37.6584, 126.8320, 8, 0.03]];
  const customers = [];
  const place = (id, lat, lng, label) => ({ id, label: label || '', address: '시험 주소 ' + id, detail: '', lat, lng, contactName: '', contactPhone: '' });
  const add = (lat, lng) => {
    const k = customers.length, n = k + 1;
    customers.push({ id: 'd' + n, name: '시험 ' + A[k % 20] + B[(k * 7) % 12], category: 'k' + Math.floor(R() * 9), memo: '', owner: n % 9 < 5 ? '태일' : '정열', createdAt: '2026-01-01T00:00:00.000Z', addresses: [place('p' + n, lat, lng)], logs: [] });
  };
  hubs.forEach(h => { for (let i = 0; i < h[2]; i++) { const r = h[3] * Math.sqrt(-2 * Math.log(R() + 1e-6)) / 1.6, a = R() * 6.283; add(h[0] + r * Math.sin(a), h[1] + r * Math.cos(a) * 1.2); } });
  for (let i = 0; i < 14; i++) add(37.2 + R() * 0.6, 126.6 + R() * 0.8);
  [3, 40, 70].forEach(i => { const p = customers[i].addresses[0]; add(p.lat, p.lng); if (i === 3) add(p.lat, p.lng); });
  const c = customers[10]; c.addresses[0].label = '본점'; c.addresses.push(place('p11b', 37.51, 127.06, '연구동'), place('p11c', 37.4, 127.1, '판교점'));
  add(37.489, 127.01); const m = customers[customers.length - 1]; for (let i = 2; i <= 4; i++) m.addresses.push(place(m.addresses[0].id + '_' + i, 37.489, 127.01, i + '층'));
  add(37.61, 127.0); customers[customers.length - 1].name = '시험 <b>"태그\'</b>';
  add(null, null);
  return { customers, categories: colors.map((color, i) => ({ id: 'k' + i, name: '분류' + (i + 1), color })).concat({ id: 'cuc', name: '미분류', color: '#9ca3af' }), manualFolders: [], routeHistory: [], trash: [] };
}

// 시험에서만 씁니다. 배치의 누락 · 겹침 · 선 교차 · 상호명을 지나는 선의 수를 셉니다.
function scoreLevel(points, out) {
  const box = (p, a) => ({ x: p.x + a.dx, y: p.y + a.dy, w: p.w, h: p.h }), n = { missing: 0, beside: 0, lines: 0, overlap: 0, onDot: 0, cross: 0, through: 0, longest: 0 };
  const B = out.map((a, i) => a && box(points[i], a)), L = out.map((a, i) => a && (a.lx || a.ly) ? { x1: points[i].x, y1: points[i].y, x2: points[i].x + a.lx, y2: points[i].y + a.ly } : null);
  const o = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
  out.forEach((a, i) => {
    if (!a) { n.missing++; return; }
    const s = L[i]; if (s) { n.lines++; n.longest = Math.max(n.longest, Math.round(Math.hypot(a.lx, a.ly))); } else n.beside++;
    points.forEach(p => { if (p.x > B[i].x && p.x < B[i].x + B[i].w && p.y > B[i].y && p.y < B[i].y + B[i].h) n.onDot++; });
    out.forEach((b, j) => {
      if (!b || j === i) return;
      if (j > i && B[i].x < B[j].x + B[j].w && B[j].x < B[i].x + B[i].w && B[i].y < B[j].y + B[j].h && B[j].y < B[i].y + B[i].h) n.overlap++;
      const t = L[j];
      if (j > i && s && t && o(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1) * o(s.x1, s.y1, s.x2, s.y2, t.x2, t.y2) < 0 && o(t.x1, t.y1, t.x2, t.y2, s.x1, s.y1) * o(t.x1, t.y1, t.x2, t.y2, s.x2, s.y2) < 0) n.cross++;
      if (s) for (let k = 0.05; k < 1; k += 0.02) { const x = s.x1 + a.lx * k, y = s.y1 + a.ly * k; if (x > B[j].x && x < B[j].x + B[j].w && y > B[j].y && y < B[j].y + B[j].h) { n.through++; break; } }
    });
  });
  return n;
}

const KEY = 'coway_map_layout_';
const place = (id, lat, lng, more) => Object.assign({ id, label: '', address: '더미로 ' + id, detail: '', lat, lng, contactName: '', contactPhone: '' }, more);
const customer = (n, places, more) => Object.assign({ id: 'c' + n, name: '더미상사' + n, category: 'k1', memo: '', owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: places, logs: [] }, more);
// c1 과 c2 는 같은 자리이고 분류가 다릅니다. c5 는 상대방의 고객사입니다.
const small = () => ({
  customers: [customer(1, [place('a1', 37.5, 127.1)]), customer(2, [place('a2', 37.50001, 127.10001)], { name: '더미의원', category: 'k2' }), customer(3, [place('a3', 37.503, 127.104)], { category: 'k2' }),
    customer(4, [place('a4', 37.52, 127.12, { label: '본점' }), place('b4', 37.47, 127.05)]), customer(5, [place('a5', 37.48, 127.02)], { owner: '정열' })],
  categories: [{ id: 'k1', name: '분류1', color: '#111111' }, { id: 'k2', name: '분류2', color: '#ffff00' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }], manualFolders: [], routeHistory: [], trash: []
});

// ── 준비와 도우미 ──
function screen(D, options) { D.map.set('coway_user_v2', '태일'); const s = new Screen(D, options).start(); screens.push(s); return s; }
async function ready(data, options) { const W = new World(data || small()), D = W.device(), s = screen(D, Object.assign({ workers: true }, options)); await W.run(3000); return { W, D, s }; }
const levels = s => s.works.filter(w => w.points).length; // 전체 배치를 맡긴 수
const labels = s => copy(s.run('mapLayer.spots.map(s => s.shown ? s.rows.map(r => r.text) : null)'));
const boxes = s => copy(s.run('mapLayer.spots.map(s => s.shown && { x: s.left, y: s.top, w: s.w, h: s.h })'));
const overlaps = B => B.reduce((n, a, i) => n + B.slice(i + 1).filter(b => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).length, 0);
const kept = D => [...D.map.keys()].filter(k => k.startsWith(KEY));
const spotAt = (s, id) => copy(s.run(`(() => { const at = mapScreenAt(), s = mapLayer.spots.find(s => s.rows.some(r => r.c.id === '${id}')); return { x: at.x + s.x, y: at.y + s.y, left: at.x + s.left, top: at.y + s.top, w: s.w, h: s.h }; })()`));
async function edit(W, s, id, field, v) { s.run(`openDetail('${id}')`); await W.run(1200); s.run(`openEditSheet('${id}')`); await W.run(300); s.set(field, v); s.tap('submitForm()'); }

const tests = {
  '1. 1 ~ 10단계의 전체 배치': async () => {
    const { W, D, s } = await ready(mapDummy(), { workers: false });
    same('모든 고객사가 점으로 있음', [s.run("setOwnerFilter('all'); mapLayer.spots.length"), s.dots().length, s.run('new Set(mapLayer.spots.flatMap(s => s.rows.map(r => r.c.id))).size')], [150, 150, 152]);
    same('배치가 없으면 점만', labels(s).filter(Boolean).length, 0);
    s.workers = true; s.run('stopMapLayoutWorker(); planMapLayouts()');
    for (let i = 0; i < 200 && kept(D).filter(k => k.startsWith(KEY + 'all_')).length < 10; i++) await W.run(3);
    s.workers = false;
    const limit = { 8: [3, 9], 9: [12, 42], 10: [34, 142] };
    for (let level = 1; level <= 10; level++) {
      const points = copy(s.run(`mapPoints(mapModelOf('all'), ${level})`)), at = copy(s.run(`mapLayoutAt(mapModelOf('all'), ${level})`)) || points.map(() => null), n = scoreLevel(points, at);
      same(level + '단계 - 누락 · 상호명끼리 겹침 · 점 위에 놓인 상호명', [n.missing, n.overlap, n.onDot], [0, 0, 0]);
      if (limit[level]) check(level + '단계 - 선 교차 · 상호명을 지나는 선', n.cross <= limit[level][0] && n.through <= limit[level][1], [n.cross, n.through]);
      s.run(`map.setLevel(${level})`);
      same(level + '단계 - 화면에 놓은 상호명', [labels(s).filter(Boolean).length, overlaps(boxes(s))], [150, 0]);
      console.log(`    ${level}단계 선 ${n.lines} · 선 교차 ${n.cross} · 상호명을 지나는 선 ${n.through} · 가장 긴 선 ${n.longest}px`);
    }
  },
  '2. 보관한 배치가 있으면 계산하지 않고 표시': async () => {
    const { W, D, s } = await ready(); same('처음에는 만들어 보관', [levels(s) > 0, kept(D).length], [true, 30]); const first = boxes(s); s.die();
    const n = screen(D, { workers: true }); await W.run(3000);
    same('다시 열면 계산하지 않음', [levels(n), boxes(n)], [0, first]);
    for (const level of [6, 7, 9, 10]) { n.run(`map.setLevel(${level})`); check(level + '단계 - 바로 표시', labels(n).length === 4 && labels(n).every(Boolean), labels(n)); }
    n.run("setOwnerFilter('all')"); same('담당자를 바꿔도 바로 표시', [levels(n), labels(n).filter(Boolean).length], [0, 5]);
    n.run('map.setLevel(12)'); check('11단계 이상은 축소했을 때만 만듦', !labels(n).some(Boolean) && levels(n) === 1, [labels(n), levels(n)]); await W.run(100); same('12단계 표시', labels(n).filter(Boolean).length, 5);
  },
  '3. 자료를 고친 뒤': async () => {
    const { W, D, s } = await ready(), before = boxes(s), print = s.run("mapModelOf('me').print"); s.workers = false; let made = levels(s);
    await edit(W, s, 'c1', 'f-memo', '메모만 고침'); await W.run(3000);
    same('메모만 고치면 다시 만들지 않음', [s.customer('c1').memo, levels(s), s.run("mapModelOf('me').print") === print], ['메모만 고침', made, true]);
    await edit(W, s, 'c3', 'f-name', '이름을 길게 고친 더미상사'); await W.run(3000);
    check('상호명을 고치면 바로 표시', labels(s).every(Boolean) && labels(s).flat().includes('이름을 길게 고친 더미상사'), labels(s)); same('겹침 없음', overlaps(boxes(s)), 0);
    same('바뀌지 않은 자리는 그대로', [0, 2, 3].map(i => boxes(s)[i]), [0, 2, 3].map(i => before[i])); check('배치를 다시 만들기 시작함', levels(s) > made, levels(s)); made = levels(s);
    s.run("openAddSheet(); if (!document.querySelectorAll('#f-addresses .addr-wrap').length) addAddressRow()"); s.set('f-name', '새 더미'); s.doc.querySelectorAll('#f-addresses .addr-wrap')[0].querySelector('.addr-addr').value = '더미로 9'; s.tap('submitForm()'); await W.run(3000);
    check('추가하면 바로 표시', labels(s).length === 5 && labels(s).every(Boolean) && labels(s).flat().includes('새 더미'), labels(s));
    s.workers = true; s.run('stopMapLayoutWorker(); planMapLayouts()'); await W.run(1000);
    same('새 배치로 바뀜', [s.run('mapLayoutJob'), MAP_ALL.every(k => JSON.parse(D.map.get(KEY + k)).print === s.run(`mapModelOf('${k.split('_')[0]}').print`))], [null, true]);
  },
  '4. 계산하는 동안 자료가 바뀜': async () => {
    const { W, s } = await ready(small(), { workers: false }), old = s.run("mapModelOf('me').print");
    s.run("customers.find(c => c.id === 'c3').name = '바뀐 더미'; renderAllMarkers()");
    s.run(`mapLayoutJob = { view: 'me', level: 8, print: '${old}' }; takeMapLayout(mapModelOf('me').spots.map(() => ({ dx: 999, dy: 999, lx: 0, ly: 0 })))`);
    same('이전 계산의 결과는 쓰지 않음', labels(s).filter(Boolean).length, 0);
    s.workers = true; s.run('stopMapLayoutWorker(); planMapLayouts()'); await W.run(100); check('새 자료로 만듦', labels(s).flat().includes('바뀐 더미'), labels(s));
  },
  '5. 보관 값이 손상됐거나 저장 공간이 부족함': async () => {
    const { W, D, s } = await ready(), normal = s.toasts; s.die(); // 정상일 때의 알림과 같아야 합니다
    for (const [name, v] of [['글자가 잘림', '{"print":"x","spots":[["a1"'], ['모양이 다름', '{"print":"x","spots":[["a1","m",1,2,3]]}'], ['숫자가 아님', '{"print":"x","spots":[["a1","m",1,2,"3",null]]}'], ['빈 값', 'null'], ['목록이 아님', '{"print":"x","spots":5}']]) {
      kept(D).forEach(k => D.map.set(k, v)); const n = screen(D, { workers: true }); await W.run(3000);
      same(name, [labels(n).filter(Boolean).length, kept(D).length, n.toasts], [4, 30, normal]); same(name + ' - 다시 보관', kept(D).filter(k => D.map.get(k) === v).length, 0); n.die();
    }
    kept(D).forEach(k => D.map.delete(k)); D.full = k => k.startsWith(KEY); const n = screen(D, { workers: true }); await W.run(3000);
    same('저장 공간 부족', [labels(n).filter(Boolean).length, kept(D).length, n.toasts, n.status()], [4, 0, normal, '']); n.run('map.setLevel(9)'); same('저장 공간 부족 - 다른 단계', labels(n).filter(Boolean).length, 4);
  },
  '6. 보관 값에 상호명 · 주소 · 좌표가 없음': async () => {
    const { D, s } = await ready(); const all = kept(D).map(k => k + D.map.get(k)).join('\n');
    const found = s.data.customers.flatMap(c => [c.name].concat(c.addresses.flatMap(a => [a.address, String(a.lat), String(a.lng)]))).filter(t => all.includes(t));
    same('들어 있는 값', found, []); check('저장 대기 기능의 이름과 다름', !kept(D).some(k => k.startsWith('coway_v7_')), kept(D));
    same('보관하는 항목', [...new Set(kept(D).flatMap(k => Object.keys(JSON.parse(D.map.get(k)))))], ['print', 'spots']);
    check('자리의 항목', kept(D).every(k => JSON.parse(D.map.get(k)).spots.every(x => x.length === 6 && /^[ab]\d$/.test(x[0]) && /^[0-9a-z]+$/.test(x[1]) && x.slice(2).every(Number.isFinite))), D.map.get(kept(D)[0]));
  },
  '7. 분류 · 검색 · 담당자로 고름': async () => {
    const { s } = await ready(), made = levels(s), full = boxes(s), at = i => copy(s.run(`mapLayoutAt(mapModelOf('me'), 8)[${i}]`));
    same('처음', labels(s), [['더미상사1', '더미의원'], ['더미상사3'], ['더미상사4 (본점)'], ['더미상사4']]); same('같은 자리의 색은 첫 줄', s.dots().map(d => d.attrs.fill), ['#111111', '#ffff00', '#111111', '#111111']);
    s.run("categoryAllMode = false; activeFilters = new Set(['k2']); renderAllMarkers()");
    same('해당하지 않는 줄만 감춤', [labels(s), s.dots().map(d => d.attrs.fill)], [[['더미의원'], ['더미상사3']], ['#ffff00', '#ffff00']]); same('다시 계산하지 않음', levels(s), made);
    const a = at(0), b = boxes(s)[0], f = full[0]; check('작아진 상자는 점에 가까운 변을 유지', b.h < f.h && (a.dx >= 0 ? b.x === f.x : a.dx + f.w <= 0 ? Math.abs(b.x + b.w - f.x - f.w) <= 1 : b.x >= f.x && b.x + b.w <= f.x + f.w), [a, b, f]);
    s.run("categoryAllMode = true; mapSearchQuery = '상사3'; renderAllMarkers()"); same('검색', labels(s), [['더미상사3']]);
    s.run("mapSearchQuery = ''; setOwnerFilter('partner')"); same('상대방', labels(s), [['더미상사5']]);
    s.run("setOwnerFilter('me')"); same('되돌리면 처음과 같음', boxes(s), full);
  },
  '8. 태그와 따옴표가 든 상호명': async () => {
    const name = `<b>"더미'</b>`, d = small(); d.customers[2].name = name; const { s } = await ready(d), el = s.doc.querySelector('.map-layer');
    check('글자 그대로 표시', el.querySelectorAll('.map-label').some(x => x.textContent === name), el.textContent); same('태그가 생기지 않음', el.querySelectorAll('b').length, 0);
  },
  '9. 누르기와 표시': async () => {
    const { W, D, s } = await ready(); s.run('var OPENED = []; openDetail = (...a) => { OPENED.push(a[0], a[2]); }; openMergedChooser = m => { OPENED.push(m.map(x => x.c.id)); };');
    const tap = (x, y) => { s.mapFire('click', { point: { x, y } }); return copy(s.run('OPENED.splice(0)')); }, two = spotAt(s, 'c1'), one = spotAt(s, 'c3');
    same('상호명', tap(one.left + 5, one.top + 5), ['c3', 'a3']); same('줄마다', [tap(two.left + 5, two.top + 4), tap(two.left + 5, two.top + two.h - 4)], [['c1', 'a1'], ['c2', 'a2']]);
    s.run('toggleLabels()'); same('상호 표시를 끔', [labels(s).filter(Boolean).length, s.dots().length, D.map.get('coway_show_labels_v1')], [0, 4, '0']);
    same('점', [tap(two.x - 9, two.y), tap(one.x + 9, one.y), tap(one.x + 60, one.y - 60)], [[['c1', 'c2']], ['c3', 'a3'], []]); s.run('toggleLabels()'); same('다시 켬', labels(s).filter(Boolean).length, 4);
    s.run('initMap()'); await W.run(100); same('지도를 다시 만들어도 표시', [s.run('mapLayer.map === map'), labels(s).filter(Boolean).length], [true, 4]); s.die();
    D.map.set('coway_show_labels_v1', '0'); const n = screen(D, { workers: true }); await W.run(3000); same('끈 기기는 그대로', [labels(n).filter(Boolean).length, n.dots().length], [0, 4]);
  },
  '10. 분리된 작업을 쓸 수 없는 브라우저': async () => {
    const { D, s } = await ready(small(), { workers: 'none' }); same('지금 단계만 화면에서 계산', [labels(s).filter(Boolean).length, kept(D)], [4, [KEY + 'me_8']]);
  },
  '11. 이전 고객사와 여러 지점': async () => {
    const d = small(), P = (i, more) => place('p' + i, 37.6, 127.2, Object.assign({ label: i + '층' }, more));
    d.customers = [customer(1, [place('a1', null, null)], { lat: 37.5, lng: 127.1 }), customer(2, [1, 2, 3, 4].map(i => P(i))), customer(3, [P(5, { lat: 37.7 }), P(6, { lat: 37.7 })]), customer(4, [place('a4', null, null)])];
    const { D, s } = await ready(d); same('상호명', labels(s), [['더미상사1'], ['더미상사2 · 4곳'], ['더미상사3 (5층 · 6층)']]); same('보관한 번호', JSON.parse(D.map.get(KEY + 'me_8')).spots.map(x => x[0]), ['c1', 'p1', 'p5']);
  }
};
const MAP_ALL = ['all', 'me', 'partner'].flatMap(v => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(l => v + '_' + l));

(async () => {
  const chosen = process.argv.slice(2), names = Object.keys(tests).filter(n => !chosen.length || chosen.includes(n.split('.')[0]));
  let errors = 0, done = false; const stray = [];
  process.on('exit', () => { if (!done) { console.log('[오류] ' + current + ' — 시험이 끝나지 않고 멈춤'); process.exitCode = 1; } });
  process.on('unhandledRejection', e => { stray.push(String(e && e.stack || e)); });
  for (const name of names) {
    current = name; screens = []; let error = null;
    try { await tests[name](); } catch (e) { error = e; errors++; }
    const thrown = screens.flatMap(s => s.errors); check('화면에서 난 오류 없음', !thrown.length, [...new Set(thrown)].join(' | '));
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
