// 本機資料表（記憶體 + localStorage），可選擇同步到使用者自己的 Google 試算表。
//
// 每張表在記憶體裡是一個陣列，每次修改後存進 localStorage（一張表一個 key：只重寫改到的表，
// 一張表太大存不進去也不會拖累別張）。synced 的表各對應試算表的一個分頁
// （見 js/cloud/sync.js）；其他是本機快取。每次修改 synced 的列都記進 pending，
// 同步時把這台裝置的修改套到試算表目前的內容上（以列為單位，最後寫入者勝）。
//
// ★ 這個檔案是 reze-helper 共用的，網站不要改：資料表在 config.js 的 TABLES，其他選用設定見 config.js 的說明。
//   用到的網站見 docs/sync.md。
//
// 選用設定（config.js 沒寫就用 js/site.js 的預設，舊網站的 config.js 不用補）：
//   STORAGE_PREFIX  localStorage 鍵的前綴（預設 APP_ID）。舊網站用過別的前綴（cp、fw、bp、hl）就填那個，資料不用搬
//   LEGACY_KEYS     { 表名: 舊的 localStorage 鍵 }：舊版把一張表存成一個 JSON 陣列的鍵，第一次載入時搬過來（bpack、headack）
//   LEGACY_OUTBOX   { table, key }：舊版的待送佇列（[{ type: 'upsert'|'patch'|'delete', id|record }]），搬成待同步
//
// 欄位型別：int、real、text、nint（選填的關聯 id：不是正整數就是 null）、
//   nullint（可以空白的整數：0、負數照樣留著，空白是 null）、nreal（可以空白的數字，空白是 null）、
//   list（字串陣列，試算表裡用「;」隔開）、any（不轉換，搭配表的 normalize／format 用）。
// 表的選用設定：title（建立分頁時的名稱）、version、updatedAt（見 mergeTable）、
//   blankUsesDefault（文字欄位空白也套預設，finance-watcher 的舊規則）、normalize(row)（轉完型別後再整理一次）、
//   format: { 欄位: (值) => 試算表的格子 }（寫進試算表時怎麼寫，例如 headack 的用藥）。

import { APP_ID, TABLES, LOG_TABS, SETTING_DEFAULTS, RETIRED_SHEET_IDS, STORAGE_PREFIX, LEGACY_KEYS, LEGACY_OUTBOX } from './site.js';
import { tr } from './strings.js';

export { RETIRED_SHEET_IDS };
/** localStorage 鍵的前綴（sync.js、auth.js 也用同一個；網站讀這個或 site.js 的 STORAGE_PREFIX 都可以） */
export const PREFIX = STORAGE_PREFIX;

const tableKey = (name) => `${PREFIX}.t.${name}.v1`;
const PENDING_KEY = `${PREFIX}.pending.v1`;
const SEEN_KEY = `${PREFIX}.seen.v1`; // 有 version／updatedAt 的表：上次同步時試算表上每一列的版本（表名 → { key: 版本 }）
const WRITTEN_KEY = `${PREFIX}.written.v1`; // 上次同步寫進試算表的列（見 reapplyWritten），有 SYNC_META_TAB 才用
// 舊版把全部表存成兩大包（synced 一包、快取一包）：讀得到就搬過來（manman、collections、color-picker、finance-watcher）
const OLD_KEYS = { data: `${PREFIX}.db.v1`, cache: `${PREFIX}.cache.v1` };
// color-picker 舊版把同步中的修改另外存一個鍵：讀到就併回待同步
const OLD_INFLIGHT_KEY = `${PREFIX}.inflight.v1`;

/** 試算表一格最多 50,000 字：文字欄位超過這麼長就不讓存（寫進試算表會被截斷，截斷的版本之後還會蓋回這台） */
export const MAX_CELL = 49000;

// 資料表定義（TABLES）、停用的 sheetId、設定的預設值在 config.js（網站自己的）。
// 紀錄分頁排隊（js/logs.js）：config.js 的 LOG_TABS 有東西才有 pending_log 表（sheetId 90 保留給它；
// 已經用了別的編號的網站，在 TABLES 自己寫 pending_log，例如 shopdesk 的 sheetId 6）
export const SCHEMA = {
  ...TABLES,
  ...(LOG_TABS.length && !TABLES.pending_log ? { pending_log: { synced: true, sheetId: 90, columns: { id: 'int', tab: 'int', rows: 'text' }, defaults: {} } } : {}),
};

export const SYNCED_TABLES = Object.keys(SCHEMA).filter((t) => SCHEMA[t].synced);
/** 使用者的資料（不含設定、排隊中的紀錄）：危險區、匯入確認、提醒條都看這個 */
export const DATA_TABLES = SYNCED_TABLES.filter((t) => t !== 'settings' && t !== 'pending_log');
export const dataCount = () => DATA_TABLES.reduce((n, t) => n + count(t), 0);

let tables = {};
let pending = {}; // table -> { up: Set(key), del: Set(key), base: { key: { 欄位: 改之前的值 } } }（base 見 editBase，merge: 'fields' 的表才有）
let uploading = {}; // 格式同上：這一輪同步拿走的。試算表寫完之前跟 pending 一起存，同步途中關掉或重新整理頁面也不會漏傳
let seen = {};
let nextSeen = null; // 這一輪合併算出來的 seen：寫進試算表成功（settlePending）才換上去，沒寫成的那幾次不算「看過」
let written = {}; // 上次寫入：{ rev, token, tables: { table: { key: [寫之前試算表那列的雜湊, 寫進去的雜湊] } } }
let recorder = null; // recordChanges() 執行中：記下改了哪些列，給復原用
let epoch = 0; // 這台的資料被整個清掉或換掉幾次：舊的「復原」不能套到新的資料上
const listeners = new Set();
const mergeRowHooks = {};

function storage() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; }
}

/**
 * 試算表一列上使用者自己加的欄位（[[第幾欄, 值]]）：sheets.js 的 readAll 放在讀到的列上，remoteRows 補好 id 之後
 * 照最後的 key 對回去，mergeTable 再放到要寫的列上（writeTables 照原樣寫回去）。Symbol：不會存進 localStorage、不影響比對
 */
export const EXTRA_CELLS = Symbol('extraCells');

export function rowKey(table, row) {
  const k = SCHEMA[table].key || 'id';
  return typeof k === 'function' ? k(row) : String(row[k]);
}

/** id 欄位是文字（bpack、headack 的 UUID）還是數字 */
const textId = (table) => SCHEMA[table].columns.id === 'text';
const idOf = (table, id) => (textId(table) ? String(id) : Number(id));

