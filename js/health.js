// 健康數據（選用）：從試算表的 health_daily 分頁讀出每天的睡眠、步數、運動與心率，
// 在日曆與紀錄旁邊一起顯示。這個分頁由使用者自己的工具（例如每天跑的 AI agent）寫入，
// 本網站只讀不寫。欄位格式見 docs/health-data.md。
//
// 每一列是一天；睡眠欄位是「這天早上起床」的那一覺（日期 = 起床那天）。

import { addDays, hasTime } from './stats.js';
import { clockLabel } from './i18n.js';

export const DAILY_SHEET = 'health_daily';

const PREF_KEY = 'hl.health'; // 'on' | 未設定（預設關閉）
const CACHE_KEY = 'hl.healthDaily';
const META_KEY = 'hl.healthMeta'; // { lastOk：上次成功讀取（ISO）, tabFound：試算表有沒有這個分頁 }

// 試算表欄名 → 程式裡的欄位。欄名就是與寫入端的約定，改了兩邊要一起改。
const COLUMNS = {
  日期: 'date',
  校正後步數: 'steps',
  靜息心率_bpm: 'rhr',
  HRV_ms: 'hrv',
  運動時間_分: 'exercise_min',
  跑步時間_分: 'run_min',
  跑步距離_km: 'run_km',
  步行時間_分: 'walk_min',
  騎車時間_分: 'bike_min',
  騎車距離_km: 'bike_km',
  重訓時間_分: 'strength_min',
  入睡時間: 'bedtime',
  起床時間: 'waketime',
  實際睡眠_小時: 'sleep_h',
  深睡_小時: 'deep_h',
  REM_小時: 'rem_h',
  '睡眠效率_%': 'sleep_eff',
  更新時間: 'updated', // 寫入工具最後一次更新這一列的時間（原樣保留，只用來顯示）
};

const TIME_FIELDS = new Set(['bedtime', 'waketime']);

export function getPref() {
  try { return localStorage.getItem(PREF_KEY) === 'on'; } catch { return false; }
}

export function setPref(on) {
  try {
    if (on) localStorage.setItem(PREF_KEY, 'on');
    else localStorage.removeItem(PREF_KEY);
  } catch { /* ignore */ }
  if (!on) clearDays();
}

// 關閉、登出或換帳號時丟掉本機暫存
export function clearDays() {
  cache = new Map();
  meta = {};
  readAt = 0;
  try {
    localStorage.removeItem(CACHE_KEY);
    localStorage.removeItem(META_KEY);
  } catch { /* ignore */ }
}

// 試算表裡的時間「2026-03-01 0:30」→ 本機時間字串「2026-03-01T00:30」（與頭痛紀錄的 start 同格式）
function toIso(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/.exec(String(s).trim());
  return m ? `${m[1]}T${m[2].padStart(2, '0')}:${m[3]}` : '';
}

// 以 UNFORMATTED_VALUE 讀取，數字欄位是 number；寫成文字的也接受，但不猜千分位或小數逗號
function toNumber(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 整張分頁（含標題列）→ Map<'YYYY-MM-DD', 一天的資料>。缺的欄位就是沒有，不報錯。
export function parseDaily(rows) {
  const [header = [], ...body] = rows;
  const fields = header.map((h) => COLUMNS[String(h).trim()] ?? null);
  const days = new Map();
  for (const row of body) {
    const day = {};
    fields.forEach((f, i) => {
      if (!f) return;
      if (f === 'date') day.date = String(row[i] ?? '').trim().slice(0, 10);
      else if (TIME_FIELDS.has(f)) day[f] = toIso(row[i] ?? '');
      else if (f === 'updated') day.updated = String(row[i] ?? '').trim();
      else day[f] = toNumber(row[i]);
    });
    if (/^\d{4}-\d{2}-\d{2}$/.test(day.date ?? '')) days.set(day.date, day);
  }
  return days;
}

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}

let cache = getPref() ? new Map(readJson(CACHE_KEY, [])) : new Map();
let meta = getPref() ? readJson(META_KEY, {}) : {};
let readAt = 0; // 上次從試算表讀取的時間（本次開啟頁面）；0 = 還沒讀過

// 距離上次讀取超過 ms 才需要再讀
export function isStale(ms) {
  return Date.now() - readAt >= ms;
}

// 讀取失敗時也記一下，避免每次同步都重試
export function markRead() {
  readAt = Date.now();
}

