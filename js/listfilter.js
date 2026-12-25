// 清單的篩選與排序（純函式，方便測試）

import { hasTime } from './stats.js';

// 沒有結束時間、沒標「忘了什麼時候結束」、且在 72 小時內開始，才算「進行中」（匯入的舊紀錄常沒有結束時間）
const ONGOING_WINDOW_MS = 72 * 3600 * 1000;
export function isOngoing(r, { now = Date.now() } = {}) {
  return !!r.start && !r.end && !r.end_unknown && now - new Date(r.start) < ONGOING_WINDOW_MS;
}

// 待補資料：已經結束（不是進行中），但缺結束時間、疼痛程度，或吃了藥沒填效果。
// 已標「忘了什麼時候結束」的不算缺結束時間：那就是答案。
// 只有日期、沒有時間的紀錄（多半是匯入的舊資料）不算：那些本來就補不回來，只會讓數字一直掛著
// （第二個參數用物件：直接丟給 Array.filter 時，索引不會被當成 now）
export function needsDetails(r, { now = Date.now() } = {}) {
  if (!r.start || !hasTime(r.start) || isOngoing(r, { now })) return false;
  return (!r.end && !r.end_unknown) || !Number.isFinite(r.intensity) || (r.meds?.length > 0 && !r.med_effect);
}

export const LIST_FLAGS = {
  aura: (r) => r.aura?.length > 0,
  meds: (r) => r.meds?.length > 0,
  severe: (r) => r.intensity >= 7,
  incomplete: (r) => needsDetails(r),
};

// 持續分鐘數；沒有結束時間的排最後
const durationMin = (r) => (r.end ? (new Date(r.end) - new Date(r.start)) / 60000 : -1);
const byNewest = (a, b) => (b.start || '').localeCompare(a.start || '');
export const LIST_SORTS = {
  new: byNewest,
  old: (a, b) => -byNewest(a, b),
  intensity: (a, b) => (b.intensity ?? -1) - (a.intensity ?? -1) || byNewest(a, b),
  duration: (a, b) => durationMin(b) - durationMin(a) || byNewest(a, b),
};

// { type, flags, sort }：類型單選、條件全部都要符合（AND）
export function listRecords(records, { type = '', flags = [], sort = 'new' } = {}) {
  return records
    .filter((r) => r.start && (!type || (r.type || 'unknown') === type) && flags.every((k) => LIST_FLAGS[k]?.(r)))
    .sort(LIST_SORTS[sort] ?? byNewest);
}
