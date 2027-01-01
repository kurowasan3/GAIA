// 図の置換を含むアプリの更新（Phase 1-G。設計：docs/figure-id-replacement-design.md の 6・12 章）
//   node tests/e2e_figure_update.mjs     （Playwright が必要。node tests/run.mjs --e2e で動く）
//
// アプリの一時コピー（Service Worker あり）で、次の順に確かめる。リポジトリの問題データ・図・data/ は変えない。
//   v1 で問題を開く → 配信側で図を置換して data/ を作り直す（v2）→ 開いたままのページで問題を開く → 再読み込み → 差し戻し（v3）
//   ・問題の本文と図の版が混ざらない（v1 の本文に v2 の図、v2 の本文に v1 の図が出ない）
//   ・再読み込みすると、データ用キャッシュは新しい版の 1 つだけになり、前の図のファイルが残らない・読みに行かない
//   ・新しい図が問題画面・解説に出る。同じ名前の新しい図（q-fig-v2）を 2 問が持っても、それぞれの図が出る
//   ・置換前の学習記録（解答の記録・復習・ブックマーク・メモ）が、置換後のデータで警告なく使える
//   ・差し戻すと元の図に戻る。無い図 ID は安全に失敗する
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
const site = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-figupdate-'));
for (const x of ['index.html', 'sw.js', 'manifest.webmanifest', 'privacy.html', 'terms.html', 'css', 'js', 'vendor', 'icons', 'data', 'content']) {
  if (fs.existsSync(path.join(root, x))) fs.cpSync(path.join(root, x), path.join(site, x), { recursive: true });
}
// 同期の接続先は空に（外へ通信しない）
const FV = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8').match(/FILE_VERSION = '([^']+)'/)[1];
fs.writeFileSync(path.join(site, 'js/config.js'), `export const FILE_VERSION = '${FV}';\nexport const SUPABASE_URL = '';\nexport const SUPABASE_KEY = '';\n`);
const runPy = (...a) => execFileSync(py, a, { cwd: root, stdio: 'pipe' }).toString();
const rebuild = () => runPy('tools/build_data.py', path.join(site, 'content'), path.join(site, 'data'));
const fixture = (cmd, pid, oldId, newId) => runPy('tests/figure_fixture.py', cmd, path.join(site, 'content'), pid, oldId, newId);
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(site, p), 'utf8'));
const bodyOf = (pid) => {
  for (const f of fs.readdirSync(path.join(site, 'data')).filter(f => /^f-.*\.json$/.test(f))) {
    const d = readJSON('data/' + f);
    if (d[pid]) return d[pid];
  }
  return null;
};
const REPL = [['ATM-OCN-034', 'q-fig', 'q-fig-v2'], ['SOL-MAG-024', 'q-fig', 'q-fig-v2'], ['GEO-FOS-023', 'a-graph', 'a-graph-v2']];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const served = [];   // 配信側に届いた要求（Service Worker からのものも含む）
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  served.push(p);
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f) || p.startsWith('/content/')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const U = `http://localhost:${server.address().port}/`;

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// ---- 置換前の学習記録（解答の記録・復習の状態・ブックマーク・気づきのメモ）
const ST = await import('../js/store.js');
const { review } = await import('../js/scheduler.js');
const t0 = Date.parse('2026-12-01T09:00:00Z');
const state = ST.freshState();
REPL.forEach(([pid], i) => {
  const t = t0 + i * 3600e3;
  state.pstat[pid] = review(undefined, 3, t);
  state.problems[pid] = { last: t, n: 1 };
  state.log.push({ p: pid, t, g: 3, h: 0, c: 2, ok: true, sg: 'full', min: 3, in: 0, md: 'self' });
  state.bookmarks[pid] = { on: true, t };
});
state.explains['ATM-OCN-034'] = [{ t: t0, text: '図の深い層ほど水温が低い' }];
const idsOf = () => new Set(readJSON('data/index.json').problems.map(e => e.id));
const auditOf = (ids) => ST.audit(JSON.parse(JSON.stringify(state)), { problemIds: ids, now: t0 + 86400e3 });
const a1 = auditOf(idsOf());
ok(a1.errors.length === 0 && a1.warnings.length === 0, `置換前の学習記録は今のデータで警告なし ${JSON.stringify([...a1.errors, ...a1.warnings])}`);

