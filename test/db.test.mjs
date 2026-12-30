// js/db.js（共用的本機資料層）：各網站已經上線的資料格式，改用共用檔之後照樣讀得到、不會壞。
// 每個測試用一份假的 config.js 載入全新的 db.js（test/helpers/fake-site.mjs）。只用假資料。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSite, memoryStorage, installStorage } from './helpers/fake-site.mjs';

const items = `{
  items: { synced: true, sheetId: 2, columns: { id: 'int', name: 'text', qty: 'real', note: 'text', created_at: 'text' }, defaults: {} },
  settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} },
  cache: { synced: false, key: 'k', columns: { k: 'text', v: 'text' }, defaults: {} },
}`;
const basic = (extra = '') => `export const APP_ID = 'demo'; export const TABLES = ${items}; ${extra}`;

/** 載入一個假網站：裝好 localStorage、load()；結束時 cleanup */
async function site(config, storage = {}, opts) {
  const ls = memoryStorage(storage, opts);
  const uninstall = installStorage(ls);
  const s = await fakeSite(config);
  s.db.load();
  return { ...s, ls, done: () => { uninstall(); s.cleanup(); } };
}

test('color-picker 的舊格式（cp.db.v1、cp.inflight.v1）：用 STORAGE_PREFIX 直接接上，同步到一半的修改放回待同步，備份格式不變', async () => {
  const s = await site(`export const APP_ID = 'color-picker'; export const STORAGE_PREFIX = 'cp'; export const TABLES = ${items};`, {
    'cp.db.v1': JSON.stringify({ items: [{ id: 1, name: '紅色 A', qty: 2, note: '', created_at: '' }], settings: [{ id: 5, key: 'base_currency', value: 'TWD' }] }),
    'cp.cache.v1': JSON.stringify({ cache: [{ k: 'a', v: '1' }] }),
    'cp.pending.v1': JSON.stringify({ items: { up: ['1'], del: [] } }),
    'cp.inflight.v1': JSON.stringify({ items: { up: [], del: ['9'] } }),
  });
  try {
    const { db, ls } = s;
    assert.equal(db.get('items', 1).name, '紅色 A');
    assert.equal(db.getSetting('base_currency'), 'TWD');
    assert.equal(db.count('cache'), 1);
    assert.ok(!ls.map.has('cp.db.v1') && !ls.map.has('cp.cache.v1') && !ls.map.has('cp.inflight.v1')); // 搬好才刪
    assert.ok(ls.map.has('cp.t.items.v1'));
    const taken = db.takePending().items;
    assert.deepEqual([[...taken.up], [...taken.del]], [['1'], ['9']]);
    assert.equal(db.exportAll().format, 'color-picker-backup'); // 舊的備份檔照樣匯得回來
  } finally { s.done(); }
});

test('舊資料搬不過去（空間不夠）：舊的留著，這次先用記憶體裡的，資料不會不見', async () => {
  const blob = JSON.stringify({ items: [{ id: 1, name: 'A' }] });
  const s = await site(basic(), { 'demo.db.v1': blob }, { full: (k) => k.startsWith('demo.t.') });
  try {
    assert.equal(s.db.count('items'), 1);
    assert.equal(s.ls.map.get('demo.db.v1'), blob); // 舊的放回去了
    assert.ok(!s.ls.map.has('demo.t.items.v1'));
  } finally { s.done(); }
});

test('兩份同時放不下：先刪舊的再寫，寫成功就好', async () => {
  const blob = JSON.stringify({ items: [{ id: 1, name: 'A' }] });
  // 新的鍵只有在舊的不在時才放得下
  const s = await site(basic(), { 'demo.db.v1': blob }, { full: (k, v, map) => k.startsWith('demo.t.') && map.has('demo.db.v1') });
  try {
    assert.equal(s.db.count('items'), 1);
    assert.ok(!s.ls.map.has('demo.db.v1'));
    assert.ok(s.ls.map.has('demo.t.items.v1'));
  } finally { s.done(); }
});

