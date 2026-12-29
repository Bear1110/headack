// Google Identity Services（token model），純前端、沒有 refresh token。
//
// 重要限制：requestToken() 會開彈窗，必須在使用者點擊事件中「同步」呼叫
// （呼叫前不能有任何 await），否則會被瀏覽器的彈窗攔截擋掉。

// ★ 這個檔案是 reze-helper 共用的，網站不要改。

import * as siteConfig from '../config.js';
import { tr } from '../strings.js';
// 換個名字再讀：config.js 沒寫的選用設定，esbuild 建置時才不會警告（import-is-undefined）；行為跟直接讀一樣
const config = siteConfig;

const CLIENT_ID = config.CLIENT_ID ?? '';
const SCOPES = config.SCOPES ?? 'https://www.googleapis.com/auth/drive.file openid email';
const PREFIX = config.STORAGE_PREFIX ?? config.APP_ID; // 跟 db.js 的 PREFIX 一樣
const TOKEN_KEY = `${PREFIX}.token`;
const EMAIL_KEY = `${PREFIX}.email`;
const EXPIRY_MARGIN_MS = 2 * 60 * 1000;

let tokenClient = null;
let token = null;
let expiresAt = 0;
let pending = null; // { resolve, reject }

// 權杖存 localStorage（最多 1 小時），重新整理或從主畫面開啟時不必再按登入。
function loadStored() {
  try {
    const saved = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    if (saved && saved.expiresAt > Date.now() + EXPIRY_MARGIN_MS) {
      token = saved.token;
      expiresAt = saved.expiresAt;
    }
  } catch { /* 無痕模式等情況可能無法使用 storage */ }
}

function store() {
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt }));
  } catch { /* ignore */ }
}

// Google 的登入程式：index.html 有 <script id="gis"> 就等它載完；沒有就到要登入時才載入（沒用同步的人不會連 Google）。來源：manman
const GIS_URL = 'https://accounts.google.com/gsi/client';

function waitForGis(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    let script = document.getElementById('gis');
    if (!script) {
      script = Object.assign(document.createElement('script'), { id: 'gis', src: GIS_URL, async: true });
      document.head.append(script);
    }
    const timer = setTimeout(() => reject(new Error('gis_load_timeout')), timeoutMs);
    script.addEventListener('load', () => { clearTimeout(timer); resolve(); });
    script.addEventListener('error', () => { clearTimeout(timer); reject(new Error('gis_load_failed')); });
  });
}

export const isConfigured = () => !!CLIENT_ID;

export async function initAuth() {
  loadStored();
  if (!CLIENT_ID || tokenClient) return;
  await waitForGis();
  createClient();
}

/** GIS 第一次沒載入成功（網路斷、被擋）：重新插一次 script，下次按登入時就能用。來源：color-picker */
function reloadGis() {
  const old = document.getElementById('gis');
  if (old?.dataset.retrying) return;
  const s = Object.assign(document.createElement('script'), { src: GIS_URL, async: true });
  s.dataset.retrying = '1';
  s.onload = ensureClient;
  s.onerror = () => { delete s.dataset.retrying; };
  if (old) old.after(s); else document.head.append(s);
}

/** 還沒建、而且 GIS 已經載入了就建起來（啟動時逾時、之後才載入完成也接得上）。回傳能不能登入 */
function ensureClient() {
  if (!tokenClient && CLIENT_ID && globalThis.window?.google?.accounts?.oauth2) createClient();
  return tokenClient !== null;
}

function createClient() {
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES,
    callback: (resp) => {
      const p = pending;
      pending = null;
      if (resp.error) return p?.reject(new Error(resp.error));
      if (!google.accounts.oauth2.hasGrantedAllScopes(resp, 'https://www.googleapis.com/auth/drive.file')) {
        return p?.reject(new Error('scope_not_granted'));
      }
      token = resp.access_token;
      expiresAt = Date.now() + Number(resp.expires_in) * 1000;
      store();
      p?.resolve(token);
    },
    error_callback: (err) => {
      // 例如使用者關掉彈窗（popup_closed）或彈窗被擋（popup_failed_to_open）
      const p = pending;
      pending = null;
      p?.reject(new Error(err.type || 'auth_error'));
    },
  });
}

export const isAuthReady = ensureClient;

export function hasValidToken() {
  return !!token && Date.now() < expiresAt - EXPIRY_MARGIN_MS;
}

// 再過多久 hasValidToken() 會變成 false（毫秒）；沒有權杖時為 0
export function msUntilExpiry() {
  return hasValidToken() ? expiresAt - EXPIRY_MARGIN_MS - Date.now() : 0;
}

export function getToken() {
  return hasValidToken() ? token : null;
}

export function getEmail() {
  try { return localStorage.getItem(EMAIL_KEY); } catch { return null; }
}

export function setEmail(email) {
  try { localStorage.setItem(EMAIL_KEY, email); } catch { /* ignore */ }
}

// 必須在點擊事件中同步呼叫。首次讓使用者選帳號；之後帶 login_hint，彈窗通常一閃即關。
export function requestToken({ firstTime = false } = {}) {
  // 啟動時 GIS 沒載入成功：現在載入了就建起來（同步的，彈窗不會被擋）；還沒有就重新載入，請使用者再按一次
  if (!ensureClient()) {
    if (CLIENT_ID) reloadGis();
    return Promise.reject(new Error(tr('auth.notReady')));
  }
  if (pending) pending.reject(new Error('superseded'));
  const promise = new Promise((resolve, reject) => { pending = { resolve, reject }; });
  const hint = getEmail();
  tokenClient.requestAccessToken({
    prompt: firstTime ? 'select_account' : '',
    ...(hint ? { login_hint: hint } : {}),
  });
  return promise;
}

export function invalidateToken() {
  token = null;
  expiresAt = 0;
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

// 只清除本機狀態，不呼叫 revoke（撤銷會影響 drive.file 對既有試算表的存取）。
export function signOut() {
  invalidateToken();
  try { localStorage.removeItem(EMAIL_KEY); } catch { /* ignore */ }
}
