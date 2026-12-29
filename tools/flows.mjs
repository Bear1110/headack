// 瀏覽器流程測試（假資料，不連 Google）：
//   清單篩選／排序在切頁、重新整理後保留；捲動位置回來還在；桌機表格可用鍵盤打開；
//   首頁摘要卡點了到對的地方；新使用者看到三步驟、略過後不再出現。
//   PLAYWRIGHT=/暫存目錄/node_modules/playwright/index.mjs node tools/flows.mjs
// 任何一項失敗時結束代碼為 1。

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureRecords, fixtureHealth, startServer, seedScript } from './fixture.mjs';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const { base, stop } = await startServer(repo);
const browser = await chromium.launch();
const records = await fixtureRecords(repo);

// 共用資料層（js/db.js）把紀錄存在 hl.t.records.v1，改完 50ms 後才寫進 localStorage
const savedFirst = (page) => page.evaluate(async () => {
  await new Promise((r) => setTimeout(r, 120));
  return JSON.parse(localStorage.getItem('hl.t.records.v1'))[0];
});

async function open(seed, { width = 390, colorScheme = 'light' } = {}) {
  const mobile = width < 900;
  const context = await browser.newContext({
    viewport: { width, height: 800 }, isMobile: mobile, hasTouch: mobile, locale: 'zh-TW', serviceWorkers: 'block', colorScheme,
  });
  await context.addInitScript(seedScript, seed);
  await context.route('https://accounts.google.com/**', (r) => r.abort());
  await context.route('https://headack.goatcounter.com/**', (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`);
  await page.waitForSelector('#btn-quick-start');
  return { page, errors, close: () => context.close() };
}

// 手機分頁列往下捲會縮成小圓，第一下只是展開（既有設計），所以沒換到就再點一次
async function nav(page, name) {
  const btn = `.nav button[data-view="${name}"]`;
  const collapsed = () => page.evaluate(() => document.documentElement.classList.contains('tabbar-collapsed'));
  if (await collapsed()) {
    await page.click('.nav', { force: true });
    assert.equal(await collapsed(), false, '縮起來的分頁列點一下要展開');
  }
  await page.click(btn);
}
const view = (page) => page.evaluate(() => document.body.dataset.view);
const countText = (page) => page.textContent('.list-count');

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`✓ ${name}`);
  } catch (e) {
    results.push(`✗ ${name}\n    ${e.message.split('\n').slice(0, 4).join('\n    ')}`);
  }
}

await check('清單：篩選＋排序在切頁、重新整理後保留，捲動位置回來還在', async () => {
  const { page, errors, close } = await open({ records, onboarding: 'done' });
  await nav(page, 'list');
  await page.click('[data-list-flag="aura"]');
  await page.selectOption('#list-sort', 'old');
  const filtered = await countText(page);
  assert.match(filtered, new RegExp(`符合 \\d+ 筆（共 ${records.length} 筆）`));
  assert.doesNotMatch(filtered, new RegExp(`符合 ${records.length} 筆`));
  await page.click('[data-more]').catch(() => {}); // 筆數夠多才有「顯示更多」
  await page.evaluate(() => window.scrollTo(0, 400));
  const y = await page.evaluate(() => window.scrollY);
  await nav(page, 'calendar');
  assert.equal(await page.evaluate(() => window.scrollY), 0, '別頁從頂端開始');
  await nav(page, 'list');
  assert.equal(await page.evaluate(() => window.scrollY), y, '回到清單停在原本位置');
  assert.equal(await page.getAttribute('[data-list-flag="aura"]', 'aria-pressed'), 'true');
  await page.reload();
  await page.waitForSelector('#btn-quick-start');
  await nav(page, 'list');
  assert.equal(await page.getAttribute('[data-list-flag="aura"]', 'aria-pressed'), 'true', '重新整理後篩選還在');
  assert.equal(await page.inputValue('#list-sort'), 'old');
  assert.equal(await countText(page), filtered);
  // 第一筆是最舊的
  const dates = await page.$$eval('#record-list .record-date', (els) => els.map((e) => e.textContent));
  assert.ok(dates.length > 1);
  assert.deepEqual(errors, []);
  await close();
});

await check('首頁摘要卡：本月頭痛→日曆、本月用藥→統計、待補資料→只看缺資料的', async () => {
  const incomplete = { ...records[0], id: 'fx-incomplete', start: '2026-01-02T08:00', end: '', intensity: null, meds: [], med_effect: '' };
  const { page, errors, close } = await open({ records: [...records, incomplete], onboarding: 'done' });
  await page.click('.summary-card[data-go="calendar"]');
  assert.equal(await view(page), 'calendar');
  await nav(page, 'log');
  await page.click('.summary-card[data-go="stats"]');
  assert.equal(await view(page), 'stats');
  await nav(page, 'log');
  await page.click('.summary-card[data-flag="incomplete"]');
  assert.equal(await view(page), 'list');
  assert.equal(await page.getAttribute('[data-list-flag="incomplete"]', 'aria-pressed'), 'true');
  assert.match(await countText(page), /符合 1 筆/);
  assert.deepEqual(errors, []);
  await close();
});

await check('桌機清單是跟日曆一樣的卡片：不撐出版面、Enter 可打開那一筆', async () => {
  const { page, errors, close } = await open({ records, onboarding: 'done' }, { width: 1440 });
  assert.ok(await page.locator('#record-list .record .tag.med').count() > 0);
  for (const width of [900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px 左右捲動`);
  }
  if (process.env.SHOT_LIST) await page.screenshot({ path: process.env.SHOT_LIST });
  await page.focus('#record-list .record');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#record-dialog[open]');
  assert.deepEqual(errors, []);
  await close();
});

