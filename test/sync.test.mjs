// js/cloud/sync.js、sheets.js：跟（假的）Google 試算表同步。各網站已經建好的試算表（分頁名稱、sheetId、欄位、標記）
// 改用共用檔之後照樣讀寫，使用者自己加的欄位不會被清掉。假的 API 在 test/helpers/fake-google.mjs。只用假資料。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSite, memoryStorage, installStorage } from './helpers/fake-site.mjs';
import { fakeGoogle } from './helpers/fake-google.mjs';

const TOKEN = JSON.stringify({ token: 'tok', expiresAt: Date.now() + 3600_000 });

/** 一個登入好的假網站：{ db, sync, sheets, g, ls }。prefix：localStorage 前綴 */
async function signedIn(config, { prefix, storage = {}, g = fakeGoogle(), gis = null } = {}) {
  const ls = memoryStorage({ [`${prefix}.token`]: TOKEN, [`${prefix}.email`]: g.email, ...storage });
  const uninstallStorage = installStorage(ls);
  if (gis) { globalThis.window.google = gis; globalThis.google = gis; }
  const uninstall = () => { uninstallStorage(); delete globalThis.google; };
  globalThis.fetch = g.fetch;
  const s = await fakeSite(config);
  const sheets = await s.load('cloud/sheets.js');
  sheets.RETRY_DELAYS.fill(0);
  const sync = await s.load('cloud/sync.js');
  await sync.auth.initAuth();
  s.db.load();
  return {
    ...s, sync, sheets, g, ls,
    done: () => { sync.auth.invalidateToken(); sync.signOut(); uninstall(); delete globalThis.fetch; s.cleanup(); },
  };
}

const demo = (extra = '') => `export const APP_ID = 'demo'; export const APP_NAME = '示範'; export const SPREADSHEET_TITLE = '示範 資料';
  export const APP_PROPERTY = { key: 'demo', value: '1' };
  export const TABLES = {
    items: { synced: true, sheetId: 2, title: '品項', columns: { id: 'int', name: 'text', qty: 'real', created_at: 'text' }, defaults: {} },
    settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} },
  }; ${extra}`;

test('第一次同步建立試算表（分頁、紀錄分頁、標記），第二台裝置讀得到、合併得起來', async () => {
  const g = fakeGoogle();
  const a = await signedIn(demo(`export const LOG_TABS = [{ sheetId: 900, title: '修改紀錄', header: ['時間', '內容'] }];`), { prefix: 'demo', g });
  let id;
  try {
    a.db.insert('items', { name: '蘋果', qty: 3 });
    assert.equal(await a.sync.syncNow(), false);
    assert.equal(a.sync.state.status, 'synced');
    id = a.sync.currentSheet().id;
    assert.deepEqual(g.titles(id), { 900: '修改紀錄', 2: '品項', 1: 'settings', 90: 'pending_log' }); // 90：紀錄分頁的排隊表
    assert.deepEqual(g.files.get(id).appProperties, { demo: '1' });
    assert.deepEqual(g.tab(id, 2)[0], ['id', 'name', 'qty', 'created_at']);
    assert.equal(g.tab(id, 2)[1][1], '蘋果');
    assert.ok(a.ls.map.get('demo.lastSync')); // 重新整理後還看得到上次同步的時間
  } finally { a.done(); }
  const b = await signedIn(demo(`export const LOG_TABS = [{ sheetId: 900, title: '修改紀錄', header: ['時間', '內容'] }];`), { prefix: 'demo', g });
  try {
    b.db.insert('items', { name: '香蕉', qty: 1 });
    await b.sync.syncNow();
    assert.equal(b.sync.currentSheet().id, id); // 靠標記找回同一份，不會再建一份
    assert.deepEqual(b.db.all('items').map((r) => r.name).sort(), ['蘋果', '香蕉']);
    assert.equal(g.files.size, 1);
  } finally { b.done(); }
});

