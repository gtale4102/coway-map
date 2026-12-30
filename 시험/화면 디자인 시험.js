/**
 * 화면 디자인 시험 - 화면 테마 · 더보기 · 길찾기의 장소 선택과 접힘 · 고객사 상세의 단추 · 로그인 화면의 안내와 첫 조회 · 홈 화면 아이콘 설정을 화면(index.html)의
 * 스크립트 전체를 실행해 확인합니다. 모양(색 · 배치)은 실제 브라우저에서 봅니다.
 *
 *   node "시험/화면 디자인 시험.js"        전체
 *   node "시험/화면 디자인 시험.js" 2 5    번호를 골라서
 * 환경 변수 SCREEN_HTML 로 다른 화면 파일을 지정할 수 있습니다. 더미 자료만 쓰고, 길찾기 서버에는 요청하지 않습니다.
 */
'use strict';
const { World, copy } = require('./모의 기기.js');
const { Screen } = require('./모의 화면.js');

const results = []; let current = '', screens = [];
const js = v => JSON.stringify(v);
function check(name, ok, got) { results.push({ no: current, name, ok: !!ok, got: ok ? '' : String(typeof got === 'string' ? got : js(got)) }); }
function same(name, got, want) { check(name, js(got) === js(want), '나온 값 ' + js(got) + ' · 기대 ' + js(want)); }

// ── 더미 자료 ── 경로는 위도 37.5 를 따라 동쪽으로 갑니다.
const place = (id, lat, lng, more) => Object.assign({ id, label: '', address: '더미로 ' + id, detail: '', lat, lng, contactName: '', contactPhone: '' }, more);
const customer = (n, name, places, more) => Object.assign({ id: 'c' + n, name, category: 'k1', memo: '', owner: '태일', createdAt: '2026-01-01T00:00:00.000Z', addresses: places, logs: [] }, more);
const data = () => ({
  customers: [
    customer(1, '출발상사', [place('a1', 37.5, 127.0)]), customer(2, '경유상사', [place('a2', 37.5, 127.04)]), customer(3, '목적상사', [place('a3', 37.5, 127.1)]), customer(4, '뒤쪽상사', [place('a4', 37.5, 127.07)]),
    customer(5, '지점상사', [place('p1', 37.6, 127.2, { label: '본점', contactName: '더미담당', contactPhone: '010-0000-0000' }), place('p2', 37.6, 127.3, { label: '창고', contactName: '더미창고' }), place('p3', 37.6, 127.4)])
  ],
  categories: [{ id: 'k1', name: '분류1', color: '#ff0000' }, { id: 'cuc', name: '미분류', color: '#9ca3af' }], manualFolders: [], routeHistory: [], trash: []
});
// 길찾기의 모의 응답입니다. 두 곳을 잇는 곧은 길입니다.
function navi(a, b) {
  const vertexes = [], dist = Math.round(Math.hypot((b.lng - a.lng) * 88000, (b.lat - a.lat) * 111000));
  for (let i = 0; i <= 20; i++) vertexes.push(a.lng + (b.lng - a.lng) * i / 20, a.lat + (b.lat - a.lat) * i / 20);
  return { routes: [{ result_code: 0, summary: { distance: dist, duration: 600 + Math.round(dist * 0.06) }, sections: [{ roads: [{ vertexes }] }] }] };
}

// ── 준비와 도우미 ──
const THEME = 'coway_theme_v1';
async function ready(options, kept) {
  const W = new World(data()), D = W.device(); D.map.set('coway_user_v2', '태일'); if (kept) D.map.set(THEME, kept);
  const s = await open(W, D, options); return { W, D, s };
}
async function open(W, D, options) { const s = new Screen(D, Object.assign({ workers: true, navi }, options)).start(); screens.push(s); await W.run(3000); return s; }
const theme = s => s.run("document.documentElement.getAttribute('data-theme')");
const chosen = s => { s.run("openSheet('settings-sheet')"); const on = ['light', 'dark', 'device'].filter(t => s.$('theme-' + t).classList.contains('on')); s.run('closeAllSheets()'); return on.join(); };
const PLACES = { 경유상사: ['c2', 127.04], 목적상사: ['c3', 127.1], 뒤쪽상사: ['c4', 127.07] };
const choose = (s, name) => s.run(`addRouteStop('${PLACES[name][0]}', 0, 37.5, ${PLACES[name][1]}, '${name}')`);
const add = (s, name) => { s.run('openRouteAddPicker()'); choose(s, name); };
const stops = s => copy(s.run('routeStops.map(r => r.name)'));
const field = (s, i) => s.$('route-stops').querySelectorAll('.route-field-text')[i];
const names = s => s.$('route-stops').querySelectorAll('.route-field').map(f => { const v = f.querySelector('.route-field-value'); return f.querySelector('.route-field-name').textContent + ':' + (v ? v.textContent : '고르는 중'); });
const state = s => { const p = s.$('route-panel').classList; return [p.contains('open') ? '열림' : '닫힘', s.run('!!routeView') ? '경로 있음' : '경로 없음', p.contains('folded') ? '접힘' : '펼침']; };
async function route(W, s) { s.run("toggleRoutePanel(); selectOriginCustomer(37.5, 127, '출발상사')"); add(s, '경유상사'); add(s, '목적상사'); s.tap('calcRoute()'); await W.run(100); }

