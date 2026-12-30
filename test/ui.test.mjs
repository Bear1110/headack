// UI 規則（docs/ui-guidelines.md），檢查 index.html 和 js/ 底下每個檔案組出來的 HTML。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const FILES = ['index.html', ...readdirSync(new URL('js/', root), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];
const sources = FILES.map((f) => [f, readFileSync(new URL(f, root), 'utf8')]);
const STYLES = readdirSync(new URL('css/', root), { recursive: true }).filter((f) => f.endsWith('.css')).map((f) => [`css/${f}`, readFileSync(new URL(`css/${f}`, root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ''))]); // 註解拿掉、行號不變
const lineOf = (src, i) => src.slice(0, i).split('\n').length;
/** 拿掉 ${…}（裡面可以有大括號，例如 ${tabs(m, { runs: true })}） */
const withoutExpr = (s) => {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '$' || s[i + 1] !== '{') { out += s[i]; continue; }
    let depth = 0;
    for (i++; i < s.length; i++) if (s[i] === '{') depth++; else if (s[i] === '}' && --depth === 0) break;
  }
  return out;
};

test('UI：卡片標題列只放標題（含 card-meta）和控制項，不放說明文字', () => {
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/class="card-header">([\s\S]*?)<\/div>\s*\n/g)) {
      const rest = m[1].replace(/<h3[\s\S]*?<\/h3>/, '');
      const own = rest.replace(/<(button|select|label|a)\b[\s\S]*?<\/\1>/g, '')
        .replace(/<span class="legend-item">[\s\S]*?<\/span>[^<]*<\/span>/g, ''); // 圖例（色點＋名稱）算控制項
      const text = own.match(/<small\b|<p\b/) || withoutExpr(own.replace(/<[^>]+>/g, '')).trim();
      assert.ok(!text, `${file}:${lineOf(src, m.index)} 標題列有標題以外的文字：${String(text).slice(0, 40)}`);
    }
  }
});

test('UI：少數固定選項的下拉改成一排按鈕（data-segmented）', () => {
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
      const options = (m[2].match(/<option\b/g) || []).length;
      if (!options || options > 5 || /data-(segmented|keep-select)\b/.test(m[1])) continue;
      assert.fail(`${file}:${lineOf(src, m.index)} <select> 只有 ${options} 個選項：加 data-segmented（真的要下拉就加 data-keep-select）`);
    }
  }
});

test('UI：彈出視窗用原生 <dialog>（Esc 關閉、焦點留在裡面、背景不能操作）', () => {
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/<(\w+)\b[^>]*class="[^"]*\bmodal-overlay\b/g)) {
      assert.equal(m[1], 'dialog', `${file}:${lineOf(src, m.index)} modal-overlay 用在 <${m[1]}>：改用 <dialog class="modal-overlay">`);
    }
  }
});

test('UI：不用瀏覽器的 confirm／alert／prompt（樣式對不上、手機上很突兀、會擋住整個頁面）：改用 confirmModal／confirmOver／confirmTyped／toast', () => {
  const NAMES = ['confirm', 'alert', 'prompt'];
  for (const [file, raw] of sources) {
    if (!file.startsWith('js/') || file.startsWith('js/vendor/')) continue;
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).split('\n')
      .map((l) => l.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''").replace(/(^|\s)\/\/.*$/, '$1')).join('\n'); // 註解、'…' "…" 字串拿掉，行號不變
    for (const m of src.matchAll(/\b(?:window|globalThis|self)\.(confirm|alert|prompt)\(/g)) {
      assert.fail(`${file}:${lineOf(src, m.index)} 用了瀏覽器的 ${m[1]}()`);
    }
    // 直接寫 confirm(…)：檔案裡自己定義了同名的函式（例如給 AI 的 prompt()）就不是瀏覽器的
    for (const name of NAMES) {
      const own = [`function\\s+${name}\\b`, `(const|let|var)\\s+${name}\\b`, `import\\s*\\{[^}]*\\b${name}\\b`, `^\\s*(async\\s+)?${name}\\s*\\([^)]*\\)\\s*\\{`]
        .some((re) => new RegExp(re, 'm').test(src));
      if (own) continue;
      for (const m of src.matchAll(new RegExp(`(?<![\\w.$#-])${name}\\(`, 'g'))) {
        assert.fail(`${file}:${lineOf(src, m.index)} 用了瀏覽器的 ${name}()`);
      }
    }
  }
});

test('UI：說明行用 form-hint（＋card-hint／chart-note），不用 inline style 或自創 *-hint', () => {
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/class="([^"]*\bform-hint\b[^"]*)"\s+style=/g)) {
      assert.fail(`${file}:${lineOf(src, m.index)} form-hint 加了 inline style：用 card-hint 或 chart-note`);
    }
    for (const m of src.matchAll(/class="[^"]*\b([\w-]+-hint)\b/g)) {
      assert.ok(['form-hint', 'card-hint'].includes(m[1]), `${file}:${lineOf(src, m.index)} 自創的說明 class：${m[1]}`);
    }
  }
});

