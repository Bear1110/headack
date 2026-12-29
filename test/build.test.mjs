// 發布的檔案（tools/build.mjs）：頁面和 sw.js 提到的檔案都在，版本對得上。
// 還沒用 build（沒有 tools/build.mjs，見 docs/speed.md）的網站整個跳過；開始用了就自動檢查。
// 有 sw.js（const SHELL = [...] 列要存的檔案）的也檢查它；網站自己的規則（例如 boot.js 清的快取名稱）寫在網站自己的測試。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tool = new URL('../tools/build.mjs', import.meta.url);
const skip = !existsSync(tool) && '還沒用 build（沒有 tools/build.mjs）';
const { build } = skip ? {} : await import(tool);
const out = mkdtempSync(join(tmpdir(), 'site-build-'));
after(() => rmSync(out, { recursive: true, force: true }));
const id = skip ? '' : await build(out);
const built = (f) => readFileSync(join(out, f), 'utf8');
const has = (url) => existsSync(join(out, url.split('?')[0]));
const pages = readdirSync(out).filter((f) => f.endsWith('.html'));

test('build：頁面載入的檔案都在，程式和樣式都帶這一版（?v= 和第一行）', { skip }, () => {
  for (const page of pages) {
    assert.match(built(page), new RegExp(`<html[^>]* data-build="${id}"`), page);
    for (const [, url] of built(page).matchAll(/(?:src|href)="(?!https?:|#|\.\/"|mailto:|data:)([^"$]+)"/g)) {
      assert.ok(has(url), `${page}: ${url}`);
      if (/^(js|css)\//.test(url)) assert.ok(url.endsWith(`?v=${id}`) && built(url.split('?')[0]).startsWith(`/* ${id} */`), `${page}: ${url}`);
    }
  }
});

test('build：js/ 只有頁面直接載入的（模組都包進去了），發布後不再另外 import', { skip }, () => {
  const loaded = new Set(pages.flatMap((p) => [...built(p).matchAll(/src="js\/([^"?]+)\?v=/g)].map((m) => m[1])));
  assert.deepEqual(readdirSync(join(out, 'js')).sort(), [...loaded].sort());
  // 只看寫在敘述開頭的 import（字串裡出現 from './ 這幾個字不算）
  for (const f of loaded) assert.doesNotMatch(built(`js/${f}`), /(?:^|[;{}])\s*import\b[^;]*?\bfrom\s*["']\.\.?\/|(?:^|[;{}(,=])\s*import\s*\(\s*["']\./m, `js/${f} 還有 import`);
});

test('build：版本都換上了；有 sw.js 的話它是同一版', { skip }, () => {
  for (const f of readdirSync(out, { recursive: true }).filter((f) => /\.(html|js|css)$/.test(f))) assert.ok(!built(f).includes('@BUILD@'), f);
  if (has('sw.js')) assert.ok(built('sw.js').includes(id), 'sw.js 沒有這一版的版本');
});

const shell = !skip && has('sw.js') && built('sw.js').match(/const SHELL = \[([\s\S]*?)\];/);
test('build：sw.js 存的檔案都在，頁面載入的程式和樣式都有存（離線打得開）', { skip: skip || (!shell && '沒有 sw.js 的 SHELL') }, () => {
  const stored = [...shell[1].matchAll(/['`]([^'`]+)['`]/g)].map((m) => m[1].replaceAll('${BUILD}', id));
  for (const url of stored) assert.ok(has(url), `sw.js 存的 ${url} 不在發布的檔案裡`);
  for (const page of pages) {
    for (const [, url] of built(page).matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)) assert.ok(stored.includes(url), `${page} 載入的 ${url} 沒在 sw.js 的 SHELL`);
  }
});

test('build：中文照原樣（不要變成 \\uXXXX，檔案會大很多）', { skip }, () => {
  // esbuild 沒設 charset: 'utf8' 的話，中文全部會變成 \uXXXX，發布的程式裡就一個中文字都沒有
  const js = readdirSync(join(out, 'js')).map((f) => built(`js/${f}`)).join('');
  assert.ok(/[\u4e00-\u9fff]/.test(js), '發布的程式裡沒有中文字：檢查 build.mjs 的 charset');
});

test('build：同樣的原始檔，版本一樣', { skip }, async () => {
  assert.equal(await build(out), id);
});
