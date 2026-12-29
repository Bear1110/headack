// 用無頭 Edge（Windows）／Chrome 開網站、逐頁截圖（電腦 1280 寬＋手機 390 寬），並回報畫面上的錯誤。
// UI 改完一定跑一次，自己看截圖（見 docs/ui-guidelines.md）。
//
// 用法：
//   1. 先開本機伺服器：python -m http.server 8765 --bind 127.0.0.1（在專案資料夾裡）
//   2. node tools/shot.mjs <輸出資料夾> http://localhost:8765/ "#items" "#settings"
//      → <輸出資料夾>/d-items.png、m-items.png …，最後印出 console error
//   瀏覽器自動找（見 candidates()），找不到或想換就設 BROWSER=<瀏覽器執行檔路徑>
// 需要點按鈕、填表單的測試：複製這支，在 ★ 那段用 evalJS() 操作畫面。

import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const [OUT, BASE = 'http://localhost:8765/', ...HASHES] = process.argv.slice(2);
if (!OUT) { console.error('用法：node tools/shot.mjs <輸出資料夾> <網址> "#頁面" …'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
if (typeof WebSocket === 'undefined') { console.error('Node 20 要加 --experimental-websocket（或換 Node 22 以上）：node --experimental-websocket tools/shot.mjs …'); process.exit(1); }
/** 每個平台一串候選，挑第一個存在的。Mac 的 Edge／Chrome 在無頭模式常常起不來，優先用 Playwright 下載過的 chrome-headless-shell（最新版） */
function candidates() {
  if (process.platform === 'win32') return ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
  if (process.platform !== 'darwin') return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const pw = `${homedir()}/Library/Caches/ms-playwright`;
  const ver = (n) => Number(n.split('-').pop());
  let shells = [];
  try {
    shells = readdirSync(pw).filter((n) => n.startsWith('chromium_headless_shell-')).sort((x, y) => ver(y) - ver(x))
      .map((d) => `${pw}/${d}/chrome-headless-shell-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}/chrome-headless-shell`);
  } catch { /* 沒有 Playwright */ }
  return [...shells, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
}
const BROWSER = process.env.BROWSER ?? candidates().find(existsSync);
if (!BROWSER) { console.error('找不到瀏覽器：裝 Chrome，或設 BROWSER=<瀏覽器執行檔路徑>'); process.exit(1); }
const PORT = 9300 + Math.floor(Math.random() * 500); // 每次換一個，避免上次沒關乾淨的瀏覽器佔住
const browser = spawn(BROWSER, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${PORT}`, `--user-data-dir=${resolve(OUT, 'profile')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 150 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* 還沒起來 */ }
  if (!target) await sleep(200);
}
if (!target) { console.error('瀏覽器沒有啟動'); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const waiting = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
});
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
/** 在頁面裡執行 JS（可以 await），回傳結果 */
export const evalJS = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) errors.push('eval: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  return r.result?.result?.value;
};
const size = async (w, h) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await send('Emulation.setTouchEmulationEnabled', { enabled: w < 600, maxTouchPoints: 5 }); // 手機是手指點（pointer: coarse）：44px 的規則才會生效
};
/**
 * 手機上太小、手指點不到的東西（< 44×44px）：回傳前幾個的名稱和大小。來源：headack 的 tools/shot.mjs（比只看 .btn 抓得多）。
 * 看所有按鈕、連結按鈕、欄位、展開列、一排按鈕的選項；勾選框看整個 label；一句話裡的文字連結不算（WCAG 2.5.8 的例外）。
 * 開著視窗時只看視窗裡的
 */
const smallTargets = () => evalJS(`(() => {
  const scope = document.querySelector('dialog[open]') || document.body;
  const seen = new Set();
  const out = [];
  for (const el of scope.querySelectorAll('button, a[href], select, input:not([type=hidden]), [role=radio], [role=tab], summary')) {
    if (el.closest('[hidden], dialog:not([open]), [popover]:not(:popover-open)') || !el.getClientRects().length) continue;
    const box = el.closest('label') ?? el;
    if (seen.has(box)) continue;
    seen.add(box);
    const st = getComputedStyle(box);
    if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') continue;
    if (box.tagName === 'A' && st.display === 'inline' && !box.classList.contains('btn')) continue;
    const r = box.getBoundingClientRect();
    if (r.width && r.height && (r.width < 43.5 || r.height < 43.5)) {
      const name = box.tagName.toLowerCase() + (typeof box.className === 'string' && box.className ? '.' + box.className.trim().split(/\\s+/)[0] : '');
      out.push(name + ' 「' + (box.textContent || box.getAttribute('aria-label') || '').trim().slice(0, 12) + '」 ' + Math.round(r.width) + '×' + Math.round(r.height));
    }
  }
  return out.slice(0, 6).join('、');
})()`);
/**
 * 手機畫面左右捲、或有東西超出螢幕被切掉（body 是 overflow-x: clip，捲不到所以看不出來）：回傳前幾個的名稱，沒有就是 ''。
 * 自己能左右滑的框（表格的 .table-wrap、一排按鈕）裡面的不算。來源：finance-watcher、shopdesk 都踩過表格把整頁撐寬。
 * 跟模擬的寬度 w 比：手機模式下太寬的內容會把 innerWidth 一起撐大，跟 innerWidth 比就抓不到
 */
const offEdge = (w) => evalJS(`(() => {
  const W = ${w};
  const inScroller = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(a).overflowX)) return true; return false; };
  const wide = [...document.querySelectorAll('body *')].filter((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || (r.right <= W + 1 && r.left >= -1)) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.position !== 'fixed' && !el.closest('[hidden], dialog:not([open]), [popover]') && !inScroller(el);
  });
  // 太寬的那個把整頁撐寬後，右邊的東西都會跟著超出：只列最外層的，最寬的（最可能是原因）排前面
  const set = new Set(wide);
  const out = wide.filter((el) => { for (let a = el.parentElement; a; a = a.parentElement) if (set.has(a)) return false; return true; })
    .map((el) => [el, el.getBoundingClientRect().right]).sort((a, b) => b[1] - a[1])
    .map(([el]) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''));
  if (document.documentElement.scrollWidth > W) out.unshift('整頁');
  return out.slice(0, 3).join('、');
})()`);
const shot = async (name, full = true) => {
  await sleep(300);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'));
};

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await size(1280, 900);
await send('Page.navigate', { url: BASE });
await sleep(1500);
await evalJS('window.print = () => {}; window.confirm = () => true;'); // 列印、確認視窗不要卡住

// ★ 在這裡加操作，例如：await evalJS(`document.querySelector('[data-action=new-item]').click()`); await shot('d-new-item', false);

const hashes = HASHES.length ? HASHES : ['#'];
for (const [w, h, prefix] of [[1280, 900, 'd'], [390, 844, 'm']]) {
  await size(w, h);
  for (const hash of hashes) {
    await evalJS(`location.hash = ${JSON.stringify(hash)}`);
    await sleep(400);
    await shot(`${prefix}-${hash.replace(/[^a-z0-9]+/gi, '') || 'home'}`);
    if (prefix === 'm') {
      const small = await smallTargets();
      if (small) errors.push(`手機 ${hash} 點的範圍不到 44×44px：${small}`);
      const wide = await offEdge(w);
      if (wide) errors.push(`手機 ${hash} 超出螢幕（要左右捲或被切掉）：${wide}`);
    }
  }
}
console.log('錯誤：', errors.length ? errors.join('\n') : '無');
ws.close();
browser.kill();
process.exit(errors.length ? 1 : 0);