test('使用者自己加的欄位、沒有標題的欄位：整頁重寫時照原樣留著；缺的欄位加在最右邊；只有自己欄位有字的列不算資料、但不會被刪掉', async () => {
  const g = fakeGoogle();
  const id = g.addFile({ appProperties: { demo: '1' }, sheets: [
    { sheetId: 2, title: '我改過名字', rows: [['name', '我的備註', 'id'], ['蘋果', '好吃', 1], ['香蕉', '', 2, '', '沒標題的字'], ['', '只有備註']] },
    { sheetId: 1, title: 'settings', rows: [['id', 'key', 'value']] },
  ] });
  const s = await signedIn(demo(), { prefix: 'demo', g, storage: { 'demo.sheetId': id } });
  try {
    await s.sync.syncNow();
    assert.deepEqual(s.db.all('items').map((r) => r.name), ['蘋果', '香蕉']);
    s.db.remove('items', 1);
    s.db.update('items', 2, { qty: 5 });
    await s.sync.syncNow();
    const rows = g.tab(id, 2);
    // 缺的 qty、created_at 加在最寬的那一列之後（第 6 欄起），沒有佔掉「沒標題的字」那一欄
    assert.deepEqual(rows[0], ['name', '我的備註', 'id', '', '', 'qty', 'created_at']);
    assert.deepEqual(rows[1].slice(0, 6), ['香蕉', '', 2, '', '沒標題的字', 5]);
    // 刪掉的列在同一個請求裡寫成空白；只有使用者自己欄位有字的列不算資料，但照原樣留著（接在資料後面）
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[2].slice(0, 2), ['', '只有備註']);
    assert.ok(rows[2].slice(2).every((c) => c === ''));
    assert.ok(!g.requests.some(([, url]) => url.includes('batchClear'))); // 沒有另外清（清失敗的話刪掉的列會回來）
    assert.deepEqual(g.titles(id)[2], '我改過名字'); // 分頁名稱照舊
  } finally { s.done(); }
});

test('請求太頻繁被擋（429）：等一下自動重送', async () => {
  const s = await signedIn(demo(), { prefix: 'demo' });
  try {
    s.g.failNext((m, url) => url.includes('values:batchGet'), 429, { status: 'RESOURCE_EXHAUSTED' });
    s.db.insert('items', { name: 'A' });
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'synced');
  } finally { s.done(); }
});

test('權杖少了權限（403 SCOPE）：要重新登入，不是「打不開那份表」', async () => {
  const s = await signedIn(demo(), { prefix: 'demo' });
  try {
    s.g.failNext((m, url) => url.includes('drive/v3/files?'), 403, { status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] });
    s.db.insert('items', { name: 'A' });
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'expired');
    assert.equal(s.db.pendingCount(), 1); // 修改還在
  } finally { s.done(); }
});

test('SYNC_META_TAB：別台在讀和寫之間寫了，重讀重合併，不會整頁蓋掉別台剛寫的', async () => {
  const meta = demo(`export const SYNC_META_TAB = { sheetId: 13, title: '_sync' }; export const SHEET_MODE = 'pick';`);
  const g = fakeGoogle();
  const s = await signedIn(meta, { prefix: 'demo', g });
  try {
    await s.sync.createSheet();
    const id = s.sync.currentSheet().id;
    assert.equal(g.files.get(id).sheets.get(13).hidden, true);
    s.db.insert('items', { name: '這台的' });
    let once = true;
    g.before = (method, url) => {
      // 第一次讀完、要寫之前，別台寫了一列（版本號也加一）
      if (once && method === 'GET' && url.includes('_sync') && !url.includes('batchGet')) {
        once = false;
        const tab = g.files.get(id).sheets.get(2).rows;
        tab.push([111, '別台的', 0, '']);
        g.files.get(id).sheets.get(13).rows[0] = ['rev', 9, 'other'];
      }
    };
    await s.sync.syncNow();
    g.before = null;
    assert.deepEqual(g.tab(id, 2).slice(1).map((r) => r[1]).sort(), ['別台的', '這台的']);
    assert.deepEqual(s.db.all('items').map((r) => r.name).sort(), ['別台的', '這台的']);
    assert.equal(g.tab(id, 13)[0][1], 10);
  } finally { s.done(); }
});

