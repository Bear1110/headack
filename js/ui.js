// 畫面共用的小工具（沿用 finance-watcher 的元件，見 docs/ui-guidelines.md）：
// 圖示、訊息、彈出視窗、疊在視窗上的確認、少數選項變按鈕、點一下看說明、表單視窗、打字確認、列印、下載、
// 手機清單表格（.m-list）、搜尋框、快速填入、縮圖、進行中的按鈕。
// CSP 不允許 inline script：按鈕一律用 data-action，由 app.js 的事件委派處理。

import { APP_ID, ICONS as SITE_ICONS, safeStorage } from './site.js';
import { fieldVisible, fieldLabel, changedFields } from './fields.js';
import { tr } from './strings.js';

/** 每台裝置自己記的設定（localStorage，不同步）：顯示方式、字體大小這類手機跟電腦習慣不一樣的。無痕模式之類存不了就這次有效 */
export const local = {
  get: (k, def) => safeStorage.get(`${APP_ID}.${k}`) ?? def,
  set: (k, v) => { safeStorage.set(`${APP_ID}.${k}`, v); },
};

export const $ = (sel, root = document) => root.querySelector(sel);
export const modal = document.getElementById('modal');

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 下拉選單的選項（option 標籤）：entries [[值, 顯示的字]]，cur 是選中的值（來源：shopdesk） */
export const optionsOf = (entries, cur) => entries.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`).join('');

/** data-* 屬性：{ id: 3, name: 'a' } → ` data-id="3" data-name="a"`（值是 null／undefined／'' 的不寫；來源：shopdesk） */
export const dataAttrs = (data = {}) => Object.entries(data).filter(([, v]) => v != null && v !== '').map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');

// toLocaleString 每次帶選項都要重建格式，統計頁數字一多就慢：每種小數位數共用一個（docs/speed.md；來源：shopdesk）
const numberFormats = new Map();
export function fmt(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return '—';
  const locale = tr('locale'); // 網站可以換語言（js/strings.js）
  const k = `${locale}|${digits}`;
  if (!numberFormats.has(k)) numberFormats.set(k, new Intl.NumberFormat(locale, { maximumFractionDigits: digits }));
  return numberFormats.get(k).format(v);
}

/** 停一下再做（打字搜尋、拉視窗大小）：連續呼叫只算最後一次（來源：color-picker） */
export const debounce = (fn, ms = 150) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/** 搜尋：任一欄位包含關鍵字（不分大小寫）；空字串都符合 */
export const matches = (q, ...fields) => !q || fields.some((f) => String(f ?? '').toLowerCase().includes(q.toLowerCase()));

// ---------------------------------------------------------------- 圖示

/** 線條圖示（24×24、stroke）。用法：<span data-icon="名稱"></span> 或 svgIcon('名稱')。共用的加在這裡，只有一個網站用的加在 config.js 的 ICONS */
export const ICONS = {
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  // 同步狀態：同一朵雲，加不同記號
  'cloud-check': '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z"/><path d="M9.5 13.5l2 2 3.5-3.5"/>',
  'cloud-up': '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z"/><path d="M12 16v-5M9.5 13.5 12 11l2.5 2.5"/>',
  'cloud-sync': '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z"/><path d="M9 14h.01M12 14h.01M15 14h.01"/>',
  'cloud-off': '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z"/><path d="M3 3l18 18"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  sparkles: '<path d="M12 3l1.9 5.8L20 10.7l-6.1 1.9L12 18.5l-1.9-5.9L4 10.7l6.1-1.9z"/><path d="M19 17v4M17 19h4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'arrow-right': '<path d="M5 12h14M12 5l7 7-7 7"/>',
  // 兩個以上網站用到的（shopdesk、manman、collections、finance-watcher）
  tick: '<path d="M20 6 9 17l-5-5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-9"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  share: '<path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  ...SITE_ICONS, // 網站自己的圖示在 config.js（同名蓋過上面的）
};

/** 用參照畫圖示：路徑只放一份在 applyIcons 加的 sprite 裡（#i-名稱） */
export const svgIcon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
/** 文字前面的小圖示 */
export const icon = (name) => `<span class="i">${svgIcon(name)}</span>`;

export function applyIcons(root = document) {
  if (!document.getElementById('icon-sprite')) {
    const symbols = Object.entries(ICONS).map(([name, paths]) =>
      `<symbol id="i-${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</symbol>`).join('');
    document.body.insertAdjacentHTML('afterbegin', `<svg id="icon-sprite" width="0" height="0" style="position:absolute" aria-hidden="true">${symbols}</svg>`);
  }
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (ICONS[el.dataset.icon]) el.innerHTML = svgIcon(el.dataset.icon);
  });
}

/** 列上的圖示按鈕：[圖示, 樣式, 文字的 key（js/strings.js）]；文字是 tooltip 也是螢幕閱讀器念的名字 */
const ROW_ACTIONS = {
  edit: ['pencil', 'btn-outline', 'ui.edit'],
  delete: ['trash', 'btn-danger', 'ui.delete'],
  view: ['list', 'btn-outline', 'ui.view'],
  print: ['printer', 'btn-outline', 'ui.print'],
  copy: ['copy', 'btn-outline', 'ui.copy'],
};
/** rowBtn('edit', 'edit-item', { id: 3 }) → 有 data-action="edit-item" data-id="3" 的圖示按鈕 */
export const rowBtn = (kind, action, data = {}, label = tr(ROW_ACTIONS[kind][2])) => {
  const [name, cls] = ROW_ACTIONS[kind];
  return `<button type="button" class="btn ${cls} btn-sm btn-icon" title="${label}" aria-label="${label}" data-action="${action}"${dataAttrs(data)}>${svgIcon(name)}</button>`;
};

/** 小圖。沒有圖就放空框，讓每列對齊；title 是空框滑過時的說明，cls 是額外的 class（打不開時換成空框也保留；來源：shopdesk） */
export const thumb = (url, title = '', cls = '') => (url
  ? `<img class="thumb ${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
  : `<span class="thumb thumb-empty ${cls}"${title ? ` title="${esc(title)}"` : ''}></span>`);

// 圖片網址讀不到（過期、被擋）：換成空框，不要留一塊白的或破圖
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.classList.contains('thumb')) img.replaceWith(Object.assign(document.createElement('span'), { className: img.className.replace('thumb', 'thumb thumb-empty') }));
}, true);

// ---------------------------------------------------------------- 說明

/** 標題旁的 ⓘ：說明放在 title，滑鼠移上去或手機點一下會顯示（initTapTips）。只能是純文字 */
export const info = (text) => `<span class="info" title="${esc(text)}">ⓘ</span>`;
/** 比較長的教學：收起來，點開才看 */
export const guide = (summary, html) => `<details class="guide"><summary>${esc(summary)}</summary><div>${html}</div></details>`;
/** 溫和的提示框：一個圖示＋一段話（html 自己 esc）。cls：soft-warn（黃）、soft-bad（紅）；來源：manman */
export const softNote = (iconName, html, cls = '') => `<div class="soft-note ${cls}">${icon(iconName)}<div>${html}</div></div>`;
/** 詳細頁最上面「‹ 回到清單」：連結到上一層的網址（每個畫面一個網址，見 docs/ui-guidelines.md；來源：manman、shopdesk、finance-watcher） */
export const backLink = (href, text) => `<a class="back-link" href="${esc(href)}">${icon('chevron-left')}${esc(text)}</a>`;

/** 篩選膠囊（.filter-chip，放在 .filter-chips 裡）：data 是其他 data-* 屬性 */
export const filterChip = ({ action, label, count, on = false, data = {}, cls = '' }) =>
  `<button type="button" class="filter-chip ${on ? 'active' : ''} ${cls}" data-action="${action}"${dataAttrs(data)} aria-pressed="${on}">${esc(label)}${count == null ? '' : ` ${count}`}</button>`;

/**
 * 搜尋框＋自己的 ✕（瀏覽器內建的很小、各家長得不一樣；來源：finance-watcher）。沒打字時 ✕ 藏起來（css）。
 * 按 ✕ 清空並送出 input 事件，照常走你的搜尋（打字時只重畫列表、保留游標，見範例 renderItems）
 */
export const searchField = ({ id, value = '', placeholder = tr('ui.searchPlaceholder'), label = tr('ui.search') }) => `<div class="search-field">
  <input id="${esc(id)}" type="search" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" autocomplete="off">
  <button type="button" class="search-clear" aria-label="${esc(tr('ui.searchClear'))}">${svgIcon('x')}</button></div>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest('.search-clear');
  const input = b?.parentElement.querySelector('input');
  if (!input) return;
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
});