test('finance-watcher：fw 前綴、空白文字套預設（blankUsesDefault）、estimated 的 0 跟空白不一樣（nullint）', async () => {
  const s = await site(`export const APP_ID = 'finance-watcher'; export const STORAGE_PREFIX = 'fw';
    export const TABLES = {
      dividends: { synced: true, sheetId: 5, blankUsesDefault: true,
        columns: { id: 'int', symbol: 'text', currency: 'text', amount: 'real', account_id: 'nint', estimated: 'nullint' }, defaults: { currency: 'TWD' } },
      settings: { synced: true, sheetId: 1, key: 'key', columns: { id: 'int', key: 'text', value: 'text' }, defaults: {} },
    };`, {
    'fw.db.v1': JSON.stringify({ dividends: [{ id: 3, symbol: '0050', currency: 'TWD', amount: 100, account_id: null, estimated: 0 }] }),
    'fw.pending.v1': JSON.stringify({ budgets: { up: ['1'], del: [] } }), // 停用的表：丟掉
  });
  try {
    const { db } = s;
    assert.equal(db.get('dividends', 3).estimated, 0);
    assert.equal(db.normalizeRow('dividends', { estimated: '' }).estimated, null);
    assert.equal(db.normalizeRow('dividends', { estimated: 1 }).estimated, 1);
    assert.equal(db.normalizeRow('dividends', { currency: '' }).currency, 'TWD');
    assert.equal(db.hasPending(), false);
  } finally { s.done(); }
});

const bpackConfig = `export const APP_ID = 'bpack'; export const STORAGE_PREFIX = 'bp';
  export const LEGACY_KEYS = { records: 'bp.records' };
  export const LEGACY_OUTBOX = { table: 'records', key: 'bp.outbox' };
  export const TABLES = {
    records: { synced: true, sheetId: 0, updatedAt: 'updated_at',
      columns: { id: 'text', time: 'text', systolic: 'nreal', diastolic: 'nreal', pulse: 'nreal', arm: 'text', tags: 'list', notes: 'text', created_at: 'text', updated_at: 'text' }, defaults: {} },
    settings: { synced: true, sheetId: 1, key: 'key', columns: { key: 'text', value: 'text' }, defaults: {} },
  };`;

test('bpack／headack：一張表一個 JSON 陣列的舊鍵、待送佇列，搬成共用格式（UUID、多選、可以空白的數字）', async () => {
  const recs = [
    { id: 'aaaa-1', time: '2026-01-02T08:00', systolic: 120, diastolic: 80, pulse: null, arm: 'left', tags: ['stress', 'poor_sleep'], notes: '', created_at: 'x', updated_at: 'x' },
    { id: 'aaaa-2', time: '2026-01-03T08:00', systolic: 130, diastolic: 85, pulse: 70, arm: '', tags: [], notes: '測試', created_at: 'y', updated_at: 'y' },
  ];
  const outbox = [
    { type: 'upsert', record: recs[1], isNew: true },
    { type: 'patch', id: 'aaaa-1', changes: { notes: '改過' }, base: { notes: '' } },
    { type: 'delete', id: 'gone-3' },
  ];
  const s = await site(bpackConfig, { 'bp.records': JSON.stringify(recs), 'bp.outbox': JSON.stringify(outbox) });
  try {
    const { db, ls } = s;
    assert.deepEqual(db.get('records', 'aaaa-1').tags, ['stress', 'poor_sleep']);
    assert.equal(db.get('records', 'aaaa-1').pulse, null); // 空白不是 0
    assert.ok(!ls.map.has('bp.records') && !ls.map.has('bp.outbox'));
    const taken = db.takePending().records;
    assert.deepEqual([[...taken.up].sort(), [...taken.del]], [['aaaa-1', 'aaaa-2'], ['gone-3']]);
    db.restorePending();
    // 文字 id：新增給 UUID，get／update／remove 都用字串
    const r = db.insert('records', { time: '2026-01-04T08:00', systolic: 118, diastolic: 76, tags: 'after_meds;unwell' });
    assert.equal(typeof r.id, 'string');
    assert.deepEqual(r.tags, ['after_meds', 'unwell']);
    assert.equal(db.update('records', r.id, { pulse: 66 }).pulse, 66);
    assert.equal(db.remove('records', r.id), 1);
  } finally { s.done(); }
});

