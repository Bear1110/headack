// Google Sheets / Drive REST calls. One spreadsheet, one tab per synced table.
//
// 分頁靠固定的 sheetId 找（使用者改分頁名稱也不會壞）；欄位靠標題名稱對應（使用者調欄位順序沒關係），
// 試算表少的欄位加在最右邊（使用者自己在右邊寫的、沒有標題的欄位也不會被佔用）。
// 使用者自己加的欄位（不是 SCHEMA 的）整頁重寫時照原樣寫回去（只有值：公式會變成算好的值）。
//
// 好幾個人共用同一份時（選用，config.js 的 SYNC_META_TAB）：寫入是整頁重寫，所以藏一個分頁放版本號，
// 每次寫入加一；同步在寫之前再檢查一次，有人在中間寫過就重讀、重合併。剩下的只有「檢查和寫入之間」兩邊撞在一起：
// 每次寫入也在版本號旁邊放一個 token，寫完再檢查一次，不是自己的 token 就是同時寫了。來源：color-picker。
//
// ★ 這個檔案是 reze-helper 共用的，網站不要改。

import { APP_NAME, APP_PROPERTY, LOG_TABS, SYNC_META_TAB, SPREADSHEET_TITLE, SPREADSHEET_LOCALE, SPREADSHEET_TIME_ZONE } from '../site.js';
import { SCHEMA, SYNCED_TABLES, RETIRED_SHEET_IDS, MAX_CELL, EXTRA_CELLS } from '../db.js';
import { tr } from '../strings.js';

/** 選用：放版本號的隱藏分頁 { sheetId, title }（color-picker 是 { sheetId: 13, title: '_sync' }） */
const META = SYNC_META_TAB;

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

// 分頁編號寫在 SCHEMA[table].sheetId（只能新增、不能改號）。0 也可以（bpack、headack 的 records：試算表的第一個分頁）
export const SHEET_IDS = Object.fromEntries(SYNCED_TABLES.map((t) => [t, SCHEMA[t].sheetId]));
// i18n-ignore-start：config.js 寫錯時給開發者看的，不是介面文字
{
  const used = Object.values(SHEET_IDS);
  if (used.some((id) => !(Number.isInteger(id) && id >= 0))) throw new Error('每張 synced 的表都要有 sheetId');
  if (new Set(used).size !== used.length) throw new Error('sheetId 重複了');
  for (const id of used) if (RETIRED_SHEET_IDS.includes(id)) throw new Error(`sheetId ${id} 已經停用，請換一個新的`);
  const others = [...LOG_TABS, ...(META ? [META] : [])];
  for (const t of others) {
    if (used.includes(t.sheetId)) throw new Error(`「${t.title}」分頁的 sheetId 跟資料表重複了`);
    if (RETIRED_SHEET_IDS.includes(t.sheetId)) throw new Error(`「${t.title}」分頁的 sheetId ${t.sheetId} 已經停用`);
  }
  const ids = others.map((t) => t.sheetId);
  if (new Set(ids).size !== ids.length) throw new Error('LOG_TABS／SYNC_META_TAB 的 sheetId 重複了');
}
// i18n-ignore-end
// 認得的分頁編號（資料表＋紀錄分頁＋停用的表留下來的分頁）：有其中一個就是這個網站的表
const KNOWN_IDS = new Set([...Object.values(SHEET_IDS), ...LOG_TABS.map((t) => t.sheetId), ...RETIRED_SHEET_IDS, ...(META ? [META.sheetId] : [])]);

export { MAX_CELL };