/**
 * 進行中的按鈕：加 .is-busy＋disabled＋aria-busy（有圖示的圖示轉圈，沒圖示的前面加一個轉圈），做完（成功或失敗）一定拿掉。
 * 進行中再按不會再跑一次（回傳 undefined）。回傳 fn 的結果。來源：finance-watcher 的 withBusy／setBusy。
 *   withBusy(btn, () => sync.syncNow())
 */
export async function withBusy(btn, fn) {
  if (!btn) return fn();
  if (btn.disabled) return undefined;
  if (lastTap) lastTap.saved = true; // 跟 guardSubmit 一樣：連按兩下的第二下不要點到剛換上來的按鈕
  btn.classList.add('is-busy');
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  let spin = null;
  if (!btn.querySelector(':scope > .i')) {
    spin = Object.assign(document.createElement('span'), { className: 'spinner' });
    spin.setAttribute('aria-hidden', 'true');
    btn.prepend(spin);
  }
  try { return await fn(); } finally {
    btn.classList.remove('is-busy');
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    spin?.remove();
  }
}

// ---------------------------------------------------------------- 手機清單表格（.m-list；來源：finance-watcher）

/**
 * <table class="m-list">：電腦是一般表格；手機（< 600px）每列變成一塊，不用左右滑（css）。
 * 每格自動帶表頭的字（data-label，表頭有 data-short 就用短的）和表頭的 data-m（放哪裡）：
 *   top：第一行左邊（名稱、日期）；end：第一行右邊（最重要的數字）；wide：自己一行（備註）；act：按鈕（靠右）；
 *   end-act：第一行最右邊的按鈕（短的列）；hide：手機不顯示；沒寫：下面一格一格、上面有小標。
 * 畫面照常輸出 <tr>，新加的列自動貼上（initListTables 開機呼叫一次）。
 * 月報酬這種矩陣，左右滑才看得懂的，用 <table class="scroll-grid">（手機左右滑、第一欄固定）。
 */
const listHeads = new WeakMap(); // 表格 → { ths, labels }：表頭每張表算一次，之後只貼新加的列
function listHead(table) {
  let h = listHeads.get(table);
  if (!h) {
    const ths = [...(table.tHead?.rows[0]?.cells || [])];
    h = { ths, labels: ths.map((th) => th.dataset.short || th.textContent.replace('ⓘ', '').trim()) };
    listHeads.set(table, h);
  }
  return h;
}
function labelListRow(row, { ths, labels }) {
  let col = 0;
  for (const td of row.cells) {
    const i = col;
    col += td.colSpan;
    if (!ths[i] || td.colSpan > 1) continue;
    if (labels[i]) td.dataset.label = labels[i];
    if (ths[i].dataset.m) td.dataset.m = ths[i].dataset.m;
  }
}
function labelListTable(table) {
  const h = listHead(table);
  for (const row of table.querySelectorAll('tbody tr, tfoot tr')) labelListRow(row, h);
}

/** 開機呼叫一次：現在和之後畫出來的 .m-list 都會貼好標籤（只貼新加的列；格子裡的字變了不算） */
export function initListTables(root = document.body) {
  root.querySelectorAll('table.m-list').forEach(labelListTable);
  const SECTIONS = new Set(['THEAD', 'TBODY', 'TFOOT']);
  new MutationObserver((muts) => {
    const tables = new Set(); // 整張表要重貼的（新的表、換了表頭）
    const rows = []; // 只要貼這一列的（tbody.innerHTML = … 換列）
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.nodeName === 'TR' || SECTIONS.has(n.nodeName)) {
          const t = n.closest('table');
          if (!t?.matches('.m-list')) continue;
          if (n.nodeName === 'THEAD' || n.parentNode?.nodeName === 'THEAD') { listHeads.delete(t); tables.add(t); } // 換了表頭
          else if (n.nodeName === 'TR') rows.push([t, n]);
          else tables.add(t);
        } else if (n.matches('table.m-list')) tables.add(n);
        else n.querySelectorAll('table.m-list').forEach((x) => tables.add(x));
      }
    }
    tables.forEach(labelListTable);
    for (const [t, row] of rows) if (!tables.has(t)) labelListRow(row, listHead(t));
  }).observe(root, { childList: true, subtree: true });
}

// ---------------------------------------------------------------- 訊息、視窗

/** 開著的視窗在瀏覽器最上層（top layer），z-index 蓋不過；popover 重開一次就會在它上面 */
export function raise(el) {
  if (!el.showPopover) return;
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover();
}

/** 訊息浮在開著的視窗上面：視窗打開、疊上確認之後再拉一次 */
const raiseToasts = () => raise(document.getElementById('toast-container'));

/** 同時最多幾則訊息：手機上連續操作時疊成三四則會蓋住清單 */
const TOAST_MAX = 2;

/** 超過 TOAST_MAX 則：先收最舊的一般訊息，有按鈕（復原）的最後才收；剛出現的 keep 不收 */
function trimToasts(container, keep) {
  const shown = [...container.children].filter((x) => x !== keep);
  while (shown.length + 1 > TOAST_MAX && shown.length) {
    const old = shown.find((x) => !x.classList.contains('toast-action')) ?? shown[0];
    shown.splice(shown.indexOf(old), 1);
    old.remove();
  }
}

/**
 * 短訊息。type：success | error | info。
 * 一般訊息預設 3 秒後消失（timeout 可改，例如存不進去的錯誤停久一點）。action: { label, run } 加一個按鈕（例如「復原」），
 * 留久一點讓人來得及按：預設 8 秒（timeout: 0 表示按了才消失）。id 相同的訊息不重複出現。
 * 同時最多 TOAST_MAX（2）則：多的先收舊的，有按鈕的優先留著。
 */
export function toast(message, type = 'success', { action, id, timeout } = {}) {
  if (id && document.getElementById(id)) return;
  const container = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  if (id) t.id = id;
  const text = document.createElement('span');
  text.textContent = message;
  t.appendChild(text);
  if (action) {
    t.classList.add('toast-action');
    // 有按鈕的停得比較久：連續操作時只留最新一則有按鈕的，不要疊成一排蓋住畫面（有 id 的是系統通知，不收）
    for (const old of container.querySelectorAll('.toast-action:not([id])')) old.remove();
  }
  container.appendChild(t);
  trimToasts(container, t);
  raiseToasts();
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { t.remove(); action.run(); });
    t.appendChild(btn);
  }
  // 沒有按鈕的不能「按了才消失」（沒得按）：timeout 0 當作沒給
  const ms = action ? (timeout ?? 8000) : (timeout || 3000);
  if (ms) {
    t.style.animation = `slideIn 0.25s ease, fadeOut 0.3s ease ${Math.max(0, ms - 300) / 1000}s forwards`;
    setTimeout(() => t.remove(), ms);
  } else t.style.animation = 'slideIn 0.25s ease';
}

