// 匯入的對應安全：完全相同的略過；像但不確定的列為「待確認」，不自動匯入。
// 執行：node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseImport, buildExport } from '../js/importer.js';

const existing = [
  { id: 'a', start: '2026-03-10T09:00', notes: '早上' },
  { id: 'b', start: '2026-03-12T00:00', notes: '' }, // 只有日期
];
const parse = (rows) => parseImport(JSON.stringify({ records: rows }), existing);

test('開始時間與備註都相同：視為重複，略過', () => {
  const r = parse([{ start: '2026-03-10T09:00', notes: '早上' }]);
  assert.equal(r.duplicates, 1);
  assert.equal(r.records.length, 0);
  assert.equal(r.suspects.length, 0);
});

test('開始時間相同、備註不同：待確認，不自動匯入，並帶出既有那一筆', () => {
  const r = parse([{ start: '2026-03-10T09:00', notes: '其實是下午' }]);
  assert.equal(r.records.length, 0);
  assert.equal(r.suspects.length, 1);
  assert.equal(r.suspects[0].match.id, 'a');
});

test('同一天、其中一邊只有日期：待確認', () => {
  assert.equal(parse([{ start: '2026-03-10', notes: 'x' }]).suspects.length, 1);
  assert.equal(parse([{ start: '2026-03-12T15:00' }]).suspects.length, 1);
});

test('同一天但時間不同（例如叢集型一天好幾次）：不是待確認，直接可匯入', () => {
  const r = parse([{ start: '2026-03-10T21:00' }]);
  assert.equal(r.records.length, 1);
  assert.equal(r.suspects.length, 0);
});

test('不同天：直接可匯入', () => {
  assert.equal(parse([{ start: '2026-03-11T09:00', notes: '早上' }]).records.length, 1);
});

test('忘了什麼時候結束：匯出再匯入還在；有結束時間就以時間為準', () => {
  const file = buildExport([{ id: 'x', start: '2026-04-01T09:00', end: '', end_unknown: '1' }]);
  assert.equal(parseImport(JSON.stringify(file), []).records[0].end_unknown, '1');
  const [r] = parse([{ start: '2026-04-02T09:00', end: '2026-04-02T10:00', end_unknown: '1' }]).records;
  assert.equal(r.end_unknown, '');
  assert.equal(parse([{ start: '2026-04-03T09:00' }]).records[0].end_unknown, '');
});
