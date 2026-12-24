/**
 * 저장 규칙 - 고객사 자료를 행으로 나누어 저장할 때 서버와 화면이 함께 쓰는 대조 규칙의 원본입니다.
 *
 * 고치는 위치는 이 파일 한 곳입니다. 서버(apps-script\Code.js)에는 `도구\저장규칙 반영.js` 가 이 내용을 그대로
 * 넣습니다. 서버와 화면은 서로 다른 곳에 배포되어 한 파일을 함께 읽을 수 없기 때문입니다.
 * Apps Script(V8) · 브라우저 · Node 에서 같은 코드로 동작해야 하므로, 어느 한쪽에만 있는 기능(시트 · 화면 ·
 * 파일 · 시각)을 쓰지 않습니다. 시각과 계정은 부르는 쪽이 넘깁니다.
 *
 * 자료는 표 여섯 개로 다룹니다. 표마다 { 번호: 행 } 모양입니다.
 *   cust 고객사 · addr 주소 · log 컨택 이력 · cat 분류 · folder 폴더 · route 이동 경로
 * 행의 항목 이름은 지금 화면이 쓰는 이름을 그대로 쓰고, 정해진 열에 없는 값은 이름 앞에 「x:」를 붙입니다.
 * 빈 글자와 값 없음은 같은 것으로 보며, 행에는 값이 있는 항목만 둡니다.
 */
