import { LIST_FLAGS, LIST_SORTS, listRecords, needsDetails, isOngoing } from './listfilter.js';
import * as auth from './auth.js';
import * as store from './store.js';
import { openSpreadsheet, fetchEmail, ApiError } from './sheets.js';
import { OPTIONS, MED_BY_CODE, newId, newDose } from './schema.js';
import { createMedEditor, createIntensityPicker, intensityButtons, createHeadMap, medLabel, doseLabel, medDayLabel } from './widgets.js';
import { t, getLang, setLang, initI18n, formatList, LANGS, dateLabel, clockLabel } from './i18n.js';
import { addDays, localDate, daysCovered, monthStats, dayDiff, medDayOffset, hasTime } from './stats.js';
import { createStatsView } from './statsview.js';
import { createQuickFlow } from './quickflow.js';
import { applyIcons, icon } from './icons.js';
import { APP_VERSION } from './version.js';
import { watchForUpdate } from './update.js';
import { initTabbar, expandTabbar } from './tabbar.js';
import { renderCalendar as calendarHtml } from './calendar.js';
import * as weather from './weather.js';
import * as health from './health.js';
import { sheetStatus, healthStatus, emptyState, isFailed } from './freshness.js';

const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');
const isRtl = () => document.documentElement.dir === 'rtl';
// 打開對話框。焦點放哪：有滑鼠的電腦放在第一個欄位（可以直接打字）；手機放在對話框本身，
// 不要一打開就跳鍵盤，也不會框住標題列的 ✕（它是第一個能按的東西）。要指定某一欄就在打開後自己 focus。
function openDialog(dialog) {
  dialog.showModal();
  const first = [...dialog.querySelectorAll('input, textarea, select')].find((el) =>
    !el.disabled && !['hidden', 'checkbox', 'radio', 'color'].includes(el.type) && el.getClientRects().length);
  if (first && matchMedia('(hover: hover) and (pointer: fine)').matches) first.focus();
  else { dialog.tabIndex = -1; dialog.focus({ preventScroll: true }); }
}

// 一組 role=radio 按鈕：依 data-* 的值同步 aria-checked
const syncRadios = (selector, key, value) => document.querySelectorAll(selector).forEach((b) => b.setAttribute('aria-checked', String(b.dataset[key] === value)));

let sheet = null;
let syncState = 'idle'; // idle | syncing | error | offline
let authReady = false;
let editing = null; // 表單正在編輯的紀錄；null = 新增
let medEditor = null;
let headMap = null;
let intensityPicker = null;

