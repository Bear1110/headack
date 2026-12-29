// 改用 reze-helper 共用資料層（db.js、cloud/*）之後，舊版留下的東西照樣能用（只用假資料）：
// - 舊版存的 localStorage（hl.records、hl.outbox、hl.sheetId／hl.lastSync 存成 JSON 字串、hl.token、hl.email）
// - 舊版建的試算表（records 分頁 sheetId 0、settings 分頁、沒有 end_unknown 欄、使用者自己加的欄位）
// - 兩台同時改同一筆：逐格合併（例如背景補天氣不會蓋掉另一台的修改）、「忘了結束時間」跟補上的結束時間
// - 舊版匯出的 JSON 備份匯得回來
// 設定用網站真正的 js/config.js（fakeSite 在暫存資料夾載入一份全新的共用檔）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeSite, memoryStorage, installStorage } from './helpers/fake-site.mjs';
import { fakeGoogle } from './helpers/fake-google.mjs';
import { RECORD_COLUMNS, serializeMeds } from '../js/schema.js';
import { parseImport, buildExport } from '../js/importer.js';

// 網站的 config.js，import 改成指到 repo 裡的檔案（fakeSite 的暫存資料夾裡沒有 schema.js、i18n.js）
const CONFIG = readFileSync(new URL('../js/config.js', import.meta.url), 'utf8')
  .replace("'./schema.js'", `'${new URL('../js/schema.js', import.meta.url).href}'`)
  .replace("'./i18n.js'", `'${new URL('../js/i18n.js', import.meta.url).href}'`);

const T = (h) => `2026-10-0${h < 24 ? 5 : 6}T${String(h % 24).padStart(2, '0')}:00:00.000Z`;
const OLD_HEADER = RECORD_COLUMNS.filter((c) => c !== 'end_unknown'); // 舊試算表：end_unknown 是後來才加的
const rowOf = (header, o) => header.map((h) => (o[h] === undefined ? '' : o[h]));
const asObj = (header, row) => Object.fromEntries(header.map((h, i) => [h, row[i] ?? '']));
const fresh = () => ({ token: 'tok', expiresAt: Date.now() + 3600_000 });
// 網站有 CLIENT_ID，initAuth 會等 Google 登入程式：給一個假的（測試裡不會真的跳登入）
const GIS = { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken() {} }), hasGrantedAllScopes: () => true } } };

/** 一台裝置：自己的 localStorage、自己一份全新的共用模組 */
async function device(g, storage = {}) {
  const ls = memoryStorage(storage);
  const uninstallStorage = installStorage(ls);
  globalThis.window.google = GIS; globalThis.google = GIS;
  const uninstall = () => { uninstallStorage(); delete globalThis.google; };
  globalThis.fetch = g?.fetch;
  const s = await fakeSite(CONFIG);
  (await s.load('cloud/sheets.js')).RETRY_DELAYS.fill(0);
  const sync = await s.load('cloud/sync.js');
  await sync.auth.initAuth();
  s.db.load();
  return {
    ...s, ls, sync,
    /** 切到這台（測試裡兩台輪流用：localStorage、fetch 換成這台的） */
    use() { installStorage(ls); globalThis.fetch = g?.fetch; return this; },
    done() { sync.auth.invalidateToken(); sync.signOut(); uninstall(); delete globalThis.fetch; s.cleanup(); },
  };
}

