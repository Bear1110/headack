// 測試用：記憶體裡的假 Google Sheets／Drive API（只做 js/cloud/sheets.js 用到的部分），裝成 globalThis.fetch。
// 跟真的一樣：讀的時候拿掉結尾空白的格子和列、appProperties 搜尋、分頁靠 sheetId 找。只用假資料。

const colIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function parseA1(a1) {
  if (!a1) return { r0: 0, c0: 0, r1: Infinity, c1: Infinity };
  const [a, b] = a1.split(':');
  const cell = (s) => { const m = s.match(/^([A-Z]*)(\d*)$/); return { c: m[1] ? colIndex(m[1]) : null, r: m[2] ? Number(m[2]) - 1 : null }; };
  const p = cell(a);
  const q = b ? cell(b) : null;
  return {
    r0: p.r ?? 0, c0: p.c ?? 0,
    r1: q ? (q.r ?? Infinity) : (p.c == null ? p.r : Infinity),
    c1: q ? (q.c ?? Infinity) : (p.c == null ? Infinity : Infinity),
  };
}

const trimRows = (rows) => {
  const out = rows.map((r) => { const x = [...r]; while (x.length && (x.at(-1) === '' || x.at(-1) == null)) x.pop(); return x; });
  while (out.length && !out.at(-1).length) out.pop();
  return out;
};