function nowLocal() {
  const d = new Date();
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${dateLabel(d)} ${clockLabel(d)}`;
}

function formatDuration(start, end) {
  const mins = Math.round((new Date(end) - new Date(start)) / 60000);
  if (!(mins >= 0)) return '';
  return t('list.duration', { h: Math.floor(mins / 60), m: mins % 60 });
}

let toastTimer;
// action：{ label, run }，例如「復原」；有按鈕時停留久一點
function toast(msg, ms = 3000, action = null) {
  const el = $('#toast');
  el.innerHTML = `<span>${escapeHtml(msg)}</span>${action ? `<button type="button" class="toast-action">${icon(action.icon ?? 'undo')}${escapeHtml(action.label)}</button>` : ''}`;
  el.hidden = false;
  if (action) {
    el.querySelector('.toast-action').addEventListener('click', () => {
      el.hidden = true;
      action.run();
    }, { once: true });
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? Math.max(ms, 6000) : ms);
}

// 手機上的觸覺回饋（支援的瀏覽器才會震動，例如 Android；iOS 網頁不支援，安靜略過）
const buzz = (ms = 20) => { try { navigator.vibrate?.(ms); } catch { /* ignore */ } };

// 刪除後可復原：把整筆紀錄當新紀錄加回去
function deleteWithUndo(record) {
  store.deleteRecord(record.id);
  trySync();
  toast(t('undo.deleted'), 6000, {
    label: t('undo.undo'),
    run: () => {
      store.saveRecord({ ...record, updated_at: new Date().toISOString() }, { isNew: true });
      trySync();
    },
  });
}

// ---------- 同步 ----------

async function trySync() {
  const token = auth.getToken();
  if (!token) return render();
  if (!navigator.onLine) {
    syncState = 'offline';
    return render();
  }
  syncState = 'syncing';
  renderSync();
  try {
    if (!sheet) {
      sheet = await openSpreadsheet(token, { cachedId: store.getCachedSheetId(), title: t('app.sheetTitle') });
      store.setCachedSheetId(sheet.id);
    }
    const { conflicts } = await store.sync(sheet, token);
    await syncHealth(token);
    syncState = 'idle';
    if (conflicts) toast(t('sync.conflicts', { n: conflicts }), 6000);
  } catch (e) {
    console.error(e);
    if (e instanceof ApiError && e.status === 401) {
      auth.invalidateToken(); // 權杖失效：等使用者按「重新連線」
      syncState = 'idle';
    } else {
      syncState = navigator.onLine ? 'error' : 'offline';
    }
  }
  render();
}

// 必須在點擊事件中同步呼叫（見 auth.requestToken）。quiet：自動重連失敗時不跳錯誤提示
function signIn({ quiet = false } = {}) {
  auth.requestToken({ firstTime: !auth.getEmail() })
    .then(async (token) => {
      try {
        const email = await fetchEmail(token);
        const prev = auth.getEmail();
        if (prev && prev !== email) {
          // 換了帳號：改用新帳號的試算表。
          // TODO（待討論）：前一個帳號尚未同步的修改目前會送到新帳號。
          sheet = null;
          store.setCachedSheetId(null);
          health.clearDays();
        }
        auth.setEmail(email);
      } catch (e) {
        console.warn('userinfo failed', e);
      }
      await trySync();
    })
    .catch((e) => {
      if (e.message === 'superseded' || quiet) return;
      toast(e.message === 'popup_failed_to_open' ? t('error.popup') : t('error.auth'));
    });
}

// 權杖過期時，使用者下一次點畫面任何地方就順便重新連線（等同替他按「重新連線」）。
// 不能用程式呼叫 button.click()：沒有真的使用者手勢，Google 彈窗會被瀏覽器擋掉。
// 每次過期只自動試一次；被關掉或失敗就留給右上角的圖示手動按，避免每點一下都跳彈窗。
let autoReconnectArmed = false;
let autoReconnectTried = false;
let expiryTimer = 0;

function needsReconnect() {
  return authReady && !store.isDemo() && !!auth.getEmail() && !auth.hasValidToken();
}

function onAutoReconnectClick(e) {
  disarmAutoReconnect();
  if (!needsReconnect() || !navigator.onLine) return;
  // 這些按鈕自己會開登入彈窗：一次點擊只能開一個彈窗（開了就用掉使用者手勢），
  // 這裡先開的話，按鈕自己的彈窗會被擋（例如「清除資料」會失敗）
  if (e.target.closest?.('#btn-signin, #btn-backup, #btn-clear-confirm')) return;
  autoReconnectTried = true;
  signIn({ quiet: true }); // 原本的點擊照常進行，不攔
}

function armAutoReconnect() {
  if (autoReconnectArmed || autoReconnectTried) return;
  autoReconnectArmed = true;
  document.addEventListener('click', onAutoReconnectClick, true);
}

function disarmAutoReconnect() {
  if (!autoReconnectArmed) return;
  autoReconnectArmed = false;
  document.removeEventListener('click', onAutoReconnectClick, true);
}

// 登出會清掉這台裝置上的紀錄副本；還有沒寫入試算表的紀錄時，那些會永久遺失，要先說清楚
function openSignOut() {
  const pending = store.pendingCount();
  $('#signout-body').textContent = t('signout.body', { n: store.getRecords().length });
  $('#signout-pending').textContent = pending ? t('signout.pending', { n: pending }) : '';
  $('#signout-pending').hidden = !pending;
  $('#btn-signout-confirm').textContent = t(pending ? 'signout.confirmLose' : 'auth.signOut');
  $('#btn-signout-confirm').className = pending ? 'btn danger-solid' : 'btn'; // 只有會遺失資料時才用危險樣式
  openDialog($('#signout-dialog'));
}

function signOut() {
  $('#signout-dialog').close();
  auth.signOut();
  store.clearLocal();
  health.clearDays();
  sheet = null;
  render();
}

// ---------- 紀錄操作 ----------

function save(record, isNew, { quiet = false } = {}) {
  const now = new Date().toISOString();
  record.updated_at = now;
  if (isNew) record.created_at = now;
  store.saveRecord(record, { isNew });
  if (!quiet) toast(t('log.saved'));
  trySync();
  fillWeather();
}

// ---------- 天氣 ----------

const weatherTried = new Set(); // 本次開啟頁面已查過的紀錄，避免重複請求
const hasWeather = (r) => r.pressure_hpa != null && r.pressure_hpa !== '';

// 為最近 48 小時內、還沒有天氣資料的紀錄補上天氣（背景執行，失敗就略過）
async function fillWeather() {
  if (store.isDemo() || weather.getPref() !== 'on' || !navigator.onLine) return;
  const due = store.getRecords().filter((r) => r.start && !hasWeather(r) && !weatherTried.has(r.id) && weather.isInWindow(r.start));
  if (!due.length) return;
  due.forEach((r) => weatherTried.add(r.id));
  let loc;
  try {
    loc = await weather.currentLocation();
  } catch (e) {
    console.warn('location unavailable', e);
    return;
  }
  let changed = false;
  for (const r of due) {
    try {
      const w = await weather.fetchWeather(r.start, loc);
      const current = store.getRecords().find((x) => x.id === r.id);
      if (w && current) {
        store.saveRecord({ ...current, ...w, updated_at: new Date().toISOString() }, { isNew: false });
        changed = true;
      }
    } catch (e) {
      console.warn('weather fetch failed', e);
    }
  }
  if (changed) trySync();
}

// 必須在點擊事件中呼叫（位置權限詢問）
function enableWeather() {
  weather.requestLocation()
    .then(() => {
      weather.setPref('on');
      render();
      fillWeather();
    })
    .catch(() => {
      weather.setPref('off');
      toast(t('weather.locationDenied'));
      render();
    });
}

function disableWeather() {
  weather.setPref('off');
  render();
}

function weatherSummary(r) {
  if (!hasWeather(r)) return '';
  const d = r.pressure_change_24h;
  return t('weather.summary', {
    p: r.pressure_hpa,
    d: d == null ? '—' : `${d > 0 ? '+' : ''}${d}`,
    t: r.temp_c ?? '—',
    h: r.humidity_pct ?? '—',
  });
}

// ---------- 健康數據（選用，唯讀） ----------

const healthOn = () => health.getPref() && !store.isDemo();
const HEALTH_REFRESH_MS = 10 * 60 * 1000; // 分頁一天只由外部工具寫入幾次，不必每次存檔都重讀

// 讀取失敗不影響頭痛紀錄的同步，留著上次的資料（失敗狀態記在 health.js，畫面據此標示）
let healthReading = false;
async function syncHealth(token) {
  if (!healthOn() || !sheet || !health.isStale(HEALTH_REFRESH_MS)) return;
  healthReading = true;
  renderSources();
  try {
    const rows = await sheet.readTab(token, health.DAILY_SHEET);
    // 讀取期間被關掉了就不要再存回本機
    if (healthOn()) health.setDays(health.parseDaily(rows ?? []), { tabFound: rows != null });
  } catch (e) {
    health.markFailed();
    console.warn('health read failed', e);
  } finally {
    healthReading = false;
  }
}

async function setHealth(on) {
  health.setPref(on);
  health.clearDays(); // 開啟時也從頭讀
  render();
  if (on && auth.getToken()) {
    await syncHealth(auth.getToken());
    render();
  }
}

// 日曆選了某一天時的健康數據區塊；沒有資料就不顯示
function healthDayHtml(day) {
  const d = healthOn() && health.dayData(day);
  if (!d) return '';
  const lines = [
    ['sleep', health.sleepText(t, d)],
    ['stats', health.activityText(t, d, getLang())],
    ['heart', health.heartText(t, d)],
  ].filter(([, text]) => text);
  if (!lines.length) return '';
  return `<div class="health-day">
    <h5>${escapeHtml(t('health.title'))}</h5>
    ${lines.map(([ic, text]) => `<p class="small">${icon(ic)}${escapeHtml(text)}</p>`).join('')}
  </div>`;
}

// ---------- 資料來源狀態 ----------
//
// 「網站同步到哪裡」與「資料本身新不新」分開顯示，每個來源各自一列，一個來源過期不會被另一個蓋掉。
// 頂端的同步圖示、首頁狀態列、設定的資料來源卡片都從 currentSheetStatus() 這一個判斷來。

const currentSheetStatus = () => sheetStatus({
  demo: store.isDemo(), email: auth.getEmail(), hasToken: auth.hasValidToken(), syncState,
  lastOk: store.getLastSync(), pending: store.pendingCount(),
});

function currentHealthStatus() {
  const show = healthOn() || (!store.isDemo() && !!sheet?.hasTab(health.DAILY_SHEET));
  return show ? healthStatus({ on: healthOn(), email: auth.getEmail(), reading: healthReading, today: localDate(new Date()), ...health.summary() }) : null;
}

// tone：ok ✓、warn ⚠、busy（讀取中）、空白（關閉）；顏色以外一律有圖示
const sourceIcon = (tone) => ({ ok: icon('check'), warn: icon('alert'), busy: icon('cloudSync') }[tone] ?? '');

// 一個來源：主狀態一句（首頁狀態列只用這句），加上時間細節（設定裡顯示）
function sheetLines(s) {
  const details = [];
  if (s.state !== 'local') {
    details.push(!s.lastOk ? t('src.never') : t(isFailed(s.state) ? 'src.showingOld' : 'src.lastOk', { t: formatDateTime(s.lastOk) }));
  }
  if (s.pending) details.push(t('src.pending', { n: s.pending }));
  return { main: t(`src.sheet.${s.state}`), details };
}

function healthLines(h) {
  const newest = h.newest ? dateLabel(new Date(`${h.newest}T00:00`)) : '';
  const main = h.state === 'stale' ? t('src.health.stale', { n: h.lateDays })
    : h.state === 'ok' ? t('src.health.ok', { d: newest })
    : t(`src.health.${h.state}`);
  const details = [];
  if (h.lastOk) details.push(t('src.health.readAt', { t: formatDateTime(h.lastOk) }));
  if (h.sourceUpdated) details.push(t('src.health.sourceAt', { t: h.sourceUpdated }));
  if (h.days) details.push(t('src.health.range', { n: h.days, d: newest }));
  return { main, details };
}

const sourceChipHtml = (key, st, l) => `<span class="src-chip" data-tone="${st.tone}">${sourceIcon(st.tone)}<span><span class="src-name">${escapeHtml(t(`src.${key}`))}</span> ${escapeHtml(l.main)}${st.pending ? ` · ${escapeHtml(t('sync.pending', { n: st.pending }))}` : ''}</span></span>`;

const sourceRowHtml = (key, st, l) => `<li class="src-row" data-tone="${st.tone}">
    <span class="src-icon">${sourceIcon(st.tone)}</span>
    <div><strong>${escapeHtml(t(`src.${key}`))}</strong><span class="src-main">${escapeHtml(l.main)}</span>
      ${l.details.map((d) => `<span class="src-detail">${escapeHtml(d)}</span>`).join('')}</div>
  </li>`;

let refreshing = false;
function renderSources(s = currentSheetStatus()) {
  const h = currentHealthStatus();
  const strip = $('#source-strip');
  const btn = $('#btn-refresh');
  if (s.state === 'demo') {
    strip.hidden = true;
    btn.hidden = true;
    $('#sources-list').innerHTML = `<li class="src-row"><div>${escapeHtml(t('demo.banner'))}</div></li>`;
    return;
  }
  const rows = [['sheet', s, sheetLines(s)], ...(h ? [['health', h, healthLines(h)]] : [])];
  strip.hidden = false;
  // 首頁只放開著的來源；關掉的健康數據只在設定裡看得到
  strip.innerHTML = rows.filter(([, st]) => st.state !== 'off').map((r) => sourceChipHtml(...r)).join('');
  $('#sources-list').innerHTML = rows.map((r) => sourceRowHtml(...r)).join('');
  const busy = refreshing || syncState === 'syncing';
  btn.hidden = !auth.getEmail();
  btn.disabled = busy;
  btn.dataset.tone = busy ? 'busy' : '';
  btn.innerHTML = `${icon(busy ? 'cloudSync' : 'refresh')}<span>${escapeHtml(t(refreshing ? 'src.refreshing' : 'src.refresh'))}</span>`;
}

// 手動重新整理：兩個來源都重讀；失敗時畫面保留上次成功的資料，並說清楚
async function refreshSources() {
  if (!auth.hasValidToken()) return signIn();
  refreshing = true;
  health.markStale();
  await trySync();
  refreshing = false;
  renderSources();
  const failed = isFailed(syncState) || health.summary().error;
  toast(t(failed ? 'src.refreshFailed' : 'src.refreshed'), failed ? 6000 : 3000);
}

// 沒有紀錄時要說哪一句：一筆都沒有 → 說明原因（讀取中／讀不到／只知道本機沒有／真的 0 筆）；
// 有紀錄只是這個範圍沒有 → fallbackKey
function emptyText(fallbackKey) {
  if (store.getRecords().length) return t(fallbackKey);
  const s = currentSheetStatus();
  return t(`empty.${emptyState(s)}`, { t: s.lastOk ? formatDateTime(s.lastOk) : '' });
}

function emptyRecord() {
  return {
    id: newId(), start: nowLocal(), end: '', intensity: null, type: '', locations: [], pain_quality: [], aura: [], symptoms: [],
    meds: [], med_effect: '', triggers: [], notes: '',
  };
}

// 先存檔（就算接下來什麼都不填，開始時間也已記下），再跳出一題一題的快速問答
let quickFlow = null;
// 防連點：同一個動作在 ms 內又按一次就回傳 true（呼叫端決定怎麼處理）
const lastTaps = new Map();
function tappedRecently(key, ms) {
  const now = Date.now();
  const recent = now - (lastTaps.get(key) ?? 0) < ms;
  lastTaps.set(key, now);
  return recent;
}

// 兩分鐘內再按「頭痛開始了」：不再新增一筆，回到剛剛那一筆的問答
let lastStartedId = null;
function quickStart() {
  const recent = tappedRecently('start', 2 * 60 * 1000) && store.getRecords().find((r) => r.id === lastStartedId && isOngoing(r));
  if (recent) {
    toast(t('log.alreadyStarted'));
    return quickFlow.open(recent.id, 'start');
  }
  const record = emptyRecord();
  lastStartedId = record.id;
  buzz(40);
  save(record, true, { quiet: true });
  quickFlow.open(record.id, 'start');
}

// 跟表單一樣：再點一次已選的分數 = 取消
function setIntensity(id, value) {
  buzz(10);
  const r = store.getRecords().find((x) => x.id === id);
  if (!r) return;
  save({ ...r, intensity: r.intensity === value ? null : value }, false);
}

// unknown：已經結束，但忘了什麼時候（不猜時間）
function endRecord(id, { unknown = false } = {}) {
  const r = store.getRecords().find((x) => x.id === id);
  if (!r) return;
  buzz();
  save({ ...r, ...(unknown ? { end: '', end_unknown: '1' } : { end: nowLocal() }) }, false, { quiet: true });
  // 只還原結束時間，剛剛補的藥效留著
  const offerUndo = (msg) => toast(msg, 6000, {
    label: t('undo.undo'),
    run: () => {
      const cur = store.getRecords().find((x) => x.id === id);
      if (cur) save({ ...cur, end: '', end_unknown: '' }, false, { quiet: true });
    },
  });
  // 有吃藥但還沒填效果：結束當下最記得，問一題就好；問完（或直接關掉）再提供「復原」（避免誤觸）
  if (r.meds?.length && !r.med_effect) {
    quickFlow.open(id, 'end');
    $('#quick-dialog').addEventListener('close', () => {
      if (store.getRecords().some((x) => x.id === id)) offerUndo(t('qf.doneEnd'));
    }, { once: true });
  } else offerUndo(t(unknown ? 'undo.endUnknown' : 'undo.ended'));
}

// 進行中卡片上的「吃了 X」：一鍵記下用藥（用量 1、時間是現在），同一種藥再按一次就是再吃一次。
// 防連點：同一種藥 5 秒內再按，視為誤觸，不重複記（要再記一次等一下再按，或在細節裡改用量）
function takeMed(id, code) {
  const r = store.getRecords().find((x) => x.id === id);
  if (!r) return;
  if (tappedRecently(`med:${id}:${code}`, 5000)) return toast(t('log.medDuplicate'));
  buzz(20);
  const med = newDose(code, { intensity: r.intensity, at: nowLocal() });
  save({ ...r, meds: [...(r.meds ?? []), med] }, false, { quiet: true });
  toast(t('log.medTaken', { m: medLabel(t, med), t: clockLabel(new Date(med.at)) }), 6000,
    { label: t('undo.undo'), run: () => save({ ...r }, false, { quiet: true }) });
}

// ---------- 表單 ----------

function buildFormOptions() {
  const form = $('#record-form');
  // 選項少的欄位一律用膠囊按鈕：單選用 radio（再點一次可取消，見 bindEvents），複選用 checkbox
  const chips = (container, field, codes, type = 'checkbox') => {
    container.innerHTML = codes.map((c) => `<label class="chip"><input type="${type}" name="${field}" value="${c}"><span>${escapeHtml(t(`opt.${field}.${c}`))}</span></label>`).join('');
  };
  chips($('#type-options'), 'type', OPTIONS.type, 'radio');
  chips($('#effect-options'), 'med_effect', OPTIONS.med_effect, 'radio');
  chips($('#pain-quality-options'), 'pain_quality', OPTIONS.pain_quality);
  chips($('#triggers-options'), 'triggers', OPTIONS.triggers);
  chips($('#aura-options'), 'aura', OPTIONS.aura);
  chips($('#symptoms-options'), 'symptoms', OPTIONS.symptoms);
  medEditor?.render();
  headMap?.render();
}

// 常用藥：依過去紀錄的使用次數排序，不足的用語系預設補上。
// 快速問答、進行中卡片、表單都顯示同樣這幾個，位置才記得住
const QUICK_MED_COUNT = 4;
function frequentMeds() {
  const count = new Map();
  for (const r of store.getRecords()) {
    for (const m of r.meds ?? []) if (m.code !== 'other_med') count.set(m.code, (count.get(m.code) ?? 0) + 1);
  }
  const used = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const defaults = t('meds.defaults').split(',').map((c) => c.trim()).filter((c) => MED_BY_CODE[c]);
  return [...new Set([...used, ...defaults])].slice(0, QUICK_MED_COUNT);
}

// preset：新增時預先帶入的欄位（例如從日曆補登某一天）
// focus：開啟後聚焦的欄位（例如從「選擇結束時間」進來聚焦 end）
function openForm(record, preset = {}, { focus = '' } = {}) {
  editing = record;
  const r = record ?? { ...emptyRecord(), ...preset };
  const form = $('#record-form');
  $('#form-title').textContent = t(record ? 'form.titleEdit' : 'form.titleNew');
  form.elements.start.value = r.start || '';
  form.elements.end.value = r.end || '';
  form.elements.end_unknown.checked = !!r.end_unknown;
  syncEndUnknown();
  intensityPicker.set(r.intensity); // 沒點就維持原值（包含未記錄的 null），不會被預設值蓋掉
  for (const field of ['type', 'med_effect']) {
    form.querySelectorAll(`input[name="${field}"]`).forEach((el) => { el.checked = el.value === r[field]; });
  }
  form.elements.notes.value = r.notes || '';
  medEditor.set(r.meds);
  headMap.set(r.locations);
  for (const field of ['triggers', 'aura', 'symptoms', 'pain_quality']) {
    form.querySelectorAll(`input[name="${field}"]`).forEach((el) => { el.checked = r[field]?.includes(el.value); });
  }
  updateAuraWarning();
  const w = weatherSummary(r);
  $('#form-weather').innerHTML = w ? `<strong>${escapeHtml(t('weather.title'))}</strong> ${escapeHtml(w)}` : '';
  $('#form-weather').hidden = !w;
  renderFormSleep();
  $('#btn-delete').hidden = !record;
  $('#form-error').hidden = true;
  openDialog($('#record-dialog'));
  if (focus) form.elements[focus]?.focus();
}

// 表單裡的「頭痛前一覺」：標出是哪一晚；那晚的資料還沒進來就直說
function renderFormSleep() {
  const sleep = healthOn() ? health.sleepBefore($('#record-form').elements.start.value) : null;
  $('#form-health').hidden = !sleep;
  if (!sleep) return;
  const [from, to] = [addDays(sleep.date, -1), sleep.date].map((d) => dateLabel(new Date(`${d}T00:00`)));
  const text = sleep.day ? health.sleepText(t, sleep.day) : t('health.sleepMissing');
  $('#form-health').innerHTML = `<strong>${escapeHtml(t('health.sleepBefore', { from, to }))}</strong> ${escapeHtml(text)}`;
}

// 勾「忘了什麼時候結束」：結束時間停用（值先留著，取消勾選就回來），存檔時以勾選為準
function syncEndUnknown() {
  const f = $('#record-form').elements;
  f.end.disabled = f.end_unknown.checked;
}

function submitForm(e) {
  e.preventDefault();
  const form = $('#record-form');
  const f = form.elements;
  const endUnknown = f.end_unknown.checked;
  const end = endUnknown ? '' : f.end.value;
  if (end && end < f.start.value) {
    $('#form-error').textContent = t('form.endBeforeStart');
    $('#form-error').hidden = false;
    return;
  }
  const checked = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((el) => el.value);
  const record = {
    ...(editing ?? { id: newId() }),
    start: f.start.value,
    end,
    end_unknown: endUnknown ? '1' : '',
    intensity: intensityPicker.get(),
    type: form.querySelector('input[name="type"]:checked')?.value ?? '',
    pain_quality: checked('pain_quality'),
    locations: headMap.get(),
    meds: medEditor.get(),
    med_effect: form.querySelector('input[name="med_effect"]:checked')?.value ?? '',
    triggers: checked('triggers'),
    aura: checked('aura'),
    symptoms: checked('symptoms'),
    notes: f.notes.value.trim(),
  };
  save(record, !editing);
  $('#record-dialog').close();
}

// 單側無力、說話困難若是第一次出現，可能不是單純的偏頭痛預兆，提醒就醫
function updateAuraWarning() {
  const red = [...document.querySelectorAll('input[name="aura"]:checked')].some((el) => ['motor', 'speech'].includes(el.value));
  $('#aura-warning').hidden = !red;
}

// 不再跳確認視窗，改為刪除後提供「復原」
function deleteEditing() {
  if (!editing) return;
  const record = editing;
  $('#record-dialog').close();
  deleteWithUndo(record);
}

// ---------- 清空所有紀錄 ----------

function openClearDialog() {
  const n = store.getRecords().length;
  const linked = !!auth.getEmail();
  $('#clear-body').textContent = t(linked ? 'clear.body' : 'clear.bodyLocal', { n });
  $('#clear-restore').textContent = t(linked ? 'clear.restore' : 'clear.restoreLocal');
  $('#clear-hint').textContent = t('clear.typeHint', { word: t('clear.word') });
  $('#clear-input').value = '';
  $('#btn-clear-confirm').disabled = true;
  $('#clear-error').hidden = true;
  $('#clear-dialog').showModal();
}

function onClearInput() {
  $('#btn-clear-confirm').disabled = $('#clear-input').value.trim().toLowerCase() !== t('clear.word').toLowerCase();
}

// 先清試算表、成功後才清本機；失敗時什麼都不刪。
// 有綁定帳號但權杖過期時，必須在這個點擊事件中同步開啟登入彈窗。
function confirmClear(e) {
  e.preventDefault();
  if ($('#btn-clear-confirm').disabled) return;
  const linked = !!auth.getEmail();
  const tokenPromise = !linked ? Promise.resolve(null)
    : auth.hasValidToken() ? Promise.resolve(auth.getToken())
    : auth.requestToken();
  $('#btn-clear-confirm').disabled = true;
  tokenPromise
    .then(async (token) => {
      await store.whenIdle();
      if (token) {
        if (!sheet) {
          sheet = await openSpreadsheet(token, { cachedId: store.getCachedSheetId(), title: t('app.sheetTitle') });
          store.setCachedSheetId(sheet.id);
        }
        await sheet.clearAll(token);
      }
      store.clearRecords();
      calSelected = null;
      $('#clear-dialog').close();
      toast(t('clear.done'));
    })
    .catch((err) => {
      console.error(err);
      $('#clear-error').textContent = t('clear.failed');
      $('#clear-error').hidden = false;
      onClearInput();
    });
}

// ---------- 匯出 ----------

async function exportRecords() {
  importer ??= await import('./importer.js');
  const records = store.getRecords();
  const data = importer.buildExport(records);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `headache-log-${localDate(new Date())}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t('export.done', { n: records.length }));
}

