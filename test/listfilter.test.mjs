import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listRecords as filterRecords, needsDetails, isOngoing } from '../js/listfilter.js';

const NOW = new Date('2026-06-10T12:00').getTime();
const rec = (id, start, extra = {}) => ({ id, start, end: '', intensity: null, meds: [], aura: [], med_effect: '', type: '', ...extra });

const done = rec('a', '2026-06-01T08:00', { end: '2026-06-01T10:00', intensity: 5, type: 'migraine' });
const severe = rec('b', '2026-06-03T08:00', { end: '2026-06-03T20:00', intensity: 8, type: 'migraine', aura: ['visual'] });
const medsNoEffect = rec('c', '2026-06-05T08:00', { end: '2026-06-05T09:00', intensity: 4, type: 'tension', meds: [{ code: 'eve' }] });
const noEnd = rec('d', '2026-05-01T08:00', { intensity: 6 }); // 超過 72 小時、沒結束時間：舊的匯入紀錄
const ongoing = rec('e', '2026-06-10T10:00'); // 2 小時前開始：進行中，不算待補

test('進行中與待補資料互斥', () => {
  assert.equal(isOngoing(ongoing, { now: NOW }), true);
  assert.equal(needsDetails(ongoing, { now: NOW }), false);
  assert.equal(isOngoing(noEnd, { now: NOW }), false);
  assert.equal(needsDetails(noEnd, { now: NOW }), true);
});

test('待補資料：缺疼痛、或吃藥沒填效果', () => {
  assert.equal(needsDetails(done, { now: NOW }), false);
  assert.equal(needsDetails(medsNoEffect, { now: NOW }), true);
  assert.equal(needsDetails({ ...medsNoEffect, med_effect: 'good' }, { now: NOW }), false);
  assert.equal(needsDetails({ ...done, intensity: null }, { now: NOW }), true);
});

test('類型與多個條件同時篩選（AND）', () => {
  const all = [done, severe, medsNoEffect, noEnd];
  assert.deepEqual(filterRecords(all, { type: 'migraine' }).map((r) => r.id), ['b', 'a']);
  assert.deepEqual(filterRecords(all, { flags: ['severe', 'aura'] }).map((r) => r.id), ['b']);
  assert.deepEqual(filterRecords(all, { type: 'unknown' }).map((r) => r.id), ['d']);
  assert.deepEqual(filterRecords(all, { flags: ['meds', 'severe'] }), []);
});

test('排序：新到舊、舊到新、疼痛、持續時間（沒結束的排最後）', () => {
  const all = [done, severe, medsNoEffect, noEnd];
  assert.deepEqual(filterRecords(all).map((r) => r.id), ['c', 'b', 'a', 'd']);
  assert.deepEqual(filterRecords(all, { sort: 'old' }).map((r) => r.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(filterRecords(all, { sort: 'intensity' }).map((r) => r.id), ['b', 'd', 'a', 'c']);
  assert.deepEqual(filterRecords(all, { sort: 'duration' }).map((r) => r.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(filterRecords(all, { sort: 'bogus' }).map((r) => r.id), ['c', 'b', 'a', 'd']);
});

test('不改動原本的陣列', () => {
  const all = [done, severe];
  filterRecords(all, { sort: 'old' });
  assert.deepEqual(all.map((r) => r.id), ['a', 'b']);
});

test('可以直接丟給 Array.filter（索引不會被當成現在時間）', () => {
  const old = rec('x', '2020-01-01T08:00', { intensity: 5 });
  assert.equal([old].filter(needsDetails).length, 1);
  assert.equal([old].filter(isOngoing).length, 0);
});

test('只有日期的舊紀錄（匯入）不算待補資料', () => {
  assert.equal(needsDetails(rec('y', '2025-03-01T00:00'), { now: NOW }), false);
  assert.equal(needsDetails(rec('y', '2025-03-01'), { now: NOW }), false);
});

test('沒有開始時間的壞資料不會進清單', () => {
  assert.deepEqual(filterRecords([done, { id: 'bad', start: '' }]).map((r) => r.id), ['a']);
});

test('忘了什麼時候結束：不算進行中、不算缺結束時間，但缺疼痛程度仍要補', () => {
  const forgot = { ...ongoing, end_unknown: '1', intensity: 5 };
  assert.equal(isOngoing(forgot, { now: NOW }), false);
  assert.equal(needsDetails(forgot, { now: NOW }), false);
  assert.equal(needsDetails({ ...forgot, intensity: null }, { now: NOW }), true);
});