/** reason：Google 回的錯誤原因（例如 rateLimitExceeded、ACCESS_TOKEN_SCOPE_INSUFFICIENT），用來分辨 403 是哪一種 */
export class ApiError extends Error {
  constructor(status, message, reason = '') {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

/** 請求太頻繁被擋（429，或 Drive 的 403 rateLimitExceeded）：請求沒有被執行，等一下重送是安全的 */
const isRateLimit = (status, reason) => status === 429 || (status === 403 && /rate ?limit|quota|RESOURCE_EXHAUSTED/i.test(reason));
export const rateLimited = (e) => e instanceof ApiError && isRateLimit(e.status, `${e.reason} ${e.message}`);
/** 權杖少了權限（登入時沒勾到）：重新登入就好，不是打不開那份表 */
export const scopeMissing = (e) => e instanceof ApiError && e.status === 403 && /SCOPE|\binsufficientPermissions\b/i.test(e.reason);

/** 被擋時等多久再試（毫秒）；測試會改成 0 */
export const RETRY_DELAYS = [1000, 3000, 8000];

async function api(token, url, { method = 'GET', body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.status === 204 ? null : res.json();
    let msg = res.statusText;
    let reason = '';
    try {
      const err = (await res.json()).error ?? {};
      msg = err.message || msg;
      reason = [err.status, ...(err.errors ?? []).map((x) => x.reason), ...(err.details ?? []).map((d) => d.reason)].filter(Boolean).join(' ');
    } catch { /* ignore */ }
    if (isRateLimit(res.status, `${reason} ${msg}`) && attempt < RETRY_DELAYS.length) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
      continue;
    }
    throw new ApiError(res.status, msg, reason);
  }
}

const quoteTitle = (title) => `'${title.replace(/'/g, "''")}'`;
const rangeOf = (title, a1 = '') => quoteTitle(title) + (a1 ? `!${a1}` : '');
/** 這一列有沒有任何字 */
const hasText = (row) => !!row?.some((c) => String(c ?? '').trim());

const columnsOf = (table) => Object.keys(SCHEMA[table].columns);
/** 新建分頁的名稱：SCHEMA 的 title（中文名稱），沒寫就用表名 */
const tabTitle = (table) => SCHEMA[table].title ?? table;

export async function fetchEmail(token) {
  const info = await api(token, 'https://www.googleapis.com/oauth2/v3/userinfo');
  return info.email;
}

const FILE_FIELDS = 'id,name,modifiedTime,ownedByMe,owners(displayName,emailAddress),appProperties';

const fileInfo = (f) => ({
  id: f.id,
  name: f.name,
  modifiedTime: f.modifiedTime,
  mine: !!f.ownedByMe,
  owner: f.owners?.[0]?.displayName || f.owners?.[0]?.emailAddress || '',
  marked: f.appProperties?.[APP_PROPERTY.key] === APP_PROPERTY.value, // 有沒有這個網站的標記
});

async function getFileInfo(token, id) {
  return fileInfo(await api(token, `${DRIVE}/${id}?fields=${encodeURIComponent(FILE_FIELDS)}&supportsAllDrives=true`));
}

/**
 * SHEET_MODE 'pick'：這個網站看得到的試算表，新的在前。網站建立的（有 APP_PROPERTY 標記），
 * 加上用檔案選擇器選過一次的（選的時候會補上標記）。
 */
export async function listSpreadsheets(token) {
  const q = `appProperties has { key='${APP_PROPERTY.key}' and value='${APP_PROPERTY.value}' } and trashed = false`;
  const url = `${DRIVE}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(`files(${FILE_FIELDS})`)}&orderBy=modifiedTime desc&includeItemsFromAllDrives=true&supportsAllDrives=true`;
  const { files } = await api(token, url);
  return files.map(fileInfo);
}

/** SHEET_MODE 'own'：網站建立的那一份（有好幾份就用最新的） */
async function findSpreadsheet(token) {
  return (await listSpreadsheets(token))[0]?.id ?? null;
}

const headerRow = (values) => ({
  values: values.map((v) => ({ userEnteredValue: { stringValue: v }, userEnteredFormat: { textFormat: { bold: true } } })),
});

/** 分頁屬性（第一列凍結）。index：放第幾個（不給就接在後面） */
const tabProps = (sheetId, title, index) => ({ sheetId, title, ...(index == null ? {} : { index }), gridProperties: { frozenRowCount: 1 } });
/** 建表時的一個分頁：屬性＋第一列標題 */
const tabSpec = (properties, header) => ({ properties, data: [{ startRow: 0, startColumn: 0, rowData: [headerRow(header)] }] });
/** 紀錄分頁（config.js 的 LOG_TABS）放最前面（給人看的） */
const logTabProps = (tab, title = tab.title) => tabProps(tab.sheetId, title, LOG_TABS.indexOf(tab));
/** 放版本號的隱藏分頁 */
const metaProps = (title = META.title) => ({ sheetId: META.sheetId, title, hidden: true });

/** config.js：SPREADSHEET_TITLE 可以是函式（bpack、headack 依介面語言取名）；SPREADSHEET_LOCALE／SPREADSHEET_TIME_ZONE 設 null 就讓 Google 用使用者的預設 */
function spreadsheetProps() {
  const t = SPREADSHEET_TITLE;
  const locale = SPREADSHEET_LOCALE;
  const timeZone = SPREADSHEET_TIME_ZONE;
  return { title: typeof t === 'function' ? t() : t, ...(locale ? { locale } : {}), ...(timeZone ? { timeZone } : {}) };
}

async function createSpreadsheet(token) {
  const sheet = await api(token, SHEETS, {
    method: 'POST',
    body: {
      properties: spreadsheetProps(),
      sheets: [
        ...LOG_TABS.map((t) => tabSpec(logTabProps(t), t.header ?? [])),
        ...SYNCED_TABLES.map((t) => tabSpec(tabProps(SHEET_IDS[t], tabTitle(t)), columnsOf(t))),
        ...(META ? [{ properties: metaProps() }] : []),
      ],
    },
  });
  await api(token, `${DRIVE}/${sheet.spreadsheetId}`, {
    method: 'PATCH',
    body: { appProperties: { [APP_PROPERTY.key]: APP_PROPERTY.value } },
  });
  return sheet.spreadsheetId;
}

/** Spreadsheet serial date (days since 1899-12-30) → YYYY-MM-DD. */
function serialToDate(n) {
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
}

function cellToValue(type, col, v) {
  if (v === undefined || v === null) return undefined;
  if (v === '') return type === 'text' ? '' : undefined;
  // Someone typed a date into the sheet: Sheets turned it into a serial number.
  if (type === 'text' && typeof v === 'number' && /(^|_)date$/.test(col)) return serialToDate(v);
  if (type === 'text') return String(v);
  return v;
}

/** 一格要寫什麼：表的 format 優先；陣列用「;」接起來（list）；其他物件寫 JSON */
function valueToCell(table, col, v) {
  const f = SCHEMA[table].format?.[col];
  if (f) v = f(v);
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) v = v.join(';');
  else if (typeof v === 'object') v = JSON.stringify(v);
  // 一格最多 50,000 字；db.js 不讓存更長的文字，這裡只是保險
  if (typeof v === 'string' && v.length > MAX_CELL) return v.slice(0, MAX_CELL) + '…(truncated)';
  return v;
}

