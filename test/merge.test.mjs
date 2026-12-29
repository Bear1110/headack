// db.js 的逐格合併（TABLES 的 merge: 'fields'）：bpack、headack 原本的 patch 合併（只寫改了的那幾格，同一格兩邊都改才看
// updated_at）搬進共用檔後行為不變；舊的待送佇列（patch 的 changes＋base）接得上；搬完第一次同步分得出別台刪掉的列。只用假資料。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSite, memoryStorage, installStorage } from './helpers/fake-site.mjs';
import { fakeGoogle } from './helpers/fake-google.mjs';

const columns = `{ id: 'text', time: 'text', systolic: 'nreal', diastolic: 'nreal', arm: 'text', tags: 'list', notes: 'text', updated_at: 'text' }`;
const bpack = (extra = '') => `export const APP_ID = 'bpack'; export const STORAGE_PREFIX = 'bp';
  export const APP_PROPERTY = { key: 'bpackLog', value: '1' }; export const SPREADSHEET_LOCALE = null; export const SPREADSHEET_TIME_ZONE = null;
  export const LEGACY_KEYS = { records: 'bp.records' };
  export const LEGACY_OUTBOX = { table: 'records', key: 'bp.outbox' };
  export const TABLES = {
    records: { synced: true, sheetId: 0, updatedAt: 'updated_at', merge: 'fields', columns: ${columns}, defaults: {} },
  }; ${extra}`;

async function site(config, storage = {}) {
  const ls = memoryStorage(storage);
  const uninstall = installStorage(ls);
  const s = await fakeSite(config);
  s.db.load();
  return { ...s, ls, done: () => { uninstall(); s.cleanup(); } };
}

const T0 = '2026-01-01T00:00:00Z';
const T1 = '2026-01-02T00:00:00Z';
const T2 = '2026-01-03T00:00:00Z';
const row = (o = {}) => ({ id: 'r-1', time: '2026-01-01T08:00', systolic: 120, diastolic: 80, arm: 'left', tags: ['stress'], notes: '', updated_at: T0, ...o });

/** 這台已經跟試算表同步過 rows（試算表上就是這幾列） */
function synced(db, rows) {
  db.mergeTable('records', rows, db.takePending().records);
  db.settlePending();
}
const sync = (db, remote) => {
  const m = db.mergeTable('records', remote, db.takePending().records);
  db.settlePending();
  return m;
};

test('兩台改同一筆的不同格：兩邊的修改都留著（不管誰比較晚改）', async () => {
  const s = await site(bpack());
  try {
    const { db } = s;
    synced(db, [row()]);
    // 這台改備註（比較早），別台改收縮壓（比較晚）
    db.update('records', 'r-1', { notes: '這台寫的', updated_at: T1 });
    let m = sync(db, [row({ systolic: 135, updated_at: T2 })]);
    assert.deepEqual(m.conflicts, []);
    assert.deepEqual([m.toWrite[0].notes, m.toWrite[0].systolic, m.toWrite[0].updated_at], ['這台寫的', 135, T2]); // 別台比較新：修改時間用它的
    assert.deepEqual(db.get('records', 'r-1').notes, '這台寫的');
    // 反過來：這台比較晚改
    db.update('records', 'r-1', { tags: ['stress', 'unwell'], updated_at: '2026-02-01T00:00:00Z' });
    m = sync(db, [row({ systolic: 135, notes: '這台寫的', arm: 'right', updated_at: T2 })]);
    assert.deepEqual(m.conflicts, []);
    const w = m.toWrite[0];
    assert.deepEqual([w.tags, w.arm, w.systolic, w.updated_at], [['stress', 'unwell'], 'right', 135, '2026-02-01T00:00:00Z']);
    assert.equal(db.get('records', 'r-1').arm, 'right'); // 這台也拿到別台改的
  } finally { s.done(); }
});

test('兩台改同一格：比較晚改的為準；被蓋掉的算一筆衝突，其他格照樣合併', async () => {
  const s = await site(bpack());
  try {
    const { db } = s;
    synced(db, [row()]);
    db.update('records', 'r-1', { notes: '這台', systolic: 118, updated_at: T1 });
    let m = sync(db, [row({ notes: '別台', updated_at: T2 })]); // 別台比較晚，也改了備註
    assert.deepEqual([m.toWrite[0].notes, m.toWrite[0].systolic], ['別台', 118]); // 收縮壓別台沒動：用這台的
    assert.equal(m.conflicts.length, 1);
    assert.deepEqual([m.conflicts[0].local.notes, m.conflicts[0].remote.notes, m.conflicts[0].merged.notes], ['這台', '別台', '別台']);
    // 這台比較晚改同一格：用這台的
    db.update('records', 'r-1', { notes: '這台最新', updated_at: '2026-03-01T00:00:00Z' });
    m = sync(db, [row({ notes: '別台又改', systolic: 118, updated_at: T2 })]);
    assert.deepEqual(m.conflicts, []);
    assert.equal(m.toWrite[0].notes, '這台最新');
  } finally { s.done(); }
});

