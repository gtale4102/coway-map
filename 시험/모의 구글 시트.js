/**
 * 모의 구글 시트 - 실제 서버 코드(apps-script\Code.js)를 Node 에서 불러 doPost 로 부르기 위한 모의 환경입니다.
 *
 * 흉내 내는 동작
 *  - 구글 시트 API 의 일괄 처리는 전부 반영되거나 전부 반영되지 않습니다.
 *  - 한 칸이 5만 자를 넘으면 400 오류로 거부합니다.
 *  - SpreadsheetApp 으로 한 번 읽은 칸은, 그 뒤 다른 방법으로 바뀌어도 flush 전까지 이전 값이 나옵니다.
 *  - SpreadsheetApp 으로 쓴 값은 flush 하거나 실행이 끝나야 시트에 들어갑니다.
 * 고객 정보와 시험용 서버의 주소 · 번호 · 키는 넣지 않습니다.
 */
'use strict';
const vm = require('vm');
const crypto = require('crypto');

const CELL_LIMIT = 50000;
const CLIENT_ID = '110059101361-123fl3hr468polbh9thlud980jrv1vbo.apps.googleusercontent.com';
const KILL = { killed: true };
const scripts = new Map();

function apiError(code, message) {
  const e = new Error('다음 오류로 인해 sheets.spreadsheets API를 호출하지 못했습니다. ' + message);
  e.name = 'GoogleJsonResponseException';
  e.details = { code, message };
  return e;
}
const empty = v => v === undefined || v === null || v === '';

// 시트 묶음. 행 배열은 바꾸지 않고 새로 만들어 갈아 끼웁니다(먼저 읽어 둔 값이 이전 값으로 남게 하기 위함입니다).
class Book {
  constructor() { this.sheets = [{ id: 0, title: '시트1', rows: [], rowCount: 1000, colCount: 26, frozen: 0, warningOnly: false }]; }
  sheet(title) { return this.sheets.find(s => s.title === title); }
  values(title) { const s = this.sheet(title); return s ? s.rows.map(r => r.slice()) : null; }
  setCell(title, row, col, value) { const s = this.sheet(title); s.rows = s.rows.slice(); const r = (s.rows[row] || []).slice(); while (r.length < col) r.push(''); r[col] = value; while (s.rows.length < row) s.rows.push([]); s.rows[row] = r; }
  snapshot() { return JSON.stringify(this.sheets.map(s => [s.title, trim(s.rows)])); }
}
function trimRow(row) { let n = row.length; while (n > 0 && empty(row[n - 1])) n--; return Array.from({ length: n }, (_, i) => empty(row[i]) ? '' : row[i]); }
function trim(rows) { const out = Array.from(rows, r => trimRow(r || [])); while (out.length && !out[out.length - 1].length) out.pop(); return out; }

