// 設計 token 的文字顏色要過 WCAG AA（一般字 4.5:1）：在卡片、底色、輸入框上都要。換主題色（css/site.css 的 :root）時這裡會擋
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// token 來自 css/style.css（共用）的 :root，再被網站自己的 css（css/site.css 等）的 :root 蓋過。
// 有深色／淺色切換的網站（headack、bpack 的 theme.js）：:root[data-theme="dark"] 這種區塊當成另一個主題，蓋在 :root 上面再檢查一次。
const read = (f) => readFileSync(new URL(`../css/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); // 註解裡的範例色碼不算
const siteCss = readdirSync(new URL('../css/', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.css') && f !== 'style.css').sort();
const sources = ['style.css', ...siteCss].map(read);
/** 選擇器剛好是 sel 的區塊內容（一個檔案裡可以有好幾個） */
const blocks = (css, sel) => [...css.matchAll(new RegExp(`(?:^|[}\\s])${sel.replace(/[[\]"=]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]);
const root = sources.flatMap((css) => blocks(css, ':root')).join('\n');
const THEMES = [...new Set(sources.flatMap((css) => [...css.matchAll(/:root\[data-theme="([\w-]+)"\]\s*\{/g)].map((m) => m[1])))];
const themeRoot = (name) => root + '\n' + sources.flatMap((css) => blocks(css, `:root[data-theme="${name}"]`)).join('\n');

/** 最後一個寫法為準（同一個變數寫兩次的 color-mix 備援、site.css 蓋過的）；var(--別的) 會跟過去 */
const tokenIn = (src) => function token(name, seen = []) {
  const all = [...src.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6}\\b|var\\(--([\\w-]+)\\))`, 'gi'))];
  assert.ok(all.length, `找不到 --${name}（要寫成 #rrggbb 或 var(--別的 token)）`);
  const [, value, ref] = all.at(-1);
  assert.ok(!seen.includes(name), `--${name} 繞圈：${seen.join(' → ')}`);
  return ref ? token(ref, [...seen, name]) : value;
};
const token = tokenIn(root);
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('對比公式本身：黑白 21:1、同色 1:1', () => {
  assert.equal(ratio('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(ratio('#777777', '#777777'), 1);
});

/** [文字, 底色]：畫面上真的會這樣疊的組合 */
const TEXT = ['text-primary', 'text-secondary', 'text-muted', 'text-heading', 'accent', 'green', 'red', 'yellow-ink'];
const PAIRS = [
  ...['bg-card', 'bg-primary', 'bg-input'].flatMap((bg) => TEXT.map((fg) => [fg, bg])),
  ['on-accent', 'accent'], ['on-accent', 'red'], // 實心主色、紅色按鈕
  ['on-accent-fill', 'accent-fill'], ['on-accent-fill', 'accent-fill-hover'], // 選著的按鈕、選到的日期
  ['accent-on-tint', 'accent-tint'], ['accent-on-tint', 'accent-tint-hover'], // 主要按鈕
];
const failures = (tok) => PAIRS.map(([fg, bg]) => [fg, bg, ratio(tok(fg), tok(bg))]).filter(([, , r]) => !(r >= 4.5))
  .map(([fg, bg, r]) => `--${fg} 在 --${bg} 上只有 ${r.toFixed(2)}:1`);

test('文字顏色在卡片、底色、輸入框上，按鈕上的字在按鈕上，都過 4.5:1', () => {
  assert.deepEqual(failures(token), []);
});

for (const theme of THEMES) {
  test(`${theme} 主題（:root[data-theme="${theme}"]）：一樣都過 4.5:1`, () => {
    assert.deepEqual(failures(tokenIn(themeRoot(theme))), []);
  });
}

test('瀏覽器頂部顏色（theme-color）跟頁首或頁面底色一樣，App 開啟畫面（background_color）跟頁面底色一樣', () => {
  // 頁首是 --bg-secondary：頂部跟頁首同色看起來連在一起；跟頁面底色同色也可以
  const [bg, header] = [token('bg-primary'), token('bg-secondary')].map((c) => c.toLowerCase());
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const mf = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  const top = html.match(/name="theme-color" content="(#[0-9a-f]{6})"/i)?.[1].toLowerCase();
  assert.ok([bg, header].includes(top), `index.html theme-color ${top} 要是 --bg-primary ${bg} 或 --bg-secondary ${header}`);
  // 其他頁面（隱私權、使用條款…）也一樣（來源：finance-watcher）
  for (const f of readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html') && f !== 'index.html')) {
    const c = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').match(/name="theme-color" content="(#[0-9a-f]{6})"/i)?.[1].toLowerCase();
    if (c) assert.ok([bg, header].includes(c), `${f} theme-color ${c} 要是 --bg-primary ${bg} 或 --bg-secondary ${header}`);
  }
  assert.equal(mf.theme_color.toLowerCase(), top, 'manifest theme_color 跟 index.html 的 theme-color 一樣');
  assert.equal(mf.background_color.toLowerCase(), bg, 'manifest background_color');
});

test('原生控制項（日期欄位的日曆圖示和彈出的日曆、下拉選單、捲軸）跟著主題：:root 有 color-scheme', () => {
  // 寫在 style.css 或 site.css 的 :root 都可以。拿掉的話日曆圖示會畫成黑色，在深色欄位上看不到（finance-watcher、manman 都踩過）。淺色主題就寫 light
  assert.match(root, /color-scheme:\s*(dark|light)/, ':root 要寫 color-scheme（深色主題寫 dark）');
});

test('顏色只寫在 :root：其他樣式和畫面程式用 var(--token)，不寫死色碼（換主題只改 :root 一處）', () => {
  const base = new URL('../', import.meta.url);
  const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i;
  const blank = (m) => m.replace(/[^\n]/g, ''); // 拿掉但保留行號
  /** 列印（@media print）不跟主題：紙上本來就是白底黑字，不算 */
  const withoutPrint = (src) => {
    for (let at = src.indexOf('@media print'); at >= 0; at = src.indexOf('@media print', at + 1)) {
      let i = src.indexOf('{', at);
      for (let depth = 0; i < src.length; i++) if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break;
      src = src.slice(0, at) + blank(src.slice(at, i + 1)) + src.slice(i + 1);
    }
    return src;
  };
  const files = (dir, ext) => readdirSync(new URL(dir, base), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => `${dir}${f}`);
  for (const f of files('css/', '.css')) {
    const src = withoutPrint(readFileSync(new URL(f, base), 'utf8').replace(/\/\*[\s\S]*?\*\//g, blank).replace(/:root\b[^{]*\{[^}]*\}/g, blank));
    src.split('\n').forEach((line, i) => {
      const value = line.slice(line.lastIndexOf('{') + 1); // 選擇器裡的 #id 不算
      assert.ok(!(value.includes(':') && COLOR.test(value)), `${f}:${i + 1} 寫死了顏色：${line.trim().slice(0, 80)}（放進 :root 當 token）`);
    });
  }
  // 選擇器、網址的 #：$('#fab')、querySelector('#abc')、location.hash === '#add'、href="#bad" 剛好長得像色碼，不算
  const NOT_COLOR = /(?:\$\$?|querySelector(?:All)?|closest|matches)\(\s*(['"`])#[^'"`]*\1|\b(?:hash|href)\b\s*(?:[!=]==?|=|:)\s*(['"`])#[^'"`]*\2/g;
  for (const f of [...files('js/', '.js'), 'index.html']) {
    readFileSync(new URL(f, base), 'utf8').split('\n').forEach((line, i) => {
      if (line.includes('theme-color')) return; // 瀏覽器頂部的顏色只能寫色碼（上面的測試檢查它跟底色一樣）
      line = line.replace(NOT_COLOR, '');
      const hit = line.match(/['"`]#[0-9a-f]{3,8}['"`]|:\s*#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i);
      assert.ok(!hit, `${f}:${i + 1} 寫死了顏色 ${hit?.[0]}：用 var(--token)（canvas 之類要真的顏色就讀 getComputedStyle）`);
    });
  }
});