test('shopdesk：TABLES 自己寫 pending_log（sheetId 6）就用它，不會多一張 90', async () => {
  const s = await site(`export const APP_ID = 'shop'; export const LOG_TABS = [{ sheetId: 903, title: '揀貨紀錄', header: ['批號'] }];
    export const TABLES = { ...${items}, pending_log: { synced: true, sheetId: 6, columns: { id: 'int', tab: 'int', rows: 'text' }, defaults: {} } };`);
  try {
    assert.equal(s.db.SCHEMA.pending_log.sheetId, 6);
    assert.ok(!s.db.DATA_TABLES.includes('pending_log'));
  } finally { s.done(); }
});

test('合併：試算表上沒有 id、重複 id 的列補上新的 id（兩列都留著），一模一樣的只留一列', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    const m = db.mergeTable('items', [
      { id: 1, name: 'A' }, { name: '手打的列' }, { id: 1, name: 'A' }, { id: 1, name: '複製後改過' },
    ], undefined);
    const names = db.all('items').map((r) => r.name).sort();
    assert.deepEqual(names, ['A', '手打的列', '複製後改過']);
    assert.ok(db.all('items').every((r) => r.id > 0));
    assert.equal(new Set(db.all('items').map((r) => r.id)).size, 3);
    assert.ok(m.remoteDirty); // 要寫回試算表
    assert.equal(m.issues.length, 3);
  } finally { s.done(); }
});

test('合併：標成改過、但這台沒有那列（存不進去、還原了），不會刪掉試算表的列', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    const m = db.mergeTable('items', [{ id: 7, name: '別台的' }], { up: new Set(['7']), del: new Set() });
    assert.deepEqual(m.toWrite.map((r) => r.name), ['別台的']);
  } finally { s.done(); }
});

test('合併：setMergeRow 讓網站在寫上去之前調整這台的列（color-picker 的對帳單鎖）', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    db._reset({ items: [{ id: 1, name: '這台改的', note: '' }] });
    db.update('items', 1, { qty: 3 });
    db.setMergeRow('items', (local, remote) => (remote?.note ? { ...local, note: remote.note } : local));
    const m = db.mergeTable('items', [{ id: 1, name: '舊的', note: '已鎖' }], db.takePending().items);
    assert.deepEqual([m.toWrite[0].name, m.toWrite[0].note], ['這台改的', '已鎖']);
    db.setMergeRow('items', null);
  } finally { s.done(); }
});