// ---------- 匯入 ----------

let importer = null; // 用到才載入
let importPrompt = '';
let pendingImport = [];
let pendingSuspects = []; // 待確認：跟既有紀錄可能是同一次發作，使用者勾了才匯入

async function openImport() {
  importer ??= await import('./importer.js');
  importPrompt = importer.buildPrompt();
  const links = importer.aiLinks(importPrompt);
  $('#ai-chatgpt').href = links.chatgpt;
  $('#ai-claude').href = links.claude;
  $('#import-text').value = '';
  previewImport();
  openDialog($('#import-dialog'));
}

function copyPrompt() {
  navigator.clipboard.writeText(importPrompt)
    .then(() => toast(t('import.copied')))
    .catch((e) => console.warn('clipboard', e));
}

// 貼上後即時解析與預覽，不需要另外按「預覽」
function previewImport() {
  const text = $('#import-text').value.trim();
  const box = $('#import-preview');
  const btn = $('#btn-import-confirm');
  pendingImport = [];
  pendingSuspects = [];
  btn.disabled = true;
  btn.textContent = t('import.title');
  if (!text) {
    box.innerHTML = '';
    return;
  }
  let result;
  try {
    result = importer.parseImport(text, store.getRecords());
  } catch {
    box.innerHTML = `<p class="error">${escapeHtml(t('import.noJson'))}</p>`;
    return;
  }
  pendingImport = result.records;
  pendingSuspects = result.suspects;
  const n = pendingImport.length;
  const line = (r) => escapeHtml([formatDateTime(r.start), recordSummary(r), Number.isFinite(r.intensity) ? `${r.intensity}/10` : '', r.notes].filter(Boolean).join(' · '));
  const shown = pendingImport.slice(0, 20).map((r) => `<li>${line(r)}</li>`).join('');
  // 待確認：兩邊並排，預設不匯入
  const suspects = pendingSuspects.map((s, i) => `
    <li class="suspect warning">
      <label class="switch-row"><input type="checkbox" data-suspect="${i}"><span>${escapeHtml(t('import.suspectInclude'))}</span></label>
      <div class="suspect-pair">
        <div><span class="suspect-tag">${escapeHtml(t('import.suspectNew'))}</span>${line(s.record)}</div>
        <div><span class="suspect-tag">${escapeHtml(t('import.suspectOld'))}</span>${line(s.match)}</div>
      </div>
    </li>`).join('');
  box.innerHTML = `
    <p class="ok">${icon('check')} ${escapeHtml(t('import.ready', { n }))}</p>
    ${result.duplicates ? `<p class="muted small">${escapeHtml(t('import.duplicates', { n: result.duplicates }))}</p>` : ''}
    ${result.errors.length ? `<p class="error small">${icon('alert')} ${escapeHtml(t('import.errors', { n: result.errors.length }))}</p>` : ''}
    ${n ? `<ul>${shown}${n > 20 ? `<li class="muted">${escapeHtml(t('import.more', { n: n - 20 }))}</li>` : ''}</ul>` : ''}
    ${pendingSuspects.length ? `
      <h3 class="form-section">${icon('alert')} ${escapeHtml(t('import.suspectTitle', { n: pendingSuspects.length }))}</h3>
      <p class="muted small">${escapeHtml(t('import.suspectHelp'))}</p>
      <ul class="suspects">${suspects}</ul>` : ''}`;
  updateImportButton();
}

