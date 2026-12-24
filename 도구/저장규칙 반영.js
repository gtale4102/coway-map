/**
 * 저장 규칙 반영 - 원본 `저장규칙.js` 를 서버 코드와 화면 코드의 표시 구간에 넣습니다.
 *
 *   node "도구/저장규칙 반영.js"        원본을 대상 파일에 넣습니다.
 *   node "도구/저장규칙 반영.js" 확인   파일을 고치지 않고 원본과 구간이 같은지만 판정합니다(다르면 종료 코드 1).
 *
 * 규칙 버전은 원본 내용의 해시로 만듭니다. 줄 끝(CRLF · LF)이 달라도 같은 버전이 나오도록 CR 을 빼고 계산합니다.
 * 대상은 서버(apps-script\Code.js)와 화면(index.html)입니다. 더할 때는 TARGETS 에 한 줄을 더하고, 그 파일에 같은 표시 두 줄을 넣습니다.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SOURCE = '저장규칙.js';
const TARGETS = [
  { file: 'apps-script/Code.js', name: '서버' },
  { file: 'index.html', name: '화면' }
];
const BEGIN = '// ==== 저장 규칙 시작 - `도구\\저장규칙 반영.js` 가 넣는 구간입니다. 고칠 때는 저장규칙.js 를 고친 뒤 다시 반영합니다 ====';
const END = '// ==== 저장 규칙 끝 ====';

const withoutCr = text => text.replace(/\r/g, '');
const normalized = text => withoutCr(text).replace(/^\uFEFF/, '').replace(/\n*$/, '\n');
const ruleVersion = source => crypto.createHash('sha256').update(normalized(source), 'utf8').digest('hex').slice(0, 16);
const block = source => "var STORAGE_RULE_VERSION = '" + ruleVersion(source) + "';\n" + normalized(source);

// 표시 구간의 위치를 찾습니다. 표시가 하나씩이 아니면 어디를 바꿀지 정할 수 없으므로 중단합니다.
function locate(text, label) {
  const begin = text.split(BEGIN).length - 1, end = text.split(END).length - 1;
  if (begin !== 1 || end !== 1) throw new Error(label + ' 의 표시 구간이 하나가 아닙니다(시작 ' + begin + ' · 끝 ' + end + ')');
  const from = text.indexOf('\n', text.indexOf(BEGIN)) + 1, to = text.indexOf(END);
  if (from === 0 || to < from) throw new Error(label + ' 의 표시 순서가 어긋났습니다');
  return { from, to };
}
function embedded(text, label) {
  const lf = withoutCr(text), at = locate(lf, label);
  return lf.slice(at.from, at.to);
}
function reflect(text, source, label) {
  const crlf = /\r\n/.test(text), lf = withoutCr(text), at = locate(lf, label);
  const out = lf.slice(0, at.from) + block(source) + lf.slice(at.to);
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

function main(mode) {
  if (mode && mode !== '확인') { console.log('[중단] 인수는 비우거나 「확인」입니다'); return 2; }
  const source = fs.readFileSync(path.join(ROOT, SOURCE), 'utf8');
  let bad = 0;
  for (const t of TARGETS) {
    const file = path.join(ROOT, t.file), text = fs.readFileSync(file, 'utf8');
    if (mode === '확인') {
      const same = embedded(text, t.file) === block(source);
      if (!same) bad++;
      console.log((same ? '[같음] ' : '[다름] ') + t.name + ' ' + t.file);
    } else {
      const out = reflect(text, source, t.file);
      if (out !== text) fs.writeFileSync(file, out);
      console.log((out !== text ? '[반영] ' : '[변경 없음] ') + t.name + ' ' + t.file);
    }
  }
  console.log('규칙 버전 ' + ruleVersion(source));
  return bad ? 1 : 0;
}

module.exports = { BEGIN, END, TARGETS, ruleVersion, block, embedded, reflect };
if (require.main === module) {
  try { process.exitCode = main(process.argv[2]); } catch (e) { console.log('[중단] ' + e.message); process.exitCode = 1; }
}