test('updatedAt：最後編輯的為準；別台刪掉的不會被加回去；新增的列不會因為沒寫成功的那幾次被當成「別台刪掉」', async () => {
  const s = await site(bpackConfig);
  try {
    const { db } = s;
    const a = db.insert('records', { id: 'r-a', notes: 'A', updated_at: '2026-01-01T00:00:00Z' });
    db.insert('records', { id: 'r-b', notes: 'B', updated_at: '2026-01-01T00:00:00Z' });
    // 第一次同步：寫上去失敗（沒有 settlePending）。r-a、r-b 還不算「試算表上看過」
    db.mergeTable('records', [], db.takePending().records);
    db.restorePending();
    let m = db.mergeTable('records', [], db.takePending().records);
    assert.deepEqual(m.toWrite.map((r) => r.id).sort(), ['r-a', 'r-b']); // 沒有被當成別台刪掉
    db.settlePending();
    // 這台改 A（比較舊的時間），別台改得比較晚；別台刪掉 B，這台也改了 B
    db.update('records', a.id, { notes: '這台', updated_at: '2026-01-02T00:00:00Z' });
    db.update('records', 'r-b', { notes: '這台改 B', updated_at: '2026-01-05T00:00:00Z' });
    m = db.mergeTable('records', [{ id: 'r-a', notes: '別台', updated_at: '2026-01-03T00:00:00Z' }], db.takePending().records);
    db.settlePending();
    assert.deepEqual(m.toWrite.map((r) => [r.id, r.notes]), [['r-a', '別台']]);
    assert.deepEqual(db.all('records').map((r) => r.id), ['r-a']);
    assert.equal(db.get('records', 'r-a').notes, '別台');
    assert.deepEqual(m.conflicts.map((c) => [c.local.id, c.remote?.notes ?? null]).sort(), [['r-a', '別台'], ['r-b', null]]);
    // 這台改得比較晚：照常寫上去
    db.update('records', 'r-a', { notes: '這台最新', updated_at: '2026-02-01T00:00:00Z' });
    m = db.mergeTable('records', [{ id: 'r-a', notes: '別台', updated_at: '2026-01-03T00:00:00Z' }], db.takePending().records);
    assert.equal(m.toWrite[0].notes, '這台最新');
  } finally { s.done(); }
});

test('文字太長（一格放不下）不讓存；舊資料本來就太長的，改別的欄位不擋', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    const long = 'x'.repeat(db.MAX_CELL + 1);
    assert.throws(() => db.insert('items', { name: long }), /內容太長/);
    db._reset({ items: [{ id: 1, name: long }] });
    assert.equal(db.update('items', 1, { qty: 2 }).qty, 2);
    assert.throws(() => db.update('items', 1, { name: long + 'y' }), /內容太長/);
  } finally { s.done(); }
});

test('只存在這台的表（synced: false，例如快取）不擋長度：不會上試算表', async () => {
  const s = await site(`export const APP_ID = 'demo'; export const TABLES = { cache: { synced: false, columns: { id: 'int', json: 'text' }, defaults: {} } };`);
  try {
    const big = 'x'.repeat(s.db.MAX_CELL * 3);
    assert.equal(s.db.insert('cache', { json: big }).json.length, big.length);
  } finally { s.done(); }
});

test('復原（recordChanges）：放回原樣、重新變成待同步；資料被整個換掉之後不套用', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    db._reset({ items: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] });
    const undo = db.recordChanges(() => { db.remove('items', 1); db.update('items', 2, { name: 'B2' }); db.insert('items', { name: 'C' }); });
    undo();
    assert.deepEqual(db.all('items').map((r) => r.name).sort(), ['A', 'B']);
    const undo2 = db.recordChanges(() => db.remove('items', 2));
    db.clearLocal();
    db.insert('items', { name: '新的' });
    undo2();
    assert.deepEqual(db.all('items').map((r) => r.name), ['新的']);
    assert.equal(db.recordChanges(() => {}), null);
  } finally { s.done(); }
});

test('復原：改了識別欄位（settings 的 key）的修改，復原時新 key 的那列要拿掉，不會留下兩列', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    db._reset({ settings: [{ id: 1, key: 'theme', value: 'dark' }] });
    const undo = db.recordChanges(() => db.update('settings', 1, { key: 'theme2' }));
    assert.deepEqual(db.all('settings').map((r) => r.key), ['theme2']);
    db.takePending();
    db.settlePending();
    undo();
    assert.deepEqual(db.all('settings').map((r) => [r.key, r.value]), [['theme', 'dark']]);
    const p = db.takePending().settings; // 試算表上的也要改回來：新 key 刪掉、舊 key 傳上去
    assert.deepEqual([[...p.up], [...p.del]], [['theme'], ['theme2']]);
  } finally { s.done(); }
});