test('UI：CSP 不允許 inline script，不能用 onclick= 這類屬性', () => {
  for (const [file, src] of sources) {
    const m = src.match(/<[^>]+\son(click|change|input|submit|load)=/);
    assert.ok(!m, `${file}:${m && lineOf(src, m.index)} 用了 on${m?.[1]}=：改用 data-action（app.js 的 ACTIONS）`);
  }
});

test('UI：按鈕都寫 type（表單裡沒寫 type 的按鈕會送出表單）', () => {
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/<button\b(?![^>]*\btype=)[^>]*>/g)) {
      assert.fail(`${file}:${lineOf(src, m.index)} <button> 沒寫 type`);
    }
  }
});

/** 從 at 之後第一個 => { 起，到對應的 } 為止（數大括號）；寫成函式名稱（onsubmit = save）或找不到就是 null */
function handlerBody(src, at) {
  const open = src.indexOf('{', at);
  const arrow = src.indexOf('=>', at);
  if (arrow < 0 || open < 0 || src.slice(at, open).includes('\n') || arrow > open) return null;
  for (let i = open, depth = 0; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(at, i + 1);
  }
  return null;
}

test('UI：表單送出都經過 guardSubmit（連點儲存、Enter 兩次只存一次）', () => {
  // 不存東西的表單（搜尋）在那一行註明「不存東西」；只寫 e.preventDefault() 的不用
  for (const [file, src] of sources.filter(([f]) => f.startsWith('js/'))) {
    for (const m of src.matchAll(/\.onsubmit\s*=|addEventListener\(\s*['"]submit['"]/g)) {
      const line = src.slice(m.index, src.indexOf('\n', m.index));
      if (/=>\s*e\.preventDefault\(\);?\s*$/.test(line) || line.includes('不存東西')) continue;
      const body = handlerBody(src, m.index);
      assert.ok(body?.includes('guardSubmit('), `${file}:${lineOf(src, m.index)} 表單送出沒經過 guardSubmit（ui.js）；不存東西的在那一行註明「不存東西」`);
    }
  }
});

test('UI：亮的主色只給小東西，大面積用沉穩的（--accent-fill 實心、--accent-tint 主要按鈕；來源：finance-watcher）', () => {
  // 深色主題上一大塊亮藍很刺眼；亮色主題的網站這兩個 token 預設就等於 --accent，照樣寫 var(--accent-fill)
  const BIG = /(background(?:-color)?|accent-color)\s*:\s*var\(--accent(?:-hover)?\)/g;
  for (const [file, src] of [...STYLES, ...sources]) {
    for (const m of src.matchAll(BIG)) assert.fail(`${file}:${lineOf(src, m.index)} ${m[0]}：實心塊用 var(--accent-fill)（字用 --on-accent-fill），主要按鈕用 .btn-primary`);
  }
});

test('UI：表格標明手機怎麼顯示：清單（.m-list，每列一塊）或要左右對照的矩陣（.scroll-grid，左右滑）', () => {
  // 手機上左右滑的表格很難讀（docs/ui-guidelines.md、ux-review.md「手機用一欄卡片」）；來源：finance-watcher。
  // 列印的單據（printDoc，只印在紙上）寫 class="print-table"
  for (const [file, src] of sources) {
    for (const m of src.matchAll(/<table\b([^>]*)>/g)) {
      if (/\b(m-list|scroll-grid|print-table)\b/.test(m[1])) continue;
      assert.fail(`${file}:${lineOf(src, m.index)} <table> 沒寫 class="m-list"（表頭用 data-m 決定手機上放哪）、"scroll-grid"（矩陣，手機左右滑）或 "print-table"（列印的單據）`);
    }
  }
});

// ---------------------------------------------------------------- formModal 的行為（不開瀏覽器：用最小的假 DOM 載入 ui.js）

test('changedFields：打開表單後改過的欄位（值當字串比，null 跟空字串一樣）', async () => {
  const { changedFields } = await import('../js/fields.js');
  const initial = { name: '紅色', qty: 3, note: null, done: 0 };
  assert.deepEqual(changedFields(initial, { name: '紅色', qty: 3, note: '', done: 0 }), {}, '沒改');
  assert.deepEqual(changedFields(initial, { name: '藍色', qty: 3, note: '', done: 1 }), { name: '藍色', done: 1 });
  assert.deepEqual(changedFields(initial, { name: '紅色', qty: '3', note: '' }), {}, '3 和 "3" 一樣');
  assert.deepEqual(changedFields(initial, { name: '紅色', extra: '' }), { extra: '' }, '打開時沒有的欄位算改過');
  assert.deepEqual(changedFields(null, { name: 'a' }), { name: 'a' }, '新增：全部都算');
});

/** 假的 <dialog>：只有關閉視窗、確認會用到的部分 */
class FakeDialog extends EventTarget {
  open = false;
  returnValue = '';
  dataset = {};
  innerHTML = '';
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.dispatchEvent(new Event('close')); }
  querySelector() { return { focus() {} }; }
}
let uiDom = null;
async function loadUI() {
  if (uiDom) return uiDom;
  const els = { modal: new FakeDialog(), confirm: new FakeDialog(), 'toast-container': {} };
  globalThis.document = { getElementById: (id) => els[id] ?? null, addEventListener() {}, body: { appendChild() {} } };
  globalThis.HTMLSelectElement = class { get value() { return ''; } set value(v) {} };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn);
  uiDom = { ui: await import('../js/ui.js'), ...els };
  return uiDom;
}
const tick = () => new Promise((r) => setTimeout(r));

test('關閉視窗：沒填東西直接關；填了東西點外面、按 Esc 先疊一個確認（✕、取消在瀏覽器裡點過），按「繼續編輯」不關、按「放棄」才關', async () => {
  const { ui, modal, confirm } = await loadUI();
  const answer = async (v) => { await tick(); assert.ok(confirm.open, '應該先問'); confirm.returnValue = v; confirm.close(); await tick(); };

  modal.showModal();
  ui.guardClose(() => false);
  modal.dispatchEvent(new Event('click')); // 點外面（暗色區域就是 dialog 本身）
  await tick();
  assert.ok(!confirm.open && !modal.open, '沒填東西：直接關');

  modal.showModal();
  ui.guardClose(() => true);
  modal.dispatchEvent(new Event('click'));
  await answer('cancel');
  assert.ok(modal.open, '按「繼續編輯」（或 Esc、點外面）：視窗留著');

  const esc = new Event('cancel', { cancelable: true });
  modal.dispatchEvent(esc);
  assert.ok(esc.defaultPrevented, 'Esc：先攔下來，不讓瀏覽器直接關');
  await answer('ok');
  assert.ok(!modal.open, '按「放棄」：關掉');

  // 瀏覽器不讓攔的 Esc（cancelable: false）：關掉後馬上打開再問
  modal.showModal();
  ui.guardClose(() => true);
  modal.dispatchEvent(new Event('cancel'));
  modal.close(); // 瀏覽器照樣關掉
  assert.ok(modal.open, '又打開了，填的東西還在');
  await answer('cancel');
  assert.ok(modal.open);
  ui.closeModal();

  modal.showModal();
  ui.guardClose(() => true);
  ui.closeModal();
  assert.ok(!modal.open && !confirm.open, 'closeModal()（存好之後）不問');
  modal.showModal();
  assert.equal(await ui.dismissModal(), true, '關掉後 guard 就取消了，下一個視窗沒填東西不問');
});

test('confirmOver：回傳按了哪個；上一個還開著又問一次，上一個當作取消', async () => {
  const { ui, confirm } = await loadUI();
  const first = ui.confirmOver({ title: 'A', confirm: '好' });
  assert.ok(confirm.open);
  const second = ui.confirmOver({ title: 'B', confirm: '好', danger: true });
  assert.equal(await first, false, '被下一個蓋掉的當作取消');
  confirm.returnValue = 'ok';
  confirm.close();
  assert.equal(await second, true);
  const third = ui.confirmOver({ title: 'C' });
  confirm.dispatchEvent(new Event('click')); // 點外面
  assert.equal(await third, false, 'Esc、點外面＝取消');
});

/** 假的 #toast-container：shown 是顯示中的訊息，每則的 kids 是裡面的字和按鈕（按鈕可以 click()） */
function fakeToasts(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const container = uiDom['toast-container'];
  const shown = [];
  Object.assign(container, { get children() { return shown; }, appendChild: (el) => shown.push(el), querySelectorAll: () => [] });
  const el = () => {
    const classes = new Set();
    const on = {};
    return { style: {}, kids: [], classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) }, appendChild(k) { this.kids.push(k); },
      addEventListener: (type, fn) => { on[type] = fn; }, click: () => on.click?.(), remove() { const i = shown.indexOf(this); if (i >= 0) shown.splice(i, 1); } };
  };
  const prev = document.createElement;
  document.createElement = el;
  t.after(() => { document.createElement = prev; });
  return { shown, text: (x) => x.kids[0].textContent, button: (x) => x.kids.find((k) => k.type === 'button') };
}

