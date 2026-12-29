// 共用檔給使用者看的字都經過 js/strings.js 的字典（docs/i18n.md）：預設中文；網站在 config.js 給 t 就換成它的字（多國語言、即時切換）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fakeSite, memoryStorage, installStorage } from './helpers/fake-site.mjs';
import { fakeGoogle } from './helpers/fake-google.mjs';

const root = new URL('../', import.meta.url);
const tables = `export const APP_ID = 'demo'; export const APP_NAME = '示範';
  export const TABLES = {
    items: { synced: true, sheetId: 2, columns: { id: 'int', name: 'text' }, defaults: {} },
    settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} },
  };`;

/** 用 config 載入一份全新的 strings.js */
async function i18nWith(extra = '') {
  const s = await fakeSite(`${tables} ${extra}`);
  return { ...(await s.load('strings.js')), s, done: () => s.cleanup() };
}

test('i18n：預設是中文（config.js 沒有 t）', async () => {
  const x = await i18nWith();
  try {
    assert.equal(x.tr('ui.cancel'), '取消');
    assert.equal(x.tr('ui.notSaved', { message: '網路斷了' }), '還沒存：網路斷了');
    assert.equal(x.tr('locale'), 'zh-TW');
  } finally { x.done(); }
});

test('i18n：網站給 t 函式就用它的字；回傳 undefined 用預設中文；變數照樣代換', async () => {
  const x = await i18nWith(`
    const en = { 'ui.cancel': 'Cancel', 'ui.notSaved': 'Not saved: {message}', 'ui.required': (v) => 'Please fill in ' + v.label };
    export let lang = 'en';
    export const setLang = (l) => { lang = l; };
    export const t = (key, vars) => (lang === 'en' ? en[key] : undefined);`);
  try {
    assert.equal(x.tr('ui.cancel'), 'Cancel');
    assert.equal(x.tr('ui.notSaved', { message: 'offline' }), 'Not saved: offline');
    assert.equal(x.tr('ui.required', { label: 'Name' }), 'Please fill in Name', '網站的字可以是函式');
    assert.equal(x.tr('ui.close'), '關閉', '網站沒翻的用預設中文');
    // 即時切換：每次取字都問網站（不是載入時算好的）
    (await x.s.load('config.js')).setLang('zh-TW');
    assert.equal(x.tr('ui.cancel'), '取消');
  } finally { x.done(); }
});

test('i18n：t 也可以是物件；變數沒給的照原樣留著', async () => {
  const x = await i18nWith(`export const t = { 'ui.cancel': 'Cancel', 'ui.typeToConfirm': 'Type "{word}" to confirm' };`);
  try {
    assert.equal(x.tr('ui.cancel'), 'Cancel');
    assert.equal(x.tr('ui.typeToConfirm', { word: 'DELETE' }), 'Type "DELETE" to confirm');
    assert.equal(x.tr('ui.typeToConfirm'), 'Type "{word}" to confirm');
    assert.equal(x.tr('ui.save'), '儲存');
  } finally { x.done(); }
});

test('i18n：共用的資料層錯誤也走字典（db.js 的備份檔、內容太長）', async () => {
  const x = await i18nWith(`export const t = { 'db.notBackup': 'Not a backup file of this app', 'db.tooLong': 'Too long ({length})' };`);
  const uninstall = installStorage(memoryStorage());
  try {
    const db = await x.s.load('db.js');
    db.load();
    assert.throws(() => db.replaceAll({ format: 'nope' }), /^Error: Not a backup file of this app$/);
    assert.throws(() => db.insert('items', { name: 'x'.repeat(db.MAX_CELL + 1) }), /Too long \(/);
  } finally { uninstall(); x.done(); }
});

/** 換帳號時預設問的字（accountChangeText；這台的資料都已經上傳：待上傳 0 筆） */
async function switchConfirmText(extra = '', { pendingEdit = false } = {}) {
  const g = fakeGoogle({ email: 'b@example.com' });
  const gis = { accounts: { oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => cfg.callback({ access_token: 'tok-b', expires_in: 3600 }) }), hasGrantedAllScopes: () => true } } };
  const ls = memoryStorage({ 'demo.token': JSON.stringify({ token: 'tok', expiresAt: Date.now() + 3600_000 }), 'demo.email': 'a@example.com' });
  const uninstall = installStorage(ls);
  Object.assign(globalThis, { google: gis, fetch: g.fetch });
  globalThis.window.google = gis;
  const asked = [];
  const s = await fakeSite(`${tables} export const CLIENT_ID = '1-x.apps.googleusercontent.com'; ${extra}`);
  const sync = await s.load('cloud/sync.js');
  sync.onAccountChange((change) => { asked.push(sync.accountChangeText(change)); return false; });
  try {
    (await s.load('cloud/sheets.js')).RETRY_DELAYS.fill(0);
    await sync.auth.initAuth();
    s.db.load();
    s.db.insert('items', { name: 'A 的資料' });
    await sync.syncNow();
    if (pendingEdit) s.db.insert('items', { name: '還沒上傳' });
    await assert.rejects(sync.signIn());
    return asked;
  } finally {
    sync.auth.invalidateToken(); sync.signOut(); uninstall();
    delete globalThis.google; delete globalThis.fetch; s.cleanup();
  }
}