test('刪除：這台改了、別台刪了 → 刪除為準；這台刪了、別台改了 → 也是刪掉；新增的列整列傳', async () => {
  const s = await site(bpack());
  try {
    const { db } = s;
    synced(db, [row(), row({ id: 'r-2' })]);
    db.update('records', 'r-1', { notes: '這台改', updated_at: T1 });
    db.remove('records', 'r-2');
    const n = db.insert('records', { time: '2026-01-05T08:00', systolic: 110, updated_at: T1 });
    const m = sync(db, [row({ id: 'r-2', notes: '別台改', updated_at: T2 })]); // r-1 被別台刪了
    assert.deepEqual(m.toWrite.map((r) => r.id), [n.id]);
    assert.deepEqual(db.all('records').map((r) => r.id), [n.id]);
    assert.deepEqual(m.conflicts.map((c) => [c.local.id, c.remote]), [['r-1', null]]);
  } finally { s.done(); }
});

test('還沒同步前改好幾次：改之前的值留最早的；同步途中又改、同步失敗再試、重新整理頁面，記錄都在', async () => {
  const s = await site(bpack());
  try {
    const { db } = s;
    synced(db, [row()]);
    db.update('records', 'r-1', { notes: '第一次', updated_at: T1 });
    db.update('records', 'r-1', { notes: '第二次', updated_at: T1 });
    // 別台把備註改成跟「第一次」一樣：還是跟改之前（''）不同，同一格兩邊都改了
    let taken = db.takePending().records;
    assert.deepEqual(taken.base['r-1'], { notes: '' });
    db.update('records', 'r-1', { arm: 'right', updated_at: T1 }); // 同步途中又改
    let m = db.mergeTable('records', [row({ systolic: 140, updated_at: T0 })], taken);
    assert.deepEqual([m.toWrite[0].notes, m.toWrite[0].systolic, m.toWrite[0].arm], ['第二次', 140, 'left']); // 同步途中改的下一輪才寫
    assert.deepEqual([db.get('records', 'r-1').arm, db.get('records', 'r-1').systolic], ['right', 140]); // 畫面上兩邊都有
    db.restorePending(); // 寫上去失敗
    db.saveNow();
    // 重新整理頁面：待同步的「改了哪幾格」還在
    const raw = JSON.parse(s.ls.map.get('bp.pending.v1'));
    assert.deepEqual(raw.records.base['r-1'], { notes: '', arm: 'left' });
    db.load(); // 從 localStorage 重讀（跟重新整理頁面一樣）
    taken = db.takePending().records;
    assert.deepEqual(taken.base['r-1'], { notes: '', arm: 'left' });
    m = db.mergeTable('records', [row({ systolic: 140, diastolic: 90, updated_at: T0 })], taken);
    const w = m.toWrite[0];
    assert.deepEqual([w.notes, w.arm, w.systolic, w.diastolic], ['第二次', 'right', 140, 90]);
  } finally { s.done(); }
});

test('舊的待送佇列（bpack／headack 的 patch：changes＋base）搬過來照樣逐格合併；搬完第一次同步，別台刪掉的不會被加回去', async () => {
  const recs = [
    row({ notes: '這台改了', updated_at: T1 }), // 已經套用 patch 的快取
    row({ id: 'r-2', notes: '整筆改過', updated_at: T1 }), // 舊版的整筆修改（不是新增）
    row({ id: 'r-3', notes: '還沒傳的新增', updated_at: T1 }),
    row({ id: 'r-4' }), // 沒改過，別台刪掉了
  ];
  const outbox = [
    { type: 'patch', id: 'r-1', changes: { notes: '這台改了', updated_at: T1 }, base: { notes: '', updated_at: T0 } },
    { type: 'upsert', record: recs[1], isNew: false },
    { type: 'upsert', record: recs[2], isNew: true },
  ];
  const s = await site(bpack(), { 'bp.records': JSON.stringify(recs), 'bp.outbox': JSON.stringify(outbox) });
  try {
    const { db, ls } = s;
    assert.ok(!ls.map.has('bp.outbox'));
    const taken = db.takePending().records;
    assert.deepEqual(taken.base, { 'r-1': { notes: '' } });
    // 別台改了 r-1 的收縮壓（比較晚），刪掉了 r-2、r-4
    const m = db.mergeTable('records', [row({ systolic: 150, updated_at: T2 })], taken);
    db.settlePending();
    const byId = Object.fromEntries(m.toWrite.map((r) => [r.id, r]));
    assert.deepEqual(Object.keys(byId).sort(), ['r-1', 'r-3']); // r-2 是舊的列（試算表上有過）：刪除為準；r-3 是新增
    assert.deepEqual([byId['r-1'].notes, byId['r-1'].systolic], ['這台改了', 150]);
    assert.deepEqual(m.conflicts.map((c) => c.local.id), ['r-2']);
    assert.deepEqual(db.all('records').map((r) => r.id).sort(), ['r-1', 'r-3']);
  } finally { s.done(); }
});

