// 統計口徑：開始記錄之前是「沒有資料」，不能畫成 0，也不能拉低每月平均。
// 執行：node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis.js';

const rec = (start, extra = {}) => ({ id: start, start, end: '', meds: [], ...extra });
// 2026-03-15 才開始記錄；期間選 1–4 月
const records = [rec('2026-03-15T09:00'), rec('2026-03-20T09:00'), rec('2026-04-02T09:00', { meds: [{ code: 'panadol', amount: 1 }] })];
const a = analyze(records, { from: '2026-01-01', to: '2026-04-30', trackedFrom: '2026-03-15' });

test('開始記錄之前的月份：沒有資料（null），不是 0', () => {
  const [jan, feb, mar, apr] = a.months;
  assert.equal(jan.noData, true);
  assert.equal(jan.headacheDays, null);
  assert.equal(feb.medDays, null);
  assert.equal(mar.noData, false);
  assert.equal(mar.partial, true); // 3 月只有 15 號之後有資料
  assert.equal(mar.days, 17);
  assert.equal(mar.headacheDays, 2);
  assert.equal(apr.headacheDays, 1);
  assert.equal(apr.medDays, 1);
});

test('真正的 0（開始記錄之後、沒有頭痛的月份）仍是 0', () => {
  const b = analyze([rec('2026-01-05T09:00')], { from: '2026-01-01', to: '2026-02-28', trackedFrom: '2026-01-05' });
  assert.equal(b.months[1].headacheDays, 0);
  assert.equal(b.months[1].noData, false);
});

test('每月平均只用有資料的天數（3/15–4/30，47 天）', () => {
  assert.equal(a.coveredDays, 47);
  assert.equal(a.coveredFrom, '2026-03-15');
  assert.ok(Math.abs(a.perMonth(a.headacheDays) - (3 / 47) * 30.4375) < 0.01);
});

test('整段期間都在開始記錄之前：平均是 null，不是 0', () => {
  const b = analyze(records, { from: '2025-01-01', to: '2025-12-31', trackedFrom: '2026-03-15' });
  assert.equal(b.coveredDays, 0);
  assert.equal(b.perMonth(0), null);
  assert.ok(b.months.every((m) => m.noData));
});

test('跨夜的發作：頭痛天數去重（同一天兩筆只算一天）', () => {
  const b = analyze([rec('2026-03-15T09:00'), rec('2026-03-15T20:00'), rec('2026-03-16T23:00', { end: '2026-03-17T02:00' })], { from: '2026-03-01', to: '2026-03-31', trackedFrom: '2026-03-15' });
  assert.equal(b.headacheDays, 3); // 15、16、17
  assert.equal(b.attacks, 3);
});

test('記錄不到 4 週：不換算每月平均（避免 1 天就變成每月 30 天）', async () => {
  const { analyze } = await import('../js/analysis.js');
  const r = { id: 'n', start: '2026-06-10T08:00', end: '2026-06-10T10:00', meds: [], aura: [] };
  const a = analyze([r], { from: '2025-12-11', to: '2026-06-10', trackedFrom: '2026-06-10' });
  assert.equal(a.coveredDays, 1);
  assert.equal(a.headacheDays, 1);
  assert.equal(a.perMonth(a.headacheDays), null);
});