test('toast：沒有按鈕的訊息也照 timeout 停留（存不進去的錯誤要停久一點）；沒給 timeout 是 3 秒', async (t) => {
  const { ui } = await loadUI();
  const { shown } = fakeToasts(t);
  ui.toast('存不進去', 'error', { timeout: 8000 });
  assert.equal(shown[0].className, 'toast toast-error');
  t.mock.timers.tick(3000);
  assert.equal(shown.length, 1, '3 秒後還在');
  t.mock.timers.tick(5000);
  assert.equal(shown.length, 0, '8 秒後收掉');
  ui.toast('好了');
  t.mock.timers.tick(3000);
  assert.equal(shown.length, 0);
});

test('toastUndo：沒有 undo（recordChanges 什麼都沒改）只顯示訊息；有的話帶「復原」，按了跑 undo、重畫、可以再說「已復原」', async (t) => {
  const { ui } = await loadUI();
  const { tr } = await import('../js/strings.js');
  const { shown, text, button } = fakeToasts(t);
  ui.toastUndo('已刪除', null);
  assert.equal(shown.length, 1);
  assert.equal(button(shown[0]), undefined, '沒得復原：沒有按鈕');
  assert.equal(shown[0].className, 'toast toast-info');

  const calls = [];
  ui.toastUndo('已刪除「A」', async () => { calls.push('undo'); }, { render: () => calls.push('render'), done: true });
  const x = shown.at(-1);
  assert.equal(text(x), '已刪除「A」');
  assert.equal(button(x).textContent, tr('ui.undo'));
  button(x).click();
  await new Promise((r) => setImmediate(r)); // setTimeout 換成假的了：用 setImmediate 等 undo 跑完
  assert.deepEqual(calls, ['undo', 'render'], '先復原再重畫');
  assert.ok(!shown.includes(x), '按了就收起來');
  assert.equal(text(shown.at(-1)), tr('ui.undone'));

  ui.toastUndo('已改', () => calls.push('undo2'));
  const before = shown.length;
  button(shown.at(-1)).click();
  await new Promise((r) => setImmediate(r));
  assert.equal(shown.length, before - 1, '沒給 done：不再多一則');
  t.mock.timers.tick(10000);
});