/** META!B1:C1 → [版本號, 最後寫入的 token] */
const metaOf = (range) => [Number(range?.values?.[0]?.[0]) || 0, String(range?.values?.[0]?.[1] ?? '')];

export class Spreadsheet {
  constructor(id, titles, info = null) {
    this.id = id;
    this.info = info; // { name, owner, mine, modifiedTime }（SHEET_MODE 'pick' 才有）
    this.titles = titles; // sheetId -> title
    this.headers = {}; // table -> [header names] as last read
    this.widths = {}; // table -> 最寬的那一列有幾格（使用者在沒有標題的欄位寫的也算）
    this.rows = {}; // table -> rows holding data (header included), as last read
    this.loose = {}; // table -> [[[第幾欄, 值]]]：我們的欄位全空、只有使用者自己的欄位有字的列，整頁重寫時接在資料後面照原樣寫回去
    this.rev = 0; // SYNC_META_TAB：上次讀到或寫入的版本號
    this.writeToken = ''; // 版本號旁邊的 token
    this.tails = {}; // readTail({ keep: true })：sheetId → { n, at, rowCount, last（最後一列資料在第幾列）, rows, lastRow（那列的 JSON） }
  }

  get url() {
    return `https://docs.google.com/spreadsheets/d/${this.id}/edit`;
  }

  /** 有沒有放版本號的分頁（SYNC_META_TAB） */
  get hasMeta() {
    return !!META && this.titles[META.sheetId] != null;
  }

  range(table, a1 = '') {
    return rangeOf(this.titles[SHEET_IDS[table]], a1);
  }

  metaRange(a1) {
    return rangeOf(this.titles[META.sheetId], a1);
  }

