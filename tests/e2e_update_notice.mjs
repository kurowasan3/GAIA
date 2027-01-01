// 更新の途中に図が読めないときの案内（Phase 1-G-4b）
//   node tests/e2e_update_notice.mjs     （Playwright が必要。node tests/run.mjs --e2e で動く）
//
// アプリの一時コピー（Service Worker あり）で確かめる。配信側の図の置換は tools/replace_figure.py で行う（一時コピーの content/ だけ）。
// リポジトリの問題データ・図・data/ は変えない。新しい図は、一時コピーの中で前の図の写しに印を足したもの（終わったら消す）。
//   1. 演習を始めた（本文 v1）あとに配信側を v2 にする → 答え合わせで解説の図が読めない → 「更新されました」の案内（v2 の図は出さない）
//   2. 案内から再読み込み → 同じ問題に戻り、自信度・答え合わせの状態が戻り、v2 の本文と図が出る（記録は 1 回だけ）
//   3. 次の問題の前に配信側を v3（差し戻し）にする → 問題の図が読めない → 入力した答えと自信度が再読み込みのあとも残る
//   4. ブックマーク・解答の記録が残る
//   5. 配信側が 500 を返す（更新の失敗）→ 手元の版（v3）のまま使える
//   6. ロールバック（配信側を v1 に戻す）→ v1 の本文と図で動く
//   7. 版が同じなのに図が無い（本当の欠け）→ 更新の案内は出さない。オフライン → オフラインの表示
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
const py = process.env.PYTHON || 'python3';
const site = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-notice-'));
for (const x of ['index.html', 'sw.js', 'manifest.webmanifest', 'privacy.html', 'terms.html', 'css', 'js', 'vendor', 'icons', 'data', 'content']) {
  if (fs.existsSync(path.join(root, x))) fs.cpSync(path.join(root, x), path.join(site, x), { recursive: true });
}
const FV = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8').match(/FILE_VERSION = '([^']+)'/)[1];
fs.writeFileSync(path.join(site, 'js/config.js'), `export const FILE_VERSION = '${FV}';\nexport const SUPABASE_URL = '';\nexport const SUPABASE_KEY = '';\n`);
const runPy = (...a) => execFileSync(py, a, { cwd: root, stdio: 'pipe' }).toString();
const rebuild = () => runPy('tools/build_data.py', path.join(site, 'content'), path.join(site, 'data'));
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(site, p), 'utf8'));
const dirOf = (pid) => path.join(site, 'content/problems', pid.slice(0, 3), pid);
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-notice-stage-'));
// 配信側の置換・差し戻し（本物の道具で）。新しい図は前の図の写しに印 <desc>GAIA-TEST 問題ID 新ID</desc> を足したもの
const replace = (pid, oldId, newId) => {
  const src = path.join(stage, `${pid}-${newId}.svg`);
  fs.writeFileSync(src, fs.readFileSync(path.join(dirOf(pid), `${oldId}.svg`), 'utf8').replace(/(<svg\b[^>]*>)/, `$1<desc>GAIA-TEST ${pid} ${newId}</desc>`));
  return runPy('tools/replace_figure.py', pid, oldId, newId, '--reason', '更新の途中のテスト', '--src', src, '--apply', '--content', path.join(site, 'content'));
};
const revert = (pid, oldId, newId) => runPy('tools/replace_figure.py', pid, oldId, newId, '--reason', '差し戻しのテスト', '--revert', '--apply', '--content', path.join(site, 'content'));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
let failData = false;
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (failData && p.startsWith('/data/')) { res.writeHead(500); return res.end('error'); }   // 更新の失敗（配信側の不具合）
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f) || p.startsWith('/content/')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const U = `http://localhost:${server.address().port}/`;

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const FOS = 'GEO-FOS-023', EQK = 'SOL-EQK-005';
// 置換前の学習記録（ブックマーク 2 問・解答の記録）
const ST = await import('../js/store.js');
const { review } = await import('../js/scheduler.js');
const state = ST.freshState();
const t0 = Date.parse('2026-12-01T09:00:00Z');
[FOS, EQK].forEach((pid, i) => {
  state.pstat[pid] = review(undefined, 3, t0 + i);
  state.problems[pid] = { last: t0 + i, n: 1 };
  state.log.push({ p: pid, t: t0 + i, g: 3, h: 0, c: 2, ok: true, sg: 'full', min: 3, in: 0, md: 'self' });
  state.bookmarks[pid] = { on: true, t: t0 + i };
});
const v1data = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-notice-v1-'));
fs.cpSync(path.join(site, 'data'), v1data, { recursive: true });   // ロールバック用に v1 の配信物を取っておく

