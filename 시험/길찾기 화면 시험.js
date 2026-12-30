/**
 * 길찾기 화면 시험 - 경로가 표시된 동안의 점과 상호명 · 작은 창 · 경로 주변 고객사 · 경유 추가를 화면(index.html)의
 * 스크립트 전체를 실행해 확인합니다.
 *
 *   node "시험/길찾기 화면 시험.js"        전체
 *   node "시험/길찾기 화면 시험.js" 2 5    번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다. 더미 자료만 쓰고, 길찾기 서버에는 요청하지 않습니다.
 */
'use strict';
const { World, copy } = require('./모의 기기.js');
const { Screen } = require('./모의 화면.js');

const results = []; let current = '', screens = [];
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }

// ── 더미 자료 ── 경로는 위도 37.5 를 따라 동쪽으로 갑니다. 경도 0.01 은 약 880m, 위도 0.01 은 약 1.1km 입니다.
const place = (id, lat, lng, more) => Object.assign({ id, label: '', address: '더미로 ' + id, detail: '', lat, lng, contactName: '', contactPhone: '' }, more);
const customer = (n, name, places, more) => Object.assign({ id: 'c' + n, name, category: 'k1', memo: '', owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: places, logs: [] }, more);
const data = () => ({
  customers: [
    customer(1, '출발상사', [place('a1', 37.5, 127.0)]), customer(2, '경유상사', [place('a2', 37.5, 127.04)]), customer(3, '목적상사', [place('a3', 37.5, 127.1)]),
    customer(4, '뒤쪽상사', [place('a4', 37.5, 127.07)]), customer(5, '앞쪽의원', [place('a5', 37.503, 127.02)], { category: 'k2' }),
    customer(6, '안쪽상사', [place('a6', 37.5088, 127.05)]), customer(7, '바깥상사', [place('a7', 37.5092, 127.055)]), customer(8, '먼상사', [place('a8', 37.522, 127.06)]),
    customer(9, '상대상사', [place('a9', 37.502, 127.09)], { owner: '정열' })
  ],
  categories: [{ id: 'k1', name: '분류1', color: '#ff0000' }, { id: 'k2', name: '분류2', color: '#0000ff' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }], manualFolders: [], routeHistory: [], trash: []
});
// 길찾기의 모의 응답입니다. 두 곳을 잇는 곧은 길이고, 구간마다 10분에 100m 당 6초를 더합니다. 5m 이내이면 실제 서버처럼 경로를 주지 않습니다.
function navi(a, b) {
  const n = 20, vertexes = [], dist = Math.round(Math.hypot((b.lng - a.lng) * 88000, (b.lat - a.lat) * 111000));
  if (dist <= 5) return { routes: [{ result_code: 104 }] };
  for (let i = 0; i <= n; i++) vertexes.push(a.lng + (b.lng - a.lng) * i / n, a.lat + (b.lat - a.lat) * i / n);
  return { routes: [{ result_code: 0, summary: { distance: dist, duration: 600 + Math.round(dist * 0.06) }, sections: [{ roads: [{ vertexes: vertexes.slice(0, 20) }, { vertexes: vertexes.slice(20) }] }] }] };
}

