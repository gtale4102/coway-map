/**
 * 공용 색 반영 - 공용 색 값을 화면(index.html)의 표시 구간에 넣습니다. 브라우저는 공용 파일을 읽지 못하므로 값을 만들어 넣습니다.
 *
 *   node "도구/공용 색 반영.js"        공용 값을 화면에 넣습니다.
 *   node "도구/공용 색 반영.js" 확인   파일을 고치지 않고 공용 값과 구간이 같은지만 판정합니다(다르면 종료 코드 1).
 *
 * 색의 원본은 공용 라이브러리의 design-tokens.json 과 화면스타일.py 입니다. 여기에는 어느 색을 쓰는지만 적습니다.
 * 앱에만 있는 색(지도 분류 색 · 어두운 화면의 위험 색 등)은 넣지 않습니다. 그 값은 index.html 에 직접 둡니다.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const TARGET = path.join(__dirname, '..', 'index.html');
const SHARED = path.join(__dirname, '..', '..', '공용 라이브러리', 'coway_common');
const NOTE = ' - `도구\\공용 색 반영.js` 가 넣는 구간입니다. 고칠 때는 공용 파일을 고친 뒤 다시 반영합니다 ====';

// t 는 design-tokens.json 의 colors 아래 경로, s 는 화면스타일.py 의 이름, a 는 투명도입니다.
const t = (name, a) => ({ t: name, a }), s = name => ({ s: name });
const LIGHT = {
  '--bg': t('background/white'), '--surface': t('background/white'), '--surface2': t('background/section'), '--border': s('폼테두리'), '--line': s('구분선'),
  '--primary': t('cta/default'), '--accent': t('text/link'), '--sel': s('알림바탕'), '--text': t('text/primary'), '--text2': t('text/secondary'), '--text3': t('text/caption'),
  '--danger': s('경고색'), '--danger-bg': s('경고바탕'), '--off': t('button/disabledBg'), '--brand': t('brand/primary')
};
const DARK = {
  '--bg': t('button/darkBg'), '--surface': t('button/darkBg'), '--surface2': t('muted/tone1', 0.1), '--border': t('text/secondary'), '--line': t('text/secondary'),
  '--accent': t('text/linkAlt'), '--sel': t('cta/default', 0.2), '--text': t('button/darkText'), '--text2': t('muted/tone1'), '--text3': t('muted/tone1'), '--off': t('text/secondary')
};
const css = map => value => Object.keys(map).map(k => '    ' + k + ': ' + value(map[k]) + ';\n').join('');
const BLOCKS = [
  { name: '주소창', open: '// ', close: '', lines: value => "const BAR_COLORS = { light: '" + value(LIGHT['--bg']) + "', dark: '" + value(DARK['--bg']) + "' };\n" },
  { name: '밝게', open: '    /* ', close: ' */', lines: css(LIGHT) },
  { name: '어둡게', open: '    /* ', close: ' */', lines: css(DARK) }
];

function reader() {
  const colors = JSON.parse(fs.readFileSync(path.join(SHARED, 'design_tokens', 'design-tokens.json'), 'utf8').replace(/^\uFEFF/, '')).colors;
  const style = fs.readFileSync(path.join(SHARED, '화면스타일.py'), 'utf8').replace(/\r/g, '');
  return ref => {
    let v;
    if (ref.t) v = ref.t.split('/').reduce((o, k) => o && o[k], colors);
    else { const found = style.split('\n').filter(l => l.startsWith(ref.s + ' = ')); v = found.length === 1 ? (/^[^=]+= "([^"]*)"/.exec(found[0]) || [])[1] : null; }
    if (!/^#[0-9A-Fa-f]{6}$/.test(v || '')) throw new Error('공용 색을 읽지 못했습니다: ' + (ref.t || ref.s));
    v = v.toUpperCase();
    return ref.a === undefined ? v : 'rgba(' + [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16)).join(',') + ',' + ref.a + ')';
  };
}
// 표시가 하나씩이 아니면 어디를 바꿀지 정할 수 없으므로 중단합니다.
function made(text) {
  const value = reader();
  return BLOCKS.reduce((out, b) => {
    const begin = b.open + '==== 공용 색 시작 (' + b.name + ')' + NOTE + b.close + '\n', end = b.open + '==== 공용 색 끝 (' + b.name + ') ====' + b.close + '\n';
    if (out.split(begin).length !== 2 || out.split(end).length !== 2 || out.indexOf(end) < out.indexOf(begin)) throw new Error('표시 구간이 하나가 아닙니다: ' + b.name);
    return out.slice(0, out.indexOf(begin) + begin.length) + b.lines(value) + out.slice(out.indexOf(end));
  }, text);
}

function main(mode, file) {
  if (mode && mode !== '확인') { console.log('[중단] 인수는 비우거나 「확인」입니다'); return 2; }
  const text = fs.readFileSync(file || TARGET, 'utf8'), lf = text.replace(/\r/g, ''), out = made(lf), same = out === lf;
  if (mode === '확인') { console.log((same ? '[같음]' : '[다름]') + ' 화면 index.html'); return same ? 0 : 1; }
  if (!same) fs.writeFileSync(file || TARGET, /\r\n/.test(text) ? out.replace(/\n/g, '\r\n') : out);
  console.log((same ? '[변경 없음]' : '[반영]') + ' 화면 index.html');
  return 0;
}

module.exports = { made };
if (require.main === module) {
  try { process.exitCode = main(process.argv[2]); } catch (e) { console.log('[중단] ' + e.message); process.exitCode = 1; }
}