function applyBatch(book, requests) {
  const work = book.sheets.map(s => Object.assign({}, s, { rows: s.rows.slice() })), fresh = new Set();
  const find = id => { const s = work.find(x => x.id === (id || 0)); if (!s) throw apiError(400, 'Invalid requests: No grid with id: ' + id); return s; };
  for (const q of requests) {
    const kind = Object.keys(q)[0], a = q[kind];
    if (kind === 'addSheet') {
      const p = a.properties;
      if (work.some(s => s.title === p.title || s.id === p.sheetId)) throw apiError(400, 'Invalid requests: 이름이나 번호가 이미 있는 시트입니다.');
      work.push({ id: p.sheetId, title: p.title, rows: [], rowCount: p.gridProperties.rowCount, colCount: p.gridProperties.columnCount, frozen: p.gridProperties.frozenRowCount || 0, warningOnly: false });
    } else if (kind === 'duplicateSheet') {
      const from = find(a.sourceSheetId);
      if (work.some(s => s.title === a.newSheetName)) throw apiError(400, 'Invalid requests: 이름이 이미 있는 시트입니다.');
      work.push(Object.assign({}, from, { id: 1 + Math.max(...work.map(s => s.id)), title: a.newSheetName, rows: from.rows.map(r => (r || []).slice()) }));
    } else if (kind === 'deleteSheet') { const s = find(a.sheetId); work.splice(work.indexOf(s), 1); }
    else if (kind === 'addProtectedRange') find(a.protectedRange.range.sheetId).warningOnly = a.protectedRange.warningOnly === true;
    else if (kind === 'appendDimension') find(a.sheetId).rowCount += a.length;
    else if (kind === 'deleteDimension') {
      const s = find(a.range.sheetId), n = a.range.endIndex - a.range.startIndex;
      if (a.range.endIndex > s.rowCount) throw apiError(400, 'Invalid requests: exceeds grid limits.');
      if (s.rowCount - n <= s.frozen) throw apiError(400, 'Invalid requests: 고정되지 않은 행을 모두 삭제할 수 없습니다.');
      s.rows.splice(a.range.startIndex, n); s.rowCount -= n;
    } else if (kind === 'updateCells') {
      const s = find(a.start.sheetId);
      if (a.fields !== 'userEnteredValue') throw apiError(400, 'Invalid requests: fields');
      a.rows.forEach((row, i) => {
        const at = a.start.rowIndex + i, key = s.id + ':' + at;
        if (at >= s.rowCount) throw apiError(400, 'Invalid requests[0].updateCells: GridCoordinate.rowIndex[' + at + '] is after last row in grid[' + (s.rowCount - 1) + ']');
        if (a.start.columnIndex + row.values.length > s.colCount) throw apiError(400, 'Invalid requests[0].updateCells: Attempting to write column: ' + s.colCount + ', beyond the last requested column of: ' + (s.colCount - 1));
        while (s.rows.length <= at) s.rows.push([]);
        if (!fresh.has(key)) { s.rows[at] = (s.rows[at] || []).slice(); fresh.add(key); }
        row.values.forEach((cell, j) => {
          const v = cell.userEnteredValue, col = a.start.columnIndex + j;
          const value = !v ? '' : v.stringValue !== undefined ? v.stringValue : v.numberValue;
          if (typeof value === 'string' && value.length > CELL_LIMIT) throw apiError(400, 'Invalid requests[0].updateCells: 하나에 셀에 허용되는 최대 문자수 50000개를 초과해서 입력했습니다.');
          while (s.rows[at].length < col) s.rows[at].push('');
          s.rows[at][col] = value;
        });
      });
    } else throw apiError(400, 'Invalid requests: 모의 환경이 모르는 요청 ' + kind);
  }
  book.sheets = work;
}
function readRange(book, range) {
  const m = /^'(.+)'(?:!(.+))?$/.exec(range), s = m && book.sheet(m[1]);
  if (!s) throw apiError(400, 'Unable to parse range: ' + range);
  let r0 = 0, r1 = s.rowCount - 1, c0 = 0, c1 = s.colCount - 1;
  if (m[2]) {
    const col = x => [...x].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const part = m[2].split(':').map(x => /^([A-Z]*)(\d*)$/.exec(x));
    if (part[0][1]) c0 = col(part[0][1]);
    if (part[0][2]) r0 = +part[0][2] - 1;
    if (part[1][1]) c1 = Math.min(col(part[1][1]), c1);
    if (part[1][2]) r1 = Math.min(+part[1][2] - 1, r1);
    if (r0 >= s.rowCount || c0 >= s.colCount) throw apiError(400, "Range ('" + range + "') exceeds grid limits.");
  }
  const out = trim(s.rows.slice(r0, r1 + 1).map(r => (r || []).slice(c0, c1 + 1)));
  return out.length ? { range, values: out } : { range };
}

