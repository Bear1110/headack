// 網站設定（reze-helper 共用的 db.js、cloud/* 讀這裡）。共用檔的說明見 reze-helper 的 docs/cloud-sync.md。

import { MEDS_FORMAT, normalizeStoredRecord } from './schema.js';
import * as i18n from './i18n.js';

// 示範模式（設定頁「進入示範模式」）：用另一組 localStorage 鍵（hl.demo.*），跟真實紀錄完全分開，
// 也不載入 Google 登入（CLIENT_ID 空白 → 不會同步、不會碰到真實試算表）。切換時重新載入頁面。
export const DEMO_FLAG = 'hl.demoMode';
export const DEMO = (() => { try { return globalThis.localStorage?.getItem(DEMO_FLAG) === '1'; } catch { return false; } })();

export const APP_ID = 'headack';
export const APP_NAME = 'Headack';
// 新試算表的檔名：依當下介面語言
export const SPREADSHEET_TITLE = () => i18n.t('app.sheetTitle');

// 共用檔（ui.js、fontsize.js、install.js、cloud/* …）的字跟著網站目前的語言（reze-helper docs/i18n.md）：
// 放在 js/locales/*.js 的 reze.<key>。繁體中文用共用檔自己的預設（zh-TW.js 裡的是同一份，給 check-locales 對齊）；
// 簡體中文、英文、日文用 locales 的翻譯，找不到（i18n.t 回傳 key 本身）就回傳 undefined、用共用檔的中文
export const t = (key, vars) => {
  if (key === 'locale') return i18n.getLang();
  if (i18n.getLang() === 'zh-TW') return undefined;
  const k = `reze.${key}`;
  const s = i18n.t(k, vars);
  return s === k ? undefined : s;
};
// 給外國人用的網站：地區、時區讓 Google 用使用者帳號的預設
export const SPREADSHEET_LOCALE = null;
export const SPREADSHEET_TIME_ZONE = null;

// Google Cloud Console → API 和服務 → 憑證 → OAuth 2.0 用戶端 ID（網頁應用程式）。
// 用戶端 ID 本來就會公開在前端，放在這裡沒有安全問題；真正的保護是「已授權的 JavaScript 來源」設定。
const GOOGLE_CLIENT_ID = '663323479959-v4es8u8fl7j0o4qjk4ucn45cclkqdeq1.apps.googleusercontent.com';
export const CLIENT_ID = DEMO ? '' : GOOGLE_CLIENT_ID;

// drive.file：只能存取本網站建立或使用者親自選取的檔案（非敏感權限）
// openid email：顯示目前登入的帳號（多帳號使用者需要知道資料存在哪個帳號），並用於續期時的 login_hint
export const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email';

// 固定一份：網站自己建立、自己找回
export const SHEET_MODE = 'own';
export const PICKER_API_KEY = '';
export const LOG_TABS = [];

// 標記在試算表的 Drive appProperties 上，用來找回網站建立的那份檔案（舊版就是這個，不能改）
export const APP_PROPERTY = { key: 'headacheLog', value: '1' };

// localStorage：舊版的鍵都是 hl.*（示範模式 hl.demo.*）。登入（hl.token、hl.email）、試算表（hl.sheetId）、
// 上次同步（hl.lastSync）的鍵名不變，直接接上；紀錄（hl.records）和待送佇列（hl.outbox）第一次打開時搬成共用格式。
export const STORAGE_PREFIX = DEMO ? 'hl.demo' : 'hl';
export const LEGACY_KEYS = { records: `${STORAGE_PREFIX}.records` };
export const LEGACY_OUTBOX = { table: 'records', key: `${STORAGE_PREFIX}.outbox` };

// 試算表：紀錄在第一個分頁（sheetId 0，原本叫 records），設定在 sheetId 1。欄位靠標題名稱對應，
// 欄位說明見 js/schema.js 的 RECORD_COLUMNS。end_unknown 是後來加的：舊試算表會自動補在最右邊。
// 兩台同時改同一筆：逐格合併（merge: 'fields'），同一格都改了才看 updated_at（舊版的 patch 規則）。
export const TABLES = {
  records: {
    synced: true, sheetId: 0, title: 'records',
    columns: {
      id: 'text', start: 'text', end: 'text', intensity: 'nreal', type: 'text',
      locations: 'list', pain_quality: 'list', aura: 'list', symptoms: 'list',
      meds: 'any', med_effect: 'text', triggers: 'list', notes: 'text',
      pressure_hpa: 'nreal', pressure_change_24h: 'nreal', temp_c: 'nreal', humidity_pct: 'nreal',
      created_at: 'text', updated_at: 'text', end_unknown: 'text',
    },
    defaults: {},
    updatedAt: 'updated_at',
    merge: 'fields',
    normalize: normalizeStoredRecord,
    format: MEDS_FORMAT,
  },
  settings: {
    synced: true, sheetId: 1, title: 'settings', key: 'key',
    columns: { key: 'text', value: 'text' },
    defaults: {},
  },
};
export const RETIRED_SHEET_IDS = [];
export const SETTING_DEFAULTS = {};
export const SYNC_OPT_IN = false;
export const SYNC_META_TAB = null;

export const LISTS = {};
// 網站自己的圖示在 js/icons.js（headack 原本的那套）
export const ICONS = {};