const chosenSuspects = () => [...document.querySelectorAll('#import-preview [data-suspect]:checked')].map((el) => pendingSuspects[Number(el.dataset.suspect)].record);

function updateImportButton() {
  const n = pendingImport.length + chosenSuspects().length;
  const btn = $('#btn-import-confirm');
  btn.disabled = !n;
  btn.textContent = t('import.confirm', { n });
}

function confirmImport(e) {
  e.preventDefault();
  const chosen = [...pendingImport, ...chosenSuspects()];
  if (!chosen.length) return;
  const now = new Date().toISOString();
  const list = chosen.map((r) => ({ ...r, created_at: now, updated_at: now }));
  store.importRecords(list);
  pendingImport = [];
  pendingSuspects = [];
  $('#import-dialog').close();
  toast(t('import.done', { n: list.length }));
  showView('list');
  trySync();
}

// ---------- 畫面 ----------

let updateReady = false; // 網站有新版本，但使用者正在填東西（update.js）：提醒條放「重新整理」

function renderSync() {
  const demo = store.isDemo();
  $('#demo-banner').hidden = !demo;
  const sheetSt = currentSheetStatus();
  renderSources(sheetSt); // 狀態列、資料來源卡片跟頂端圖示一起更新，不會一邊說同步中、一邊說已同步
  if (demo) {
    $('#sync-status').textContent = '';
    $('#btn-signin').hidden = true;
    $('#btn-sync').hidden = true;
    $('#banner').hidden = !updateReady;
    if (updateReady) drawUpdateBanner($('#banner'));
    return;
  }
  const hasToken = auth.hasValidToken();
  const email = auth.getEmail();
  const pending = store.pendingCount();
  const status = $('#sync-status');
  const banner = $('#banner');

  // 雲朵 icon + 未同步筆數；完整文字放在 title / aria-label（桌機另外顯示文字）
  // 登入過、權杖過期：狀態改由「重新連線」圖示按鈕表示（雲朵＋斜線），不另外顯示狀態
  const reconnect = sheetSt.state === 'reconnect';
  const [kind, text] = {
    reconnect: ['', ''],
    loading: ['cloudSync', t('sync.syncing')],
    offline: ['cloudOff', t('sync.offline')],
    error: ['cloudOff', t('sync.failed')],
  }[sheetSt.state] ?? (pending ? [hasToken ? 'cloudUp' : 'cloudOff', t('sync.pending', { n: pending })]
    : hasToken ? ['cloudCheck', t('sync.synced')] : ['', '']);
  status.innerHTML = kind ? `${icon(kind)}${pending ? `<span class="sync-count">${pending}</span>` : ''}<span class="sync-text">${escapeHtml(text)}</span>` : '';
  status.title = text;
  status.setAttribute('aria-label', text);
  status.dataset.kind = kind;

  const signinBtn = $('#btn-signin');
  signinBtn.hidden = hasToken;
  signinBtn.disabled = !authReady;
  signinBtn.classList.toggle('reconnect', reconnect);
  if (reconnect) {
    // 跟同步狀態同一套樣式：手機只有圖示（＋未同步筆數），桌機另外顯示文字
    const label = t('auth.reconnect');
    const full = pending ? `${label} · ${t('sync.pending', { n: pending })}` : label;
    signinBtn.innerHTML = `${icon('cloudOff')}${pending ? `<span class="sync-count">${pending}</span>` : ''}<span class="sync-text">${escapeHtml(full)}</span>`;
    signinBtn.title = full;
    signinBtn.setAttribute('aria-label', full);
  } else {
    // 窄螢幕顯示短版文字（由 CSS 切換）
    const full = t('auth.signIn');
    signinBtn.innerHTML = `<span class="label-full">${escapeHtml(full)}</span><span class="label-short">${escapeHtml(t('auth.signInShort'))}</span>`;
    signinBtn.title = full;
    signinBtn.removeAttribute('aria-label');
  }
  if (needsReconnect()) armAutoReconnect();
  else {
    disarmAutoReconnect();
    if (hasToken) autoReconnectTried = false; // 連上了：下次過期可以再自動試一次
  }
  // 網頁一直開著時，權杖到期那一刻沒有任何事件會重畫：排一次重畫，切成「重新連線」並開始等使用者點
  clearTimeout(expiryTimer);
  if (hasToken) expiryTimer = setTimeout(renderSync, auth.msUntilExpiry() + 1000);
  $('#btn-sync').hidden = !hasToken || !pending || syncState === 'syncing';

  if (updateReady) return drawUpdateBanner(banner); // 一次一則：新版本最優先
  // 首頁已經有狀態列，失敗／離線不再另外跳橫幅
  const onHome = document.body.dataset.view === 'log';
  let msg = '';
  if (!email && !(onHome && needsBackup())) msg = t('auth.localOnly');
  else if (!onHome && isFailed(sheetSt.state) && sheetSt.state !== 'reconnect') msg = t(`sync.${sheetSt.state === 'offline' ? 'offline' : 'failed'}`);
  banner.textContent = msg;
  banner.hidden = !msg;
}

function drawUpdateBanner(banner) {
  banner.innerHTML = `<span>${escapeHtml(t('update.available'))}</span><button type="button" class="btn small" id="btn-update-reload">${escapeHtml(t('update.reload'))}</button>`;
  banner.querySelector('#btn-update-reload').addEventListener('click', () => location.reload());
  banner.hidden = false;
}

function renderOngoing() {
  const ongoing = store.getRecords().filter(isOngoing).sort((a, b) => b.start.localeCompare(a.start));
  const quickMeds = ongoing.length ? frequentMeds() : [];
  $('#ongoing').innerHTML = ongoing.map((r) => {
    // 開始很久了還沒按結束：多半是睡著或忘了，問一句並提供補填結束時間
    const hours = Math.floor((Date.now() - new Date(r.start)) / 3600000);
    const stale = hours >= STALE_HOURS;
    return `
    <div class="card ongoing${stale ? ' stale' : ''}" data-id="${escapeHtml(r.id)}">
      <div><strong>${t('log.ongoing')}</strong> · ${escapeHtml(t('log.startedAt', { t: formatDateTime(r.start) }))}</div>
      ${stale ? `<p class="warning small ongoing-note">${icon('alert')}${escapeHtml(t('log.stale', { h: hours }))}</p>` : ''}
      <p class="label">${escapeHtml(t('log.peak'))}</p>
      <div class="intensity-pick" role="group" aria-label="${escapeHtml(t('form.intensity'))}">
        ${intensityButtons(r.intensity)}
      </div>
      <p class="label">${escapeHtml(t('log.tookMed'))}</p>
      ${r.meds?.length ? `<p class="ongoing-meds small">${icon('pill')}<span>${escapeHtml(formatList(r.meds.map((m) => medText(m, r.start))))}</span></p>` : ''}
      <div class="chips">
        ${quickMeds.map((c) => `<button type="button" class="chip-btn" data-action="med" data-value="${c}">＋ ${escapeHtml(t(`med.${c}`))}</button>`).join('')}
      </div>
      <div class="actions">
        ${stale
    // 開始很久了：「現在結束」多半會記錯時間，主要按鈕改成選擇結束時間
    ? `<button class="btn" data-action="end-at">${t('log.endAt')}</button>
        <button class="btn ghost" data-action="end">${t('log.endNow')}</button>`
    : `<button class="btn" data-action="end">${t('log.end')}</button>
        <button class="btn ghost" data-action="details">${t('log.details')}</button>`}
      </div>
      <button type="button" class="link-btn" data-action="end-unknown">${t('log.endUnknown')}</button>
    </div>`;
  }).join('');
}

