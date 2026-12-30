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

// ---------------------------------------------------------------- code review 找到的資料安全問題（每個先重現再修）

const fieldsTable = `export const APP_ID = 'demo'; export const APP_PROPERTY = { key: 'demo', value: '1' };
  export const TABLES = {
    records: { synced: true, sheetId: 0, updatedAt: 'updated_at', merge: 'fields', columns: { id: 'text', note: 'text', updated_at: 'text' }, defaults: {} },
    settings: { synced: true, sheetId: 1, key: 'key', columns: { key: 'text', value: 'text' }, defaults: {} },
  };`;

test("'own'：試算表在 Drive 被刪掉、建一份新的時，這台的資料都還在、全部上傳（上次同步看過的版本不能拿來判定「別台刪掉」）", async () => {
  const g = fakeGoogle();
  const s = await signedIn(fieldsTable, { prefix: 'demo', g });
  try {
    s.db.insert('records', { id: 'r-1', note: '甲', updated_at: '2026-01-01T00:00:00Z' });
    s.db.insert('records', { id: 'r-2', note: '乙', updated_at: '2026-01-01T00:00:00Z' });
    await s.sync.syncNow();
    const old = s.sync.currentSheet().id;
    s.db.saveNow();
    assert.ok(JSON.parse(s.ls.map.get('demo.seen.v1') ?? '{}').records); // 同步過，看過的版本有值
    g.files.delete(old); // 使用者在 Drive 把表刪了
    await s.sync.syncNow(); // 讀不到 → 下次重新找
    await s.sync.syncNow(); // 找不到 → 建新的
    const id = s.sync.currentSheet().id;
    assert.notEqual(id, old);
    assert.deepEqual(s.db.all('records').map((r) => r.note).sort(), ['乙', '甲']);
    assert.deepEqual(g.tab(id, 0).slice(1).map((r) => r[1]).sort(), ['乙', '甲']);
  } finally { s.done(); }
});

const versioned = (extra = '') => `export const APP_ID = 'demo'; export const APP_PROPERTY = { key: 'demo', value: '1' };
  export const SYNC_META_TAB = { sheetId: 13, title: '_sync' };
  export const TABLES = {
    items: { synced: true, sheetId: 2, version: 'rev', columns: { id: 'int', name: 'text', rev: 'int' }, defaults: {} },
  }; ${extra}`;

/** 同步過 id 1（rev 1）之後，這台改成 rev 2「這台的」、別台也改成 rev 3「別台的」；另外新增一列讓這次一定要寫 */
async function bothEdited(g) {
  const s = await signedIn(versioned(), { prefix: 'demo', g });
  s.db.insert('items', { id: 1, name: '原本', rev: 1 });
  await s.sync.syncNow();
  const id = s.sync.currentSheet().id;
  s.db.update('items', 1, { name: '這台的', rev: 2 });
  s.db.insert('items', { name: '新的' });
  g.files.get(id).sheets.get(2).rows[1] = [1, '別台的', 3]; // 別台改了兩次（版本號跟這台的不一樣）
  const conflicts = [];
  s.db.onConflict((table, list) => conflicts.push(...list.map((c) => [table, c.local.name, c.remote?.name])));
  return { s, id, conflicts };
}

test('version：別台也改了同一列，寫之前發現有人在中間寫過、重讀重合併後，衝突還是要交給 onConflict（這台的修改不能無聲消失）', async () => {
  const g = fakeGoogle();
  const { s, id, conflicts } = await bothEdited(g);
  try {
    let once = true;
    g.before = (method, url) => {
      // 第一次合併完、寫之前的檢查：別台剛好寫了（版本號加一）
      if (once && method === 'GET' && url.includes('_sync') && !url.includes('batchGet')) {
        once = false;
        g.files.get(id).sheets.get(13).rows[0] = ['rev', 99, 'other'];
      }
    };
    await s.sync.syncNow();
    g.before = null;
    assert.equal(s.sync.state.status, 'synced');
    assert.deepEqual(conflicts, [['items', '這台的', '別台的']]);
  } finally { s.done(); }
});

test('version：別台也改了同一列，寫入失敗（網路斷了）：這台的資料沒動、修改還在；下次寫成功才換成試算表的、交給 onConflict（只交一次）', async () => {
  const g = fakeGoogle();
  const { s, conflicts } = await bothEdited(g);
  try {
    g.failNext((m, url) => url.includes('values:batchUpdate'), 503, { message: 'backend error' });
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'error');
    assert.deepEqual(conflicts, []); // 還沒被蓋掉，不用通知
    assert.equal(s.db.get('items', 1).name, '這台的');
    assert.equal(s.db.pendingCount(), 2);
    await s.sync.syncNow();
    assert.equal(s.db.get('items', 1).name, '別台的');
    assert.equal(s.sync.state.status, 'synced');
    assert.deepEqual(conflicts, [['items', '這台的', '別台的']]);
    assert.equal(s.db.count('items'), 2); // 新增的那列也上去了
  } finally { s.done(); }
});