  /** Add tabs that are missing (older sheet, or a tab the user deleted). Returns true if any. */
  async ensureTabs(token) {
    const missing = (id) => this.titles[id] == null;
    return this.addTabs(token, [
      ...SYNCED_TABLES.filter((t) => missing(SHEET_IDS[t])).map((t) => ({ properties: tabProps(SHEET_IDS[t], tabTitle(t)) })),
      // 舊的表（還沒有這個紀錄分頁）、或使用者刪掉了：補回來，第一列寫好標題
      ...LOG_TABS.filter((t) => missing(t.sheetId)).map((t) => ({ properties: logTabProps(t), header: t.header })),
      ...(META && missing(META.sheetId) ? [{ properties: metaProps() }] : []),
    ]);
  }

  /**
   * SCHEMA 以外、要的時候才建的分頁（例如 finance-watcher 的 GOOGLEFINANCE 報價分頁）：沒有就建，回傳 true 表示剛建。
   * tab：{ sheetId, title, header? }。sheetId 不要跟資料表、LOG_TABS 重複
   */
  async ensureTab(token, tab) {
    if (this.titles[tab.sheetId] != null) return false;
    return this.addTabs(token, [{ properties: tabProps(tab.sheetId, tab.title), header: tab.header }]);
  }

  /**
   * 一次補好幾個分頁：specs [{ properties（見 tabProps）, header? }]，header 有字就寫成第一列（粗體）。
   * 名稱跟現有的分頁撞了（使用者自己建的）就加上 _sheetId。分頁清單用 batchUpdate 回的結果更新，不用再讀一次。回傳有沒有補
   */
  async addTabs(token, specs) {
    if (!specs.length) return false;
    const taken = new Set(Object.values(this.titles));
    const requests = [];
    const asked = {}; // sheetId → 要的名稱（回應裡沒有時用）
    for (const { properties: p, header } of specs) {
      const title = taken.has(p.title) ? `${p.title}_${p.sheetId}` : p.title;
      taken.add(title);
      asked[p.sheetId] = title;
      requests.push({ addSheet: { properties: { ...p, title } } });
      if (header?.length) {
        requests.push({ updateCells: { start: { sheetId: p.sheetId, rowIndex: 0, columnIndex: 0 }, rows: [headerRow(header)], fields: 'userEnteredValue,userEnteredFormat.textFormat.bold' } });
      }
    }
    const res = await api(token, `${SHEETS}/${this.id}:batchUpdate`, { method: 'POST', body: { requests } });
    const added = Object.fromEntries((res?.replies ?? []).filter((r) => r?.addSheet).map((r) => [r.addSheet.properties.sheetId, r.addSheet.properties.title]));
    this.titles = { ...this.titles, ...asked, ...added };
    return true;
  }

  /** SCHEMA 以外的分頁（LOG_TABS 之類）現在的名稱（使用者可能改過）和直接打開那個分頁的網址 */
  tabLink(tab) {
    return { title: this.titles[tab.sheetId] ?? tab.title, url: `${this.url}#gid=${tab.sheetId}` };
  }

  /** SCHEMA 以外的分頁的範圍（同 range()，但用分頁物件 { sheetId, title }） */
  tabRange(tab, a1 = '') {
    return rangeOf(this.tabLink(tab).title, a1);
  }

  /** 試算表裡有沒有這個名稱的分頁（例如使用者自己的工具寫的分頁）。來源：headack */
  hasTab(title) {
    return Object.values(this.titles).includes(title);
  }

  /**
   * 用名稱讀一個分頁的全部內容（唯讀，二維陣列）。找不到時重新讀一次分頁清單（可能是打開網站之後才建的），
   * 還是沒有回傳 null（跟「分頁在、但是空的」分開）。日期讀成畫面上的文字。來源：headack
   */
  async readTab(token, title) {
    if (!this.hasTab(title)) this.titles = await getSheetTitles(token, this.id);
    if (!this.hasTab(title)) return null;
    return this.readRange(token, rangeOf(title), 'valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING');
  }

  /** 讀一個範圍（A1 表示法，例如 tabRange(tab)），回傳二維陣列 */
  async readRange(token, range, params = 'valueRenderOption=UNFORMATTED_VALUE') {
    return (await api(token, `${SHEETS}/${this.id}/values/${encodeURIComponent(range)}?${params}`)).values ?? [];
  }

  /** 寫好幾個範圍（[{ range, values }]）。input：'RAW'（照字寫）或 'USER_ENTERED'（像使用者打的：公式會算） */
  async writeRanges(token, data, { input = 'RAW' } = {}) {
    if (!data.length) return;
    await api(token, `${SHEETS}/${this.id}/values:batchUpdate`, { method: 'POST', body: { valueInputOption: input, data } });
  }

