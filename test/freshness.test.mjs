// 資料來源狀態：未登入、讀取中、失敗、真的 0 筆、過期，要分得出來；
// 一個來源正常不能蓋掉另一個來源過期。
// 執行：node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetStatus, healthStatus, emptyState, HEALTH_STALE_DAYS } from '../js/freshness.js';

const signedIn = { email: 'a@b', hasToken: true, syncState: 'idle', lastOk: '2026-12-24T09:00:00Z' };
const today = '2026-12-24';

test('試算表：未登入、過期、同步中、失敗、離線、已同步', () => {
  assert.equal(sheetStatus({ email: null, hasToken: false, syncState: 'idle' }).state, 'local');
  assert.equal(sheetStatus({ ...signedIn, hasToken: false }).state, 'reconnect');
  assert.equal(sheetStatus({ ...signedIn, syncState: 'syncing' }).state, 'loading');
  assert.equal(sheetStatus({ ...signedIn, syncState: 'error' }).state, 'error');
  assert.equal(sheetStatus({ ...signedIn, syncState: 'offline' }).state, 'offline');
  assert.equal(sheetStatus(signedIn).state, 'ok');
  assert.equal(sheetStatus({ ...signedIn, demo: true }).state, 'demo');
});

test('試算表：有權杖但還沒成功同步過一次，不能當成已同步', () => {
  assert.equal(sheetStatus({ ...signedIn, lastOk: null }).state, 'loading');
});

test('試算表：已同步但還有待寫入的，pending 照樣回傳', () => {
  const s = sheetStatus({ ...signedIn, pending: 3 });
  assert.equal(s.state, 'ok');
  assert.equal(s.pending, 3);
});

const healthBase = { on: true, email: 'a@b', lastOk: '2026-12-24T09:00:00Z', tabFound: true, days: 20, newest: '2026-12-23', today };

test('健康數據：未開啟、未登入、讀取中、失敗、沒有分頁、0 天、過期、正常', () => {
  assert.equal(healthStatus({ ...healthBase, on: false }).state, 'off');
  assert.equal(healthStatus({ ...healthBase, email: null, lastOk: null }).state, 'local');
  assert.equal(healthStatus({ ...healthBase, reading: true }).state, 'loading');
  assert.equal(healthStatus({ ...healthBase, error: true }).state, 'error');
  assert.equal(healthStatus({ ...healthBase, tabFound: false, days: 0, newest: '' }).state, 'missing');
  assert.equal(healthStatus({ ...healthBase, days: 0, newest: '' }).state, 'empty');
  assert.equal(healthStatus(healthBase).state, 'ok');
  const old = healthStatus({ ...healthBase, newest: '2026-12-20' });
  assert.equal(old.state, 'stale');
  assert.equal(old.lateDays, 4);
});

test('健康數據：最新一天剛好在容許範圍邊界上不算過期', () => {
  const edge = new Date(`${today}T00:00`);
  edge.setDate(edge.getDate() - HEALTH_STALE_DAYS);
  const newest = `${edge.getFullYear()}-${String(edge.getMonth() + 1).padStart(2, '0')}-${String(edge.getDate()).padStart(2, '0')}`;
  assert.equal(healthStatus({ ...healthBase, newest }).state, 'ok');
});

test('讀取失敗時保留上次成功的時間與資料量（畫面才能標示「顯示的是舊資料」）', () => {
  const h = healthStatus({ ...healthBase, error: true });
  assert.equal(h.lastOk, healthBase.lastOk);
  assert.equal(h.days, 20);
});

test('多個來源：試算表正常不影響健康數據顯示過期', () => {
  assert.equal(sheetStatus(signedIn).state, 'ok');
  assert.equal(healthStatus({ ...healthBase, newest: '2026-12-01' }).state, 'stale');
});

test('沒有紀錄時：讀取中／讀不到／只有本機／真的 0 筆／上次同步時是 0 筆', () => {
  assert.equal(emptyState(sheetStatus({ ...signedIn, syncState: 'syncing' })), 'loading');
  assert.equal(emptyState(sheetStatus({ ...signedIn, syncState: 'error', lastOk: null })), 'error');
  assert.equal(emptyState(sheetStatus({ email: null, hasToken: false })), 'local');
  assert.equal(emptyState(sheetStatus(signedIn)), 'zero');
  assert.equal(emptyState(sheetStatus({ ...signedIn, syncState: 'offline' })), 'zeroAsOf');
});