test('initDataToasts：存不進去、同步修好試算表上的問題，用共用的字提示（網站不用各寫一份）', async (t) => {
  const { ui } = await loadUI();
  const { tr } = await import('../js/strings.js');
  const { shown, text } = fakeToasts(t);
  let saveError;
  let status;
  let issues = [];
  const db = { onSaveError: (fn) => { saveError = fn; } };
  const sync = { onStatus: (fn) => { status = fn; fn(); }, takeIssues: () => { const out = issues; issues = []; return out; } };
  ui.initDataToasts({ db, sync });
  assert.equal(shown.length, 0, '一開始沒事不提示');
  saveError(new Error('QuotaExceededError'));
  assert.equal(text(shown[0]), tr('ui.storageFull'));
  assert.equal(shown[0].className, 'toast toast-error');
  saveError(null);
  assert.equal(shown.length, 1, '又存得進去（null）不再多一則');

  issues = ['a', 'b', 'c', 'd'];
  status();
  const sep = tr('sync.fixedSep');
  assert.equal(text(shown.at(-1)), tr('sync.fixed', { n: 4, list: `a${sep}b${sep}c…` }), '列前三個');
  status();
  assert.equal(shown.length, 2, '拿過就清掉，不重複提示');
  t.mock.timers.tick(30000);
});