  /** 接在分頁的最下面（不動上面的資料）。rows：二維陣列 */
  async appendRows(token, tab, rows) {
    if (!rows.length) return;
    await api(token, `${SHEETS}/${this.id}/values/${encodeURIComponent(this.tabRange(tab))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', body: { values: rows } });
  }

  /**
   * 讀分頁的第一列（標題）＋最後 n 列（一直往下加的分頁不整份讀，讀的量不會越來越大）。分頁不見了回傳 null。
   * 先問分頁有幾列（格子數，可能比資料多：新的分頁預設 1000 列空的），從最後往前讀一段；那段大多是空的就再往前一段。
   * 數字讀原始值，日期讀成畫面上的文字（不會變成序號）。來源：shopdesk（訂單紀錄）
   *
   * keep：true 時記住這次讀到哪一列，下次只讀之後新加的（每次同步都讀同一個只往下加的分頁時用，例如 shopdesk 的訂單紀錄）。
   *   分頁的列數變少、上次讀到的最後一列變了（有人刪了或改了列）、n 不一樣、或超過 maxAge 毫秒（預設 30 分鐘）就整段重讀；
   *   中間的列被改了要等整段重讀才看得到。記在這個 Spreadsheet 物件上（換表、重新整理頁面就從頭讀）。
   */
  async readTail(token, tab, n, { keep = false, maxAge = 30 * 60 * 1000 } = {}) {
    if (this.titles[tab.sheetId] == null) return null;
    const meta = await api(token, `${SHEETS}/${this.id}?fields=sheets.properties(sheetId,gridProperties.rowCount)`);
    const rowCount = meta.sheets?.find((x) => x.properties.sheetId === tab.sheetId)?.properties.gridProperties?.rowCount ?? 1;
    const opts = 'valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING';
    const batchGet = async (ranges) => (await api(token, `${SHEETS}/${this.id}/values:batchGet?${ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&')}&${opts}`)).valueRanges ?? [];
    const copy = (header, rows) => [[...header], ...rows.map((r) => [...r])]; // 給呼叫的人改也不會動到記住的那份
    const cache = keep ? this.tails[tab.sheetId] : null;
    if (cache && cache.n === n && cache.last >= 2 && rowCount >= cache.rowCount && Date.now() - cache.at < maxAge) {
      // 從上次的最後一列讀起：那列還是一樣，才接得上
      const [h, vr] = await batchGet([this.tabRange(tab, '1:1'), this.tabRange(tab, `${cache.last}:${Math.max(rowCount, cache.last)}`)]);
      const got = vr?.values ?? [];
      if (got.length && JSON.stringify(got[0]) === cache.lastRow) {
        const header = h?.values?.[0] ?? [];
        const rows = [...cache.rows, ...got.slice(1)].slice(-n);
        Object.assign(cache, { rowCount, last: cache.last + got.length - 1, rows, lastRow: JSON.stringify(got.at(-1)) });
        return copy(header, rows);
      }
    }
    let end = rowCount;
    let header = null;
    let rows = [];
    let last = null; // 最後一列資料在第幾列
    for (let tries = 0; tries < 6 && end >= 2; tries++) {
      const start = Math.max(2, end - n + 1);
      const vr = await batchGet([...(header ? [] : [this.tabRange(tab, '1:1')]), this.tabRange(tab, `${start}:${end}`)]);
      if (!header) header = vr[0]?.values?.[0] ?? [];
      const seg = vr.at(-1)?.values ?? [];
      if (last == null && seg.length) last = start + seg.length - 1; // 從下往上讀：第一段有資料的就是最後面
      rows = [...seg, ...rows];
      if (start <= 2 || rows.filter(hasText).length >= n / 2) break;
      end = start - 1;
    }
    if (!header) header = (await this.readRange(token, this.tabRange(tab, '1:1'), opts))[0] ?? []; // 分頁只有一列（標題）
    if (!keep) return [header, ...rows];
    this.tails[tab.sheetId] = { n, at: Date.now(), rowCount, last: last ?? 1, rows, lastRow: JSON.stringify(rows.at(-1) ?? null) };
    return copy(header, rows);
  }

  /** 換掉分頁的第一列（標題），例如外部寫進來的欄位比分頁多時，加在最右邊 */
  async writeHeader(token, tab, header) {
    await api(token, `${SHEETS}/${this.id}/values/${encodeURIComponent(this.tabRange(tab, 'A1'))}?valueInputOption=RAW`, { method: 'PUT', body: { values: [header] } });
  }

  /** Read every synced tab: { table: [row objects] }. 有 SYNC_META_TAB 的話也記下版本號 */
  async readAll(token) {
    const ranges = [...SYNCED_TABLES.map((t) => this.range(t)), ...(this.hasMeta ? [this.metaRange('B1:C1')] : [])];
    const data = await api(token, `${SHEETS}/${this.id}/values:batchGet?${ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&')}&valueRenderOption=UNFORMATTED_VALUE`);
    if (this.hasMeta) [this.rev, this.writeToken] = metaOf(data.valueRanges?.[SYNCED_TABLES.length]);
    const out = {};
    SYNCED_TABLES.forEach((table, i) => {
      const rows = data.valueRanges?.[i]?.values ?? [];
      const headers = (rows[0] ?? []).map((h) => String(h).trim());
      this.headers[table] = headers;
      this.widths[table] = rows.reduce((n, row) => Math.max(n, row.length), 0);
      this.rows[table] = rows.length; // the API drops empty trailing rows: this is the last used row
      const cols = SCHEMA[table].columns;
      const loose = [];
      out[table] = [];
      for (const row of rows.slice(1)) {
        const obj = {};
        let foreign = null;
        row.forEach((c, j) => {
          const h = headers[j];
          if (h && Object.hasOwn(cols, h)) {
            const v = cellToValue(cols[h], h, c);
            if (v !== undefined) obj[h] = v;
          } else if (c !== '' && c != null) (foreign ??= []).push([j, c]);
        });
        // 只看我們的欄位：使用者自己加的欄位有字，不算一列資料（但整頁重寫時照原樣留著，見 loose）
        if (!Object.values(obj).some((v) => v !== '')) { if (foreign) loose.push(foreign); continue; }
        // 使用者自己加的欄位跟著這一列（不用 key 對：沒有 id、重複 id 的列要等 db.js 補好 id 才知道 key）
        if (foreign) obj[EXTRA_CELLS] = foreign;
        out[table].push(obj);
      }
      this.loose[table] = loose;
    });
    return out;
  }

  /** 有沒有人在我們上次 readAll()／writeTables() 之後寫過（沒有 SYNC_META_TAB 就當作沒有） */
  async changedSinceRead(token) {
    if (!this.hasMeta) return false;
    const [rev, tok] = metaOf(await api(token, `${SHEETS}/${this.id}/values/${encodeURIComponent(this.metaRange('B1:C1'))}?valueRenderOption=UNFORMATTED_VALUE`));
    return rev !== this.rev || tok !== this.writeToken;
  }

  /**
   * Rewrite whole tabs: { table: rows }. 多出來的舊列在同一個請求裡寫成空白（不另外清：清的那一步失敗的話，
   * 刪掉的列會回來）；有 SYNC_META_TAB 的話版本號也在同一個請求裡加一。只寫到原本有資料的最後一列（超過表格範圍會被拒絕）。
   */
  async writeTables(token, byTable) {
    const data = [];
    for (const [table, rows] of Object.entries(byTable)) {
      const cols = SCHEMA[table].columns;
      const have = this.headers[table] ?? [];
      const width = Math.max(this.widths[table] ?? 0, have.length);
      const missing = columnsOf(table).filter((c) => !have.includes(c));
      // 缺的欄位加在最右邊：看整張表最寬的那一列，不是只看標題列（使用者可能在沒有標題的欄位寫了東西）
      const headers = missing.length ? [...Array.from({ length: width }, (_, i) => have[i] ?? ''), ...missing] : have;
      const W = Math.max(headers.length, width);
      const line = (r) => {
        const out = new Array(W).fill('');
        headers.forEach((h, j) => { if (h && Object.hasOwn(cols, h)) out[j] = valueToCell(table, h, r[h]); });
        for (const [j, c] of r[EXTRA_CELLS] ?? []) if (!(headers[j] && Object.hasOwn(cols, headers[j]))) out[j] = c;
        return out;
      };
      const keep = (cells) => { const out = new Array(W).fill(''); for (const [j, c] of cells) out[j] = c; return out; };
      const values = [[...headers, ...new Array(W - headers.length).fill('')], ...rows.map(line), ...(this.loose[table] ?? []).map(keep)];
      const used = values.length;
      const old = this.rows[table] ?? 0;
      // 差很多列（一次刪很多）也照樣在同一個請求裡寫空白，不改成寫完再 batchClear：清的那一步失敗的話，
      // 留下的舊尾巴（跟上面的列 id 重複、內容是舊的）下次會被讀回來、補成新的 id，變成多出來的列
      while (values.length < old) values.push(new Array(W).fill(''));
      data.push({ range: this.range(table, 'A1'), values });
      this.headers[table] = headers;
      this.widths[table] = W;
      this.rows[table] = used;
    }
    if (!data.length) return;
    let tok = null;
    if (this.hasMeta) {
      tok = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      data.push({ range: this.metaRange('A1'), values: [['rev', this.rev + 1, tok]] });
    }
    await this.writeRanges(token, data);
    if (tok) { this.rev += 1; this.writeToken = tok; }
  }
}

async function getSheetTitles(token, spreadsheetId) {
  const meta = await api(token, `${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`);
  const titles = {};
  for (const s of meta.sheets) titles[s.properties.sheetId] = s.properties.title;
  return titles;
}

/**
 * Find (or create) the user's spreadsheet. cachedId comes from localStorage and
 * is re-searched when stale. Returns { sheet, created }.
 */
export async function openSpreadsheet(token, { cachedId }) {
  if (cachedId) {
    try {
      const sheet = new Spreadsheet(cachedId, await getSheetTitles(token, cachedId));
      await sheet.ensureTabs(token);
      return { sheet, created: false };
    } catch (e) {
      if (!(e instanceof ApiError) || ![403, 404].includes(e.status) || rateLimited(e) || scopeMissing(e)) throw e;
    }
  }
  let id = await findSpreadsheet(token);
  let created = false;
  if (!id) { id = await createSpreadsheet(token); created = true; }
  const sheet = new Spreadsheet(id, await getSheetTitles(token, id));
  await sheet.ensureTabs(token);
  return { sheet, created };
}

// ---------------------------------------------------------------- SHEET_MODE 'pick'

export class NotOurSheetError extends Error {
  constructor() { super(tr('sheets.notOurs', { app: APP_NAME })); }
}

/**
 * 有這個網站的標記、或至少有一個認得的分頁（靠 sheetId 認）才算是這個網站的表；空的新表也可以（會補上分頁）。
 * sheetId 0 不算：每份試算表的第一個分頁都是 0（bpack、headack 的 records 用 0），只靠它的話任何一份都會被當成自己的
 */
function looksLikeOurs(titles, file) {
  if (file?.marked) return true;
  const ids = Object.keys(titles).map(Number);
  if (ids.some((id) => id !== 0 && KNOWN_IDS.has(id))) return true;
  return ids.length === 1 && /^(Sheet|工作表)\s*1$/i.test(Object.values(titles)[0]); // 剛建立、什麼都沒有的表（i18n-ignore：Google 預設的分頁名稱）
}

/**
 * 打開使用者選的那一份（檢查過是這個網站的表），補上缺的分頁和 APP_PROPERTY 標記（之後 listSpreadsheets 才找得到）。
 * info：listSpreadsheets 的那一筆，有的話少問一次。
 */
export async function openSpreadsheetById(token, id, info = null) {
  const [titles, file] = await Promise.all([getSheetTitles(token, id), info ?? getFileInfo(token, id)]);
  if (!looksLikeOurs(titles, file)) throw new NotOurSheetError();
  const sheet = new Spreadsheet(id, titles, file);
  await sheet.ensureTabs(token);
  if (!file.marked) { // 用檔案選擇器選的別份：補上標記，之後清單才找得到（別人的表可能沒權限改，沒關係）
    await api(token, `${DRIVE}/${id}?supportsAllDrives=true`, { method: 'PATCH', body: { appProperties: { [APP_PROPERTY.key]: APP_PROPERTY.value } } }).catch(() => {});
  }
  return sheet;
}

/** 建立一份新的空表 */
export async function newSpreadsheet(token) {
  return openSpreadsheetById(token, await createSpreadsheet(token));
}