const STALE_HOURS = 12; // 超過這麼久還在「進行中」就提醒確認

// 新增用藥時要不要預填「現在」：比 isOngoing 嚴格，開始超過 STALE_HOURS 多半是補記，現在的時間反而是錯的
function isLive(r) {
  const age = Date.now() - new Date(r.start);
  return !r.end && !r.end_unknown && age >= 0 && age < STALE_HOURS * 3600 * 1000;
}

// 一次用藥的顯示文字：藥名、用量、服藥時間（不是發作當天吃的，前面加「隔天」等）
function medText(m, start) {
  const n = medDayOffset(start, m.at);
  return [medLabel(t, m), doseLabel(t, m), n ? medDayLabel(t, n, start.slice(0, 10)) : '', m.at ? clockLabel(new Date(m.at)) : ''].filter(Boolean).join(' ');
}

// 持續時間；忘了什麼時候結束就明說，不留空讓人以為漏了
const durText = (r) => (r.end ? formatDuration(r.start, r.end) : r.end_unknown ? t('list.endUnknown') : '');

// 列表與匯入預覽共用的一行摘要
function recordSummary(r) {
  return [
    durText(r) || t(isOngoing(r) ? 'list.ongoing' : 'list.noEnd'),
    r.type ? t(`opt.type.${r.type}`) : '',
    r.meds?.length ? formatList(r.meds.map((m) => [medLabel(t, m), doseLabel(t, m)].filter(Boolean).join(' '))) : '',
    hasWeather(r) ? `${r.pressure_hpa} hPa${r.pressure_change_24h != null ? ` (${r.pressure_change_24h > 0 ? '+' : ''}${r.pressure_change_24h})` : ''}` : '',
  ].filter(Boolean).join(' · ');
}

// 列表只先顯示最近幾筆，避免紀錄多時頁面超長、看不到頁尾
const LIST_INITIAL = 20;
const LIST_STEP = 50;
let listLimit = LIST_INITIAL;

// 列表篩選與排序：頭痛類型（與表單、統計相同的清單，附筆數）＋幾個常用條件。
// 存在 sessionStorage：切到別頁、打開一筆再關掉、重新整理都還在；關掉分頁才重設
const LIST_KEY = 'hl.list';
// 讀回時只留認得的值：舊版／新版存的未知條件會讓清單永遠是空的，又沒有按鈕可以取消
const viewScroll = {}; // 每個分頁各自的捲動位置（showView 用）
const listFilter = (() => {
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(LIST_KEY) || '{}') ?? {}; } catch { /* ignore */ }
  return {
    type: OPTIONS.type.includes(saved.type) ? saved.type : '',
    flags: Array.isArray(saved.flags) ? saved.flags.filter((k) => k in LIST_FLAGS) : [],
    sort: saved.sort in LIST_SORTS ? saved.sort : 'new',
  };
})();
const saveListFilter = () => { try { sessionStorage.setItem(LIST_KEY, JSON.stringify(listFilter)); } catch { /* ignore */ } };

// 條件一變，原本記住的捲動位置就沒意義了
function listChanged() {
  saveListFilter();
  viewScroll.list = 0;
  listLimit = LIST_INITIAL;
  renderList();
}

function renderListFilters(all) {
  const count = (pred) => all.filter(pred).length;
  const chip = (attrs, pressed, label, n, disabled = false) => `
    <button type="button" class="chip-toggle" ${attrs} aria-pressed="${pressed}" ${disabled ? 'disabled' : ''}>${label}<span class="chip-count">${n}</span></button>`;
  const flagIcon = { aura: 'aura', meds: 'pill', severe: 'alert', incomplete: 'edit' };
  $('#list-filters').innerHTML = `
    <div class="chips">
      ${chip('data-list-type=""', !listFilter.type, escapeHtml(t('st.allTypes')), all.length)}
      ${OPTIONS.type.map((c) => {
        const n = count((r) => (r.type || 'unknown') === c);
        return chip(`data-list-type="${c}"`, listFilter.type === c, escapeHtml(t(`opt.type.${c}`)), n, !n && listFilter.type !== c);
      }).join('')}
    </div>
    <div class="chips">
      ${Object.entries(LIST_FLAGS).map(([k, pred]) => {
        const on = listFilter.flags.includes(k);
        const n = count(pred);
        return chip(`data-list-flag="${k}"`, on, `${icon(flagIcon[k])}${escapeHtml(t(`list.flag.${k}`))}`, n, !n && !on);
      }).join('')}
    </div>
    <label class="list-sort"><span>${escapeHtml(t('list.sort'))}</span>
      <select id="list-sort">${Object.keys(LIST_SORTS).map((k) => `<option value="${k}" ${listFilter.sort === k ? 'selected' : ''}>${escapeHtml(t(`list.sort.${k}`))}</option>`).join('')}</select>
    </label>`;
  $('#list-filters').hidden = !all.length;
}

// 桌機（列表在右欄、夠寬）用有表頭的表格，好掃描；手機用一欄卡片
const wideList = matchMedia('(min-width: 900px)');

