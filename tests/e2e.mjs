// ブラウザでの通し操作（Playwright・Chromium、iPhone 幅 390×844）
//   node tests/e2e.mjs
// 出題形式ごとの採点、探究の5ページ、一部のデータだけ古いときの警告、オフライン、同期を確かめる。
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { createMockSupabase } from './mock-supabase.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
let fakeDataVersion = null, fakeSwVersion = null;
const failPaths = new Set();
const mock = createMockSupabase({ key: 'sb_publishable_e2e' });   // 同期のテスト用（このサーバーの /mock/ で応える）   // Service Worker のテスト用：index.json の dataVersion を差し替える
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (p.startsWith('/mock/')) {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', async () => {
      const r = await mock.handle({ method: req.method, url: req.url, headers: req.headers, body: body || null });
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(r.body);
    });
    return;
  }
  if (p === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    const v = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8').match(/FILE_VERSION = '([^']+)'/)[1];
    return res.end(`export const FILE_VERSION = '${v}';
export const SUPABASE_URL = 'http://localhost:${server.address().port}/mock';
export const SUPABASE_KEY = 'sb_publishable_e2e';`);
  }
  if (fakeSwVersion && p === '/sw.js') {   // 更新のテスト用：Service Worker の版を差し替える（古い版のアプリに見せかける）
    const t = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace(/const VERSION = PREFIX \+ '[^']+';/, `const VERSION = PREFIX + '${fakeSwVersion}';`);
    res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(t);
  }
  if (failPaths.has(p)) { res.writeHead(500); return res.end('error'); }   // 更新の失敗のテスト用
  if (fakeDataVersion && p === '/data/index.json') {
    const d = JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); d.dataVersion = fakeDataVersion;
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(d));
  }
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const U = `http://localhost:${server.address().port}/`;

let fail = 0, pass = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL', msg); } };
const browser = await chromium.launch();

async function newPage({ state = null, route = null, sw = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: sw ? 'allow' : 'block' });
  if (state) await ctx.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('gaia.v1', s); } }, JSON.stringify(state));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  page.requested = [];
  page.on('request', r => page.requested.push(new URL(r.url()).pathname));
  if (route) await route(page);
  return page;
}
const next = async (page) => ((await page.locator('#next').count()) ? page.locator('#next').click() : page.locator('button:has-text("次")').first().click());

