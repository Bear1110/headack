// 字體大小：每台裝置自己記（ui.js 的 local，不同步：手機和電腦需要的不一樣）。沒有「小」：標準就是最小的。
// 用法：app.js 一開始 import（載入就套用），設定頁放 fontSizeCard()。改 <html data-font>，css 依它換根字級（全站用 rem）。
// 自己在 document 上聽 #font-size 的 change：整個功能在這一個檔案裡，搬到別的專案不用另外接線。

import { esc, icon, local } from './ui.js';
import { tr } from './strings.js';

const FONT_SIZES = ['m', 'l', 'xl']; // 名稱是 font.m／font.l／font.xl（js/strings.js）
const saved = () => { const v = local.get('fontSize', 'm'); return FONT_SIZES.includes(v) ? v : 'm'; };

function apply(size) {
  if (size === 'm') delete document.documentElement.dataset.font;
  else document.documentElement.dataset.font = size;
}

/** 設定頁的「字體大小」卡 */
export function fontSizeCard() {
  const cur = saved();
  return `<section class="card">
    <div class="card-header"><h3>${icon('type')}${esc(tr('font.title'))}<small class="card-meta">${esc(tr('font.meta'))}</small></h3>
      <div class="header-actions"><select id="font-size" data-segmented aria-label="${esc(tr('font.title'))}">${FONT_SIZES.map((k) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(tr(`font.${k}`))}</option>`).join('')}</select></div>
    </div>
    <p class="form-hint card-hint">${esc(tr('font.hint'))}</p>
  </section>`;
}

apply(saved());
document.addEventListener('change', (e) => {
  if (e.target.id !== 'font-size') return;
  apply(e.target.value);
  local.set('fontSize', e.target.value);
});