function renderList() {
  const all = store.getRecords();
  renderListFilters(all);
  const box = $('#record-list');
  if (!all.length) {
    box.innerHTML = `<p class="muted empty-state">${escapeHtml(emptyText('list.empty'))}</p>`;
    return;
  }
  const list = listRecords(all, listFilter);
  if (!list.length) {
    box.innerHTML = `<p class="muted empty-state">${escapeHtml(t('list.noMatch'))}</p>`;
    return;
  }
  const showType = hasMultipleTypes(all);
  const byDate = listFilter.sort === 'new' || listFilter.sort === 'old'; // 依日期排序時才分月份
  const monthFmt = new Intl.DateTimeFormat(getLang(), { year: 'numeric', month: 'long' });
  const shown = list.slice(0, listLimit);
  const rest = list.length - shown.length;
  const more = rest > 0 ? `<button type="button" class="btn ghost wide list-more" data-more>${escapeHtml(t('list.more', { n: rest }))}</button>` : '';
  const count = `<p class="muted small list-count">${escapeHtml(t('list.count', { n: list.length, total: all.length }))}</p>`;
  let lastMonth = '';
  const monthHeader = (r, wrap) => {
    const ym = r.start.slice(0, 7);
    if (!byDate || ym === lastMonth) return '';
    lastMonth = ym;
    return wrap(escapeHtml(monthFmt.format(new Date(`${ym}-01T00:00`))));
  };
  if (wideList.matches) {
    const rows = shown.map((r) => monthHeader(r, (m) => `<tr class="list-month"><th colspan="6" scope="colgroup">${m}</th></tr>`) + recordRowHtml(r)).join('');
    box.innerHTML = `${count}<table class="record-table">
      <thead><tr>${['colWhen', 'colIntensity', 'colDuration', 'colType', 'colMeds', 'colFlags'].map((k) => `<th scope="col">${escapeHtml(t(`list.${k}`))}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody></table>${more}`;
  } else {
    const items = shown.map((r) => monthHeader(r, (m) => `<li class="list-month">${m}</li>`) + recordItemHtml(r, { showType })).join('');
    box.innerHTML = `${count}<ul class="record-list">${items}</ul>${more}`;
  }
}

// 清單卡片與桌機表格共用：日期、時間（未知時省略）、持續時間、疼痛程度，與幾個標記
const PRESSURE_DROP = -5;
function recordFacts(r) {
  const d = new Date(r.start);
  const drop = Number.isFinite(r.pressure_change_24h) && r.pressure_change_24h <= PRESSURE_DROP;
  return {
    date: dateLabel(d),
    time: hasTime(r.start) ? clockLabel(d) : '',
    dur: durText(r),
    level: Number.isFinite(r.intensity) ? Math.min(10, Math.max(0, r.intensity)) : null,
    badges: [
      isOngoing(r) && { cls: 'ongoing', text: t('list.ongoing') },
      r.aura?.length && { cls: 'aura', icon: 'aura', text: t('list.auraBadge') },
      needsDetails(r) && { cls: 'incomplete', icon: 'edit', text: t('list.flag.incomplete') },
      drop && { cls: 'pressure', icon: 'weather', text: t('list.pressureDrop', { d: Math.abs(r.pressure_change_24h) }) },
    ].filter(Boolean),
  };
}
const intensityHtml = (level) => `<span class="intensity ${level == null ? 'none' : `i${level}`}" ${level == null ? `title="${escapeHtml(t('cal.legendUnknown'))}"` : ''}>${level ?? '–'}</span>`;

// 桌機表格的一列（整列可點、可用鍵盤 Enter 打開）
function recordRowHtml(r) {
  const f = recordFacts(r);
  return `<tr class="record-row" data-id="${escapeHtml(r.id)}" tabindex="0">
    <td><span class="record-date">${escapeHtml(f.date)}</span> ${f.time ? `<span class="muted">${escapeHtml(f.time)}</span>` : ''}</td>
    <td>${intensityHtml(f.level)}</td>
    <td>${escapeHtml(f.dur)}</td>
    <td>${escapeHtml(r.type ? t(`opt.type.${r.type}`) : '')}</td>
    <td>${escapeHtml(formatList((r.meds ?? []).map((m) => medText(m, r.start))))}</td>
    <td>${escapeHtml(formatList(f.badges.map((x) => x.text)))}</td>
  </tr>`;
}

// 列表與日曆共用的一列：
// - 左：疼痛程度色塊（掃視時的錨點）
// - 主行：日期、時間（未知時省略）、持續時間
// - 膠囊：進行中、用藥、類型（只有使用者紀錄裡有兩種以上類型時才顯示）、其他標記
// showType 由呼叫端依整體紀錄決定
function recordItemHtml(r, { showType = false } = {}) {
  const f = recordFacts(r);
  const tag = (cls, content) => `<span class="tag ${cls}">${content}</span>`;
  const tags = [
    ...f.badges.map((x) => tag(x.cls, `${x.icon ? icon(x.icon) : ''}${escapeHtml(x.text)}`)),
    ...(r.meds ?? []).map((m) => tag('med', `${icon('pill')}${escapeHtml(medText(m, r.start))}`)),
    showType && r.type && r.type !== 'unknown' ? tag('type', escapeHtml(t(`opt.type.${r.type}`))) : '',
  ].filter(Boolean).join('');
  return `
    <li class="record" data-id="${escapeHtml(r.id)}">
      ${intensityHtml(f.level)}
      <div class="record-main">
        <div class="record-head">
          <span class="record-date">${escapeHtml(f.date)}</span>
          ${f.time ? `<span class="record-time">${escapeHtml(f.time)}</span>` : ''}
          ${f.dur ? `<span class="record-dur">${escapeHtml(f.dur)}</span>` : ''}
        </div>
        ${tags ? `<div class="record-tags">${tags}</div>` : ''}
      </div>
    </li>`;
}

// 使用者的紀錄裡有兩種以上（非「不確定」的）頭痛類型時，列表才顯示類型膠囊
function hasMultipleTypes(records) {
  return new Set(records.map((r) => r.type).filter((x) => x && x !== 'unknown')).size > 1;
}

// ---------- 日曆 ----------
//
// 兩種檢視（手機、電腦相同）：
// - 月：一次一個月，‹ › 或左右滑動切換，可一直往前；月份標籤是年月選擇器（直接跳）；旁邊的明細面板
//       沒選日期時列出整個月的紀錄，選了日期就列出當天的紀錄
// - 年：某一年 1–12 月的縮圖；點日期或月份標題會「往下鑽」到該月的月檢視（結果一定看得到）
//
// 狀態只有三個：檢視（calMode）、目前的月份（calMonth，年檢視取它的年份）、選取的日期。
// 一律透過 goCal() 改變狀態並重繪。

const CAL_KEY = 'hl.calMode';
const thisMonth = () => localDate(new Date()).slice(0, 7);
const shiftMonth = (ym, n) => localDate(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).slice(0, 7);
let calMode = 'month';
try { if (localStorage.getItem(CAL_KEY) === 'year') calMode = 'year'; } catch { /* ignore */ }
let calMonth = thisMonth(); // 'YYYY-MM'
let calSelected = null; // 'YYYY-MM-DD'

// 改變日曆狀態（未指定的保持不變；月份不會超過本月）並重繪
function goCal({ mode = calMode, month = calMonth, selected = null } = {}) {
  if (mode !== calMode) {
    calMode = mode;
    try { localStorage.setItem(CAL_KEY, mode); } catch { /* ignore */ }
  }
  calMonth = month > thisMonth() ? thisMonth() : month;
  calSelected = selected;
  renderCalendarView();
}

// 導覽列標籤：年檢視是年份文字；月檢視是原生年月選擇器（就地更新，正在操作時不重建，避免關掉選單）
function renderCalLabel() {
  const label = $('#cal-label');
  if (calMode === 'year') {
    label.innerHTML = `<span class="cal-label-text">${calMonth.slice(0, 4)}</span>`;
    return;
  }
  let input = $('#cal-month-input');
  if (!input) {
    label.innerHTML = `<input type="month" id="cal-month-input" aria-label="${escapeHtml(t('cal.pickMonth'))}">`;
    input = $('#cal-month-input');
  }
  input.max = thisMonth();
  if (document.activeElement !== input && input.value !== calMonth) input.value = calMonth;
}

function renderCalendarView() {
  const year = calMode === 'year';
  $('#view-calendar').classList.toggle('year', year);
  syncRadios('.cal-mode [data-cal-mode]', 'calMode', calMode);
  renderCalLabel();
  // 已在最新的月份／年份：不能再往後，也不需要「今天」
  const cur = year ? calMonth.slice(0, 4) : calMonth;
  const now = year ? thisMonth().slice(0, 4) : thisMonth();
  $('#cal-next').disabled = cur >= now;
  $('#cal-today').disabled = cur === now;

  const months = year ? Array.from({ length: 12 }, (_, i) => `${cur}-${pad(i + 1)}`) : [calMonth];
  $('#calendar-months').innerHTML = calendarHtml({ records: store.getRecords(), months, lang: getLang(), t, selected: calSelected, linkMonths: year });
  renderDayDetail();
}

// 月檢視旁的明細：選了日期 → 當天紀錄；沒選 → 整個月的紀錄（年檢視不顯示，點日期會進入月檢視）
function renderDayDetail() {
  const panel = $('#cal-detail');
  panel.hidden = calMode === 'year';
  if (calMode === 'year') return;
  const all = store.getRecords();
  const showType = hasMultipleTypes(all);
  const items = (calSelected
    ? all.filter((r) => daysCovered(r).includes(calSelected))
    : all.filter((r) => r.start?.startsWith(calMonth)))
    .sort((a, b) => b.start.localeCompare(a.start));
  const title = calSelected
    ? dateLabel(new Date(`${calSelected}T00:00`), { long: true })
    : t('cal.monthEntries', { n: items.length });
  panel.innerHTML = `
    <div class="cal-detail-head">
      <h4>${escapeHtml(title)}</h4>
      ${calSelected ? `<button type="button" class="link-btn" data-clear-day>${escapeHtml(t('cal.showMonth'))}</button>` : ''}
    </div>
    ${items.length
      ? `<ul class="record-list">${items.map((r) => recordItemHtml(r, { showType })).join('')}</ul>`
      : `<p class="muted small">${escapeHtml(emptyText(calSelected ? 'cal.noEntries' : 'cal.noEntriesMonth'))}</p>`}
    ${calSelected ? healthDayHtml(calSelected) : ''}
    ${calSelected ? `<button type="button" class="btn ghost small" data-add-day="${calSelected}">＋ ${escapeHtml(t('cal.addForDay'))}</button>` : ''}`;
}

// 點日期：年檢視往下鑽到該月；月檢視只更新選取與明細（不重繪整個月曆）
function selectDay(day) {
  if (calMode === 'year') return goCal({ mode: 'month', month: day.slice(0, 7), selected: day });
  calSelected = calSelected === day ? null : day;
  document.querySelectorAll('#calendar-months .cal-day.selected').forEach((b) => {
    b.classList.remove('selected');
    b.setAttribute('aria-pressed', 'false');
  });
  const btn = calSelected && $('#calendar-months').querySelector(`[data-day="${calSelected}"]`);
  btn?.classList.add('selected');
  btn?.setAttribute('aria-pressed', 'true');
  renderDayDetail();
  // 手機上明細在月曆下方：不在畫面內就捲過去
  const panel = $('#cal-detail');
  if (calSelected && panel.getBoundingClientRect().top > window.innerHeight - 120) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 往前／往後一個月（年檢視一次一年）
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// 換月份／年份時，新內容從移動的方向滑入一小段，看得出是往前還是往後（dir：-1 往前、1 往後）
function slideCalendar(dir) {
  if (reduceMotion.matches) return;
  const x = dir * (isRtl() ? -1 : 1) * 24;
  $('#calendar-months').animate(
    [{ transform: `translateX(${x}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' },
  );
}

// 往前／往後一個月（年檢視一年）；已在本月時不動
function stepCalendar(n) {
  const before = calMonth;
  goCal({ month: shiftMonth(calMonth, calMode === 'year' ? 12 * n : n) });
  if (calMonth !== before) slideCalendar(n);
}

function onCalendarClick(e) {
  const el = e.target.closest('[data-cal-mode],#cal-prev,#cal-next,#cal-today,[data-open-month],[data-day],[data-clear-day],li[data-id],[data-add-day]');
  if (!el) return;
  if (el.dataset.calMode) return goCal({ mode: el.dataset.calMode });
  if (el.id === 'cal-prev') return stepCalendar(-1);
  if (el.id === 'cal-next') return stepCalendar(1);
  if (el.id === 'cal-today') {
    goCal({ month: thisMonth() });
    return slideCalendar(1);
  }
  if (el.dataset.openMonth) return goCal({ mode: 'month', month: el.dataset.openMonth });
  if (el.dataset.day) return selectDay(el.dataset.day);
  if (el.hasAttribute('data-clear-day')) return goCal();
  if (el.dataset.id) return openForm(store.getRecords().find((r) => r.id === el.dataset.id));
  // 補登：日期用選取的那天，時間先帶目前時間
  if (el.dataset.addDay) openForm(null, { start: `${el.dataset.addDay}T${nowLocal().slice(11)}` });
}

// 月檢視可以左右滑動切換月份（往右滑 = 上個月）
function bindCalendarSwipe() {
  const box = $('#calendar-months');
  let x0 = null;
  let y0 = null;
  box.addEventListener('touchstart', (e) => { [x0, y0] = [e.touches[0].clientX, e.touches[0].clientY]; }, { passive: true });
  box.addEventListener('touchend', (e) => {
    if (x0 == null || calMode !== 'month') return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    stepCalendar((dx > 0) !== isRtl() ? -1 : 1);
  }, { passive: true });
}

// 統計頁由 statsview.js 負責（篩選、我的趨勢、看診摘要）
let statsView = null;
function renderStats() {
  statsView?.render();
}

// 首頁摘要卡：每張都點得進去看細節（日曆／統計／清單）
function renderHomeSummary() {
  const records = store.getRecords().filter((r) => r.start);
  const el = $('#home-summary');
  el.hidden = !records.length;
  if (!records.length) return;
  const today = localDate(new Date());
  const lastDay = records.reduce((max, r) => {
    const d = (r.end || r.start).slice(0, 10);
    return d > max ? d : max;
  }, '');
  const since = dayDiff(lastDay, today);
  const m = monthStats(records, thisMonth());
  const incomplete = records.filter(needsDetails).length;
  const moh = m.mohWarnings.length > 0;
  const card = (go, label, value, note = '', { tone = '', flag = '' } = {}) => `
    <button type="button" class="tile summary-card" data-go="${go}" ${flag ? `data-flag="${flag}"` : ''} ${tone ? `data-tone="${tone}"` : ''}>
      <span class="tile-label">${escapeHtml(label)}</span>
      <span class="tile-value">${escapeHtml(value)}</span>
      ${note ? `<span class="summary-note">${tone ? icon('alert') : ''}${escapeHtml(note)}</span>` : ''}
    </button>`;
  const sinceValue = records.some(isOngoing) ? t('list.ongoing') : since <= 0 ? t('home.todayShort') : t('home.days', { n: since });
  el.innerHTML = [
    card('calendar', t('home.cardMonth'), t('home.days', { n: m.headacheDays })),
    card('stats', t('home.cardMeds'), t('home.days', { n: m.medDays }), moh ? t('home.mohShort') : '', { tone: moh ? 'warn' : '' }),
    card('list', t('home.cardSince'), sinceValue),
    incomplete ? card('list', t('home.cardIncomplete'), t('home.items', { n: incomplete }), t('home.incompleteNote'), { flag: 'incomplete' }) : '',
  ].join('');
}

// 新手三步驟：記第一筆 → 登入備份 → （選用）天氣。做完或略過後就不再出現
const ONBOARD_KEY = 'hl.onboarding';
function onboardingSteps() {
  return [
    { key: 'record', done: store.getRecords().length > 0 },
    { key: 'backup', done: !!auth.getEmail() },
    { key: 'weather', done: weather.getPref() != null },
  ];
}
// 新手步驟出現時，它就是首頁唯一的提示：備份卡、天氣提示都收起來（步驟裡已經包含）
const onboardingDismissed = () => store.isDemo() || localStorage.getItem(ONBOARD_KEY) === 'done';

// 回傳有沒有顯示，給其他首頁提示決定要不要讓位
function renderOnboarding() {
  const el = $('#onboarding');
  const steps = onboardingSteps();
  el.hidden = onboardingDismissed() || steps.every((st) => st.done);
  if (el.hidden) return false;
  const next = steps.find((st) => !st.done)?.key;
  const action = {
    backup: `<button type="button" class="btn small" data-onboard="signin" ${authReady ? '' : 'disabled'}>${escapeHtml(t('auth.signIn'))}</button>`,
    weather: `<button type="button" class="btn small" data-onboard="weather">${escapeHtml(t('weather.enable'))}</button>
      <button type="button" class="btn ghost small" data-onboard="noweather">${escapeHtml(t('weather.dismiss'))}</button>`,
  };
  el.innerHTML = `
    <h2 class="card-title" id="onboard-title">${escapeHtml(t('onboard.title'))}</h2>
    <ol class="onboard-steps">${steps.map((st, i) => `
      <li class="onboard-step" data-done="${st.done}" ${st.key === next ? 'aria-current="step"' : ''}>
        <span class="onboard-mark">${st.done ? icon('check') : i + 1}</span>
        <div>
          <p class="onboard-name">${escapeHtml(t(`onboard.${st.key}`))}${st.done ? `<span class="visually-hidden">${escapeHtml(t('onboard.doneSr'))}</span>` : ''}</p>
          ${st.done ? '' : `<p class="muted small">${escapeHtml(t(`onboard.${st.key}Help`))}</p>`}
          ${st.key === next && action[st.key] ? `<div class="actions">${action[st.key]}</div>` : ''}
        </div>
      </li>`).join('')}
    </ol>
    <button type="button" class="link-btn small" data-onboard="skip">${escapeHtml(t('onboard.skip'))}</button>`;
  return true;
}

// 有紀錄但還沒登入：首頁顯示「尚未備份」卡片（比頂部橫幅更具體：幾筆、會怎麼遺失）
const needsBackup = () => !store.isDemo() && !auth.getEmail() && store.getRecords().length > 0;
function renderBackupCard(onboarding) {
  const show = needsBackup();
  $('#backup-card').hidden = !show || onboarding;
  if (show) $('#backup-body').textContent = t('backup.body', { n: store.getRecords().length });
  $('#btn-backup').disabled = !authReady;
}

// 新使用者（還沒有任何紀錄）在首頁看到一句理念，有紀錄後就收起來
function renderTagline() {
  const fresh = !store.getRecords().length; // 示範模式一定有資料
  $('#tagline').hidden = !fresh;
  $('#btn-try-demo').hidden = !fresh;
}

// ---------- AI 分析 ----------

const AI_KEY = 'hl.ai';
let ai = null; // 用到才載入
let aiPrompt = '';
const aiState = (() => {
  try { return { preset: 'overview', count: 30, notes: true, ...JSON.parse(localStorage.getItem(AI_KEY) || '{}') }; } catch { return { preset: 'overview', count: 30, notes: true }; }
})();

async function openAiDialog() {
  ai ??= await import('./aianalysis.js');
  const chip = (field, value, labelText) => `<label class="chip"><input type="radio" name="${field}" value="${value}"><span>${escapeHtml(labelText)}</span></label>`;
  $('#ai-presets').innerHTML = ai.AI_PRESETS.map((p) => chip('ai-preset', p, t(`ai.p_${p}`))).join('');
  $('#ai-counts').innerHTML = ai.AI_COUNTS.map((n) => chip('ai-count', n, t('ai.countN', { n }))).join('');
  $(`#ai-presets input[value="${aiState.preset}"]`).checked = true;
  $(`#ai-counts input[value="${aiState.count}"]`).checked = true;
  $('#ai-notes').checked = aiState.notes;
  updateAiPrompt();
  openDialog($('#ai-dialog'));
}

function updateAiPrompt() {
  aiState.preset = $('#ai-presets input:checked')?.value ?? 'overview';
  aiState.count = Number($('#ai-counts input:checked')?.value ?? 30);
  aiState.notes = $('#ai-notes').checked;
  try { localStorage.setItem(AI_KEY, JSON.stringify(aiState)); } catch { /* ignore */ }
  const { prompt, count } = ai.buildAnalysisPrompt(store.getRecords(), { ...aiState, includeNotes: aiState.notes, lang: getLang() });
  aiPrompt = prompt;
  const links = ai.aiLinks(prompt);
  $('#ai-open-chatgpt').href = links.chatgpt;
  $('#ai-open-claude').href = links.claude;
  $('#ai-privacy').textContent = t('ai.privacy', { n: count });
  $('#ai-hint').textContent = t(links.fits ? 'ai.hintFilled' : 'ai.hintPaste');
  $('#ai-preview').textContent = prompt;
}

// 開啟 AI 前一律先複製（內容太長、網址放不下時，使用者貼上即可）
function copyAiPrompt() {
  navigator.clipboard?.writeText(aiPrompt).then(() => toast(t('ai.copied'))).catch(() => {});
}

// ---------- 加到主畫面 ----------

// Chrome / Edge / Android 會先發出 beforeinstallprompt，留著等使用者按按鈕時再顯示
let installPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function renderInstall() {
  $('#btn-install').hidden = isStandalone();
}

async function install() {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === 'accepted') toast(t('install.done'));
    return;
  }
  // 不支援直接安裝：依裝置顯示步驟
  const steps = isIOS()
    ? [`${icon('share')} ${escapeHtml(t('install.ios1'))}`, `${icon('addBox')} ${escapeHtml(t('install.ios2'))}`]
    : /Android/i.test(navigator.userAgent)
      ? [escapeHtml(t('install.android'))]
      : [escapeHtml(t('install.desktop', { key: /Mac/i.test(navigator.platform) ? '⌘ + D' : 'Ctrl + D' }))];
  $('#install-steps').innerHTML = steps.map((s) => `<li>${s}</li>`).join('');
  $('#install-dialog').showModal();
}

