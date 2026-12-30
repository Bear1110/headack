// 測試用：用另一份 config.js 載入共用的資料層（site.js、db.js、logs.js、cloud/*），每次都是全新的模組（狀態不互相影響）。
// 用來證明各網站（color-picker、finance-watcher、bpack…）舊的資料格式在共用檔上照樣能用。只用假資料。

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const JS = fileURLToPath(new URL('../../js/', import.meta.url));
const FILES = ['strings.js', 'site.js', 'db.js', 'logs.js', 'cloud/auth.js', 'cloud/sheets.js', 'cloud/sync.js', 'cloud/picker.js', 'cloud/sheet-choice.js'];

/** configSource：config.js 的內容。回傳 { db, load(檔名), cleanup() } */
export async function fakeSite(configSource) {
  const dir = mkdtempSync(join(tmpdir(), 'reze-site-'));
  mkdirSync(join(dir, 'cloud'));
  for (const f of FILES) copyFileSync(join(JS, f), join(dir, f));
  writeFileSync(join(dir, 'config.js'), configSource);
  const load = (f) => import(pathToFileURL(join(dir, f)).href);
  return { db: await load('db.js'), load, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * 假的 localStorage（Map）。full(key, value)：回傳 true 就丟「空間滿了」（模擬容量不夠）。
 * 裝到 globalThis.window.localStorage 和 globalThis.localStorage（db.js 用前者，auth.js、sync.js 用後者）
 */
export function memoryStorage(init = {}, { full = null } = {}) {
  const map = new Map(Object.entries(init));
  const ls = {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { if (full?.(k, String(v), map)) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
  return ls;
}

export function installStorage(ls) {
  globalThis.window = { localStorage: ls };
  globalThis.localStorage = ls;
  return () => { delete globalThis.window; delete globalThis.localStorage; };
}
