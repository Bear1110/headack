// 網站設定（js/config.js）補好預設值的版本：共用檔都從這裡讀，預設值只寫在這一處。
// config.js 只要寫網站自己的（APP_ID、TABLES…），其他沒寫就用這裡的預設，舊網站的 config.js 不用補。
// 另外放 safeStorage：localStorage 用不了（無痕模式、空間滿了）時不丟錯的包裝。
//
// ★ 這個檔案是 reze-helper 共用的，網站不要改：要改設定就改 config.js。

import * as siteConfig from './config.js';
// 換個名字再讀：config.js 沒寫的選用設定，esbuild 建置時才不會警告（import-is-undefined）；行為跟直接讀一樣
const config = siteConfig;
/** config.js 有寫這個設定（就算寫 null 也算：SPREADSHEET_LOCALE 寫 null 是「不設」） */
const has = (name) => name in config;

// ---- 基本
/** 專案代號：localStorage 的鍵、備份檔格式、找回試算表的標記都用它 */
export const APP_ID = config.APP_ID;
/** 顯示名稱（試算表檔名、選表視窗的標題） */
export const APP_NAME = config.APP_NAME ?? APP_ID;
/** 資料表定義，見 config.js 的 TABLES */
export const TABLES = config.TABLES ?? {};
/** 停用的表用過的 sheetId */
export const RETIRED_SHEET_IDS = config.RETIRED_SHEET_IDS ?? [];
/** 設定還沒存過時的值（db.getSetting） */
export const SETTING_DEFAULTS = config.SETTING_DEFAULTS ?? {};
/** 自訂清單（js/lists.js） */
export const LISTS = config.LISTS ?? {};
/** 網站自己的圖示（js/ui.js 跟共用圖示合併） */
export const ICONS = config.ICONS ?? {};

// ---- 資料層（js/db.js）
/** localStorage 鍵的前綴（db.js、sync.js、auth.js 都用這個）。舊網站用過別的前綴（cp、fw、bp、hl）就在 config.js 填那個 */
export const STORAGE_PREFIX = config.STORAGE_PREFIX ?? APP_ID;
/** { 表名: 舊的 localStorage 鍵 }：舊版一張表一個 JSON 陣列的鍵，第一次載入時搬過來 */
export const LEGACY_KEYS = config.LEGACY_KEYS ?? {};
/** { table, key }：舊版的待送佇列，搬成待同步 */
export const LEGACY_OUTBOX = config.LEGACY_OUTBOX ?? null;
/** 紀錄分頁（js/logs.js） */
export const LOG_TABS = config.LOG_TABS ?? [];

// ---- Google 同步（js/cloud/）
export const CLIENT_ID = config.CLIENT_ID ?? '';
export const SCOPES = config.SCOPES ?? 'https://www.googleapis.com/auth/drive.file openid email';
/** 'own' 固定一份（預設）｜'pick' 使用者自己選 */
export const SHEET_MODE = config.SHEET_MODE ?? 'own';
/** true：使用者按「開啟雲端同步」才載入 Google 的程式 */
export const SYNC_OPT_IN = !!config.SYNC_OPT_IN;
/** 放版本號的隱藏分頁 { sheetId, title }，沒有是 null */
export const SYNC_META_TAB = config.SYNC_META_TAB ?? null;
/** 試算表 Drive 檔案上的標記（找回網站建立的那份） */
export const APP_PROPERTY = config.APP_PROPERTY ?? { key: APP_ID, value: '1' };
/** Google 檔案選擇器的 API 金鑰（'pick' 選別份才要） */
export const PICKER_API_KEY = config.PICKER_API_KEY ?? '';
/** 新表的檔名：字串，或函式（依介面語言取名，建表時才呼叫） */
export const SPREADSHEET_TITLE = config.SPREADSHEET_TITLE ?? APP_NAME;
/** 新表的地區、時區；config.js 寫 null 就讓 Google 用使用者帳號的預設 */
export const SPREADSHEET_LOCALE = has('SPREADSHEET_LOCALE') ? config.SPREADSHEET_LOCALE : 'zh_TW';
export const SPREADSHEET_TIME_ZONE = has('SPREADSHEET_TIME_ZONE') ? config.SPREADSHEET_TIME_ZONE : 'Asia/Taipei';

// ---------------------------------------------------------------- localStorage

/**
 * localStorage 的安全包裝：無痕模式、被瀏覽器擋、空間滿了都不丟錯（讀不到是 null，寫不進去回傳 false）。
 * 用在不重要、寫不進去也只是這次有效的東西（登入權杖、上次同步時間、選了哪份表）。
 * 資料本身（db.js 的表、待同步）不用這個：寫不進去要明講（db.onSaveError）。
 */
export const safeStorage = {
  get(key) {
    try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
  },
  /** value 是 null／undefined 就刪掉 */
  set(key, value) {
    try {
      if (value == null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, String(value));
      return true;
    } catch { return false; }
  },
  remove(key) {
    try { globalThis.localStorage?.removeItem(key); } catch { /* ignore */ }
  },
};