test('initListTables：表頭每張表只讀一次，換列時只貼新加的列（不重貼整張表）', async () => {
  await loadUI();
  let observer;
  globalThis.MutationObserver = class { constructor(fn) { observer = fn; } observe() {} };
  let headReads = 0;
  const th = (text, m) => ({ dataset: m ? { m } : {}, get textContent() { headReads++; return text; } });
  const ths = [th('名稱', 'top'), th('數量ⓘ', 'end')];
  const row = (parent) => ({ nodeType: 1, nodeName: 'TR', parentNode: { nodeName: parent }, cells: [{ colSpan: 1, dataset: {} }, { colSpan: 1, dataset: {} }], closest: () => table });
  let rowScans = 0;
  const first = row('TBODY');
  const table = { tHead: { rows: [{ cells: ths }] }, matches: (sel) => sel === '.m-list', querySelectorAll: () => { rowScans++; return [first]; } };
  const root = { querySelectorAll: () => [table] };
  const { initListTables } = await import('../js/ui.js');
  initListTables(root);
  assert.deepEqual(first.cells.map((c) => c.dataset), [{ label: '名稱', m: 'top' }, { label: '數量', m: 'end' }]);
  const added = [row('TBODY'), row('TBODY')];
  observer([{ addedNodes: [...added, { nodeType: 3 }] }]); // tbody.innerHTML = …（中間夾著空白文字）
  assert.equal(added[1].cells[1].dataset.label, '數量');
  assert.equal(rowScans, 1, '沒有重貼整張表');
  assert.equal(headReads, 2, '表頭只讀一次');
  delete globalThis.MutationObserver;
});

