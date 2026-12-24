// 瀏覽器測試共用的假資料與靜態伺服器（tools/shot.mjs、tools/flows.mjs）。
// 全部是示範資料與合成數字，不含任何真實紀錄；root 可以是舊版的 git worktree（拍改版前畫面）。

import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const pad = (n) => String(n).padStart(2, '0');
const load = (root, file) => import(pathToFileURL(path.join(root, file)).href);

// 示範紀錄（id 加 fx- 前綴）＋一筆兩小時前開始、進行中的紀錄
export async function fixtureRecords(root) {
  const { buildDemoRecords } = await load(root, 'js/demo.js');
  const { localDate } = await load(root, 'js/stats.js');
  const started = new Date(Date.now() - 2 * 3600 * 1000);
  const iso = (d) => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return [
    ...buildDemoRecords().map((r) => ({ ...r, id: `fx-${r.id}` })),
    {
      id: 'fx-ongoing', start: iso(started), end: '', intensity: 6, type: 'migraine', locations: [], pain_quality: [], aura: [],
      symptoms: [], meds: [], med_effect: '', triggers: [], notes: '', created_at: started.toISOString(), updated_at: started.toISOString(),
    },
  ];
}

// 合成的健康數據：最近 40 天，睡眠 5–8 小時
export async function fixtureHealth(root) {
  const { localDate } = await load(root, 'js/stats.js');
  const days = [];
  for (let i = 40; i >= 1; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const date = localDate(d);
    const sleep = 5 + ((i * 37) % 30) / 10;
    days.push([date, {
      date, steps: 6000 + ((i * 911) % 9000), rhr: 58 + (i % 5), hrv: 30 + (i % 12), exercise_min: (i % 3) * 30,
      walk_min: (i % 3) * 30, run_min: 0, bike_min: 0, strength_min: 0,
      bedtime: `${date}T01:${pad(i % 60)}`, waketime: `${date}T0${Math.min(9, 6 + Math.round(sleep / 3))}:15`,
      sleep_h: sleep, deep_h: 1.1, rem_h: 1.4, sleep_eff: 92, updated: `${localDate(new Date())} 08:00`,
    }]);
  }
  return days;
}

// 給 context.addInitScript 用：分頁第一次載入時灌進 localStorage（重新整理不再覆蓋，才測得到保留）
export function seedScript({ records = [], health = [], onboarding = '' }) {
  if (sessionStorage.getItem('fx')) return;
  sessionStorage.setItem('fx', '1');
  localStorage.setItem('hl.lang', 'zh-TW');
  if (records.length) {
    localStorage.setItem('hl.records', JSON.stringify(records));
    localStorage.setItem('hl.weather', 'on');
  }
  if (health.length) {
    localStorage.setItem('hl.health', 'on');
    localStorage.setItem('hl.healthDaily', JSON.stringify(health));
  }
  if (onboarding) localStorage.setItem('hl.onboarding', onboarding);
}

export async function startServer(root) {
  const port = 8800 + Math.floor(Math.random() * 100);
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  return { base: `http://127.0.0.1:${port}`, stop: () => server.kill() };
}