/**
 * 做完一件事（刪除、整批修改）的訊息，帶一顆「復原」（tr('ui.undo')）。undo 可以直接給 db.recordChanges(…) 的結果：
 * 是 null（什麼都沒改）就只顯示訊息、沒有按鈕。undo 可以是 async。
 * 按下復原：跑 undo → 有給 render 就重畫 → done 有給就再顯示一則（true 是 tr('ui.undone')「已復原」，字串就用那段字）。
 * type 預設 info，timeout 同 toast（有按鈕預設 8 秒）；label 換按鈕字（「整批復原」之類）。
 *   toastUndo(`已刪除「${item.name}」`, db.recordChanges(() => db.remove('items', id)), { render });
 */
export function toastUndo(message, undo, { render, done = false, type = 'info', timeout, label = tr('ui.undo') } = {}) {
  if (!undo) return toast(message, type, { timeout });
  const run = async () => {
    await undo();
    render?.();
    if (done) toast(done === true ? tr('ui.undone') : done);
  };
  toast(message, type, { timeout, action: { label, run } });
}

/**
 * 資料層的提示，每個網站都一樣，開機呼叫一次（db、sync 由網站傳進來，ui.js 不 import 它們）：
 * - db.onSaveError：這台存不進去（通常是空間滿了）要明講還沒存好，不能默默失敗（停 30 秒）
 * - sync.takeIssues()：同步時在試算表上發現、已經修好的問題（缺 id、重複的列），列前三個（停 15 秒）
 * 沒有雲端同步的網站只給 db。
 *   initDataToasts({ db, sync });
 */
export function initDataToasts({ db, sync } = {}) {
  db?.onSaveError((e) => e && toast(tr('ui.storageFull'), 'error', { id: 'save-error', timeout: 30000 }));
  sync?.onStatus(() => {
    const fixed = sync.takeIssues();
    if (!fixed.length) return;
    const list = fixed.slice(0, 3).join(tr('sync.fixedSep')) + (fixed.length > 3 ? '…' : '');
    toast(tr('sync.fixed', { n: fixed.length, list }), 'info', { id: 'sync-fixed', timeout: 15000 });
  });
}

/** 看得到、能填的欄位（不算勾選、選檔、拉桿、按鈕這種不用打字的，也不算唯讀的） */
const NO_TYPING = ['hidden', 'checkbox', 'radio', 'color', 'file', 'range', 'button', 'submit', 'reset', 'image'];
const isField = (el) => !el.disabled && !el.readOnly && !NO_TYPING.includes(el.type) && el.getClientRects().length;

/**
 * 手機上主要按鈕放哪：要打字的放右上角（鍵盤會擋住下面）；沒有要打字的（確認視窗）放下面跟「取消」一起（css 的 .modal-confirm）。
 * 看畫面上現在看得到的欄位：開的時候、改了欄位（showIf 冒出／收起欄位）、展開收合（<details>）之後各算一次
 */
function placeSave(box) {
  box.classList.toggle('modal-confirm', ![...box.querySelectorAll('input, textarea')].some(isField));
}

/**
 * 開視窗時焦點放哪：有滑鼠的電腦放在第一個欄位（可以直接打字）；手機放在視窗本身，
 * 不要一打開就跳鍵盤，也不會框住標題列的 ✕ 或「儲存」（它們是第一個能按的東西）。
 * 要指定某一欄（例如新增時先填金額）就在開完視窗後自己 focus 那一欄。
 */
export function focusFirstField(box) {
  const first = [...box.querySelectorAll('input, textarea, select')].find(isField);
  if (first && matchMedia('(hover: hover) and (pointer: fine)').matches) first.focus();
  else { box.tabIndex = -1; box.focus({ preventScroll: true }); }
}

/** 「id 或元素」都收：openDialog('x')、new ListSelect('card') */
const elOf = (x) => (typeof x === 'string' ? document.getElementById(x) : x);

/**
 * 視窗打開後的共同收尾（#modal、寫在頁面裡的視窗）：打開、手機上主要按鈕放哪、焦點、訊息拉到視窗上面。
 * 主要按鈕等下一個畫面前才算一次：呼叫的人（formModal 的 showIf）先把欄位藏好
 */
function showDialog(d, box) {
  if (!d.open) d.showModal();
  requestAnimationFrame(() => placeSave(box));
  focusFirstField(box);
  raiseToasts();
}

/** 打開共用的 #modal：放入內容、套圖示與按鈕組、把訊息拉到視窗上面。內容最外層要是 .modal */
export function openModal(html) {
  guardClose(null); // 換了內容：上一個表單的「填了東西」不算
  modal.innerHTML = html;
  applyIcons(modal);
  initSegmented(modal);
  const box = $('.modal', modal);
  // 展開收合（<details>）之後要不要打字的欄位會變：有 details 才聽（toggle 不會往上冒泡：用 capture）
  if (box.querySelector('details')) box.addEventListener('toggle', () => placeSave(box), true);
  showDialog(modal, box);
}
/** 直接關掉 #modal（存好之後、程式要關的時候用；不問「填了東西」） */
export const closeModal = () => modal.close();

/**
 * 自己組的視窗（openModal）也要「填了東西按關閉、Esc、點外面時先問」：開完視窗後呼叫 guardClose(() => 有沒有填東西)。
 * 存好之後用 closeModal() 關（不問）。下一次 openModal、視窗關掉時自動取消。formModal 已經接好（比打開時的值，改回去就不算）
 */
export function guardClose(isDirty) { dialogDirtyFn.set(modal, isDirty || NEVER_DIRTY); }

/** 使用者要關 #modal（✕、取消、Esc、點外面都已經接好）：填了東西就先疊一個確認問要不要放棄。回傳 Promise<boolean>（有沒有關） */
export const dismissModal = () => dismissDialog(modal);

/**
 * 視窗標題列：手機上是 ✕｜標題｜儲存（saveLabel 有給才有儲存鈕）。subtitle：標題下面一句話（純文字），
 * 例如「不確定的空著就好」、單號·客戶名
 */
export const modalHeader = (title, saveLabel = '', subtitle = '') => `<div class="modal-header"><h3>${esc(title)}</h3>
  ${saveLabel ? `<button type="submit" class="btn btn-primary btn-sm modal-header-save">${esc(saveLabel)}</button>` : ''}
  <button type="button" class="modal-close" data-action="close-modal" aria-label="${esc(tr('ui.close'))}">×</button></div>${
  subtitle ? `<p class="form-hint modal-subtitle">${esc(subtitle)}</p>` : ''}`;

// ---- 疊在視窗上的確認（#confirm）

let overPending = null; // 等待中的 confirmOver 的 resolve

/** #confirm：index.html 有就用（`<dialog id="confirm" class="modal-overlay">`，放在 #modal 後面），沒有就建一個 */
function confirmDialog() {
  let d = document.getElementById('confirm');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'confirm';
    d.className = 'modal-overlay';
    document.body.appendChild(d);
  }
  if (!d.dataset.ready) {
    d.dataset.ready = '1';
    d.addEventListener('close', () => { const r = overPending; overPending = null; r?.(d.returnValue === 'ok'); });
    d.addEventListener('click', (e) => { if (e.target === d) { e.stopPropagation(); d.close(); } }); // 點外面＝取消
  }
  return d;
}