const browser = await chromium.launch();
const errs = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
  await ctx.addInitScript((s) => { if (!localStorage.getItem('gaia.seeded')) { localStorage.setItem('gaia.seeded', '1'); localStorage.setItem('gaia.v1', s); } }, JSON.stringify(state));
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(String(e)));
  page.on('dialog', d => d.accept());   // 「中断しますか？」に はい
  await page.goto(U + '#today');
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
  await page.reload(); await page.waitForTimeout(1500);
  const dataCaches = () => page.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('gaia-data-')));
  const figs = () => page.evaluate(() => [...document.querySelectorAll('figure.pfig[data-fig]')].filter(b => !b.hidden).map(b => ({
    id: b.dataset.fig, mark: ([...b.querySelectorAll('svg desc')].map(d => d.textContent).find(t => t.startsWith('GAIA-TEST')) || ''), update: !!b.querySelector('.fig-update'),
    offline: !!b.querySelector('.fig-offline'), missing: !!b.querySelector('.fig-missing'), svg: !!b.querySelector('svg'), text: b.textContent })));
  const logOf = (pid) => page.evaluate((id) => JSON.parse(localStorage.getItem('gaia.v1')).log.filter(l => l.p === id).length, pid);
  const v1 = readJSON('data/index.json').dataVersion;

  // ---- 1. 演習を始めて（本文 v1 を読む）から、配信側を v2 にする
  await page.evaluate((ids) => window.__gaia.open(ids), [FOS, EQK]);
  await page.waitForSelector('.question'); await page.waitForTimeout(1200);
  replace(FOS, 'a-graph', 'a-graph-v2');
  replace(EQK, 'q-tt', 'q-tt-v2');
  rebuild();
  const v2 = readJSON('data/index.json').dataVersion;
  ok(v2 !== v1, `配信側を v2 にした（${v1} → ${v2}）`);
  await page.evaluate(() => document.activeElement?.blur?.()); await page.locator('#conf button').nth(1).click(); await page.waitForTimeout(200);
  await page.locator('#reveal, button:has-text("答え合わせ")').first().click();
  await page.waitForSelector('figure.pfig .fig-update', { timeout: 8000 }).catch(() => {});
  const f1 = await figs();
  const ag = f1.find(f => f.id.startsWith('a-graph'));
  ok(ag && ag.id === 'a-graph' && ag.update && !ag.svg && /新しい版に更新/.test(ag.text) && /再読み込み/.test(ag.text),
     `v1 の本文の解説の図が読めない → 図の場所に「新しい版に更新されました」と再読み込みの案内 ${JSON.stringify(f1.map(f => [f.id, f.update, f.mark]))}`);
  ok(!f1.some(f => f.mark), '案内のときに v2 の図を v1 の本文に当てはめない（版を混ぜない）');
  ok(await page.locator('.banner #update-reload').count() === 1, '画面の上にも再読み込みの案内が出る');
  ok(JSON.stringify(await dataCaches()) === JSON.stringify(['gaia-data-' + v1]), `配信側の版を確かめても、使っている v1 のキャッシュは消さない ${await dataCaches()}`);
  ok(await logOf(FOS) === 1, '自己採点の前なので、まだ記録は付いていない');

  // ---- 2. 案内から再読み込み → 同じ問題に戻り、状態が戻り、v2 の本文と図
  await page.locator('figure.pfig .fig-reload').first().click();
  await page.waitForLoadState('load'); await page.waitForTimeout(2500);
  await page.waitForSelector('#solbox, .solution', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const f2 = await figs();
  ok(f2.some(f => f.id === 'a-graph-v2' && f.mark === `GAIA-TEST ${FOS} a-graph-v2`) && !f2.some(f => f.update),
     `再読み込み後：同じ問題（${FOS}）に戻り、答え合わせの状態が戻って v2 の解説の図が出る ${JSON.stringify(f2.map(f => [f.id, f.mark]))}`);
  ok(await page.locator('#conf button.on').count() === 1, '再読み込み後：自信度の選択が戻る');
  ok(JSON.stringify(await dataCaches()) === JSON.stringify(['gaia-data-' + v2]), `再読み込み後：データ用キャッシュは v2 の 1 つ ${await dataCaches()}`);
  ok(await page.locator('.banner:has-text("版が揃っていません")').count() === 0, '再読み込み後：版の食い違いの表示は出ない');
  await page.locator('#self button[data-g="full"]').click(); await page.waitForTimeout(500);
  ok(await logOf(FOS) === 2, '自己採点の記録は 1 回だけ付く（重ならない）');

  // ---- 3. 次の問題の前に配信側を v3（EQK の差し戻し）にする → 問題の図が読めない → 入力と自信度が再読み込み後も残る
  revert(EQK, 'q-tt', 'q-tt-v2');
  rebuild();
  const v3 = readJSON('data/index.json').dataVersion;
  await page.locator('#next').click();
  await page.waitForSelector('#inputs input', { timeout: 8000 });
  await page.waitForSelector('figure.pfig .fig-update', { timeout: 8000 }).catch(() => {});
  const f3 = await figs();
  ok(f3.length === 1 && f3[0].id === 'q-tt-v2' && f3[0].update && !f3[0].svg, `v2 の本文の問題の図が読めない（配信側は v3）→ 更新の案内 ${JSON.stringify(f3.map(f => [f.id, f.update]))}`);
  await page.locator('#inputs input').first().fill('18');
  await page.evaluate(() => document.activeElement?.blur?.()); await page.locator('#conf button').nth(2).click(); await page.waitForTimeout(200);
  await page.locator('.banner #update-reload').click();
  await page.waitForLoadState('load'); await page.waitForTimeout(2500);
  await page.waitForSelector('#inputs input', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1000);
  const f4 = await figs();
  ok(f4.length === 1 && f4[0].id === 'q-tt' && f4[0].svg && !f4[0].mark && !f4[0].missing, `再読み込み後：同じ問題（${EQK}）に戻り、v3 の本文と元の図（q-tt）が出る ${JSON.stringify(f4)}`);
  ok(await page.locator('#inputs input').first().inputValue() === '18', '再読み込み後：入力していた答え（18）が残る');
  ok(await page.locator('#conf button.on').count() === 1 && await page.locator('#conf button').nth(2).evaluate(b => b.classList.contains('on')), '再読み込み後：選んでいた自信度が残る');
  ok(JSON.stringify(await dataCaches()) === JSON.stringify(['gaia-data-' + v3]), `データ用キャッシュは v3 の 1 つ ${await dataCaches()}`);

  // ---- 4. ブックマーク・解答の記録
  const kept = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('gaia.v1')); return [Object.values(s.bookmarks).filter(b => b.on).length, s.log.length]; });
  ok(kept[0] === 2 && kept[1] === 3, `ブックマーク 2 問・解答の記録 3 件（はじめの 2 件＋今回 1 件）が残る ${kept}`);
  await page.click('#quit').catch(() => {}); await page.waitForTimeout(400);
  await page.evaluate(() => { location.hash = '#today'; }); await page.waitForTimeout(800);
  const bmText = await page.locator('#bmset').textContent().catch(() => '(なし)');
  ok(/2問/.test(bmText), `ホームのブックマーク 2 問（${bmText}｜${(await page.locator('#view, main').first().innerText().catch(() => '')).slice(0, 120)}）`);

  // ---- 5. 更新の失敗（配信側が 500）→ 手元の v3 で使える
  failData = true;
  await page.reload(); await page.waitForTimeout(2500);
  ok(await page.locator('.banner:has-text("読み込めませんでした")').count() === 0 && await page.locator('#todaygo').count() === 1, '配信側が 500 でも、手元の問題データで起動する');
  await page.evaluate((id) => window.__gaia.open([id]), EQK);
  await page.waitForSelector('.question'); await page.waitForTimeout(1500);
  const f5 = await figs();
  ok(f5.length === 1 && f5[0].id === 'q-tt' && f5[0].svg, '配信側が 500 でも、手元の v3 の本文と図で問題を開ける');
  ok(JSON.stringify(await dataCaches()) === JSON.stringify(['gaia-data-' + v3]), '更新に失敗しても v3 のキャッシュを消さない');
  await page.click('#quit').catch(() => {}); await page.waitForTimeout(300);
  failData = false;

  // ---- 6. ロールバック（配信側を v1 の配信物に戻す）
  fs.rmSync(path.join(site, 'data'), { recursive: true, force: true });
  fs.cpSync(v1data, path.join(site, 'data'), { recursive: true });
  await page.reload(); await page.waitForTimeout(2500);
  ok(JSON.stringify(await dataCaches()) === JSON.stringify(['gaia-data-' + v1]), `ロールバック後：データ用キャッシュは v1 の 1 つ ${await dataCaches()}`);
  await page.evaluate((ids) => window.__gaia.open(ids), [FOS]);
  await page.waitForSelector('.question'); await page.waitForTimeout(1000);
  await page.evaluate(() => document.activeElement?.blur?.()); await page.locator('#conf button').nth(1).click(); await page.waitForTimeout(200);
  await page.locator('#reveal, button:has-text("答え合わせ")').first().click(); await page.waitForTimeout(1500);
  const f6 = await figs();
  ok(f6.some(f => f.id === 'a-graph' && f.svg && !f.mark) && !f6.some(f => f.update || f.missing), `ロールバック後：v1 の本文と元の解説の図で動く ${JSON.stringify(f6)}`);
  await page.click('#quit').catch(() => {}); await page.waitForTimeout(300);

  // ---- 7. 版が同じなのに図が無い（本当の欠け）→ 更新の案内は出さない／オフライン → オフラインの表示
  const body5 = readJSON('data/f-ATM-05.json');
  const wx = body5['ATM-JWX-001'].figs['q-wx'].src;
  const keep = fs.readFileSync(path.join(site, wx));
  fs.rmSync(path.join(site, wx));
  await page.evaluate((id) => window.__gaia.open([id]), 'ATM-JWX-001');
  await page.waitForSelector('.question'); await page.waitForTimeout(1800);
  const f7 = await figs();
  ok(f7.length === 1 && f7[0].missing && !f7[0].update && /版は最新/.test(f7[0].text), `版が同じなのに図が無い → 「読めません（版は最新）」で、更新の案内は出さない ${JSON.stringify(f7.map(f => f.text))}`);
  fs.writeFileSync(path.join(site, wx), keep);
  await page.click('#quit').catch(() => {}); await page.waitForTimeout(300);
  const other = Object.entries(body5).find(([id, b]) => id !== '_meta' && id !== 'ATM-JWX-001' && Object.values(b.figs || {}).some(f => f.role === 'question'));
  await ctx.setOffline(true);
  await page.evaluate((id) => window.__gaia.open([id]), other[0]);
  await page.waitForSelector('.question'); await page.waitForTimeout(1800);
  const f8 = await figs();
  ok(f8.length >= 1 && f8.every(f => f.offline && !f.update), `オフラインで、まだ読んでいない図 → 「オフライン」の表示（${other[0]}）${JSON.stringify(f8.map(f => f.text))}`);
  await ctx.setOffline(false);
  ok(errs.length === 0, `ページのエラーなし ${errs.join(' / ')}`);
} finally {
  await browser.close();
  server.close();
  for (const d of [site, stage, v1data]) fs.rmSync(d, { recursive: true, force: true });
}
console.log(`update notice: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
