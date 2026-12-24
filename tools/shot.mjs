// 版面檢查與截圖：用假資料（示範資料＋合成的健康數據）灌進 localStorage，
// 在 360 / 390 / 768 / 1440 寬度打開每個分頁，量：
//   1. 有沒有左右捲動（內容比畫面寬）
//   2. 觸控裝置上可以點的東西是否至少 44×44 px
// 並把每一頁拍成 PNG。不會碰到任何真實帳號或試算表。
//
// 需要 Playwright（本 repo 不帶 node_modules）：
//   npm i --prefix /某個暫存目錄 playwright
//   PLAYWRIGHT=/某個暫存目錄/node_modules/playwright/index.mjs node tools/shot.mjs [輸出目錄] [網站根目錄]
// 網站根目錄預設是這個 repo；拿舊版的 git worktree 當根目錄就能拍改版前的畫面。
// 有任何頁面左右捲動或觸控目標太小時，結束代碼為 1。

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureRecords, fixtureHealth, startServer, seedScript } from './fixture.mjs';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? 'shots');
const root = path.resolve(process.argv[3] ?? repo);
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');

const WIDTHS = [360, 390, 768, 1440];
const VIEWS = ['log', 'list', 'calendar', 'stats', 'settings'];
const MIN_TAP = 44;

const { base, stop } = await startServer(root);

// ---------- 量測 ----------

// 在頁面裡執行：回傳左右捲動與太小的觸控目標
function measure(minTap) {
  const doc = document.scrollingElement;
  const overflow = doc.scrollWidth - doc.clientWidth;
  const small = [];
  const seen = new Set();
  const targets = document.querySelectorAll('button, a[href], select, input:not([type=hidden]), [role=radio], [role=tab], summary, label.chip, label.switch-row');
  for (const el of targets) {
    // 只看畫面上看得到、而且使用者會去點的東西
    if (el.closest('[hidden], dialog:not([open]), .counter') || !el.getClientRects().length) continue;
    const box = el.closest('label') ?? el; // 勾選框以整個 label 當觸控範圍
    if (seen.has(box)) continue;
    seen.add(box);
    const r = box.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const style = getComputedStyle(box);
    if (style.visibility === 'hidden' || style.display === 'none') continue;
    // 段落裡的文字連結不算（WCAG 2.5.8 例外：inline）
    if (box.tagName === 'A' && style.display === 'inline') continue;
    if (r.width < minTap - 0.5 || r.height < minTap - 0.5) {
      small.push(`${box.tagName.toLowerCase()}${box.id ? `#${box.id}` : ''}${box.className ? `.${String(box.className).split(' ').join('.')}` : ''} "${(box.textContent || box.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  return { overflow, small };
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const records = await fixtureRecords(root);
const health = await fixtureHealth(root);
const report = [];
let problems = 0;

for (const width of WIDTHS) {
  const mobile = width < 900;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 800 : 900 },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: 'dark',
    locale: 'zh-TW',
    serviceWorkers: 'block',
  });
  await context.addInitScript(seedScript, { records, health, onboarding: 'done' });
  // Google 登入腳本擋掉：離線也能用，截圖時不需要
  await context.route('https://accounts.google.com/**', (r) => r.abort());
  await context.route('https://headack.goatcounter.com/**', (r) => r.abort());
  const page = await context.newPage();
  if (mobile) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`);
  await page.waitForTimeout(600);
  for (const view of VIEWS) {
    await page.evaluate((v) => document.querySelector(`.nav button[data-view="${v}"]`).click(), view);
    await page.waitForTimeout(400);
    const m = await page.evaluate(measure, MIN_TAP);
    const file = `${String(width).padStart(4, '0')}-${view}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: true });
    const bad = m.overflow > 0 || (mobile && m.small.length);
    if (bad) problems += 1;
    report.push({ width, view, overflow: m.overflow, small: mobile ? m.small : [], file });
  }
  if (errors.length) {
    problems += 1;
    report.push({ width, errors });
  }
  await context.close();
}

await browser.close();
stop();
await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
for (const r of report) {
  if (r.errors) console.log(`${r.width}px page errors: ${r.errors.join(' | ')}`);
  else console.log(`${String(r.width).padStart(4)}px ${r.view.padEnd(9)} overflow=${r.overflow} small=${r.small.length}${r.small.length ? `\n    ${r.small.join('\n    ')}` : ''}`);
}
process.exit(problems ? 1 : 0);