class Server {
  // code 서버 코드 글자 · name 오류 위치에 표시할 이름
  constructor(code, options = {}) {
    this.book = options.book || new Book();
    this.properties = Object.assign({ ALLOWED_EMAILS: 'user1@example.com, user2@example.com' }, options.properties);
    this.cache = new Map();
    this.hooks = {};           // 실행 도중의 일을 흉내 낼 때 씁니다
    this.lockBusy = false; this.locked = false; this.bound = true;
    this.unlockedWrites = 0; this.count = { batch: 0, get: 0 }; this.errors = []; this.logs = [];
    this.session = { dead: false, list: null, rows: new Map(), writes: [] };
    if (!scripts.has(code)) scripts.set(code, new vm.Script(code, { filename: options.name || 'Code.js' }));
    this.context = vm.createContext(this.services());
    scripts.get(code).runInContext(this.context);
  }
  hook(name, ...args) { if (this.hooks[name]) return this.hooks[name](...args); }
  kill() { this.session.dead = true; throw KILL; }

  // 실행 하나. 도중에 멈춘 실행(kill)은 그 뒤 어떤 서비스도 부르지 못하고, flush 하지 않은 값은 사라집니다.
  run(work) {
    const outer = this.session, wasLocked = this.locked;
    this.session = { dead: false, list: null, rows: new Map(), writes: [] };
    try {
      const r = work();
      if (this.session.dead) return KILL;
      this.flush();
      return r;
    } catch (e) {
      if (this.session.dead) return KILL;
      throw e;
    } finally { this.session = outer; this.locked = wasLocked; }
  }
  post(body, email = 'user1@example.com') {
    const full = email ? Object.assign({ idToken: 'token:' + email }, body) : body;
    return this.postRaw(JSON.stringify(full));
  }
  postRaw(contents) {
    const out = this.run(() => this.context.doPost({ postData: { contents } }));
    return out === KILL ? KILL : JSON.parse(out.getContent());
  }
  call(name, ...args) { return this.run(() => this.context[name](...args)); }

