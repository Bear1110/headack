// AI 匯入的共用部分。流程（見 docs/ai-import.md）：
//   1. 產生提示詞（格式說明；使用者在網站裡打的一句話可以用 data 接在後面）
//   2. 使用者按一個 AI 網站：複製提示詞並打開網站，在那邊貼上提示詞＋自己的資料（文字、PDF、截圖）
//   3. 把 AI 的回覆貼回來（任何地方按貼上都可以，見 onAIPaste）→ extractJSON 寬鬆解析 → 預覽（每列標出狀態）→ 確認後寫入
// 也可以直接貼 Excel 複製的表格或 CSV（parseTable），不經過 AI。
// 各專案自己寫「欄位說明」和「一列怎麼檢查、怎麼寫入」，其他都用這裡的。
// 舊版（shopdesk、manman、collections 自己的）date(v, today) 的第二個參數就是這裡的 fallback，呼叫不用改。

import { APP_ID } from './config.js';
import { tr } from './strings.js';

export const FORMAT = `${APP_ID}-import`;

/**
 * 提示詞。kinds：{ items: '一筆一個物件：{ "name": "...", ... }' }（每種資料一段說明）。
 * 回覆格式固定是 { "format": FORMAT, "version": 1, "<kind>": [...] }。
 */
// i18n-ignore-start：給 AI 看的提示詞，不是介面文字（AI 看得懂中文；intro、kinds、rules 由網站自己寫）
export function buildPrompt({ intro, kinds, rules = [], data = '' }) {
  const example = Object.fromEntries([['format', FORMAT], ['version', 1], ...Object.keys(kinds).map((k) => [k, ['…']])]);
  return `${intro}
只回覆一個 JSON（放在 \`\`\`json 區塊裡），不要其他說明。

格式：
${JSON.stringify(example, null, 2)}

${Object.entries(kinds).map(([k, desc]) => `「${k}」：${desc}`).join('\n')}

規則：
- 數字一律用阿拉伯數字，不要千分位逗號、單位或貨幣符號。
- 日期一律 YYYY-MM-DD；看不出年份時用今年。
- 看不清楚或沒有的資料留空字串或 null，不要猜。
${rules.map((r) => `- ${r}`).join('\n')}

以下是我的資料：
${data}`;
}
// i18n-ignore-end

/** 文字裡有沒有這個專案的匯入 JSON（貼上時判斷要不要接手） */
export const looksLikeImport = (text) => String(text ?? '').includes(`"${FORMAT}"`);

/**
 * 在頁面任何地方貼上 AI 的回覆就接手（不用先找到匯入框）：fn(text)。
 * 游標在一般輸入框裡、貼的又不是匯入 JSON 時不攔，照常貼上。回傳取消監聽的函式
 */
export function onAIPaste(fn) {
  const h = (e) => {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!looksLikeImport(text)) return;
    e.preventDefault();
    fn(text);
  };
  document.addEventListener('paste', h);
  return () => document.removeEventListener('paste', h);
}

