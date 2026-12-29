// 共用檔（js/strings.js，reze-helper 同步過來的）給使用者看的字，headack 的語系檔都要有翻譯（js/locales/*.js 的 reze.<key>，
// js/config.js 的 t 接過去）。範本加了新字、同步後這裡就會擋下來，不然英文、日文、簡中的使用者會在共用視窗看到繁體中文。
// 繁體中文用共用檔自己的預設（config.js 的 t 回傳 undefined），zh-TW.js 也放一份是為了 check-locales 對齊。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// strings.js 會 import config.js（再 import i18n.js），不在 node 裡載入：直接讀檔案裡 STRINGS 的 key 和預設字
const src = readFileSync(new URL('../js/strings.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('export const STRINGS = {'), src.indexOf('\n};', src.indexOf('export const STRINGS = {')));
const STRINGS = Object.fromEntries([...body.matchAll(/^ {2}'([^']+)': '((?:[^'\\]|\\.)*)'/gm)].map(([, k, v]) => [k, v]));
const KEYS = Object.keys(STRINGS); // locale 不在裡面（沒加引號），config.js 的 t 用 i18n.getLang() 回答
const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const load = async (lang) => (await import(`../js/locales/${lang}.js`)).default;

test('讀得到範本的字典（避免 strings.js 格式改了、這個測試變成什麼都沒檢查）', () => {
  assert.ok(KEYS.length > 50, `只讀到 ${KEYS.length} 個 key`);
  assert.ok(KEYS.includes('ui.cancel') && KEYS.includes('ui.ok'));
});

for (const lang of ['en', 'ja', 'zh-CN', 'zh-TW']) {
  test(`${lang}：範本的每個字都有 reze.<key>，變數一樣，沒有範本已經拿掉的字`, async () => {
    const messages = await load(lang);
    const missing = KEYS.filter((k) => typeof messages[`reze.${k}`] !== 'string' || !messages[`reze.${k}`].trim());
    assert.deepEqual(missing, [], `js/locales/${lang}.js 缺這些（照 reze-helper docs/i18n.md 補上 reze.<key>）`);
    const wrongVars = KEYS.filter((k) => vars(messages[`reze.${k}`]).join() !== vars(STRINGS[k]).join());
    assert.deepEqual(wrongVars, [], `js/locales/${lang}.js 這些字的 {變數} 跟範本不一樣`);
    const stale = Object.keys(messages).filter((k) => k.startsWith('reze.') && !(k.slice(5) in STRINGS));
    assert.deepEqual(stale, [], `js/locales/${lang}.js 這些 reze.* 範本已經沒有了`);
  });
}
