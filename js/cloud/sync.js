// Keeps the local tables (js/db.js) and the user's Google Sheet in step.
//
// Local first: every change lands in localStorage immediately and is recorded
// as pending. A sync reads every tab, overlays this device's pending edits
// (last writer wins per row), writes back the tabs that differ, and only after
// that write succeeds adopts the merged result locally (db.planMerge → db.commitMerge). 有 SYNC_META_TAB 的話（好幾個人共用一份），寫之前發現有人在中間寫過就重讀、重合併；
// 寫完再確認自己是最後寫的，下次讀的時候再檢查有沒有被同時寫的人蓋掉（db.reapplyWritten）。來源：color-picker。
//
// Which spreadsheet (config.js SHEET_MODE):
//   'own'  the one this app created (found again by its APP_PROPERTY mark); created on first sync.
//   'pick' the one this device used last. Otherwise, if the account has exactly one, that one;
//          if it has none or several, or lost access to the last one, the status becomes 'choose'
//          and the user picks (or creates) one. Ported from color-picker.
//
// 選用（config.js）：SYNC_OPT_IN = true 時雲端同步要使用者自己「開啟」才載入 Google 的程式（manman），
// 沒開啟前狀態是 'local'，開啟（enable()）時是 'loading'。
//
// ★ 這個檔案是 reze-helper 共用的，網站不要改。網站要在同步時多做的事用 addSyncStep。

import * as auth from './auth.js';
import { openSpreadsheet, openSpreadsheetById, newSpreadsheet, listSpreadsheets, fetchEmail, ApiError, NotOurSheetError, rateLimited, scopeMissing } from './sheets.js';
import { pickSpreadsheet, pickerAvailable } from './picker.js';
import * as db from '../db.js';
import * as logs from '../logs.js';
import { SHEET_MODE, SYNC_OPT_IN as OPT_IN, STORAGE_PREFIX as PREFIX, safeStorage } from '../site.js';
import { choiceEffect } from './sheet-choice.js';
import { tr } from '../strings.js';

const SHEET_ID_KEY = `${PREFIX}.sheetId`; // 這台的資料屬於哪一份（打不開時也留著：選回它不算換表、重新分享回來會自己接上）
const LOST_KEY = `${PREFIX}.sheetLost`; // '1'：那份打不開，不要自己挑別份（舊版打不開時會清掉 sheetId，只剩這個）
// 這台的資料屬於哪個帳號。登出但資料留著時也記著：之後換別的帳號登入要先問，不會把資料傳進別人的表。來源：color-picker
const OWNER_KEY = `${PREFIX}.dataOwner`;
const LAST_SYNC_KEY = `${PREFIX}.lastSync`; // 上次成功同步的時間：重新整理後還看得到。來源：finance-watcher、headack
const AUTO_SYNC_DELAY_MS = 2000;
const PERIODIC_SYNC_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3; // SYNC_META_TAB：別人在中間寫過，最多重新合併幾次

const store = {
  get: (k) => {
    const v = safeStorage.get(k);
    // bpack、headack 舊版用 JSON 存（'"1AbC…"'、'null'）
    if (v === 'null') return null;
    if (v?.startsWith('"')) try { return JSON.parse(v); } catch { /* 照原樣 */ }
    return v;
  },
  set: safeStorage.set,
};

