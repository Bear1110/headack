// headack 自己的顏色組合（共用的文字／底色組合在 test/contrast.test.mjs）：
// 疼痛程度色階的數字、熊熊按鈕、提醒條、快速問答（固定深色）。淺色 :root、深色 :root[data-theme="dark"] 都要 ≥ 4.5:1。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../css/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// @media print 裡的 :root 不算（紙上另外處理）
const css = (read('style.css') + '\n' + read('site.css')).replace(/@media print\s*\{[\s\S]*?\n\}/g, '');
const blocks = (sel) => [...css.matchAll(new RegExp(`(?:^|[}\\s])${sel.replace(/[[\]"=]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('\n');
const tokens = (src) => {
  const out = {};
  for (const [, k, v] of src.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}\b|var\(--[\w-]+\))/gi)) out[k] = v;
  return out;
};
const light = tokens(blocks(':root'));
const dark = { ...light, ...tokens(blocks(':root[data-theme="dark"]')) };

const resolve = (theme, name, seen = []) => {
  const v = theme[name];
  assert.ok(v, `找不到 --${name}`);
  assert.ok(!seen.includes(name), `--${name} 繞圈`);
  const ref = v.match(/^var\(--([\w-]+)\)$/);
  return ref ? resolve(theme, ref[1], [...seen, name]) : v;
};
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const PAIRS = [
  ['bear-text', 'bear-bg'], // 首頁「頭痛開始了」
  ['yellow-ink', 'yellow-bg'], // 提醒條
  ['bg-primary', 'text-muted'], // 未記錄程度的日曆格子
  ['qf-text', 'qf-bg'], ['qf-text', 'qf-surface'], ['qf-muted', 'qf-bg'], ['qf-accent-text', 'qf-accent'], ['qf-warn-text', 'qf-warn-bg'],
];

for (const [name, theme] of [['淺色', light], ['深色', dark]]) {
  test(`${name}主題：headack 自己的組合都 ≥ 4.5:1`, () => {
    const fails = PAIRS.map(([fg, bg]) => [fg, bg, ratio(resolve(theme, fg), resolve(theme, bg))])
      .filter(([, , r]) => !(r >= 4.5)).map(([fg, bg, r]) => `--${fg} 在 --${bg} 上只有 ${r.toFixed(2)}:1`);
    assert.deepEqual(fails, []);
  });
}

test('疼痛程度色階：每一級的數字都 ≥ 4.5:1（每一級的底色、字色寫在 .iN）', () => {
  const fails = [];
  for (let n = 0; n <= 10; n++) {
    const rule = css.match(new RegExp(`\\.i${n}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    const bg = rule.match(/--lvl-bg:\s*var\(--([\w-]+)\)/)?.[1];
    const fg = rule.match(/--lvl-fg:\s*var\(--([\w-]+)\)/)?.[1];
    assert.ok(bg && fg, `.i${n} 要寫 --lvl-bg 和 --lvl-fg`);
    const r = ratio(resolve(light, fg), resolve(light, bg));
    if (r < 4.5) fails.push(`i${n}: ${r.toFixed(2)}`);
  }
  assert.deepEqual(fails, []);
});
