// 頭痛紀錄的存取：畫面（app.js）只透過這裡讀寫，底層是 reze-helper 共用的 db.js（本機）與 cloud/sync.js（試算表）。
//
// 本機優先（local-first）：存檔立刻進 localStorage 並記成待同步，畫面馬上更新；有權杖、有網路時再同步到試算表。
// 頭痛發作時存檔不必等登入或網路。兩台改同一筆是逐格合併（js/config.js 的 TABLES.records：merge: 'fields'）。
//
// 舊版的資料（hl.records、hl.outbox、hl.sheetId、hl.lastSync、hl.token、hl.email）由 db.js／sync.js 依 config.js 接上，
// 不用另外搬；示範模式用 hl.demo.* 這組鍵（config.js 的 DEMO）。

import * as db from './db.js';
import { DEMO, DEMO_FLAG } from './config.js';

const T = 'records';
const DEMO_PREFIX = 'hl.demo.';

db.load();

export const isDemo = () => DEMO;

const lsKeys = () => {
  try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)); } catch { return []; }
};
const dropDemoKeys = () => {
  for (const k of lsKeys()) if (k?.startsWith(DEMO_PREFIX)) try { localStorage.removeItem(k); } catch { /* ignore */ }
};

// 進入示範：寫入範例資料（只放進示範用的鍵，載入時由 db.js 當成舊格式搬進來）。呼叫後請重新載入頁面。
export function enterDemo(sampleRecords) {
  try {
    dropDemoKeys();
    localStorage.setItem(`${DEMO_PREFIX}records`, JSON.stringify(sampleRecords));
    localStorage.setItem(DEMO_FLAG, '1');
  } catch { /* ignore */ }
}

// 離開示範：丟掉示範資料。呼叫後請重新載入頁面。
export function exitDemo() {
  dropDemoKeys();
  try { localStorage.removeItem(DEMO_FLAG); } catch { /* ignore */ }
}

export const onChange = (fn) => db.onChange((table) => { if (table === T) fn(); });

export const getRecords = () => db.all(T);
export const pendingCount = () => db.pendingCount();

// 存一筆（新增或修改）。文字太長存不進試算表時丟錯（db.MAX_CELL），呼叫端要告訴使用者。
// isNew 但這個 id 已經在（例如復原）就當修改。
export function saveRecord(record, { isNew } = {}) {
  if ((!isNew || db.get(T, record.id)) && db.update(T, record.id, record)) return;
  db.insert(T, record);
}

export function deleteRecord(id) {
  db.remove(T, id);
}

// 匯入：一次加入多筆新紀錄（只觸發一次重繪）
export function importRecords(list) {
  for (const record of list) db.insert(T, record);
}

// 刪除所有紀錄：照一般刪除記成待同步，下次同步試算表上的也刪掉
export function clearRecords() {
  db.deleteAll();
}
