// 図の自動品質監査（Phase 1-D）と再作図の分類（Phase 1-E）
//
//   NODE_PATH=$(npm root -g) node tools/audit_figures.mjs        content/figure_audit.json と docs/figure-audit.md を書く
//   NODE_PATH=$(npm root -g) node tools/audit_figures.mjs --only GEO-STR-070,SOL-VOL-022   一部の問題だけ（書き出さずに表示）
//
// 図を本物のブラウザ（playwright の chromium。e2e と同じ）でアプリの CSS ごと描き、実際の表示で測る。
//   ・文字の実際の大きさ（390px 幅の端末：問題文の図は幅 350px、解説の図は 278px で表示）
//   ・文字のはみ出し（図の表示領域の外）
//   ・文字どうしの重なり（同じ文字を重ねて描いた縁取りは除く）
//   ・文字と背景のコントラスト（ライト・ダークの両方）
//   ・グラフらしい図の軸の単位（[ ] か（ ）の単位が見つからない）
//   ・読み上げの説明（alt）の長さ、同じ問題の中での重複
//   ・解答図の表示タイミング（問題文から参照していない・解説で使っている）
// 結果は「人が確かめるべき候補」で、正誤の判定ではない。人間確認済みとしても扱わない。
// 測った値はフォントによって少し変わる（環境が違うと数が揺れる）ので、テストでは結果のファイルとの完全一致を求めない。
//
// 分類（classify）。番号が大きいものを優先して1つだけ付ける
//   5 要確認：問題・解説の内容を確かめるべき（品質監査の図の記号の指摘、読み上げの説明がない）
//   4 再作図：作図仕様で描き直すべき（生成器の候補があるか、グラフ・断面・地図の図で、文字の中央値が 8px 未満、または 8px 未満の文字が 8個以上）
//   3 一部修正：はみ出し・重なり・低いコントラスト・単位の欠落・短すぎる説明（描き直さず直せる）
//   2 拡大表示で十分：文字は小さい（最小 9px 未満か中央値 10px 未満）が、ほかの問題はない
//   1 問題なし
import fs from 'fs';
import path from 'path';
import http from 'http';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DISPLAY = { question: 350, answer: 278 };
export const LIMITS = { small: 9, tiny: 8, median: 10, redrawMedian: 8, redrawTinyCount: 8, contrast: 3, overlap: 0.3, altMin: 8 };
const LEVEL = { 0: '基礎', 1: '標準', 2: '入試基礎', 3: '入試標準' };

// 作図仕様の生成器の候補（図の説明・問題のテーマの語から）
const GENS = [
  [/走時|大森|震央距離/, 'traveltime・refraction'],
  [/半減期|放射|壊変|年代測定/, 'decay'],
  [/HR ?図|主系列|絶対等級.*表面温度|スペクトル型/, 'hr'],
  [/水温|塩分|T-S|水塊/, 'ts・plot'],
  [/気温.*高度|高度.*気温|断熱|フェーン|気温減率|雲頂|凝結高度/, 'profile'],
  [/柱状図/, 'columns'],
  [/地質断面|断面図|露頭/, 'section'],
  [/地形図|等高線/, 'topo'],
  [/天気図|等圧線|前線/, 'weather'],
  [/グラフ|曲線|変化/, 'plot'],
];
export const genFor = (text) => (GENS.find(([re]) => re.test(text)) || [null, null])[1];

