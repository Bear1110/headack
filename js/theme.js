// 主題（淺色／深色）：在 <head> 以一般 script 載入，畫面畫出來之前就套用，避免閃一下。
// 偏好存在 localStorage（'light' / 'dark' / 'system'），結果寫在 <html data-theme>，CSS 依此換色。
// 沒選過的人預設深色：偏頭痛常怕光，深色是這個網站主要的樣子；要跟隨系統可以在設定裡選。
(() => {
  const KEY = 'hl.theme';
  const media = matchMedia('(prefers-color-scheme: dark)');
  const pref = () => {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' || v === 'system' ? v : 'dark';
    } catch { return 'dark'; }
  };
  const apply = () => {
    const p = pref();
    const theme = p === 'system' ? (media.matches ? 'dark' : 'light') : p;
    document.documentElement.dataset.theme = theme;
    // 瀏覽器頂部跟頁首同色（--bg-secondary）：index.html 寫的是淺色那個，深色時換掉
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1e2024' : '#ffffff');
  };
  apply();
  media.addEventListener('change', apply); // 跟隨系統時，系統切換就跟著換
  addEventListener('storage', (e) => { if (e.key === KEY) apply(); }); // 其他分頁改了設定

  // 給設定頁用
  window.headackTheme = {
    get: pref,
    set(v) {
      try {
        localStorage.setItem(KEY, v === 'light' || v === 'system' ? v : 'dark');
      } catch { /* ignore */ }
      apply();
    },
  };
})();
