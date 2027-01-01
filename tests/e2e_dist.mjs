// 配信用の dist/ を、_headers のセキュリティヘッダー（CSP など）つきで配信して、アプリが動くかを確かめる（Playwright・Chromium）
//   node tests/e2e_dist.mjs
// CSP を厳しくしすぎてアプリが動かなくなる事故（グラフ・採点・KaTeX・同期の通信）を、公開前に見つけるため。
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-dist-'));
execFileSync(process.env.PYTHON || 'python3', [path.join(root, 'tools/build_dist.py'), dist], { stdio: 'pipe' });

// _headers（Cloudflare Pages の書式）を読んで、パスに合うヘッダーを付ける
const rules = [];
let cur = null;
for (const line of fs.readFileSync(path.join(dist, '_headers'), 'utf8').split('\n')) {
  if (!line.trim()) continue;
  if (!/^\s/.test(line)) { cur = { pat: line.trim(), h: {} }; rules.push(cur); continue; }
  const i = line.indexOf(':'); cur.h[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const match = (pat, p) => new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(p);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain' };
// withHeaders=false は GitHub Pages の代わり（_headers を読まない。CSP は HTML の meta だけ）（v0.5.1）
const serve = (withHeaders) => http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dist, p);
  if (!f.startsWith(dist) || !fs.existsSync(f) || p.startsWith('/_headers')) { res.writeHead(404); return res.end(); }
  const h = { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' };
  if (withHeaders) for (const r of rules) if (match(r.pat, p)) Object.assign(h, r.h);
  res.writeHead(200, h);
  fs.createReadStream(f).pipe(res);
});
const server = serve(true), plain = serve(false);
await new Promise(r => server.listen(0, r));
await new Promise(r => plain.listen(0, r));
const U = `http://localhost:${server.address().port}/`;
const P = `http://localhost:${plain.address().port}/`;

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
  const resp = await page.goto(U + '#today');
  ok(/script-src 'self'/.test(resp.headers()['content-security-policy'] || ''), 'CSP ヘッダーが付いている');
  await page.waitForTimeout(1500);
  ok(await page.locator('#todaygo').count() === 1, 'ホームが出る');
  // 数値の採点（parser.js の compile）・図・KaTeX（mhchem を含む）
  await page.evaluate("__gaia.open(['SOL-EQK-003'])"); await page.waitForTimeout(1200);
  await page.evaluate(() => document.activeElement?.blur?.()); await page.locator('#conf button').nth(1).click();
  await page.locator('#inputs input').first().fill('80');
  await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
  ok(await page.locator('.katex').count() > 0, 'KaTeX で数式が出る');
  ok(await page.locator('#inputs .is-ok, #inputs .is-ng').count() > 0, '採点できる');
  await page.click('#quit').catch(() => {}); await page.waitForTimeout(300);
  await page.evaluate("__gaia.open(['ATM-JWX-001'])"); await page.waitForTimeout(1500);
  ok(await page.locator('.question svg, .question img').count() > 0, '問題の図が出る');
  // 探究（Canvas・SVG）
  await page.goto(U + '#lab=phenomena'); await page.waitForTimeout(1500);
  ok(await page.locator('svg, canvas').count() > 0, '探究が動く');
  // 配信してはいけないもの
  for (const p of ['content/meta.json', 'tools/build_data.py', 'tests/run.mjs', 'README.md', 'supabase/schema.sql', 'content/choices.json']) {
    const r = await page.request.get(U + p);
    ok(r.status() === 404, `${p} は配信されない`);
  }
  ok((await (await page.request.get(U + 'robots.txt')).text()).includes('Disallow: /'), 'robots.txt で収集を断る');
  ok(errs.length === 0, `CSP 違反・エラーなし ${errs.join(' / ')}`);
  // GitHub Pages の代わり（ヘッダーなし）：CSP は HTML の meta だけで効き、アプリが動く
  {
    const c3 = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const p3 = await c3.newPage();
    const e3 = []; p3.on('pageerror', e => e3.push(String(e))); p3.on('console', m => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) e3.push(m.text()); });
    const r3 = await p3.goto(P + '#today');
    ok(!r3.headers()['content-security-policy'], 'ヘッダーなしの配信（GitHub Pages の代わり）では CSP ヘッダーが無い');
    ok(/script-src 'self'/.test(await p3.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content') || ''), 'HTML の meta に CSP がある');
    // わざと違反を1つ起こして、meta の CSP が効いていることを確かめる（この違反だけは下のエラーの数から除く）
    const blocked = await p3.evaluate(() => new Promise((res) => {
      document.addEventListener('securitypolicyviolation', (e) => res(e.violatedDirective), { once: true });
      try { new Worker('data:text/javascript,1'); } catch { res('worker-src'); }
      setTimeout(() => res(null), 1500);
    }));
    ok(/worker-src/.test(blocked || ''), `meta の CSP が効いている（data: の Worker を断る：${blocked}）`);
    await p3.waitForTimeout(1500);
    ok(await p3.locator('#todaygo').count() === 1, 'ヘッダーなし：ホームが出る');
    await p3.evaluate("__gaia.open(['SOL-EQK-003'])"); await p3.waitForTimeout(1200);
    await p3.evaluate(() => document.activeElement?.blur?.()); await p3.locator('#conf button').nth(1).click();
    await p3.locator('#inputs input').first().fill('80');
    await p3.evaluate(() => document.activeElement?.blur?.()).then(() => p3.waitForTimeout(200)).then(() => p3.click('#judge')); await p3.waitForTimeout(600);
    ok(await p3.locator('#inputs .is-ok, #inputs .is-ng').count() > 0, 'ヘッダーなし：採点できる');
    for (const f of ['privacy.html', 'terms.html']) { await p3.goto(P + f); ok(await p3.locator('h1').count() >= 1, `ヘッダーなし：${f} が出る`); }
    const e3real = e3.filter(t => !t.includes('data:text/javascript,1'));
    ok(e3real.length === 0, `ヘッダーなし：CSP 違反・エラーなし ${e3real.join(' / ')}`);
    await c3.close();
  }
} finally {
  await browser.close();
  server.close();
  plain.close();
  fs.rmSync(dist, { recursive: true, force: true });
}
console.log(`dist: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
