// js/cloud/sheet-choice.js：選資料表時這台電腦的資料怎麼辦。
import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceEffect } from '../js/cloud/sheet-choice.js';

test('第一次選：選現有的併進去，建立新的整份上傳', () => {
  assert.equal(choiceEffect('none', 'other'), 'keep');
  assert.equal(choiceEffect('none', 'new'), 'upload');
});

test('主動換表：別份換成那份的內容，建立新的從空的開始，選回同一份保留', () => {
  assert.equal(choiceEffect('using', 'other'), 'replace');
  assert.equal(choiceEffect('using', 'new'), 'empty');
  assert.equal(choiceEffect('using', 'same'), 'keep');
});

test('打不開 A（刪掉、取消分享、換了 Google 用戶端）：選回 A 保留，別份換掉，建立新的整份上傳', () => {
  assert.equal(choiceEffect('lost', 'same'), 'keep');
  assert.equal(choiceEffect('lost', 'other'), 'replace');
  assert.equal(choiceEffect('lost', 'new'), 'upload');
});
