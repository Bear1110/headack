// 紀錄分頁（選用）：要接在試算表某個紀錄分頁最下面的列（例如「修改紀錄」「庫存異動」），config.js 的 LOG_TABS 定義有哪些分頁。
// 先存在 pending_log 表（會同步，換台裝置也送得出去），同步時寫上去（js/cloud/sync.js 呼叫 flush），寫成功一批刪一批，失敗的留著下次再試。
// 網站從來不讀回紀錄分頁：它是給人查「為什麼變這樣」、以後做統計用的。兩台裝置剛好同時送同一批，可能多一列重複的：統計時用內容去重。
// 來源：shopdesk（揀貨紀錄、庫存異動）。

import * as db from './db.js';
import * as siteConfig from './config.js';
// 換個名字再讀：config.js 沒寫的選用設定，esbuild 建置時才不會警告（import-is-undefined）；行為跟直接讀一樣
const config = siteConfig;

const LOG_TABS = config.LOG_TABS ?? [];

// 一格最多 5 萬字：pending_log 也會同步到試算表，一筆太大會被截斷。切成一筆一筆不超過這麼多字
const CHUNK = 40000;

/** 很多列切成好幾包，每包 JSON 不超過 max 字（純函式） */
export function chunks(rows, max = CHUNK) {
  const out = [];
  let chunk = [];
  let size = 2;
  for (const r of rows) {
    const n = JSON.stringify(r).length + 1;
    if (size + n > max && chunk.length) { out.push(chunk); chunk = []; size = 2; }
    chunk.push(r);
    size += n;
  }
  if (chunk.length) out.push(chunk);
  return out;
}

/** 排一批要接在 tab（LOG_TABS 裡的一個）最下面的列（rows：二維陣列，照 tab.header 的順序） */
export function queue(tab, rows) {
  for (const c of chunks(rows)) db.insert('pending_log', { tab: tab.sheetId, rows: JSON.stringify(c) });
}

/** append(tab, rows)：真的寫上去，一個分頁一次。回傳有沒有寫（本機資料有變） */
export async function flush(append) {
  if (!LOG_TABS.length) return false; // 沒有紀錄分頁就沒有 pending_log 表
  const byTab = new Map(); // 分頁 sheetId → 排隊的列（照排的順序）
  for (const item of db.all('pending_log')) {
    if (!byTab.has(item.tab)) byTab.set(item.tab, []);
    byTab.get(item.tab).push(item);
  }
  let sent = false;
  for (const [id, items] of byTab) {
    const tab = LOG_TABS.find((t) => t.sheetId === id);
    if (!tab) continue; // config 暫時拿掉了這個分頁：留著，加回來就會送
    const rows = items.flatMap((x) => { try { return JSON.parse(x.rows) ?? []; } catch { return []; } }); // 壞掉的丟掉
    if (rows.length) await append(tab, rows); // 失敗會丟錯：這個分頁的都留著，下次再試
    const done = new Set(items.map((x) => x.id));
    db.removeWhere('pending_log', (x) => done.has(x.id));
    sent = true;
  }
  return sent;
}
