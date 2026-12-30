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
// 網站自己的圖示（線條 24×24、2px 筆畫、跟著文字顏色；自己繪製，無外部授權問題）。
// 跟 ui.js 共用圖示同名的（list、calendar、check、alert…）用這裡的，維持 headack 原本的樣子
export const ICONS = {
  log: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  stats: '<path d="M3 20h18M6.5 20v-8M12 20V5M17.5 20v-5"/>',
  settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z"/>',
  sleep: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  weather: '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M9 20h8a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 8.2 12.4 3.8 3.8 0 0 0 9 20z"/>',
  import: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  export: '<path d="M12 15V3M7 8l5-5 5 5M5 21h14"/>',
  demo: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>',
  language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  alert: '<path d="M12 3.5 22 20H2z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  github: '<path fill="currentColor" stroke="none" d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z"/>',
  theme: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  aura: '<path d="M2 12l3-5 3 10 3-10 3 10 3-10 3 10 2-5"/>',
  pill: '<rect x="2.5" y="7" width="19" height="10" rx="5"/><path d="M12 7v10"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
};