test('armTwice：第一次按變成「再按一次刪除」（紅色實心），幾秒沒按自己還原', async (t) => {
  const { ui } = await loadUI();
  const { tr } = await import('../js/strings.js'); // 網站有翻譯（config.t）時字不是中文
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const classes = new Set();
  const btn = { textContent: '刪除', classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
  let disarmed = 0;
  const x = ui.armTwice(btn, { onDisarm: () => disarmed++ });
  assert.equal(x.armed(), false);
  x.arm();
  assert.ok(x.armed() && classes.has('btn-danger-solid'));
  assert.equal(btn.textContent, tr('ui.deleteAgain'));
  t.mock.timers.tick(ui.ARM_MS - 1);
  assert.ok(x.armed(), '時間還沒到');
  t.mock.timers.tick(1);
  assert.ok(!x.armed(), '時間到還原');
  assert.equal(btn.textContent, '刪除');
  assert.equal(disarmed, 1);
  x.disarm();
  assert.equal(disarmed, 1, '已經還原的不再呼叫 onDisarm');
});

test('numMode：整數 step 跳數字鍵盤（沒有小數點），其他跳有小數點的', async () => {
  const { ui } = await loadUI();
  assert.equal(ui.numMode('1'), 'numeric');
  assert.equal(ui.numMode(100), 'numeric');
  assert.equal(ui.numMode('0.01'), 'decimal');
  assert.equal(ui.numMode('any'), 'decimal');
  assert.equal(ui.numMode(undefined), 'decimal');
});

/** 寫在 index.html 裡的視窗（openDialog）：FakeDialog 加上 .modal 盒子、沒有表單 */
class PageDialog extends FakeDialog {
  box = { classList: { toggle() {} }, querySelectorAll: () => [], focus() {} };
  querySelector(sel) { return sel === '.modal' ? this.box : null; }
  querySelectorAll() { return []; }
}

test('openDialog：寫在頁面裡的視窗，沒改東西直接關；有改（dirty）點外面、Esc、✕ 先問，closeDialog 不問', async () => {
  const { ui, confirm } = await loadUI();
  const answer = async (v) => { await tick(); assert.ok(confirm.open, '應該先問'); confirm.returnValue = v; confirm.close(); await tick(); };
  const d = new PageDialog();
  let changed = false;

  ui.openDialog(d, { dirty: () => changed });
  assert.ok(d.open);
  d.dispatchEvent(new Event('click')); // 點外面（暗色區域就是 dialog 本身）
  await tick();
  assert.ok(!d.open && !confirm.open, '沒改：直接關');

  ui.openDialog(d, { dirty: () => changed });
  changed = true;
  const esc = new Event('cancel', { cancelable: true });
  d.dispatchEvent(esc);
  assert.ok(esc.defaultPrevented, 'Esc：先攔下來');
  await answer('cancel');
  assert.ok(d.open, '繼續編輯：留著');
  const close = new Event('click');
  Object.defineProperty(close, 'target', { value: { closest: (sel) => (sel === '[data-action="close-modal"]' ? {} : null) } });
  d.dispatchEvent(close); // ✕／取消
  await answer('ok');
  assert.ok(!d.open, '放棄：關掉');

  ui.openDialog(d, { dirty: () => true });
  ui.closeDialog(d);
  assert.ok(!d.open && !confirm.open, 'closeDialog（存好之後）不問');
  ui.openDialog(d, { dirty: () => false });
  assert.equal(await ui.dismissDialog(d), true);
});

test('onRowOpen：點列打開它的 data-<key>，列裡的按鈕、連結、data-action 不算；標 e.rowOpened', async () => {
  const { ui } = await loadUI();
  const on = {};
  const box = { addEventListener: (type, fn) => { on[type] = fn; } };
  const opened = [];
  ui.onRowOpen(box, (k) => opened.push(k), 'symbol');
  const row = { dataset: { symbol: '2330' }, contains: () => true };
  const cell = { closest: (sel) => (sel === '[data-symbol]' ? row : null) };
  const e = { target: cell };
  on.click(e);
  assert.deepEqual(opened, ['2330']);
  assert.ok(e.rowOpened, '標記給 initTapTips：不在打開的東西上跳說明');
  const button = { closest: (sel) => (sel === '[data-symbol]' ? row : {}) }; // 列裡的按鈕（或有 data-action 的）
  on.click({ target: button });
  assert.deepEqual(opened, ['2330'], '列裡的按鈕做自己的事');
});

/** 假的元素：ListSelect 用到的 class、dataset、事件、querySelector */
class FakeEl {
  constructor({ dataset = {}, find = {} } = {}) {
    const cls = new Set();
    this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on = !cls.has(c)) => { if (on) cls.add(c); else cls.delete(c); return on; } };
    Object.assign(this, { dataset, find, on: [], textContent: '', innerHTML: '', disabled: false, checked: false, indeterminate: false });
  }
  addEventListener(type, fn, opts) { this.on.push({ type, fn, capture: !!opts?.capture }); }
  /** 照瀏覽器的順序：先 capture，被 stopPropagation 就不往下 */
  fire(type, e = {}) {
    let stopped = false;
    const ev = { stopPropagation: () => { stopped = true; }, preventDefault() {}, ...e };
    for (const h of [...this.on.filter((x) => x.capture), ...this.on.filter((x) => !x.capture)]) if (h.type === type && !stopped) h.fn(ev);
    return ev;
  }
  querySelector(sel) { return this.find[sel] ?? null; }
  querySelectorAll(sel) { return this.find[sel] ?? []; }
  setAttribute() {}
  removeAttribute() {}
}