// ── 준비와 도우미 ──
async function ready(change, options) {
  const d = data(); if (change) change(d);
  const W = new World(d), D = W.device(); D.map.set('coway_user_v2', '태일');
  const s = new Screen(D, Object.assign({ workers: true, navi }, options)).start(); screens.push(s); await W.run(3000);
  Object.assign(s.$('map'), { clientWidth: 1400, clientHeight: 800 }); s.run('map.setLevel(7); map.setCenter(new kakao.maps.LatLng(37.5, 127.05))'); await W.run(500);
  return { W, D, s };
}
// 화면의 단추가 부르는 함수로 경로를 만듭니다.
function plan(s, stops) {
  s.run("toggleRoutePanel(); selectOriginCustomer(37.5, 127, '출발상사')");
  (stops || [['c2', 127.04, '경유상사'], ['c3', 127.1, '목적상사']]).forEach(([id, lng, name]) => { s.run('openRouteAddPicker()'); s.run(`addRouteStop('${id}', 0, 37.5, ${lng}, '${name}')`); });
}
async function route(W, s, stops) { plan(s, stops); s.tap('calcRoute()'); await W.run(100); }
const labels = s => copy(s.run('mapLayer.spots.filter(s => s.shown).flatMap(s => s.rows.map(r => r.text))')).sort();
const roles = s => copy(s.run('Object.fromEntries(mapLayer.spots.map(s => [s.rows[0].text, s.role]))'));
const nearby = s => s.$('route-nearby').style.display === 'none' ? [] : s.$('route-nearby').querySelectorAll('.route-stop-row').map(r => r.children.slice(0, 2).map(c => c.textContent));
const stops = s => copy(s.run('routeStops.map(r => r.name)'));
const summary = s => s.$('route-summary').style.display === 'none' ? '' : s.$('route-summary').textContent;
const spotRows = s => s.open('route-spot') ? s.$('route-spot-list').querySelectorAll('.route-spot-row').map(r => [r.querySelector('.route-spot-name').textContent, r.querySelector('.route-far').textContent, r.querySelectorAll('button').map(b => b.textContent).join()]) : null;
const at = (s, text) => copy(s.run(`(() => { const at = mapScreenAt(), s = mapLayer.spots.find(s => s.rows.some(r => r.text === ${js(text)})); return { x: at.x + s.x, y: at.y + s.y, left: at.x + s.left, top: at.y + s.top }; })()`));
const tap = (s, text) => s.mapFire('click', { point: at(s, text) });
const via = (s, box, text) => { const row = s.$(box).querySelectorAll(box === 'route-nearby' ? '.route-stop-row' : '.route-spot-row').find(r => r.textContent.includes(text)), b = row && row.querySelector('.route-via-btn'); if (!b) throw new Error('경유 추가 단추가 없음: ' + text); b.click(); };
const kept = D => [...D.map.entries()].filter(([k]) => k.startsWith('coway_map_layout_')).sort();
const boxes = s => copy(s.run('mapLayer.spots.map(s => s.shown && { x: s.left, y: s.top, w: s.w, h: s.h })'));
const NEAR = [['앞쪽의원', '약 300m'], ['안쪽상사', '약 1.0km'], ['뒤쪽상사', '100m 이내']]; // 지나는 순서입니다
const ON_ROUTE = ['경유상사', '뒤쪽상사', '목적상사', '안쪽상사', '앞쪽의원', '출발상사'], MINE = ON_ROUTE.concat('바깥상사', '먼상사').sort();