test('沒設 merge 的表：舊佇列的 patch 整列傳（跟以前的共用格式一樣）', async () => {
  const s = await site(bpack().replace("merge: 'fields', ", ''), {
    'bp.records': JSON.stringify([row({ notes: '改了', updated_at: T1 })]),
    'bp.outbox': JSON.stringify([{ type: 'patch', id: 'r-1', changes: { notes: '改了' }, base: { notes: '' } }]),
  });
  try {
    const taken = s.db.takePending().records;
    assert.deepEqual([[...taken.up], taken.base], [['r-1'], {}]);
    s.db.update('records', 'r-1', { arm: 'right' });
    assert.deepEqual(s.db.takePending().records.base, {});
  } finally { s.done(); }
});

test('headack：normalize 把套上去的格改掉（別台補了結束時間，「忘了結束時間」不成立）算一筆衝突', async () => {
  const config = `export const APP_ID = 'headack'; export const STORAGE_PREFIX = 'hl';
    export const TABLES = {
      records: { synced: true, sheetId: 0, updatedAt: 'updated_at', merge: 'fields', defaults: {},
        columns: { id: 'text', start: 'text', end: 'text', end_unknown: 'text', updated_at: 'text' },
        normalize: (r) => { const end = r.end && r.start && r.end < r.start ? '' : r.end; return { ...r, end, end_unknown: !end && r.end_unknown === '1' ? '1' : '' }; } },
    };`;
  const s = await site(config);
  try {
    const { db } = s;
    const base = { id: 'h-1', start: '2026-01-01T08:00', end: '', end_unknown: '', updated_at: T0 };
    synced(db, [base]);
    db.update('records', 'h-1', { end_unknown: '1', updated_at: T1 });
    const m = sync(db, [{ ...base, end: '2026-01-01T12:00', updated_at: T0 }]); // 別台補了結束時間（時間比較早也一樣）
    assert.deepEqual([m.toWrite[0].end, m.toWrite[0].end_unknown, m.toWrite[0].updated_at], ['2026-01-01T12:00', '', T1]);
    assert.equal(m.conflicts.length, 1);
  } finally { s.done(); }
});

test('同步到（假的）試算表：舊的待送佇列搬過來、別台改了別的格，寫回去兩邊都在、使用者加的欄位留著', async () => {
  const g = fakeGoogle();
  const header = ['id', 'time', 'systolic', 'diastolic', 'arm', 'tags', 'notes', 'updated_at', '我的備註'];
  const id = g.addFile({ appProperties: { bpackLog: '1' }, sheets: [{ sheetId: 0, title: 'records', rows: [
    header,
    ['r-1', '2026-01-01T08:00', 142, 80, 'left', 'stress', '', T2, '別台改了收縮壓'], // 別台已經寫上去的
  ] }] });
  const ls = memoryStorage({
    'bp.token': JSON.stringify({ token: 'tok', expiresAt: Date.now() + 3600_000 }), 'bp.email': g.email, 'bp.sheetId': JSON.stringify(id),
    'bp.records': JSON.stringify([row({ notes: '這台離線寫的', updated_at: T1 })]),
    'bp.outbox': JSON.stringify([{ type: 'patch', id: 'r-1', changes: { notes: '這台離線寫的', updated_at: T1 }, base: { notes: '', updated_at: T0 } }]),
  });
  const uninstall = installStorage(ls);
  globalThis.fetch = g.fetch;
  const s = await fakeSite(bpack());
  let sync = null;
  try {
    (await s.load('cloud/sheets.js')).RETRY_DELAYS.fill(0);
    sync = await s.load('cloud/sync.js');
    await sync.auth.initAuth();
    s.db.load();
    await sync.syncNow();
    assert.equal(sync.state.status, 'synced');
    const rows = g.tab(id, 0);
    assert.deepEqual(rows[0], header);
    assert.deepEqual(rows[1], ['r-1', '2026-01-01T08:00', 142, 80, 'left', 'stress', '這台離線寫的', T2, '別台改了收縮壓']);
    assert.equal(s.db.get('records', 'r-1').systolic, 142);
  } finally {
    sync?.auth.invalidateToken();
    sync?.signOut();
    uninstall(); delete globalThis.fetch; s.cleanup();
  }
});
