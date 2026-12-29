// 安裝成 App（PWA）：設定頁的「下載 App」卡。照 update.js 的模式，app.js 只要放卡片、接按鈕、收變化通知，整個檔案各專案直接沿用。
// Chrome／Edge／Android 會給 beforeinstallprompt，可以直接按；iPhone 不給，只能教使用者「加入主畫面」。

import { esc, icon, toast } from './ui.js';
import { tr } from './strings.js';

let installPrompt = null;
let onChange = () => {};
// 這兩個在同一次開啟中不會變，算一次就好
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  onChange();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  toast(tr('install.done'));
  onChange();
});

/** 能不能直接安裝的狀態變了（出現安裝按鈕、裝好了）就呼叫 cb，通常是重畫設定頁 */
export function onInstallChange(cb) {
  onChange = cb;
}

export function installCard() {
  // 一行說明＋右上角按鈕；瀏覽器不給「安裝」按鈕的，列出自己怎麼裝（來源：shopdesk）
  // 每次畫的時候才取字（網站可以即時換語言）；install.* 的字可以有 HTML（<b>），標題和按鈕是純文字
  const [title, hint, action, steps] = standalone ? [tr('install.already'), tr('install.alreadyHint'), '', '']
    : installPrompt ? [tr('install.title'), tr('install.promptHint'),
      `<button type="button" class="btn btn-primary btn-sm" data-action="install">${icon('download')}${esc(tr('install.button'))}</button>`, '']
      : [tr('install.title'), tr('install.stepsHint'), '', `<ol class="steps">${(ios ? ['install.ios'] : ['install.desktop', 'install.android', 'install.ios'])
        .map((k) => `<li>${tr(k)}</li>`).join('')}</ol>`];
  return `<section class="card">
    <div class="card-header"><h3>${icon('download')}${esc(title)}</h3><div class="header-actions">${action}</div></div>
    <p class="form-hint card-hint">${hint}</p>
    ${steps}
  </section>`;
}

/** 「下載 App」按鈕。同一個事件只能 prompt 一次，瀏覽器之後會再給新的 beforeinstallprompt */
export function install() {
  if (!installPrompt) return;
  const p = installPrompt;
  installPrompt = null;
  p.prompt();
  p.userChoice.then(({ outcome }) => {
    if (outcome === 'dismissed') toast(tr('install.dismissed'), 'info');
  }).catch(() => {}).finally(() => onChange());
}