test('SYNC_META_TAB：上次寫的被同時寫入的別台整頁蓋掉了，下次同步重新傳上去', async () => {
  const meta = demo(`export const SYNC_META_TAB = { sheetId: 13, title: '_sync' };`);
  const g = fakeGoogle();
  const s = await signedIn(meta, { prefix: 'demo', g });
  try {
    await s.sync.syncNow();
    const id = s.sync.currentSheet().id;
    const before = g.tab(id, 2).map((r) => [...r]);
    s.db.insert('items', { name: '被蓋掉的' });
    await s.sync.syncNow();
    const [, rev] = g.tab(id, 13)[0];
    // 別台用我們寫之前的內容整頁覆寫，版本號跟我們寫的一樣、token 不一樣
    g.files.get(id).sheets.get(2).rows = before;
    g.files.get(id).sheets.get(13).rows[0] = ['rev', rev, 'someone-else'];
    await s.sync.syncNow();
    assert.deepEqual(g.tab(id, 2).slice(1).map((r) => r[1]), ['被蓋掉的']);
  } finally { s.done(); }
});

test('換帳號：這台還有前一個帳號的資料，先問；不同意就不換、資料留著；同意才清掉', async () => {
  const g = fakeGoogle({ email: 'b@example.com' });
  // 假的 Google 登入元件：一按就給新帳號的權杖
  const gis = { accounts: { oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => cfg.callback({ access_token: 'tok-b', expires_in: 3600 }) }), hasGrantedAllScopes: () => true } } };
  const s = await signedIn(demo(`export const CLIENT_ID = '1-x.apps.googleusercontent.com';`), { prefix: 'demo', g, gis, storage: { 'demo.email': 'a@example.com' } });
  try {
    s.db.insert('items', { name: 'A 的資料' });
    const asked = [];
    let answer = false;
    s.sync.onAccountChange((info) => { asked.push(info); return answer; });
    await assert.rejects(s.sync.signIn(), /沒有換帳號/);
    assert.deepEqual(asked, [{ from: 'a@example.com', to: 'b@example.com', pending: 1 }]);
    assert.equal(s.db.count('items'), 1);
    assert.equal(s.sync.auth.getEmail(), 'a@example.com');
    answer = true;
    assert.equal(await s.sync.signIn(), 'b@example.com');
    assert.equal(s.db.count('items'), 0);
    assert.equal(s.ls.map.get('demo.dataOwner'), 'b@example.com');
  } finally { s.done(); }
});

test('addSyncStep 在拿待同步的修改之前跑（它改的資料跟這一輪一起寫上去）；withSheet、readTab、readTail、紀錄分頁', async () => {
  const tab = { sheetId: 901, title: '訂單紀錄', header: ['單號', '金額'] };
  const s = await signedIn(demo(`export const LOG_TABS = [{ sheetId: 901, title: '訂單紀錄', header: ['單號', '金額'] }];`), { prefix: 'demo' });
  try {
    const { db, sync } = s;
    let tail = null;
    sync.addSyncStep(async ({ sheet, token }) => {
      await sheet.appendRows(token, tab, [['A-1', 100], ['A-2', 200]]);
      tail = await sheet.readTail(token, tab, 2000);
      db.insert('items', { name: '步驟加的' });
      return true;
    });
    const logs = await s.load('logs.js');
    logs.queue(tab, [['A-3', 300]]);
    await sync.syncNow();
    assert.deepEqual(tail, [['單號', '金額'], ['A-1', 100], ['A-2', 200]]);
    const id = sync.currentSheet().id;
    assert.deepEqual(s.g.tab(id, 901).slice(1).map((r) => r[0]), ['A-1', 'A-2', 'A-3']);
    assert.equal(db.count('pending_log'), 0);
    assert.ok(s.g.tab(id, 2).some((r) => r[1] === '步驟加的'));
    assert.equal(sync.tabTitle(tab), '訂單紀錄');
    const rows = await sync.withSheet((sheet, token) => sheet.readTab(token, '訂單紀錄'));
    assert.equal(rows.length, 4);
    assert.equal(await sync.withSheet((sheet, token) => sheet.readTab(token, '沒有這個')), null);
  } finally { s.done(); }
});

