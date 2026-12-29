// 共用檔給使用者看的字（按鈕、提示、錯誤訊息）都在這份字典，用 tr('key', { 變數 }) 取字。預設是繁體中文，單語網站什麼都不用改。
// 多國語言的網站（bpack、headack）在 config.js 選擇性 export t 蓋過去（見 docs/i18n.md）：
//   export const t = (key, vars) => …          // 函式：回傳字串；回傳 undefined／null 就用下面的中文（可以只翻一部分）
//   export const t = { 'ui.cancel': 'Cancel' }  // 物件：值是字串，或 (vars) => 字串
// 每次顯示時才取字（不在載入時算好），網站即時切換語言後，新開的視窗、新的提示就是新語言。
// 字裡的 {名稱} 換成 vars 的值（網站回傳的字也會換，沒給的變數照原樣留著）。
// 新的共用字串加在這裡、用 tr() 取；test/strings.test.mjs 會擋直接寫在共用檔裡的中文。

import * as siteConfig from './config.js';

// 換個名字再讀：config.js 沒 export t 時，esbuild 建置才不會警告（import-is-undefined）；也是每次取字時才讀，網站換掉 t 也跟得上
const config = siteConfig;

export const STRINGS = {
  // 語言代碼：數字格式（ui.js 的 fmt）、Google 檔案選擇器的語言
  locale: 'zh-TW',

  // ---- js/ui.js
  'ui.close': '關閉', // 視窗右上角 ✕ 的名字（螢幕閱讀器念的）
  'ui.save': '儲存', // formModal 預設的儲存鈕
  'ui.cancel': '取消',
  'ui.delete': '刪除', // formModal 的刪除鈕、rowBtn('delete')
  'ui.edit': '編輯', // rowBtn('edit')
  'ui.view': '明細', // rowBtn('view')
  'ui.print': '列印', // rowBtn('print')
  'ui.copy': '複製', // rowBtn('copy')
  'ui.more': '更多', // data-segmented 收起來的「更多 ▾」
  'ui.segSub': '{label}，{sub}', // data-segmented 有 data-sub 的按鈕念出來的名字
  'ui.search': '搜尋', // searchField 的名字
  'ui.searchPlaceholder': '搜尋…',
  'ui.searchClear': '清除搜尋',
  'ui.chipClear': '取消「{label}」', // activeChip 的 ✕
  'ui.notSaved': '還沒存：{message}', // guardSubmit：存檔失敗
  'ui.required': '請填「{label}」', // formModal：必填欄位沒填
  'ui.confirmWord': '刪除', // confirmTyped 預設要打的字
  'ui.confirmDelete': '確定刪除', // confirmTyped 預設的按鈕
  'ui.typeToConfirm': '請輸入「{word}」確認',
  'ui.copyFailed': '無法複製，請手動選取', // copyText
  'ui.ok': '確定', // confirmOver 預設的確定鈕
  'ui.deleteAgain': '再按一次刪除', // formModal 的 deleteTwice／deleteNote：按第一次後刪除鈕換成這個字，幾秒後還原
  // formModal 填了東西按關閉、Esc、點外面時問的（confirmOver）
  'ui.discardTitle': '放棄還沒儲存的內容？',
  'ui.discardBody': '視窗裡填的資料還沒儲存，關掉就不見了。',
  'ui.discard': '放棄',
  'ui.keepEditing': '繼續編輯',
  'ui.colorPicker': '{label}（調色盤）', // formModal 顏色欄位的調色盤念出來的名字
  'ui.colorOptional': '#RRGGBB（選填）', // formModal 顏色欄位（不是必填）的提示字
  'ui.tipSource': '看來源', // initTapTips：data-tip-href 的連結
  // ListSelect（選取刪除）
  'ui.selectStart': '選取刪除', // 開始選取的按鈕（紅框）
  'ui.selectDone': '完成', // 選取中同一顆按鈕
  'ui.selectAll': '全選列出的 {n} 筆',
  'ui.selectDeleteN': '刪除 {n} 筆',
  'ui.selectDeleteNone': '刪除已選', // 還沒選（按鈕不能按）
  'ui.selectPick': '點一下勾選', // 選取中，列上的說明（rowTitle）
  'ui.deleteFailed': '刪除失敗：{message}',

  // ---- js/fontsize.js
  'font.title': '字體大小',
  'font.meta': '只改這台裝置',
  'font.hint': '字太小看不清楚就調大，馬上生效。手機和電腦各自記。',
  'font.m': '標準',
  'font.l': '大',
  'font.xl': '特大',

  // ---- js/install.js（可以有 HTML：<b>）
  'install.title': '下載 App',
  'install.button': '下載 App',
  'install.already': '已經是 App 了',
  'install.alreadyHint': '你現在就是從主畫面／應用程式打開的。',
  'install.promptHint': '裝起來像一般 App（主畫面多一個圖示、全螢幕），資料跟網頁版同一份；網站更新時 App 也會跟著更新。',
  'install.stepsHint': '裝起來像一般 App，資料跟網頁版同一份：',
  'install.ios': 'iPhone／iPad：用 <b>Safari</b> 打開 → 下面的「分享」（方框加向上箭頭）→「<b>加入主畫面</b>」',
  'install.desktop': '電腦（Chrome、Edge）：網址列右邊的「安裝」圖示，或選單 →「投放、儲存與分享 → 安裝」',
  'install.android': 'Android（Chrome）：右上角選單 →「加到主畫面」或「安裝應用程式」',
  'install.done': '已安裝，可以從主畫面或應用程式打開',
  'install.dismissed': '取消了。之後想裝可以照下面的步驟，或晚點再回來按',

  // ---- js/db.js
  'db.tooLong': '內容太長（{length} 字），試算表一格最多放 {max} 字，請縮短（{table}.{column}）',
  'db.notBackup': '不是這個系統的備份檔',
  // 同步時在試算表裡發現、已經自動處理的問題（sync.takeIssues()）
  'db.issueNoKey': '{table} 有一列沒有 {key}，略過',
  'db.issueSameRow': '{table} 有兩列一模一樣（{key}），只留一列',
  'db.issueDupKey': '{table} 的「{key}」有兩列，用後面那列',
  'db.issueDupId': '{table} 有兩列 id 都是 {id}，後面那列改成新的 id {newId}',
  'db.issueNoId': '{table} 有 {n} 列沒有 id（可能是直接在試算表打的），已經補上',

  // ---- js/aiimport.js
  'ai.noJson': '回覆裡找不到 JSON',
  'ai.truncated': 'JSON 不完整（可能被截斷了，請 AI 分批回覆）',
  'ai.badJson': 'JSON 格式錯誤：{message}',

  // ---- js/cloud/*
  'auth.notReady': 'Google 登入元件還沒載入，請稍等一下再按一次',
  'sync.expired': 'Google 登入過期了，請重新登入',
  'sync.busy': '別人也正在同步這份試算表，等一下會自動再試',
  'sync.offline': '連不到 Google，請檢查網路後再試一次',
  // 換帳號登入、這台還有前一個帳號的資料時（沒有 onAccountChange 才用這些字疊一個 confirmOver 問）。待上傳 0 筆用 switchConfirm
  'sync.switchTitle': '改用 {to}？',
  'sync.switchOk': '清掉資料，改用 {to}',
  'sync.switchConfirm': '這台電腦上的資料是 {from} 的。改用 {to} 登入會清掉這台的資料（{from} 的試算表不受影響），確定嗎？',
  'sync.switchConfirmPending': '這台電腦上的資料是 {from} 的（還有 {n} 筆修改沒上傳）。改用 {to} 登入會清掉這台的資料（{from} 的試算表不受影響），確定嗎？',
  'sync.switchCancelled': '沒有換帳號：這台的資料屬於 {owner}',
  'sheets.notOurs': '這份試算表不是「{app}」的資料表，請選別份',
  'picker.title': '選擇「{app}」的資料表',
};

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));

/** 取字：網站的 t（config.js）有給就用它的，沒有就用 STRINGS 的中文。vars 換掉字裡的 {名稱} */
export function tr(key, vars = {}) {
  const o = config.t;
  let s = typeof o === 'function' ? o(key, vars) : o?.[key];
  if (typeof s === 'function') s = s(vars);
  if (s == null) s = STRINGS[key] ?? key;
  return fill(s, vars);
}
