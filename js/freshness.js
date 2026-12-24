// 資料來源的狀態：把「網站這邊同步到哪裡」與「資料本身新不新」分開判斷，
// 讓畫面分得出：還沒登入、讀取中、讀取失敗（顯示上次成功的資料）、真的沒有資料、資料過期。
// 只有判斷邏輯，不碰畫面與儲存；文字由呼叫端依 state 決定。

import { addDays, dayDiff } from './stats.js';

// 健康數據超過這麼多天沒有新的一天，就算過期（寫入工具每天跑；今天的資料要等明天才完整，所以容許 2 天）
export const HEALTH_STALE_DAYS = 2;

// 頭痛紀錄 ↔ Google 試算表
// - local：沒登入過，紀錄只在這台裝置
// - reconnect：登入過但權杖過期，暫時沒辦法同步
// - loading：同步中
// - error / offline：上次同步失敗，畫面上是 lastOk 那次的資料（加上本機還沒送出的修改）
// - ok：已同步
// pending（本機還沒寫入試算表的筆數）獨立回傳，不會讓 ok 蓋掉它
// 同步失敗、離線、登入過期：畫面上是上次成功同步的資料
export const isFailed = (state) => state === 'error' || state === 'offline' || state === 'reconnect';

// 畫面的語氣：ok ✓、warn ⚠、busy 讀取中、''（關閉、示範）
const TONE = { ok: 'ok', loading: 'busy', off: '', demo: '' };
const withTone = (st) => ({ ...st, tone: TONE[st.state] ?? 'warn' });

export function sheetStatus({ demo = false, email, hasToken, syncState, lastOk, pending = 0 }) {
  if (demo) return withTone({ state: 'demo', pending: 0, lastOk: null });
  let state;
  if (!email) state = 'local';
  else if (!hasToken) state = 'reconnect';
  else if (syncState === 'syncing') state = 'loading';
  else if (syncState === 'offline') state = 'offline';
  else if (syncState === 'error') state = 'error';
  else if (!lastOk) state = 'loading'; // 有權杖但還沒成功同步過一次：還不知道雲端有什麼
  else state = 'ok';
  return withTone({ state, pending, lastOk: lastOk ?? null });
}

// 健康數據分頁（外部工具寫入，網站只讀）
// - off：沒開啟；local：沒登入讀不到；loading：讀取中；error：讀取失敗（顯示上次讀到的）
// - missing：試算表沒有這個分頁；empty：分頁在、但沒有任何一天（真的是 0）
// - stale：最新一天距今超過 HEALTH_STALE_DAYS；ok
export function healthStatus(input) {
  return withTone(healthState(input));
}

function healthState({ on, email, reading = false, error = false, tabFound, days = 0, newest = '', lastOk, sourceUpdated = '', today }) {
  const base = { lastOk: lastOk ?? null, newest: newest || null, sourceUpdated: sourceUpdated || null, days };
  if (!on) return { ...base, state: 'off' };
  if (reading) return { ...base, state: 'loading' };
  if (error) return { ...base, state: 'error' };
  if (!lastOk) return { ...base, state: email ? 'loading' : 'local' };
  if (tabFound === false) return { ...base, state: 'missing' };
  if (!days) return { ...base, state: 'empty' };
  if (newest < addDays(today, -HEALTH_STALE_DAYS)) return { ...base, state: 'stale', lateDays: dayDiff(newest, today) };
  return { ...base, state: 'ok' };
}

// 清單／日曆／統計沒有任何紀錄時，該說哪一句：
// - loading：還在讀，不能說「沒有」
// - error：讀不到，無法確認有沒有
// - local：只知道這台裝置上沒有（雲端有沒有不知道）
// - zero：試算表確認過，真的 0 筆
// - zeroAsOf：現在連不上，但上次成功同步（lastOk）時是 0 筆
export function emptyState(sheet) {
  if (sheet.state === 'loading') return 'loading';
  if (isFailed(sheet.state)) return sheet.lastOk ? 'zeroAsOf' : 'error';
  if (sheet.state === 'local') return 'local';
  return 'zero';
}
