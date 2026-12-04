// 使用真實 Chromium 測試 production bundle，不以 build 成功取代瀏覽器測試。
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const remote = process.env.SMOKE_URL;
const url = remote || 'http://127.0.0.1:4173/';
const server = remote ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: 'inherit' });
let browser;
try {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    if (i === 39) throw new Error('Site unavailable: ' + url);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && /\/assets\//.test(response.url())) errors.push(response.status() + ' ' + response.url());
  });
  const verify = async () => {
    await page.locator('#root .app .topbar').waitFor({ state: 'visible', timeout: 30000 });
    await page.getByText('開始一個專利分析專案', { exact: true }).waitFor({ state: 'visible' });
    if (errors.length) throw new Error(errors.join('\n'));
  };
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await verify();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await verify();
  console.log('Browser smoke passed: ' + url);
} catch (error) {
  console.error('Browser smoke failed', error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.kill();
}