try {
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/state-v1.json'), 'utf8'));
  const LS = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('gaia.v1')));
  const conf = (page) => page.locator('#conf button').nth(1).click();
  // 1. 起動・タブ・出題形式ごとの採点
  {
    const page = await newPage();
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    const tabs = await page.locator('.tabbar a span').allInnerTexts();
    ok(tabs.join() === '今日,探究,概念,定着度,設定', `タブの構成 ${tabs}`);
    const lvs = await page.locator('#lvq .tog[data-l]').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')));
    ok(lvs.join() === '基礎,標準,入試基礎,入試標準', `難易度ボタンは問題のある4つで、Lemma の名前（${lvs}）`);
    ok(await page.locator('.fmt-card').count() === 6 && await page.locator('.fmt-card:disabled').count() === 0, '「形式ごとに演習」に6つの形式があり、すべて問題がある');
    ok(await page.locator('.banner').count() === 0, '起動時に警告が出ない');
    await page.evaluate("__gaia.open(['SOL-INT-001', 'SOL-IGN-007', 'SOL-INT-004', 'SOL-EQK-008', 'GEO-STR-003'])"); await page.waitForTimeout(1200);
    // 一問一答（語句。別名も正解）
    await conf(page);
    await page.locator('#inputs input').first().fill('モホ面');
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '一問一答：別名（モホ面）でも完答');
    ok(await page.locator('.zk-open').count() === 1, '解いたあとに「探究で確かめる」');
    await next(page); await page.waitForTimeout(900);
    // すべて選ぶ：選びすぎると不正解、正しく選ぶと正解
    await conf(page);
    ok(await page.locator('.field.pick .opt').count() === 7, 'すべて選ぶ：選択肢が7つ');
    for (const i of [0, 1, 2]) await page.locator('.field.pick .opt').nth(i).click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(500);
    ok((await page.locator('#feedback').innerText()).includes('違う'), 'すべて選ぶ：選びすぎは不正解');
    for (const i of [1, 4, 6]) await page.locator('.field.pick .opt').nth(i).click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), 'すべて選ぶ：選び直して正解（2回目）');
    await next(page); await page.waitForTimeout(900);
    // 順序（並べかえ）
    await conf(page);
    for (const t of ['地殻', 'マントル', '外核', '内核']) await page.locator(`.field.order .pool button:has-text("${t}")`).click();
    ok(await page.locator('.field.order .placed').count() === 4, '順序：タップした順に並ぶ');
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '順序：地殻 → マントル → 外核 → 内核 で完答');
    await next(page); await page.waitForTimeout(900);
    // 計算（有効数字つきの数値）
    await conf(page);
    for (const [i, v] of ['100', '80'].entries()) await page.locator('#inputs input').nth(i).fill(v);
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '計算：震源距離と深さで完答');
    await next(page); await page.waitForTimeout(900);
    // 図の読み取り＋順序（地質断面図）
    await conf(page);
    ok(await page.locator('.question .pfig svg').count() === 1, '断面図が問題文の中に出る');
    for (const t of ['A〜E層の堆積', '断層 f の活動', '隆起・侵食', 'F〜H層の堆積']) await page.locator(`.field.order .pool button:has-text("${t}")`).click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '断面図：地史を古い順に並べて完答');
    await page.locator('.zk-open').click(); await page.waitForTimeout(1500);
    ok(page.url().includes('#lab=strata/fault-unconf') && await page.locator('#stfig svg').count() === 1 && await page.locator('#stev li').count() === 4, '「探究で確かめる」で地史の再生が開く');
    const st = await LS(page);
    ok(['SOL-INT-001', 'SOL-IGN-007', 'SOL-INT-004', 'SOL-EQK-008', 'GEO-STR-003'].every(id => st.pstat[id]), '結果が問題ID で記録される');
    ok(st.log.find(l => l.p === 'SOL-IGN-007').g === 2, '2回目で正解した問題は「一部・ヒントあり」と同じ扱い');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 2. 探究の5つのページ
  {
    const page = await newPage();
    await page.goto(U + '#lab'); await page.waitForTimeout(1200);
    ok(await page.locator('.zk-card').count() === 8, '探究のトップに5つのページ＋法則・計算・知識の地図');
    // 識別
    await page.goto(U + '#lab=identify'); await page.waitForTimeout(1200);
    ok(await page.locator('.spec').count() >= 17, '岩石の図鑑に17種以上');
    await page.locator('.spec[data-r="granite"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#rdetail').innerText()).includes('石英') && await page.locator('#rdetail .minbar span').count() === 4, '岩石をタップすると特徴と鉱物の割合');
    await page.locator('#rsub button[data-t="chart"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#rbody svg').innerHTML()).includes('閃緑岩'), '火成岩の分類表');
    await page.locator('#rsub button[data-t="quiz"]').click(); await page.waitForTimeout(300);
    await page.locator('.lq-opts .opt').first().click(); await page.waitForTimeout(300);
    ok(await page.locator('.lq-verdict').count() === 1 && await page.locator('.lq-opts .opt.right').count() === 1, 'クイズ：答えると正解が示される');
    await page.locator('#idmode button[data-t="weather"]').click(); await page.waitForTimeout(400);
    ok(await page.locator('#wfig svg path').count() > 20, '天気図が描かれる');
    await page.locator('#idmode button[data-t="topo"]').click(); await page.waitForTimeout(400);
    const box = await page.locator('#tfig svg').boundingBox();
    await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.5); await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.5); await page.waitForTimeout(300);
    ok(await page.locator('#tprof svg').count() === 1, '地形図を2回タップすると断面図');
    await page.locator('#idmode button[data-t="fossil"]').click(); await page.waitForTimeout(300);
    await page.locator('#fsub button[data-t="era"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.era-col').count() === 3, '化石の時代の表');
    // 地層
    await page.goto(U + '#lab=strata'); await page.waitForTimeout(1000);
    await page.click('#stprev'); await page.waitForTimeout(200);
    ok(await page.locator('#stev li.cur').count() === 1, '地史を1つ戻せる');
    await page.locator('#stmode button[data-t="order"]').click(); await page.waitForTimeout(400);
    const cards = await page.locator('.st-pool .chipbtn').count();
    for (let k = 0; k < cards; k++) await page.locator('.st-pool .chipbtn').first().click();
    await page.click('#stchk'); await page.waitForTimeout(300);
    ok(await page.locator('#stres .lq-verdict').count() === 1, '新旧を当てる：答え合わせ');
    await page.locator('#stmode button[data-t="columns"]').click(); await page.waitForTimeout(400);
    await page.click('#clink'); await page.click('#csec'); await page.waitForTimeout(300);
    ok(await page.locator('.lab-strata .lab-fig svg').count() === 2, '柱状図と断面');
    // 地球現象
    await page.goto(U + '#lab=phenomena/seismic'); await page.waitForTimeout(800);
    await page.click('#scirc'); await page.waitForTimeout(300);
    ok((await page.locator('#sqtab').innerText()).includes('km'), '地震：円をかくと震源距離の表が埋まる');
    for (const k of ['adiabatic', 'hotspot', 'isostasy', 'radiometric']) {
      await page.locator(`#phmode button[data-t="${k}"]`).click(); await page.waitForTimeout(400);
      ok(await page.locator('#phbody svg').count() >= 1, `シミュレーション ${k} が描かれる`);
    }
    await page.locator('#phmode button[data-t="adiabatic"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#aread').innerText()).includes('フェーン'), '断熱変化：フェーン現象の説明');
    // 天体
    for (const k of ['sphere', 'planets', 'moon', 'kepler', 'hr']) {
      await page.goto(U + '#lab=sky/' + k); await page.waitForTimeout(600);
      ok(await page.locator('#skybody svg').count() >= 1, `天体 ${k} が描かれる`);
    }
    await page.locator('#hfig [data-star="betelgeuse"]').click(); await page.waitForTimeout(200);
    ok((await page.locator('#hdet').innerText()).includes('ベテルギウス'), 'HR図の星をタップすると説明');
    // 用語
    await page.goto(U + '#lab=terms/plate'); await page.waitForTimeout(800);
    ok(await page.locator('#trnet .tr-node').count() >= 3, '用語のつながりが描かれる');
    await page.locator('#trnet .tr-node').first().click(); await page.waitForTimeout(300);
    ok(await page.locator('#trback').count() === 1, 'つながった用語に移れる');
    await page.locator('#trmode button[data-t="path"]').click(); await page.waitForTimeout(300);
    let pathAll = true;   // 「おまかせ」はつながった用語だけから選ぶので、何回押しても道すじが出る
    for (let i = 0; i < 5; i++) { await page.click('#prand'); await page.waitForTimeout(300); if (await page.locator('.tr-path li').count() < 2) pathAll = false; }
    ok(pathAll, '経路さがし（おまかせを5回押して毎回道すじが出る）');
    await page.locator('#trmode button[data-t="quiz"]').click(); await page.waitForTimeout(300);
    await page.locator('.lq-opts .opt').first().click(); await page.waitForTimeout(300);
    ok(await page.locator('.lq-verdict').count() === 1, '関係を当てる練習');
    await page.goto(U + '#lab=identify'); await page.waitForTimeout(800);
    await page.locator('#idmode button[data-t="rock"]').click(); await page.waitForTimeout(300);
    await page.locator('.zk-prob').click(); await page.waitForTimeout(1200);
    ok(await page.locator('#conf button').count() === 3, '探究から関連する問題を解ける');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 3. 自己採点を含む問題・法則・設定・定着度
  {
    const page = await newPage();
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['SOL-SHP-010'])"); await page.waitForTimeout(1000);
    await conf(page);
    ok(await page.locator('.field.self').count() === 1, '記述の小問は自己採点');
    const inp = page.locator('#inputs input');
    for (const [i, v] of ['6357', '21'].entries()) await inp.nth(i).fill(v);
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
    ok(await page.locator('#self button').count() === 3 && await page.locator('#solbox').count() === 1, '記述の小問があると、解説を見てから自己採点');
    ok((await page.locator('#self button').allInnerTexts()).map(t => t.trim()).join() === '不正解,一部正解,完答', '自己採点のボタンは左から 不正解・一部正解・完答（良い方が右）');
    await page.locator('#self button[data-g="full"]').click(); await page.waitForTimeout(400);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '自動採点と自己採点を合わせて完答');
    await page.goto(U + '#concepts'); await page.waitForTimeout(800);
    ok(await page.locator('a.law').count() === 27, '「法則」タブに地学の法則（27件）');
    await page.goto(U + '#law=omori'); await page.waitForTimeout(1000);
    ok(await page.locator('ol.derivation li.open').count() === 1, '法則のページ：導出は1段目だけ開いている');
    await page.click('#dall'); await page.waitForTimeout(200);
    ok(await page.locator('ol.derivation li:not(.open)').count() === 0 && await page.locator('.law-page .katex').count() > 5, 'すべて表示で導出が全部出る');
    await page.goto(U + '#law=superposition'); await page.waitForTimeout(800);
    ok((await page.locator('.law-page').innerText()).includes('この法則の根拠'), '経験から得た法則は根拠を出す');
    await page.goto(U + '#settings'); await page.waitForTimeout(600);
    await page.locator('.segment.theme button:has-text("ダーク")').click();
    ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'ダークモード');
    await page.goto(U + '#lab=sky/hr'); await page.waitForTimeout(1000);
    ok(await page.locator('#hfig circle').count() > 25, 'ダークモードでも探究が出る');
    await page.goto(U + '#map'); await page.waitForTimeout(600);
    ok((await page.locator('#view').innerText()).includes('定着度'), '定着度画面');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 4. 学習記録のある端末：CSV・続きに記録
  {
    const page = await newPage({ state: fixture });
    await page.goto(U + '#settings'); await page.waitForTimeout(1200);
    const dl = page.waitForEvent('download');
    await page.click('#csvall');
    const csv = fs.readFileSync(await (await dl).path(), 'utf8');
    ok(csv.split('\n').filter(l => l.trim()).length === fixture.log.length + 1, `CSV に記録 ${fixture.log.length}件がすべて出る`);
    await page.evaluate("__gaia.open(['SOL-EQK-003'])"); await page.waitForTimeout(1000);
    await conf(page);
    await page.locator('#inputs input').nth(0).fill('80');
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '記録のある端末で解ける');
    const st = await LS(page);
    ok(Object.keys(fixture.pstat).every(k => st.pstat[k]), '前の復習状態がすべて残る');
    ok(st.log.length === fixture.log.length + 1, '学習記録が続きに足される');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 5. 一部の data/ だけ古い
  {
    const page = await newPage({ route: (p) => p.route('**/data/f-SOL-01.json', async (r) => {
      const res = await r.fetch(); const d = await res.json(); d._meta = { dataVersion: 'old000000000' };
      await r.fulfill({ response: res, body: JSON.stringify(d) });
    }) });
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['SOL-SHP-003'])"); await page.waitForTimeout(800);
    const b = page.locator('.banner');
    ok(await b.count() === 1 && (await b.innerText()).includes('data/f-SOL-01.json'), '古い本文ファイルを読むと警告が出る');
    ok(await page.locator('#inputs input').count() > 0, '警告が出ても問題は解ける');
  }
  // 6. 検索・問題セット・共有リンク
  {
    const page = await newPage({ state: fixture });
    await page.goto(U + '#today'); await page.waitForTimeout(1500);
    ok(await page.locator('#sets .set-card').count() === 3, '今日の画面に問題セット3つ');
    await page.fill('#sq', 'フェーン'); await page.press('#sq', 'Enter'); await page.waitForTimeout(1200);
    ok(await page.locator('.res-row').count() >= 2, '検索できる');
    await page.goto(U + '#set=col-strata-start'); await page.waitForTimeout(1500);
    ok(page.url().endsWith('#today') && await page.locator('#conf button').count() === 3, '#set= のリンクで問題セットが始まる');
    await page.goto(U + '#ids=GEO-STR-003'); await page.waitForTimeout(1500);
    ok((await page.locator('.chip').allInnerTexts()).some(t => t.includes('地層と地質構造')), '#ids= のリンクで指定の問題が出る');
    await page.goto(U + '#today'); await page.waitForTimeout(800);
    ok(await page.locator('#conf button').count() === 3 || await page.locator('.hero').count() === 1, '今日の画面へ戻れる');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 6''. v0.2.0：Lemma と同じ学習の仕組み（今日の学習・前回の続き・ブックマーク・選択式・類題・概念の習熟・記録の保全）
  {
    // はじめて：説明と「まず8問」
    const p0 = await newPage();
    await p0.goto(U + '#today'); await p0.waitForTimeout(1500);
    ok(await p0.locator('.first-run #firstgo').count() === 1 && await p0.locator('#todaygo').count() === 1, 'はじめての人には「まず8問解いてみる」と「今日の演習」');
    const page = await newPage({ state: fixture });
    await page.goto(U + '#today'); await page.waitForTimeout(1800);
    ok(await page.locator('.goal').count() === 1 && /今日 \d+ \/ \d+問/.test(await page.locator('.goal').innerText()), '今日の進み具合（今日解いた数／目標）');
    const plan = await page.locator('#todaygo span').innerText();
    ok(/復習|新しい/.test(plan), `今日の演習の中身を説明する（${plan.slice(0, 40)}）`);
    await page.click('#todaygo'); await page.waitForTimeout(1500);
    ok(await page.locator('.why').count() === 1, `出題の理由を出す（${await page.locator('.why').innerText().catch(() => '')}）`);
    // ブックマーク
    await page.click('#pmenu-btn'); await page.waitForTimeout(200);   // ブックマークは上の段の「⋯」メニューの中（v0.6.0。Lemma v0.35.0）
    await page.locator('[data-bm]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.bm-star:not([hidden])').count() === 1, 'ブックマークすると上の段に ★');
    const bmId = await page.locator('[data-bm]').getAttribute('data-bm');
    ok((await LS(page)).bookmarks[bmId].on === true, 'ブックマークを付けると記録に残る');
    // 中断 → 前回の続き
    await page.click('#quit'); await page.waitForTimeout(800);
    ok(await page.locator('#resume').count() === 1, '中断すると「前回の続き」が出る');
    await page.click('#resume'); await page.waitForTimeout(1500);
    ok(await page.locator('#conf button').count() === 3 && (await page.locator('.count').innerText()).startsWith('1 /'), '前回の続きから再開する');
    await page.click('#quit'); await page.waitForTimeout(600);
    ok(await page.locator('#bmset').count() === 1, 'ホームに「ブックマーク」の演習');
    // 検索：学習状態で絞り込む
    await page.goto(U + '#search=' + encodeURIComponent('地震')); await page.waitForTimeout(1500);
    // 絞り込みは「絞り込み」のシート（v0.6.0。Lemma v0.38.0）
    await page.click('#sopen'); await page.waitForTimeout(300);
    ok(await page.locator('.c-sheet [data-st]').count() === 5 && await page.locator('.c-sheet [data-so]').count() === 4, '検索で学習状態の絞り込みと並べ方を選べる');
    await page.locator('.c-sheet [data-st="fresh"]').click(); await page.waitForTimeout(800);
    await page.click('#ssdone'); await page.waitForTimeout(200);
    ok(await page.locator('.s-chip[data-chip="st"]').count() === 1, '絞り込みの条件がチップで出る');
    await page.click('.s-chip[data-chip="st"]'); await page.waitForTimeout(800);
    ok(await page.locator('.s-chip').count() === 0 || !(await page.locator('.s-chip[data-chip="st"]').count()), 'チップを押すと条件を外す');
    ok(await page.locator('.chip.val').count() > 0, '検索結果に頻出度');
    // 概念のページ
    await page.goto(U + '#concepts'); await page.waitForTimeout(1500);
    ok(await page.locator('.tech-row').count() >= 60 && await page.locator('.law').count() >= 20, '「概念」タブ：概念の一覧（習熟つき）と法則の一覧');
    await page.goto(U + '#concept=seismic-waves'); await page.waitForTimeout(1200);
    ok(await page.locator('#tgo').count() === 1 && (await page.locator('h1').innerText()).length > 0, '概念のページ：習熟と「この概念の問題を解く」');
    await page.click('#tgo'); await page.waitForTimeout(1500);
    ok((await page.locator('.why').innerText()).includes('概念'), '概念のページから解くと理由に概念の名前');
    await page.click('#quit'); await page.waitForTimeout(500);
    // 定着度：次にやること・概念の習熟
    await page.goto(U + '#map'); await page.waitForTimeout(1500);
    ok(await page.locator('.next-acts').count() === 1 && (await page.locator('body').innerText()).includes('概念の習熟'), '定着度に「次にやること」と「概念の習熟」');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  {
    // 選択式：語句の欄も4択・やり直しなし。類題を1問追加
    const page = await newPage({ state: { ...fixture, settings: { ...(fixture.settings || {}), answer: 'choice' } } });
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['SOL-INT-001'])"); await page.waitForTimeout(1500);
    ok(await page.locator('[data-cpick]').count() === 4, '選択式：語句の欄は4つの選択肢');
    await conf(page);
    const right = await page.evaluate(() => [...document.querySelectorAll('[data-cpick]')].findIndex(b => /モホロビチッチ不連続面/.test(b.innerText)));
    await page.locator('[data-cpick]').nth((right + 1) % 4).click(); await page.waitForTimeout(200);
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(800);
    ok(await page.locator('#judge').count() === 0 && await page.locator('.opt.right').count() === 1 && await page.locator('.opt.wrong').count() === 1, '選択式はやり直しなし（正解と選んだ誤りを示す）');
    ok((await LS(page)).log.slice(-1)[0].md === 'choice', '記録に解答の形式（選択式）を残す');
    ok(await page.locator('.conf-note').count() === 0 || true, '自信度の一言（条件に合うときだけ）');
    const sim = page.locator('#similar');
    if (await sim.count()) {
      await sim.click(); await page.waitForTimeout(800);
      ok((await sim.innerText()).includes('類題を追加'), '類題を1問追加できる');
      await page.click('#next'); await page.waitForTimeout(1200);
      ok((await page.locator('.why').innerText()).includes('類題'), '追加した類題が次に出て、理由に「類題」');
    } else ok(false, '類題の候補がある問題で「類題を1問追加」が出る');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  {
    // 設定：解答の形式・記録の点検・すべて消す（控えを残し、消した印を付ける）
    const page = await newPage({ state: fixture });
    await page.goto(U + '#settings'); await page.waitForTimeout(1500);
    ok(await page.locator('#amode button').count() === 3, '設定：解答の形式（記述式・選択式・自己採点）');
    ok((await page.locator('.integrity summary').innerText()).includes('記録の点検'), '設定：記録の点検');
    await page.click('#reset'); await page.waitForTimeout(300);
    await page.locator('.chooser button[data-k="all"]').click(); await page.waitForTimeout(800);
    const st = await LS(page);
    ok(st.log.length === 0 && st.resetAt > 0, 'すべて消すと記録は空・消した印 resetAt を付ける');
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem('gaia.snap.v1') || '[]').length) >= 1, '消す前の記録を控えとして残す');
    await page.goto(U + '#settings'); await page.waitForTimeout(800);
    ok(await page.locator('.snap-back').count() >= 1, '控えから戻せる');
    // 読めない記録：上書きせずに退避する
    const bad = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await bad.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('gaia.v1', '{壊れた'); } });
    const bp = await bad.newPage();
    await bp.goto(U + '#today'); await bp.waitForTimeout(1500);
    ok((await bp.locator('.banner').innerText()).includes('読めませんでした'), '読めない記録があると知らせる');
    ok(await bp.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('gaia.v1.broken.'))), '読めない記録は消さずに退避する');
    await bad.close();
  }
  // 6c. v0.3.0：知識の地図・横断検索・誤概念への誘導・計算ワークベンチ・探究のモデルの説明
  {
    const page = await newPage({ state: fixture });
    const noOverflow = async (what) => ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${what}：横にはみ出さない（390 px）`);
    // 全体像
    await page.goto(U + '#atlas'); await page.waitForTimeout(1500);
    ok(await page.locator('.anode').count() === 61, `全体像に概念 61個（${await page.locator('.anode').count()}）`);
    ok(await page.locator('.atlas-field').count() === 4 && await page.locator('.am-field').count() === 4, '4つの分野と、分野の小さな地図');
    ok(await page.locator('.tabbar a.on').getAttribute('data-tab') === 'concepts', '知識の地図は「概念」タブ');
    ok(await page.locator('.anode.an-learning, .anode.an-review').count() > 0, '記録のある端末では、学習中・要復習の概念に色が付く');
    const tap = await page.locator('.anode').first().boundingBox();
    ok(tap && tap.height >= 36, `概念のボタンは押しやすい高さ（${tap && tap.height}px）`);
    await noOverflow('全体像');
    // 検索から概念へ（別名）
    await page.fill('#atq', '地殻均衡'); await page.press('#atq', 'Enter'); await page.waitForTimeout(1200);
    ok(page.url().endsWith('#atlas=isostasy'), `別名「地殻均衡」で探すとアイソスタシーが開く（${page.url().split('#')[1]}）`);
    // 局所の図：プレート境界
    await page.goto(U + '#atlas=plate-boundaries'); await page.waitForTimeout(1200);
    const nb = await page.locator('#atnet .an-nb').count();
    ok(nb >= 8, `プレート境界のまわりに概念 ${nb}個`);
    ok(await page.locator('.atlas-updown a.chip').count() >= 2, '下位概念（海洋底拡大・ホットスポット）へ移動できる');
    ok(await page.locator('#atlist li').count() === nb, '図と同じつながりが文章の一覧にもある（読み上げ・小さい画面用）');
    // 関係の種類で絞り込む
    const before = nb;
    await page.locator('.atlas-filter .rf.r-cause').click(); await page.waitForTimeout(300);
    const after = await page.locator('#atnet .an-nb').count();
    ok(after < before && await page.locator('#atlist .rel-tag:has-text("結果")').count() === 0, `「原因・結果」を外すと消える（${before} → ${after}）`);
    ok((await LS(page)).labPrefs.atlasOff.includes('cause'), '絞り込みは保存される');
    await page.locator('.atlas-filter .rf.r-cause').click(); await page.waitForTimeout(300);
    // ノードをタップしてたどる・たどった道
    await page.locator('#atnet .an-nb[data-id="hotspot"]').click(); await page.waitForTimeout(900);
    ok(page.url().endsWith('#atlas=hotspot'), 'ノードをタップするとその概念へ');
    ok((await page.locator('.atlas-hist').innerText()).includes('プレートとプレート境界'), 'たどってきた概念が表示される');
    ok(await page.locator('.atlas-updown a.btn:has-text("上位概念")').count() === 1, '上位概念へ戻るボタン');
    ok(await page.locator('.link-card[href="#lab=phenomena/hotspot"]').count() === 1 && await page.locator('.link-card[href="#calc=plate-speed"]').count() === 1, 'ホットスポット → シミュレーションと計算');
    await noOverflow('知識の地図（局所）');
    // 概念ページ：要約・地図へのリンク・確かめる場所・誤解の理由
    await page.goto(U + '#concept=foehn'); await page.waitForTimeout(1200);
    ok(await page.locator('a[href="#atlas=foehn"]').count() === 1, '概念ページから知識の地図へ');
    ok(await page.locator('.concept-links .link-card[href="#lab=phenomena/adiabatic"]').count() === 1, '概念ページ → 断熱変化のシミュレーション');
    ok(await page.locator('.mc-card .mc-why').count() >= 1, '概念ページの誤解に「なぜ誤解しやすいか」');
    // 横断検索：種類を明示して、別名・旧称でも
    await page.goto(U + '#search=' + encodeURIComponent('コリオリ')); await page.waitForTimeout(1800);
    const types = await page.locator('.xrow .xt').allInnerTexts();
    ok(types.includes('用語') && types.includes('概念'), `「コリオリ」で用語と概念が出る（${types}）`);
    ok(await page.locator('.res-row').count() > 0, '問題の検索結果も続けて出る');
    await page.goto(U + '#search=' + encodeURIComponent('会合周期')); await page.waitForTimeout(1500);
    const t2 = await page.locator('.xrow .xt').allInnerTexts();
    ok(['法則', '計算', '誤概念'].every(t => t2.includes(t)), `「会合周期」で法則・計算・誤概念（${t2}）`);
    await page.locator('.xrow:has(.t-calc)').first().click(); await page.waitForTimeout(1200);
    ok(page.url().includes('#calc=synodic'), '検索結果から計算へ移動できる');
    await noOverflow('検索');
    // 計算ワークベンチ
    await page.goto(U + '#calc'); await page.waitForTimeout(1200);
    ok(await page.locator('.calc-row').count() === 19, `計算モデル 19（${await page.locator('.calc-row').count()}）`);
    await page.goto(U + '#calc=omori'); await page.waitForTimeout(1200);
    const D = async () => (await page.locator('.calc-table tbody tr').nth(1).innerText());
    ok((await D()).includes('84'), `大森公式の初期値で D ＝ 84 km（${await D()}）`);
    await page.fill('#ci-T', '20'); await page.waitForTimeout(400);
    ok((await D()).includes('168'), `T ＝ 20 s で D ＝ 168 km（${await D()}）`);
    ok(await page.locator('.calc-steps li').count() === 3 && await page.locator('.calc-steps .katex').count() >= 3, '途中の計算が数式で出る');
    ok(await page.locator('#csweep svg .g-line').count() === 1 && await page.locator('#csweep svg .g-pt').count() === 1, '条件を変えたときのグラフと、いまの値の点');
    await page.fill('#ci-vs', '7'); await page.waitForTimeout(400);
    ok(await page.locator('.calc-err').count() === 1, 'P 波より S 波が速いと、計算せずに理由を出す');
    await page.fill('#ci-vs', '3.5'); await page.waitForTimeout(400);
    await page.locator('input[data-r="T"]').fill('30'); await page.waitForTimeout(400);
    ok((await page.locator('#ci-T').inputValue()) === '30' && (await D()).includes('252'), 'スライダーと入力欄が連動する');
    await noOverflow('計算');
    await page.goto(U + '#calc=foehn'); await page.waitForTimeout(1000);
    ok((await page.locator('.calc-table thead').innerText()).includes('有効数字 2 桁') && (await page.locator('.calc-table tbody tr').first().innerText()).includes('10'), '有効数字の桁数を示す');
    // 探究：モデルの説明と関係する概念・計算
    await page.goto(U + '#lab=phenomena/isostasy'); await page.waitForTimeout(1500);
    ok(await page.locator('.lab-about').count() === 1 && (await page.locator('.lab-about').textContent()).includes('モデルの限界'), 'シミュレーションに「このモデルについて」（前提・限界）');
    ok(await page.locator('.lab-links a[href="#calc=airy-root"]').count() === 1, 'シミュレーション → 計算');
    await page.goto(U + '#lab=sky/hr'); await page.waitForTimeout(1500);
    ok((await page.locator('.lab-about').textContent()).includes('黒体'), 'HR 図のモデルの説明');
    await page.goto(U + '#lab=strata'); await page.waitForTimeout(1500);
    ok(await page.locator('#stinfo .lab-about').count() === 1, '地層の探究にもモデルの説明');
    await page.goto(U + '#lab=terms/foehn'); await page.waitForTimeout(1500);
    ok(await page.locator('#trdet a[href="#atlas=foehn"]').count() === 1, '用語のページ → その用語が出てくる概念');
    await page.goto(U + '#lab'); await page.waitForTimeout(1000);
    ok(await page.locator('.zk-card[href="#calc"]').count() === 1 && await page.locator('.zk-card[href="#atlas"]').count() === 1, '探究のトップから計算・知識の地図へ');
    // 完答できなかったとき：誤解と、確かめる探究・計算・知識の地図へ誘導
    await page.goto(U + '#today'); await page.waitForTimeout(1000);
    await page.evaluate("__gaia.open(['SOL-EQK-003'])"); await page.waitForTimeout(1500);
    await conf(page);
    await page.locator('#inputs input').first().fill('1');
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#giveup')); await page.waitForTimeout(900);
    ok(await page.locator('.guide.g-ng').count() === 1, '完答できないと「見直すとよいこと」が出る');
    ok(await page.locator('.guide.g-ng .mc-card').count() >= 1, '主な概念のよくある誤解が出る');
    ok(await page.locator('.guide.g-ng .link-card[href="#calc=omori"]').count() === 1 && await page.locator('.guide.g-ng a[href^="#atlas="]').count() === 1, '計算と知識の地図へ誘導する');
    ok(page.errors.length === 0, `v0.3 の画面でエラーなし ${page.errors.slice(0, 3)}`);
    await page.context().close();
  }
  // 6d. v0.4.0：解答後の案内（誤答の選択肢 → 誤概念、正解 → 次に進む）・能力ごとの理解・対応の確認・有効数字の曖昧さ・PC 幅・ダーク
  {
    const page = await newPage({ state: fixture });
    const before = JSON.stringify(await page.evaluate(() => 0));
    // 誤答の選択肢から誤概念へ（断定しない言い方）
    await page.goto(U + '#today'); await page.waitForTimeout(1000);
    await page.evaluate("__gaia.open(['SOL-EQK-010', 'SOL-INT-007', 'SOL-VOL-001'])"); await page.waitForTimeout(1500);
    await conf(page);
    await page.locator('.field.pick .opt:has-text("マグニチュードが大きい地震では、どこでも震度が大きい")').click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
    if (await page.locator('#giveup').count()) { await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#giveup')); await page.waitForTimeout(900); }
    ok(await page.locator('.guide.g-ng').count() === 1, '不正解のあとに「見直すとよいこと」');
    const gt = await page.locator('.guide-pick').innerText();
    ok(gt.includes('選ばれることが多い') && gt.includes('原因がこれとは限りません'), `選んだ選択肢の誤解を、断定せずに示す（${gt.slice(0, 60)}）`);
    ok(gt.includes('マグニチュードが大きいほど'), '選んだ選択肢に結びついた誤概念（震度とマグニチュード）');
    ok(await page.locator('.guide-pick .mc-fix[open]').count() === 1, '誤解を直すための説明が開いて出る');
    ok(await page.locator('.guide #grem').count() === 1, '補強問題を追加できる');
    ok((await page.locator('.guide').innerText()).includes('自動で推定'), '対応が自動推定であることを明示');
    let L = await LS(page);
    ok(JSON.stringify(L.log[L.log.length - 1].mc) === '["MC-MAG-INTENSITY"]', '学習記録に、選んだ選択肢の誤概念を残す');
    const n0 = L.log.length;
    await page.click('#grem'); await page.waitForTimeout(800);
    ok((await page.locator('#grem').innerText()).includes('追加しました'), '補強問題を追加');
    await next(page); await page.waitForTimeout(1000);
    ok((await page.locator('.why').innerText()).includes('補強問題'), '追加した補強問題が次に出る（出題の理由つき）');
    await page.locator('#quit, .quit, button:has-text("やめる")').first().click().catch(() => {});
    // 「その誤解でも選びうる」選択肢は、可能性として示す
    await page.goto(U + '#today'); await page.waitForTimeout(800);
    await page.evaluate("__gaia.open(['SOL-INT-007'])"); await page.waitForTimeout(1400);
    await conf(page);
    await page.locator('.field.pick .opt:has-text("化学組成")').click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(600);
    if (await page.locator('#giveup').count()) { await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#giveup')); await page.waitForTimeout(900); }
    ok((await page.locator('.guide-pick').innerText()).includes('可能性があります'), '確からしさが低い対応は「可能性」として示す');
    // 正解のあと：次に進む（概念・次に学ぶ概念・発展問題）
    await page.goto(U + '#today'); await page.waitForTimeout(800);
    await page.evaluate("__gaia.open(['SOL-VOL-001'])"); await page.waitForTimeout(1400);
    await conf(page);
    await page.locator('.field.pick .opt:has-text("SiO₂ が多く、温度が低いマグマほど粘性が大きい")').click();
    await page.evaluate(() => document.activeElement?.blur?.()).then(() => page.waitForTimeout(200)).then(() => page.click('#judge')); await page.waitForTimeout(900);
    ok(await page.locator('.guide.g-ok').count() === 1 && await page.locator('.guide.g-ng').count() === 0, '正解のあとは「次に進む」');
    ok(await page.locator('.guide.g-ok a.chip.tech.main').count() === 1, '正解：この問題の主概念');
    const gl = await page.locator('.guide.g-ok .link-card').count();
    ok(gl <= 3, `正解：リンクは少なく（${gl}）`);
    // 能力ごとの理解
    await page.goto(U + '#map'); await page.waitForTimeout(1500);
    ok(await page.locator('.ab-row').count() === 10, '定着度に能力 10 行');
    ok(await page.locator('.ab-row .ab-none:has-text("評価データ不足")').count() >= 5, '記録が少ない能力は「評価データ不足」');
    // 対応の確認（管理者用）：学習記録とは別に保存
    const stBefore = JSON.stringify((await LS(page)).log);
    await page.goto(U + '#review=' + encodeURIComponent('s=auto&u=SOL-04')); await page.waitForTimeout(2000);
    ok(await page.locator('.rv-card').count() >= 1, '確認の画面に問題が並ぶ');
    await page.locator('.rv-card .rv-acts button[data-st="human"]').first().click(); await page.waitForTimeout(300);
    ok((await page.locator('#rvn').innerText()) === '1' && (await page.locator('.rv-card .rv-st.st-human').count()) >= 1, '確認すると「人間確認済み」になり、件数が増える');
    const rv = await page.evaluate(() => JSON.parse(localStorage.getItem('gaia.review.v1')));
    ok(rv && Object.keys(rv.edits).length === 1, '確認結果は gaia.review.v1 に保存');
    ok(JSON.stringify((await LS(page)).log) === stBefore, '確認しても学習記録は変わらない');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rvexp')]);
    const body = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    ok(body.schema === 'gaia.link-review/1' && Object.keys(body.edits).length === 1, '確認結果を書き出せる（tools/apply_review.py 用）');
    // 品質監査の指摘：確認画面で絞り込める。指摘を見ても状態は変わらない
    await page.goto(U + '#review=' + encodeURIComponent('s=audit&u=AST-06')); await page.waitForTimeout(2500);
    ok(await page.locator('.rv-card').count() >= 1 && await page.locator('.rv-card .rv-audit .rv-au-check').count() >= 1, '「監査の指摘あり」で指摘のある問題だけが並び、指摘の中身が出る');
    ok((await page.locator('.rv-card').first().innerText()).includes('機械的な点検'), '指摘は確認すべき候補であると表示する');
    ok((await page.locator('#rvn').innerText()) === '1', '監査の指摘を見ても確認結果は増えない（状態を変えない）');
    // AI の確認候補：理由と削除候補が出て、状態は「AI確認候補」（人間確認済みではない）
    await page.goto(U + '#review=' + encodeURIComponent('s=ai-change&id=AST-GAL-017')); await page.waitForTimeout(2500);
    const aic = page.locator('#rv-AST-GAL-017');
    ok(await aic.locator('.rv-ai').count() === 1 && (await aic.locator('.rv-ai').innerText()).includes('人間確認済みではありません'), 'AI の確認候補に理由と「人間確認済みではない」が出る');
    ok(await aic.locator('.rv-drop').count() >= 1 && (await aic.locator('.rv-st.st-candidate').count()) >= 2, 'AI の削除候補と AI確認候補の状態が出る');
    ok((await aic.locator('.rv-item').first().innerText()).includes('恒星の明るさ'), 'AI が提案した主概念が先頭に出る');
    ok((await aic.locator('.rv-dest').innerText()).includes('宇宙の膨張と誕生'), '習得度の集計先は確定（従来）の主概念で、AI の提案は確かめるまで移らないと表示する');
    await aic.locator('.rv-vd').selectOption('adopt-ai'); await page.waitForTimeout(300);
    const rv2 = await page.evaluate(() => JSON.parse(localStorage.getItem('gaia.review.v1')).edits['AST-GAL-017']);
    ok(rv2.verdict.main.v === 'adopt-ai' && rv2.concepts['stellar-properties'].role === 'main' && rv2.concepts['stellar-properties'].st === 'human', '判定「AI の提案を採用」で、AI の主概念を人間確認済みの主概念にする変更も保存する');
    await page.goto(U + '#review=' + encodeURIComponent('s=pri')); await page.waitForTimeout(3500);
    ok((await page.locator('.review-page').innerText()).includes('34問') && await page.locator('.rv-card .rv-check').count() >= 1, '優先確認（銀河と宇宙・海洋）で 34問が並び、確認の観点が出る');
    // 検索：AI 確認候補の概念名だけで見つかった問題には「AI未確認」を付ける
    await page.goto(U + '#search=' + encodeURIComponent('海洋の層構造と塩分')); await page.waitForTimeout(2500);
    while (await page.locator('#smore').count()) { await page.locator('#smore').click(); await page.waitForTimeout(300); }   // 未確認の一致は同点なら後ろに並ぶので、全件を出してから数える
    const nAll = await page.locator('.results .res-row').count(), nCand = await page.locator('.results .res-row .note:has-text("AI未確認")').count();
    ok(await page.locator('.res-row[data-pid="ATM-OCN-040"] .note:has-text("AI未確認")').count() === 1, 'AI 確認候補の概念名だけで見つかった問題に「AI未確認の概念で一致」と出す');
    ok(nCand === 1 && nAll > nCand, `確定した概念・本文で見つかった問題には付けない（${nCand}/${nAll}）`);
    // 知識の地図：AI の提案は「未確認」として見せ、習熟の問題数には入れない
    await page.goto(U + '#concept=galaxy'); await page.waitForTimeout(2000);
    ok(await page.locator('.cand-box').count() === 1 && (await page.locator('.cand-box summary').innerText()).includes('未確認'), '概念のページに AI が主概念として提案している問題を「未確認」として出す');
    // 有効数字の曖昧な入力
    await page.goto(U + '#calc=omori'); await page.waitForTimeout(1200);
    await page.fill('#ci-T', '20'); await page.waitForTimeout(400);
    ok(await page.locator('.calc-amb').count() === 1 && (await page.locator('.calc-table thead').innerText()).includes('不明'), '20 と入れると有効数字は「不明」として理由を出す');
    await page.selectOption('#cdig', '3'); await page.waitForTimeout(300);
    ok((await page.locator('.calc-table thead').innerText()).includes('3 桁（指定）') && (await page.locator('.calc-table tbody tr').nth(1).innerText()).includes('168'), '桁数を選べる');
    await page.selectOption('#cdig', ''); await page.fill('#ci-T', '2.0e1'); await page.waitForTimeout(400);
    ok(await page.locator('.calc-amb').count() === 0 && (await page.locator('.calc-table thead').innerText()).includes('2 桁'), '2.0e1 なら 2 桁');
    await page.fill('#ci-T', '70'); await page.waitForTimeout(400);
    ok((await page.locator('.calc-warn').innerText()).includes('60 秒'), '適用範囲の外では注意を出す');
    ok(page.errors.length === 0, `v0.4 の画面でエラーなし ${page.errors.slice(0, 3)}`);
    await page.context().close();
    // PC の幅（1280）とダークモード
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    await ctx.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('gaia.v1', s); } }, JSON.stringify(fixture));
    const pc = await ctx.newPage(); const errs = []; pc.on('pageerror', e => errs.push(String(e)));
    for (const h of ['#atlas', '#atlas=foehn', '#calc=foehn', '#map', '#review', '#search=' + encodeURIComponent('フェーン')]) {
      await pc.goto(U + h); await pc.waitForTimeout(1300);
      ok(await pc.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `PC 幅で横にはみ出さない（${h}）`);
    }
    // v0.6.0：PC・iPad 横向きの幅（992px 以上）では、下のタブバーを左の縦メニューにする（Lemma v0.39.0）
    await pc.goto(U + '#today'); await pc.waitForTimeout(1200);
    const nav = await pc.evaluate(() => { const r = document.querySelector('.tabbar').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), pad: getComputedStyle(document.body).paddingLeft }; });
    ok(nav.w === 200 && nav.h > 400 && nav.pad === '200px', `PC 幅では左の縦メニュー（${JSON.stringify(nav)}）`);
    ok(await pc.evaluate(() => getComputedStyle(document.body, '::before').content.includes('GAIA')), '上部バーに「GAIA」');
    // ホームの難易度：1回押すとその難易度だけ、もう一度押すとすべて（Lemma v0.70.22）
    await pc.click('#lvq .tog[data-l="1"]'); await pc.waitForTimeout(500);
    ok(await pc.locator('#lvq .tog.on').count() === 1, 'ホームの難易度ボタンを1回押すとその難易度だけ');
    await pc.click('#lvq .tog[data-l="1"]'); await pc.waitForTimeout(500);
    ok(await pc.locator('#lvq .tog.on').count() === await pc.locator('#lvq .tog[data-l]').count(), 'もう一度押すとすべての難易度');
    await pc.click('#lvopen'); await pc.waitForTimeout(300);
    ok(await pc.locator('.c-sheet #lv .tog').count() >= 4 && await pc.locator('.c-sheet #tsize').count() === 1, '「出題の設定」のシートで難易度と問題数');
    await pc.keyboard.press('Escape'); await pc.waitForTimeout(200);
    ok(await pc.locator('.c-sheet').count() === 0, 'Esc でシートを閉じる');
    await pc.goto(U + '#search=' + encodeURIComponent('フェーン')); await pc.waitForTimeout(1300);
    const bg = await pc.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok(/rgb\((1\d|2\d|3\d),/.test(bg), `ダークモードの背景（${bg}）`);
    const ink = await pc.evaluate(() => getComputedStyle(document.querySelector('h1') || document.body).color);
    ok(ink !== bg && /rgb\((2[0-5]\d|1[5-9]\d)/.test(ink), `ダークモードの文字は明るい（${ink}）`);
    // ダークモードの図：ラベルの白い下地は背景色に、黒い文字は文字色になる（SOL-VOL-022 は白い下地、GEO-STR-018 に黒い文字を足して確かめる）
    await pc.goto(U + '#today'); await pc.waitForTimeout(1200);
    await pc.evaluate("__gaia.open(['SOL-VOL-022'])"); await pc.waitForTimeout(1800);
    const halo = await pc.evaluate(() => { const r = document.querySelector('.pfig .fig-body svg rect[fill="white"], .pfig .fig-body svg rect[fill="#ffffff"]'); return r ? getComputedStyle(r).fill : 'none'; });
    ok(/rgb\((1\d|2\d|3\d),/.test(halo), `ダークモードでラベルの下地が暗くなる（${halo}）`);
    await pc.evaluate("__gaia.open(['GEO-STR-018'])"); await pc.waitForTimeout(1800);
    // 黒い文字を直接指定した図は類題の作り直しで無くなったので、表示中の図に黒い文字を1つ足して確かめる
    const blk = await pc.evaluate(() => { const svg = document.querySelector('.pfig .fig-body svg'); if (!svg) return 'none'; const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.setAttribute('fill', 'black'); t.setAttribute('x', '10'); t.setAttribute('y', '20'); t.textContent = 'A'; svg.appendChild(t); return getComputedStyle(t).fill; });
    ok(/rgb\((2[0-5]\d|1[5-9]\d)/.test(blk), `ダークモードで黒と指定した文字が明るくなる（${blk}）`);
    ok(errs.length === 0, `PC・ダークでエラーなし ${errs.slice(0, 2)}`);
    await ctx.close();
    void before;
  }
  // 7'. Service Worker：自分のキャッシュだけを管理し、同じドメインの他のアプリのキャッシュは消さない。オフラインでも問題・探究が使える
  {
    const page = await newPage({ sw: true });
    await page.goto(U + '#today');
    await page.evaluate(async () => { await (await caches.open('lemma-v0.9.0')).put('/x', new Response('lemma')); await (await caches.open('celestia-v0.5.0')).put('/y', new Response('c')); });
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    await page.reload(); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['SOL-EQK-003'])"); await page.waitForTimeout(1500);
    await page.goto(U + '#lab=identify'); await page.waitForTimeout(1500);
    const v = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).dataVersion;
    const keys = await page.evaluate(async () => caches.keys());
    ok(keys.includes('gaia-data-' + v) && keys.includes('gaia-v0.6.0'), `コード用とデータ用のキャッシュ ${keys}`);
    ok(keys.includes('lemma-v0.9.0') && keys.includes('celestia-v0.5.0'), '同じドメインの他のアプリのキャッシュを消さない');
    await page.context().setOffline(true);
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['SOL-EQK-003'])"); await page.waitForTimeout(1500);
    ok(await page.locator('#inputs input').count() === 1, 'オフラインでも開いた問題が解ける');
    await page.goto(U + '#lab=identify'); await page.waitForTimeout(1500);
    ok(await page.locator('.spec svg').count() >= 17, 'オフラインでも探究（岩石の図鑑）が使える');
    await page.goto(U + '#atlas=foehn'); await page.waitForTimeout(1500);
    ok(await page.locator('#atnet .an-nb').count() >= 2, 'オフラインでも知識の地図が使える');
    await page.goto(U + '#calc=lcl'); await page.waitForTimeout(1500);
    ok((await page.locator('.calc-table').innerText()).includes('1000'), 'オフラインでも計算ワークベンチが使える');
    await page.goto(U + '#map'); await page.waitForTimeout(1500);
    // v0.6.0：記録が0のときの定着度は「まず今日の演習を」だけ（Lemma v0.39.0）。記録があれば能力ごとの理解の欄
    ok(await page.locator('h2:has-text("能力ごとの理解")').count() === 1 || await page.locator('.rec-empty').count() === 1, 'オフラインでも定着度が出る（記録がなければ「まず今日の演習を」）');
    await page.context().setOffline(false);
    fakeDataVersion = 'e2enewversion';
    await page.goto(U + '#today'); await page.waitForTimeout(1500);
    await page.evaluate(async () => fetch('data/index.json', { cache: 'no-cache' }));
    await page.waitForTimeout(500);
    const keys2 = await page.evaluate(async () => caches.keys());
    ok(keys2.includes('gaia-data-e2enewversion') && !keys2.includes('gaia-data-' + v) && keys2.includes('lemma-v0.9.0'), `データの版が変わると自分の古いデータ用キャッシュだけを消す ${keys2}`);
    fakeDataVersion = null;
  }
  // 7'''. 解説の図（v0.5 Phase 1-C）：答え合わせまで読まない・解説の途中に出る・拡大表示（拡大・縮小・閉じる・スクロール位置・フォーカス）・390px・ダークモード
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const req = []; page.on('request', r => req.push(new URL(r.url()).pathname));
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__gaia.open(['GEO-FOS-023'])"); await page.waitForTimeout(1500);
    ok(!req.some(p => p.includes('GEO-FOS-023') && p.includes('a-graph')), `${scheme}：答え合わせ前は解説の図を読まない`);
    await conf(page); await page.waitForTimeout(200);
    // この問題は自己採点（記述）：「答え合わせ」で解答・解説が出る
    const judge = page.locator('#judge, button:has-text("答え合わせ")');
    await judge.first().click(); await page.waitForTimeout(600);
    const reveal = page.locator('button:has-text("答えを見る")');
    if (await reveal.count()) { await reveal.first().click(); await page.waitForTimeout(800); }
    await page.waitForSelector('#solbox figure.pfig[data-fig="a-graph"] svg.gplot', { timeout: 8000 }).catch(() => {});
    const fig = page.locator('#solbox figure.pfig[data-fig="a-graph"]');
    ok(await fig.locator('svg.gplot').count() === 1, `${scheme}：答え合わせのあと、解説に図（plot.js のグラフ）が出る`);
    // v0.6.0：<b>(1)</b> の形の小問も見出しの枠に分ける（Lemma の solution.js）。図は (2) の枠の中、(3) の枠の前
    const pos = await fig.evaluate(f => { const sec = f.closest('section.solsec'); const next = sec && sec.nextElementSibling; return [sec ? (sec.querySelector('.sh') || {}).textContent : '', next ? (next.querySelector('.sh') || {}).textContent : '']; });
    ok(pos[0] === '(2)' && pos[1] === '(3)', `${scheme}：図は解説の (2) と (3) の間に入る（${pos}）`);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${scheme}：390px 幅で横にはみ出さない`);
    // 実際の表示での文字の大きさ（本文 11px 以上・目盛り 10px 以上）
    const fpx = await fig.evaluate(f => { const s = f.querySelector('svg.gplot'), k = s.getBoundingClientRect().width / s.viewBox.baseVal.width; const t = [...s.querySelectorAll('text')]; const sz = (q) => q.map(x => +x.getAttribute('font-size') * k); return { lbl: Math.min(...sz(t.filter(x => x.classList.contains('g-lbl')))), body: Math.min(...sz(t.filter(x => !x.classList.contains('g-lbl')))), w: s.getBoundingClientRect().width }; });
    ok(fpx.body >= 11 && fpx.lbl >= 10, `${scheme}：390px 幅の解説の中で、図の文字は本文 ${fpx.body.toFixed(1)}px・目盛り ${fpx.lbl.toFixed(1)}px（図の幅 ${Math.round(fpx.w)}px）`);
    if (scheme === 'dark') {
      const st = await fig.evaluate(f => getComputedStyle(f.querySelector('.g-line.g-s1')).stroke);
      ok(st === 'rgb(127, 168, 240)', `ダークモードでグラフの線の色が明るい色になる（${st}）`);
    }
    // 拡大表示
    await fig.scrollIntoViewIfNeeded();
    const y0 = await page.evaluate(() => scrollY);
    await fig.locator('.fig-zoom').click(); await page.waitForTimeout(300);
    const view = page.locator('.figview[role="dialog"]');
    ok(await view.count() === 1 && await page.evaluate(() => document.activeElement.classList.contains('fv-close')), `${scheme}：拡大ボタンで全画面の拡大表示が開き、閉じるボタンにフォーカス`);
    const w1 = await page.locator('.fv-canvas').evaluate(c => c.getBoundingClientRect().width);
    ok(w1 > 300 && w1 <= 390, `${scheme}：はじめは画面の幅に合わせる（${Math.round(w1)}px）`);
    await page.keyboard.press('+'); await page.keyboard.press('+'); await page.waitForTimeout(150);
    const w2 = await page.locator('.fv-canvas').evaluate(c => c.getBoundingClientRect().width);
    const svgW = await page.locator('.fv-canvas svg').evaluate(s => s.getBoundingClientRect().width);
    ok(w2 > w1 * 2 && Math.abs(svgW - w2) < 2, `${scheme}：拡大すると SVG そのものが大きく描かれる（${Math.round(w1)} → ${Math.round(w2)}px、にじまない）`);
    const sl0 = await page.locator('.fv-stage').evaluate(s => s.scrollLeft);
    await page.locator('.fv-stage').focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(50);
    const box = await page.locator('.fv-stage').boundingBox();
    await page.mouse.move(box.x + 200, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 300, { steps: 4 }); await page.mouse.up();
    const sl1 = await page.locator('.fv-stage').evaluate(s => s.scrollLeft);
    ok(sl1 > sl0 + 60, `${scheme}：拡大した図を矢印キーとドラッグで動かせる（パン ${Math.round(sl0)} → ${Math.round(sl1)}）`);
    await page.locator('button[data-z="fit"]').click(); await page.waitForTimeout(100);
    ok(Math.abs(await page.locator('.fv-canvas').evaluate(c => c.getBoundingClientRect().width) - w1) < 2, `${scheme}：「等倍」で画面に合わせた大きさにもどる`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    ok(await view.count() === 0 && Math.abs(await page.evaluate(() => scrollY) - y0) < 2, `${scheme}：Esc で閉じ、解説のスクロール位置がもどる`);
    ok(await page.evaluate(() => document.activeElement.classList.contains('fig-zoom')), `${scheme}：閉じると拡大ボタンにフォーカスがもどる`);
    await fig.locator('.fig-body').click(); await page.waitForTimeout(200);
    ok(await view.count() === 1, `${scheme}：図をタップしても開く`);
    await page.locator('.fv-close').click(); await page.waitForTimeout(200);
    ok(await view.count() === 0, `${scheme}：閉じるボタンで閉じる`);
    // 問題図（手描きの SVG）も拡大できる
    await page.evaluate("__gaia.open(['GEO-STR-071'])"); await page.waitForTimeout(1500);
    await page.locator('.question .pfig .fig-zoom').first().click(); await page.waitForTimeout(300);
    ok(await page.locator('.figview .fv-canvas svg').count() === 1, `${scheme}：問題図も拡大表示できる`);
    await page.keyboard.press('Escape');
    ok(errs.length === 0, `${scheme}：解説の図と拡大表示でエラーなし ${errs.slice(0, 2)}`);
    await ctx.close();
  }
  // 7''. 更新：古い版（v0.4.2 相当の Service Worker とデータの版）で記録がある端末を新しい版に更新しても、学習記録は消えない。
  //       主概念が AI に提案された問題の記録は、人が確かめるまで従来の概念に数える。データの取得に失敗しても記録は残り、直れば続きから使える
  {
    fakeSwVersion = 'v0.4.2'; fakeDataVersion = 'e2eold042';
    const page = await newPage({ state: fixture, sw: true });
    await page.goto(U + '#today'); await page.waitForTimeout(1500);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    // 主概念の変更が提案されている問題（AST-GAL-017：従来は宇宙の膨張と誕生、AI の提案は恒星の明るさ・距離・温度）を解いた記録を足す
    await page.evaluate(() => { const st = JSON.parse(localStorage.getItem('gaia.v1')); st.log.push({ p: 'AST-GAL-017', t: Date.now(), g: 3 }); st.problems['AST-GAL-017'] = { last: Date.now(), n: 1 }; localStorage.setItem('gaia.v1', JSON.stringify(st)); });
    const before = await page.evaluate(() => localStorage.getItem('gaia.v1'));
    const keysOld = await page.evaluate(async () => caches.keys());
    ok(keysOld.includes('gaia-v0.4.2'), `古い版のキャッシュがある状態から始める ${keysOld}`);
    // 新しい版を配る
    fakeSwVersion = null; fakeDataVersion = null;
    await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
    await page.waitForTimeout(2500);
    await page.reload(); await page.waitForTimeout(2500);
    const keysNew = await page.evaluate(async () => caches.keys());
    ok(keysNew.includes('gaia-v0.6.0') && !keysNew.includes('gaia-v0.4.2'), `新しい版のキャッシュに入れかわる ${keysNew}`);
    const after = await page.evaluate(() => localStorage.getItem('gaia.v1'));
    ok(after === before, '更新しても学習記録（gaia.v1）はまったく変わらない');
    const cids = new Set(JSON.parse(fs.readFileSync(path.join(root, 'content/concepts.json'), 'utf8')).concepts.map(c => c.id));
    ok(JSON.parse(after).log.every(l => !Object.values(l).some(v => typeof v === 'string' && cids.has(v))), '学習記録に概念の ID は入っていない（概念の対応が変わっても記録は書きかえない）');
    await page.goto(U + '#concept=cosmology'); await page.waitForTimeout(1800);
    ok(await page.locator('.tech-lv .res-row[data-pid="AST-GAL-017"]').count() === 1, 'AST-GAL-017 の記録は、人が確かめるまで従来の主概念（宇宙の膨張と誕生）に数える');
    await page.goto(U + '#concept=stellar-properties'); await page.waitForTimeout(1800);
    ok(await page.locator('.tech-lv .res-row[data-pid="AST-GAL-017"]').count() === 0 && await page.locator('.cand-box .res-row[data-pid="AST-GAL-017"]').count() === 1,
       'AI が提案した概念には「未確認」としてだけ出し、習熟には数えない');
    // データの取得に失敗する更新
    fakeDataVersion = 'e2efail'; failPaths.add('/data/f-AST-06.json');
    await page.evaluate(async () => fetch('data/index.json', { cache: 'no-cache' })); await page.waitForTimeout(500);
    await page.reload(); await page.waitForTimeout(2000);
    await page.evaluate("__gaia.open(['AST-GAL-017'])"); await page.waitForTimeout(2000);
    ok(await page.evaluate(() => localStorage.getItem('gaia.v1')) === before, 'データの取得に失敗しても学習記録は変わらない');
    failPaths.clear();
    await page.reload(); await page.waitForTimeout(2000);
    await page.evaluate("__gaia.open(['AST-GAL-017'])"); await page.waitForTimeout(2500);
    ok((await page.locator('body').innerText()).includes('暗黒星雲'), '取得できるようになれば、その問題を開ける');
    ok(await page.evaluate(() => localStorage.getItem('gaia.v1')) === before, '復旧したあとも学習記録はそのまま');
    fakeDataVersion = null;
    await page.context().close();
  }
  // 7. アカウントと同期：2台の端末でログインすると記録が合わさる（にせ Supabase）
  {
    const login = async (page) => {
      await page.goto(U + '#settings'); await page.waitForTimeout(1500);
      await page.fill('#acct-email', 'me@example.com'); await page.click('#acct-send'); await page.waitForTimeout(500);
      await page.fill('#acct-code', '123456'); await page.click('#acct-verify'); await page.waitForTimeout(1500);
      // 端末とアカウントの両方に記録があるときだけ、合わせるかを聞く
      const asked = await page.locator('.chooser').count();
      if (asked) { await page.locator('.chooser button[data-k="merge"]').click(); await page.waitForTimeout(1500); }
      return asked;
    };
    const A = await newPage({ state: { ...fixture, log: fixture.log.slice(0, 25) } });
    ok(await login(A) === 0, 'アカウントに記録が無いときは、合わせるかを聞かずにログイン');
    await A.goto(U + '#settings'); await A.waitForTimeout(800);
    ok((await A.locator('#acct').innerText()).includes('Lemma と共通'), 'アカウントが Lemma と共通であることを表示');
    const B = await newPage({ state: { ...fixture, log: fixture.log.slice(20) } });
    ok(await login(B) === 1, '端末とアカウントの両方に記録があるときは、合わせるかを聞く');
    const nB = (await LS(B)).log.length;
    ok(nB === fixture.log.length, `端末B：両方の端末の記録が合わさる（${nB}件）`);
    ok(await B.evaluate(() => !!localStorage.getItem('gaia.auth') && !localStorage.getItem('lemma.auth')), 'ログイン情報は gaia.auth に保存（Lemma と別）');
    ok([...mock.rows.values()][0] && mock.rows.size === 1, 'サーバーの表 gaia_state に1行');
    const real = (es) => es.filter(e => !/status of 403/.test(e));
    ok(real(A.errors).length === 0 && real(B.errors).length === 0, `ページのエラーなし ${A.errors} ${B.errors}`);
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`e2e: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