// ---------- 分享網站 ----------

// 只分享網站網址（不含任何紀錄）。支援的瀏覽器叫出系統分享面板，否則複製連結
async function shareSite() {
  const url = document.querySelector('link[rel="canonical"]')?.href ?? location.href;
  const data = { title: t('share.name'), text: t('share.text'), url };
  try {
    if (navigator.share) return await navigator.share(data);
    await navigator.clipboard.writeText(url);
    toast(t('share.copied'));
  } catch (e) {
    if (e?.name !== 'AbortError') toast(t('share.failed')); // 使用者關掉分享面板不算失敗
  }
}

// ---------- 示範模式 ----------

async function enterDemo() {
  const { buildDemoRecords } = await import('./demo.js');
  store.enterDemo(buildDemoRecords());
  location.reload();
}

function exitDemo() {
  store.exitDemo();
  location.reload();
}

function renderWeatherPrompt(onboarding) {
  $('#weather-prompt').hidden = onboarding || store.isDemo() || weather.getPref() != null || !store.getRecords().length;
}

// js/theme.js 在 <head> 同步載入，headackTheme 一定存在
function renderThemeChoice() {
  syncRadios('[data-theme-choice]', 'themeChoice', headackTheme.get());
}

function renderSettings() {
  $('#btn-demo').textContent = t(store.isDemo() ? 'demo.exit' : 'demo.enter');
  $('#weather-toggle').checked = weather.getPref() === 'on';
  // 試算表裡有 health_daily 分頁才顯示（已開啟的也顯示，才關得掉）
  $('#health-card').hidden = store.isDemo() || !(health.getPref() || sheet?.hasTab(health.DAILY_SHEET));
  $('#health-toggle').checked = health.getPref();
  renderThemeChoice();
  const email = auth.getEmail();
  $('#account-email').textContent = email || t('auth.localOnly');
  $('#btn-signout').hidden = !email;
  $('#btn-clear').disabled = !store.getRecords().length;
  $('#btn-export').disabled = !store.getRecords().length;
  const link = $('#sheet-link');
  link.hidden = !sheet;
  if (sheet) link.href = sheet.url;
}

function render() {
  renderSync();
  renderInstall();
  renderOngoing();
  renderHomeSummary();
  const onboarding = renderOnboarding();
  renderBackupCard(onboarding);
  renderTagline();
  renderWeatherPrompt(onboarding);
  renderList();
  if (document.body.dataset.view === 'calendar') renderCalendarView(); // 隱藏時不畫，切過去時再畫
  renderStats();
  renderSettings();
}

// 語言切換後重建由 JS 產生的文字（靜態文字由 i18n.applyI18n 處理）
function refreshLanguage() {
  $('#copyright').textContent = t('footer.copyright', { year: new Date().getFullYear() });
  $('#footer-version').textContent = `v${APP_VERSION}`;
  $('#app-version').textContent = t('settings.version', { v: APP_VERSION });
  buildFormOptions();
  render();
}