let sheet = null;
let running = null;
let again = false;
let switching = false;
let confirmedLost = false; // 這次開網頁已經確認 sheetId 打不開：等使用者選，不要每次同步都再試
let timer = null;
let expiryTimer = null;
let confirmAccountChange = null;
let issues = [];
const listeners = new Set();
const remoteListeners = new Set();
const steps = [];
const savedLastSync = () => { const t = store.get(LAST_SYNC_KEY); const d = t ? new Date(t) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
/** chooseReason（status 'choose'）：'none' 還沒有表、'many' 有好幾份、'lost' 打不開之前那份 */
/** notice：同步途中要告訴使用者一次的事（app.js 的 onSyncStatus 顯示後清掉），例如「你貼的清單被別台的新資料取代了」 */
export const state = { status: OPT_IN && !auth.getEmail() ? 'local' : 'idle', error: null, lastSync: savedLastSync(), chooseReason: null, notice: null };

export const canChoose = SHEET_MODE === 'pick';
export { pickerAvailable };

/** 連過 Google（記得帳號）：資料有一份在試算表 */
export const isConnected = () => !!auth.getEmail();
export const connectedEmail = () => auth.getEmail() ?? '';
export const isConfigured = auth.isConfigured;
/** 開啟了雲端同步：有 CLIENT_ID；SYNC_OPT_IN 的網站還要連過，或這次剛按了「開啟」 */
export const isEnabled = () => auth.isConfigured() && (!OPT_IN || isConnected() || state.status !== 'local');
/** 只存在這台電腦（沒開啟、或正在載入 Google 的程式） */
export const isLocal = () => ['local', 'loading'].includes(state.status);
/** 現在按一下就能開 Google 彈窗連接（還沒連接或過期） */
export const needsSignIn = () => ['expired', 'signed-out'].includes(state.status) && auth.isAuthReady();

/** 沒有權杖時的狀態：沒開啟是本機；登入過是過期；沒登入過是未登入 */
const noTokenStatus = () => (!isEnabled() ? 'local' : isConnected() ? 'expired' : 'signed-out');

function setStatus(status, error = null) {
  state.status = status;
  state.error = error;
  for (const fn of listeners) fn(state);
  // 網頁一直開著時，權杖到期那一刻沒有事件：到期時再檢查一次，狀態才會切成「需要重新連線」
  clearTimeout(expiryTimer);
  if (auth.hasValidToken()) expiryTimer = setTimeout(() => scheduleSync(0), auth.msUntilExpiry() + 1000);
}

/**
 * 狀態的顯示文字（右上角、設定頁）：字是 strings.js 的 sync.st.*，網站可以用 config.js 的 t 換掉。
 * 'idle'（記得帳號、還沒同步完第一次）預設跟 'local' 一樣顯示「本機」。
 */
export function statusText(status = state.status) {
  switch (status) {
    case 'local': return tr('sync.st.local');
    case 'loading': return tr('sync.st.loading');
    case 'signed-out': return tr('sync.st.signedOut');
    case 'expired': return tr('sync.st.expired');
    case 'syncing': return tr('sync.st.syncing');
    case 'synced': return tr('sync.st.synced');
    case 'pending': return tr('sync.st.pending');
    case 'error': return tr('sync.st.error');
    case 'choose': return tr('sync.st.choose');
    case 'idle': return tr('sync.st.idle');
    default: return tr('sync.st.local');
  }
}

const STATUS_ICON = { synced: 'cloud-check', pending: 'cloud-up', syncing: 'cloud-sync' };
/** 狀態的圖示名稱（ui.js 的共用圖示）：已同步、待同步、同步中各一個，其他都是 cloud-off */
export const statusIcon = (status = state.status) => STATUS_ICON[status] ?? 'cloud-off';

export function onStatus(fn) {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

/** 同步拉到別台裝置的修改（這台的資料變了）時呼叫：畫面在這裡重畫（開著視窗、正在打字時先不要） */
export function onRemoteChange(fn) {
  remoteListeners.add(fn);
  return () => remoteListeners.delete(fn);
}

/**
 * 網站在每次同步時要多做的事（例如 shopdesk：讀「訂單紀錄」最後一段、寫包貨紀錄）。
 * fn({ sheet, token }) 在拿待同步的修改之前跑（它改的本機資料會跟這一輪一起寫上去），回傳 true 表示本機資料變了。丟錯就整次同步失敗、下次再試
 */
export function addSyncStep(fn) {
  steps.push(fn);
  return () => { const i = steps.indexOf(fn); if (i >= 0) steps.splice(i, 1); };
}

export const sheetURL = () => sheet?.url ?? null;
/** 目前用的試算表：{ id, url, name, owner, mine }（name 等只有 SHEET_MODE 'pick' 才有），沒有回傳 null */
export const currentSheet = () => (sheet ? { ...(sheet.info ?? {}), id: sheet.id, url: sheet.url } : null);
/** SCHEMA 以外的分頁（LOG_TABS 之類）：{ url, title }，還沒連上試算表回傳 null */
export const sheetTab = (tab) => (sheet ? sheet.tabLink(tab) : null);
/** 分頁現在的名稱；還沒連上試算表就用預設的 */
export const tabTitle = (tab) => sheet?.tabLink(tab).title ?? tab.title;

class NeedsChoice extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

function useOpened(s) {
  sheet = s;
  store.set(SHEET_ID_KEY, s.id);
  store.set(LOST_KEY, null);
  return s;
}

/** 這台的資料不屬於任何一份了（登出、換帳號） */
function forgetSheet() {
  sheet = null;
  store.set(SHEET_ID_KEY, null);
  store.set(LOST_KEY, null);
  store.set(LAST_SYNC_KEY, null);
  state.lastSync = null;
}

/**
 * 這台的資料跟試算表的關係。row：'none' 還沒有表｜'using' 用著 ownerId 那份｜'lost' ownerId 那份打不開
 * （舊版打不開時清掉了 sheetId：ownerId 是 null，選哪份都算別份）。規則見 js/cloud/sheet-choice.js
 */
export function sheetState() {
  const ownerId = store.get(SHEET_ID_KEY);
  return { row: store.get(LOST_KEY) ? 'lost' : ownerId ? 'using' : 'none', ownerId };
}

/** target：建立新的資料表（選表視窗、createSheet） */
export const NEW = '__new'; // 跟 '__pick' 一樣：不會是試算表 id
/** 選 target（試算表 id 或 NEW）時這台電腦的資料怎麼辦：'keep'｜'replace'｜'upload'｜'empty' */
function choiceOf(target) {
  const { row, ownerId } = sheetState();
  return choiceEffect(row, target === NEW ? 'new' : target === ownerId ? 'same' : 'other');
}

// 真的打不開那份表：不是這個網站的、找不到（404）、或真的沒權限的 403。太頻繁被擋（sheets.js 已經重試過）、權杖少了權限都不算
const noAccess = (e) => e instanceof NotOurSheetError
  || (e instanceof ApiError && (e.status === 404 || (e.status === 403 && !rateLimited(e) && !scopeMissing(e))));

// 打開中的那一次：同步和 withSheet（finance-watcher 的報價）同時進來時共用，'own' 第一次才不會建兩份
let opening = null;
function ensureSheet(token) {
  if (sheet) return Promise.resolve(sheet);
  return (opening ??= openSheet(token).finally(() => { opening = null; }));
}

async function openSheet(token) {
  if (!canChoose) {
    const { sheet: s, created } = await openSpreadsheet(token, { cachedId: store.get(SHEET_ID_KEY) });
    useOpened(s);
    if (created) {
      // 新建的表（例如舊的在 Drive 被刪了）：上次寫進舊表的紀錄、看過的版本跟它無關，不清的話每一列都會被當成「別台刪掉」丟掉
      db.forgetWritten();
      db.markAllPending(); // 這台的資料全部放進新表
    }
    return s;
  }
  const { row, ownerId: id } = sheetState();
  if (id && !(row === 'lost' && confirmedLost)) { // 打不開的那份每次開網頁再試一次：重新分享回來就自己接上
    try {
      return useOpened(await openSpreadsheetById(token, id));
    } catch (e) {
      if (!noAccess(e)) throw e; // 網路斷了之類：下次同步再試
      confirmedLost = true;
      store.set(LOST_KEY, '1'); // id 留著：記得這台的資料是哪一份的
      throw new NeedsChoice('lost');
    }
  }
  if (row === 'lost') throw new NeedsChoice('lost');
  const list = await listSpreadsheets(token);
  if (list.length === 1) return useOpened(await openSpreadsheetById(token, list[0].id, list[0]));
  throw new NeedsChoice(list.length ? 'many' : 'none');
}

function requireToken() {
  const token = auth.getToken();
  if (!token) throw new Error(tr('sync.expired'));
  return token;
}

/** 可以選的試算表（見 sheets.listSpreadsheets） */
export const listSheets = () => listSpreadsheets(requireToken());

/** 打開 Google 檔案選擇器選別份。回傳 id，取消回傳 null */
export const pickSheet = () => pickSpreadsheet(requireToken());

/**
 * 用目前的試算表做 SCHEMA 以外的事：fn(sheet, token)（例如 finance-watcher 的 GOOGLEFINANCE 報價分頁）。
 * 沒登入會丟錯；'pick' 還沒選表也會丟錯
 */
export async function withSheet(fn) {
  const token = requireToken();
  return fn(await ensureSheet(token), token);
}

/**
 * 換一份試算表（target：id 或 NEW）。先打開（檢查）新的表，才動這台電腦的資料，怎麼動看 choiceOf；
 * 等正在跑的同步結束才問（那次同步可能剛打開原本的表、或發現打不開）。
 */
async function switchTo(open, target) {
  const token = requireToken();
  switching = true;
  try {
    clearTimeout(timer);
    await running;
    const { status, error } = state;
    setStatus('syncing'); // 打開、整份讀進來要幾秒：這段時間不要還顯示「選擇資料表」（看起來像沒選成功）
    try {
      const effect = choiceOf(target);
      const s = await open(token);
      if (effect === 'replace' || effect === 'empty') db.clearLocal();
      db.forgetWritten(); // 上次寫進舊表的紀錄跟新表無關
      useOpened(s);
      if (effect === 'upload') db.markAllPending();
    } catch (e) {
      setStatus(status, error); // 沒換成：回到原本的狀態（例如還是要選表）
      scheduleSync(); // 換表期間有修改、權杖過期的話照常處理（還在選表就不會同步）
      throw e;
    }
  } finally {
    switching = false;
  }
  return syncNow();
}

/** info：listSheets() 的那一筆（從清單選的話） */
export const useSheet = (id, info) => switchTo((token) => openSpreadsheetById(token, id, info), id);

/** 建立新的空表 */
export const createSheet = () => switchTo(newSpreadsheet, NEW);

/**
 * 等進行中的同步結束（沒有就馬上 resolve），不會丟錯。換版重新整理前用（js/update.js）：
 * 同步寫到一半重新整理，「先寫上試算表、回來才清」的東西會再寫一次
 */
export async function idle() {
  while (running) await running.catch(() => {});
}

/** Run a sync now (coalesces with one already running). Resolves true if data changed. */
export function syncNow() {
  if (switching) return Promise.resolve(false);
  if (running) { again = true; return running; }
  running = (async () => {
    let changed = false;
    try {
      do {
        again = false;
        changed = (await syncOnce()) || changed;
      } while (again);
    } finally {
      running = null;
    }
    if (changed) for (const fn of remoteListeners) fn();
    return changed;
  })();
  return running;
}

async function syncOnce() {
  const token = auth.getToken();
  if (!token) {
    setStatus(noTokenStatus());
    return false;
  }
  setStatus('syncing');
  let taken = null;
  let localChanged = false;
  try {
    const s = await ensureSheet(token);
    // 網站自己的步驟、排隊中的紀錄先做：刪掉排隊的列要在拿待同步的修改之前，才會跟這一輪一起寫回去（不然下一輪又被合併回來、重送一次）
    for (const step of [...steps]) localChanged = (await step({ sheet: s, token })) || localChanged;
    localChanged = (await logs.flush((tab, rows) => s.appendRows(token, tab, rows))) || localChanged;
    taken = db.takePending();
    // 先只算（db.planMerge 不動這台的資料），試算表寫成功才套回這台：重讀重合併、或沒寫成時，這台的修改都還在、衝突每次都算得出來
    let plans;
    let dirty;
    for (let attempt = 1; ; attempt++) {
      const remote = await s.readAll(token);
      // 上次寫的被別台同時整頁覆寫蓋掉了：那些 key 加回這一輪，重新上傳（沒有 SYNC_META_TAB 不會發生）
      if (attempt === 1 && s.hasMeta) db.reapplyWritten(remote, s.rev, s.writeToken);
      plans = db.SYNCED_TABLES.map((table) => db.planMerge(table, remote[table] || [], taken[table]));
      const found = plans.flatMap((p) => p.issues);
      if (found.length) { console.warn('sheet rows fixed', found); issues = found; }
      dirty = plans.filter((p) => p.remoteDirty);
      if (!dirty.length) break;
      if (!(await s.changedSinceRead(token))) {
        await s.writeTables(token, Object.fromEntries(dirty.map((p) => [p.table, p.toWrite])));
        // 別台幾乎同時寫入（兩邊都通過了上面的檢查）：後寫的整頁蓋掉先寫的。不是我們的就重讀、重合併、再寫
        if (!(await s.changedSinceRead(token))) break;
      }
      if (attempt === MAX_ATTEMPTS) throw new Error(tr('sync.busy'));
    }
    for (const p of plans) localChanged = db.commitMerge(p) || localChanged;
    db.settlePending(s.hasMeta ? Object.fromEntries(dirty.map((p) => [p.table, p.written])) : {}, s.rev, s.writeToken);
    // 套回這台之後才通知：監聽者的修改排進下一輪。這段時間資料被整個清掉或換掉（沒有套回去）就不通知
    for (const p of plans) if (p.epoch === db.dataEpoch()) db.emitConflicts(p.table, p.conflicts);
    state.lastSync = new Date();
    store.set(LAST_SYNC_KEY, state.lastSync.toISOString());
    state.chooseReason = null;
    setStatus(db.hasPending() ? 'pending' : 'synced');
    return localChanged;
  } catch (e) {
    if (taken) db.restorePending(); // 合併結果還沒套回這台：修改放回待同步，下次重算
    if (e instanceof NeedsChoice) {
      state.chooseReason = e.reason;
      setStatus('choose');
    } else if ((e instanceof ApiError && e.status === 401) || scopeMissing(e)) {
      auth.invalidateToken(); // 權杖過期或少了權限：重新登入
      setStatus('expired');
    } else {
      console.error('sync failed', e);
      if (noAccess(e)) sheet = null; // 下次重新打開：打不開的話（'pick'）就請使用者重選
      setStatus('error', e.message);
    }
    return localChanged;
  }
}

function scheduleSync(delay = AUTO_SYNC_DELAY_MS) {
  if (state.status === 'choose') return; // 等使用者選表
  if (OPT_IN && (!isEnabled() || state.status === 'loading')) return; // 沒開啟雲端同步、或還在載入 Google 的程式
  if (!auth.hasValidToken()) {
    // 登入過就一律顯示過期（就算沒有待上傳的修改，也收不到別台裝置的修改）
    setStatus(db.hasPending() || isConnected() ? noTokenStatus() : state.status);
    return;
  }
  if (state.status === 'synced' && db.hasPending()) setStatus('pending'); // 等待自動同步的這 2 秒也顯示待同步
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), delay);
}