test('舊版的 localStorage 和舊版建的試算表：接上之後資料完整，同步不刪、不重複任何一列，使用者的欄位留著', async () => {
  const g = fakeGoogle();
  const userCol = '我的備註';
  const header = [...OLD_HEADER, userCol];
  const r1 = { id: 'r1', start: '2026-09-01T08:00', end: '2026-09-01T12:00', intensity: 5, type: 'migraine', locations: 'temple_l;eye_l', meds: 'eve:1:early::@2026-09-01T0830;other_med::severe:自己的藥', triggers: 'sleep', notes: '舊紀錄一', created_at: T(0), updated_at: T(0) };
  const r2 = { id: 'r2', start: '2026-09-02T09:00', intensity: 3, created_at: T(0), updated_at: T(0) };
  const r4 = { id: 'r4', start: '2026-09-04T22:00', intensity: 8, aura: 'visual', notes: '別台新增、這台還沒拉下來', created_at: T(1), updated_at: T(1) };
  const id = g.addFile({ name: 'Headack 頭痛紀錄', appProperties: { headacheLog: '1' }, sheets: [
    { sheetId: 0, title: 'records', rows: [header, [...rowOf(OLD_HEADER, r1), '自己寫的'], rowOf(OLD_HEADER, r2), rowOf(OLD_HEADER, r4), [...OLD_HEADER.map(() => ''), '只有我的欄位有字']] },
    { sheetId: 1, title: 'settings', rows: [['key', 'value'], ['schema_version', 1]] },
    { sheetId: 7, title: 'health_daily', rows: [['date', 'steps'], ['2026-09-01', 5000]] },
  ] });
  // 舊版的快取：r1、r2（上次同步時的樣子，r1 已經套上這台的修改）、r3（還沒傳的新增）；
  // 很舊的格式：用藥是代碼陣列、多選欄沒有
  const cache = [
    { ...r1, locations: ['temple_l', 'eye_l'], pain_quality: [], aura: [], symptoms: [], triggers: ['sleep'], meds: [{ code: 'eve', amount: 1, timing: 'early', name: '', at: '2026-09-01T08:30' }, { code: 'other_med', amount: null, timing: 'severe', name: '自己的藥', at: '' }], intensity: 6, updated_at: T(2), pressure_hpa: null },
    { id: 'r2', start: '2026-09-02T09:00', end: '', intensity: 3, meds: ['ibuprofen'], created_at: T(0), updated_at: T(0) },
    { id: 'r3', start: '2026-09-03T07:00', end: '', end_unknown: 'TRUE', intensity: null, type: '', locations: [], pain_quality: [], aura: [], symptoms: [], meds: [], med_effect: '', triggers: [], notes: '還沒傳', created_at: T(3), updated_at: T(3) },
  ];
  const outbox = [
    { type: 'patch', id: 'r1', changes: { intensity: 6, updated_at: T(2) }, base: { intensity: 5, updated_at: T(0) } },
    { type: 'upsert', record: cache[2], isNew: true },
  ];
  const d = await device(g, {
    'hl.records': JSON.stringify(cache), 'hl.outbox': JSON.stringify(outbox),
    'hl.sheetId': JSON.stringify(id), 'hl.lastSync': JSON.stringify('2026-10-01T00:00:00.000Z'),
    'hl.token': JSON.stringify(fresh()), 'hl.email': g.email, 'hl.theme': 'dark', 'hl.lang': 'ja',
  });
  try {
    const { db, sync, ls } = d;
    // 搬完：舊鍵不見、新鍵有、其他設定不動
    assert.ok(!ls.map.has('hl.records') && !ls.map.has('hl.outbox'));
    assert.ok(ls.map.has('hl.t.records.v1'));
    assert.equal(ls.map.get('hl.theme'), 'dark');
    assert.equal(sync.state.lastSync?.toISOString(), '2026-10-01T00:00:00.000Z'); // JSON 字串的舊格式也讀得懂
    assert.deepEqual(db.all('records').map((r) => r.id), ['r1', 'r2', 'r3']);
    const old2 = db.get('records', 'r2');
    assert.deepEqual([old2.meds, old2.locations, old2.intensity], [[{ code: 'ibuprofen', amount: null, timing: '', name: '', at: '' }], [], 3]);
    assert.equal(db.get('records', 'r3').end_unknown, '1');
    assert.equal(db.pendingCount(), 2); // r1 的修改、r3 的新增

    await sync.syncNow();
    assert.equal(sync.state.status, 'synced');
    assert.equal(sync.sheetURL(), `https://docs.google.com/spreadsheets/d/${id}/edit`); // 用原本那份，沒有另外建
    assert.equal(g.files.size, 1);

    const rows = g.tab(id, 0);
    const newHeader = [...header, 'end_unknown'];
    assert.deepEqual(rows[0], newHeader, '缺的 end_unknown 補在最右邊，使用者的欄位不動');
    const byId = Object.fromEntries(rows.slice(1).filter((r) => r[0]).map((r) => [r[0], asObj(newHeader, r)]));
    assert.deepEqual(Object.keys(byId).sort(), ['r1', 'r2', 'r3', 'r4'], '不刪、不重複');
    assert.equal(rows.slice(1).filter((r) => r[0]).length, 4);
    assert.equal(byId.r1.intensity, 6); // 這台改的那一格
    assert.equal(byId.r1[userCol], '自己寫的');
    assert.equal(byId.r1.meds, r1.meds, '用藥照舊格式寫');
    assert.equal(byId.r1.locations, 'temple_l;eye_l');
    assert.equal(byId.r3.end_unknown, '1');
    assert.equal(byId.r4.notes, r4.notes);
    assert.ok(rows.some((r) => r.includes('只有我的欄位有字')), '只有使用者欄位有字的列也留著');
    assert.deepEqual(g.tab(id, 1), [['key', 'value'], ['schema_version', 1]], 'settings 分頁不動');
    assert.deepEqual(g.tab(id, 7), [['date', 'steps'], ['2026-09-01', 5000]], '使用者自己的分頁不動');

    // 本機也拿到 r4，r1 的其他格照試算表
    assert.deepEqual(db.all('records').map((r) => r.id).sort(), ['r1', 'r2', 'r3', 'r4']);
    assert.equal(db.get('records', 'r4').aura[0], 'visual');
    // health_daily 這種使用者自己的分頁讀得到（health.js 用）
    const tab = await sync.withSheet((sheet, token) => sheet.readTab(token, 'health_daily'));
    assert.deepEqual(tab, [['date', 'steps'], ['2026-09-01', 5000]]);

    // 再同步一次：沒有修改就不寫
    const before = g.requests.length;
    await sync.syncNow();
    assert.ok(!g.requests.slice(before).some(([m, u]) => m === 'POST' && u.includes('values:batchUpdate')));
  } finally { d.done(); }
});

