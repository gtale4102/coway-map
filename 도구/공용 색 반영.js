/**
 * 공용 색 반영 - 공용 색 값을 화면(index.html)의 표시 구간과 앱 설치 정보(manifest.json)에 넣습니다. 브라우저는 공용 파일을 읽지 못하므로
 * 값을 만들어 넣습니다. 표시 구간 밖에서는 화면의 첫머리에 있는 주소창 색(theme-color)만 바꿉니다.
 *
 *   node "도구/공용 색 반영.js"        공용 값을 두 파일에 넣습니다.
 *   node "도구/공용 색 반영.js" 확인   파일을 고치지 않고 두 파일이 공용 값과 같은지만 판정합니다(다르면 종료 코드 1).
 *
 * 색의 원본은 공용 라이브러리의 design-tokens.json 과 화면스타일.py 입니다. 여기에는 어느 색을 쓰는지만 적습니다.
 * 공용에 없는 색(지도 분류 색 · 길찾기 구간 색 · 어두운 화면의 위험 색 등)은 넣지 않습니다. 그 값은 index.html 에 직접 둡니다.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const TARGET = path.join(__dirname, '..', 'index.html'), MANIFEST = path.join(__dirname, '..', 'manifest.json');
const SHARED = path.join(__dirname, '..', '..', '공용 라이브러리', 'coway_common');
const NOTE = ' - `도구\\공용 색 반영.js` 가 넣는 구간입니다. 고칠 때는 공용 파일을 고친 뒤 다시 반영합니다 ====';

// t 는 design-tokens.json 의 colors 아래 경로, s 는 화면스타일.py 의 이름, a 는 투명도, shadow 는 design-tokens.json 의 그림자입니다.
const t = (name, a) => ({ t: name, a }), s = name => ({ s: name }), shadow = name => ({ shadow: name });
const LIGHT = {
  '--bg': t('background/white'), '--surface': t('background/white'), '--surface2': t('background/section'), '--border': s('폼테두리'), '--line': s('구분선'),
  '--primary': t('cta/default'), '--accent': t('text/link'), '--sel': s('알림바탕'), '--text': t('text/primary'), '--text2': t('text/secondary'), '--text3': t('text/caption'),
  '--danger': s('경고색'), '--danger-bg': s('경고바탕'), '--off': t('button/disabledBg'), '--brand': t('brand/primary'),
  '--on-primary': t('button/primaryText'), '--soft': t('muted/tone2'), '--shadow': shadow('components/card/boxShadow'),
  // 지도 위의 표시와 스위치처럼 테마와 관계없이 같은 색입니다. 어둡게에서 다시 정하지 않습니다.
  '--white': t('background/white'), '--ink': t('text/primary'), '--ink-line': t('text/primary', 0.35), '--label-bg': t('background/white', 0.96), '--primary-ring': t('cta/default', 0.3)
};
const DARK = {
  '--bg': t('button/darkBg'), '--surface': t('button/darkBg'), '--surface2': t('muted/tone1', 0.1), '--border': t('text/secondary'), '--line': t('text/secondary'),
  '--accent': t('text/linkAlt'), '--sel': t('cta/default', 0.2), '--text': t('button/darkText'), '--text2': t('muted/tone1'), '--text3': t('muted/tone1'), '--off': t('text/secondary')
};
// 지도에 그리는 도형 · 인쇄용 파일 · 엑셀처럼 CSS 변수를 쓸 수 없는 곳의 색입니다. 테마와 관계없이 같습니다.
const SCRIPT = {
  white: t('background/white'), ink: t('text/primary'), caption: t('text/caption'), section: t('background/section'), line: s('구분선'),
  primary: t('cta/default'), onPrimary: t('button/primaryText'), link: t('text/link'), notice: s('알림바탕'), plain: s('중립바탕')
};
const css = map => value => Object.keys(map).map(k => '    ' + k + ': ' + value(map[k]) + ';\n').join('');
const BLOCKS = [
  { name: '주소창', open: '// ', close: '', lines: value => "const BAR_COLORS = { light: '" + value(LIGHT['--bg']) + "', dark: '" + value(DARK['--bg']) + "' };\n" },
  { name: '지도와 내보내기', open: '// ', close: '', lines: value => 'const SHARED_COLORS = {\n' + Object.keys(SCRIPT).map(k => '  ' + k + ": '" + value(SCRIPT[k]) + "'").join(',\n') + '\n};\n' },
  { name: '밝게', open: '    /* ', close: ' */', lines: css(LIGHT) },
  { name: '어둡게', open: '    /* ', close: ' */', lines: css(DARK) }
];

