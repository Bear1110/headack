// 共用檔（reze-helper 的 tools/sync.mjs 同步過來的）不在網站這邊改：改了下次同步會被蓋掉，也會跟其他網站分岔。
// 要改就改 reze-helper 再同步；網站專屬的放 js/config.js、css/site.css。清單和指紋在 reze.lock.json。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const lockUrl = new URL('reze.lock.json', root);
const fingerprint = (buf) => createHash('sha256').update(buf.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');

test('reze-helper 的共用檔沒有在網站這邊改過', { skip: !existsSync(lockUrl) && '還沒用 tools/sync.mjs 同步過' }, () => {
  const { files, reze } = JSON.parse(readFileSync(lockUrl, 'utf8'));
  const changed = Object.entries(files).filter(([f, hash]) => {
    const url = new URL(f, root);
    return !existsSync(url) || fingerprint(readFileSync(url)) !== hash;
  }).map(([f]) => f);
  assert.deepEqual(changed, [], `這些是 reze-helper（${reze}）的共用檔，網站這邊改過或刪了：改 reze-helper 再跑 tools/sync.mjs；網站專屬的搬到 js/config.js、css/site.css`);
});