test('bpack 已經建好的試算表（records 在 sheetId 0、多選用「;」、settings 沒有 id 欄）：照樣讀寫，舊的 sheetId（JSON 字串）也認得', async () => {
  const g = fakeGoogle();
  const id = g.addFile({ appProperties: { bpackLog: '1' }, sheets: [
    { sheetId: 0, title: 'records', rows: [
      ['id', 'time', 'systolic', 'diastolic', 'pulse', 'arm', 'tags', 'notes', 'created_at', 'updated_at'],
      ['u-1', '2026-01-02T08:00', 120, 80, '', 'left', 'stress;poor_sleep', '', '2026-01-02T08:00:00Z', '2026-01-02T08:00:00Z'],
      ['u-1', '2026-01-02T08:00', 120, 80, '', 'left', 'stress;poor_sleep', '', '2026-01-02T08:00:00Z', '2026-01-02T08:00:00Z'], // 舊版重送造成的重複列
    ] },
    { sheetId: 1, title: 'settings', rows: [['key', 'value'], ['schema_version', 1]] },
  ] });
  const config = `export const APP_ID = 'bpack'; export const STORAGE_PREFIX = 'bp'; export const APP_PROPERTY = { key: 'bpackLog', value: '1' };
    export const SPREADSHEET_TITLE = () => 'BPack'; export const SPREADSHEET_LOCALE = null; export const SPREADSHEET_TIME_ZONE = null;
    export const TABLES = {
      records: { synced: true, sheetId: 0, updatedAt: 'updated_at',
        columns: { id: 'text', time: 'text', systolic: 'nreal', diastolic: 'nreal', pulse: 'nreal', arm: 'text', tags: 'list', notes: 'text', created_at: 'text', updated_at: 'text' }, defaults: {} },
      settings: { synced: true, sheetId: 1, key: 'key', columns: { key: 'text', value: 'text' }, defaults: {} },
    };`;
  const s = await signedIn(config, { prefix: 'bp', g, storage: { 'bp.sheetId': JSON.stringify(id) } });
  try {
    await s.sync.syncNow();
    assert.equal(s.sync.currentSheet().id, id);
    assert.equal(g.files.size, 1);
    const r = s.db.get('records', 'u-1');
    assert.deepEqual([r.tags, r.pulse, r.systolic], [['stress', 'poor_sleep'], null, 120]);
    assert.equal(s.db.getSetting('schema_version'), '1');
    s.db.insert('records', { time: '2026-01-03T08:00', systolic: 118, diastolic: 75, tags: ['after_meds'], updated_at: '2026-01-03T08:00:00Z' });
    await s.sync.syncNow();
    const rows = g.tab(id, 0);
    assert.deepEqual(rows[0], ['id', 'time', 'systolic', 'diastolic', 'pulse', 'arm', 'tags', 'notes', 'created_at', 'updated_at']); // 欄位順序不變
    assert.equal(rows.length, 3); // 重複的列只留一列
    assert.equal(rows[2][6], 'after_meds');
    assert.equal(rows[1][4], ''); // 空白的心跳寫回空白，不是 0
    assert.deepEqual(g.tab(id, 1), [['key', 'value'], ['schema_version', 1]]); // settings 沒改就不重寫，也沒有多出 id 欄
  } finally { s.done(); }
});

