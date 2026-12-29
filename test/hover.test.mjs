// 滑過效果（:hover）只在有滑鼠的裝置生效：手機點一下會一直留著 :hover，
// 看起來像選到（例如膠囊取消了還亮著）。所以每條 :hover 規則都要包在 @media (hover: hover) 裡。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const FILES = readdirSync(new URL('../css/', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.css')).map((f) => `css/${f}`);

/** 沒包在 @media (hover: hover) 裡的 :hover 選擇器 */
function bareHover(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const bad = [];
  const stack = []; // 每層大括號：是不是 @media (hover: hover)
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      const prelude = css.slice(start, i).trim();
      if (prelude.startsWith('@')) stack.push(/\(\s*hover\s*:\s*hover\s*\)/.test(prelude));
      else {
        if (prelude.includes(':hover') && !stack.includes(true)) bad.push(prelude);
        stack.push(false);
      }
      start = i + 1;
    } else if (ch === '}') {
      stack.pop();
      start = i + 1;
    } else if (ch === ';') start = i + 1;
  }
  return bad;
}

test(':hover 規則都包在 @media (hover: hover) 裡', () => {
  for (const f of FILES) assert.deepEqual(bareHover(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')), [], f);
});

test('檢查本身：抓得到沒包的、放過包好的', () => {
  assert.deepEqual(bareHover('.a:hover { color: red; } @media (max-width: 9px) { .b:hover { x: y; } }'), ['.a:hover', '.b:hover']);
  assert.deepEqual(bareHover('@media (hover: hover) { .a:hover { x: y; } } .c { x: y; }'), []);
});