// 1つの図の測定結果から問題点と分類を決める（ブラウザを使わない部分。tests/figure_audit.test.mjs で検査）
export function classify(m) {
  const issues = [];
  const f = m.fonts.slice().sort((a, b) => a - b);
  const min = f.length ? f[0] : null, med = f.length ? f[Math.floor(f.length / 2)] : null;
  const tiny = f.filter(v => v < LIMITS.tiny).length;
  if (m.overflow.length) issues.push(['overflow', `表示領域の外に出る文字 ${m.overflow.length}（${m.overflow.slice(0, 3).join('・')}）`]);
  if (m.overlaps.length) issues.push(['overlap', `重なる文字 ${m.overlaps.length}組（${m.overlaps.slice(0, 2).map(p => p.join('／')).join('、')}）`]);
  const low = [['light', m.contrast.light], ['dark', m.contrast.dark]].filter(([, c]) => c !== null && c < LIMITS.contrast);
  if (low.length) issues.push(['contrast', `背景とのコントラストが低い（${low.map(([k, c]) => `${k === 'light' ? 'ライト' : 'ダーク'} ${c.toFixed(1)}:1`).join('・')}）`]);
  if (m.graphLike && !m.unit) issues.push(['unit', 'グラフらしい図だが、軸の単位（[ ] か（ ））が見つからない']);
  if (!m.alt || m.alt.length < LIMITS.altMin) issues.push(['alt', `読み上げの説明が短い（${(m.alt || '').length}字）`]);
  if (m.altDup) issues.push(['alt', '同じ問題の別の図と読み上げの説明が同じ']);
  if (m.timing) issues.push(['timing', m.timing]);
  const smallText = min !== null && (min < LIMITS.small || med < LIMITS.median);
  if (smallText) issues.push(['small', `文字が小さい（最小 ${min.toFixed(1)}px・中央値 ${med.toFixed(1)}px、8px 未満 ${tiny}個）`]);
  let cls = 1;
  if (smallText) cls = 2;
  if (issues.some(([k]) => ['overflow', 'overlap', 'contrast', 'unit', 'alt'].includes(k))) cls = 3;
  // 描き直す価値がある：作図仕様の生成器がある図（グラフ・断面・地図・天気図など）か、グラフらしい図
  const drawable = m.graphLike || !!m.gen || ['graph', 'section', 'map'].includes(m.kind);
  if (min !== null && drawable && (med < LIMITS.redrawMedian || tiny >= LIMITS.redrawTinyCount)) cls = 4;
  if (m.contentFlag || !m.alt || m.timing) cls = 5;
  return { cls, issues, fontMin: min, fontMed: med, tiny };
}

// 優先度（再作図・一部修正の順番）：学習上の重要さ（問題図・難易度）× 読みにくさ
export function priority(m, c) {
  const lv = { 0: 1, 2: 1.5, 1: 2, 3: 3 }[m.level] ?? 1;
  const role = m.role === 'question' ? 1.5 : 1;   // 問題図は解くのに必要
  const bad = c.fontMed === null ? 0 : Math.max(0, 11 - c.fontMed) + c.tiny * 0.3 + (m.overlaps.length + m.overflow.length) * 1.5;
  return +(lv * role * (1 + bad)).toFixed(2);
}

function contentTypes(p) { return { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(p)] || 'application/octet-stream'; }