test('headack 的用藥（any＋format）：寫進試算表是原本的文字格式，讀回來是陣列', async () => {
  const config = `export const APP_ID = 'headack'; export const STORAGE_PREFIX = 'hl'; export const APP_PROPERTY = { key: 'headack', value: '1' };
    const parse = (v) => (typeof v === 'string' ? v.split(';').filter(Boolean).map((x) => ({ code: x.split(':')[0], amount: Number(x.split(':')[1]) })) : Array.isArray(v) ? v : []);
    export const TABLES = {
      records: { synced: true, sheetId: 0, columns: { id: 'text', meds: 'any', locations: 'list' }, defaults: {},
        normalize: (r) => ({ ...r, meds: parse(r.meds) }), format: { meds: (m) => (m ?? []).map((x) => x.code + ':' + x.amount).join(';') } },
    };`;
  const s = await signedIn(config, { prefix: 'hl' });
  try {
    s.db.insert('records', { id: 'h-1', meds: [{ code: 'eve', amount: 1 }], locations: ['temple_l'] });
    await s.sync.syncNow();
    const id = s.sync.currentSheet().id;
    assert.deepEqual(s.g.tab(id, 0)[1], ['h-1', 'eve:1', 'temple_l']);
    s.db.clearLocal();
    await s.sync.syncNow();
    assert.deepEqual(s.db.get('records', 'h-1').meds, [{ code: 'eve', amount: 1 }]);
  } finally { s.done(); }
});

test('finance-watcher 已經建好的試算表：停用的分頁、報價分頁（sheetId 99）不動；空白的文字欄套預設', async () => {
  const g = fakeGoogle();
  const id = g.addFile({ appProperties: { financeWatcher: '1' }, sheets: [
    { sheetId: 1, title: 'settings', rows: [['id', 'key', 'value']] },
    { sheetId: 5, title: 'dividends', rows: [['id', 'symbol', 'currency', 'amount', 'estimated'], [3, '0050', '', 100, 0], [4, '2330', 'TWD', 50, '']] },
    { sheetId: 7, title: 'budgets', rows: [['id', 'year'], [1, 2020]] },
    { sheetId: 99, title: 'quotes', rows: [['symbol', 'ticker', 'price'], ['2330.TW', 'TPE:2330', '=GOOGLEFINANCE(B2,"price")']] },
  ] });
  const config = `export const APP_ID = 'finance-watcher'; export const STORAGE_PREFIX = 'fw'; export const APP_PROPERTY = { key: 'financeWatcher', value: '1' };
    export const RETIRED_SHEET_IDS = [7, 8, 12, 13];
    export const TABLES = {
      settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} },
      dividends: { synced: true, sheetId: 5, blankUsesDefault: true, columns: { id: 'int', symbol: 'text', currency: 'text', amount: 'real', estimated: 'nullint' }, defaults: { currency: 'TWD' } },
    };`;
  const s = await signedIn(config, { prefix: 'fw', g, storage: { 'fw.sheetId': id } });
  try {
    await s.sync.syncNow();
    assert.deepEqual(s.db.all('dividends').map((r) => [r.currency, r.estimated]), [['TWD', 0], ['TWD', null]]);
    s.db.update('dividends', 3, { amount: 101 });
    await s.sync.syncNow();
    assert.deepEqual(g.tab(id, 7), [['id', 'year'], [1, 2020]]);
    // 報價分頁：網站自己的模組用 withSheet＋ensureTab／readRange／writeRanges 操作
    const quotes = { sheetId: 99, title: 'quotes' };
    const out = await s.sync.withSheet(async (sheet, token) => {
      assert.equal(await sheet.ensureTab(token, quotes), false);
      return sheet.readRange(token, sheet.tabRange(quotes));
    });
    assert.equal(out[1][0], '2330.TW');
    assert.equal(g.tab(id, 5)[1][3], 101);
  } finally { s.done(); }
});

test('SYNC_OPT_IN（manman）：沒開啟前是 local，不連 Google', async () => {
  const ls = memoryStorage();
  const uninstall = installStorage(ls);
  const s = await fakeSite(`export const APP_ID = 'manman'; export const CLIENT_ID = 'x-y.apps.googleusercontent.com'; export const SYNC_OPT_IN = true;
    export const TABLES = { settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} } };`);
  try {
    const sync = await s.load('cloud/sync.js');
    assert.equal(sync.state.status, 'local');
    assert.equal(sync.isEnabled(), false);
    assert.equal(sync.isLocal(), true);
    assert.equal(sync.isConfigured(), true);
  } finally { uninstall(); s.cleanup(); }
});
