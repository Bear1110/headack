// AI 匯入的寬鬆解析（js/aiimport.js）：日期、金額、貼上的表格、相似度。只用假資料。
import test from 'node:test';
import assert from 'node:assert/strict';
import { date, num, parseTable, pickColumns, bestMatch, similarity, fingerprint, buildPrompt, looksLikeImport, FORMAT, openAI, AI_LINK_MAX } from '../js/aiimport.js';

const T = '2027-01-10';

test('日期：西元、民國、中文、沒寫年份、相對日期、帶時間', () => {
  const cases = {
    '2027-01-05': '2027-01-05', '2027/1/5': '2027-01-05', '2027.1.5': '2027-01-05', '2027年1月5日': '2027-01-05', '20270105': '2027-01-05',
    '116/1/5': '2027-01-05', '民國116年1月5日': '2027-01-05', '115.12.31': '2026-12-31',
    '1/5': '2027-01-05', '1月5日': '2027-01-05', '1月5號': '2027-01-05', '12/28': '2026-12-28', // 沒寫年份：比今天晚太多就當去年
    今天: T, 昨天: '2027-01-09', 前天: '2027-01-08', '2027-01-05 13:20': '2027-01-05', '2027-01-05T13:20:00Z': '2027-01-05',
    '2027/1/5（二）': '2027-01-05', '１／５': '2027-01-05',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(date(s, '', T), want, s);
  assert.equal(date('2027-02-30', 'x', T), 'x', '不存在的日期');
  assert.equal(date('下禮拜', '', T), '');
});

test('金額：千分位、貨幣符號、萬／千、全形、會計負數', () => {
  const cases = { '1,250': 1250, '$3.5': 3.5, 'NT$1,200': 1200, '1200元': 1200, '2萬': 20000, '1.5萬': 15000, '3千': 3000, '3k': 3000, '１２００': 1200, '(1,200)': -1200, '-50': -50 };
  for (const [s, want] of Object.entries(cases)) assert.equal(num(s), want, s);
  assert.equal(num(''), null);
  assert.equal(num('很多'), null);
  assert.equal(num(42), 42);
});

test('貼上的表格：tab 分隔、CSV 引號；依同義字找欄位', () => {
  const tsv = parseTable('交易日期\t摘要\t支出\t存入\n2027/1/5\t房租\t20,000\t\n2027/1/6\t客戶匯款\t\t52,500\n');
  assert.deepEqual(tsv.headers, ['交易日期', '摘要', '支出', '存入']);
  assert.equal(tsv.rows[1]['存入'], '52,500');
  const csv = parseTable('﻿日期,說明,金額\r\n2027-01-05,"文具, 影印紙",350\r\n2027-01-06,"他說""好""",10');
  assert.equal(csv.rows[0]['說明'], '文具, 影印紙');
  assert.equal(csv.rows[1]['說明'], '他說"好"');
  assert.deepEqual(pickColumns(tsv.headers, { date: ['日期'], memo: ['摘要', '說明'], out: ['支出', '提出'], in: ['存入', '收入'] }), { date: '交易日期', memo: '摘要', out: '支出', in: '存入' });
  assert.equal(parseTable('只有一行字'), null);
});

test('相似度、最像的、指紋', () => {
  assert.ok(similarity('水電費', '水電瓦斯費') > 0.4);
  assert.equal(bestMatch('文具', ['伙食費', '文具用品', '旅費']), '文具用品');
  assert.equal(bestMatch('火星', ['伙食費', '文具用品']), null);
  assert.equal(fingerprint('2027-01-05', 100), fingerprint('2027-01-05', '100'));
  assert.notEqual(fingerprint('a', 'b'), fingerprint('ab', ''));
});

test('提示詞可以接上使用者打的那句話；認得出匯入 JSON', () => {
  const p = buildPrompt({ intro: 'x', kinds: { entries: 'y' }, data: '昨天午餐 120' });
  assert.ok(p.endsWith('昨天午餐 120'));
  assert.ok(looksLikeImport(`{"format": "${FORMAT}", "entries": []}`));
  assert.ok(!looksLikeImport('隨便一段字'));
});

test('AI 網站按鈕：短的提示詞預先填進網址；含使用者資料的（prefill: false）、太長的不放進網址（會留在瀏覽紀錄）', async () => {
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } }, configurable: true });
  const a = { dataset: { site: 'ChatGPT' }, href: '' };
  await openAI(a, '整理成清單');
  assert.ok(a.href.startsWith('https://chatgpt.com/?q='));
  await openAI(a, '病歷：假資料', { prefill: false });
  assert.equal(a.href, 'https://chatgpt.com/');
  await openAI(a, 'x'.repeat(AI_LINK_MAX + 1));
  assert.equal(a.href, 'https://chatgpt.com/');
  const g = { dataset: { site: 'Gemini' }, href: '' };
  await openAI(g, '短的');
  assert.equal(g.href, 'https://gemini.google.com/app', '不支援預先填好的網站只靠剪貼簿');
  assert.equal(copied.length, 4, '每次都複製到剪貼簿');
});