const browser = await chromium.launch();
const errs = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
  await ctx.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('gaia.v1', s); } }, JSON.stringify(state));
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(String(e)));
  await page.goto(U + '#today');
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
  await page.reload(); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'Service Worker が動いている');

  const open = async (pid) => {
    await page.evaluate(() => { location.hash = '#today'; }); await page.waitForTimeout(300);
    await page.evaluate((id) => window.__gaia.open([id]), pid);
    await page.waitForSelector('.question', { timeout: 8000 });
    await page.waitForTimeout(1200);
  };
  const answer = async () => {
    await page.evaluate(() => document.activeElement?.blur?.()); await page.locator('#conf button').nth(1).click(); await page.waitForTimeout(200);
    await page.locator('#judge, #reveal, button:has-text("答え合わせ")').first().click(); await page.waitForTimeout(700);
    const show = page.locator('button:has-text("答えを見る")');
    if (await show.count()) { await show.first().click(); await page.waitForTimeout(800); }
    await page.waitForTimeout(800);
  };
  // 画面の図：[data-fig, 中身の印（テスト用の desc）, 図が無い・読めないの表示]
  const figsOnScreen = () => page.evaluate(() => [...document.querySelectorAll('figure.pfig[data-fig]')].filter(b => !b.hidden).map(b => ({
    id: b.dataset.fig, mark: ([...b.querySelectorAll('svg desc')].map(d => d.textContent).find(t => t.startsWith('GAIA-TEST')) || ''), missing: !!b.querySelector('.fig-missing'),
    svg: b.querySelector('svg') ? b.querySelector('svg').innerHTML.length : 0 })));
  const dataCaches = () => page.evaluate(async () => {
    const out = {};
    for (const k of (await caches.keys()).filter(k => k.startsWith('gaia-data-'))) out[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname);
    return out;
  });
  // 本文と図の版がそろっているか：-v2 の図には、その図の印があり、前の図には印が無い（または読めない表示）
  const consistent = (figs, pid) => figs.every(f => f.missing || (f.id.endsWith('-v2') ? f.mark === `GAIA-TEST ${pid} ${f.id}` : f.mark === ''));

  // ---- v1：置換前
  const v1 = readJSON('data/index.json').dataVersion;
  const v1src = Object.fromEntries(REPL.map(([pid, o]) => [pid, '/' + bodyOf(pid).figs[o].src]));
  await open('ATM-OCN-034');
  const f1 = await figsOnScreen();
  ok(f1.length === 1 && f1[0].id === 'q-fig' && !f1[0].mark && f1[0].svg > 0, 'v1：前の図（q-fig）が出る');
  const v1svgLen = f1[0].svg;
  await open('GEO-FOS-023');   // 本文（v1）だけ読む。解説の図は答え合わせまで読まない
  ok(!served.some(u => u.includes('/GEO-FOS-023/a-graph')), 'v1：答え合わせ前は解説の図を読まない');
  const c1 = await dataCaches();
  ok(Object.keys(c1).length === 1 && Object.keys(c1)[0] === 'gaia-data-' + v1 && c1['gaia-data-' + v1].includes(v1src['ATM-OCN-034']),
     `v1：データ用キャッシュは v1 の 1 つで、前の図のファイルが入っている ${Object.keys(c1)}`);

  // ---- 配信側で置換して作り直す（v2）。ページは開いたまま（一覧は v1 のまま）
  for (const [pid, o, n] of REPL) fixture('replace', pid, o, n);
  rebuild();
  const v2 = readJSON('data/index.json').dataVersion;
  ok(v2 !== v1, `配信側のデータの版が変わる（${v1} → ${v2}）`);
  const a2 = auditOf(idsOf());
  ok(a2.errors.length === 0 && a2.warnings.length === 0, `置換前の学習記録は、置換後のデータでも警告なし ${JSON.stringify([...a2.errors, ...a2.warnings])}`);
  ok(REPL.every(([pid]) => !fs.existsSync(path.join(site, v1src[pid]))), '配信側から前の図のファイルが消える（現行図だけを配る）');

  // 更新の途中：まだ読んでいない単元の問題（本文は v2）を開く → v2 の本文と v2 の図
  await open('SOL-MAG-024');
  const f2 = await figsOnScreen();
  ok(f2.length === 1 && f2[0].id === 'q-fig-v2' && consistent(f2, 'SOL-MAG-024'),
     `更新の途中：新しく読んだ本文（v2）には v2 の図だけが出る ${JSON.stringify(f2.map(f => [f.id, f.mark, f.missing]))}`);
  // 更新の途中：v1 で読んだ本文の問題を答え合わせ → 解説の図はここで初めて読む。v1 の図のファイルは配信側に無い
  await open('GEO-FOS-023');
  await answer();
  const f2b = await figsOnScreen();
  const ag = f2b.find(f => f.id.startsWith('a-graph'));
  ok(ag && ag.id === 'a-graph' && !ag.mark && consistent(f2b, 'GEO-FOS-023'),
     `更新の途中：v1 の本文の解説の図は v1 の図 ID のまま（${ag && ag.missing ? '「読めない」の表示' : 'v1 の図'}）。v2 の図は混ざらない ${JSON.stringify(f2b.map(f => [f.id, f.mark, f.missing]))}`);
  console.log(`  更新の途中に v1 の本文で初めて読んだ解説の図：${ag && ag.missing ? '配信側から消えている → 更新の案内（再読み込み）の表示（G-4b）' : 'v1 の図'}`);
  // 更新の途中：v1 で表示した問題をもう一度開く → v1 の図（ページ内に読んだ図）。v2 の図は出ない
  await open('ATM-OCN-034');
  const f3 = await figsOnScreen();
  console.log(`  更新の途中に v1 の本文で開き直した図：${f3[0] && f3[0].missing ? '「読めない」の表示' : 'すでに読んだ v1 の図'}`);
  ok(f3.length === 1 && f3[0].id === 'q-fig' && !f3[0].mark, '更新の途中：v1 の本文には v1 の図。v2 の図は混ざらない');

  // ---- 再読み込み：v2 にそろう
  served.length = 0;
  await page.evaluate(() => { location.hash = '#today'; });
  await page.reload(); await page.waitForTimeout(1800);
  const c2 = await dataCaches();
  ok(Object.keys(c2).length === 1 && Object.keys(c2)[0] === 'gaia-data-' + v2, `再読み込み後、データ用キャッシュは v2 の 1 つだけ（v1 のキャッシュは消える）${Object.keys(c2)}`);
  for (const [pid, o, n] of REPL) {
    await open(pid);
    if (pid === 'GEO-FOS-023') await answer();
    const f = await figsOnScreen();
    ok(f.some(x => x.id === n && x.mark === `GAIA-TEST ${pid} ${n}`) && !f.some(x => x.id === o) && consistent(f, pid),
       `v2：${pid} は新しい図 ${n}（その問題の図）が出て、前の図 ${o} は出ない`);
  }
  const c3 = await dataCaches();
  const cached = Object.values(c3).flat();
  ok(REPL.every(([pid]) => !cached.includes(v1src[pid])), 'v2：どのキャッシュにも前の図のファイルが残っていない');
  ok(REPL.every(([pid]) => !served.includes(v1src[pid])), 'v2：前の図のファイルを読みに行かない');
  ok(REPL.every(([pid, , n]) => cached.includes('/' + bodyOf(pid).figs[n].src)), 'v2：新しい図のファイルは v2 のキャッシュに入る');
  ok(!(await page.locator('.banner:has-text("版が揃っていません")').count()), 'v2：本文の版の食い違いの表示が出ない');
  // 置換前の学習記録：ブックマーク（3問）・解いた問題がそのまま使える
  if (await page.locator('#quit').count()) { await page.click('#quit'); await page.waitForTimeout(400); }   // 演習を中断してホームへ
  await page.evaluate(() => { location.hash = '#today'; }); await page.waitForTimeout(1000);
  const bm = await page.locator('#bmset').textContent().catch(() => '');
  ok(/3問/.test(bm), `置換前のブックマーク 3問が、置換後もホームに出る（${bm}）`);
  const kept = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('gaia.v1')); return [Object.keys(s.bookmarks).length, s.log.length, Object.keys(s.pstat).length, (s.explains['ATM-OCN-034'] || []).length]; });
  ok(kept[0] === 3 && kept[1] >= 3 && kept[2] >= 3 && kept[3] === 1, `置換前の解答の記録・復習・メモが残る ${kept}`);

  // ---- 差し戻し（v3）：元の図に戻る
  for (const [pid, o, n] of REPL) fixture('revert', pid, o, n);
  rebuild();
  const v3 = readJSON('data/index.json').dataVersion;
  const v2src = Object.fromEntries(REPL.map(([pid, , n]) => [pid, '/data/assets/' + pid + '/']));
  served.length = 0;
  await page.reload(); await page.waitForTimeout(1800);
  await open('ATM-OCN-034');
  const f4 = await figsOnScreen();
  ok(f4.length === 1 && f4[0].id === 'q-fig' && !f4[0].mark && f4[0].svg === v1svgLen, '差し戻すと元の図（q-fig）が、置換前と同じ中身で出る');
  const c4 = await dataCaches();
  ok(Object.keys(c4).length === 1 && Object.keys(c4)[0] === 'gaia-data-' + v3 && !Object.values(c4).flat().some(u => /-v2-[0-9a-f]{8}\.svg$/.test(u)),
     `差し戻し後、データ用キャッシュは v3 の 1 つだけで、置換した図のファイルが残らない ${Object.keys(c4)}`);
  ok(v3 !== v2 && Object.keys(v2src).length === 3, `差し戻しでもデータの版が変わる（${v2} → ${v3}）`);

  // ---- 無い図 ID は安全に失敗する（例外にならず「図 … がありません」）
  const miss = await page.evaluate(async () => {
    const M = await import('./js/problem/figures.js');
    const box = document.createElement('div');
    box.innerHTML = '<figure class="pfig" data-fig="q-none"></figure>';
    await M.mountFigures(box, {});
    return box.textContent;
  });
  ok(/q-none/.test(miss) && /ありません/.test(miss), `無い図 ID は「図 q-none がありません」と出して止まる（${miss}）`);
  ok(errs.length === 0, `ページのエラーなし ${errs.join(' / ')}`);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(site, { recursive: true, force: true });
}
console.log(`figure update: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