  flush() {
    const s = this.session;
    for (const w of s.writes) w();
    s.writes = []; s.list = null; s.rows = new Map();
  }
  // SpreadsheetApp 이 보는 시트. 처음 읽은 값을 flush 까지 그대로 씁니다.
  view(sheet) {
    const s = this.session;
    if (!s.rows.has(sheet.id)) s.rows.set(sheet.id, sheet.rows);
    return s.rows.get(sheet.id);
  }
  sheetObject(sheet) {
    const self = this, live = () => self.book.sheets.find(x => x.id === sheet.id) || sheet;
    const range = (row, col, rows = 1, cols = 1) => ({
      getValues() {
        const v = self.view(live());
        return Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => { const r = v[row - 1 + i] || []; return empty(r[col - 1 + j]) ? '' : r[col - 1 + j]; }));
      },
      getValue() { return this.getValues()[0][0]; },
      setValues(values) {
        values.forEach(r => r.forEach(x => { if (String(x).length > CELL_LIMIT) throw new Error('하나에 셀에 허용되는 최대 문자수 50000개를 초과해서 입력했습니다.'); }));
        if (!self.locked) self.unlockedWrites++;
        const put = rowsIn => { const out = rowsIn.slice(); values.forEach((r, i) => { const at = row - 1 + i; while (out.length <= at) out.push([]); const c = out[at].slice(); r.forEach((x, j) => { while (c.length < col - 1 + j) c.push(''); c[col - 1 + j] = x; }); out[at] = c; }); return out; };
        self.session.rows.set(sheet.id, put(self.view(live())));
        self.session.writes.push(() => { const s = live(); s.rows = put(s.rows); });
      }
    });
    return {
      getName: () => live().title, getSheetId: () => sheet.id,
      getLastRow: () => trim(self.view(live())).length,
      getRange: guard(self, range),
      getDataRange: guard(self, () => { self.hook('sheetRead', live().title); const v = trim(self.view(live())); return range(1, 1, Math.max(v.length, 1), Math.max(1, ...v.map(r => r.length))); })
    };
  }
  services() {
    const self = this, g = f => guard(self, f);
    const spreadsheet = {
      getId: () => 'mock-spreadsheet',
      getSheets: g(() => { const s = self.session; if (!s.list) s.list = self.book.sheets.slice(); return s.list.map(x => self.sheetObject(x)); }),
      getSheetByName: g(title => { const s = self.session; if (!s.list) s.list = self.book.sheets.slice(); const x = s.list.find(y => y.title === title); return x ? self.sheetObject(x) : null; }),
      insertSheet: g(title => { const x = { id: 1 + Math.max(...self.book.sheets.map(s => s.id)), title, rows: [], rowCount: 1000, colCount: 26, frozen: 0, warningOnly: false }; self.book.sheets = self.book.sheets.concat([x]); self.session.list = null; return self.sheetObject(x); })
    };
    const text = s => ({ setMimeType() { return this; }, getContent: () => s });
    return {
      console: { error: m => { self.errors.push(String(m)); }, log: m => { self.logs.push(String(m)); }, warn() {} },
      SpreadsheetApp: { getActiveSpreadsheet: g(() => self.bound ? spreadsheet : null), flush: g(() => self.flush()) },
      Sheets: { Spreadsheets: {
        get: g(() => { self.count.get++; self.hook('apiRead', 'get'); return { sheets: self.book.sheets.map(s => ({ properties: Object.assign({ title: s.title, gridProperties: { rowCount: s.rowCount, columnCount: s.colCount } }, s.id ? { sheetId: s.id } : {}) })) }; }),
        batchUpdate: g((resource, id) => {
          if (id !== 'mock-spreadsheet') throw apiError(404, 'Requested entity was not found.');
          self.count.batch++;
          if (!self.locked) self.unlockedWrites++;
          self.hook('beforeBatch', self.count.batch, resource.requests);
          applyBatch(self.book, JSON.parse(JSON.stringify(resource.requests)));
          self.hook('afterBatch', self.count.batch);
          return { replies: [] };
        }),
        Values: { batchGet: g((id, q) => { self.count.get++; self.hook('apiRead', 'batchGet', q.ranges); const out = { valueRanges: Array.from(q.ranges, r => readRange(self.book, r)) }; self.hook('apiDone', 'batchGet', q.ranges, out); return out; }) }
      } },
      LockService: { getScriptLock: () => ({
        tryLock: g(() => { self.hook('tryLock'); if (self.lockBusy) return false; self.locked = true; return true; }),
        releaseLock: g(() => { self.locked = false; })
      }) },
      PropertiesService: { getScriptProperties: g(() => ({
        getProperty: g(k => Object.prototype.hasOwnProperty.call(self.properties, k) ? self.properties[k] : null),
        setProperty: g((k, v) => { self.hook('setProperty', k); self.properties[k] = String(v); }),
        deleteProperty: g(k => { self.hook('deleteProperty', k); delete self.properties[k]; })
      })) },
      CacheService: { getScriptCache: () => ({ get: g(k => self.cache.has(k) ? self.cache.get(k) : null), put: g((k, v) => { self.cache.set(k, v); }) }) },
      Utilities: {
        base64Encode: b => Buffer.from(b).toString('base64'),
        computeDigest: (_, s) => crypto.createHash('sha256').update(s, 'utf8').digest(),
        DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
        getUuid: () => crypto.randomUUID(), sleep: g(() => { self.hook('sleep'); })
      },
      // 길찾기의 응답은 naviReply 를 정한 시험에서만 답합니다. (요청, 순서) → { code, body }
      UrlFetchApp: { fetchAll: g(list => list.map((q, i) => { const r = self.naviReply(q, i); return { getResponseCode: () => r.code, getContentText: () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }; })), fetch: g(url => {
        const token = decodeURIComponent(url.split('id_token=')[1] || ''), m = /^token:(.+)$/.exec(token);
        return { getResponseCode: () => m ? 200 : 400, getContentText: () => JSON.stringify(m ? { aud: CLIENT_ID, iss: 'accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600), email: m[1], email_verified: 'true' } : {}) };
      }) },
      ContentService: { createTextOutput: text, MimeType: { JSON: 'json' } }
    };
  }
}
function guard(server, f) { return (...args) => { if (server.session.dead) throw KILL; return f(...args); }; }

module.exports = { Server, Book, KILL, apiError, trim };
