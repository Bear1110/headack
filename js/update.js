// 偵測網站有新部署，讓還開著舊版的分頁（尤其是加到主畫面、從背景叫回來的時候）換成新版。
// 載入時記下首頁的 ETag（沒有就用 Last-Modified），之後每次回到前景再問一次，不一樣就代表網站已更新。
// 有新版時：沒在填東西就直接重新整理（使用者不用做任何事）；正在填就呼叫 ask() 顯示提醒條，
// 等使用者自己按「重新整理」，下次回到前景時如果已經沒在填了，也會直接重新整理。
// 不需要手動改版本號。本機開發伺服器回的是檔案修改時間，改了 index.html 才會觸發。
// 來源：reze-helper/template/js/update.js，各網站共用同一份，改了要一起同步。

async function fingerprint() {
  // no-store 略過 HTTP 快取；HEAD 只拿表頭（也不經過 service worker：sw.js 只處理 GET）
  const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
  if (!res.ok) return null;
  return res.headers.get('ETag') || res.headers.get('Last-Modified') || null;
}

// 打字的欄位才算（勾選、日期／月份這類選擇器重選一次就好，日曆的月份切換也是這種）
const TEXT_FIELDS = 'textarea, input:not([type=hidden], [type=checkbox], [type=radio], [type=search], [type=button], [type=submit], [type=reset], [type=date], [type=month], [type=week], [type=time], [type=datetime-local], [type=range], [type=color], [type=file])';

/**
 * 使用者是不是正在填東西：開著視窗、游標在欄位裡、或頁面上有打了字的欄位（值跟畫面畫出來時不一樣）。
 * 這時重新整理會弄丟內容。判斷錯了只會變成顯示提醒條，不會丟資料。
 */
export function isBusy() {
  if (document.querySelector('dialog[open]')) return true;
  if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return true;
  return [...document.querySelectorAll(TEXT_FIELDS)].some((i) => i.value !== i.defaultValue);
}

/**
 * ask：正在填東西時顯示「網站有新版本 → 重新整理」（各網站自己的提醒條）。
 * save：重新整理前先把還沒寫進 localStorage 的修改存好（例如 db.saveNow）。
 * busy：預設 isBusy，網站有自己的判斷再傳。
 */
export async function watchForUpdate({ ask, save = () => {}, busy = isBusy }) {
  let loaded = null;
  try { loaded = await fingerprint(); } catch { /* 離線 */ }
  if (!loaded) return; // 伺服器沒給任何版本資訊：不提示
  let found = false;
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (!found) {
      try {
        const now = await fingerprint();
        found = !!now && now !== loaded;
      } catch {
        return; // 離線
      }
    }
    if (!found) return;
    if (busy()) return ask();
    save();
    location.reload();
  });
}