/**
 * 疊在已經開著的視窗上的確認（#confirm）：底下的表單留著，按取消回去繼續改。回傳 Promise<boolean>（取消、Esc、點外面是 false）。
 * 用在：表單填到一半要關（formModal 已經自動問）、換帳號（sync.onAccountChange）、存檔前再確認一次（表單的 onSave 裡 await）。
 * 沒有視窗開著也能用。body、items（列幾點）是純文字。danger：確定鈕是紅的，焦點放在取消（避免手滑按 Enter）。
 * 不用疊在視窗上的確認用 confirmModal（會改東西但救得回來）／confirmTyped（救不回來，要打字）
 *   if (!(await confirmOver({ title: '結帳 3 張出貨單？', items: ['結帳後不能改'], confirm: '結帳', cancel: '返回' }))) return;
 */
export function confirmOver({ title, body = '', items = [], confirm = tr('ui.ok'), cancel = tr('ui.cancel'), danger = false }) {
  const d = confirmDialog();
  const prev = overPending; // 上一個還開著：當作取消
  overPending = null;
  prev?.(false);
  d.innerHTML = `<div class="modal modal-confirm"><form method="dialog" novalidate>
    <div class="modal-header"><h3>${esc(title)}</h3></div>
    ${body ? `<p>${esc(body)}</p>` : ''}
    ${items.length ? `<ul class="plain-list">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
    <div class="form-actions"><span class="spacer"></span>
      <button type="submit" value="cancel" class="btn btn-outline">${esc(cancel)}</button>
      <button type="submit" value="ok" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}">${esc(confirm)}</button>
    </div></form></div>`;
  d.returnValue = '';
  return new Promise((resolve) => {
    overPending = resolve;
    if (!d.open) d.showModal();
    $(danger ? 'button[value=cancel]' : 'button[value=ok]', d).focus();
    raiseToasts();
  });
}

// ---- 視窗的「填了東西按關閉先問」：#modal 和寫在 index.html 裡的視窗共用（來源：finance-watcher）

/*
 * 大部分視窗用 openModal(html)／formModal 每次組一個。內容很多、開關很多次的長表單（記帳視窗）也可以直接寫在 index.html：
 * <dialog id="x" class="modal-overlay"><div class="modal">…</div></dialog>，用 openDialog／closeDialog 開關，
 * 行為跟 #modal 一樣：焦點、手機上主要按鈕放哪、訊息浮在上面；點外面、按 Esc、按 ✕／取消（data-action="close-modal"）
 * 時填了東西先問要不要放棄（confirmOver），存好之後用 closeDialog（不問）。
 */
const NEVER_DIRTY = () => false;
const dialogTouched = new WeakSet(); // 打開之後使用者動過（打字、點選）的
const dialogOpened = new WeakMap(); // 打開時表單的值
const dialogDirtyFn = new WeakMap(); // openDialog 給的 dirty；#modal 是 guardClose 給的（沒給就不問）
const formValues = (d) => JSON.stringify([...d.querySelectorAll('form')].map((f) => [...new FormData(f)].filter(([, v]) => typeof v === 'string')));
/** 填了東西還沒存：有給 dirty 就問它；沒給就是「使用者動過，而且表單的值跟打開時不一樣」（程式自己填的值不算動過） */
function dialogDirty(d) {
  const dirty = dialogDirtyFn.get(d);
  if (dirty) return !!dirty();
  return dialogTouched.has(d) && formValues(d) !== dialogOpened.get(d);
}

function readyDialog(d) {
  if (d.dataset.dialogReady) return;
  d.dataset.dialogReady = '1';
  const touch = (e) => { if (e.isTrusted) dialogTouched.add(d); };
  d.addEventListener('input', touch);
  d.addEventListener('change', touch);
  // 一排按鈕、膠囊這種用按鈕選的：點了也算動過（關閉、送出不算）
  d.addEventListener('click', (e) => { if (e.isTrusted && e.target.closest?.('button:not([type=submit], [data-action="close-modal"])')) dialogTouched.add(d); });
  // Esc。瀏覽器有時不讓攔（cancelable 是 false：上次 Esc 之後沒有點擊、打字就再按 Esc），只能關掉後再打開
  let reopen = false;
  d.addEventListener('cancel', (e) => {
    if (!dialogDirty(d)) return;
    e.preventDefault();
    if (e.cancelable) dismissDialog(d);
    else reopen = true;
  });
  // Esc 沒攔下來：內容都還在，馬上打開再問。網站自己聽 close 的，這時會多收到一次
  d.addEventListener('close', () => { if (reopen) { reopen = false; d.showModal(); dismissDialog(d); } });
  // 點外面（暗色區域）：網站 app.js 通常也有「點外面關閉」的監聽，在這裡先處理掉，不讓它直接關
  d.addEventListener('click', (e) => { if (e.target === d) { e.stopPropagation(); dismissDialog(d); } });
  // ✕、取消（data-action="close-modal"）：在這裡處理掉，網站的事件委派收不到
  d.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-action="close-modal"]');
    if (!btn) return;
    e.stopPropagation();
    // 連結（<a href data-action="close-modal">）：關掉視窗、照常換頁，不問（是使用者自己要離開去看別頁）
    if (btn.tagName === 'A' && btn.hasAttribute?.('href')) { closeDialog(d); return; }
    e.preventDefault();
    dismissDialog(d);
  }, true);
}

if (modal) {
  readyDialog(modal);
  guardClose(null);
  // 關掉了（不是 Esc 關掉又打開再問的那次）：「填了東西」不算了
  modal.addEventListener('close', () => { if (!modal.open) guardClose(null); });
}

/**
 * 打開寫在 index.html 裡的視窗（傳 dialog 元素或 id）。表單的值先填好再打開（打開時的值當作「沒填東西」）。
 * dirty：() => 有沒有沒存的修改，欄位以外也有東西可以改、或不想問（() => false）時給
 */
export function openDialog(dialog, { dirty } = {}) {
  const d = elOf(dialog);
  readyDialog(d);
  dialogTouched.delete(d);
  if (dirty) dialogDirtyFn.set(d, dirty); else dialogDirtyFn.delete(d);
  dialogOpened.set(d, formValues(d));
  showDialog(d, $('.modal', d) ?? d);
  return d;
}
/** 直接關掉（存好之後、程式要關的時候；不問） */
export const closeDialog = (dialog) => elOf(dialog).close();
/** 使用者要關（點外面、Esc、✕、取消都已經接好；自己的「返回」鈕用這個）：填了東西先問。回傳 Promise<boolean>（有沒有關） */
export async function dismissDialog(dialog) {
  const d = elOf(dialog);
  if (!d.open) return true;
  if (dialogDirty(d) && !(await confirmOver({ title: tr('ui.discardTitle'), body: tr('ui.discardBody'), confirm: tr('ui.discard'), cancel: tr('ui.keepEditing'), danger: true }))) return false;
  d.close();
  return true;
}

// ---------------------------------------------------------------- 少數固定選項顯示成一排按鈕

const SELECT_VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');

/** segmentSelect 的兩種畫法：用 select 有沒有 data-clearable 決定一次，之後各畫各的 */
const SEG_KINDS = {
  // 一排按鈕：一定有一個選著；選項多（data-segmented="6"）就把後面的收進「更多 ▾」
  buttons: {
    box: 'chart-type-toggle seg-select',
    clearable: false,
    render(sel) {
      const options = [...sel.options];
      const limit = Number(sel.dataset.segmented) || options.length;
      const folded = options.length > limit + 1 ? options.slice(limit) : [];
      const more = sel.dataset.more || tr('ui.more');
      const html = options.slice(0, options.length - folded.length).map((o) => segButton(o, 'chart-type-btn')).join('') +
        (folded.length ? `<label class="chart-type-btn seg-more"><span></span>
          <select aria-label="${esc(more)}" data-keep-select><option value="" disabled>${esc(more)}</option>${
            folded.map((o) => `<option value="${esc(o.value)}">${esc(o.textContent)}</option>`).join('')}</select></label>` : '');
      return { html, show: options.length > 1 }; // 只有一個選項就沒得選
    },
  },
  // 一顆顆膠囊（data-clearable）：全部看得到、不收合；值是 '' 的選項不畫（預設沒選），再點一次已選的就取消
  chips: {
    box: 'filter-chips seg-chips',
    clearable: true,
    render(sel) {
      const options = [...sel.options].filter((o) => o.value);
      return { html: options.map((o) => segButton(o, 'filter-chip')).join(''), show: options.length > 0 }; // 一個也要畫（可以取消）
    },
  },
};

/** 選項的 data-short：按鈕上寫短的（滑過看全名）；data-sub：下面一行小字；data-cls：按鈕多加的 class。後兩個只有按鈕用得到，收進「更多 ▾」的不畫 */
const segButton = (o, cls) => {
  const { short, sub, cls: extra } = o.dataset;
  const full = o.textContent;
  const attrs = `${short ? ` title="${esc(full)}"` : ''}${sub ? ` aria-label="${esc(tr('ui.segSub', { label: short || full, sub }))}"` : ''}`;
  const inner = `<span class="seg-label">${esc(short || full)}</span>${sub ? `<small class="seg-sub">${esc(sub)}</small>` : ''}`;
  return `<button type="button" role="radio" class="${extra ? `${cls} ${extra}` : cls}" data-v="${esc(o.value)}"${attrs}>${inner}</button>`;
};

/**
 * <select data-segmented> 顯示成一排按鈕：選項都看得到、點一下就選。select 本身留著（隱藏）當資料來源，
 * 所以表單、change 事件、程式設定 .value、form.reset() 都照常運作。重建選項後再呼叫一次。
 * 會變多的清單用 data-segmented="6"：前 6 個是按鈕，其他收進「更多 ▾」。
 * 加 data-clearable 就畫成一顆顆膠囊（見 SEG_KINDS）。
 */
export function segmentSelect(sel) {
  const kind = SEG_KINDS['clearable' in sel.dataset ? 'chips' : 'buttons'];
  let box = sel._seg;
  if (!box) {
    box = sel._seg = document.createElement('div');
    box.className = kind.box;
    box.setAttribute('role', 'radiogroup');
    if (sel.getAttribute('aria-label')) box.setAttribute('aria-label', sel.getAttribute('aria-label'));
    sel.after(box);
    sel.hidden = true;
    const pick = (v) => {
      if (v === sel.value && kind.clearable) v = ''; // 再點一次取消
      if (v === sel.value) return;
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pick(b.dataset.v); });
    box.addEventListener('change', (e) => { e.stopPropagation(); pick(e.target.value); });
    Object.defineProperty(sel, 'value', {
      configurable: true,
      get() { return SELECT_VALUE.get.call(this); },
      set(v) { SELECT_VALUE.set.call(this, v); syncSegments(this); },
    });
  }
  const { html, show } = kind.render(sel);
  box.innerHTML = html;
  box.hidden = !show;
  syncSegments(sel);
}

export function syncSegments(sel) {
  const box = sel._seg;
  if (!box) return;
  box.querySelectorAll('button').forEach((b) => {
    const on = b.dataset.v === sel.value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
  });
  const moreEl = box.querySelector('.seg-more');
  if (!moreEl) return;
  const list = moreEl.querySelector('select');
  const picked = [...list.options].some((o) => o.value && o.value === sel.value);
  moreEl.classList.toggle('active', picked);
  moreEl.firstElementChild.textContent = `${picked ? sel.selectedOptions[0].textContent : sel.dataset.more || tr('ui.more')} ▾`;
  list.value = picked ? sel.value : '';
}

export function initSegmented(root = document) {
  root.querySelectorAll('select[data-segmented]').forEach(segmentSelect);
}
document.addEventListener('reset', (e) => setTimeout(() => e.target.querySelectorAll('select[data-segmented]').forEach(syncSegments)));

// ---------------------------------------------------------------- 點一下看說明（手機沒有滑鼠移上去）

// 本身會做事的不跳說明（點了是去做那件事）：控制項、有 data-action 的（可點的列、#標籤）。跟 style.css 的 [title] cursor 規則一致
const TIP_CONTROLS = 'button, a, input, select, textarea, label, [data-action]';

/** 把 fixed 的 box 放在 r 下方置中（下面放不下就放上面），離邊緣至少 margin */
export function placeNear(box, r, gap, margin) {
  const b = box.getBoundingClientRect();
  box.style.left = `${Math.min(Math.max(margin, r.left + r.width / 2 - b.width / 2), innerWidth - b.width - margin)}px`;
  box.style.top = `${r.bottom + gap + b.height <= innerHeight - margin ? r.bottom + gap : Math.max(margin, r.top - b.height - gap)}px`;
}

/**
 * 有 title 的東西點一下就把 title 顯示在小框裡（手機沒有滑鼠移上去）；再點一次、點別的地方、捲動就收起來。開機呼叫一次。
 * 元素有 data-tip-href：小框下面多一個「看來源」連結（title 放不了連結；來源：finance-watcher 的數字說明）。
 * 點的是 onRowOpen 的列（打開了東西）就不跳。
 */
export function initTapTips() {
  const bubble = document.createElement('div');
  bubble.id = 'tip-bubble';
  bubble.setAttribute('role', 'tooltip');
  bubble.setAttribute('popover', 'manual');
  bubble.hidden = true;
  document.body.appendChild(bubble);
  let anchor = null;
  const hide = () => {
    if (bubble.hidden) return;
    bubble.hidden = true;
    if (bubble.matches?.(':popover-open')) bubble.hidePopover();
    anchor = null;
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[title]');
    if (!el || el.closest(TIP_CONTROLS) || e.rowOpened || !el.title.trim()) {
      if (!bubble.contains(e.target)) hide();
      return;
    }
    if (anchor === el) return hide();
    anchor = el;
    bubble.textContent = el.title;
    if (el.dataset.tipHref) {
      const a = Object.assign(document.createElement('a'), { href: el.dataset.tipHref, target: '_blank', rel: 'noopener noreferrer', textContent: tr('ui.tipSource') });
      bubble.append('\n', a);
    }
    bubble.hidden = false;
    raise(bubble);
    placeNear(bubble, el.getBoundingClientRect(), 8, 8);
  });
  addEventListener('scroll', hide, { passive: true, capture: true });
  addEventListener('resize', hide);
}

/**
 * 點一列打開它代表的東西：open(那一列的 data-<key>)。列裡面的連結、按鈕、有 data-action 的照常做自己的事；
 * 焦點在表格列上按 Enter 也算（列要有 tabindex）。點了會標 e.rowOpened，initTapTips 就不會在打開的東西上面再跳說明。
 *   onRowOpen($('#list'), (id) => openItem(Number(id)));          // <tr data-sel="3" tabindex="0">
 *   onRowOpen($('#holdings'), openStock, 'symbol');                 // <tr data-symbol="2330">
 * 來源：finance-watcher（持倉、交易紀錄、收支明細）
 */
export function onRowOpen(box, open, key = 'sel') {
  box.addEventListener('click', (e) => {
    const row = e.target.closest(`[data-${key}]`);
    const inner = e.target.closest('a, button, [data-action]');
    if (!row || (inner && inner !== row && row.contains(inner))) return;
    e.rowOpened = true;
    open(row.dataset[key]);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches(`tr[data-${key}]`)) e.target.click();
  });
}

/**
 * 選取刪除：清單一次刪多筆（來源：finance-watcher 的交易紀錄、收支明細）。
 * 容器（通常是 .card，id 給 box）裡放：
 *   - 開始／結束的按鈕 <button type="button" class="btn btn-danger btn-sm select-btn">（可以有圖示）<span class="select-btn-label"></span></button>
 *     （不常用：有搜尋框就放在搜尋框旁邊，不要跟主要按鈕擠在標題列）
 *   - 清單上面一個空的 <div class="select-bar"></div>（「全選列出的 N 筆」＋「刪除 N 筆」由這裡產生）
 *   - 每列 data-sel="<id>"、class 加上 select.rowClass(id)、裡面一個 <span class="sel-box"></span>（表格就放在第一格 <td class="sel-col">）；
 *     列的說明用 select.rowTitle(平常的說明)
 * 選取中（容器有 .selecting）才顯示勾選框和上面那一排；點一列是勾選，平常點一列是 open(id)（onRowOpen，id 是字串）。
 * render()：重畫清單，畫完呼叫 select.list(列出的紀錄)（紀錄要有 id）。只算目前列出的：換了篩選條件，看不到的不會被刪。
 * remove(選到的紀錄)：先問（confirmOver，列出會刪什麼）再刪，回傳 false = 取消；丟錯誤顯示「刪除失敗」。刪完通常給一個可以復原的 toast。
 *   const sel = new ListSelect($('#tx-card'), { render, open: (id) => openTx(Number(id)), remove: async (picked) => { if (!(await confirmOver({…}))) return false; … } });
 */
export class ListSelect {
  constructor(box, { render, open, remove }) {
    this.card = elOf(box);
    this.card.classList.add('select-scope');
    this.ids = new Set();
    this.shown = [];
    this.card.querySelector('.select-bar').innerHTML = `
      <label class="inline-check"><input type="checkbox" class="select-all"><span class="select-shown"></span></label>
      <button type="button" class="btn btn-danger btn-sm select-delete" disabled></button>`;
    const q = (sel) => this.card.querySelector(sel);
    [this.btn, this.label, this.all, this.count, this.del] = ['.select-btn', '.select-btn-label', '.select-all', '.select-shown', '.select-delete'].map(q);
    this.set(false);
    this.update();

    this.btn.addEventListener('click', () => { this.set(!this.on); render(); });
    this.all.addEventListener('change', () => {
      this.card.querySelectorAll('[data-sel]').forEach((row) => this.mark(row, this.all.checked));
      this.update();
    });
    this.del.addEventListener('click', () => withBusy(this.del, async () => {
      try {
        if (await remove(this.picked()) !== false) { this.set(false); render(); }
      } catch (err) {
        toast(tr('ui.deleteFailed', { message: err.message }), 'error');
      }
    }));
    // 選取中：比列裡面的東西（#標籤連結、按鈕）先接到點擊，點哪裡都是勾選
    this.card.addEventListener('click', (e) => {
      const row = this.on && e.target.closest('[data-sel]');
      if (!row) return;
      e.stopPropagation();
      e.preventDefault();
      this.mark(row, !row.classList.contains('selected'));
      this.update();
    }, { capture: true });
    onRowOpen(this.card, (id) => open(id));
  }

  get on() { return this.card.classList.contains('selecting'); }

  /** 進入／離開選取：平常是紅框「選取刪除」，選取中變實心藍「完成」 */
  set(on) {
    this.ids.clear();
    this.card.classList.toggle('selecting', on);
    this.btn.classList.toggle('btn-danger', !on);
    this.btn.classList.toggle('btn-primary', on);
    this.label.textContent = tr(on ? 'ui.selectDone' : 'ui.selectStart');
  }

  /** render() 剛列出的紀錄 */
  list(records) {
    this.shown = records;
    this.update();
  }

  /** 列的 class：勾了就是 ' selected' */
  rowClass(id) { return this.ids.has(String(id)) ? ' selected' : ''; }

  /** 列的說明：選取中是「點一下勾選」 */
  rowTitle(normal) { return this.on ? tr('ui.selectPick') : normal; }

  mark(row, on) {
    const id = row.dataset.sel;
    if (on) this.ids.add(id); else this.ids.delete(id);
    row.classList.toggle('selected', on);
  }

  /** 勾了、而且還列著的紀錄 */
  picked() { return this.shown.filter((r) => this.ids.has(String(r.id))); }

  update() {
    const n = this.picked().length;
    this.all.checked = n > 0 && n === this.shown.length;
    this.all.indeterminate = n > 0 && n < this.shown.length;
    this.all.disabled = !this.shown.length;
    this.count.textContent = tr('ui.selectAll', { n: this.shown.length });
    this.del.disabled = !n;
    this.del.textContent = n ? tr('ui.selectDeleteN', { n }) : tr('ui.selectDeleteNone');
  }
}

// ---------------------------------------------------------------- 快速填入：之前填過的值變成膠囊，點一下填進輸入框（來源：manman）

/**
 * 輸入框下面一排膠囊（values：之前填過的，少量、常用的）。要緊接在輸入框後面。點了填進 #inputId 並送出 input、change 事件，再點一次清空。
 * 值很多（上百個地點、品牌）的用 formModal 的 suggest（打字時跳出來選），不要排一大串膠囊。
 */
export function quickFillHTML(inputId, values, current = '') {
  if (!values?.length) return '';
  return `<div class="filter-chips seg-chips quick-fill" data-for="${esc(inputId)}">${values.map((v) =>
    `<button type="button" class="filter-chip ${v === current ? 'active' : ''}" data-fill="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
}
// 膠囊一定緊接在輸入框後面，打字時只看隔壁，不用找整頁
const syncQuickFill = (input) => {
  const box = input.nextElementSibling;
  if (!box?.matches('.quick-fill')) return;
  box.querySelectorAll('[data-fill]').forEach((b) => b.classList.toggle('active', b.dataset.fill === input.value.trim()));
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('.quick-fill [data-fill]');
  if (!b) return;
  const input = document.getElementById(b.closest('.quick-fill').dataset.for);
  if (!input) return;
  input.value = b.classList.contains('active') ? '' : b.dataset.fill;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
document.addEventListener('input', (e) => syncQuickFill(e.target));

// ---------------------------------------------------------------- 表單視窗

/**
 * 存得很快、視窗已經關了的話，連點的第二下會落在剛移到手指下面的東西上（來源：finance-watcher）：開始存檔後半秒內、
 * 點在同一個位置但已經換了一個東西的那一下不算（表單還開著、手指下還是同一顆按鈕的照常算）。guardSubmit 開始存檔時打開。
 */
let lastTap = null; // 上一次手點的 { x, y, t, el, saved }：saved＝它開始了一次儲存
document.addEventListener('click', (e) => {
  if (!e.detail) return; // 鍵盤或程式觸發的
  if (lastTap?.saved && e.target !== lastTap.el && e.timeStamp - lastTap.t < 500 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 10) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  lastTap = { x: e.clientX, y: e.clientY, t: e.timeStamp, el: e.target, saved: false };
}, true);

/**
 * 表單送出都經過這裡（formModal、confirmTyped 已經用了；自己寫的表單也要用，test/ui.test.mjs 會擋）：存的途中再按、
 * 按 Enter 兩次都不算，儲存鈕先停用，不會存成兩筆。save 丟錯誤時寫「還沒存：…」在表單的 .form-error（沒有就跳提示；
 * error 可以指定別的元素），表單內容都留著。
 */
export async function guardSubmit(form, save, { error = $('.form-error', form) } = {}) {
  if (form.dataset.busy) return;
  form.dataset.busy = '1';
  if (lastTap) lastTap.saved = true;
  // form.elements 也包含寫在表單外面、用 form="id" 連過來的送出鈕（標題列的「儲存」）
  const buttons = [...form.elements].filter((b) => b.type === 'submit' && !b.disabled);
  for (const b of buttons) b.disabled = true;
  if (error) error.textContent = '';
  try {
    await save();
  } catch (err) {
    const msg = tr('ui.notSaved', { message: err.message });
    if (error) error.textContent = msg;
    else toast(msg, 'error');
  } finally {
    delete form.dataset.busy;
    for (const b of buttons) b.disabled = false;
  }
}

/**
 * 按兩次才算的按鈕（刪除）：第一次按 arm() 變成紅色實心＋label（預設「再按一次刪除」），ms 毫秒內沒再按就自己還原（onDisarm）。
 * formModal 的 deleteTwice／deleteNote 用它；列上的按鈕要按兩次也可以用。回傳 { armed(), arm(), disarm() }
 */
export const ARM_MS = 5000;
export function armTwice(btn, { label = tr('ui.deleteAgain'), ms = ARM_MS, onDisarm = () => {} } = {}) {
  const text = btn.textContent;
  let timer = null;
  const armed = () => btn.classList.contains('btn-danger-solid');
  const disarm = () => {
    clearTimeout(timer);
    if (!armed()) return;
    btn.classList.remove('btn-danger-solid');
    btn.textContent = text;
    onDisarm();
  };
  const arm = () => {
    btn.classList.add('btn-danger-solid');
    btn.textContent = label;
    clearTimeout(timer);
    timer = setTimeout(disarm, ms);
  };
  return { armed, arm, disarm };
}

/** 數字欄位在手機上跳哪種鍵盤：iOS 的 type="number" 只跳一般鍵盤的數字頁。step 是整數用 numeric（沒有小數點），其他 decimal（來源：color-picker） */
export const numMode = (step) => (/^\d+$/.test(String(step ?? '')) ? 'numeric' : 'decimal');
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * 一般的確認（不用打字）：會改東西但救得回來的（「取消包好」「標成寄出了」）。body 寫會怎樣（HTML，自己 esc）；
 * run 丟錯誤時顯示在視窗裡。刪掉、整個取代這種救不回來的用 confirmTyped；已經開著視窗、要疊在上面問的用 confirmOver
 */
export const confirmModal = ({ title, body, label, run, after = () => {} }) => formModal({ title, fields: [], extra: body, submitLabel: label, onSave: run, afterSave: after });

/**
 * 表單視窗。fields：[{ name, label, type, … }]
 *   type：text（預設）|number|date|select|checkbox|textarea|color|html
 *   - select：顯示成一顆顆膠囊（預設沒選，再點一次取消）。limit：只列前幾個、其他收進「更多」（一定有一個選著）；
 *     segmented: true：一排按鈕、一定有一個選著；dropdown: true：原本的下拉選單（選項多或會變多：客戶、品項、幣別），
 *     有 placeholder 就多一個空的選項放最前面
 *   - color：文字框（#RRGGBB）＋調色盤，兩邊連動
 *   - html：{ type: 'html', html, section }：欄位之間放一段自己的內容（試算結果、預覽、說明），不讀值、沒有 name
 *   其他：suggest: [用過的值]（文字欄打字時跳出來選，值多的用這個）, suggestions: [常用的值]（文字欄下面一排膠囊，點一下填入，少量的用這個）,
 *   required, step, inputmode（number 自動依 step 給）, placeholder, wide, hint, rows, maxLength, showIf, hideIf, labelIf（規則見 js/fields.js）,
 *   section: 這一欄上面的小標題（分區塊；欄位藏起來時一起藏）。
 *   視窗是一欄、由上往下讀：照使用者想的順序排欄位，欄位多就用 section 分區塊。subtitle：標題下的一句話。
 *   藏起來的欄位照樣保留原本的值（類型點錯又點回來，寫過的東西還在）。
 * onInput(form, values, name)：欄位一改就呼叫（打開時也呼叫一次，name 是 null），例如即時算金額、選了品項帶入單價（改 form.elements.xxx.value）。
 * onSave(values, form, initial) 丟錯誤時顯示在視窗裡、不關閉；成功後關閉並呼叫 afterSave（通常是重畫畫面）。
 *   initial 是打開時的值：修改時用 changedFields(initial, values)（js/fields.js）只寫改過的欄位。要再確認一次就在裡面 await confirmOver(…)。
 * 填了東西（跟打開時不一樣）按關閉、Esc、點外面會先問要不要放棄（confirmOver）。
 *   欄位以外也有東西可以改（圖片、extra 裡的明細列）就給 dirty: () => 有沒有改，跟欄位一起算。
 * onDelete 有給就顯示「刪除」：回傳 false 表示取消，丟錯誤顯示在視窗裡。
 *   deleteTwice: true：要按兩次（第一次按鈕變「再按一次刪除」，幾秒沒按就還原；按別的地方、改欄位也還原）。
 *   deleteNote()：也是按兩次，第一次在視窗裡顯示它回傳的後果（「連帶刪掉 3 筆報價」）；丟錯誤＝不能刪，顯示原因（兩次都會檢查）。
 */
export function formModal({ title, subtitle = '', fields, values = {}, onSave, onDelete, deleteTwice = false, deleteNote, onInput, dirty, afterSave = () => {}, extra = '', submitLabel = tr('ui.save'), wide = false }) {
  const real = fields.filter((f) => f.type !== 'html'); // 有值的欄位
  const field = (f) => {
    const sec = f.section ? `<h4 class="form-section">${esc(f.section)}</h4>` : '';
    if (f.type === 'html') return `<div class="form-group form-group-wide">${sec}${f.html}</div>`;
    const v = values[f.name] ?? '';
    const req = f.required ? 'required' : '';
    const id = `f-${f.name}`;
    if (f.type === 'checkbox') {
      return `<label class="inline-check form-group-wide"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
    }
    let input;
    if (f.type === 'select' && f.dropdown) {
      input = `<select id="${id}" name="${f.name}" data-keep-select ${req}>${f.placeholder != null ? `<option value="">${esc(f.placeholder)}</option>` : ''}${optionsOf(f.options, v)}</select>`;
    } else if (f.type === 'select') {
      // 全部選項都看得到（會換行），預設沒選（'' 選項），再點一次取消；有 limit／segmented 就一定有一個選著
      const limit = f.segmented ? f.options.length : f.limit;
      input = `<select id="${id}" name="${f.name}" data-segmented="${limit ?? ''}" ${limit ? '' : 'data-clearable'} aria-label="${esc(f.label)}" ${req}>${limit ? '' : '<option value=""></option>'}${optionsOf(f.options, v)}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea id="${id}" name="${f.name}" rows="${f.rows ?? 3}" ${f.maxLength ? `maxlength="${f.maxLength}"` : ''} placeholder="${esc(f.placeholder ?? '')}">${esc(v)}</textarea>`;
    } else if (f.type === 'color') {
      const ph = f.placeholder ?? (f.required ? '#RRGGBB' : tr('ui.colorOptional'));
      input = `<span class="color-row"><input type="color" ${HEX.test(v) ? `value="${esc(v)}"` : ''} aria-label="${esc(tr('ui.colorPicker', { label: f.label }))}" data-color-for="${f.name}"><input id="${id}" type="text" name="${f.name}" value="${esc(v)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" ${req}></span>`;
    } else {
      // suggest：打字時跳出用過的值（datalist），也可以打新的（來源：shopdesk 的地點、品牌）
      const list = f.suggest?.length ? `<datalist id="${id}-list">${f.suggest.map((o) => `<option value="${esc(o)}"></option>`).join('')}</datalist>` : '';
      const mode = f.inputmode ?? (f.type === 'number' ? numMode(f.step) : '');
      input = `<input id="${id}" type="${f.type || 'text'}" name="${f.name}" value="${esc(v)}" ${f.step ? `step="${f.step}"` : ''} ${mode ? `inputmode="${mode}"` : ''} ${list ? `list="${id}-list" autocomplete="off"` : ''} placeholder="${esc(f.placeholder ?? '')}" ${req}>${quickFillHTML(id, f.suggestions, String(v))}${list}`;
    }
    return `<div class="form-group ${f.wide ? 'form-group-wide' : ''}">${sec}<label for="${id}"><span class="label-text">${esc(fieldLabel(f, values))}</span>${f.required ? ' *' : ''}</label>${input}${f.hint ? `<p class="form-hint">${esc(f.hint)}</p>` : ''}</div>`;
  };
  openModal(`<div class="modal ${wide ? 'modal-wide' : ''}"><form novalidate>
    ${modalHeader(title, submitLabel, subtitle)}
    <div class="form-grid">${fields.map(field).join('')}</div>
    ${extra}
    <p class="form-error"></p>
    <div class="form-actions">
      ${onDelete ? `<button type="button" class="btn btn-danger" data-role="delete">${esc(tr('ui.delete'))}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn btn-outline" data-action="close-modal">${esc(tr('ui.cancel'))}</button>
      <button type="submit" class="btn btn-primary modal-footer-save">${esc(submitLabel)}</button>
    </div></form></div>`);
  const form = $('form', modal);
  const read = () => {
    const out = {};
    for (const f of real) {
      const el = form.elements[f.name];
      if (f.type === 'checkbox') out[f.name] = el.checked ? 1 : 0;
      else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
      else out[f.name] = el.value.trim();
    }
    return out;
  };
  // 顏色：調色盤和文字框連動。調色盤改了當作文字框改了（onInput、「填了東西」都看文字框）
  for (const picker of form.querySelectorAll('[data-color-for]')) {
    const text = form.elements[picker.dataset.colorFor];
    picker.addEventListener('input', (e) => {
      e.stopPropagation();
      text.value = picker.value;
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    picker.addEventListener('change', (e) => e.stopPropagation());
    text.addEventListener('input', () => { if (HEX.test(text.value.trim())) picker.value = text.value.trim(); });
  }
  // 跟著別的欄位變的：要不要出現（showIf／hideIf）、標題（labelIf）
  const dynamic = real.filter((f) => f.showIf || f.hideIf || f.labelIf)
    .map((f) => ({ f, group: form.elements[f.name].closest('.form-group, .inline-check') }));
  // 欄位冒出來／收起來之後，手機上的主要按鈕可能要換位置（要不要打字變了）
  const box = $('.modal', modal);
  const toggles = dynamic.some(({ f }) => f.showIf || f.hideIf);
  const applyShowIf = (e) => {
    const v = read();
    for (const { f, group } of dynamic) {
      group.hidden = !fieldVisible(f, v);
      if (f.labelIf) $('.label-text', group).textContent = fieldLabel(f, v);
    }
    if (e && toggles) placeSave(box); // 打開時不用：openModal 會在下一個畫面前算
  };
  if (dynamic.length) {
    applyShowIf();
    form.addEventListener('change', applyShowIf);
  }
  const initial = read(); // 打開時的值（還沒被 onInput 帶入）：給 onSave，只寫改過的欄位（onInput 打開時帶入的也算改過，才會存進去）
  if (onInput) {
    // 一排按鈕（data-segmented）只發 change；文字框兩個都發，onInput 會多叫一次，沒關係（要冪等：照目前的值重算）
    const changed = (e) => { if (e.target.name) onInput(form, read(), e.target.name); };
    form.addEventListener('input', changed);
    form.addEventListener('change', changed);
    onInput(form, read(), null);
  }
  const opened = onInput ? read() : initial; // 使用者還沒動的樣子（onInput 帶入的不算使用者填的）
  guardClose(() => Object.keys(changedFields(opened, read())).length > 0 || !!dirty?.());
  const showError = (msg) => { $('.form-error', form).textContent = msg; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = read();
    const missing = real.find((f) => f.required && (v[f.name] === '' || v[f.name] == null));
    if (missing) return showError(tr('ui.required', { label: missing.label }));
    await guardSubmit(form, async () => { await onSave(v, form, initial); closeModal(); afterSave(); }); // 可以是 async：存好才關，丟錯誤就留著顯示
  };
  if (onDelete) {
    const del = $('[data-role=delete]', form);
    const twice = deleteTwice || deleteNote ? armTwice(del, { onDisarm: () => showError('') }) : null;
    if (twice) {
      // 用 click 不用 pointerdown：按下時就收起訊息，按鈕會往上移，放開時點不到原本要按的「取消」
      form.addEventListener('click', (e) => { if (!del.contains(e.target)) twice.disarm(); });
      form.addEventListener('input', () => twice.disarm());
    }
    del.onclick = () => {
      try {
        const note = deleteNote?.() ?? ''; // 丟錯誤＝不能刪：兩次都檢查（兩次之間資料可能變了）
        if (twice && !twice.armed()) { twice.arm(); showError(note); return; }
        if (onDelete() === false) return;
        closeModal();
        afterSave();
      } catch (err) {
        twice?.disarm();
        showError(err.message);
      }
    };
  }
  return form;
}

/**
 * 危險動作的確認：說清楚會刪什麼、能不能救回，要打字（例如「刪除」）才按得下去。
 * onConfirm 可以是 async；丟錯誤時顯示在視窗裡（資料沒有被刪）。見 docs/danger-zone.md。
 */
export function confirmTyped({ title, body, restore = '', word = tr('ui.confirmWord'), confirmLabel = tr('ui.confirmDelete'), onConfirm }) {
  openModal(`<div class="modal"><form novalidate>
    ${modalHeader(title)}
    <p>${body}</p>
    ${restore ? `<p class="form-hint">${restore}</p>` : ''}
    <div class="form-group confirm-word"><label for="confirm-word">${esc(tr('ui.typeToConfirm', { word }))}</label><input id="confirm-word" name="word" autocomplete="off" spellcheck="false"></div>
    <p class="form-error"></p>
    <div class="form-actions"><span class="spacer"></span>
      <button type="button" class="btn btn-outline" data-action="close-modal">${esc(tr('ui.cancel'))}</button>
      <button type="submit" class="btn btn-danger-solid" disabled>${esc(confirmLabel)}</button>
    </div></form></div>`);
  const form = $('form', modal);
  const ok = $('button[type=submit]', form);
  form.elements.word.oninput = () => { ok.disabled = form.elements.word.value.trim() !== word; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (ok.disabled) return; // 打的字還不對（按 Enter 也會送出）
    await guardSubmit(form, async () => { await onConfirm(); closeModal(); });
  };
  form.elements.word.focus();
}

// ---------------------------------------------------------------- 列印、下載

/**
 * 列印／另存 PDF：單據 HTML 放進 #print-root，叫出瀏覽器列印。列印時只顯示 #print-root（css 的 @media print）。
 * 用瀏覽器列印而不是 JS 產 PDF：中文字型不用另外嵌入、檔案小、排版就是 CSS。title 是存 PDF 時的預設檔名。
 */
export function printDoc(html, title) {
  const root = $('#print-root');
  root.innerHTML = html;
  const oldTitle = document.title;
  document.title = title;
  const done = () => { root.innerHTML = ''; document.title = oldTitle; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

export function downloadFile(filename, content, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 複製到剪貼簿，成功顯示 done */
export const copyText = (text, done) => navigator.clipboard.writeText(text).then(() => toast(done), () => toast(tr('ui.copyFailed'), 'error'));