/** 從 AI 回覆取出 JSON：容許 ```json 外框、前後的說明文字。 */
export function extractJSON(text) {
  const s = String(text ?? '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : s;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error(tr('ai.noJson'));
  const close = body[start] === '{' ? '}' : ']';
  const end = body.lastIndexOf(close);
  if (end < start) throw new Error(tr('ai.truncated'));
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch (e) {
    throw new Error(tr('ai.badJson', { message: e.message }));
  }
}

// ---- 寬鬆轉換：AI 和 Excel 常給字串數字、斜線日期、民國年、「是／否」
export const str = (v) => (v == null ? '' : String(v).trim());

// i18n-ignore-start：下面是解析使用者貼上的資料（「2萬」「民國」「昨天」），不是介面文字
/** 全形數字、符號轉半形 */
export const halfWidth = (s) => str(s).replace(/[０-９．，－／：]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/**
 * 數字：容許千分位、貨幣符號（$、NT$、元、TWD）、全形、「2萬」「1.5千」「3k」，會計格式的（1,200）是負數。
 * 看不懂回傳 null
 */
export function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = halfWidth(v).replace(/NT\$|TWD|NTD|新台幣|台幣|元整?|塊|\$|,|\s/gi, '');
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/^\(|\)$/g, '').replace(/^-/, '');
  const m = s.match(/^(\d+(?:\.\d+)?)(萬|千|百|k|K|w|W)?$/);
  if (!m) return null;
  const unit = { 萬: 1e4, w: 1e4, W: 1e4, 千: 1e3, k: 1e3, K: 1e3, 百: 100 }[m[2]] ?? 1;
  const n = Number(m[1]) * unit;
  return neg ? -n : n;
}
export const bool = (v) => v === true || /^(true|yes|y|1|是|有|已付|已收)$/i.test(str(v));

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
};
const addDays = (isoDate, n) => {
  const t = new Date(`${isoDate}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/**
 * 日期 → YYYY-MM-DD。看得懂：2027-01-05、2027/1/5、2027.1.5、2027年1月5日、民國116年1月5日、116/1/5（3 位數年份當民國）、
 * 20270105、1/5 或 1月5日（沒寫年份：用 today 那年，算出來比今天晚超過一個月就當去年）、今天、昨天、前天、大前天、明天。
 * 後面接時間（2027-01-05 13:20、T13:20:00）也可以。看不懂回傳 fallback。
 */
export function date(v, fallback = '', today = localToday()) {
  let s = halfWidth(v).replace(/^民國\s*/, 'R').replace(/\s*[（(](週|星期)?[一二三四五六日天][)）]$|\s*(週|星期)[一二三四五六日天]$/, '').replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?.*$/, '').trim();
  const rel = { 大前天: -3, 前天: -2, 昨天: -1, 今天: 0, 明天: 1 }[s];
  if (rel !== undefined) return addDays(today, rel);
  let m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]) || fallback;
  s = s.replace(/[年月/.\-]/g, '-').replace(/[日號]$/, '');
  m = s.match(/^R?(\d{2,4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    let y = +m[1];
    if (s.startsWith('R') || y < 1000) y += 1911;
    return iso(y, +m[2], +m[3]) || fallback;
  }
  m = s.match(/^(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const ty = +today.slice(0, 4);
    const d = iso(ty, +m[1], +m[2]);
    if (!d) return fallback;
    return d > addDays(today, 31) ? iso(ty - 1, +m[1], +m[2]) || fallback : d;
  }
  return fallback;
}
// i18n-ignore-end

/**
 * 貼上的表格（Excel 複製的 tab 分隔、CSV）→ { headers, rows }（rows 是 [{ 欄名: 值 }]）。
 * 第一列當欄名；CSV 的引號、引號裡的逗號和換行都照規則處理。分不出欄位回傳 null
 */
export function parseTable(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  if (!src) return null;
  const first = src.split('\n')[0];
  const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : first.includes(';') ? ';' : null;
  if (!sep) return null;
  const out = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; } else cell += c;
  }
  row.push(cell);
  out.push(row);
  const [head, ...body] = out.filter((r) => r.some((c) => c.trim()));
  if (!head || head.length < 2) return null;
  const headers = head.map((h) => h.trim());
  return { headers, rows: body.map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}

/** 依同義字找欄位：synonyms＝{ date: ['日期', '交易日'], ... } → { date: '交易日期', ... }（欄名包含同義字就算） */
export function pickColumns(headers, synonyms) {
  const out = {};
  const used = new Set();
  for (const [field, words] of Object.entries(synonyms)) {
    const h = headers.find((x) => !used.has(x) && words.some((w) => x.toLowerCase() === w.toLowerCase()))
      ?? headers.find((x) => !used.has(x) && words.some((w) => x.toLowerCase().includes(w.toLowerCase())));
    if (h) { out[field] = h; used.add(h); }
  }
  return out;
}

/** 文字相似度（0～1）：單字重疊和二元組重疊的平均。科目、品名對不上時找最像的 */
export function similarity(a, b) {
  const norm = (s) => str(s).toLowerCase().replace(/\s+/g, '');
  const dice = (x, y) => {
    if (!x.length || !y.length) return 0;
    const pool = [...y];
    let hit = 0;
    for (const g of x) { const i = pool.indexOf(g); if (i >= 0) { hit++; pool.splice(i, 1); } }
    return (2 * hit) / (x.length + y.length);
  };
  const grams = (t) => (t.length < 2 ? [t].filter(Boolean) : [...t].slice(1).map((c, i) => t[i] + c));
  const x = norm(a);
  const y = norm(b);
  return (dice([...x], [...y]) + dice(grams(x), grams(y))) / 2;
}

/** 從 items 挑最像 text 的（toText 取出比對的文字）；都不像（低於 min）回傳 null */
export function bestMatch(text, items, toText = String, min = 0.34) {
  let best = null;
  let score = min;
  for (const it of items) {
    const t = toText(it);
    const s = t && (str(text).includes(t) || t.includes(str(text))) ? 0.9 : similarity(text, t);
    if (s > score) { best = it; score = s; }
  }
  return best;
}

/** 短的雜湊（FNV-1a，36 進位）：匯入來源的指紋，同一份資料再匯一次認得出來 */
export function fingerprint(...parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.map(str).join('\u0001')) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

// ---- AI 網站按鈕：提示詞夠短時用 ?q= 預先填好（不會自動送出）；太長或網站不支援就靠剪貼簿
export const AI_LINK_MAX = 7000;
export const AI_SITES = [
  { name: 'ChatGPT', url: 'https://chatgpt.com/', prefill: true },
  { name: 'Claude', url: 'https://claude.ai/new', prefill: true },
  { name: 'Gemini', url: 'https://gemini.google.com/app' },
  { name: 'Copilot', url: 'https://copilot.microsoft.com/' },
];

/**
 * 點 AI 網站按鈕時呼叫（在 click 事件裡）：設定連結網址並複製提示詞。回傳 Promise（複製完成）。
 * prefill: false 時不放進網址：提示詞含使用者資料時一定要 false，網址會留在瀏覽紀錄（還可能同步到別台裝置；來源：manman）。
 */
export function openAI(anchor, prompt, { prefill = true } = {}) {
  const site = AI_SITES.find((s) => s.name === anchor.dataset.site);
  const q = encodeURIComponent(prompt);
  anchor.href = prefill && site?.prefill && q.length <= AI_LINK_MAX ? `${site.url}?q=${q}` : site?.url ?? anchor.href;
  return navigator.clipboard.writeText(prompt);
}
