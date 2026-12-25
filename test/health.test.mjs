// 健康數據分頁的解析與「頭痛前一覺」的對應。
// 執行：node --test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDaily, sleepBefore, sleepText, activityText } from '../js/health.js';

const HEADER = ['日期', '校正後步數', '入睡時間', '起床時間', '實際睡眠_小時', '深睡_小時', '睡眠效率_%', '跑步時間_分', '跑步距離_km', '運動時間_分', '不認得的欄位'];
const days = parseDaily([
  HEADER,
  ['2026-12-04', 8000, '2026-12-04 0:30', '2026-12-04 8:00', 7, 1.2, 90, 30, 5, 60, 'x'],
  ['2026-12-05', '9000', '2026-12-04 23:58', '2026-12-05 8:10', '6.5', '', '88', '0', '0', '', ''],
  ['', '1'], // 沒有日期：略過
]);
const fakeT = (key, vars = {}) => `${key}${JSON.stringify(vars)}`;

test('依欄名解析，數字或數字字串都接受，空白為 null，時間轉成 ISO', () => {
  assert.equal(days.size, 2);
  const d = days.get('2026-12-04');
  assert.equal(d.steps, 8000);
  assert.equal(d.bedtime, '2026-12-04T00:30');
  assert.equal(d.sleep_eff, 90);
  assert.equal(days.get('2026-12-05').deep_h, null);
  assert.ok(!('不認得的欄位' in d));
});

test('頭痛前一覺：一般情況取開始那天起床的那一覺', () => {
  assert.equal(sleepBefore('2026-12-05T15:00', days).day.date, '2026-12-05');
});

test('頭痛前一覺：在那一覺入睡前就開始，取前一天的', () => {
  assert.equal(sleepBefore('2026-12-04T00:10', days), null); // 12/03 沒有資料
  assert.equal(sleepBefore('2026-12-05T23:00', days).day.date, '2026-12-05');
  const late = parseDaily([HEADER, ['2026-12-05', '', '2026-12-05 2:00', '2026-12-05 9:00', '7']]);
  late.set('2026-12-04', days.get('2026-12-04'));
  assert.equal(sleepBefore('2026-12-05T01:00', late).day.date, '2026-12-04');
  assert.equal(sleepBefore('2026-12-05T00:00', late).day.date, '2026-12-05'); // 只知道日期：取當天
});

test('頭痛前一覺：當天的睡眠還沒進來時不拿前一天的頂替', () => {
  assert.deepEqual(sleepBefore('2026-12-06T10:00', days), { date: '2026-12-06', day: null });
  const noSleep = parseDaily([HEADER, ['2026-12-05', '100', '', '', '7'], ['2026-12-06', '200']]);
  assert.deepEqual(sleepBefore('2026-12-06T10:00', noSleep), { date: '2026-12-06', day: null });
  assert.equal(sleepBefore('2020-01-01T10:00', days), null); // 還沒開始記健康數據
  assert.equal(sleepBefore('2026-12-06T10:00', new Map()), null);
});

test('千分位或小數逗號的文字不猜，視為沒有資料', () => {
  const d = parseDaily([['日期', '校正後步數', '實際睡眠_小時'], ['2026-12-04', '8,000', '7,5']]).get('2026-12-04');
  assert.equal(d.steps, null);
  assert.equal(d.sleep_h, null);
});

test('顯示文字：缺的欄位不顯示、運動量為 0 的項目略過', () => {
  assert.match(sleepText(fakeT, days.get('2026-12-04')), /health\.deep/);
  assert.doesNotMatch(sleepText(fakeT, days.get('2026-12-05')), /health\.deep/);
  assert.match(activityText(fakeT, days.get('2026-12-04')), /health\.sport\.run/);
  assert.doesNotMatch(activityText(fakeT, days.get('2026-12-05')), /health\.exercise/);
});