/** 這台的資料屬於哪個帳號（舊版沒記的話，用最後登入的帳號） */
const dataOwner = () => store.get(OWNER_KEY) || auth.getEmail();

/**
 * 用另一個帳號登入、而這台還有前一個帳號的資料時，換成網站自己的問法（例如 headack 問完還要清別的東西）。
 * fn({ from, to, pending }) 回傳（或 resolve）true = 清掉這台的資料、換成新帳號；false = 取消這次登入。
 * 沒設定就用預設的：疊一個 ui.js 的 confirmOver，條列換了會怎樣（字是 sync.switch*）；沒有畫面的環境一律取消：不會默默清掉資料
 */
export function onAccountChange(fn) {
  confirmAccountChange = fn;
}
/** 換帳號時問的一句話版本（網站自己的問法只要一句話時用；預設的問法是條列，見 defaultConfirm） */
export const accountChangeText = ({ from, to, pending }) => (pending > 0 ? tr('sync.switchConfirmPending', { from, to, n: pending }) : tr('sync.switchConfirm', { from, to })); // 0 筆不寫「還有 0 筆沒上傳」
const defaultConfirm = async ({ from, to, pending }) => {
  if (typeof document === 'undefined') return false;
  const { confirmOver } = await import('../ui.js');
  return confirmOver({
    title: tr('sync.switchTitle', { from, to }),
    body: tr('sync.switchBody', { from, to }),
    items: [
      tr('sync.switchItemClear', { from, to }),
      ...(pending > 0 ? [tr('sync.switchItemPending', { from, to, n: pending })] : []), // 0 筆不寫
      tr('sync.switchItemCancel', { from, to }),
    ],
    confirm: tr('sync.switchOk', { from, to }),
    danger: true,
  });
};

