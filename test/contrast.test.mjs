// 讀 css/styles.css 的顏色 token（淺色 :root、深色 :root[data-theme="dark"]），
// 檢查實際會疊在一起的文字／背景組合都達到 WCAG AA（一般文字 4.5:1）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');

function block(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `找不到 ${selector}`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
}

const light = block(':root');
const dark = { ...light, ...block(':root[data-theme="dark"]') };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// [文字, 背景]：畫面上真的會這樣疊的組合
const PAIRS = [
  ['text', 'bg'], ['text', 'surface'], ['text', 'raised'], // text on surface 也是 7 分以上日曆框跟卡片的對比
  ['text-secondary', 'surface'], ['text-secondary', 'bg'],
  ['muted', 'bg'], ['muted', 'surface'], ['muted', 'raised'],
  ['text-secondary', 'raised'], // 表頭
  ['bg', 'muted'], // 未記錄程度的日曆格子
  ['primary', 'bg'], ['primary', 'surface'], ['primary', 'raised'], // 連結、ghost 按鈕文字
  ['primary-text', 'primary'], // 主要按鈕
  ['warning-text', 'warning-bg'], ['warning-text', 'surface'],
  ['danger', 'surface'], ['danger', 'bg'],
  ['good', 'surface'],
  ['bear-text', 'bear-bg'],
];

for (const [name, theme] of [['淺色', light], ['深色', dark]]) {
  test(`${name}主題：文字對比都 ≥ 4.5:1`, () => {
    const fails = PAIRS
      .map(([fg, bg]) => [fg, bg, contrast(theme[fg], theme[bg])])
      .filter(([, , ratio]) => !(ratio >= 4.5))
      .map(([fg, bg, ratio]) => `${fg} ${theme[fg]} on ${bg} ${theme[bg]} = ${ratio.toFixed(2)}`);
    assert.deepEqual(fails, []);
  });
}

test('對比公式本身：黑白 21:1、同色 1:1', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contrast('#777777', '#777777'), 1);
});

// 疼痛程度色階 hsl(120 - 程度×12, 65%, L)：L 與文字色依 CSS 裡的 --lvl-l / --lvl-fg
function hslHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}
test('疼痛程度色階：每一級的數字都 ≥ 4.5:1', () => {
  const baseL = Number(css.match(/65% var\(--lvl-l, (\d+)%\)/)[1]);
  const levelVars = (n) => {
    const rules = [...css.matchAll(/^([^{}\n]*\.i\d+[^{}\n]*)\{([^}]*--lvl-(?:fg|l)[^}]*)\}/gm)]
      .filter((m) => m[1].split(',').map((x) => x.trim()).includes(`.i${n}`));
    const get = (key) => rules.map((m) => m[2].match(new RegExp(`--lvl-${key}:\\s*([^;]+);`))?.[1]).find(Boolean);
    return { l: Number((get('l') ?? `${baseL}%`).replace('%', '')), fg: get('fg') };
  };
  const fails = [];
  for (let n = 0; n <= 10; n++) {
    const { l, fg } = levelVars(n);
    assert.ok(fg, `.i${n} 沒有設定 --lvl-fg`);
    const ratio = contrast(fg === '#fff' ? '#ffffff' : fg, hslHex(120 - n * 12, 65, l));
    if (ratio < 4.5) fails.push(`i${n}: ${fg} on L${l}% = ${ratio.toFixed(2)}`);
  }
  assert.deepEqual(fails, []);
});