test('新使用者：建立的試算表跟舊版一樣（records 在 sheetId 0、settings 在 1、appProperties headacheLog）', async () => {
  const g = fakeGoogle();
  const d = await device(g, { 'hl.token': JSON.stringify(fresh()), 'hl.email': g.email });
  try {
    d.db.insert('records', { id: 'n1', start: '2026-10-01T08:00', meds: [{ code: 'panadol', amount: 1, timing: 'early', name: '', at: '' }], created_at: T(0), updated_at: T(0) });
    await d.sync.syncNow();
    const [file] = [...g.files.values()];
    assert.equal(file.appProperties.headacheLog, '1');
    assert.deepEqual(g.titles(file.id), { 0: 'records', 1: 'settings' });
    const rows = g.tab(file.id, 0);
    assert.deepEqual(rows[0], RECORD_COLUMNS);
    assert.equal(asObj(RECORD_COLUMNS, rows[1]).meds, 'panadol:1:early');
    assert.ok(!('locale' in file.properties) && !('timeZone' in file.properties), '地區、時區用使用者帳號的預設');
  } finally { d.done(); }
});

test('兩台改同一筆：背景補天氣用的是舊資料，也不會蓋掉另一台早上的修改', async () => {
  const g = fakeGoogle();
  const login = () => ({ 'hl.token': JSON.stringify(fresh()), 'hl.email': g.email });
  const desk = await device(g, login());
  desk.db.insert('records', { id: 'r1', start: '2026-10-05T23:50', intensity: 1, created_at: T(0), updated_at: T(0) });
  await desk.sync.syncNow();
  const id = [...g.files.keys()][0];
  const phone = await device(g, { ...login(), 'hl.sheetId': id });
  try {
    // 早上手機改成等級 4、填結束時間、加用藥
    await phone.sync.syncNow();
    phone.db.update('records', 'r1', { intensity: 4, end: '2026-10-06T09:00', meds: [{ code: 'panadol', amount: 1, timing: 'early', name: '', at: '' }], updated_at: T(32) });
    await phone.sync.syncNow();
    // 晚上桌機還拿著舊的等級 1，背景補天氣（修改時間＝晚上）後同步
    desk.use();
    assert.equal(desk.db.get('records', 'r1').intensity, 1);
    const conflicts = [];
    desk.db.onConflict((t, c) => conflicts.push(...c));
    desk.db.update('records', 'r1', { pressure_hpa: 1012.5, temp_c: 24, updated_at: T(43) });
    await desk.sync.syncNow();
    assert.deepEqual(conflicts, []);
    const row = asObj(RECORD_COLUMNS, g.tab(id, 0)[1]);
    assert.deepEqual([row.intensity, row.end, row.meds, row.pressure_hpa, row.temp_c, row.updated_at], [4, '2026-10-06T09:00', 'panadol:1:early', 1012.5, 24, T(43)]);
    assert.equal(desk.db.get('records', 'r1').intensity, 4); // 桌機同步後也拿到合併後的版本
    assert.equal(g.tab(id, 0).length, 2, '沒有多出一列');
  } finally { phone.done(); desk.done(); }
});