test('使用者自己加的欄位：試算表上沒有 id、重複 id 的列補了新的 id 之後，自己的欄位還是留在原本那一列', async () => {
  const g = fakeGoogle();
  const id = g.addFile({ appProperties: { demo: '1' }, sheets: [
    { sheetId: 2, title: '品項', rows: [
      ['id', 'name', 'memo'],
      ['', '沒 id 甲', '甲的備註'],
      ['', '沒 id 乙', '乙的備註'],
      [7, '重複丙', '丙的備註'],
      [7, '重複丁', '丁的備註'],
    ] },
    { sheetId: 1, title: 'settings', rows: [['id', 'key', 'value']] },
  ] });
  const s = await signedIn(demo(), { prefix: 'demo', g, storage: { 'demo.sheetId': id } });
  try {
    await s.sync.syncNow();
    const rows = g.tab(id, 2);
    assert.equal(rows.length, 5);
    const byName = Object.fromEntries(rows.slice(1).map((r) => [r[1], r]));
    assert.equal(byName['沒 id 甲'][2], '甲的備註');
    assert.equal(byName['沒 id 乙'][2], '乙的備註');
    assert.equal(byName['重複丙'][2], '丙的備註');
    assert.equal(byName['重複丁'][2], '丁的備註');
    assert.equal(new Set(rows.slice(1).map((r) => r[0])).size, 4); // 每列都有自己的 id
    assert.ok(rows.slice(1).every((r) => r[0] !== ''));
  } finally { s.done(); }
});

test("'own'：第一次同步和 withSheet 同時進來，只建一份試算表", async () => {
  const g = fakeGoogle();
  const s = await signedIn(demo(), { prefix: 'demo', g });
  try {
    s.db.insert('items', { name: 'A' });
    await Promise.all([s.sync.syncNow(), s.sync.withSheet(async () => {})]);
    const creates = g.requests.filter(([m, url]) => m === 'POST' && url === 'https://sheets.googleapis.com/v4/spreadsheets');
    assert.equal(creates.length, 1);
    assert.equal(g.files.size, 1);
  } finally { s.done(); }
});

test("'pick'：有 sheetId 0 的表時，別的試算表（第一個分頁也是 0）不會被當成這個網站的；有標記、或剛建好的空白表才算", async () => {
  const g = fakeGoogle();
  const other = g.addFile({ name: '別人的客戶清單', sheets: [{ sheetId: 0, title: '客戶', rows: [['姓名', '電話'], ['王小明', '0900-000-000']] }] });
  const blank = g.addFile({ name: '空白', sheets: [{ sheetId: 0, title: 'Sheet1', rows: [] }] });
  const mine = g.addFile({ appProperties: { demo: '1' }, sheets: [{ sheetId: 0, title: 'records', rows: [['id', 'note', 'updated_at']] }] });
  const s = await signedIn(fieldsTable + ` export const SHEET_MODE = 'pick';`, { prefix: 'demo', g });
  try {
    await assert.rejects(s.sync.useSheet(other), s.sheets.NotOurSheetError);
    assert.deepEqual(g.tab(other, 0), [['姓名', '電話'], ['王小明', '0900-000-000']]);
    await s.sync.useSheet(blank);
    assert.equal(s.sync.currentSheet().id, blank);
    await s.sync.useSheet(mine);
    assert.equal(s.sync.currentSheet().id, mine);
  } finally { s.done(); }
});

test('SYNC_META_TAB：發現上次寫的被蓋掉、這次又同步失敗，下次同步照樣重新傳上去', async () => {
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
    g.files.get(id).sheets.get(2).rows = before;
    g.files.get(id).sheets.get(13).rows[0] = ['rev', rev, 'someone-else'];
    g.failNext((m, url) => url.includes('values:batchUpdate'), 503, { message: 'backend error' });
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'error');
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'synced');
    assert.deepEqual(g.tab(id, 2).slice(1).map((r) => r[1]), ['被蓋掉的']);
  } finally { s.done(); }
});

test('Google 登入程式載入失敗：每按一次登入不會多插一個 script（重新載入中就等它；失敗了才換一個新的）', async () => {
  const uninstall = installStorage(memoryStorage());
  const head = { children: [], append(el) { head.children.push(el); } };
  const element = () => ({ dataset: {}, remove() { head.children.splice(head.children.indexOf(this), 1); }, after(el) { head.children.splice(head.children.indexOf(this) + 1, 0, el); } });
  globalThis.document = { head, createElement: element, getElementById: (id) => head.children.find((e) => e.id === id) ?? null };
  head.append(Object.assign(element(), { id: 'gis', src: 'https://accounts.google.com/gsi/client' })); // index.html 的那個，載入失敗了
  const s = await fakeSite(`export const APP_ID = 'demo'; export const CLIENT_ID = '1-x.apps.googleusercontent.com'; export const TABLES = {};`);
  try {
    const auth = await s.load('cloud/auth.js');
    for (let i = 0; i < 3; i++) await assert.rejects(auth.requestToken());
    assert.equal(head.children.length, 1); // 舊的換成一個重新載入的
    head.children[0].onerror(); // 重新載入也失敗了
    await assert.rejects(auth.requestToken());
    assert.equal(head.children.length, 1);
  } finally { delete globalThis.document; uninstall(); s.cleanup(); }
});