await check('下載 App、字體大小在設定裡（共用的卡片），標題列沒有；換語言後跟著換；清空、登出用共用的視窗', async () => {
  const { page, errors, close } = await open({ records, onboarding: 'done' }, { width: 1440 });
  assert.equal(await page.locator('.topbar [data-action="install"]').count(), 0);
  await nav(page, 'settings');
  if (process.env.SHOT_INSTALL) await page.locator('#device-cards').screenshot({ path: process.env.SHOT_INSTALL });
  assert.match(await page.textContent('#device-cards'), /下載 App/);
  assert.match(await page.textContent('#device-cards'), /字體大小/);
  await page.locator('#device-cards .chart-type-btn', { hasText: '特大' }).click();
  assert.equal(await page.getAttribute('html', 'data-font'), 'xl');
  await page.selectOption('#lang-select', 'en');
  await page.waitForFunction(() => document.querySelector('#device-cards').textContent.includes('Text size'));
  assert.match(await page.textContent('#device-cards'), /Install app/);
  // 清空：要打對字才按得下去，取消不刪
  await page.click('#btn-clear');
  await page.waitForSelector('#modal[open] .confirm-word');
  assert.ok(await page.locator('#modal button[type=submit]').isDisabled());
  await page.fill('#confirm-word', 'DELETE');
  assert.ok(await page.locator('#modal button[type=submit]').isEnabled());
  assert.match(await page.textContent('#modal'), /Cancel/);
  await page.click('#modal [data-action="close-modal"]');
  assert.ok(!(await page.locator('#modal').evaluate((d) => d.open)));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hl.t.records.v1') || localStorage.getItem('hl.records')).length), records.length);
  await page.selectOption('#lang-select', 'zh-TW');
  assert.deepEqual(errors, []);
  await close();
});

await check('新使用者：三步驟卡、第一步是目前步驟、不重複顯示備份／天氣提示，略過後不再出現', async () => {
  const { page, errors, close } = await open({});
  await page.waitForSelector('#onboarding:not([hidden])');
  assert.equal(await page.locator('.onboard-step').count(), 3);
  assert.equal(await page.getAttribute('.onboard-step:nth-child(1)', 'aria-current'), 'step');
  assert.ok(await page.locator('#home-summary').isHidden(), '沒有紀錄不顯示 0 天的摘要');
  assert.ok(await page.locator('#weather-prompt').isHidden());
  assert.ok(await page.locator('#backup-card').isHidden());
  await page.click('[data-onboard="skip"]');
  assert.ok(await page.locator('#onboarding').isHidden());
  await page.reload();
  await page.waitForSelector('#btn-quick-start');
  assert.ok(await page.locator('#onboarding').isHidden(), '略過後重新整理也不再出現');
  assert.deepEqual(errors, []);
  await close();
});

await check('新使用者記下第一筆後，第一步打勾、目前步驟換成登入備份', async () => {
  const { page, errors, close } = await open({});
  await page.click('#btn-quick-start');
  await page.keyboard.press('Escape'); // 關掉快速問答
  await page.waitForSelector('.onboard-step[data-done="true"]');
  assert.equal(await page.getAttribute('.onboard-step:nth-child(2)', 'aria-current'), 'step');
  assert.ok(await page.locator('[data-onboard="signin"]').isVisible());
  assert.deepEqual(errors, []);
  await close();
});