function reader() {
  const tokens = JSON.parse(fs.readFileSync(path.join(SHARED, 'design_tokens', 'design-tokens.json'), 'utf8').replace(/^\uFEFF/, '')), colors = tokens.colors;
  const style = fs.readFileSync(path.join(SHARED, '화면스타일.py'), 'utf8').replace(/\r/g, '');
  return ref => {
    let v;
    if (ref.shadow) {
      v = ref.shadow.split('/').reduce((o, k) => o && o[k], tokens);
      if (!/^(0|\d+px)( (0|\d+px)){2,3} rgba\([\d., ]+\)$/.test(v || '')) throw new Error('공용 그림자를 읽지 못했습니다: ' + ref.shadow);
      return v;
    }
    if (ref.t) v = ref.t.split('/').reduce((o, k) => o && o[k], colors);
    else { const found = style.split('\n').filter(l => l.startsWith(ref.s + ' = ')); v = found.length === 1 ? (/^[^=]+= "([^"]*)"/.exec(found[0]) || [])[1] : null; }
    if (!/^#[0-9A-Fa-f]{6}$/.test(v || '')) throw new Error('공용 색을 읽지 못했습니다: ' + (ref.t || ref.s));
    v = v.toUpperCase();
    return ref.a === undefined ? v : 'rgba(' + [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16)).join(',') + ',' + ref.a + ')';
  };
}
// 색 하나를 적은 자리를 바꿉니다. 자리가 하나가 아니면 중단합니다.
function put(text, name, pattern, value) {
  if ((text.match(new RegExp(pattern, 'g')) || []).length !== 1) throw new Error('색을 넣을 자리가 하나가 아닙니다: ' + name);
  return text.replace(pattern, (_, head, tail) => head + value + tail);
}
// 앱 설치 정보입니다. 값을 하나만 둘 수 있어 밝게의 바탕색을 씁니다.
function madeManifest(text) {
  const bg = reader()(LIGHT['--bg']);
  return ['background_color', 'theme_color'].reduce((out, k) => put(out, k, new RegExp('("' + k + '": ")[^"]*(")'), bg), text);
}
// 표시가 하나씩이 아니면 어디를 바꿀지 정할 수 없으므로 중단합니다.
function made(page) {
  const value = reader(), text = put(page, 'theme-color', /(<meta name="theme-color" content=")[^"]*(">)/, value(LIGHT['--bg']));
  return BLOCKS.reduce((out, b) => {
    const begin = b.open + '==== 공용 색 시작 (' + b.name + ')' + NOTE + b.close + '\n', end = b.open + '==== 공용 색 끝 (' + b.name + ') ====' + b.close + '\n';
    if (out.split(begin).length !== 2 || out.split(end).length !== 2 || out.indexOf(end) < out.indexOf(begin)) throw new Error('표시 구간이 하나가 아닙니다: ' + b.name);
    return out.slice(0, out.indexOf(begin) + begin.length) + b.lines(value) + out.slice(out.indexOf(end));
  }, text);
}

function main(mode) {
  if (mode && mode !== '확인') { console.log('[중단] 인수는 비우거나 「확인」입니다'); return 2; }
  // 두 파일을 모두 만든 뒤에 씁니다. 한쪽에서 중단하면 다른 쪽도 고치지 않습니다.
  const list = [[TARGET, made, '화면 index.html'], [MANIFEST, madeManifest, '설치 정보 manifest.json']].map(([file, make, name]) => {
    const text = fs.readFileSync(file, 'utf8'), lf = text.replace(/\r/g, ''), out = make(lf);
    return { file, name, crlf: /\r\n/.test(text), out, same: out === lf };
  });
  list.forEach(x => {
    if (mode !== '확인' && !x.same) fs.writeFileSync(x.file, x.crlf ? x.out.replace(/\n/g, '\r\n') : x.out);
    console.log((mode === '확인' ? (x.same ? '[같음]' : '[다름]') : x.same ? '[변경 없음]' : '[반영]') + ' ' + x.name);
  });
  return mode === '확인' && list.some(x => !x.same) ? 1 : 0;
}

module.exports = { made, madeManifest };
if (require.main === module) {
  try { process.exitCode = main(process.argv[2]); } catch (e) { console.log('[중단] ' + e.message); process.exitCode = 1; }
}