export function fakeGoogle({ email = 'tester@example.com' } = {}) {
  const files = new Map();
  const requests = [];
  const failures = [];
  let nextId = 1;
  const g = {
    email, files, requests,
    /** 放一份現成的試算表：{ id?, name, appProperties, sheets: [{ sheetId, title, rows, hidden }] } */
    addFile({ id = `file${nextId++}`, name = '試算表', appProperties = {}, sheets = [] }) {
      files.set(id, { id, name, appProperties: { ...appProperties }, sheets: new Map(sheets.map((s) => [s.sheetId, { title: s.title, hidden: !!s.hidden, rows: (s.rows ?? []).map((r) => [...r]) }])) });
      return id;
    },
    /** 某份試算表某個分頁現在的內容（拿掉結尾的空白） */
    tab(id, sheetId) { return trimRows(files.get(id).sheets.get(sheetId).rows); },
    titles(id) { return Object.fromEntries([...files.get(id).sheets].map(([k, v]) => [k, v.title])); },
    /** 下一個符合 match(method, url) 的請求回傳錯誤（status、Google 的 error 物件） */
    failNext(match, status, error = {}) { failures.push({ match, status, error }); },
    /** 每個請求之前呼叫（測試用來模擬別台在中間寫入） */
    before: null,
    fetch: async (url, { method = 'GET', body } = {}) => {
      requests.push([method, url]);
      await g.before?.(method, url);
      const i = failures.findIndex((f) => f.match(method, url));
      if (i >= 0) {
        const [f] = failures.splice(i, 1);
        return { ok: false, status: f.status, statusText: 'error', json: async () => ({ error: { message: f.error.message ?? 'error', ...f.error } }) };
      }
      try {
        const out = handle(method, new URL(url), body ? JSON.parse(body) : null);
        return { ok: true, status: 200, json: async () => out };
      } catch (e) {
        return { ok: false, status: e.status ?? 400, statusText: 'error', json: async () => ({ error: { message: e.message } }) };
      }
    },
  };

  const fail = (status, message) => Object.assign(new Error(message), { status });
  const fileOf = (id) => files.get(id) ?? (() => { throw fail(404, 'Requested entity was not found.'); })();
  function sheetOf(file, range) {
    const m = range.match(/^'((?:[^']|'')*)'(?:!(.*))?$/);
    if (!m) throw fail(400, `bad range ${range}`);
    const title = m[1].replace(/''/g, "'");
    const sheet = [...file.sheets.values()].find((s) => s.title === title);
    if (!sheet) throw fail(400, `Unable to parse range: ${range}`);
    return { sheet, rect: parseA1(m[2] ?? '') };
  }
  function read(sheet, { r0, c0, r1, c1 }) {
    const rows = [];
    for (let r = r0; r <= Math.min(r1, sheet.rows.length - 1); r++) rows.push((sheet.rows[r] ?? []).slice(c0, c1 === Infinity ? undefined : c1 + 1));
    return trimRows(rows);
  }
  function write(sheet, { r0, c0 }, values) {
    values.forEach((row, i) => {
      const target = (sheet.rows[r0 + i] ??= []);
      row.forEach((v, j) => { while (target.length < c0 + j) target.push(''); target[c0 + j] = v; });
    });
    for (let r = 0; r < sheet.rows.length; r++) sheet.rows[r] ??= [];
  }
  const cellValue = (c) => c?.userEnteredValue?.stringValue ?? c?.userEnteredValue?.numberValue ?? '';

  function handle(method, url, body) {
    if (url.host === 'www.googleapis.com' && url.pathname === '/oauth2/v3/userinfo') return { email: g.email };
    if (url.host === 'www.googleapis.com' && url.pathname.startsWith('/drive/v3/files')) {
      const id = decodeURIComponent(url.pathname.split('/')[4] ?? '');
      const info = (f) => ({ id: f.id, name: f.name, modifiedTime: '2026-01-01T00:00:00Z', ownedByMe: true, owners: [{ displayName: '測試' }], appProperties: f.appProperties });
      if (!id) {
        const m = (url.searchParams.get('q') ?? '').match(/key='([^']*)' and value='([^']*)'/);
        return { files: [...files.values()].filter((f) => f.appProperties[m[1]] === m[2]).reverse().map(info) };
      }
      const f = fileOf(id);
      if (method === 'PATCH') Object.assign(f.appProperties, body.appProperties ?? {});
      return info(f);
    }
    const parts = url.pathname.replace('/v4/spreadsheets', '').split('/').filter(Boolean);
    if (!parts.length && method === 'POST') { // 建立
      const id = `file${nextId++}`;
      const sheets = (body.sheets?.length ? body.sheets : [{ properties: { sheetId: 0, title: 'Sheet1' } }]).map((s) => {
        const rows = [];
        for (const d of s.data ?? []) (d.rowData ?? []).forEach((r, i) => { rows[(d.startRow ?? 0) + i] = r.values.map(cellValue); });
        return { sheetId: s.properties.sheetId, title: s.properties.title, hidden: !!s.properties.hidden, rows };
      });
      g.addFile({ id, name: body.properties?.title, sheets });
      files.get(id).properties = body.properties;
      return { spreadsheetId: id };
    }
    const [head, sub, rangePart] = parts;
    if (head.endsWith(':batchUpdate')) { // 分頁的增刪
      const f = fileOf(head.split(':')[0]);
      const replies = [];
      for (const r of body.requests) {
        replies.push(r.addSheet ? { addSheet: { properties: { index: 0, sheetType: 'GRID', ...r.addSheet.properties } } } : {}); // 跟真的一樣回新分頁的屬性
        if (r.addSheet) {
          const p = r.addSheet.properties;
          if (f.sheets.has(p.sheetId)) throw fail(400, `sheetId ${p.sheetId} already exists`);
          f.sheets.set(p.sheetId, { title: p.title, hidden: !!p.hidden, rows: [] });
        } else if (r.updateCells) {
          const s = f.sheets.get(r.updateCells.start.sheetId);
          write(s, { r0: r.updateCells.start.rowIndex, c0: r.updateCells.start.columnIndex }, r.updateCells.rows.map((x) => x.values.map(cellValue)));
        } else if (r.deleteDimension) {
          const d = r.deleteDimension.range;
          f.sheets.get(d.sheetId).rows.splice(d.startIndex, d.endIndex - d.startIndex);
        }
      }
      return { spreadsheetId: f.id, replies };
    }
    const f = fileOf(head);
    if (!sub) { // 讀分頁清單
      return { sheets: [...f.sheets].map(([sheetId, s]) => ({ properties: { sheetId, title: s.title, gridProperties: { rowCount: Math.max(1000, s.rows.length) } } })) };
    }
    if (sub === 'values:batchGet') {
      return { valueRanges: url.searchParams.getAll('ranges').map((r) => { const { sheet, rect } = sheetOf(f, r); return { range: r, values: read(sheet, rect) }; }) };
    }
    if (sub === 'values:batchUpdate') {
      for (const d of body.data) { const { sheet, rect } = sheetOf(f, d.range); write(sheet, rect, d.values); }
      return {};
    }
    if (sub === 'values:batchClear') {
      for (const r of body.ranges) {
        const { sheet, rect } = sheetOf(f, r);
        for (let i = rect.r0; i <= Math.min(rect.r1, sheet.rows.length - 1); i++) sheet.rows[i] = (sheet.rows[i] ?? []).map((v, j) => (j >= rect.c0 && j <= rect.c1 ? '' : v));
      }
      return {};
    }
    if (sub === 'values') {
      const [rangeEnc, action] = rangePart.split(':');
      const { sheet, rect } = sheetOf(f, decodeURIComponent(rangeEnc));
      if (action === 'append') {
        let last = trimRows(sheet.rows).length;
        for (const row of body.values) write(sheet, { r0: last++, c0: 0 }, [row]);
        return {};
      }
      if (action === 'clear') {
        for (let i = rect.r0; i < sheet.rows.length; i++) sheet.rows[i] = [];
        return {};
      }
      if (method === 'PUT') { write(sheet, rect, body.values); return {}; }
      return { values: read(sheet, rect) };
    }
    throw fail(400, `fake: unknown ${method} ${url}`);
  }
  return g;
}