// 版面（手機 / 桌機）由 CSS 依 body[data-view] 決定
// 每個分頁各記自己的捲動位置：從清單切去別頁再回來，停在原本看的地方
function showView(name) {
  const prev = document.body.dataset.view;
  if (prev) viewScroll[prev] = window.scrollY;
  document.body.dataset.view = name;
  renderSync(); // 首頁與其他分頁的提醒方式不同
  if (name === 'stats') statsView?.render(); // 隱藏時量不到圖表寬度，切過來再畫一次
  if (name === 'calendar') renderCalendarView();
  // 平滑捲動的過程會被分頁列當成往下滑而縮起來，所以用 instant，捲完再展開
  if (prev !== name) window.scrollTo({ top: viewScroll[name] ?? 0, behavior: 'instant' });
  expandTabbar();
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
}

// ---------- 啟動 ----------

function bindEvents() {
  const f = $('#record-form').elements;
  medEditor = createMedEditor($('#med-editor'), {
    t,
    getFrequent: frequentMeds,
    // 發作進行中才預填現在；補記過去的留空
    makeDose: (code) => newDose(code, {
      intensity: intensityPicker.get(),
      at: isLive({ start: f.start.value, end: f.end.value, end_unknown: f.end_unknown.checked }) ? nowLocal() : '',
    }),
    getStart: () => f.start.value,
  });
  headMap = createHeadMap($('#head-map'), { t });
  intensityPicker = createIntensityPicker($('#intensity-options'));

  $('#btn-signin').addEventListener('click', signIn);
  $('#btn-sync').addEventListener('click', trySync);
  $('#btn-refresh').addEventListener('click', refreshSources);
  $('#source-strip').addEventListener('click', () => {
    showView('settings');
    $('#sources-card').scrollIntoView({ block: 'start' });
  });
  $('#btn-signout').addEventListener('click', openSignOut);
  $('#btn-signout-confirm').addEventListener('click', signOut);
  $('#btn-quick-start').addEventListener('click', quickStart);
  $('#btn-full').addEventListener('click', () => openForm(null));
  $('#fab').addEventListener('click', () => openForm(null));

  $('#ongoing').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action], button[data-intensity]');
    if (!btn) return;
    const id = btn.closest('[data-id]').dataset.id;
    if (btn.dataset.intensity) setIntensity(id, Number(btn.dataset.intensity));
    else if (btn.dataset.action === 'end') endRecord(id);
    else if (btn.dataset.action === 'end-unknown') endRecord(id, { unknown: true });
    else if (btn.dataset.action === 'med') takeMed(id, btn.dataset.value);
    else openForm(store.getRecords().find((r) => r.id === id), {}, { focus: btn.dataset.action === 'end-at' ? 'end' : '' });
  });

  $('#list-filters').addEventListener('click', (e) => {
    const typeBtn = e.target.closest('[data-list-type]');
    const flagBtn = e.target.closest('[data-list-flag]');
    if (typeBtn) listFilter.type = typeBtn.dataset.listType;
    else if (flagBtn) {
      const k = flagBtn.dataset.listFlag;
      listFilter.flags = listFilter.flags.includes(k) ? listFilter.flags.filter((x) => x !== k) : [...listFilter.flags, k];
    } else return;
    listChanged();
  });
  $('#list-filters').addEventListener('change', (e) => {
    if (e.target.id !== 'list-sort') return;
    listFilter.sort = e.target.value;
    listChanged();
  });
  wideList.addEventListener('change', renderList);
  $('#record-list').addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) {
      listLimit += LIST_STEP;
      return renderList();
    }
    const row = e.target.closest('[data-id]');
    if (row) openForm(store.getRecords().find((r) => r.id === row.dataset.id));
  });
  $('#record-list').addEventListener('keydown', (e) => {
    const row = e.target.closest('tr[data-id]');
    if (row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      row.click(); // 跟滑鼠點同一條路
    }
  });

  $('#record-form').addEventListener('submit', submitForm);
  f.end_unknown.addEventListener('change', syncEndUnknown);
  f.start.addEventListener('change', renderFormSleep);
  // 單選膠囊：點已選的那一個可以取消（radio 預設不能取消）
  $('#record-form').addEventListener('pointerdown', (e) => {
    const input = e.target.closest('label.chip')?.querySelector('input[type="radio"]');
    if (input) input.dataset.wasChecked = String(input.checked);
  });
  $('#record-form').addEventListener('click', (e) => {
    const input = e.target.closest('input[type="radio"]');
    if (input?.dataset.wasChecked === 'true') input.checked = false;
    if (input) delete input.dataset.wasChecked;
  });

  // 對話框標題列的 ✕
  document.addEventListener('click', (e) => e.target.closest('[data-close-dialog]')?.closest('dialog')?.close());
  $('#btn-delete').addEventListener('click', deleteEditing);

  statsView = createStatsView($('#view-stats'), { t, getLang, getRecords: store.getRecords, onAiAnalysis: openAiDialog, emptyText });
  $('#ai-presets').addEventListener('change', updateAiPrompt);
  $('#ai-counts').addEventListener('change', updateAiPrompt);
  $('#ai-notes').addEventListener('change', updateAiPrompt);
  $('#ai-open-chatgpt').addEventListener('click', copyAiPrompt);
  $('#ai-open-claude').addEventListener('click', copyAiPrompt);
  $('#ai-copy').addEventListener('click', copyAiPrompt);
  quickFlow = createQuickFlow($('#quick-dialog'), {
    t,
    getRecord: (id) => store.getRecords().find((r) => r.id === id),
    saveRecord: (r) => save(r, false, { quiet: true }),
    frequentMeds,
    medText,
    now: nowLocal,
    notify: (msg) => (needsBackup()
      ? toast(msg, 8000, { label: t('backup.short'), icon: 'cloudUp', run: signIn })
      : toast(msg, 5000)),
    discard: (id) => {
      const r = store.getRecords().find((x) => x.id === id);
      if (r) deleteWithUndo(r);
    },
  });
  $('#view-calendar').addEventListener('click', onCalendarClick);
  $('#view-calendar').addEventListener('change', (e) => {
    if (e.target.id === 'cal-month-input' && e.target.value) goCal({ month: e.target.value });
  });
  bindCalendarSwipe();

  $('#btn-weather-on').addEventListener('click', enableWeather);
  $('#btn-weather-off').addEventListener('click', disableWeather);
  $('#onboarding').addEventListener('click', (e) => {
    const what = e.target.closest('[data-onboard]')?.dataset.onboard;
    if (what === 'signin') signIn();
    else if (what === 'weather') enableWeather();
    else if (what === 'noweather') disableWeather();
    else if (what === 'skip') {
      localStorage.setItem(ONBOARD_KEY, 'done');
      render();
    }
  });
  $('#home-summary').addEventListener('click', (e) => {
    const card = e.target.closest('[data-go]');
    if (!card) return;
    if (card.dataset.go === 'list') {
      // 點「待補資料」只看缺資料的；其他卡片清掉篩選看全部
      Object.assign(listFilter, { type: '', flags: card.dataset.flag ? [card.dataset.flag] : [] });
      listChanged();
    }
    if (card.dataset.go === 'calendar') goCal({ mode: 'month', month: thisMonth() }); // 卡片說的是本月
    showView(card.dataset.go);
  });
  $('#weather-toggle').addEventListener('change', (e) => (e.target.checked ? enableWeather() : disableWeather()));
  $('#health-toggle').addEventListener('change', (e) => setHealth(e.target.checked));
  $('.theme-seg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-choice]');
    if (!btn) return;
    headackTheme.set(btn.dataset.themeChoice);
    renderThemeChoice();
  });
  $('#aura-options').addEventListener('change', updateAuraWarning);

  $('#btn-clear').addEventListener('click', openClearDialog);
  $('#btn-backup').addEventListener('click', signIn);
  $('#btn-install').addEventListener('click', install);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    renderInstall();
  });
  $('#btn-try-demo').addEventListener('click', enterDemo);
  $('#btn-demo-exit').addEventListener('click', exitDemo);
  $('#btn-demo').addEventListener('click', () => (store.isDemo() ? exitDemo() : enterDemo()));
  $('#btn-share').addEventListener('click', shareSite);
  $('#clear-input').addEventListener('input', onClearInput);
  $('#clear-form').addEventListener('submit', confirmClear);

  $('#btn-import').addEventListener('click', openImport);
  $('#btn-copy-prompt').addEventListener('click', copyPrompt);
  $('#import-text').addEventListener('input', previewImport);
  $('#import-preview').addEventListener('change', (e) => { if (e.target.matches('[data-suspect]')) updateImportButton(); });
  // 直接選擇匯出的 JSON 檔：讀進文字框，沿用同一套解析與預覽
  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('#import-text').value = await file.text();
    e.target.value = '';
    previewImport();
  });
  $('#btn-export').addEventListener('click', exportRecords);
  $('#import-form').addEventListener('submit', confirmImport);

  const langSelect = $('#lang-select');
  langSelect.innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  langSelect.addEventListener('change', async () => {
    await setLang(langSelect.value);
    refreshLanguage();
  });

  document.querySelectorAll('.nav button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  initTabbar({ tabs: '.nav', mobile: '(max-width: 899px)' }); // 手機分頁列往下滑縮成左下角小圓

  window.addEventListener('online', () => { trySync().finally(fillWeather); });
  window.addEventListener('offline', () => { syncState = 'offline'; renderSync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') trySync(); });
  store.onChange(render);
}

async function init() {
  applyIcons();
  bindEvents();
  await initI18n();
  $('#lang-select').value = getLang();
  refreshLanguage();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  watchForUpdate({ ask: () => { updateReady = true; renderSync(); } }); // store.js 每次都直接寫 localStorage：不用先存
  try {
    await auth.initAuth();
    authReady = true;
  } catch (e) {
    console.warn('GIS unavailable (offline?)', e); // 離線時仍可本機記錄
  }
  render();
  trySync().finally(fillWeather); // 先拉一次雲端最新資料再補天氣
}

init();
