// 手機底部分頁列（css：.nav-tabs 的手機版）：往下滑縮成左下角一顆小圓，往上滑、點小圓、換頁、回到最上面時展開。
// 只切 <html> 上的 class（tabbar-collapsed），樣式全在 CSS。只在手機版（底部分頁列出現時）作用：桌機不縮、點分頁也不攔。
// 用法：開機時呼叫一次 initTabbar()；分頁列不是 .nav-tabs 或斷點不是 599px 的專案：initTabbar({ tabs: '#tabs', mobile: '(max-width: 640px)' })。換頁時自己捲到某個位置的話，要用 behavior: 'instant'（平滑捲動的過程會被當成往下滑）。
// 規則見 docs/ui-guidelines.md「手機底部分頁列」（來源：shopdesk）

const root = document.documentElement;
const MOVE = 12; // 滑超過這麼多才算方向（手指抖一下不算）
const TOP = 40; // 這麼靠近最上面一定展開
let anchor = 0; // 上次決定方向時捲到哪
let ticking = false;
let mobile; // 手機版的 media query（跟 CSS 的斷點一樣）

const setCollapsed = (on) => root.classList.toggle('tabbar-collapsed', on);
const expand = () => { setCollapsed(false); anchor = scrollY; };

function onScroll() {
  ticking = false;
  if (!mobile.matches) return;
  // iOS 滑到底會回彈：超出頁面範圍的位置不算（不然彈回來像往上滑，又展開）
  const y = Math.min(scrollY, root.scrollHeight - innerHeight);
  if (y < TOP) return expand();
  if (Math.abs(y - anchor) < MOVE) return;
  setCollapsed(y > anchor);
  anchor = y;
}

export function initTabbar({ tabs = '.nav-tabs', mobile: query = '(max-width: 599px)' } = {}) {
  mobile = matchMedia(query);
  anchor = scrollY;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('hashchange', expand); // 換頁後一定展開，看得到現在在哪頁（要在路由的 hashchange 之後註冊，才記到捲完的位置）
  mobile.addEventListener('change', expand); // 視窗拉寬變桌機版：不要留著縮起來的狀態
  // 縮起來時點它（含裡面現在這頁的圖示）只是展開，不換頁、不重畫
  document.querySelector(tabs).addEventListener('click', (e) => {
    if (!root.classList.contains('tabbar-collapsed')) return;
    e.preventDefault();
    e.stopPropagation(); // 分頁自己的 click（用 button＋JS 換頁的專案）也不要收到
    expand();
  }, true);
}

// 用 button＋JS 換頁、沒有 hashchange 的專案：換完頁（含捲到記住的位置）後呼叫，讓分頁列展開（來源：headack）
export const expandTabbar = () => { if (mobile?.matches) expand(); };
