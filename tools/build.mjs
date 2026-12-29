// 產生要發布的網站：node tools/build.mjs [輸出資料夾，預設 dist]（部署前會跑：GitHub Actions 看 .github/workflows/site.yml，Cloudflare 看 wrangler.jsonc）
// 每個 HTML 載入的 js/*.js、css/*.css 合併壓縮後放在原本的路徑（js/app.js 會包進它 import 的所有模組），
// 並把這一版的內容雜湊寫進 HTML（data-build、?v=）和 sw.js。原始檔不用建置就能在本機開。
// 來源：reze-helper/tools/build.mjs（什麼時候要用見 docs/speed.md），各網站共用同一份，改了要一起同步。

import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MINIFY = { minify: true, charset: 'utf8', legalComments: 'none' };
const ASSET = /(<script\b[^>]*?\bsrc|<link\b[^>]*?\bhref)="((?:js|css)\/[^"]+)"/g;

async function bundle(root, file, isModule) {
  // 一般 script（例如 js/theme.js）只壓縮：包成模組的話，別的檔案就叫不到它最上層的名稱
  if (!isModule) return (await esbuild.transform(await readFile(join(root, file), 'utf8'), { ...MINIFY, loader: file.endsWith('.css') ? 'css' : 'js' })).code;
  return (await esbuild.build({ ...MINIFY, entryPoints: [join(root, file)], bundle: true, format: 'esm', write: false })).outputFiles[0].text;
}

/** Builds the site into `out` (emptied first). Returns the build id. */
export async function build(out, root = ROOT) {
  const top = await readdir(root);
  const files = {};
  for (const page of top.filter((f) => f.endsWith('.html'))) {
    const html = await readFile(join(root, page), 'utf8');
    for (const [tag, , file] of html.matchAll(ASSET)) {
      files[file] ??= `/* @BUILD@ */\n${await bundle(root, file, tag.includes('type="module"'))}`; // sw.js 靠第一行確認拿到的是這一版
    }
    // data-sw：有 sw.js 才寫，js/update.js 看它決定要不要註冊 service worker（沒有 sw.js 的網站改看首頁的 ETag）
    const sw = top.includes('sw.js') ? 'data-sw ' : '';
    files[page] = html.replace(ASSET, '$1="$2?v=@BUILD@"').replace('<html ', `<html data-build="@BUILD@" ${sw}`);
  }
  if (top.includes('sw.js')) files['sw.js'] = await readFile(join(root, 'sw.js'), 'utf8');

  // 原樣複製：icons/、vendor/（第三方程式庫，檔名帶版本，例如 finance-watcher 的圖表）
  const dirFiles = async (dir) => (top.includes(dir) ? (await readdir(join(root, dir), { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(root.length).replace(/^[\\/]/, '').replaceAll('\\', '/')) : []);
  const copies = [...top.filter((f) => f === '_headers' || /\.(webmanifest|xml|txt)$/.test(f)), ...await dirFiles('icons'), ...await dirFiles('vendor')];
  const hash = createHash('sha256');
  for (const [name, text] of Object.entries(files)) hash.update(name).update(text);
  for (const f of copies) hash.update(f).update(await readFile(join(root, f)));
  const id = hash.digest('hex').slice(0, 10);

  await rm(out, { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(out, name)), { recursive: true });
    await writeFile(join(out, name), text.replaceAll('@BUILD@', id));
  }
  for (const f of copies) await cp(join(root, f), join(out, f));
  return id;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] || join(ROOT, 'dist'));
  console.log(`${out}（版本 ${await build(out)}）`);
}