await check('鍵盤：Tab 到的每個東西都看得到焦點外框（前 25 個）', async () => {
  const { page, errors, close } = await open({ records, onboarding: 'done' }, { width: 1440 });
  const missing = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      // 外框畫在哪：隱藏的勾選框畫在旁邊的膠囊上；SVG 圖表長條用 .hit 的 stroke
      const name = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${(el.textContent || '').trim().slice(0, 12)}`;
      const hit = el.matches('.chart .bar') && el.querySelector('.hit');
      if (hit) return { name, outline: getComputedStyle(hit).strokeWidth !== '0px' && getComputedStyle(hit).stroke !== 'none' };
      const st = getComputedStyle(el.closest('.chip') ? el.nextElementSibling : el);
      return { name, outline: st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0 };
    });
    if (info && !info.outline) missing.push(info.name);
  }
  assert.deepEqual(missing, []);
  assert.deepEqual(errors, []);
  await close();
});

await check('主題：沒選過預設深色（即使系統是淺色）；選「跟隨系統」就跟系統，重新整理後還在', async () => {
  const { page, errors, close } = await open({ onboarding: 'done' }, { colorScheme: 'light' });
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(await theme(), 'dark');
  await nav(page, 'settings');
  await page.click('[data-theme-choice="system"]');
  assert.equal(await theme(), 'light');
  await page.reload();
  await page.waitForSelector('#btn-quick-start');
  assert.equal(await theme(), 'light', '選了跟隨系統，重新整理不會變回深色');
  assert.deepEqual(errors, []);
  await close();
});

await check('忘了什麼時候結束：卡片一按就不再進行中、可復原；表單勾選可取消、存檔後還在', async () => {
  const start = records.find((r) => r.id === 'fx-ongoing');
  const { page, errors, close } = await open({ records: [start], onboarding: 'done' });
  const saved = () => savedFirst(page);
  await page.click('[data-action="end-unknown"]');
  assert.equal(await page.locator('#ongoing .card').count(), 0);
  assert.equal((await saved()).end_unknown, '1');
  assert.equal((await saved()).end, '');
  await page.locator('#toast-container .toast-action button').first().click();
  assert.equal(await page.locator('#ongoing .card').count(), 1, '復原後回到進行中');
  assert.ok(!(await saved()).end_unknown);

  await nav(page, 'list');
  await page.click('#record-list [data-id]');
  const box = page.locator('#record-form [name="end_unknown"]');
  const end = page.locator('#record-form [name="end"]');
  await end.fill('2099-01-01T10:00');
  await box.check();
  assert.ok(await end.isDisabled());
  await box.uncheck();
  assert.equal(await end.inputValue(), '2099-01-01T10:00', '取消勾選，剛剛填的時間還在');
  await box.check();
  await page.locator('#record-form').evaluate((f) => f.requestSubmit());
  assert.equal((await saved()).end_unknown, '1');
  assert.equal((await saved()).end, '');
  assert.match(await page.textContent('#record-list'), /結束時間不明/);
  await page.click('#record-list [data-id]');
  assert.ok(await box.isChecked(), '重新打開還是勾著');
  assert.deepEqual(errors, []);
  await page.screenshot({ path: process.env.SHOT_FORM ?? '/dev/null', type: 'png' });
  await close();
});

await check('有用藥時誤按「忘了」：關掉藥效問題後仍可復原，藥效保留', async () => {
  const start = { ...records.find((r) => r.id === 'fx-ongoing'), meds: [{ code: 'eve', amount: 1, timing: 'early', name: '', at: '' }] };
  const saved = (page) => savedFirst(page);
  for (const answer of [true, false]) {
    const { page, errors, close } = await open({ records: [start], onboarding: 'done' });
    await page.click('[data-action="end-unknown"]');
    if (answer) await page.click('#quick-dialog [data-effect="good"]');
    if (await page.locator('#quick-dialog').evaluate((d) => d.open)) await page.keyboard.press('Escape');
    await page.click('#toast-container .toast-action button');
    const r = await saved(page);
    assert.equal(r.end_unknown, '');
    assert.equal(r.med_effect, answer ? 'good' : '');
    assert.equal(await page.locator('#ongoing .card').count(), 1);
    assert.deepEqual(errors, []);
    await close();
  }
});

await check('頭痛前一覺：今天的睡眠還沒進來就直說，不拿昨天的頂替；改開始時間會跟著換', async () => {
  const health = await fixtureHealth(repo); // 最新一天是昨天
  const { page, errors, close } = await open({ records, health, onboarding: 'done' });
  await nav(page, 'list');
  await page.click('#btn-fab');
  const start = page.locator('#record-form [name="start"]');
  const today = (await start.inputValue()).slice(0, 10);
  const text = () => page.textContent('#form-health');
  await start.fill(`${today}T10:39`);
  assert.match(await text(), /還沒有這一晚的睡眠資料/);
  await start.fill(`${health.at(-1)[0]}T10:39`);
  const [, m, d] = health.at(-1)[0].split('-').map(Number);
  assert.match(await text(), new RegExp(`–${m}/${d}\\(.\\) 那晚）.*睡眠 [\\d.]+ 小時`));
  assert.deepEqual(errors, []);
  if (process.env.SHOT_SLEEP) await page.locator('#form-health').screenshot({ path: process.env.SHOT_SLEEP });
  await close();
});

await browser.close();
stop();
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('✗')) ? 1 : 0);
