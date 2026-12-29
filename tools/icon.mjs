// 把 App 圖示的 SVG 轉成 icon-192.png、icon-512.png（放在 SVG 旁邊），用無頭瀏覽器截圖。
// 圖示的原始檔是 icons/icon.svg，改圖示就改它再跑這支，不要直接改 PNG。
// 手機會把圖示裁成圓形或圓角（manifest 的 maskable）：重要的東西放在中間 80% 的圓裡，底色鋪滿整張。
//
// 用法：node tools/icon.mjs <專案>/icons/icon.svg
//   瀏覽器自動找（跟 tools/shot.mjs 一樣），找不到或想換就設 BROWSER=<瀏覽器執行檔路徑>

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [SVG] = process.argv.slice(2);
if (!SVG) { console.error('用法：node tools/icon.mjs <專案>/icons/icon.svg'); process.exit(1); }
/** 每個平台一串候選，挑第一個存在的（照抄 tools/shot.mjs） */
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

const svg = readFileSync(SVG, 'utf8');
const dir = dirname(resolve(SVG));
const tmp = mkdtempSync(join(tmpdir(), 'icon-'));
try {
  for (const n of [192, 512]) {
    // SVG 本身的 width／height 換成 n，整頁剛好 n×n
    const sized = svg.replace(/<svg\b([^>]*)>/, (_, attrs) => `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, '')} width="${n}" height="${n}">`);
    const html = join(tmp, `icon-${n}.html`);
    writeFileSync(html, `<html><body style="margin:0">${sized}</body></html>`);
    const out = join(dir, `icon-${n}.png`);
    const r = spawnSync(BROWSER, ['--headless', '--hide-scrollbars', `--window-size=${n},${n}`, `--screenshot=${out}`, pathToFileURL(html).href], { stdio: 'ignore' });
    if (r.status !== 0 || !existsSync(out)) { console.error(`產生 ${out} 失敗`); process.exit(1); }
    console.log('已產生', out);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