test('寫試算表的時候這台的資料被清掉（登出並清除、換帳號）：寫完不會把清掉的資料又放回來', async () => {
  const g = fakeGoogle();
  const s = await signedIn(demo(), { prefix: 'demo', g });
  try {
    s.db.insert('items', { name: '要清掉的' });
    g.before = (method, url) => { if (url.includes('values:batchUpdate')) { g.before = null; s.db.clearLocal(); } };
    await s.sync.syncNow();
    assert.equal(s.sync.state.status, 'synced');
    assert.equal(s.db.count('items'), 0);
  } finally { s.done(); }
});

test('補分頁：用 batchUpdate 回的結果更新分頁清單，不再讀一次；名稱撞了加 _sheetId', async () => {
  const g = fakeGoogle();
  const id = g.addFile({ appProperties: { demo: '1' }, sheets: [{ sheetId: 1, title: 'settings', rows: [['id', 'key', 'value']] }, { sheetId: 5, title: '品項', rows: [] }] });
  const s = await signedIn(demo(), { prefix: 'demo', g, storage: { 'demo.sheetId': id } });
  try {
    await s.sync.syncNow();
    assert.equal(g.titles(id)[2], '品項_2'); // 使用者自己建了一個叫「品項」的分頁
    const listCalls = () => g.requests.filter(([, url]) => url.endsWith(`/${id}?fields=sheets.properties(sheetId,title)`)).length;
    const before = listCalls();
    assert.equal(before, 1); // 打開時讀一次；補「品項」分頁之後沒有再讀
    const quotes = { sheetId: 99, title: '報價', header: ['代號', '價格'] };
    assert.equal(await s.sync.withSheet((sheet, token) => sheet.ensureTab(token, quotes)), true);
    assert.equal(listCalls(), before);
    assert.equal(s.sync.tabTitle(quotes), '報價');
    assert.deepEqual(g.tab(id, 99)[0], ['代號', '價格']);
    assert.equal(await s.sync.withSheet((sheet, token) => sheet.ensureTab(token, quotes)), false);
  } finally { s.done(); }
});

test('readTail keep：第二次只讀新加的列；列數變少或最後一列變了就整段重讀', async () => {
  const tab = { sheetId: 901, title: '訂單紀錄', header: ['單號', '金額'] };
  const s = await signedIn(demo(`export const LOG_TABS = [{ sheetId: 901, title: '訂單紀錄', header: ['單號', '金額'] }];`), { prefix: 'demo' });
  try {
    await s.sync.syncNow();
    const id = s.sync.currentSheet().id;
    const rows = s.g.files.get(id).sheets.get(901).rows;
    for (let i = 1; i <= 30; i++) rows.push([`A-${i}`, i]);
    const read = () => s.sync.withSheet((sheet, token) => sheet.readTail(token, tab, 1000, { keep: true }));
    const ranges = () => s.g.requests.filter(([m, url]) => url.includes('values:batchGet') && url.includes(encodeURIComponent("'訂單紀錄'!"))).map(([, url]) => decodeURIComponent(url));
    const first = await read();
    assert.deepEqual(first.slice(1).map((r) => r[0]), Array.from({ length: 30 }, (_, i) => `A-${1 + i}`));
    rows.push(['A-31', 31], ['A-32', 32]);
    const n = ranges().length;
    const second = await read();
    assert.deepEqual(second.at(-1), ['A-32', 32]);
    assert.equal(second.length, 33); // 標題＋32 列
    assert.match(ranges().slice(n)[0], /'訂單紀錄'!31:1000/); // 從上次的最後一列（第 31 列）讀起
    second[1][0] = '改了回傳的'; // 改回傳的不會動到記住的那份
    assert.deepEqual((await read())[1], ['A-1', 1]);
    rows.splice(30, 3); // 刪掉最後三列（A-30～A-32）
    const third = await read();
    assert.deepEqual(third.at(-1), ['A-29', 29]);
    assert.equal(third.length, 30);
  } finally { s.done(); }
});

test('同步狀態的字和圖示：預設中文、網站的 t 可以換；idle() 等進行中的同步結束', async () => {
  const s = await signedIn(demo(`export const t = { 'sync.st.synced': 'Synced' };`), { prefix: 'demo' });
  try {
    assert.equal(s.sync.statusText('signed-out'), '未登入');
    assert.equal(s.sync.statusText('error'), '還沒存到雲端');
    assert.equal(s.sync.statusText('synced'), 'Synced');
    assert.equal(s.sync.statusIcon('pending'), 'cloud-up');
    assert.equal(s.sync.statusIcon('expired'), 'cloud-off');
    s.db.insert('items', { name: 'A' });
    const p = s.sync.syncNow();
    await s.sync.idle();
    assert.equal(s.sync.state.status, 'synced');
    assert.equal(s.sync.statusText(), 'Synced');
    await p;
    await s.sync.idle(); // 沒有在同步：馬上好
  } finally { s.done(); }
});