const tests = {
  '1. 주변 고객사의 구분과 순서': async () => {
    const { W, s } = await ready(); await route(W, s);
    same('1km 안쪽만 지나는 순서로', nearby(s), NEAR); same('제목', s.$('route-nearby').querySelector('.route-list-title').textContent, '경로 주변 고객사 3곳');
    same('점의 구분', roles(s), { 출발상사: 'stop', 경유상사: 'stop', 목적상사: 'stop', 뒤쪽상사: 'near', 앞쪽의원: 'near', 안쪽상사: 'near', 바깥상사: 'far', 먼상사: 'far' });
    same('요약', summary(s), '29분 8.8km 실시간 교통상황 반영');
    s.run("setOwnerFilter('all')"); same('담당자를 바꾸면 목록도 바뀜', nearby(s).map(r => r[0]), ['앞쪽의원', '안쪽상사', '뒤쪽상사', '상대상사']);
  },
  '2. 상호명의 표시와 되돌림': async () => {
    const { W, D, s } = await ready(), layout = js(kept(D)), before = boxes(s); same('처음', labels(s), MINE);
    await route(W, s); same('대상만 상호명이 있음', labels(s), ON_ROUTE);
    const hits = copy(s.run(`(() => { const o = mapLayer.first, k = MAP_PX / 2 ** mapLayer.level, line = routeView.legs.flatMap(l => l.points).map(p => mapPointAt(mapCoords(p), mapLayer.level)); function mapCoords(p) { const c = new kakao.maps.LatLng(p.lat, p.lng).toCoords(); return { u: c.getX(), v: -c.getY() }; }
      return mapLayer.spots.filter(s => s.shown && line.some((p, i) => i && [0, .25, .5, .75, 1].some(t => { const q = line[i - 1], x = q.x + (p.x - q.x) * t, y = q.y + (p.y - q.y) * t; return x > s.left && x < s.left + s.w && y > s.top && y < s.top + s.h; }))).length; })()`));
    same('경로를 가리는 상호명', hits, 0); const B = boxes(s).filter(Boolean); same('상호명끼리 겹침', B.reduce((n, a, i) => n + B.slice(i + 1).filter(b => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).length, 0), 0);
    for (const level of [5, 6, 8, 9]) { s.run(`map.setLevel(${level})`); same(level + '단계에서도 같음', labels(s), ON_ROUTE); } s.run('map.setLevel(7)');
    s.run('toggleLabels()'); same('상호 표시를 끔', [labels(s), nearby(s).length], [[], 3]); tap(s, '바깥상사'); same('끈 채로 누름', [labels(s), spotRows(s).length], [['바깥상사'], 1]); s.run('toggleLabels()');
    s.tap('clearRoute()'); same('초기화하면 모두 돌아옴', [labels(s), boxes(s), nearby(s), summary(s), spotRows(s), s.dots().length], [MINE, before, [], '', null, 8]);
    same('흐리거나 크기가 바뀐 점이 없음', s.run("mapLayer.spots.filter(s => s.scale || s.dot.getAttribute('opacity')).length"), 0); same('보관한 배치는 그대로', js(kept(D)), layout);
  },
  '3. 점과 상호명을 눌렀을 때': async () => {
    const { W, s } = await ready(); tap(s, '먼상사'); same('경로가 없으면 바로 상세', [s.open('detail-sheet'), s.open('route-spot')], [true, false]); s.run('closeAllSheets()');
    await route(W, s); tap(s, '먼상사'); same('작은 창만 열림', [s.open('detail-sheet'), spotRows(s)], [false, [['먼상사', '경로에서 약 2.4km', '상세 보기,경유 추가']]]); check('누른 상호명을 표시', labels(s).includes('먼상사'), labels(s));
    const p = at(s, '앞쪽의원'); s.mapFire('click', { point: { x: p.left + 4, y: p.top + 4 } }); same('상호명을 누르면 바뀜', [spotRows(s), labels(s)], [[['앞쪽의원', '경로에서 약 300m', '상세 보기,경유 추가']], ON_ROUTE]);
    tap(s, '경유상사'); same('경유지에는 추가 단추가 없음', spotRows(s), [['경유상사', '경로에서 100m 이내', '상세 보기']]); tap(s, '출발상사'); same('출발지에도 없음', spotRows(s)[0][2], '상세 보기');
    s.mapFire('drag'); s.run('map.setCenter(new kakao.maps.LatLng(37.501, 127.05))'); check('지도를 옮겨도 닫지 않음', s.open('route-spot')); s.mapFire('click', { point: { x: 5, y: 700 } }); same('빈 곳을 누르면 닫힘', spotRows(s), null);
    tap(s, '뒤쪽상사'); s.$('route-spot-list').querySelector('.route-detail-btn').click(); same('상세 보기로만 상세가 열림', [s.open('detail-sheet'), s.$('detail-title').textContent, s.run('detailSelectedAddrId'), s.open('route-spot')], [true, '뒤쪽상사', 'a4', false]);
  },
  '4. 경유 추가와 제외': async () => {
    const { W, s } = await ready(); await route(W, s); const asked = s.naviCalls.length; via(s, 'route-nearby', '뒤쪽상사'); await W.run(100);
    same('두 번째 구간의 도착지 앞에 들어감', stops(s), ['경유상사', '뒤쪽상사', '목적상사']); same('다시 계산', [s.naviCalls.length - asked, s.naviCalls[asked][0]], [3, { lat: 37.5, lng: 127 }]);
    same('차이를 표시', [summary(s), s.toasts[s.toasts.length - 1]], ['39분 8.8km 10분 증가 실시간 교통상황 반영', '총 8.8km · 약 39분 (10분 증가)']); same('목록에서 빠짐', nearby(s).map(r => r[0]), ['앞쪽의원', '안쪽상사']);
    same('넣은 값의 모양', copy(s.run('routeStops[1]')), { id: 'c4', stopKey: 'c4_0', name: '뒤쪽상사', lat: 37.5, lng: 127.07 }); s.run('openRouteAddPicker()'); check('추가 창의 표시', s.$('route-picker-list').querySelectorAll('.route-stop-row').find(r => r.textContent.includes('뒤쪽상사')).textContent.includes('✓')); s.run('closeRoutePicker()');
    s.tap('removeRouteStop(1)'); await W.run(100); same('제외하면 다시 계산', [stops(s), summary(s), nearby(s).length], [['경유상사', '목적상사'], '29분 8.8km 10분 감소 실시간 교통상황 반영', 3]);
    tap(s, '앞쪽의원'); via(s, 'route-spot-list', '앞쪽의원'); await W.run(100); same('지도에서 첫 구간에 추가', [stops(s), spotRows(s)], [['앞쪽의원', '경유상사', '목적상사'], [['앞쪽의원', '경로에서 100m 이내', '상세 보기']]]);
    for (let i = 0; i < 3; i++) { s.tap('removeRouteStop(0)'); await W.run(100); } same('남은 곳이 없으면 경로를 지움', [stops(s), summary(s), labels(s), s.run('routeView'), s.run('routePolylines.length')], [[], '', MINE, null, 0]);
  },
  '5. 계산하는 동안': async () => {
    const { W, s } = await ready(); await route(W, s); let go = []; s.navi = (a, b) => new Promise(ok => go.push(() => ok(navi(a, b)))); const finish = async () => { for (let i = 0; i < 6; i++) { go.splice(0).forEach(f => f()); await W.run(10); } };
    via(s, 'route-nearby', '뒤쪽상사'); await W.run(10); same('이전 표시를 유지', [labels(s), s.run('routePolylines.length')], [ON_ROUTE, 2]);
    via(s, 'route-nearby', '앞쪽의원'); s.tap('removeRouteStop(0)'); s.run("addRouteStop('c8', 0, 37.522, 127.06, '먼상사')"); same('추가와 제외를 받지 않음', [stops(s), s.toasts[s.toasts.length - 1]], [['경유상사', '뒤쪽상사', '목적상사'], '경로를 계산하는 중입니다']);
    await finish(); same('끝나면 그림', s.run('routePolylines.length'), 3);
    s.tap('calcRoute()'); await W.run(10); s.tap('clearRoute()'); await finish(); same('초기화하면 결과를 버림', [s.run('routePolylines.length'), s.run('routeView'), labels(s), summary(s)], [0, null, MINE, '']);
    s.run('toggleRoutePanel()'); plan(s); s.tap('calcRoute()'); await W.run(10); s.run('moveRouteStop(0, 1)'); await finish(); same('순서를 바꾸면 결과를 버림', [stops(s), s.run('routePolylines.length'), s.run('routeView')], [['목적상사', '경유상사'], 0, null]);
    s.navi = navi; s.tap('calcRoute()'); await W.run(100); same('다시 계산할 수 있음', s.run('routePolylines.length'), 2);
  },
  '6. 길찾기 실패': async () => {
    const { W, s } = await ready(null, { navi: null }); await route(W, s); same('직선으로 표시', [summary(s), copy(s.run('routePolylines.map(p => p.o.strokeStyle)')), nearby(s), labels(s)], ['직선으로 표시됩니다 (API 연결 실패)', ['shortdash', 'shortdash'], [], ['경유상사', '목적상사', '출발상사']]);
    tap(s, '뒤쪽상사'); same('거리를 적지 않음', spotRows(s), [['뒤쪽상사', '', '상세 보기,경유 추가']]); s.navi = navi; via(s, 'route-spot-list', '뒤쪽상사'); await W.run(100);
    same('직선에서도 위치를 정함 · 앞 계산이 직선이면 차이가 없음', [stops(s), summary(s)], [['경유상사', '뒤쪽상사', '목적상사'], '39분 8.8km 실시간 교통상황 반영']);
    s.navi = (a, b) => b.lng > 127.09 ? { routes: [{ result_code: 1 }] } : navi(a, b); s.tap('removeRouteStop(1)'); await W.run(100); same('한 구간만 실패하면 그 구간 주변은 찾지 않음', [nearby(s).map(r => r[0]), summary(s)], [['앞쪽의원'], '직선으로 표시됩니다 (API 연결 실패)']);
  },
  '7. 태그와 따옴표가 든 상호명': async () => {
    const name = `<b>"더미'</b>`, { W, s } = await ready(d => { d.customers[3].name = name; d.customers[4].name = name + '2'; }); await route(W, s); tap(s, name);
    same('글자 그대로 표시', [nearby(s).map(r => r[0]), spotRows(s)[0][0]], [[name + '2', '안쪽상사', name], name]); via(s, 'route-spot-list', name); await W.run(100); same('추가한 이름', stops(s)[1], name);
    same('태그가 생기지 않음', ['route-nearby', 'route-spot', 'route-stops', 'map'].map(id => s.$(id).querySelectorAll('b').length), [0, 0, 0, 0]);
  },
  '8. 뒤로가기': async () => {
    const { W, s } = await ready(); await route(W, s); tap(s, '먼상사'); s.emit('popstate'); same('작은 창이 닫힘', [s.open('route-spot'), s.open('route-panel'), labels(s)], [false, true, ON_ROUTE]); s.emit('popstate'); same('다음에 길찾기 창이 닫히고 경로는 남음', [s.open('route-panel'), s.run('!!routeView')], [false, true]);
  },
  '9. 분류를 바꾸거나 새 자료를 받음': async () => {
    const { W, s } = await ready(); await route(W, s); s.run("categoryAllMode = false; activeFilters = new Set(['k2']); renderAllMarkers()");
    same('경유지와 목적지는 분류와 관계없이 표시', [labels(s), nearby(s).map(r => r[0]), s.run('!!routeView')], [['경유상사', '목적상사', '앞쪽의원'], ['앞쪽의원'], true]); s.run('categoryAllMode = true; renderAllMarkers()'); same('되돌림', labels(s), ON_ROUTE);
    tap(s, '뒤쪽상사'); W.other((d, i, c) => { c('c4').name = '이름을 고친 상사'; }); await W.run(16000); s.doc.fire('visibilitychange'); await W.run(3000);
    same('새 자료를 받음', [s.customer('c4').name, s.run('!!routeView'), nearby(s).map(r => r[0]), spotRows(s)[0][0]], ['이름을 고친 상사', true, ['앞쪽의원', '안쪽상사', '이름을 고친 상사'], '이름을 고친 상사']); check('상호명도 바뀜', labels(s).includes('이름을 고친 상사'), labels(s));
    W.other((d, i, c) => { const x = c('c4'); d.customers = d.customers.filter(y => y !== x); d.trash.unshift(Object.assign({}, x, { deletedAt: '2026-12-24T00:00:00.000Z' })); }); await W.run(16000); s.doc.fire('visibilitychange'); await W.run(3000);
    same('삭제되면 목록과 작은 창에서 빠짐', [nearby(s).map(r => r[0]), spotRows(s), s.run('!!routeView')], [['앞쪽의원', '안쪽상사'], null, true]);
  },
  '10. 최근 경로': async () => {
    const { W, s } = await ready(); await route(W, s); const names = () => s.data.routeHistory.map(h => h.label); same('경로 계산은 저장', names(), ['출발상사 → 경유상사 → 목적상사']);
    via(s, 'route-nearby', '뒤쪽상사'); await W.run(100); s.tap('removeRouteStop(0)'); await W.run(100); same('추가와 제외는 저장하지 않음', names(), ['출발상사 → 경유상사 → 목적상사']);
    s.tap('calcRoute()'); await W.run(100); same('다시 누르면 저장', names().length, 2); s.$('route-history').querySelectorAll('.route-hist-label')[1].click(); await W.run(100); same('불러오면 그 경로를 표시', [stops(s), summary(s), labels(s)], [['경유상사', '목적상사'], '29분 8.8km 실시간 교통상황 반영', ON_ROUTE]);
    s.run('openRouteAddPicker()'); s.run("addRouteStop('c8', 0, 37.522, 127.06, '먼상사')"); same('추가 창에서 추가하면 경로를 지움', [stops(s), s.run('routeView'), summary(s), nearby(s), copy(s.run('routeSegmentTimes')), labels(s)], [['경유상사', '목적상사', '먼상사'], null, '', [], [], MINE]);
  },
  '11. 한 자리의 여러 고객사 · 여러 지점 · 직접 입력한 경유지': async () => {
    const { W, s } = await ready(d => { d.customers.push(customer(10, '이웃상사', [place('a10', 37.5, 127.1)]), customer(11, '층상사', [place('z', 37.6, 127.3, { label: '창고' }), place('p1', 37.4995, 127.03, { label: '1층' }), place('p2', 37.4995, 127.03, { label: '2층' })])); });
    s.geo = () => ({ lat: 37.5, lng: 127.08 }); plan(s, [['c3', 127.1, '목적상사']]); s.run("openRouteAddPicker(); setRoutePickerTab('address')"); s.set('route-picker-name', '점심 장소'); s.set('route-picker-address', '더미로 5'); s.tap('addRouteStopFromAddress()'); await W.run(100); s.run('moveRouteStop(0, 1)'); s.tap('calcRoute()'); await W.run(100);
    check('직접 입력한 경유지의 이름을 표시', labels(s).includes('점심 장소'), labels(s)); tap(s, '점심 장소'); same('고객사가 아니면 창을 열지 않음', spotRows(s), null);
    tap(s, '이웃상사'); same('고객사마다 한 줄', spotRows(s), [['목적상사', '경로에서 100m 이내', '상세 보기'], ['이웃상사', '경로에서 100m 이내', '상세 보기,경유 추가']]);
    via(s, 'route-spot-list', '이웃상사'); await W.run(100); check('같은 자리의 고객사를 추가해도 경로를 계산함', stops(s).includes('이웃상사') && /^\d+분 /.test(summary(s)), [stops(s), summary(s)]);
    via(s, 'route-nearby', '층상사'); await W.run(100); same('여러 지점이면 첫 지점', copy(s.run("routeStops.filter(r => r.id === 'c11').map(r => [r.stopKey, r.name])")), [['c11_1', '층상사 (1층)']]); check('추가한 뒤에는 목록에 없음', !nearby(s).some(r => r[0].startsWith('층상사')), nearby(s));
  },
  '12. 서버를 거친 요청': async () => {
    const page = require('fs').readFileSync(process.env.SCREEN_HTML || require('path').join(__dirname, '..', 'index.html'), 'utf8');
    check('화면 코드에 길찾기 키와 카카오모빌리티 주소가 없음', !/KakaoAK|REST_KEY|kakaomobility/.test(page));
    const { W, s } = await ready(); let sent = 0; const real = s.directions; s.directions = function (...a) { sent++; return real.apply(this, a); };
    await route(W, s); same('구간이 여럿이어도 한 번에 요청', [sent, s.naviCalls.length, s.run('routePolylines.length')], [1, 2, 2]);
    const asked = s.prompts; s.login = 'user1@example.com'; s.run('dropToken()'); s.tap('calcRoute()'); await W.run(5000);
    same('로그인이 만료되면 다시 로그인한 뒤 계산', [s.prompts - asked, sent, copy(s.run('routePolylines.map(p => p.o.strokeStyle)'))], [1, 2, ['solid', 'solid']]);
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
    const thrown = screens.flatMap(s => s.errors); check('화면에서 난 오류 없음', !thrown.length, [...new Set(thrown)].join(' | '));
    screens.forEach(s => s.die());
    if (stray.length) { errors += stray.length; console.log('[오류] ' + name + ' — 처리하지 않은 예외 ' + stray.splice(0).join(' | ')); }
    const mine = results.filter(r => r.no === name), bad = mine.filter(r => !r.ok);
    if (error) console.log('[오류] ' + name + ' — ' + (process.env.V ? error.stack : error));
    console.log((bad.length || error ? '[실패] ' : '[통과] ') + name + ' — 확인 ' + mine.length + (bad.length ? ' · 실패 ' + bad.length : ''));
    bad.forEach(b => console.log('    ✗ ' + b.name + ' — ' + b.got.slice(0, 700)));
  }
  done = true;
  const failed = results.filter(r => !r.ok).length;
  console.log('합계 항목 ' + names.length + ' · 확인 ' + results.length + ' · 실패 ' + failed + ' · 오류 ' + errors + ' · 생략 ' + (Object.keys(tests).length - names.length));
  process.exitCode = failed || errors ? 1 : 0;
})();