const tests = {
  '1. 화면 테마의 처음 값과 유지': async () => {
    const { W, D, s } = await ready({ deviceDark: true }); same('기기가 어두워도 처음에는 밝게', [theme(s), chosen(s), D.map.has(THEME)], ['light', 'light', false]);
    s.run("openSheet('settings-sheet')"); s.tap("setTheme('dark')"); same('누르면 바로 적용', [theme(s), chosen(s), D.map.get(THEME)], ['dark', 'dark', 'dark']);
    s.die(); const again = await open(W, D); same('다시 열어도 유지', [theme(again), chosen(again)], ['dark', 'dark']); again.run("openSheet('settings-sheet')"); again.tap("setTheme('light')"); same('밝게로 되돌림', [theme(again), D.map.get(THEME)], ['light', 'light']);
  },
  '2. 화면 테마 - 기기 설정': async () => {
    const { W, D, s } = await ready({ deviceDark: true }, 'device'); same('기기를 따름', [theme(s), chosen(s)], ['dark', 'device']); s.setDeviceDark(false); same('기기 설정이 바뀌면 바로 따름', theme(s), 'light'); s.setDeviceDark(true); same('다시 바뀜', theme(s), 'dark');
    s.run("setTheme('light')"); s.setDeviceDark(false); s.setDeviceDark(true); same('밝게를 고르면 따르지 않음', theme(s), 'light'); s.run("setTheme('device')"); same('기기 설정을 고르면 바로 적용', theme(s), 'dark');
    s.die(); const old = await open(W, D, { deviceDark: null }); same('기기 설정을 알려 주지 않는 브라우저는 밝게', [theme(old), chosen(old)], ['light', 'device']);
  },
  '3. 화면 테마 - 저장소를 쓸 수 없음 · 잘못된 값': async () => {
    const { D, s } = await ready({ storeBlocked: THEME }, 'dark'); same('읽지 못하면 밝게', [theme(s), chosen(s)], ['light', 'light']); s.run("setTheme('dark')"); same('이번에 연 동안은 적용', [theme(s), chosen(s)], ['dark', 'dark']);
    check('나머지 화면은 그대로 열림', s.run('customers.length') === 5 && s.$('main-ui').style.display !== 'none', s.run('customers.length')); same('보관한 값은 그대로', D.map.get(THEME), 'dark');
    const odd = await ready({ deviceDark: true }, '"><b>x</b>'); same('모르는 값이면 밝게', [theme(odd.s), chosen(odd.s)], ['light', 'light']);
  },
  '4. 더보기': async () => {
    const { s } = await ready(), more = () => [s.open('more-menu'), s.open('more-back')]; same('처음에는 닫힘', more(), [false, false]);
    for (const [id, title] of [['history-sheet', '컨택 이력'], ['category-sheet', '분류 관리'], ['settings-sheet', '설정']]) {
      s.tap('toggleMoreMenu()'); same(title + ' - 메뉴가 열림', more(), [true, true]); s.tap(`openFromMore('${id}')`); same(title + ' - 화면이 열리고 메뉴는 닫힘', [s.open(id), ...more()], [true, false, false]);
      check(title + ' - 제목', s.$(id).querySelector('.sheet-title').textContent.startsWith(title), s.$(id).querySelector('.sheet-title').textContent); s.emit('popstate'); same(title + ' - 뒤로가기로 닫힘', [s.open(id), ...more()], [false, false, false]);
    }
    s.tap('toggleMoreMenu()'); s.emit('popstate'); same('메뉴도 뒤로가기로 닫힘', [...more(), s.open('exit-confirm-popup')], [false, false, false]); s.tap('toggleMoreMenu()'); s.tap('closeMoreMenu()'); same('바깥을 누르면 닫힘', more(), [false, false]);
    s.tap('toggleMoreMenu()'); s.tap('toggleMoreMenu()'); same('다시 누르면 닫힘', more(), [false, false]);
  },
  '5. 길찾기 - 목적지와 경유지의 자리': async () => {
    const { s } = await ready(); s.tap('toggleRoutePanel()'); same('빈 목적지 칸', names(s), ['목적지:고객사 또는 주소 입력']);
    field(s, 0).click(); same('누르면 장소 선택이 열림', [s.open('route-picker'), names(s)], [true, ['목적지:고르는 중']]); choose(s, '목적상사'); same('목적지에 들어감', [names(s), s.open('route-picker')], [['목적지:목적상사'], false]);
    s.$('route-add-btn').click(); same('경유지 추가는 목적지 앞에 자리를 만듦', names(s), ['경유지:고르는 중', '목적지:목적상사']); choose(s, '경유상사'); same('목적지 앞에 들어감', stops(s), ['경유상사', '목적상사']);
    s.$('route-add-btn').click(); choose(s, '뒤쪽상사'); same('두 번째 경유지도 목적지 앞', names(s), ['경유지:경유상사', '경유지:뒤쪽상사', '목적지:목적상사']);
    s.run('openRouteAddPicker()'); choose(s, '경유상사'); same('다른 칸에 있는 곳은 넣지 않음', [stops(s).length, s.toasts[s.toasts.length - 1]], [3, '이미 추가된 위치입니다']); s.emit('popstate'); same('뒤로가기는 장소 선택만 닫음', [s.open('route-picker'), s.open('route-panel'), names(s).length], [false, true, 3]);
  },
  '6. 길찾기 - 칸 바꾸기': async () => {
    const { W, s } = await ready(); s.tap('toggleRoutePanel()'); add(s, '경유상사'); add(s, '목적상사'); field(s, 0).click(); same('누른 칸이 고르는 칸이 됨', names(s), ['경유지:고르는 중', '목적지:목적상사']); choose(s, '뒤쪽상사'); same('그 칸만 바뀜', stops(s), ['뒤쪽상사', '목적상사']);
    field(s, 1).click(); choose(s, '목적상사'); same('자기 자신은 중복이 아님', [stops(s), s.open('route-picker')], [['뒤쪽상사', '목적상사'], false]); field(s, 1).click(); choose(s, '뒤쪽상사'); same('다른 칸의 곳으로는 바꾸지 않음', stops(s), ['뒤쪽상사', '목적상사']); s.run('closeRoutePicker()');
    s.run("selectOriginCustomer(37.5, 127, '출발상사')"); s.tap('calcRoute()'); await W.run(100); s.tap('editRoute()'); field(s, 0).click(); same('고르는 동안에는 경로가 남음', s.run('!!routeView'), true); choose(s, '경유상사'); same('바꾸면 경로를 지움', [stops(s), state(s)], [['경유상사', '목적상사'], ['열림', '경로 없음', '펼침']]);
    s.geo = () => ({ lat: 37.5, lng: 127.09 }); field(s, 1).click(); s.run("setRoutePickerTab('address')"); s.set('route-picker-name', '점심 장소'); s.set('route-picker-address', '더미로 5'); s.tap('addRouteStopFromAddress()'); await W.run(100); same('주소로도 바꿈', stops(s), ['경유상사', '점심 장소']);
    field(s, 1).click(); s.run("setRoutePickerTab('address')"); s.set('route-picker-address', '더미로 6'); s.tap('addRouteStopFromAddress()'); s.run('closeRoutePicker()'); await W.run(100); same('주소를 변환하는 동안 닫으면 넣지 않음', stops(s), ['경유상사', '점심 장소']);
  },
  '7. 길찾기 - 목적지 없이 경유지 추가': async () => {
    const { s } = await ready(); s.tap('toggleRoutePanel()'); s.$('route-add-btn').click(); same('목적지를 고름', names(s), ['목적지:고르는 중']); choose(s, '목적상사'); same('목적지에 들어감', names(s), ['목적지:목적상사']);
    s.run('openRouteAddPicker(0)'); s.tap('removeRouteStop(0)'); same('고르는 중에 제외하면 고르기를 닫음', [names(s), s.open('route-picker')], [['목적지:고객사 또는 주소 입력'], false]);
    s.run('openOriginPick()'); same('출발지를 고르면 창이 열림', s.open('origin-pick'), true); s.$('route-add-btn').click(); same('두 선택은 함께 열리지 않음', [s.open('origin-pick'), s.open('route-picker')], [false, true]); s.run('openOriginPick()'); same('반대도 같음', [s.open('origin-pick'), s.open('route-picker')], [true, false]); s.emit('popstate'); same('뒤로가기로 닫힘', [s.open('origin-pick'), s.open('route-panel')], [false, true]);
  },
  '8. 길찾기 - 접힘과 경로 수정': async () => {
    const { W, s } = await ready(); s.tap('toggleRoutePanel()'); same('경로가 없으면 펼침', state(s), ['열림', '경로 없음', '펼침']); s.tap('toggleRoutePanel()'); await route(W, s); same('계산하면 접힘', [state(s), s.$('route-ends').textContent], [['열림', '경로 있음', '접힘'], '출발상사 → 목적상사']);
    s.tap('editRoute()'); same('경로 수정은 경로를 남기고 폄', state(s), ['열림', '경로 있음', '펼침']); s.run("addRouteVia(mapLayer.spots.find(x => x.rows[0].text === '뒤쪽상사').spot.key, 'c4')"); await W.run(100); same('경유 추가는 펼친 상태를 유지', [stops(s), state(s)], [['경유상사', '뒤쪽상사', '목적상사'], ['열림', '경로 있음', '펼침']]);
    s.tap('calcRoute()'); await W.run(100); same('경로 계산을 다시 누르면 접힘', state(s), ['열림', '경로 있음', '접힘']); s.run('removeRouteStop(1)'); await W.run(100); same('제외는 접힌 상태를 유지', [stops(s), state(s)], [['경유상사', '목적상사'], ['열림', '경로 있음', '접힘']]);
    s.emit('popstate'); same('뒤로가기는 창만 닫음', [state(s)[0], state(s)[1]], ['닫힘', '경로 있음']); s.tap('toggleRoutePanel()'); same('다시 열면 접힌 상태', state(s), ['열림', '경로 있음', '접힘']); s.tap('clearRoute()'); same('초기화하면 펼침', state(s).slice(1), ['경로 없음', '펼침']);
    s.$('route-history').querySelectorAll('.route-hist-label')[0].click(); await W.run(100); same('최근 경로도 접힘', state(s), ['열림', '경로 있음', '접힘']);
    const off = await ready({ navi: null }); await route(off.W, off.s); same('직선으로 표시해도 접힘', [state(off.s), off.s.$('route-summary').textContent], [['열림', '경로 있음', '접힘'], '직선으로 표시됩니다 (API 연결 실패)']);
  },
  '9. 길찾기 - 상단 줄 닫기': async () => {
    const { W, s } = await ready(); await route(W, s); s.tap('closeRouteResult()'); same('경로를 지우고 창을 닫음', [state(s), s.$('route-nearby').style.display, stops(s)], [['닫힘', '경로 없음', '펼침'], 'none', ['경유상사', '목적상사']]);
    s.tap('toggleRoutePanel()'); same('다시 열면 경유지 목록이 있음', [state(s), names(s)], [['열림', '경로 없음', '펼침'], ['경유지:경유상사', '목적지:목적상사']]);
  },
  '10. 고객사 상세의 단추': async () => {
    const { s } = await ready(), card = i => s.$('detail-body').querySelectorAll('.addr-card')[i].querySelectorAll('.action-btn').map(b => b.textContent.trim()); s.run("openDetail('c5')");
    same('번호가 있으면 전화와 길찾기, 없으면 길찾기만', [card(0), card(1), card(2)], [['전화', '길찾기'], ['길찾기'], ['길찾기']]); same('머리줄', [s.$('detail-title').textContent, s.$('detail-badge').textContent.trim()], ['지점상사', '분류1']);
    same('주소가 여러 곳이면 분리', s.$('detail-body').querySelectorAll('.split-btn').length, 3); const all = s.$('detail-body').querySelectorAll('button').map(b => b.textContent.trim()); same('첫 단추와 맨 아래 단추', [all[0], all.slice(-4)], ['컨택 등록', ['수정', '지도에서 보기', '로드뷰', '고객사 삭제']]);
    s.run("closeAllSheets(); openDetail('c1')"); same('주소가 한 곳이면 분리 없음', [s.$('detail-body').querySelectorAll('.split-btn').length, card(0)], [0, ['길찾기']]);
  },
  '11. 길찾기 - 현재 위치에서 출발': async () => {
    const { W, s } = await ready(), last = () => s.toasts[s.toasts.length - 1], find = ok => s.run(`isMobile = true; navigator.geolocation = { getCurrentPosition: (yes, no) => ${ok ? 'yes({ coords: { latitude: 37.5, longitude: 127 } })' : 'no({ code: 1 })'} }`);
    find(true); s.tap('toggleRoutePanel()'); add(s, '경유상사'); add(s, '목적상사'); s.tap('calcRoute()'); await W.run(100); same('위치를 찾으면 거기서 출발', [state(s), s.$('route-ends').textContent, s.naviCalls[0][0], s.data.routeHistory.length], [['열림', '경로 있음', '접힘'], '현재 위치 → 목적상사', { lat: 37.5, lng: 127 }, 1]);
    const asked = s.naviCalls.length; find(false); s.run('removeRouteHistory(routeHistory[0].id)'); s.tap('calcRoute()'); await W.run(100);
    same('찾지 못하면 계산하지 않고 알림', [state(s).slice(1), s.naviCalls.length - asked, last(), stops(s)], [['경로 없음', '펼침'], 0, '현재 위치를 확인하지 못했습니다. 출발지를 선택해 주세요', ['경유상사', '목적상사']]); same('최근 경로에 저장하지 않음', s.run('routeHistory.length'), 0);
    s.run("selectOriginCustomer(37.5, 127, '출발상사')"); s.tap('calcRoute()'); await W.run(100); same('출발지를 고르면 계산함', state(s), ['열림', '경로 있음', '접힘']);
  },
  '12. 로그인 화면의 안내와 단추': async () => {
    const OK = 'coway_auth_ok_v1', view = s => [s.$('auth-wait').style.display === 'none' ? '' : s.$('auth-wait-text').textContent, s.$('google-signin-btn').style.visibility === 'visible' ? '단추' : '', s.open('auth-screen') ? '로그인 화면' : ''];
    const gate = async (minutes, options) => {
      const W = new World(data()), D = W.device(); D.map.set('coway_user_v2', '태일');
      if (minutes !== null) D.map.set(OK, js({ email: 'user1@example.com', at: new Date(W.clock.now() - minutes * 60000).toISOString() }));
      const s = new Screen(D, Object.assign({ login: null }, options)); screens.push(s); s.start(); await W.run(500); return { W, s };
    };
    const WAIT = ['로그인 확인 중입니다', '', '로그인 화면'], BUTTON = ['', '단추', '로그인 화면'];
    { const { W, s } = await gate(60); same('자동 로그인을 기다리는 동안', view(s), WAIT); await W.run(7000); same('8초 전', view(s), WAIT); await W.run(1000); same('8초가 지나면 단추', view(s), BUTTON);
      s.signIn('user1@example.com'); await W.run(5000); same('단추가 표시된 뒤에도 로그인됨', [s.open('auth-screen'), s.run('customers.length')], [false, 5]); }
    { const { s } = await gate(null); same('처음 쓰는 기기', view(s), BUTTON); }
    { const { s } = await gate(3); same('로그인한 지 10분이 지나지 않음', view(s), BUTTON); }
    { const { W, s } = await gate(60, { pingNet: { before: 2000 } }); s.signIn('user1@example.com'); await W.run(1000); same('계정 확인', view(s), ['계정 확인 중입니다', '', '로그인 화면']); await W.run(4000); same('통과', s.open('auth-screen'), false); await W.run(10000); same('지난 예약이 화면을 바꾸지 않음', s.open('auth-screen'), false); }
    { const { W, s } = await gate(60, { pingNet: 'offline' }); s.signIn('user1@example.com'); await W.run(3000); same('확인하지 못하면 단추', [view(s), s.$('auth-retry-btn').style.display], [BUTTON, 'block']); s.tap('retryGoogleAuth()'); await W.run(100); same('다시 시도하면 안내', view(s), WAIT); }
  },
  '13. 계정 확인과 첫 조회를 함께 요청': async () => {
    const begin = async options => { const W = new World(data()), D = W.device(); D.map.set('coway_user_v2', '태일'); const s = new Screen(D, Object.assign({ login: null }, options)); screens.push(s); s.start(); await W.run(500); return { W, s }; };
    const asked = W => W.requests.map(r => r.action), both = { pingNet: { after: 3000 }, net: a => a === 'load' ? { after: 4000 } : null };
    { const { W, s } = await begin(both); s.signIn('user1@example.com'); await W.run(2900); same('승인 전에는 자료를 넣지 않음', [asked(W).sort(), s.open('auth-screen'), s.run('customers.length')], [['load', 'ping'], true, 0]);
      await W.run(1300); same('4초 남짓에 자료까지 받음', [asked(W).length, s.open('auth-screen'), s.run('customers.length')], [2, false, 5]); }
    { const { W, s } = await begin({ pingNet: { after: 5000 } }); s.signIn('user1@example.com'); await W.run(4000); same('조회가 먼저 끝나도 승인 전에는 넣지 않음', [s.open('auth-screen'), s.run('customers.length')], [true, 0]); await W.run(1500); same('승인되면 사용', [asked(W).length, s.run('customers.length')], [2, 5]); }
    { const { W, s } = await begin({ pingNet: { after: 100, reply: { ok: false, error: 'unauthorized', reason: 'not-allowed' } } }); s.signIn('user1@example.com'); await W.run(6000); same('승인되지 않으면 버림', [s.open('auth-screen'), s.run('customers.length'), s.run('firstLoad')], [true, 0, null]); }
    { const { W, s } = await begin({ pingNet: { after: 11000 } }); s.signIn('user1@example.com'); await W.run(15000); same('10초가 지난 자료는 버리고 다시 조회', [asked(W).filter(a => a === 'load').length, s.run('customers.length')], [2, 5]); }
    { const { W, s } = await begin({ net: a => a === 'load' && !W0.done ? (W0.done = true, 'offline') : null }); s.signIn('user1@example.com'); await W.run(60000); same('첫 조회가 실패하면 다시 조회', s.run('customers.length'), 5); same('조회의 제한 시간이 저장 대기 기능과 같음', s.run('FIRST_LOAD_LIMIT_MS'), Number(/loadLimit: (\d+)/.exec(require('fs').readFileSync(process.env.SCREEN_HTML || require('path').join(__dirname, '..', 'index.html'), 'utf8'))[1])); }
  },
  '14. 홈 화면 아이콘 설정': async () => {
    const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..'), m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    const size = f => { const b = fs.readFileSync(path.join(root, f)); return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); };
    same('아이콘의 실제 크기', m.icons.map(i => size(i.src.slice(1))), m.icons.map(i => i.sizes)); same('이름에 업무 내용이 드러나지 않음', [m.name, m.short_name], ['B2BC 지도', 'B2BC 지도']);
    const page = fs.readFileSync(process.env.SCREEN_HTML || path.join(root, 'index.html'), 'utf8'); check('화면에서 연결함', page.includes('<link rel="manifest" href="manifest.json">'));
  },
  '15. 공용 색': async () => {
    const fs = require('fs'), path = require('path'), { made, madeManifest } = require('../도구/공용 색 반영.js'), page = fs.readFileSync(process.env.SCREEN_HTML || path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r/g, '');
    check('화면의 공용 색이 공용 파일의 값과 같음', made(page) === page); check('값이 다르면 찾아냄', made(page.replace(/--primary: #[0-9A-F]{6}/, '--primary: #000000')) === page);
    check('주소창의 처음 색과 지도 · 내보내기의 색도 찾아냄', made(page.replace(/(name="theme-color" content=")[^"]*/, '$1#000000').replace(/white: '[^']*'/, "white: '#000000'")) === page);
    const m = fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8').replace(/\r/g, ''); check('앱 설치 정보의 색이 공용 파일의 값과 같음', madeManifest(m) === m); check('앱 설치 정보도 값이 다르면 찾아냄', madeManifest(m.replace(/#[0-9A-F]{6}/g, '#000000')) === m);
    const css = page.slice(page.indexOf('<style>'), page.indexOf('</style>')).replace(/\/\* ==== 공용 색 시작[^]*?공용 색 끝[^]*?\*\//g, ''), left = (css.match(/#[0-9A-Fa-f]{3,8}\b(?=[;\s,)])/g) || []).filter(c => /[0-9]|fff/i.test(c));
    same('화면 모양에 직접 적은 색은 어두운 화면의 위험 색뿐', left, ['#ff4f6a']);
  }
};
const W0 = {};

(async () => {
  const picked = process.argv.slice(2), names = Object.keys(tests).filter(n => !picked.length || picked.includes(n.split('.')[0]));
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