test('存不進去的表留著下次再試；存不進去、又存得進去時各通知一次', async () => {
  let full = true;
  const s = await site(basic(), {}, { full: (k) => full && k.endsWith('.t.items.v1') });
  try {
    const { db, ls } = s;
    const got = [];
    db.onSaveError((e) => got.push(e ? 'full' : 'ok'));
    db.insert('items', { name: 'A' });
    db.saveNow();
    db.saveNow();
    assert.ok(ls.map.has('demo.pending.v1')); // 待同步的記號先寫，寫得進去
    assert.equal(db.saveError()?.message, 'QuotaExceededError');
    full = false;
    db.saveNow(); // 沒有新的修改也會再試
    assert.equal(JSON.parse(ls.map.get('demo.t.items.v1')).length, 1);
    assert.deepEqual(got, ['full', 'ok']);
  } finally { s.done(); }
});

test('新的 id 一定比舊的大、同一台不重複；可以避開還沒放進表裡的 key', async () => {
  const s = await site(basic());
  try {
    const { db } = s;
    db._reset({ items: [{ id: Date.now() * 10 }] }); // 舊版（毫秒 × 10）的 id
    const ids = Array.from({ length: 50 }, () => db.insert('items', {}).id);
    assert.equal(new Set(ids).size, 50);
    assert.ok(ids.every((id) => id > Date.now() * 10 && Number.isSafeInteger(id) && String(id).length <= 15));
    const taken = new Set([String(Date.now() * 100 + 500)]);
    assert.ok(!taken.has(String(db.nextId('items', taken))));
  } finally { s.done(); }
});

test('備份：可以只匯出／取代幾張表；排隊中的紀錄不放進備份、匯入時也不會被清掉', async () => {
  const s = await site(basic(`export const LOG_TABS = [{ sheetId: 900, title: '紀錄', header: ['a'] }];`));
  try {
    const { db } = s;
    db._reset({ items: [{ id: 1, name: 'A' }], settings: [{ key: 'k', value: 'v' }], pending_log: [{ id: 1, tab: 900, rows: '[["x"]]' }] });
    const part = db.exportAll(['items']);
    assert.deepEqual(Object.keys(part.tables), ['items']);
    assert.ok(!('pending_log' in db.exportAll().tables));
    db.replaceAll({ ...part, tables: { items: [{ id: 2, name: 'B' }] } }, ['items']);
    assert.deepEqual(db.all('items').map((r) => r.name), ['B']);
    assert.equal(db.getSetting('k'), 'v'); // 沒選的表不動
    db.replaceAll(db.exportAll());
    assert.equal(db.count('pending_log'), 1);
  } finally { s.done(); }
});

test('headack：any 欄位＋normalize（舊格式轉新格式）', async () => {
  const s = await site(`export const APP_ID = 'headack'; export const STORAGE_PREFIX = 'hl';
    const parse = (v) => (typeof v === 'string' ? v.split(';').filter(Boolean).map((x) => ({ code: x.split(':')[0], amount: Number(x.split(':')[1]) || null })) : Array.isArray(v) ? v : []);
    export const TABLES = {
      records: { synced: true, sheetId: 0, columns: { id: 'text', meds: 'any', intensity: 'nreal' }, defaults: {},
        normalize: (r) => ({ ...r, meds: parse(r.meds) }), format: { meds: (m) => (m ?? []).map((x) => x.code + ':' + (x.amount ?? '')).join(';') } },
    };`);
  try {
    const { db } = s;
    assert.deepEqual(db.normalizeRow('records', { id: 'h1', meds: 'eve:1;panadol:0.5' }).meds, [{ code: 'eve', amount: 1 }, { code: 'panadol', amount: 0.5 }]);
    assert.deepEqual(db.normalizeRow('records', { id: 'h1' }).meds, []);
    assert.equal(db.normalizeRow('records', { id: 'h1', intensity: '' }).intensity, null);
  } finally { s.done(); }
});