// ブラウザで図を描いて測る。figs：[{ key, svg, role, paper }] → { key: 測定結果 }
export async function measure(figs, { chromium } = {}) {
  chromium = chromium || createRequire(import.meta.url)('playwright').chromium;
  const server = http.createServer((q, r) => {
    let p = decodeURIComponent(q.url.split('?')[0]);
    if (p === '/') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/css/style.css"></head><body><main id="m" style="padding:20px"></main></body></html>'); }
    const f = path.join(root, p);
    if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': contentTypes(f) }); fs.createReadStream(f).pipe(r);
  });
  await new Promise(res => server.listen(0, res));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const out = {};
  try {
    for (const scheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 420, height: 900 }, colorScheme: scheme });
      await page.goto(url);
      await page.evaluate((s) => document.documentElement.setAttribute('data-theme', s), scheme);
      for (const fg of figs) {
        const r = await page.evaluate(({ fg, W, LIM }) => {
          const m = document.getElementById('m');
          const ans = fg.role === 'answer';
          m.innerHTML = `<figure class="pfig${ans ? ' fig-answer' : ''}" style="width:${W + (ans ? 18 : 0)}px;margin:0"><div class="fig-body${fg.paper ? ' paper' : ''}" style="width:${W}px">${fg.svg}</div></figure>`;
          const body = m.querySelector('.fig-body'), svg = body.querySelector('svg');
          if (!svg) return { error: 'svg がない' };
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.style.width = '100%'; svg.style.height = 'auto'; svg.style.display = 'block';
          const box = svg.getBoundingClientRect();
          const vbW = svg.viewBox.baseVal && svg.viewBox.baseVal.width ? svg.viewBox.baseVal.width : box.width;
          const k = box.width / vbW;
          // 背景の色：紙なら白、そうでなければ枠をさかのぼって最初の不透明な色
          const parse = (c) => { const x = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c) || /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/.exec(c); if (!x) return null; const sc = c.startsWith('color(') ? 255 : 1; return { r: +x[1] * sc, g: +x[2] * sc, b: +x[3] * sc, a: x[4] === undefined ? 1 : +x[4] }; };
          let bg = null;
          for (let e = body; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) { bg = c; break; } if (c && c.a > 0 && !bg) bg = null; }
          bg = bg || parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255 };
          const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
          const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
          const texts = [...svg.querySelectorAll('text')].filter(t => t.textContent.trim() && !t.closest('defs, mask, clipPath, symbol'));
          const items = texts.map(t => {
            const rc = t.getBoundingClientRect();
            const cs = getComputedStyle(t);
            const fill = parse(cs.fill);
            const op = +cs.opacity * +(cs.fillOpacity || 1);
            return { t: t.textContent.trim().slice(0, 24), x: rc.left, y: rc.top, w: rc.width, h: rc.height, fs: parseFloat(cs.fontSize) * k * (rc.height && t.getCTM ? 1 : 1), fill, op, stroke: cs.stroke !== 'none' && parseFloat(cs.strokeWidth) > 1.5 && cs.fill === cs.stroke };
          });
          const fonts = items.filter(i => i.w > 0).map(i => Math.round(i.fs * 100) / 100);
          const overflow = items.filter(i => i.w > 0 && (i.x < box.left - 2 || i.y < box.top - 2 || i.x + i.w > box.right + 2 || i.y + i.h > box.bottom + 2)).map(i => i.t);
          const overlaps = [];
          const vis = items.filter(i => i.w > 0 && i.h > 0 && !i.stroke);
          for (let a = 0; a < vis.length; a++) for (let b = a + 1; b < vis.length; b++) {
            const p = vis[a], q = vis[b];
            if (p.t === q.t && Math.abs(p.x - q.x) < 2 && Math.abs(p.y - q.y) < 2) continue;   // 縁取りのために同じ文字を重ねたもの
            const ix = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), iy = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
            if (ix <= 0 || iy <= 0) continue;
            // 文字の外接矩形は上下に余白があるので、高さは 0.7 倍で比べる
            const ih = Math.min(p.y + p.h * 0.85, q.y + q.h * 0.85) - Math.max(p.y + p.h * 0.15, q.y + q.h * 0.15);
            if (ih <= 0) continue;
            if (ix * ih > LIM.overlap * Math.min(p.w * p.h * 0.7, q.w * q.h * 0.7)) overlaps.push([p.t, q.t]);
          }
          const cons = items.filter(i => i.fill && i.fill.a * i.op > 0.4).map(i => ratio(i.fill, bg));
          const nums = items.filter(i => /^[-−+]?\d+(\.\d+)?$/.test(i.t)).length;
          const unit = items.some(i => /[[［(（]\s*[^\]］)）]*(m|km|s|秒|分|時間|℃|°C|K|年|億|万|hPa|%|g|kg|cm|mm|au|光年|pc|Hz|‰|psu|W|J|日|等級)[^\]］)）]*[\]］)）]/.test(i.t))
            || items.some(i => /^(m|km|s|℃|°C|K|hPa|%|cm|mm|年|億年|万年|km\/s|g\/cm³|kg\/m³)$/.test(i.t));
          const r0 = svg.querySelector('rect:not([fill])');   // fill を書いていない図形の実際の塗り（CSS の既定の色の置きかえの検査用）
          return { vbW, k, fonts, overflow, overlaps: overlaps.slice(0, 12), contrast: cons.length ? Math.min(...cons) : null, nText: items.length, nums, unit, rectFill: r0 ? getComputedStyle(r0).fill : null };
        }, { fg, W: DISPLAY[fg.role] || DISPLAY.question, LIM: LIMITS });
        if (!out[fg.key]) out[fg.key] = { ...r, contrast: {} };
        out[fg.key].contrast[scheme] = r.contrast;
        if (scheme === 'light') Object.assign(out[fg.key], { ...r, contrast: out[fg.key].contrast });
      }
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  return out;
}