var StorageRules = (function () {
  'use strict';

  var LIVE = '사용', TRASH = '휴지통', MERGED = '병합', PURGED = '영구 삭제', DELETED = '삭제';
  var UNCATEGORIZED_ID = 'cuc';
  var CELL_LIMIT = 50000;
  var ROUTE_LIMIT = 10;
  var EXTRA = 'x:';
  var TABLES = ['cust', 'addr', 'log', 'cat', 'folder', 'route'];

  // 탭의 열과 행 항목의 대응입니다. 넷째 값은 담는 방식(없으면 글자)입니다.
  var TABS = {
    cust: { title: '고객사', idTitle: '고객사ID', extra: true, columns: [
      ['상태', 'status', 'state'], ['고객사명', 'name'], ['소유자', 'owner'], ['분류ID', 'category'], ['메모', 'memo'],
      ['폴더ID', 'manualFolderId'], ['등록일', 'createdAt'], ['삭제일', 'deletedAt'], ['병합된 고객사ID', 'into'],
      ['수정 시각', 'updatedAt'], ['수정 계정', 'updatedBy'], ['기타', null, 'extra']] },
    addr: { title: '주소', idTitle: '주소ID', extra: true, columns: [
      ['고객사ID', 'cid'], ['순서', 'order', 'number'], ['구분', 'label'], ['주소', 'address'], ['상세주소', 'detail'],
      ['위도', 'lat', 'number'], ['경도', 'lng', 'number'], ['담당자명', 'contactName'], ['담당자 연락처', 'contactPhone'],
      ['상태', 'gone', 'gone'], ['기타', null, 'extra']] },
    log: { title: '컨택 이력', idTitle: '이력ID', extra: true, columns: [
      ['고객사ID', 'cid'], ['주소ID', 'addressId'], ['유형', 'type'], ['날짜', 'date'], ['메모', 'memo'],
      ['기록 계정', 'by'], ['기록 시각', 'at'], ['기타', null, 'extra']] },
    cat: { title: '분류', idTitle: '분류ID', columns: [
      ['이름', 'name'], ['색상', 'color'], ['순서', 'order', 'number'], ['상태', 'gone', 'gone']] },
    folder: { title: '폴더', idTitle: '폴더ID', columns: [
      ['이름', 'name'], ['순서', 'order', 'number'], ['상태', 'gone', 'gone']] },
    route: { title: '이동 경로', idTitle: 'ID', columns: [
      ['이름', 'label'], ['출발지', 'origin', 'json'], ['경유지', 'stops', 'json'], ['저장 시각', 'savedAt'], ['상태', 'gone', 'gone']] }
  };

  // 요청이 바꿀 수 있는 항목입니다. 상태 · 병합처럼 정해진 동작으로만 바뀌는 값과 서버가 채우는 값은 넣지 않습니다.
  var FIELDS = {
    cust: ['name', 'owner', 'category', 'memo', 'manualFolderId', 'createdAt', 'deletedAt', 'status'],
    addr: ['cid', 'order', 'label', 'address', 'detail', 'lat', 'lng', 'contactName', 'contactPhone'],
    log: ['cid', 'addressId', 'type', 'date', 'memo'],
    cat: ['name', 'color', 'order'],
    folder: ['name', 'order'],
    route: ['label', 'origin', 'stops', 'savedAt']
  };
  var NUMBER_FIELDS = { order: true, lat: true, lng: true };
  var JSON_FIELDS = { origin: true, stops: true };
  // 지금 화면의 중첩 모양에서 행의 항목으로 옮기지 않는 이름(따로 처리합니다).
  var NESTED_ONLY = { id: true, addresses: true, logs: true, lat: true, lng: true };
  // 서버가 채우는 값이라 두 자료가 같은지 볼 때 제외합니다.
  var SERVER_FIELDS = { updatedAt: true, updatedBy: true, by: true, at: true };
  // 대조하지 않는 값입니다. 순서는 나중 값을 쓰고, 좌표는 주소를 따라가며, 삭제일은 상태를 따라갑니다.
  var SOFT = { order: true, lat: true, lng: true, deletedAt: true, 'x:lat': true, 'x:lng': true };
  // 화면이 글자로 다루는 항목이라, 값이 없어도 빈 글자로 돌려줍니다.
  var TEXT_DEFAULTS = {
    cust: ['name', 'memo'],
    addr: ['label', 'address', 'detail', 'contactName', 'contactPhone'],
    log: ['memo'], cat: ['name'], folder: ['name'], route: ['label']
  };

  // ── 값 다루기 ──────────────────────────────────────────────────────────────
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function isEmpty(v) { return v === undefined || v === null || v === ''; }
  function isExtra(f) { return f.length > EXTRA.length && f.slice(0, EXTRA.length) === EXTRA; }
  // 항목 순서와 무관하게 같은 값이면 같은 글자가 되게 합니다.
  function stable(v) {
    if (v === undefined || v === null) return 'null';
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (typeof v === 'object') {
      return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
        .map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v);
  }
  function eq(a, b) {
    if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b);
    return stable(a) === stable(b);
  }
  // 번호로 쓸 수 있는 값인지 봅니다. 자바스크립트 객체가 이미 가진 이름은 행 번호와 섞이므로 받지 않습니다.
  function validId(id) { return typeof id === 'string' && id.length > 0 && id.length <= 300 && !(id in {}); }
  // 항목 하나를 저장할 모양으로 맞춥니다. 값이 없으면 null 입니다.
  function normalize(field, v) {
    if (isEmpty(v)) return null;
    if (NUMBER_FIELDS[field]) { var n = Number(v); return isFinite(n) ? n : null; }
    if (JSON_FIELDS[field] || isExtra(field)) return clone(v);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function put(row, field, v) { var n = normalize(field, v); if (n === null) delete row[field]; else row[field] = n; }
  function emptyTables() { var t = {}; TABLES.forEach(function (k) { t[k] = {}; }); return t; }
  // 두 행의 내용이 같은지 볼 때 쓰는 모양입니다. 순서 · 좌표 · 소속 · 서버가 채운 값은 제외합니다.
  function comparable(row) {
    var r = {};
    Object.keys(row).forEach(function (f) { if (!SOFT[f] && !SERVER_FIELDS[f] && f !== 'cid' && !isEmpty(row[f])) r[f] = row[f]; });
    return r;
  }
  // 같은 내용인지 짧은 글자로 견주기 위한 값입니다(암호용이 아닙니다).
  function shortHash(text) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16) + '-' + (h1 >>> 0).toString(16);
  }

  // 번호 없는 이력의 번호를 내용과 「같은 내용 안에서의 순번」으로 계산합니다. 같은 자료를 다시 계산하면 같은 번호가
  // 나오므로 두 번 옮기거나 가져와도 중복되지 않고, 같은 날 같은 내용으로 두 번 남긴 이력은 서로 다른 번호가 됩니다.
  //   list 번호 없는 이력 [{ cid, addressId, type, date, memo }]
  //   used 이미 번호가 있는 이력 { 번호: 이력 }. 같은 내용이 그 번호를 쓰고 있으면 다음 순번을 씁니다. 파일 가져오기처럼
  //        이미 있는 이력과 같은 번호가 나와야 할 때는 넘기지 않습니다.
  // 서로 다른 내용이 같은 번호가 되면 한쪽이 사라질 수 있으므로 중단합니다.
  function logIds(list, used) {
    var count = {}, holder = {};
    function content(l) {
      return JSON.stringify([l.cid, l.addressId, l.type, l.date, l.memo].map(function (v) { return isEmpty(v) ? '' : typeof v === 'object' ? stable(v) : String(v); }));
    }
    Object.keys(used || {}).forEach(function (id) { holder['#' + id] = content(used[id]); });
    var taken = Object.keys(holder).length ? clone(holder) : {};
    return list.map(function (l) {
      var text = content(l), key = '#' + text, id;
      for (;;) {
        var n = own(count, key) || 0;
        count[key] = n + 1;
        id = 'log_' + shortHash(text + '#' + n);
        var held = own(holder, '#' + id);
        if (held !== undefined && held !== text) throw new Error('storage-rules-log-id');
        if (own(taken, '#' + id) === undefined) break;
      }
      holder['#' + id] = text;
      return id;
    });
  }

  // ── 자료 모양 변환 ─────────────────────────────────────────────────────────
  // 지금의 중첩 모양 → 표. 옮길 수 없는 값이 있으면 issues 에 담고, issues 를 넘기지 않았으면 중단합니다.
  function flatten(data, issues) {
    var t = emptyTables(), found = [];
    function add(table, id, row) {
      if (!validId(id)) { found.push({ kind: isEmpty(id) ? 'missing-id' : 'invalid-id', t: table, id: id }); return false; }
      if (own(t[table], id)) { found.push({ kind: 'duplicate-id', t: table, id: id }); return false; }
      t[table][id] = row;
      return true;
    }
    function fields(table, o, row) {
      Object.keys(o).forEach(function (k) {
        if (k === 'id' || ((table === 'cust') && NESTED_ONLY[k])) return;
        if (FIELDS[table].indexOf(k) !== -1 && k !== 'cid' && k !== 'order' && k !== 'status') { put(row, k, o[k]); return; }
        if (isEmpty(o[k])) return;
        if (TABS[table].extra) put(row, EXTRA + k, o[k]);
        else found.push({ kind: 'no-column', t: table, id: o.id, field: k });
      });
      return row;
    }
    function customer(c, status) {
      var row = fields('cust', c, { status: status });
      var hasPoint = false;
      (c.addresses || []).forEach(function (a, i) {
        var r = fields('addr', a, { cid: c.id, order: i });
        if (!isEmpty(r.lat)) hasPoint = true;
        add('addr', a.id, r);
      });
      // 주소에 좌표가 하나도 없는 이전 고객사만 원래 좌표를 보관합니다. 나머지는 주소에서 계산합니다.
      if (!hasPoint && !isEmpty(c.lat)) { put(row, 'x:lat', c.lat); put(row, 'x:lng', c.lng); }
      add('cust', c.id, row);
      (c.logs || []).forEach(function (l) { add('log', l.id, fields('log', l, { cid: c.id })); });
    }
    (data.customers || []).forEach(function (c) { customer(c, LIVE); });
    (data.trash || []).forEach(function (c) { customer(c, TRASH); });
    (data.categories || []).forEach(function (k, i) { add('cat', k.id, fields('cat', k, { order: i })); });
    (data.manualFolders || []).forEach(function (f, i) { add('folder', f.id, fields('folder', f, { order: i })); });
    (data.routeHistory || []).forEach(function (r) { add('route', r.id, fields('route', r, {})); });
    if (issues) found.forEach(function (x) { issues.push(x); });
    else if (found.length) throw new Error('storage-rules-flatten: ' + found[0].kind + ' ' + found[0].t);
    return t;
  }

  // 대표 좌표 - 남은 주소 가운데 좌표가 있는 첫 주소의 좌표이고, 없으면 보관해 둔 원래 좌표이며, 그것도 없으면 null 입니다.
  function representativePoint(addresses, row) {
    for (var i = 0; i < addresses.length; i++) {
      if (!isEmpty(addresses[i].lat)) return { lat: addresses[i].lat, lng: isEmpty(addresses[i].lng) ? null : addresses[i].lng };
    }
    if (row && !isEmpty(row['x:lat'])) return { lat: row['x:lat'], lng: isEmpty(row['x:lng']) ? null : row['x:lng'] };
    return { lat: null, lng: null };
  }

  function byOrder(rows) {
    // 순서가 같으면 먼저 있던 행이 앞입니다.
    return rows.map(function (r, i) { return { r: r, i: i, o: isEmpty(r.row.order) ? Infinity : r.row.order }; })
      .sort(function (a, b) { return a.o === b.o ? a.i - b.i : (a.o < b.o ? -1 : 1); })
      .map(function (x) { return x.r; });
  }
  function entries(table) { return Object.keys(table).map(function (id) { return { id: id, row: table[id] }; }); }
  function live(table) { return entries(table).filter(function (e) { return !e.row.gone; }); }

  // 표 → 지금의 중첩 모양. 이력에는 번호가 함께 나갑니다.
  function assemble(t) {
    function nested(table, id, row, skip) {
      var o = { id: id };
      TEXT_DEFAULTS[table].forEach(function (f) { o[f] = ''; });
      Object.keys(row).forEach(function (f) {
        if (skip[f] || SERVER_FIELDS[f] || f === 'x:lat' && table === 'cust' || f === 'x:lng' && table === 'cust') return;
        o[isExtra(f) ? f.slice(EXTRA.length) : f] = clone(row[f]);
      });
      return o;
    }
    var out = { customers: [], categories: [], routeHistory: [], trash: [], manualFolders: [] };
    var byCust = {};
    entries(t.cust).forEach(function (e) {
      if (e.row.status !== LIVE && e.row.status !== TRASH) return;
      var c = nested('cust', e.id, e.row, { status: true, into: true });
      c.addresses = []; c.logs = [];
      byCust[e.id] = c;
      (e.row.status === LIVE ? out.customers : out.trash).push(c);
    });
    byOrder(live(t.addr)).forEach(function (e) {
      var c = own(byCust, e.row.cid);
      if (c) c.addresses.push(nested('addr', e.id, e.row, { cid: true, order: true, gone: true }));
    });
    live(t.log).forEach(function (e) {
      var c = own(byCust, e.row.cid);
      if (c) c.logs.push(nested('log', e.id, e.row, { cid: true, gone: true }));
    });
    Object.keys(byCust).forEach(function (id) {
      var p = representativePoint(byCust[id].addresses, t.cust[id]);
      byCust[id].lat = p.lat; byCust[id].lng = p.lng;
    });
    out.trash = sortedDesc(out.trash, 'deletedAt');
    out.categories = byOrder(live(t.cat)).map(function (e) { return nested('cat', e.id, e.row, { order: true, gone: true }); });
    out.manualFolders = byOrder(live(t.folder)).map(function (e) { return nested('folder', e.id, e.row, { order: true, gone: true }); });
    out.routeHistory = sortedDesc(live(t.route).map(function (e) {
      var r = nested('route', e.id, e.row, { gone: true });
      if (r.stops === undefined) r.stops = [];
      if (r.origin === undefined) r.origin = null;
      return r;
    }), 'savedAt');
    return out;
  }
  function sortedDesc(list, field) {
    return list.map(function (v, i) { return { v: v, i: i, k: String(v[field] || '') }; })
      .sort(function (a, b) { return a.k === b.k ? a.i - b.i : (a.k > b.k ? -1 : 1); })
      .map(function (x) { return x.v; });
  }

  // 탭 한 행에 들어갈 글자입니다. 모든 칸을 글자로 저장해야 시트가 값을 다른 모양으로 바꾸지 않습니다.
  function toCells(table, id, row) {
    var cells = {}, def = TABS[table];
    cells[def.idTitle] = id;
    def.columns.forEach(function (c) {
      var title = c[0], field = c[1], kind = c[2], v = field ? row[field] : null;
      if (kind === 'extra') {
        var extra = {}, n = 0;
        Object.keys(row).sort().forEach(function (f) { if (isExtra(f)) { extra[f.slice(EXTRA.length)] = row[f]; n++; } });
        cells[title] = n ? JSON.stringify(extra) : '';
      } else if (kind === 'gone') cells[title] = row.gone ? DELETED : LIVE;
      else if (isEmpty(v)) cells[title] = '';
      else if (kind === 'json') cells[title] = JSON.stringify(v);
      else cells[title] = String(v);
    });
    return cells;
  }
  // 탭 한 행을 읽습니다. 뜻을 알 수 없는 값이면 중단합니다(깨진 자료를 정상으로 돌려주지 않습니다).
  function fromCells(table, cells) {
    var row = {}, def = TABS[table];
    def.columns.forEach(function (c) {
      var title = c[0], field = c[1], kind = c[2], s = cells[title];
      if (kind === 'gone') {
        if (s === DELETED) row.gone = true;
        else if (s !== LIVE) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        return;
      }
      if (s === '' && kind !== 'state') return;
      if (kind === 'state') {
        if ([LIVE, TRASH, MERGED, PURGED].indexOf(s) === -1) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        row[field] = s;
      } else if (kind === 'number') {
        var n = Number(s);
        if (!isFinite(n)) throw new Error('storage-rules-cell: ' + def.title + ' ' + title);
        row[field] = n;
      } else if (kind === 'json') row[field] = JSON.parse(s);
      else if (kind === 'extra') {
        var extra = JSON.parse(s);
        Object.keys(extra).forEach(function (k) { if (!isEmpty(extra[k])) row[EXTRA + k] = extra[k]; });
      } else row[field] = s;
    });
    // 이력에는 상태 열이 없습니다. 고객사 번호까지 비어 있으면 영구 삭제로 비운 행입니다.
    if (table === 'log' && isEmpty(row.cid)) {
      if (Object.keys(row).length) throw new Error('storage-rules-cell: ' + def.title + ' 고객사ID');
      row.gone = true;
    }
    if (table === 'addr' && !row.gone && isEmpty(row.cid)) throw new Error('storage-rules-cell: ' + def.title + ' 고객사ID');
    return row;
  }

  // ── 변경 뽑기 ──────────────────────────────────────────────────────────────
  function contentDigest(t, cid) {
    var c = own(t.cust, cid);
    if (!c) return '';
    function kids(table, f) {
      return live(t[table]).filter(function (e) { return e.row.cid === cid; })
        .map(function (e) { return [e.id, f(e.row)]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    }
    return shortHash(stable([comparableNoStatus(c), kids('addr', comparable), kids('log', function () { return 0; })]));
  }
  function comparableNoStatus(row) { var r = comparable(row); delete r.status; return r; }

  // 직전 화면(base)과 지금 화면(cur)을 비교해 바뀐 것만 뽑습니다. 화면에 없다고 삭제로 보지 않으며,
  // intent(사용자가 실행한 동작)에 적힌 것만 삭제 · 병합 · 영구 삭제로 보냅니다.
  //   intent[번호] = { del: true } 주소 · 분류 · 폴더 · 이동 경로 삭제
  //                  { into: 고객사ID } 병합 · { purge: true } 영구 삭제
  //                  { geo: 주소 글자 } 좌표를 그 주소로 다시 구했음(주소가 바뀌었는데 좌표 값이 같을 때 필요합니다)
  // odd 는 실행하지 않았는데 없어진 자료의 수입니다. 0 이 아니면 기기 자료의 손상으로 봅니다.
  function diff(base, cur, intent) {
    var ops = [], odd = 0;
    intent = intent || {};
    var want = function (id) { return own(intent, id) || {}; };
    var orders = { addr: orderChanges(base.addr, cur.addr), cat: orderChanges(base.cat, cur.cat), folder: orderChanges(base.folder, cur.folder) };

    TABLES.forEach(function (z) {
      Object.keys(cur[z]).forEach(function (id) {
        var b = own(base[z], id), c = cur[z][id];
        if (c.gone) return;
        if (!b || b.gone) { ops.push({ t: z, k: 'add', id: id, row: stripServer(c) }); return; }
        var set = {}, names = {};
        Object.keys(b).concat(Object.keys(c)).forEach(function (f) { names[f] = true; });
        Object.keys(names).forEach(function (f) {
          if (SERVER_FIELDS[f] || f === 'order' || f === 'into' || f === 'gone') return;
          if (!eq(b[f], c[f])) set[f] = [isEmpty(b[f]) ? null : b[f], isEmpty(c[f]) ? null : c[f]];
        });
        // 보관해 둔 원래 좌표는 서버가 버립니다. 화면이 새로 만들어 보내지 않습니다.
        delete set['x:lat']; delete set['x:lng'];
        var op = { t: z, k: 'set', id: id, set: set };
        if (z === 'addr') pointChange(op, b, c, want(id).geo);
        if (orders[z] && orders[z][id] !== undefined) set.order = [isEmpty(b.order) ? null : b.order, orders[z][id]];
        if (!Object.keys(set).length) return;
        if (c.cid) op.cid = c.cid;
        if (z === 'cust' && set.status && set.status[1] === TRASH) op.seen = contentDigest(base, id);
        ops.push(op);
      });
      Object.keys(base[z]).forEach(function (id) {
        var b = base[z][id], w = want(id);
        if (own(cur[z], id) || b.gone) return;
        if (z === 'cust') {
          if (b.status !== LIVE && b.status !== TRASH) return;
          if (w.into) ops.push({ t: z, k: 'merge', id: id, into: w.into, expect: comparable(b) });
          else if (w.purge) ops.push({ t: z, k: 'purge', id: id, seen: contentDigest(base, id) });
          else odd++;
          return;
        }
        // 고객사와 함께 없어진 주소와 이력은 그 고객사의 병합 · 영구 삭제가 처리합니다.
        if ((z === 'addr' || z === 'log') && !own(cur.cust, b.cid)) return;
        if (z === 'log') { odd++; return; } // 이력은 지우는 기능이 없습니다.
        if (w.del) { ops.push(b.cid ? { t: z, k: 'del', id: id, expect: comparable(b), cid: b.cid } : { t: z, k: 'del', id: id, expect: comparable(b) }); return; }
        if (z === 'route' && routeReplaced(base, cur, b)) return;
        odd++;
      });
    });
    return { ops: ops, odd: odd };
  }
  function stripServer(row) {
    var r = clone(row);
    Object.keys(SERVER_FIELDS).forEach(function (f) { delete r[f]; });
    delete r.gone; delete r.into;
    return r;
  }
  // 새 경로를 저장하면서 같은 이름의 경로나 10건을 넘은 경로가 빠진 것은 서버가 정리하는 것이라 손상이 아닙니다.
  function routeReplaced(base, cur, gone) {
    var fresh = Object.keys(cur.route).filter(function (id) { return !own(base.route, id); });
    if (!fresh.length) return false;
    return fresh.some(function (id) { return cur.route[id].label === gone.label; }) || Object.keys(cur.route).length >= ROUTE_LIMIT;
  }
  function pointChange(op, b, c, geo) {
    var set = op.set, moved = !!set.address;
    var has = !isEmpty(c.lat) && !isEmpty(c.lng), changed = !!(set.lat || set.lng);
    delete set.lat; delete set.lng;
    if (!has) return; // 좌표를 구하지 못한 것은 보내지 않습니다. 주소가 그대로면 기존 좌표를 유지하고, 바뀌었으면 서버가 비웁니다.
    if (moved ? (changed || geo === c.address) : changed) {
      set.lat = [isEmpty(b.lat) ? null : b.lat, c.lat];
      set.lng = [isEmpty(b.lng) ? null : b.lng, c.lng];
      op.geo = isEmpty(geo) ? (c.address || '') : geo;
    }
  }
  // 순서를 실제로 바꾼 묶음만 { 번호: 새 순서 } 로 돌려줍니다. 앞의 것이 지워져 당겨진 것은 바뀐 것으로 보지 않습니다.
  function orderChanges(base, cur) {
    var groups = {}, out = {};
    byOrder(live(cur)).forEach(function (e) { var p = '#' + (e.row.cid || ''); (groups[p] = groups[p] || []).push(e); });
    Object.keys(groups).forEach(function (p) {
      var list = groups[p];
      var known = list.filter(function (e) { var b = own(base, e.id); return b && !b.gone && '#' + (b.cid || '') === p; });
      var before = byOrder(known.map(function (e) { return { id: e.id, row: base[e.id] }; }));
      var same = known.every(function (e, i) { return before[i].id === e.id && list[i].id === e.id; });
      list.forEach(function (e, i) {
        var b = own(base, e.id);
        if (b && !b.gone && (!same || '#' + (b.cid || '') !== p)) out[e.id] = i;
      });
    });
    return out;
  }

  // ── 묶음 ───────────────────────────────────────────────────────────────────
  // 함께 처리해야 하는 변경을 묶습니다: 병합 · 분리로 이어진 고객사, 새 고객사에 딸린 주소와 이력, 상태를 바꾸는 고객사의 변경.
  // 화면이 보낸 표시를 쓰지 않고 변경 내용만으로 정하므로 서버와 화면이 같은 결과를 냅니다.
  function buildGroups(ops) {
    var parent = {}, linked = {};
    function find(x) { var k = '#' + x; while (parent[k] !== undefined && parent[k] !== k) k = parent[k]; return k; }
    function join(a, b) { var x = find(a), y = find(b); if (x !== y) parent[x] = y; linked['#' + a] = linked['#' + b] = true; }
    ops.forEach(function (o) {
      if (o.k === 'merge') join(o.id, o.into);
      if (o.set && o.set.cid) join(o.set.cid[0] || o.set.cid[1], o.set.cid[1]);
      if (o.t === 'cust' && (o.k === 'add' || o.k === 'purge' || (o.set && o.set.status))) linked['#' + o.id] = true;
    });
    var groups = [], byKey = {};
    ops.forEach(function (o, i) {
      var c = o.t === 'cust' ? o.id : (o.t === 'addr' || o.t === 'log') ? (o.cid || (o.row && o.row.cid)) : null;
      var key = c && linked['#' + c] ? 'group' + find(c) : 'single' + i;
      var g = own(byKey, key);
      if (!g) { g = byKey[key] = { ops: [], index: [], customers: [] }; groups.push(g); }
      g.ops.push(o); g.index.push(i);
      [c, o.into, o.set && o.set.cid && o.set.cid[0]].forEach(function (x) { if (x && g.customers.indexOf(x) === -1) g.customers.push(x); });
    });
    return groups;
  }

  // ── 묶음 적용과 충돌 판정 ──────────────────────────────────────────────────
  // 병합된 고객사면 합쳐진 고객사를 따라갑니다.
  function finalCustomer(t, cid) {
    var seen = {};
    for (;;) {
      var r = own(t.cust, cid);
      if (!r || r.status !== MERGED || seen['#' + cid]) return cid;
      seen['#' + cid] = true; cid = r.into;
    }
  }
  function opRank(o) {
    if (o.t === 'cust' && o.k === 'add') return 0;
    if (o.t === 'cust' && o.set && o.set.status) return o.set.status[1] === TRASH ? 5 : 1;
    return { add: 2, set: 3, del: 4, merge: 4.5, purge: 6 }[o.k];
  }
  function isLiveRow(table, id) { var r = own(table, id); return !!r && !r.gone; }

  // 묶음 하나를 표 w 에 적용합니다. 어긋난 항목이 있으면 그 목록을 돌려주며, 이때 w 는 일부만 바뀌어 있으므로 쓰지 않습니다.
  //   options.force   화면에서 사용자가 내 값을 고른 뒤 다시 적용할 때만 씁니다. 서버는 쓰지 않습니다.
  //   options.events  적용한 변경 목록을 받을 배열 · options.notices 저장하면서 바꾼 것을 알릴 배열
  //   options.purged  영구 삭제로 비운 번호를 받을 { cust: [], addr: [], log: [] }
  function applyGroup(w, ops, options) {
    options = options || {};
    var force = !!options.force, events = options.events || [], notices = options.notices || [], bad = [];
    function statusOf(c) { var r = own(w.cust, c); return r ? r.status : null; }
    function no(o, reason, can, more) {
      var x = { t: o.t, id: o.id, k: o.k, reason: reason, can: !!can };
      Object.keys(more || {}).forEach(function (k) { x[k] = more[k]; });
      bad.push(x);
    }
    function custNow(c) { var r = own(w.cust, c); return r ? publicRow('cust', r) : null; }
    function change(t, id, f, to, forced) {
      var r = w[t][id], prev = isEmpty(r[f]) ? null : r[f];
      if (eq(prev, to)) return;
      if (isEmpty(to)) delete r[f]; else r[f] = clone(to);
      events.push({ t: t, id: id, f: f, prev: prev, to: isEmpty(to) ? null : to, force: !!forced });
    }
    function revive(c) { change('cust', c, 'status', LIVE, true); delete w.cust[c].deletedAt; }
    // 주소가 바뀌거나 빠지면 보관해 둔 원래 좌표를 버립니다. 없는 위치에 핀이 표시되지 않게 합니다.
    function dropOldPoint(c) { var r = own(w.cust, c); if (r) { delete r['x:lat']; delete r['x:lng']; } }
    var trashing = {}, adding = {}, seenNow = {};
    ops.forEach(function (o) {
      if (o.t !== 'cust') return;
      if (o.k === 'add') adding['#' + o.id] = true;
      if (o.set && o.set.status && o.set.status[1] === TRASH) trashing['#' + o.id] = true;
      if (o.seen !== undefined) seenNow['#' + o.id] = contentDigest(w, o.id);
    });
    // 휴지통에 있는 고객사를 고쳐도 되는지 봅니다. 같은 묶음에서 내가 휴지통으로 보내는 중이면 허용합니다.
    function writable(o, c) {
      var s = statusOf(c);
      if (s === LIVE) return true;
      if (s === TRASH && (trashing['#' + c] || adding['#' + c])) return true;
      if (s === TRASH && force) { revive(c); return true; }
      if (s === TRASH) no(o, 'in-trash', true, { cid: c, current: custNow(c) });
      else no(o, 'no-customer', false, { cid: c, current: custNow(c) });
      return false;
    }

    ops.map(function (o, i) { return { o: o, i: i }; })
      .sort(function (a, b) { return opRank(a.o) - opRank(b.o) || a.i - b.i; })
      .forEach(function (x) {
        var o = x.o, r = own(w[o.t], o.id);
        if (o.k === 'add') return applyAdd(o, r);
        if (o.k === 'set') return applySet(o, r);
        if (o.k === 'del') return applyDel(o, r);
        if (o.k === 'merge') return applyMerge(o, r);
        return applyPurge(o, r);
      });
    return bad;

    function applyAdd(o, r) {
      var row = {};
      Object.keys(o.row).forEach(function (f) { put(row, f, o.row[f]); });
      if (o.t === 'cust' && !row.status) row.status = LIVE;
      if (o.t === 'addr' || o.t === 'log') {
        var asked = row.cid;
        row.cid = finalCustomer(w, asked);
        if (o.t === 'log' && statusOf(row.cid) === TRASH) {
          if (!trashing['#' + row.cid] && !adding['#' + row.cid]) notices.push({ kind: 'log-in-trash', t: o.t, id: o.id, cid: row.cid });
        } else if (!writable(o, row.cid)) return;
        if (row.cid !== asked) {
          notices.push({ kind: 'moved-to-merged', t: o.t, id: o.id, cid: row.cid, from: asked });
          if (o.t === 'addr') row.order = 1000000 + (row.order || 0); // 이전 고객사에서의 순서이므로 쓰지 않고 뒤에 둡니다.
        }
      }
      if (r && r.gone) { no(o, 'deleted', false, { current: null }); return; }
      if (r) {
        if (r.cid !== row.cid || !eq(comparable(r), comparable(row))) no(o, 'exists', false, { current: publicRow(o.t, r) });
        return;
      }
      w[o.t][o.id] = row;
      events.push({ t: o.t, id: o.id, add: row });
    }

    function applySet(o, r) {
      var names = Object.keys(o.set), soft = names.every(function (f) { return SOFT[f]; });
      if (!r || r.gone) { if (!soft) no(o, 'deleted', false, { current: null }); return; }
      if (o.t === 'cust') {
        if (r.status === MERGED || r.status === PURGED) {
          if (!soft) no(o, r.status === MERGED ? 'merged' : 'purged', false, { current: publicRow('cust', r) });
          return;
        }
        if (r.status === TRASH && !o.set.status) { if (soft) return; if (!writable(o, o.id)) return; }
      }
      if (o.t === 'addr') {
        var at = finalCustomer(w, r.cid);
        if (soft && statusOf(at) !== LIVE) return;
        // 분리 · 병합으로 옮기는 주소도 원래 고객사를 고치는 것이므로 같은 확인을 거칩니다.
        if (!o.set.cid || statusOf(at) === TRASH) { if (!writable(o, at)) return; }
      }
      var ok = true;
      names.forEach(function (f) {
        var from = o.set[f][0], to = o.set[f][1], now = isEmpty(r[f]) ? null : r[f];
        if (SOFT[f] || eq(now, from) || eq(now, to)) return;
        if (f === 'cid') {
          if (now === finalCustomer(w, to) || now === finalCustomer(w, from)) return;
          no(o, 'moved', false, { field: f, current: now, mine: to }); ok = false; return;
        }
        if (force) return;
        no(o, 'different', true, { field: f, current: clone(now), mine: clone(to) }); ok = false;
      });
      if (!ok) return;

      if (o.t === 'cust' && o.set.status && o.set.status[1] === TRASH && r.status === LIVE && seenNow['#' + o.id] !== o.seen) {
        notices.push({ kind: 'changed-by-other', t: 'cust', id: o.id });
      }
      if (o.set.address && !eq(r.address, o.set.address[1])) {
        change(o.t, o.id, 'address', o.set.address[1], force);
        change(o.t, o.id, 'lat', null, force); change(o.t, o.id, 'lng', null, force);
        dropOldPoint(r.cid);
      }
      names.forEach(function (f) {
        var to = o.set[f][1];
        if (f === 'address' || f === 'x:lat' || f === 'x:lng') return;
        if (o.t === 'addr' && (f === 'lat' || f === 'lng')) {
          // 그 좌표를 구한 주소가 지금 주소와 같을 때만 저장합니다.
          if (!isEmpty(to) && eq(o.geo, r.address)) { change(o.t, o.id, f, to, force); dropOldPoint(r.cid); }
          return;
        }
        if (f === 'cid') {
          to = finalCustomer(w, to);
          var s = statusOf(to);
          if (s !== LIVE && s !== TRASH) { no(o, 'no-customer', false, { cid: to, current: custNow(to) }); return; }
          if (r.cid === to) return;
          if (o.t === 'addr') dropOldPoint(r.cid);
          change(o.t, o.id, 'cid', to, force);
          return;
        }
        change(o.t, o.id, f, to, force);
      });
      if (o.t === 'cust' && r.status === LIVE) delete r.deletedAt;
      // 주소를 옮기면 그 주소의 이력도 함께 옮깁니다. 상대가 방금 남긴 이력이 원래 고객사에 남지 않게 합니다.
      if (o.t === 'addr' && o.set.cid) {
        entries(w.log).forEach(function (e) { if (!e.row.gone && e.row.addressId === o.id) change('log', e.id, 'cid', r.cid, force); });
      }
    }

    function applyDel(o, r) {
      if (!r || r.gone) return; // 이미 없으므로 뜻이 이루어졌습니다.
      if (o.t === 'cat' && o.id === UNCATEGORIZED_ID) { no(o, 'protected', false, { current: publicRow(o.t, r) }); return; }
      if (o.t === 'addr' && !writable(o, finalCustomer(w, r.cid))) return;
      if (!force && !eq(comparable(r), comparable(o.expect))) { no(o, 'different', true, { current: publicRow(o.t, r) }); return; }
      if (o.t === 'addr') dropOldPoint(r.cid);
      events.push({ t: o.t, id: o.id, del: clone(r) });
      w[o.t][o.id] = goneRow(r);
    }

    function applyMerge(o, r) {
      if (r && r.status === MERGED) {
        if (finalCustomer(w, o.id) !== finalCustomer(w, o.into)) no(o, 'merged', false, { current: publicRow('cust', r) });
        return; // 같은 곳으로 이미 합쳐졌습니다.
      }
      var to = finalCustomer(w, o.into);
      if (!r || r.status === PURGED) { no(o, 'no-customer', false, { cid: o.id, current: custNow(o.id) }); return; }
      if (to === o.id) { no(o, 'merged', false, { cid: o.into, current: custNow(o.into) }); return; }
      if (!writable(o, o.id) || !writable(o, to)) return;
      if (!force && !eq(comparable(r), comparable(o.expect))) { no(o, 'different', true, { current: publicRow('cust', r) }); return; }
      ['addr', 'log'].forEach(function (z) {
        entries(w[z]).forEach(function (e) {
          if (e.row.gone || e.row.cid !== o.id) return;
          change(z, e.id, 'cid', to, force);
          if (z === 'addr') e.row.order = 1000000 + (e.row.order || 0); // 합쳐진 고객사의 주소 뒤에 둡니다.
        });
      });
      events.push({ t: 'cust', id: o.id, merge: to, prev: clone(r) });
      r.status = MERGED; r.into = to;
    }

    function applyPurge(o, r) {
      if (!r || r.status === PURGED) return;
      if (r.status !== TRASH) { no(o, 'not-in-trash', false, { current: publicRow('cust', r) }); return; }
      if (!force && seenNow['#' + o.id] !== o.seen) { no(o, 'different', true, { current: publicRow('cust', r) }); return; }
      var ids = {}, kids = [];
      Object.keys(w.cust).forEach(function (c) { if (c === o.id || (w.cust[c].status === MERGED && finalCustomer(w, c) === o.id)) ids['#' + c] = c; });
      ['addr', 'log'].forEach(function (z) {
        entries(w[z]).forEach(function (e) {
          if (!own(ids, '#' + e.row.cid)) return;
          if (!e.row.gone) kids.push(e.id);
          w[z][e.id] = z === 'addr' ? goneRow(e.row) : { gone: true };
          if (options.purged) options.purged[z].push(e.id);
        });
      });
      Object.keys(ids).forEach(function (k) {
        w.cust[ids[k]] = { status: PURGED };
        if (options.purged) options.purged.cust.push(ids[k]);
      });
      events.push({ t: 'cust', id: o.id, purge: kids });
    }
  }
  function goneRow(r) { return r.cid ? { gone: true, cid: r.cid } : { gone: true }; }
  // 충돌 응답에 싣는 서버의 현재 값입니다.
  function publicRow(table, row) {
    var r = clone(row);
    Object.keys(SERVER_FIELDS).forEach(function (f) { delete r[f]; });
    return r;
  }

  // ── 요청 하나 처리 ─────────────────────────────────────────────────────────
  // 변경 전체를 표의 사본에 적용합니다. 충돌이 하나라도 있으면 conflicts 에 담으며, 부르는 쪽은 아무것도 저장하지 않습니다.
  //   context = { email, now } 기록 계정과 시각
  function applyRequest(tables, ops, context) {
    var groups = buildGroups(ops), good = [], conflicts = [], w, notices, purged;
    function reset() { w = clone(tables); notices = []; purged = { cust: [], addr: [], log: [] }; }
    function run(g) { return applyGroup(w, g.ops, { notices: notices, purged: purged }); }
    reset();
    groups.forEach(function (g) {
      var bad = run(g);
      if (!bad.length) { good.push(g); return; }
      conflicts.push({ ops: g.index, customers: g.customers, items: bad });
      // 어긋난 묶음이 남긴 일부 변경이 다음 묶음의 판정에 섞이지 않게 처음부터 다시 적용합니다.
      reset(); good.forEach(run);
    });
    tidy(tables, w, notices);
    stampRows(tables, w, context || {});
    return { tables: w, conflicts: conflicts, notices: notices, purged: purged };
  }

  // 요청을 적용한 뒤 서버가 맞추는 것: 없어진 분류와 폴더, 이동 경로 10건, 순서 번호
  function tidy(before, w, notices) {
    function wasLive(z, id) { return isLiveRow(before[z], id); }
    Object.keys(w.cust).forEach(function (id) {
      var c = w.cust[id], b = own(before.cust, id);
      if (c.status !== LIVE) return;
      [['cat', 'category', 'category-missing', UNCATEGORIZED_ID], ['folder', 'manualFolderId', 'folder-missing', null]].forEach(function (x) {
        var z = x[0], f = x[1], v = c[f];
        if (isEmpty(v) || v === x[3] || isLiveRow(w[z], v)) return;
        // 이번 요청과 관계없이 전부터 어긋나 있던 값은 건드리지 않습니다.
        if (b && b.status === LIVE && eq(b[f], v) && !wasLive(z, v)) return;
        if (x[3] === null) delete c[f]; else c[f] = x[3];
        notices.push({ kind: x[2], t: 'cust', id: id, from: v, to: x[3] });
      });
    });

    var fresh = Object.keys(w.route).filter(function (id) { return isLiveRow(w.route, id) && !wasLive('route', id); });
    if (fresh.length) {
      fresh.forEach(function (id) {
        if (w.route[id].gone) return;
        live(w.route).forEach(function (e) { if (e.id !== id && eq(e.row.label, w.route[id].label)) w.route[e.id] = goneRow(e.row); });
      });
      sortedDesc(live(w.route).map(function (e) { return { id: e.id, savedAt: e.row.savedAt }; }), 'savedAt').slice(ROUTE_LIMIT)
        .forEach(function (e) { w.route[e.id] = goneRow(w.route[e.id]); });
    }

    // 바뀐 묶음만 0 부터 다시 매깁니다. 화면은 목록의 위치를 순서로 쓰므로 서버의 순서도 빈 번호가 없어야 합니다.
    ['addr', 'cat', 'folder'].forEach(function (z) {
      var touched = {}, any = false, groups = {};
      function key(r) { return '#' + (r.cid || ''); }
      Object.keys(w[z]).forEach(function (id) {
        var a = w[z][id], b = own(before[z], id);
        if (b && b.order === a.order && b.cid === a.cid && !b.gone === !a.gone) return;
        touched[key(a)] = any = true;
        if (b) touched[key(b)] = true;
      });
      if (!any) return;
      live(w[z]).forEach(function (e) { var k = key(e.row); if (touched[k]) (groups[k] = groups[k] || []).push(e); });
      Object.keys(groups).forEach(function (k) { byOrder(groups[k]).forEach(function (e, i) { e.row.order = i; }); });
    });
  }

  // 기록 계정 · 기록 시각 · 수정 시각 · 수정 계정을 채웁니다.
  function stampRows(before, w, context) {
    var touched = {};
    Object.keys(w.log).forEach(function (id) {
      var r = w.log[id];
      if (!r.gone && !own(before.log, id)) { put(r, 'by', context.email); put(r, 'at', context.now); }
    });
    ['cust', 'addr'].forEach(function (z) {
      Object.keys(w[z]).forEach(function (id) {
        var b = own(before[z], id);
        if (b && stable(b) === stable(w[z][id])) return;
        touched['#' + (z === 'cust' ? id : w[z][id].cid)] = true;
        if (z === 'addr' && b) touched['#' + b.cid] = true;
      });
    });
    Object.keys(w.cust).forEach(function (id) {
      if (touched['#' + id]) { put(w.cust[id], 'updatedAt', context.now); put(w.cust[id], 'updatedBy', context.email); }
    });
  }

  // ── 요청 내용 확인 ─────────────────────────────────────────────────────────
  // 서버가 받은 변경 목록이 정해진 모양인지 봅니다. 다시 보내도 결과가 같은 잘못이므로, 어긋나면 그 까닭을 돌려줍니다.
  function checkOps(ops) {
    if (!Array.isArray(ops)) return 'ops';
    for (var i = 0; i < ops.length; i++) { var e = checkOp(ops[i]); if (e) return i + ':' + e; }
    return null;
  }
  function plain(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function checkOp(o) {
    if (!plain(o)) return 'op';
    if (TABLES.indexOf(o.t) === -1) return 'table';
    if (!validId(o.id)) return 'id';
    if (o.cid !== undefined && !validId(o.cid)) return 'cid';
    function field(f) { return FIELDS[o.t].indexOf(f) !== -1 || (TABS[o.t].extra && isExtra(f)); }
    function value(f, v) {
      if (isEmpty(v)) return f !== 'cid' && f !== 'status';
      if (f === 'status') return v === LIVE || v === TRASH;
      if (f === 'cid') return validId(v);
      if (NUMBER_FIELDS[f]) return typeof v === 'number' && isFinite(v);
      if (JSON_FIELDS[f] || isExtra(f)) return true;
      return typeof v === 'string';
    }
    var f, names;
    if (o.k === 'add') {
      if (!plain(o.row)) return 'row';
      names = Object.keys(o.row);
      for (var i = 0; i < names.length; i++) {
        f = names[i];
        if (!field(f)) return 'field ' + f;
        if (!value(f, o.row[f])) return 'value ' + f;
      }
      if ((o.t === 'addr' || o.t === 'log') && !validId(o.row.cid)) return 'row cid';
      return null;
    }
    if (o.k === 'set') {
      if (o.t === 'route' || !plain(o.set) || !Object.keys(o.set).length) return 'set';
      names = Object.keys(o.set);
      for (var j = 0; j < names.length; j++) {
        f = names[j];
        if (!field(f)) return 'field ' + f;
        if (!Array.isArray(o.set[f]) || o.set[f].length !== 2 || !value(f, o.set[f][1])) return 'value ' + f;
      }
      if (!o.set.lat !== !o.set.lng) return 'point';
      if (o.set.cid && !validId(o.set.cid[0])) return 'value cid';
      return null;
    }
    if (o.k === 'del') return o.t !== 'cust' && o.t !== 'log' && plain(o.expect) ? null : 'del';
    if (o.k === 'merge') return o.t === 'cust' && validId(o.into) && o.into !== o.id && plain(o.expect) ? null : 'merge';
    if (o.k === 'purge') return o.t === 'cust' && typeof o.seen === 'string' ? null : 'purge';
    return 'kind';
  }

  return {
    LIVE: LIVE, TRASH: TRASH, MERGED: MERGED, PURGED: PURGED, DELETED: DELETED,
    UNCATEGORIZED_ID: UNCATEGORIZED_ID, CELL_LIMIT: CELL_LIMIT, ROUTE_LIMIT: ROUTE_LIMIT,
    TABLES: TABLES, TABS: TABS,
    emptyTables: emptyTables, clone: clone, eq: eq, isEmpty: isEmpty, validId: validId, shortHash: shortHash, logIds: logIds,
    flatten: flatten, assemble: assemble, representativePoint: representativePoint,
    toCells: toCells, fromCells: fromCells,
    diff: diff, buildGroups: buildGroups, applyGroup: applyGroup, applyRequest: applyRequest,
    checkOps: checkOps, contentDigest: contentDigest, finalCustomer: finalCustomer
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StorageRules;