/** 上次同步在試算表裡發現、已經處理的問題（沒有 id、重複的列），拿一次就清掉 */
export function takeIssues() {
  const out = issues;
  issues = [];
  return out;
}

/** Must be called synchronously from a click handler (opens the Google popup). */
export function signIn() {
  const firstTime = !auth.getEmail();
  return auth.requestToken({ firstTime }).then(async (token) => {
    const email = await fetchEmail(token);
    const owner = dataOwner();
    if (owner && owner !== email) {
      // 換了帳號：這台的資料是前一個帳號的。有資料就先問，不會默默清掉、也不會傳進新帳號的表
      if (db.hasData() || db.hasPending()) {
        switching = true; // 問的時候先不要同步
        let ok = false;
        try {
          ok = !!(await (confirmAccountChange ?? defaultConfirm)({ from: owner, to: email, pending: db.pendingCount() }));
        } finally {
          switching = false;
        }
        if (!ok) {
          auth.invalidateToken();
          setStatus(noTokenStatus());
          throw new Error(tr('sync.switchCancelled', { owner }));
        }
        db.clearLocal();
      }
      forgetSheet();
    }
    auth.setEmail(email);
    store.set(OWNER_KEY, email);
    await syncNow();
    return email;
  });
}

/** clearData：連這台的資料一起清掉。SYNC_OPT_IN 的網站登出＝關掉雲端同步（回到只存在這台電腦） */
export function signOut({ clearData = false } = {}) {
  store.set(OWNER_KEY, clearData ? null : dataOwner()); // 資料留著：記住是誰的
  auth.signOut();
  forgetSheet();
  if (clearData) db.clearLocal();
  setStatus(OPT_IN ? 'local' : 'signed-out');
}

/** SYNC_OPT_IN：使用者按「開啟雲端同步」：載入 Google 的登入程式。好了之後才能按「連接 Google」（彈窗要在點擊裡打開）。來源：manman */
export async function enable() {
  setStatus('loading');
  try {
    await auth.initAuth();
    setStatus('signed-out');
  } catch {
    setStatus('local');
    throw new Error(tr('sync.offline'));
  }
}

export async function initSync() {
  if (!OPT_IN || isEnabled()) await auth.initAuth().catch((e) => console.warn('auth init failed', e));
  db.onChange(() => scheduleSync());
  // 網頁要被關掉或切到背景（手機上之後可能直接被系統結束）：馬上把還沒寫進 localStorage 的修改寫進去
  window.addEventListener('pagehide', () => db.saveNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync(0);
    else db.saveNow();
  });
  if (auth.getEmail() && !store.get(OWNER_KEY)) store.set(OWNER_KEY, auth.getEmail()); // 舊版沒記資料是誰的
  setInterval(() => scheduleSync(0), PERIODIC_SYNC_MS);
  if (auth.hasValidToken()) syncNow();
  else setStatus(noTokenStatus());
}

export { auth };