test('換帳號的確認：待上傳 0 筆時不寫「還有 0 筆修改沒上傳」；有的話寫幾筆；網站的 t 換成別的語言', async () => {
  const [none] = await switchConfirmText();
  assert.match(none, /a@example\.com/);
  assert.doesNotMatch(none, /0 筆|沒上傳/);
  const [one] = await switchConfirmText('', { pendingEdit: true });
  assert.match(one, /還有 1 筆修改沒上傳/);
  const [en] = await switchConfirmText(`export const t = { 'sync.switchConfirm': 'Data on this device belongs to {from}. Sign in as {to}?' };`);
  assert.equal(en, 'Data on this device belongs to a@example.com. Sign in as b@example.com?');
});

// ---------------------------------------------------------------- 共用檔裡不能直接寫給使用者看的中文

/**
 * 要檢查的共用檔：網站裡是 reze.lock.json 記的共用檔（網站自己的 js 不管）；reze-helper 的 template 裡是 js/ 底下全部，
 * 除了網站自己的 app.js、config.js 和字典本身。
 */
function sharedJs() {
  const lock = new URL('reze.lock.json', root);
  const skip = new Set(['js/app.js', 'js/config.js', 'js/strings.js']);
  if (existsSync(lock)) {
    const { files = {}, local = [] } = JSON.parse(readFileSync(lock, 'utf8'));
    return Object.keys(files).filter((f) => f.startsWith('js/') && f.endsWith('.js') && !skip.has(f) && !local.includes(f) && existsSync(new URL(f, root)));
  }
  return readdirSync(new URL('js/', root), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `js/${f.replaceAll('\\', '/')}`).filter((f) => !skip.has(f));
}

const CJK = /[㐀-鿿！-～　-〿]/;

/**
 * 一個檔案裡還直接寫著中文的程式（不是註解）：[[行號, 內容]]。
 * 不是給使用者看的（給 AI 的提示詞、解析使用者輸入的「萬」「民國」、給開發者看的設定錯誤）在那一行寫 i18n-ignore，
 * 或用 i18n-ignore-start／i18n-ignore-end 包起來（要寫原因）。
 */
function hardcodedText(src) {
  const blank = (m) => m.replace(/[^\n]/g, '');
  const lines = src.split('\n');
  let skipping = false;
  const ignored = lines.map((l) => {
    if (l.includes('i18n-ignore-start')) skipping = true;
    const out = skipping || l.includes('i18n-ignore');
    if (l.includes('i18n-ignore-end')) skipping = false;
    return out;
  });
  // 拿掉註解（行號不變）：/* … */、整行 //、程式後面「 // 」開頭的（網址的 https:// 前面不是空白，不會被當成註解）
  const code = src.replace(/\/\*[\s\S]*?\*\//g, blank).split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'));
  // console.* 是給開發者看的
  return code.map((l, i) => [i + 1, l]).filter(([i, l]) => !ignored[i - 1] && CJK.test(l) && !/\bconsole\.\w+\(/.test(l)).map(([i]) => [i, lines[i - 1].trim()]);
}

test('檢查本身：抓得到 toast、throw、textContent、innerHTML 樣板裡的中文，註解和標了 i18n-ignore 的不算', () => {
  const src = [
    "toast('已儲存');",
    "throw new Error(`壞了：${e.message}`);",
    "el.textContent = '載入中';",
    'box.innerHTML = `<p>沒有資料</p>`;',
    "const ok = tr('ui.save'); // 這是註解",
    '/** 文件註解 */',
    "const re = /萬|千/; // i18n-ignore：解析使用者輸入",
    '// i18n-ignore-start：給 AI 的提示詞',
    'const prompt = `只回覆 JSON`;',
    '// i18n-ignore-end',
    "fetch('https://example.com/a'); // 網址後面的註解",
  ].join('\n');
  assert.deepEqual(hardcodedText(src).map(([i]) => i), [1, 2, 3, 4]);
});

test('共用檔裡給使用者看的字都經過字典（js/strings.js 的 tr）：不直接寫中文', () => {
  const found = sharedJs().flatMap((f) => hardcodedText(readFileSync(new URL(f, root), 'utf8')).map(([i, l]) => `${f}:${i} ${l.slice(0, 80)}`));
  assert.deepEqual(found, [], '改成 tr(\'key\')，字加進 js/strings.js 的 STRINGS（docs/i18n.md）；不是給使用者看的標 i18n-ignore');
});

test('字典的 key 都有人用、用到的 key 都在字典裡（共用檔的 tr(\'…\')）', async () => {
  const { STRINGS } = await import(new URL('js/strings.js', root));
  const src = sharedJs().map((f) => readFileSync(new URL(f, root), 'utf8')).join('\n');
  const used = new Set([...src.matchAll(/\btr\(\s*['`]([\w.]+)['`]/g)].map((m) => m[1]));
  // 組出來的 key：fontsize 的 font.${k}、rowBtn 的 ROW_ACTIONS、install 的步驟清單
  for (const m of src.matchAll(/['`]((?:font|ui|install)\.[\w]+)['`]/g)) used.add(m[1]);
  for (const k of ['m', 'l', 'xl']) used.add(`font.${k}`);
  assert.deepEqual([...used].filter((k) => !(k in STRINGS)), [], '用到但字典裡沒有');
  // 沒人用的只在 reze-helper 檢查（網站可能把某個共用檔寫進 reze.lock.json 的 local，用不到它的字）
  if (!existsSync(new URL('reze.lock.json', root))) assert.deepEqual(Object.keys(STRINGS).filter((k) => !used.has(k)), [], '字典裡沒人用');
});
