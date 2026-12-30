// 網站有新版時換過去，不用手動改版本號。兩種網站共用這一份，自動判斷：
// - 有建置而且有 sw.js（tools/build.mjs 會在 <html> 寫 data-build 和 data-sw）：打開用的是裝置上存好的版本，新版在背景裝好後換上。
//   頁面和 service worker 各自帶著建置時的版本（data-build、sw.js 的 BUILD），不一樣才算有新版。
//   本機直接開原始檔（沒有 data-build）不註冊 service worker。
// - 沒建置：載入時記下首頁的 ETag（沒有就用 Last-Modified），每次回到前景再問一次，不一樣就是網站更新了。
// 有新版時：這次打開（或回到前景）之後還沒碰過畫面、也沒在填東西，就直接重新整理（使用者不用做任何事）；
// 已經在用就呼叫 ask() 顯示提醒條，等使用者按「重新整理」（updateNow）；沒按的話，下次從背景回來再看一次。
// 重新整理前會先等進行中的同步結束（js/cloud/sync.js 的 idle）、再呼叫網站的 save，網站不用自己等同步。
// 來源：finance-watcher、headack、shopdesk、reze-helper 四份合併。

import { idle as syncIdle } from './cloud/sync.js';

// 打字的欄位才算（勾選、日期／月份這類選擇器重選一次就好，日曆的月份切換也是這種）
const TEXT_FIELDS = 'textarea, input:not([type=hidden], [type=checkbox], [type=radio], [type=search], [type=button], [type=submit], [type=reset], [type=date], [type=month], [type=week], [type=time], [type=datetime-local], [type=range], [type=color], [type=file])';

/**
 * 使用者是不是正在填東西：開著視窗、游標在欄位裡、或頁面上有打了字的欄位（值跟畫面畫出來時不一樣）。
 * 這時重新整理會弄丟內容。判斷錯了只會變成顯示提醒條，不會丟資料。
 */
function isBusy() {
  if (document.querySelector('dialog[open]')) return true;
  if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return true;
  return [...document.querySelectorAll(TEXT_FIELDS)].some((i) => i.value !== i.defaultValue);
}

let ui = { ask: () => {}, save: () => {}, busy: isBusy };
let leaving = false; // 使用者按了「重新整理」，正在換（updateNow）
let touched = false; // 這次打開或回到前景之後碰過畫面
const inUse = () => touched || ui.busy();

/**
 * 開始留意新版。
 * ask：顯示「網站有新版本 → 重新整理」（按鈕呼叫 updateNow()）。
 * save：重新整理前要先做完的事，可以回傳 Promise（通常是 db.saveNow：把修改寫進 localStorage）。
 *   進行中的同步這裡會先等它結束（同步寫到一半重新整理，「先寫上試算表、回來才清」的東西會再寫一次），網站不用自己等。
 * busy：預設看有沒有開著視窗、正在填東西（isBusy），網站有自己的判斷再傳。
 */
export function watchForUpdate({ ask, save = () => {}, busy = isBusy }) {
  ui = { ask, save, busy };
  for (const type of ['pointerdown', 'keydown', 'wheel']) addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') touched = false; }, true);
  const { build, sw } = document.documentElement.dataset; // tools/build.mjs 寫的：有 sw.js 才有 data-sw
  const watch = build && sw !== undefined && 'serviceWorker' in navigator ? watchWorker(build).catch(() => watchPage()) : watchPage();
  return watch.catch((e) => console.warn('watchForUpdate', e));
}

/** 等它做完，最多 10 秒；失敗或等太久回傳 false，不丟錯誤。 */
function settled(run) {
  const done = (async () => { await run(); return true; })().catch(() => false);
  return Promise.race([done, new Promise((resolve) => setTimeout(resolve, 10_000, false))]);
}

/** 離開前要做完的：等進行中的同步結束，再讓網站存好 */
async function beforeLeave() {
  await syncIdle();
  await ui.save();
}

/** 可以直接換新版了嗎：沒在用、存好了（最多等 10 秒）、等的時候也沒開始用。false 就該顯示提醒條 */
async function readyToLeave() {
  if (inUse()) return false;
  return (await settled(beforeLeave)) && !inUse();
}

/** 沒在用就存好、重新整理；在用就顯示提醒條 */
async function reload() {
  if (leaving) return; // 使用者按的那一次會處理
  if (!await readyToLeave()) return ui.ask();
  location.reload();
}

/** 使用者按了「重新整理」：有新版就先換上（最多等 10 秒，離線時馬上放棄），存好再重新整理。 */
export async function updateNow() {
  leaving = true;
  const wasBusy = ui.busy();
  const sw = navigator.serviceWorker;
  const reg = await sw?.getRegistration();
  if (reg) await settled(() => takeNew(sw, reg));
  await settled(beforeLeave); // 新版等太久沒換成也要先存
  if (!wasBusy && ui.busy()) { // 等的時候又開始填東西
    leaving = false;
    return ui.ask();
  }
  location.reload();
}

// ---------------------------------------------------------------- 沒建置：看首頁的 ETag

async function fingerprint() {
  // no-store 略過 HTTP 快取；HEAD 只拿表頭（也不經過 service worker：sw.js 只處理 GET）
  const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
  if (!res.ok) return null;
  return res.headers.get('ETag') || res.headers.get('Last-Modified') || null;
}

async function watchPage() {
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
    if (found) reload();
  });
}

// ---------------------------------------------------------------- 有建置：service worker

/** 某個 service worker 是哪一版；舊格式的不會回答，當作不知道（null）。 */
function buildOf(worker) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data);
    setTimeout(resolve, 3000, null);
    worker.postMessage('build', [port2]);
  });
}

async function watchWorker(build) {
  const sw = navigator.serviceWorker;
  let replaced = false; // 新版已經換上（這個或別的分頁換的），這一頁還是舊的

  // 換上之後才重新整理，拿到的才是新版
  sw.addEventListener('controllerchange', async () => {
    const now = await buildOf(sw.controller);
    if (!now || now === build) return;
    replaced = true;
    reload();
  });

  // 第一次打開時，讓下載整套檔案排在畫面後面
  if (document.readyState !== 'complete') await new Promise((resolve) => addEventListener('load', resolve, { once: true }));
  const reg = await sw.register('sw.js');
  const offer = async () => {
    const { waiting } = reg;
    if (!waiting || leaving) return;
    const next = await buildOf(waiting);
    // 頁面本身已經是這一版（剛從網路拿的）：換上不會動到畫面
    if (next === build) return waiting.postMessage('activate');
    if (!await readyToLeave()) return ui.ask(); // 換上就會重新整理（controllerchange），先存好
    waiting.postMessage('activate');
  };
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker.addEventListener('statechange', () => { if (worker.state === 'installed') offer(); });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (replaced) return reload();
    offer();
    reg.update().catch(() => {}); // 離線
  });
  offer();
}

async function takeNew(sw, reg) {
  if (!reg.waiting) await reg.update();
  const { installing } = reg;
  // 已經裝好的不會再有 statechange（等下去會卡住）：還在 installing 才等
  if (installing?.state === 'installing') {
    await new Promise((resolve) => installing.addEventListener('statechange', resolve, { once: true })); // installed，或失敗變 redundant
  }
  if (!reg.waiting) return;
  const changed = new Promise((resolve) => sw.addEventListener('controllerchange', resolve, { once: true }));
  reg.waiting.postMessage('activate');
  await changed;
}