function loadFigures(only) {
  const audit = JSON.parse(fs.readFileSync(path.join(root, 'content/audit.json'), 'utf8')).problems;
  const list = [];
  for (const fld of fs.readdirSync(path.join(root, 'content/problems')).sort()) {
    for (const pid of fs.readdirSync(path.join(root, 'content/problems', fld)).sort()) {
      if (only && !only.includes(pid)) continue;
      const dir = path.join(root, 'content/problems', fld, pid);
      const pj = path.join(dir, 'problem.json');
      if (!fs.existsSync(pj)) continue;
      const p = JSON.parse(fs.readFileSync(pj, 'utf8'));
      const st = JSON.stringify(p.statement);
      const solRefs = p.solutions.flatMap(s => s.blocks.filter(b => b.type === 'figure').map(b => b.ref));
      const flags = (audit[pid] || []).filter(([k]) => k === 'fig-label').map(([, m]) => m);
      const alts = p.figures.map(f => f.alt);
      for (const f of p.figures) {
        if (f.format !== 'svg') continue;
        const svg = fs.readFileSync(path.join(dir, f.src), 'utf8');
        let timing = '';
        // 前の図（置換済み）は測って残すが、表示のタイミングの点検と集計からは外す（設計 12 章）
        if (f.supersededBy) { list.push({ key: `${pid}/${f.id}`, pid, fig: f.id, src: `${fld}/${pid}/${f.src}`, role: f.role, kind: f.kind, level: p.level, topic: p.topic, alt: f.alt || '',
          altDup: false, timing: '', contentFlag: '', generated: fs.existsSync(path.join(dir, f.src.replace(/\.svg$/, '.fig.json'))), svg, paper: !svg.includes('currentColor'),
          gen: genFor(`${f.alt} ${p.topic}`), supersededBy: f.supersededBy }); continue; }
        if (f.role === 'answer' && st.includes(`"${f.id}"`)) timing = '解答図を問題文が参照している（答え合わせ前に出る）';
        if (f.role === 'answer' && !solRefs.includes(f.id)) timing = '解答図が解説で使われていない';
        list.push({
          key: `${pid}/${f.id}`, pid, fig: f.id, src: `${fld}/${pid}/${f.src}`, role: f.role, kind: f.kind, level: p.level, topic: p.topic, alt: f.alt || '',
          altDup: alts.filter(a => a && a === f.alt).length > 1, timing, contentFlag: f.role === 'question' && flags.length ? flags.join('／') : '',
          generated: fs.existsSync(path.join(dir, f.src.replace(/\.svg$/, '.fig.json'))),
          svg, paper: !svg.includes('currentColor'),
          gen: genFor(`${f.alt} ${p.topic}`),
        });
      }
    }
  }
  return list;
}

