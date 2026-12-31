// js/ 的檔案互相 import 不能繞圈：A → B → A 時，先跑到的那個檔拿到的常數可能還沒初始化，
// 改一下 import 順序網站就開不起來，而且每個檔單獨看都沒錯。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const root = new URL('../', import.meta.url);
const files = readdirSync(new URL('js/', root), { recursive: true }).map((f) => `js/${f.replaceAll('\\', '/')}`).filter((f) => f.endsWith('.js'));
// 只看檔案最上面的 import；用到才載入的 import() 那時大家都初始化好了，不算
const imports = new Map(files.map((f) => [f, [...readFileSync(new URL(f, root), 'utf8').matchAll(/^(?:import|export)\b[^'";]*?['"](\.[^'"]+)['"]/gm)]
  .map((m) => posix.join(posix.dirname(f), m[1]))]));

test('import 不繞圈', () => {
  const done = new Set();
  const visit = (file, path) => {
    const at = path.indexOf(file);
    assert.equal(at, -1, `${[...path.slice(at), file].join(' → ')}：把兩邊都要用的搬到另一個檔`);
    if (done.has(file)) return;
    for (const d of imports.get(file) ?? []) visit(d, [...path, file]);
    done.add(file);
  };
  for (const file of files) visit(file, []);
});