test('一台補了結束時間、另一台標「忘了」：以補上的時間為準，「忘了」沒採用要算一筆衝突', async () => {
  for (const [tEnd, tForgot] of [[T(30), T(31)], [T(31), T(30)]]) {
    const g = fakeGoogle();
    const login = () => ({ 'hl.token': JSON.stringify(fresh()), 'hl.email': g.email });
    const a = await device(g, login());
    a.db.insert('records', { id: 'r1', start: '2026-10-05T23:50', intensity: 6, created_at: T(0), updated_at: T(0) });
    await a.sync.syncNow();
    const id = [...g.files.keys()][0];
    const b = await device(g, { ...login(), 'hl.sheetId': id });
    try {
      await b.sync.syncNow();
      a.use();
      a.db.update('records', 'r1', { end: '2026-10-06T09:00', updated_at: tEnd });
      await a.sync.syncNow();
      b.use();
      const conflicts = [];
      b.db.onConflict((t, c) => conflicts.push(...c));
      b.db.update('records', 'r1', { end_unknown: '1', updated_at: tForgot });
      await b.sync.syncNow();
      const row = asObj(RECORD_COLUMNS, g.tab(id, 0)[1]);
      assert.deepEqual([row.end, row.end_unknown], ['2026-10-06T09:00', '']);
      assert.equal(conflicts.length, 1);
      assert.deepEqual([b.db.get('records', 'r1').end, b.db.get('records', 'r1').end_unknown], ['2026-10-06T09:00', '']);
    } finally { b.done(); a.done(); }
  }
});

test('用藥：欄位順序不同也算同樣的內容（逐格合併時不會誤判成「改過」）', async () => {
  const d = await device(null);
  try {
    const { db } = d;
    db.insert('records', { id: 'm1', start: '2026-10-01T08:00', meds: [{ at: '', name: '', timing: 'early', amount: 1, code: 'eve' }], updated_at: T(0) });
    assert.deepEqual(db.get('records', 'm1').meds, [{ code: 'eve', amount: 1, timing: 'early', name: '', at: '' }]);
    assert.equal(serializeMeds(db.get('records', 'm1').meds), 'eve:1:early');
  } finally { d.done(); }
});

test('示範模式：用 hl.demo.* 的鍵，不會讀到、也不會改到真實紀錄；不載入 Google 登入', async () => {
  const real = [{ id: 'real', start: '2026-10-01T08:00', intensity: 5, updated_at: T(0) }];
  const demo = [{ id: 'demo1', start: '2026-10-02T08:00', intensity: 3, updated_at: T(0) }];
  const d = await device(null, { 'hl.demoMode': '1', 'hl.records': JSON.stringify(real), 'hl.demo.records': JSON.stringify(demo), 'hl.token': JSON.stringify(fresh()), 'hl.email': 'me@example.com' });
  try {
    const config = await d.load('config.js');
    assert.equal(config.STORAGE_PREFIX, 'hl.demo');
    assert.equal(config.CLIENT_ID, '');
    assert.deepEqual(d.db.all('records').map((r) => r.id), ['demo1']);
    d.db.insert('records', { id: 'demo2', start: '2026-10-03T08:00', updated_at: T(1) });
    d.db.saveNow();
    assert.equal(d.ls.map.get('hl.records'), JSON.stringify(real), '真實紀錄的鍵沒動');
    assert.ok(d.ls.map.has('hl.demo.t.records.v1'));
    assert.equal(d.sync.auth.isConfigured(), false);
    assert.equal(d.sync.isConnected(), false); // 示範模式看不到真實帳號
  } finally { d.done(); }
});

test('舊版匯出的 JSON 備份：匯得回來，存進共用資料層後再匯出內容一樣', async () => {
  // 舊版 buildExport 產生的格式（假資料）
  const backup = {
    format: 'headache-log', version: 1, exported_at: '2026-10-01T00:00:00.000Z',
    records: [
      { start: '2026-09-01T08:00', end: '2026-09-01T12:00', intensity: 5, type: 'migraine', locations: ['temple_l'], meds: [{ code: 'eve', amount: 1, timing: 'early', at: '2026-09-01T08:30' }], triggers: ['sleep'], notes: '備份一', pressure_hpa: 1008.2, created_at: T(0), updated_at: T(0) },
      { start: '2026-09-03T07:00', end_unknown: '1', intensity: 7, aura: ['visual'], symptoms: ['nausea'], notes: '備份二', created_at: T(1), updated_at: T(1) },
    ],
  };
  const parsed = parseImport(JSON.stringify(backup), []);
  assert.deepEqual([parsed.records.length, parsed.errors.length], [2, 0]);
  const d = await device(null);
  try {
    for (const r of parsed.records) d.db.insert('records', { ...r, created_at: T(5), updated_at: T(5) });
    const strip = ({ created_at, updated_at, ...r }) => r;
    assert.deepEqual(buildExport(d.db.all('records')).records.map(strip), backup.records.map(strip));
  } finally { d.done(); }
});