test('ListSelect：平常點一列打開；選取中點一列是勾選，只算還列著的，刪完離開選取', async () => {
  const { ui } = await loadUI();
  const { tr } = await import('../js/strings.js'); // 網站有翻譯（config.t）時字不是中文
  const rows = ['1', '2', '3'].map((id) => new FakeEl({ dataset: { sel: id } }));
  const [btn, label, all, count] = [new FakeEl(), new FakeEl(), new FakeEl(), new FakeEl()];
  const del = new FakeEl({ find: { ':scope > .i': {} } }); // 不加轉圈（假元素沒有 prepend）
  const card = new FakeEl({ find: { '.select-bar': new FakeEl(), '.select-btn': btn, '.select-btn-label': label, '.select-all': all, '.select-shown': count, '.select-delete': del, '[data-sel]': rows } });
  const opened = [];
  let renders = 0;
  let answer = false;
  const removed = [];
  const sel = new ui.ListSelect(card, { render: () => renders++, open: (id) => opened.push(id), remove: async (picked) => { removed.push(picked.map((r) => r.id)); return answer; } });
  const tap = (row) => card.fire('click', { target: { closest: (s) => (s === '[data-sel]' ? row : null) } });

  assert.ok(card.classList.contains('select-scope') && !sel.on);
  assert.equal(label.textContent, tr('ui.selectStart'));
  sel.list([{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.equal(count.textContent, tr('ui.selectAll', { n: 3 }));
  assert.ok(del.disabled);
  tap(rows[1]);
  assert.deepEqual(opened, ['2'], '平常點一列是打開');

  btn.fire('click');
  assert.ok(sel.on && card.classList.contains('selecting'));
  assert.equal(label.textContent, tr('ui.selectDone'));
  assert.ok(btn.classList.contains('btn-primary') && !btn.classList.contains('btn-danger'));
  assert.equal(renders, 1);
  assert.equal(sel.rowTitle('點一下編輯'), tr('ui.selectPick'));
  tap(rows[1]);
  assert.deepEqual(opened, ['2'], '選取中點一列不打開');
  assert.equal(sel.rowClass(2), ' selected');
  assert.equal(del.textContent, tr('ui.selectDeleteN', { n: 1 }));
  assert.ok(!del.disabled && all.indeterminate && !all.checked);

  sel.list([{ id: 1 }, { id: 3 }]); // 換了篩選：勾了但沒列出來的不算
  assert.equal(del.textContent, tr('ui.selectDeleteNone'));
  assert.ok(del.disabled);

  sel.list([{ id: 1 }, { id: 2 }, { id: 3 }]);
  all.checked = true;
  all.fire('change');
  assert.equal(del.textContent, tr('ui.selectDeleteN', { n: 3 }));
  assert.ok(all.checked && !all.indeterminate);

  del.fire('click'); // remove 回傳 false：取消，還在選取
  await tick();
  assert.deepEqual(removed, [[1, 2, 3]]);
  assert.ok(sel.on);
  answer = true;
  del.fire('click');
  await tick();
  assert.ok(!sel.on, '刪完離開選取');
  assert.equal(label.textContent, tr('ui.selectStart'));
  assert.equal(sel.rowClass(2), '');
});

test('initTapTips：點有 title 的東西顯示說明，data-tip-href 多一個「看來源」；控制項、data-action、打開列的那一下不跳', async () => {
  await loadUI();
  const { tr } = await import('../js/strings.js');
  const handlers = {};
  const made = [];
  const el = (props = {}) => ({ style: {}, dataset: {}, setAttribute() {}, append(...x) { this.kids.push(...x); }, kids: [], contains: () => false,
    matches: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }), ...props });
  const saved = { createElement: document.createElement, addEventListener: document.addEventListener, appendChild: document.body.appendChild, win: globalThis.addEventListener };
  document.createElement = () => { const x = el(); made.push(x); return x; };
  document.addEventListener = (type, fn) => { handlers[type] = fn; };
  document.body.appendChild = () => {};
  globalThis.addEventListener ??= () => {};
  Object.assign(globalThis, { innerWidth: 400, innerHeight: 800 });
  try {
    const { initTapTips } = await import('../js/ui.js');
    initTapTips();
    const bubble = made[0];
    const target = (title, { href, control = false } = {}) => {
      const t = el({ title, dataset: href ? { tipHref: href } : {} });
      t.closest = (sel) => (sel === '[title]' ? t : control && sel.includes('[data-action]') ? {} : null);
      return t;
    };
    handlers.click({ target: target('一年內的報酬', { href: 'https://example.com/' }) });
    assert.equal(bubble.hidden, false);
    assert.equal(bubble.textContent, '一年內的報酬');
    const link = bubble.kids.find((k) => typeof k === 'object');
    assert.equal(link.href, 'https://example.com/');
    assert.equal(link.textContent, tr('ui.tipSource'));
    assert.equal(link.rel, 'noopener noreferrer');

    handlers.click({ target: el({ closest: () => null }) }); // 點別的地方：收起來
    assert.equal(bubble.hidden, true);
    handlers.click({ target: target('可點的列', { control: true }) });
    assert.equal(bubble.hidden, true, '在 data-action 裡（點了會做事）：不跳');
    handlers.click({ target: target('持倉列'), rowOpened: true });
    assert.equal(bubble.hidden, true, 'onRowOpen 打開了東西：不跳');
  } finally {
    document.createElement = saved.createElement;
    document.addEventListener = saved.addEventListener;
    document.body.appendChild = saved.appendChild;
  }
});