function report(all) {
  const rows = all.filter(r => !r.supersededBy);
  const n = rows.length, by = (c) => rows.filter(r => r.cls === c);
  const name = { 1: '問題なし', 2: '拡大表示で十分', 3: '一部修正', 4: '再作図', 5: '要確認（内容）' };
  const iss = {};
  for (const r of rows) for (const [k] of r.issues) iss[k] = (iss[k] || 0) + 1;
  const L = [
    '# 図の自動品質監査（Phase 1-D）と再作図の分類（Phase 1-E）', '',
    '`NODE_PATH=$(npm root -g) node tools/audit_figures.mjs` が、図を本物のブラウザでアプリの CSS ごと描いて測った結果。',
    '基準・分類の規則は `tools/audit_figures.mjs` の先頭と `docs/figure-redraw-plan.md`。',
    '人が確かめるべき候補であって、正誤の判定ではない。人間確認済みとしても扱わない。フォントの違いで数は少し揺れる。', '',
    `対象：SVG の図 ${n}枚（問題図 ${rows.filter(r => r.role === 'question').length}・解答図 ${rows.filter(r => r.role === 'answer').length}）。表示幅は問題文の図 ${DISPLAY.question}px・解説の図 ${DISPLAY.answer}px（390px 幅の端末）。`, '',
    '## 分類', '', '| 分類 | 枚数 | うち問題図 |', '|---|---|---|',
    ...[1, 2, 3, 4, 5].map(c => `| ${c} ${name[c]} | ${by(c).length} | ${by(c).filter(r => r.role === 'question').length} |`), '',
    '## 指摘の種類（1枚に複数あり）', '', '| 指摘 | 枚数 |', '|---|---|',
    ...Object.entries({ small: '文字が小さい', overflow: 'はみ出し', overlap: '文字の重なり', contrast: 'コントラスト', unit: '単位の欠落', alt: '読み上げの説明', timing: '表示のタイミング' }).map(([k, v]) => `| ${v} | ${iss[k] || 0} |`), '',
    '## 4 再作図（優先度の高い順）', '', '| 優先度 | 図 | 種類 | 難易度 | 文字（最小・中央値） | 生成器の候補 | 理由 |', '|---|---|---|---|---|---|---|',
    ...by(4).sort((a, b) => b.pri - a.pri).map(r => `| ${r.pri} | ${r.key} | ${r.role === 'question' ? '問題図' : '解答図'}・${r.kind} | ${LEVEL[r.level]} | ${r.fontMin?.toFixed(1)}・${r.fontMed?.toFixed(1)}px | ${r.gen || '—'} | ${r.issues.map(i => i[1]).join('／')} |`), '',
    '## 3 一部修正', '', '| 優先度 | 図 | 指摘 |', '|---|---|---|',
    ...by(3).sort((a, b) => b.pri - a.pri).map(r => `| ${r.pri} | ${r.key} | ${r.issues.filter(i => i[0] !== 'small').map(i => i[1]).join('／')} |`), '',
    '## 5 要確認（問題・解説の内容）', '',
    ...(by(5).length ? by(5).map(r => `- ${r.key}：${[r.contentFlag, r.timing, r.alt ? '' : '読み上げの説明がない'].filter(Boolean).join('／')}`) : ['なし']), '',
  ];
  return L.join('\n') + '\n';
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
  const figs = loadFigures(only);
  const t0 = Date.now();
  const M = await measure(figs.map(f => ({ key: f.key, svg: f.svg, role: f.role, paper: f.paper })));
  const rows = figs.map(f => {
    const m = { ...f, ...M[f.key] };
    m.graphLike = f.kind === 'graph' || (M[f.key].nums >= 6) || /グラフ|曲線/.test(f.alt);
    const c = classify(m);
    return { key: f.key, src: f.src, role: f.role, kind: f.kind, level: f.level, generated: f.generated, gen: f.gen,
      vbW: Math.round(M[f.key].vbW), nText: M[f.key].nText, graphLike: m.graphLike, unit: M[f.key].unit,
      contrast: { light: M[f.key].contrast.light && +M[f.key].contrast.light.toFixed(2), dark: M[f.key].contrast.dark && +M[f.key].contrast.dark.toFixed(2) },
      overflow: M[f.key].overflow, overlaps: M[f.key].overlaps, cls: c.cls, fontMin: c.fontMin && +c.fontMin.toFixed(2), fontMed: c.fontMed && +c.fontMed.toFixed(2), tiny: c.tiny,
      issues: c.issues, pri: priority(m, c), contentFlag: f.contentFlag, timing: f.timing, alt: f.alt, ...(f.supersededBy ? { supersededBy: f.supersededBy } : {}) };
  });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  if (only) { for (const r of rows) console.log(JSON.stringify(r)); return; }
  const out = { schema: 'gaia.figure-audit/1', note: 'tools/audit_figures.mjs が作る。図をブラウザで描いて測った結果（人が確かめるべき候補。正誤の判定ではない）。手で書きかえない',
    display: DISPLAY, limits: LIMITS, figures: Object.fromEntries(rows.map(r => [r.key, { ...r, key: undefined }])) };
  fs.writeFileSync(path.join(root, 'content/figure_audit.json'), JSON.stringify(out, null, 1) + '\n');
  fs.writeFileSync(path.join(root, 'docs/figure-audit.md'), report(rows));
  const cur = rows.filter(r => !r.supersededBy), nOld = rows.length - cur.length;
  const cnt = [1, 2, 3, 4, 5].map(c => cur.filter(r => r.cls === c).length);
  console.log(`図 ${cur.length}枚${nOld ? `（ほかに前の図 ${nOld}枚：測るが集計から外す）` : ''}を ${sec} 秒で測りました：問題なし ${cnt[0]}・拡大表示で十分 ${cnt[1]}・一部修正 ${cnt[2]}・再作図 ${cnt[3]}・要確認 ${cnt[4]}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exit(1); });