// 讀取失敗：保留上次的資料，標示失敗（下次成功讀取或清除時解除）
export function markFailed() {
  markRead();
  meta = { ...meta, error: true };
}

// 下次同步一定重讀（手動重新整理）
export function markStale() {
  readAt = 0;
}

// 讀取成功：tabFound = 試算表有沒有這個分頁（沒有時 days 是空的）
export function setDays(days, { tabFound = true } = {}) {
  cache = days;
  meta = { lastOk: new Date().toISOString(), tabFound };
  markRead();
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify([...days]));
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch { /* 空間不足 */ }
}

// 給狀態顯示用：上次成功讀取、分頁在不在、有幾天、最新一天、寫入工具最後更新的時間
export function summary() {
  let newest = '';
  let sourceUpdated = '';
  for (const d of cache.values()) {
    if (d.date > newest) newest = d.date;
    if (d.updated && d.updated > sourceUpdated) sourceUpdated = d.updated;
  }
  return { lastOk: meta.lastOk ?? null, tabFound: meta.tabFound, error: !!meta.error, days: cache.size, newest, sourceUpdated };
}

export function dayData(date) {
  return cache.get(date) ?? null;
}

// 頭痛開始前的那一覺：開始那天起床的那一覺（3/2 的頭痛 → 3/2 那列，也就是 3/1–3/2 那晚）。
// 只有確定頭痛在那一覺入睡之前就開始（例如凌晨還沒睡），才是前一天起床的那一覺。
// 時間 00:00 代表只知道日期（匯入的舊紀錄），一律取當天的。
// 回傳 { date, day }；那天的睡眠還沒有資料時 day 是 null，不拿別天的頂替。
// 比最早一筆健康數據還早的紀錄回傳 null（那時還沒開始記，不用提示缺資料）。
export function sleepBefore(start, days = cache) {
  if (!start) return null;
  const withSleep = (date) => (days.get(date)?.sleep_h != null ? days.get(date) : null);
  let date = start.slice(0, 10);
  const bedtime = withSleep(date)?.bedtime;
  if (hasTime(start) && bedtime && bedtime > start) date = addDays(date, -1);
  const day = withSleep(date);
  if (!day && ![...days.keys()].some((d) => d <= date)) return null;
  return { date, day };
}

// ---------- 顯示文字 ----------

const fmt = (n, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits);
const clock = (iso) => clockLabel(new Date(iso));
const paren = (t, parts) => (parts.length ? t('health.paren', { x: parts.join(' · ') }) : '');

// 睡眠一行：「睡眠 7 小時（深睡 1.2 · REM 1.5 · 效率 90%）00:30–08:00」
export function sleepText(t, d) {
  if (d?.sleep_h == null) return '';
  const parts = [
    d.deep_h != null ? t('health.deep', { h: fmt(d.deep_h) }) : '',
    d.rem_h != null ? t('health.rem', { h: fmt(d.rem_h) }) : '',
    d.sleep_eff != null ? t('health.eff', { p: fmt(d.sleep_eff, 0) }) : '',
  ].filter(Boolean);
  const range = d.bedtime && d.waketime ? ` ${clock(d.bedtime)}–${clock(d.waketime)}` : '';
  return `${t('health.sleep', { h: fmt(d.sleep_h) })}${paren(t, parts)}${range}`;
}

// 活動一行：步數、運動總時間與各類運動
export function activityText(t, d, lang) {
  if (!d) return '';
  const sports = [
    ['run', d.run_min, d.run_km],
    ['walk', d.walk_min, null],
    ['bike', d.bike_min, d.bike_km],
    ['strength', d.strength_min, null],
  ].filter(([, min]) => min > 0)
    .map(([k, min, km]) => t(`health.sport.${k}`, { m: fmt(min, 0) }) + (km > 0 ? ` ${fmt(km)} km` : ''));
  return [
    d.steps != null ? t('health.steps', { n: Math.round(d.steps).toLocaleString(lang) }) : '',
    d.exercise_min > 0 ? t('health.exercise', { m: fmt(d.exercise_min, 0) }) + paren(t, sports) : '',
  ].filter(Boolean).join(' · ');
}

export function heartText(t, d) {
  if (!d) return '';
  return [
    d.rhr != null ? t('health.rhr', { n: fmt(d.rhr, 0) }) : '',
    d.hrv != null ? t('health.hrv', { n: fmt(d.hrv, 0) }) : '',
  ].filter(Boolean).join(' · ');
}
