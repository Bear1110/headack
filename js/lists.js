// 使用者可以自己加的清單（設定頁「自訂清單」，存在 settings list.<名稱>，一行一個）：狀態、原因、地點、單位這類會越加越多的選項。
// 第一個是預設。資料層和畫面都從這裡拿，不要把選項寫死；沒填的預設由寫入的地方補 firstOf()。來源：shopdesk。
// 清單和預設值在 config.js 的 LISTS（網站自己的）：
//   location: { label: '地點', hint: '…', defaults: ['倉庫'], extra: (db) => db.all('lots').map((l) => l.location), sort: true }
//   extra：選項另外加上資料裡用過的值（例如庫存批用過的地點）；設定頁編輯的還是存的那份（savedList）。sort：照中文排序。

import * as db from './db.js';
import * as siteConfig from './config.js';

// 換個名字再讀：config.js 沒寫 LISTS 時 esbuild 建置才不會警告（沒有清單就是空的）
const config = siteConfig;
export const LISTS = config.LISTS ?? {};

export const collator = new Intl.Collator('zh-Hant', { numeric: true });

/** 清單文字（一行一個或逗號、頓號分隔）→ 陣列，去重、去空白 */
export function parseList(text) {
  return [...new Set(String(text ?? '').split(/[\n,，、]/).map((s) => s.trim()).filter(Boolean))]; // i18n-ignore：使用者打的分隔符號
}

/** 存的清單（沒存過就是預設）：設定頁編輯的就是這份 */
export function savedList(name) {
  const saved = parseList(db.getSetting(`list.${name}`));
  return saved.length ? saved : LISTS[name]?.defaults ?? [];
}

/** 選項：存的清單，加上 extra 給的（資料裡用過的值） */
export function listOf(name) {
  const def = LISTS[name] ?? {};
  const base = savedList(name);
  const all = def.extra ? [...new Set([...base, ...def.extra(db).map((v) => String(v ?? '').trim()).filter(Boolean)])] : base;
  return def.sort ? [...all].sort(collator.compare) : all;
}

/** 第一個是預設（存的清單的第一個，不受排序影響） */
export const firstOf = (name) => savedList(name)[0] ?? '';

/** 存清單（文字，一行一個） */
export function saveList(name, text) {
  db.setSetting(`list.${name}`, parseList(text).join('\n'));
}