export function nowSQL() {
  // 'YYYY-MM-DD HH:MM:SS', UTC
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

/** Local calendar date 'YYYY-MM-DD' (today by default). */
export function today(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** nowSQL() 的時間是這台的哪一天（沒有時間回傳 ''）：台灣 00:00–08:00 在 UTC 還是前一天。來源：finance-watcher */
export function dateOfSQL(s) {
  const d = new Date(`${String(s || '').replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : today(d);
}

/**
 * Coerce a value to a column type, applying the table default for missing values.
 * blankDefault：文字欄位的 '' 也當「沒填」套預設（表的 blankUsesDefault）。
 */
export function coerce(type, v, def, blankDefault = false) {
  // 文字欄位的 '' 是真的空白（例如其他收費沒有單位），不套預設值；其他型別的 '' 才當「沒填」
  if (v === undefined || v === null || (v === '' && (type !== 'text' || blankDefault))) {
    if (def !== undefined) return Array.isArray(def) ? [...def] : def;
    if (type === 'nint' || type === 'nullint' || type === 'nreal' || type === 'any') return null;
    if (type === 'text') return '';
    if (type === 'list') return [];
    return 0;
  }
  switch (type) {
    case 'nint': { // 選填的關聯 id：不是正整數就是「沒有」
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    case 'nullint': { // 可以空白的整數：0 跟「沒有」不一樣（finance-watcher 的 estimated）
      if (typeof v === 'boolean') return v ? 1 : 0;
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) ? n : null;
    }
    case 'int': {
      if (typeof v === 'boolean') return v ? 1 : 0;
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) ? n : 0;
    }
    case 'real': {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    }
    case 'nreal': {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case 'list':
      return Array.isArray(v) ? v.map(String) : String(v).split(';').filter(Boolean);
    case 'any':
      return v;
    default:
      return String(v);
  }
}

export function normalizeRow(table, row) {
  const s = SCHEMA[table];
  const out = {};
  for (const [col, type] of Object.entries(s.columns)) {
    out[col] = coerce(type, row[col], s.defaults?.[col], !!s.blankUsesDefault);
  }
  return s.normalize ? s.normalize(out) : out;
}

function emptyTables() {
  const t = {};
  for (const name of Object.keys(SCHEMA)) t[name] = [];
  return t;
}

// ---------------------------------------------------------------- load / save

/**
 * 寫 writes（[[鍵, 字串]]），都寫成功才刪 oldKeys（舊資料留到確定搬好）。兩份同時放不下才先刪舊的再寫；
 * 還是寫不進去就把舊的放回去，回傳 rowsOf（這次先用記憶體裡的）；成功回傳 {}。
 */
function moveKeys(ls, writes, oldKeys, oldRaw, rowsOf) {
  const put = () => { for (const [k, v] of writes) ls.setItem(k, v); };
  try {
    put();
  } catch {
    for (const k of oldKeys) ls.removeItem(k); // 兩份同時放不下：先刪舊的（記憶體裡還有）
    try {
      put();
    } catch (e) {
      for (const [k] of writes) ls.removeItem(k);
      oldKeys.forEach((k, i) => { if (oldRaw[i] != null) try { ls.setItem(k, oldRaw[i]); } catch { /* ignore */ } });
      console.error('舊資料搬不過去（空間不夠），這次先用舊的', e);
      return rowsOf;
    }
  }
  for (const k of oldKeys) ls.removeItem(k);
  return {};
}

/** 舊版的兩大包 → 一表一個 key（只做一次） */
function migrateBlobs(ls) {
  const keys = Object.values(OLD_KEYS);
  const raw = keys.map((k) => ls.getItem(k));
  if (!raw.some((s) => s != null)) return {};
  const writes = [];
  const rowsOf = {};
  for (const s of raw) for (const [name, rows] of Object.entries(JSON.parse(s || 'null') ?? {})) {
    if (!SCHEMA[name] || !Array.isArray(rows) || ls.getItem(tableKey(name)) != null) continue; // 新的已經有了：比舊的新
    writes.push([tableKey(name), JSON.stringify(rows)]);
    rowsOf[name] = rows;
  }
  return moveKeys(ls, writes, keys, raw, rowsOf);
}

/**
 * config.js 的 LEGACY_KEYS（一張表一個 JSON 陣列的舊鍵）、LEGACY_OUTBOX（舊的待送佇列，bpack／headack 的格式）：
 *   { type: 'upsert', record, isNew } → 整列待同步；{ type: 'patch', id, changes, base } → 只改幾格（merge: 'fields'
 *   的表記下 base，其他表整列）；{ type: 'delete', id } → 待刪除。
 * 舊的快取就是上次同步時試算表的樣子（加上佇列裡的修改）：有 version／updatedAt 的表，把快取裡不是「還沒傳的新增」的列
 * 記成上次同步看過（seen），搬完第一次同步就分得出「別台刪掉的」，不會把它加回去。
 */
function migrateLegacy(ls) {
  const fallback = {};
  const ob = LEGACY_OUTBOX;
  const obRaw = ob && SCHEMA[ob.table] ? ls.getItem(ob.key) : null;
  const ops = obRaw == null ? [] : [JSON.parse(obRaw)].flat().filter((op) => op && typeof op === 'object');
  const opKey = (op) => String(op.id ?? op.record?.id ?? '');
  const notOnSheet = new Set(ops.filter((op) => op.type === 'upsert' && op.isNew).map(opKey));
  const seenAdd = {};
  for (const [name, key] of Object.entries(LEGACY_KEYS)) {
    if (!SCHEMA[name] || ls.getItem(tableKey(name)) != null) continue;
    const raw = ls.getItem(key);
    if (raw == null) continue;
    const src = JSON.parse(raw);
    const rows = (Array.isArray(src) ? src : []).filter((r) => r && typeof r === 'object').map((r) => normalizeRow(name, r));
    Object.assign(fallback, moveKeys(ls, [[tableKey(name), JSON.stringify(rows)]], [key], [raw], { [name]: rows }));
    const s = SCHEMA[name];
    const col = s.version || s.updatedAt;
    if (!col) continue;
    const changed = name === ob?.table ? new Set(ops.map(opKey)) : new Set();
    const v = (seenAdd[name] = {});
    for (const r of rows) {
      const k = rowKey(name, r);
      if (name === ob?.table && notOnSheet.has(k)) continue;
      if (s.version && changed.has(k)) continue; // 改過的列 version 是這台的，不是試算表上的
      v[k] = r[col] ?? '';
    }
  }
  if (Object.keys(seenAdd).length) {
    try {
      const cur = JSON.parse(ls.getItem(SEEN_KEY) || '{}');
      for (const [name, v] of Object.entries(seenAdd)) if (!cur[name]) cur[name] = v; // 已經同步過（有自己的 seen）就不動
      ls.setItem(SEEN_KEY, JSON.stringify(cur));
    } catch { /* 存不進去只是少了這個判斷：第一次同步跟以前一樣 */ }
  }
  if (obRaw != null) {
    const s = SCHEMA[ob.table];
    const p = JSON.parse(ls.getItem(PENDING_KEY) || '{}');
    const cur = unpackKeys(p)[ob.table] ?? { up: new Set(), del: new Set(), base: {} };
    const byFields = s.merge === 'fields';
    for (const op of ops) {
      const id = opKey(op);
      if (!id) continue;
      if (op.type === 'delete') { cur.up.delete(id); cur.del.add(id); delete cur.base[id]; continue; }
      const wasUp = cur.up.has(id);
      cur.del.delete(id);
      cur.up.add(id);
      if (op.type !== 'patch' || !byFields) { delete cur.base[id]; continue; } // 新增、整筆修改：整列傳
      if (wasUp && !cur.base[id]) continue; // 前面有整列的：整列傳
      const b = (cur.base[id] ||= {});
      for (const [f, v] of Object.entries(op.base ?? {})) {
        if (!Object.hasOwn(s.columns, f) || f === s.updatedAt || Object.hasOwn(b, f)) continue;
        b[f] = coerce(s.columns[f], v, s.defaults?.[f], !!s.blankUsesDefault);
      }
    }
    Object.assign(p, packKeys({ [ob.table]: cur }));
    if (!cur.up.size && !cur.del.size) delete p[ob.table];
    ls.setItem(PENDING_KEY, JSON.stringify(p)); // 寫不進去會丟錯：舊的佇列留著，下次再搬
    ls.removeItem(ob.key);
  }
  return fallback;
}

export function load() {
  tables = emptyTables();
  pending = {};
  uploading = {};
  seen = {};
  nextSeen = null;
  written = {};
  const ls = storage();
  if (!ls) return;
  let fallback = {};
  try {
    fallback = { ...migrateBlobs(ls), ...migrateLegacy(ls) };
  } catch (e) {
    console.error('db migrate failed', e);
  }
  try {
    for (const name of Object.keys(SCHEMA)) {
      const raw = ls.getItem(tableKey(name));
      sizes[name] = raw?.length ?? 0;
      const src = raw == null ? fallback[name] : JSON.parse(raw);
      if (Array.isArray(src)) tables[name] = src;
      if (raw == null && fallback[name]) scheduleSave(name); // 搬不過去的：之後再試著存
    }
    seen = JSON.parse(ls.getItem(SEEN_KEY) || '{}');
    const w = JSON.parse(ls.getItem(WRITTEN_KEY) || '{}');
    if (w?.tables) written = w;
    pending = unpackKeys(JSON.parse(ls.getItem(PENDING_KEY) || '{}'));
    // color-picker 舊版：同步到一半分頁就關了，那些修改不確定有沒有寫進試算表，放回待同步再傳一次
    const lost = ls.getItem(OLD_INFLIGHT_KEY);
    if (lost != null) {
      pending = withKeys(pending, unpackKeys(JSON.parse(lost)));
      ls.setItem(PENDING_KEY, JSON.stringify(packKeys(pending)));
      ls.removeItem(OLD_INFLIGHT_KEY);
    }
  } catch (e) {
    console.error('db load failed', e);
  }
}

/** 存檔用的 { table: { up: [], del: [] } } → { table: { up: Set, del: Set } } */
function unpackKeys(raw) {
  const out = {};
  for (const [name, v] of Object.entries(raw || {})) {
    if (!SCHEMA[name]) continue; // 停用的表：沒有東西會同步它了
    const up = new Set(v?.up || []);
    const base = {};
    for (const [k, b] of Object.entries(v?.base || {})) if (up.has(k) && b && typeof b === 'object') base[k] = b;
    out[name] = { up, del: new Set(v?.del || []), base };
  }
  return out;
}
function packKeys(sets) {
  const out = {};
  for (const [name, v] of Object.entries(sets)) {
    if (!v.up.size && !v.del.size) continue;
    out[name] = { up: [...v.up], del: [...v.del] };
    if (v.base && Object.keys(v.base).length) out[name].base = v.base;
  }
  return out;
}

// Only the tables that changed are rewritten.
const dirty = new Set(); // 表名 | 'pending' | 'seen' | 'written'
const sizes = {}; // 表名 → 存的字數（storedBytes 用，不用每次把整張表讀出來）
const everything = () => [...Object.keys(SCHEMA), 'pending', 'seen', 'written'];
let saveTimer = null;
function scheduleSave(...what) {
  for (const w of what) dirty.add(w);
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 50);
}

/**
 * 寫進 localStorage。待同步的記號先寫、各寫各的（很小，資料本身寫不進去時這些還留得住）；
 * 沒寫成的留在 dirty，下一次存檔再試。來源：color-picker。
 */
export function saveNow() {
  const ls = storage();
  if (!ls) return;
  let failed = null;
  const put = (what, key, value) => {
    if (!dirty.has(what)) return;
    try { ls.setItem(key, value()); dirty.delete(what); } catch (e) { failed ||= e; }
  };
  put('pending', PENDING_KEY, () => JSON.stringify(packKeys(withKeys(pending, uploading))));
  put('seen', SEEN_KEY, () => JSON.stringify(seen));
  put('written', WRITTEN_KEY, () => JSON.stringify(written));
  for (const name of [...dirty]) {
    if (!SCHEMA[name]) { dirty.delete(name); continue; }
    try {
      const json = JSON.stringify(tables[name]);
      ls.setItem(tableKey(name), json);
      sizes[name] = json.length;
      dirty.delete(name);
    } catch (e) {
      // 快取可以重建，存不進去就丟掉；synced 的表存不進去只能報錯（留在 dirty，下次再試）
      if (!SCHEMA[name].synced) { try { ls.removeItem(tableKey(name)); sizes[name] = 0; } catch { /* ignore */ } dirty.delete(name); } else failed ||= e;
    }
  }
  if (failed) console.error('db save failed', failed);
  setSaveError(failed);
}

/** Approximate bytes this device's records take in localStorage (UTF-16). */
export function storedBytes() {
  return SYNCED_TABLES.reduce((n, name) => n + (sizes[name] ?? 0) * 2, 0);
}

// Listeners hear about each changed table once per task, not once per row.
const changedTables = new Set();
function notify(table) {
  if (!changedTables.size) {
    queueMicrotask(() => {
      const names = [...changedTables];
      changedTables.clear();
      for (const t of names) for (const fn of listeners) fn(t);
    });
  }
  changedTables.add(table);
}

function markKey(sets, table, key, deleted) {
  const p = (sets[table] ||= { up: new Set(), del: new Set(), base: {} });
  delete (p.base ||= {})[key]; // 整列都算改過（新增、刪除、整列重傳）；只改幾格的由 replaceAt 再記回去
  if (deleted) { p.up.delete(key); p.del.add(key); } else { p.del.delete(key); p.up.add(key); }
}

function markChanged(table, key, deleted) {
  // Local caches are nobody's business but this device's.
  if (!SCHEMA[table].synced) { scheduleSave(table); return; }
  scheduleSave(table, 'pending');
  markKey(pending, table, key, deleted);
  notify(table);
}

let saveFailed = null;
const saveErrorListeners = new Set();
/**
 * 這台裝置存不進去（通常是空間滿了）時通知 fn(error)：畫面要明講「還沒存好」，不能默默失敗。
 * 之後又存得進去時通知一次 fn(null)（提示可以收起來）。只在狀態改變時通知，不是每次存檔都叫。
 */
export function onSaveError(fn) {
  saveErrorListeners.add(fn);
  return () => saveErrorListeners.delete(fn);
}
/** 現在是不是存不進去（Error，存得進去是 null） */
export const saveError = () => saveFailed;
function setSaveError(e) {
  const changed = !!e !== !!saveFailed;
  saveFailed = e;
  if (changed) for (const fn of saveErrorListeners) fn(e);
}

const conflictListeners = new Set();
/**
 * 同步時發現兩邊改了同一列（見 SCHEMA 的 version、updatedAt）：fn(table, [{ local, remote }])，
 * local 是沒寫上去的這台版本；remote 是 null 表示別台刪掉了（updatedAt 的表刪除為準）
 */
export function onConflict(fn) {
  conflictListeners.add(fn);
  return () => conflictListeners.delete(fn);
}
export function emitConflicts(table, conflicts) {
  if (conflicts?.length) for (const fn of conflictListeners) fn(table, conflicts);
}

/** 這台的資料整個清掉或換掉時（登出、換帳號、換表、匯入備份、刪除所有資料）通知：頁面自己留在這台的東西（沒存的草稿）要一起清 */
const clearListeners = new Set();
export const onClear = (fn) => { clearListeners.add(fn); return () => clearListeners.delete(fn); };
function cleared() {
  epoch++;
  for (const fn of clearListeners) fn();
}
/** 資料被整個清掉或換掉的次數：舊的「復原」看到數字變了就不要套用。來源：finance-watcher */
export const dataEpoch = () => epoch;

/** Subscribe to local changes (used by the sync scheduler). */
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * 合併時這台的列要寫上去之前，網站可以改一下（例如 color-picker：別台已經把出貨單結進對帳單，
 * 這台改別的欄位時保留試算表上的鎖）。fn(local, remote) → 要寫的列；remote 是 undefined 表示試算表沒有這列
 */
export function setMergeRow(table, fn) {
  if (fn) mergeRowHooks[table] = fn; else delete mergeRowHooks[table];
}

// ---------------------------------------------------------------- queries

/** All rows of a table (shallow copies, safe to mutate). */
export function all(table) {
  return tables[table].map((r) => ({ ...r }));
}

/** How many rows a table has (no copying). */
export function count(table) {
  return tables[table].length;
}

/** Rows matching a predicate (copies). */
export function where(table, pred) {
  return tables[table].filter(pred).map((r) => ({ ...r }));
}

export function get(table, id) {
  const n = idOf(table, id);
  const r = tables[table].find((x) => x.id === n);
  return r ? { ...r } : null;
}

export function findBy(table, field, value) {
  const r = tables[table].find((x) => x[field] === value);
  return r ? { ...r } : null;
}

/** 新的版本值：一定比舊的大，而且兩台裝置同時改同一列也不會撞成同一個值 */
export function nextVersion(old = 0) {
  return Math.max((Number(old) || 0) + 1, Date.now() * 10 + Math.floor(Math.random() * 10)); // 14 位數：試算表的數字只保留 15 位有效數字
}

const uuid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

let lastId = 0;
/**
 * 新的 id：毫秒 × 100 + 亂數（0–99），同一台嚴格遞增。不看表裡最大的 id：別台時鐘快、或表裡有很大的 id 時，
 * 「最大值 + 1」會讓兩台算出同一個號碼。兩台要同一毫秒、同一個亂數才會撞（而且撞到現有的會往後找）。
 * 只用 15 位數（到西元 2286 年都夠）：試算表的數字只準到 15 位。舊的 id（小整數、毫秒 × 10）照用，新的一定比舊的大。
 * id 欄位是文字的表（bpack、headack）用 UUID。taken：另外要避開的 key（合併試算表時，還沒放進表裡的列）；
 * local：localIds() 先算好的（一次補很多個時才傳）。來源：color-picker。
 */
export function nextId(table, taken = null, local = null) {
  if (textId(table)) {
    const used = local?.ids ?? new Set(tables[table].map((r) => r.id));
    let id;
    do id = uuid(); while (taken?.has(id) || used.has(id));
    return id;
  }
  let id = Math.max(lastId + 1, Date.now() * 100 + Math.floor(Math.random() * 100));
  const max = local?.max ?? tables[table].reduce((m, r) => (r.id > m ? r.id : m), 0);
  if (id <= max || taken) { // 平常新的 id 比表裡每一個都大，不用查；只有表裡有更大的（別台時鐘快）才逐一避開
    const used = local?.ids ?? new Set(tables[table].map((r) => r.id));
    while (used.has(id) || taken?.has(String(id))) id++;
  }
  lastId = id;
  return id;
}

/** 這台某張表的 id（Set）和最大的 id：一次補很多個 id 時（remoteRows）先算好傳給 nextId，不用每補一個掃一次整張表 */
function localIds(table) {
  const ids = new Set();
  let max = 0;
  for (const r of tables[table]) { ids.add(r.id); if (r.id > max) max = r.id; }
  return { ids, max };
}

/** 文字太長，試算表放不下：不讓存。before：修改前的列（只檢查改到的欄位：舊資料本來就太長的，不擋其他欄位的修改）。來源：color-picker */
function checkText(table, r, before = null) {
  if (!SCHEMA[table].synced) return; // 只存在這台的表（快取）不上試算表，沒有一格的上限
  for (const [col, type] of Object.entries(SCHEMA[table].columns)) {
    if (type !== 'text' || r[col].length <= MAX_CELL || (before && before[col] === r[col])) continue;
    throw new Error(tr('db.tooLong', { length: r[col].length.toLocaleString(), max: MAX_CELL.toLocaleString(), table, column: col }));
  }
}

/** Insert a row; fills id/created_at/defaults. Returns the stored copy. */
export function insert(table, row) {
  const s = SCHEMA[table];
  const r = normalizeRow(table, row);
  checkText(table, r);
  if ('id' in s.columns && !row.id) r.id = nextId(table);
  if ('created_at' in s.columns && !row.created_at) r.created_at = nowSQL();
  tables[table].push(r);
  recorder?.push({ op: 'insert', table, key: rowKey(table, r) });
  markChanged(table, rowKey(table, r), false);
  return { ...r };
}

/** Patch the row with this id. Returns the updated copy, or null if missing. */
export function update(table, id, patch) {
  const n = idOf(table, id);
  const i = tables[table].findIndex((x) => x.id === n);
  if (i < 0) return null;
  return replaceAt(table, i, { ...tables[table][i], ...patch });
}

/** Patch every row matching pred. Returns the number of rows changed. */
export function updateWhere(table, pred, patch) {
  let n = 0;
  tables[table].forEach((r, i) => {
    if (!pred(r)) return;
    replaceAt(table, i, { ...r, ...patch });
    n++;
  });
  return n;
}

function replaceAt(table, i, row) {
  const before = tables[table][i];
  const r = normalizeRow(table, row);
  checkText(table, r, before);
  const oldKey = rowKey(table, before);
  const newKey = rowKey(table, r);
  tables[table][i] = r;
  if (JSON.stringify(before) !== JSON.stringify(r)) {
    recorder?.push({ op: 'put', table, key: oldKey, row: before });
    // 改了識別欄位：新 key 的列也記成新增，復原時（倒著做）先拿掉它、再放回舊的，不會留下兩列
    if (oldKey !== newKey) recorder?.push({ op: 'insert', table, key: newKey });
    const fields = oldKey === newKey ? editBase(table, newKey, before, r) : null;
    if (oldKey !== newKey) markChanged(table, oldKey, true);
    markChanged(table, newKey, false);
    if (fields) pending[table].base[newKey] = fields;
  }
  return { ...r };
}

/** 同一格的值一樣（null、'' 都算空白） */
const sameVal = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

/**
 * merge: 'fields' 的表：記下這次改了哪幾格、改之前是什麼（同步時只把這幾格套到試算表最新的那列上，見 mergeTable）。
 * 已經在待同步、卻沒有記錄的列是還沒傳上去的新增（或要整列重傳）：繼續整列傳，回傳 null。
 * 同一列還沒同步又改一次：改之前的值留最早的。來源：bpack、headack 的 patch（changes＋base）。
 */
function editBase(table, key, before, after) {
  const s = SCHEMA[table];
  if (s.merge !== 'fields' || !s.synced) return null;
  const p = pending[table];
  if (p?.del.has(key)) return null;
  const prev = p?.up.has(key) ? p.base?.[key] : {};
  if (!prev) return null;
  const out = { ...prev };
  for (const col of Object.keys(s.columns)) {
    if (col === s.updatedAt || Object.hasOwn(out, col)) continue;
    if (!sameVal(before[col], after[col])) out[col] = before[col] ?? null;
  }
  return out;
}

/** Insert or replace by the table's identity key (settings: key). */
export function upsert(table, row) {
  const key = rowKey(table, normalizeRow(table, row));
  const i = tables[table].findIndex((x) => rowKey(table, x) === key);
  if (i < 0) return insert(table, row);
  const existing = tables[table][i];
  return replaceAt(table, i, { ...existing, ...row, id: existing.id ?? row.id });
}

export function remove(table, id) {
  const n = idOf(table, id);
  return removeWhere(table, (x) => x.id === n);
}

export function removeWhere(table, pred) {
  const keep = [];
  let n = 0;
  for (const r of tables[table]) {
    if (!pred(r)) { keep.push(r); continue; }
    const key = rowKey(table, r);
    n++;
    recorder?.push({ op: 'put', table, key, row: r });
    markChanged(table, key, true);
  }
  tables[table] = keep;
  return n;
}

/** removeWhere，但回傳刪掉的列（畫面可以給「復原」）。來源：finance-watcher */
export function takeWhere(table, pred) {
  const taken = [];
  removeWhere(table, (r) => pred(r) && taken.push({ ...r }));
  return taken;
}

/** 復原：用原本的 id 放回去，已經有的 id 跳過。回傳放回去的列。來源：finance-watcher */
export function insertMissing(table, rows) {
  const have = new Set(tables[table].map((r) => r.id));
  return rows.filter((r) => r?.id && !have.has(idOf(table, r.id))).map((r) => insert(table, r));
}

// ---------------------------------------------------------------- 復原

/**
 * 執行 fn（例如刪除），記下它新增、修改、刪除了哪些列。回傳 undo()：把這些列放回原樣（重新變成待同步，
 * 已經同步到試算表的刪除也會再傳上去）；fn 什麼都沒改回傳 null。資料之後被整個清掉或換掉（dataEpoch 變了）就不做。
 * 來源：color-picker。
 */
export function recordChanges(fn) {
  const log = [];
  recorder = log;
  try { fn(); } finally { recorder = null; }
  if (!log.length) return null;
  const at0 = epoch;
  let done = false;
  return () => {
    if (done || epoch !== at0) return; // 只能復原一次；資料換過了不能套
    done = true;
    const index = {}; // 表 → Map(key → 位置)：大量刪除後復原，不用每一列都從頭找
    const at = (t) => (index[t] ??= new Map(tables[t].map((x, i) => [rowKey(t, x), i])));
    for (let k = log.length - 1; k >= 0; k--) { // 從最後一步倒回去
      const e = log[k];
      const rows = tables[e.table];
      const i = at(e.table).get(e.key);
      if (e.op === 'insert') {
        if (i != null) { rows.splice(i, 1); delete index[e.table]; markChanged(e.table, e.key, true); }
      } else {
        if (i != null) rows[i] = e.row; else { index[e.table].set(e.key, rows.length); rows.push(e.row); }
        markChanged(e.table, e.key, false);
      }
    }
  };
}

// ---------------------------------------------------------------- transactions

/**
 * Run fn atomically: if it throws (or rejects), every table is restored.
 */
export async function transaction(fn) {
  // Rows are never mutated in place (every write stores a new object), so
  // copying the arrays is a complete snapshot.
  const snapT = {};
  for (const [k, v] of Object.entries(tables)) snapT[k] = v.slice();
  const snapP = {};
  for (const [k, v] of Object.entries(pending)) snapP[k] = { up: new Set(v.up), del: new Set(v.del) };
  try {
    return await fn();
  } catch (e) {
    tables = snapT;
    pending = snapP;
    scheduleSave(...everything());
    throw e;
  }
}

// ---------------------------------------------------------------- settings

/** A setting's stored value; when unset, its default (or ''). */
export function getSetting(key) {
  const r = tables.settings?.find((x) => x.key === key);
  return r ? r.value : (SETTING_DEFAULTS[key] ?? '');
}

export function setSetting(key, value) {
  upsert('settings', { key, value: String(value) });
}

/** Every setting (defaults for the unset ones). */
export function allSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const r of tables.settings ?? []) out[r.key] = r.value;
  return out;
}

// ---------------------------------------------------------------- sync support

/** Take the set of changed keys (moves them out of pending). 回傳的物件就是這一輪拿走的，reapplyWritten 會往裡面加 */
export function takePending() {
  uploading = pending;
  pending = {};
  return uploading;
}

/**
 * The sync wrote everything it took. 有 SYNC_META_TAB 時帶這次寫進試算表的列（mergeTable 回傳的 written，依表）
 * 和寫入後的版本號、token，下一次讀試算表時用 reapplyWritten 確認。
 */
export function settlePending(byTable = {}, rev = 0, token = '') {
  uploading = {};
  scheduleSave('pending');
  if (nextSeen) { seen = { ...seen, ...nextSeen }; nextSeen = null; scheduleSave('seen'); }
  const t = Object.fromEntries(Object.entries(byTable).filter(([, w]) => w && Object.keys(w).length));
  if (Object.keys(t).length || written.tables) {
    written = Object.keys(t).length ? { rev, token, tables: t } : {};
    scheduleSave('written');
  }
}

/** Put keys back after a failed sync. */
export function restorePending() {
  pending = withKeys(pending, uploading);
  uploading = {};
  nextSeen = null;
  scheduleSave('pending');
}

/** `later` plus the keys of `earlier`; for a key in both, `later` says what happened to it. */
function withKeys(later, earlier) {
  const out = {};
  for (const name of new Set([...Object.keys(earlier), ...Object.keys(later)])) {
    const { up = [], del = [] } = later[name] ?? {};
    const cur = (out[name] = { up: new Set(up), del: new Set(del), base: {} });
    for (const k of earlier[name]?.up ?? []) if (!cur.del.has(k)) cur.up.add(k);
    for (const k of earlier[name]?.del ?? []) if (!cur.up.has(k)) cur.del.add(k);
    // 只改幾格的記錄：兩邊都是只改幾格就合起來（同一格用 earlier 的，比較早＝真正改之前的值）；有一邊是整列就整列
    const lb = later[name]?.base ?? {};
    const eb = earlier[name]?.base ?? {};
    const inL = new Set(up);
    const inE = new Set(earlier[name]?.up ?? []);
    for (const k of cur.up) {
      const b = inL.has(k) && inE.has(k) ? (lb[k] && eb[k] ? { ...lb[k], ...eb[k] } : null) : inL.has(k) ? lb[k] : eb[k];
      if (b) cur.base[k] = b;
    }
  }
  return out;
}

/** 換一份試算表：上次寫進舊表的紀錄、看過的版本跟新表無關 */
export function forgetWritten() {
  written = {};
  seen = {};
  nextSeen = null;
  scheduleSave('written', 'seen');
}

/** 兩列內容一樣（都沒有也算） */
const same = (a, b) => a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

/** 一列的雜湊（比對用）；沒有這列是 '' */
function rowHash(row) {
  if (!row) return '';
  const s = JSON.stringify(row);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${s.length}.${(h >>> 0).toString(36)}`;
}

/**
 * 上次同步寫進試算表的列，這次讀回來檢查（同步開始、合併之前呼叫；rev、token 是這次讀到的 SYNC_META_TAB）。
 * 版本號還是上次寫的那一號、token 卻不是我們的：別台跟我們同時寫，而且它用我們寫之前的資料整頁覆寫，蓋掉了我們寫的。
 * 這時又變回寫之前樣子的列重新上傳；變成第三種樣子的是它也改了同一列，後寫的為準。版本號之後又變了就分不出來，不重傳。
 * 要重新上傳的 key 加進這一輪拿走的（takePending 回傳的那份）。回傳重新上傳幾筆。來源：color-picker。
 */
export function reapplyWritten(remote, rev, token) {
  const w = written;
  written = {};
  scheduleSave('written');
  if (!w.tables || rev !== w.rev || token === w.token) return 0;
  let n = 0;
  for (const [table, keys] of Object.entries(w.tables)) {
    if (!SCHEMA[table]) continue;
    const now = new Map((remote[table] || []).map((r) => { const x = normalizeRow(table, r); return [rowKey(table, x), x]; }));
    for (const [k, [before, after]] of Object.entries(keys)) {
      if (rowHash(now.get(k)) !== before) continue;
      const cur = uploading[table];
      if (cur?.up.has(k) || cur?.del.has(k)) continue; // 這一輪本來就要傳（比較新）
      markKey(uploading, table, k, !after);
      n++;
    }
  }
  if (n) scheduleSave('pending');
  return n;
}

/**
 * 編號重複的修正（兩台同時新增，各自拿到同一個號碼，例如單號）：依 order 排，第一個留著，後面的改成 next(列) 給的號碼。
 * 規則固定，每台算出來一樣。平常沒有重複，只掃一遍。回傳 [{ row, from, to }]。來源：color-picker。
 */
export function renumberDuplicates(table, field, { order, next, norm = (v) => v }) {
  const keys = tables[table].map((r) => norm(r[field])).filter(Boolean);
  if (new Set(keys).size === keys.length) return [];
  const used = new Set();
  const fixes = [];
  for (const r of all(table).sort(order)) {
    const k = norm(r[field]);
    if (!k) continue;
    if (!used.has(k)) { used.add(k); continue; }
    const to = next(r);
    update(table, r.id, { [field]: to });
    used.add(norm(to));
    fixes.push({ row: r, from: r[field], to });
  }
  return fixes;
}

/** 這台有沒有任何同步的資料（含設定） */
export function hasData() {
  return SYNCED_TABLES.some((t) => tables[t].length > 0);
}

export function hasPending() {
  return Object.values(pending).some((v) => v.up.size || v.del.size);
}

export function pendingCount() {
  return Object.values(pending).reduce((n, v) => n + v.up.size + v.del.size, 0);
}

/** Mark every synced row as changed (first push to a new sheet, after import). */
export function markAllPending() {
  for (const name of SYNCED_TABLES) {
    for (const r of tables[name]) markChanged(name, rowKey(name, r), false);
  }
}

/**
 * 試算表讀來的列 → Map(key → 列)。直接在試算表打的列可能沒有 id、或複製出重複的 id：
 * 沒有 id 的補新的 id；重複的，內容一樣就只留一列，不一樣的後面那列換新的 id（兩列都留著）。
 * 用別的欄位當 key 的表（settings 的 key），沒有 key 的列沒有意義，略過；重複的用後面那列。
 * fixed：有補或換 id（要寫回試算表）。issues：給使用者看的說明。來源：color-picker。
 */
function remoteRows(table, remote) {
  const s = SCHEMA[table];
  const keyCol = s.key || 'id';
  const idKeyed = keyCol === 'id' && 'id' in s.columns;
  const named = typeof keyCol === 'string' && !idKeyed;
  const hasId = (n) => (textId(table) ? !!n.id : n.id > 0);
  const byKey = new Map();
  const extras = new Map(); // key（補好 id 之後的）→ 使用者自己加的欄位
  const issues = [];
  let fixed = false;
  let noId = 0;
  const put = (k, n, raw) => {
    byKey.set(k, n);
    if (raw[EXTRA_CELLS]) extras.set(k, raw[EXTRA_CELLS]); else extras.delete(k);
  };
  let local = null; // 這台的 id：第一次要補 id 時才算，之後每補一個不用再掃整張表
  const fresh = (n) => { const id = nextId(table, byKey, (local ??= localIds(table))); fixed = true; return { ...n, id }; };
  for (const raw of remote) {
    let n = normalizeRow(table, raw);
    if (idKeyed && !hasId(n)) { n = fresh(n); noId++; }
    if (named && !n[keyCol]) { issues.push(tr('db.issueNoKey', { table, key: keyCol })); continue; }
    let k = rowKey(table, n);
    if (byKey.has(k)) {
      if (same(byKey.get(k), n)) { issues.push(tr('db.issueSameRow', { table, key: k })); continue; }
      if (!idKeyed) { issues.push(tr('db.issueDupKey', { table, key: k })); put(k, n, raw); continue; }
      n = fresh(n);
      issues.push(tr('db.issueDupId', { table, id: k, newId: n.id }));
      k = rowKey(table, n);
    }
    put(k, n, raw);
  }
  if (noId) issues.push(tr('db.issueNoId', { table, n: noId }));
  return { byKey, extras, issues, fixed };
}

/**
 * 合併分兩步：planMerge 只算（不動這台的資料），試算表寫成功後 commitMerge 才把結果套回這台。
 * 寫失敗（網路斷了、別人同時在寫要重讀）時這台的資料完全沒動、修改還在待同步，下次重算一樣的結果（衝突也一樣算得出來）。
 *
 * planMerge(table, remote, taken)：
 *   remote: rows read from the sheet
 *   taken:  keys this sync is pushing (from takePending)
 * 回傳 { toWrite: 試算表的列＋這台這一輪的修改（要寫回試算表的整份）, remoteDirty: toWrite 跟試算表不一樣,
 *   conflicts: [{ local, remote, merged? }], written: { key: [寫之前的雜湊, 寫進去的雜湊] }（見 settlePending）,
 *   issues: 試算表裡修正過的問題（給使用者看） }，另外帶 commitMerge 要用的東西。
 * 標成改過、但這台沒有那列（存不進去、被還原了）的 key 不動試算表的：只有明確的刪除才刪。
 * 有 version 的表：這台改的列，試算表上的版本跟上次同步看到的不同（也不是這台的版本），就是別人同時改了：
 *   留試算表的，這台的放進 conflicts。沒看過的列（升級前的資料）照舊以這台為準。
 * 有 updatedAt 的表（bpack、headack 的 updated_at）：最後編輯的為準——試算表上那列的修改時間比這台的新，留試算表的；
 *   上次同步還在、這次試算表上沒有的列是別台刪掉了，刪除為準（不會再被這台加回去）。兩種都放進 conflicts。
 * merge: 'fields' 的表（bpack、headack）：改過的列只套改了的那幾格，見 mergeFields。
 * 試算表上的列跟這台的一模一樣時，放的是這台原本的物件（之後比對 a === b 就成立，不用再 JSON.stringify）。
 */
export function planMerge(table, remote, taken) {
  const s = SCHEMA[table];
  const key = (r) => rowKey(table, r);
  const ver = s.version;
  const upd = s.updatedAt;
  const localByKey = new Map(tables[table].map((r) => [key(r), r]));
  const { byKey: remoteByKey, extras, issues, fixed } = remoteRows(table, remote);
  const merged = new Map();
  const unchanged = new Set(); // 這台的那列跟試算表的一模一樣（merged 放的是這台的物件）
  for (const [k, r] of remoteByKey) {
    const mine = localByKey.get(k);
    if (mine && same(mine, r)) { merged.set(k, mine); unchanged.add(k); } else merged.set(k, r);
  }
  const conflicts = [];
  overlay({ table, merged, remoteByKey, localByKey, conflicts, base: seen[table] }, taken, true);
  // 使用者自己加的欄位跟著試算表上原本那一列（這台改過的列也是）；只放在要寫的這份，本機的列不帶
  const toWrite = [...merged].map(([k, r]) => (extras.has(k) ? { ...r, [EXTRA_CELLS]: extras.get(k) } : r));
  const writtenKeys = {};
  if (taken) {
    for (const k of [...taken.up, ...taken.del]) {
      const h = [rowHash(remoteByKey.get(k)), rowHash(merged.get(k))];
      if (h[0] !== h[1]) writtenKeys[k] = h;
    }
  }
  const sameAsRemote = (k, r) => { const theirs = remoteByKey.get(k); return r === theirs || (unchanged.has(k) && r === localByKey.get(k)) || same(r, theirs); };
  const remoteDirty = fixed || merged.size !== remote.length || [...merged].some(([k, r]) => !sameAsRemote(k, r));
  const seenNext = ver || upd ? Object.fromEntries([...merged].map(([k, r]) => [k, r[ver || upd] ?? ''])) : null;
  return { table, toWrite, remoteDirty, conflicts, written: writtenKeys, issues, merged, remoteByKey, seen: seenNext, epoch };
}

/**
 * 把 planMerge 算好的結果套回這台（試算表寫成功之後）：同步開始後才改的（還在 pending）疊在上面，下一輪再寫。
 * 有 version／updatedAt 的表記下這次試算表上的版本（settlePending 才算數）。回傳這台的資料有沒有變。
 * 算完之後這台的資料被整個清掉或換掉了（登出、換帳號、匯入備份）就不套：不會把清掉的資料又放回來。
 */
export function commitMerge(plan) {
  const { table } = plan;
  if (plan.epoch !== epoch) return false;
  const before = tables[table];
  const localByKey = new Map(before.map((r) => [rowKey(table, r), r]));
  const merged = new Map(plan.merged);
  overlay({ table, merged, remoteByKey: plan.remoteByKey, localByKey, conflicts: null, base: null }, pending[table], false);
  if (plan.seen) (nextSeen ??= {})[table] = plan.seen;
  let localChanged = merged.size !== before.length;
  tables[table] = [...merged].map(([k, r]) => {
    const mine = localByKey.get(k);
    if (r === mine) return r;
    if (mine && same(r, mine)) return mine; // 一樣就留原本的物件
    localChanged = true;
    return r;
  });
  if (localChanged) scheduleSave(table);
  return localChanged;
}

/**
 * 把這台的修改（p：{ up, del, base }）疊到 merged 上。check：這一輪要寫上去的修改（看衝突）；
 * false：同步途中才改的（直接疊上去，下一輪再決定）。
 */
function overlay({ table, merged, remoteByKey, localByKey, conflicts, base }, p, check) {
  if (!p) return;
  const s = SCHEMA[table];
  const ver = s.version;
  const upd = s.updatedAt;
  const hook = mergeRowHooks[table];
  // merge: 'fields'：只把這台改的那幾格套到試算表最新的那列上，其他格用試算表的。
  // 同一格兩邊都改了（試算表那格已經不是改之前的值）才看 updatedAt：試算表的比較新就留試算表的那格。
  // 試算表上已經沒有那列：別台刪掉了，刪除為準（那列是改過的舊列，一定曾經在試算表上）。
  const mergeFields = (k, r, fields) => {
    const cur = merged.get(k);
    if (!cur) {
      if (check) conflicts.push({ local: r, remote: null });
      else merged.set(k, r); // 同步途中才改的：留著，下一輪再決定
      return;
    }
    const remoteNewer = check && !!upd && String(cur[upd] ?? '') > String(r[upd] ?? '');
    const out = { ...cur };
    let lost = false;
    for (const f of Object.keys(fields)) {
      if (f === upd || !Object.hasOwn(s.columns, f)) continue;
      if (!remoteNewer || sameVal(cur[f], fields[f])) out[f] = r[f];
      else lost = true;
    }
    if (upd && !remoteNewer) out[upd] = r[upd];
    const row = normalizeRow(table, out);
    // normalize 把套上去的格又改掉（headack：別台已經補了結束時間，「忘了結束時間」不成立）也算沒採用
    if (Object.keys(fields).some((f) => f !== upd && Object.hasOwn(s.columns, f) && out[f] === r[f] && !sameVal(row[f], r[f]))) lost = true;
    if (lost && check) conflicts.push({ local: r, remote: cur, merged: row });
    merged.set(k, hook ? hook(row, remoteByKey.get(k)) : row);
  };
  for (const k of p.del) merged.delete(k);
  for (const k of p.up) {
    const r = localByKey.get(k);
    if (!r) continue;
    const theirs = remoteByKey.get(k);
    const fields = s.merge === 'fields' ? p.base?.[k] : null;
    if (fields) { mergeFields(k, r, fields); continue; }
    if (check && ver && theirs && base?.[k] !== undefined && theirs[ver] !== base[k] && theirs[ver] !== r[ver] && !same(theirs, r)) { conflicts.push({ local: r, remote: theirs }); continue; }
    if (check && upd) {
      if (!theirs && base?.[k] !== undefined) { conflicts.push({ local: r, remote: null }); continue; }
      if (theirs && String(theirs[upd] ?? '') > String(r[upd] ?? '')) { conflicts.push({ local: r, remote: theirs }); continue; }
    }
    merged.set(k, hook ? hook(r, theirs) : r);
  }
}

/**
 * planMerge＋commitMerge 一次做完（馬上套回這台，不等試算表寫完）：網站自己的測試、或不寫試算表的合併用。
 * 回傳 planMerge 的結果加上 localChanged。同步（js/cloud/sync.js）分開呼叫：寫成功才套。
 */
export function mergeTable(table, remote, taken) {
  const plan = planMerge(table, remote, taken);
  return { ...plan, localChanged: commitMerge(plan) };
}

/** 刪除所有資料（設定保留）：照一般刪除記成待同步，試算表上的也會刪 */
export function deleteAll() {
  for (const t of DATA_TABLES) removeWhere(t, () => true);
  cleared();
}

/** Wipe everything on this device (sign-out / switch account). */
export function clearLocal() {
  tables = emptyTables();
  pending = {};
  uploading = {};
  seen = {};
  nextSeen = null;
  written = {};
  scheduleSave(...everything());
  saveNow();
  cleared();
}

/** For tests: replace state directly. */
export function _reset(data = {}) {
  tables = emptyTables();
  pending = {};
  uploading = {};
  seen = {};
  nextSeen = null;
  written = {};
  dirty.clear();
  saveFailed = null;
  for (const [k, v] of Object.entries(data)) tables[k] = v.map((r) => normalizeRow(k, r));
}

// ---------------------------------------------------------------- backup

const BACKUP_FORMAT = `${APP_ID}-backup`;
/** 備份會放的表：synced 的表，不含排隊中的紀錄（匯入舊備份會再送一次） */
const BACKUP_TABLES = SYNCED_TABLES.filter((t) => t !== 'pending_log');

/** 備份（JSON）。names：只放這幾張表（網站自己分類別匯出時用，例如 color-picker），預設全部 */
export function exportAll(names = BACKUP_TABLES) {
  const out = {};
  for (const name of names) if (BACKUP_TABLES.includes(name)) out[name] = tables[name];
  return { format: BACKUP_FORMAT, version: 1, exported_at: nowSQL(), tables: out };
}

/** 用備份取代 names 這幾張表（預設全部；全部變成待同步）。排隊中的紀錄不動（還沒送出去的照樣會送） */
export function replaceAll(backup, names = BACKUP_TABLES) {
  const src = backup?.tables;
  if (backup?.format !== BACKUP_FORMAT || !src) throw new Error(tr('db.notBackup'));
  for (const name of names) {
    if (!BACKUP_TABLES.includes(name)) continue;
    for (const r of tables[name]) markChanged(name, rowKey(name, r), true);
    tables[name] = Array.isArray(src[name]) ? src[name].map((r) => normalizeRow(name, r)) : [];
    for (const r of tables[name]) markChanged(name, rowKey(name, r), false);
  }
  cleared();
}
