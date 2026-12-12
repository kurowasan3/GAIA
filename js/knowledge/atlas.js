// 知識の地図（#atlas：全体像、#atlas=概念ID：その概念のまわり）と、概念ページの「つながり」欄
//   計算は graph.js（画面に依存しない）。ここは表示だけ。
import { REL, REL_ORDER, neighbors, relLabel, relShort, band, broaderOf, narrowerOf, fieldTiers, fieldLinks, searchAll, TYPE_NAME, norm } from './graph.js';

export const FILE_VERSION = '0.4.4';

const FIELD_ORDER = ['SOL', 'GEO', 'ATM', 'AST'];
const FIELD_NAME = { SOL: '固体地球', GEO: '地層・岩石と地球の歴史', ATM: '大気と海洋', AST: '宇宙' };
const STATUS_CLS = { none: 'an-none', learning: 'an-learning', review: 'an-review', mastered: 'an-mastered' };

// ctx：{ esc, math, status(id) → 'none'|'learning'|'review'|'mastered', STATUS, count(id) → 問題数, prefs, save, toast }
export function renderAtlas(view, G, ctx, arg) {
  const id = arg && G.concepts.has(arg) ? arg : null;
  if (id) return focusView(view, G, ctx, id);
  return overview(view, G, ctx);
}

function searchBox(G, ctx, idp) {
  const e = ctx.esc;
  const names = [...G.concepts.values()].flatMap(c => [c.name, ...(c.aka || [])]);
  const terms = Object.values(G.terms).map(t => t.name);
  return `<form class="search atlas-search" id="${idp}f" role="search"><input id="${idp}q" type="search" list="${idp}dl" placeholder="概念・用語で探す（例：フェーン、付加体、HR図）" autocomplete="off" aria-label="知識の地図の中を探す"><button class="btn">探す</button>
    <datalist id="${idp}dl">${[...new Set([...names, ...terms])].map(n => `<option value="${e(n)}"></option>`).join('')}</datalist></form>`;
}
function bindSearch(G, ctx, idp) {
  const f = document.getElementById(idp + 'f');
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = document.getElementById(idp + 'q').value.trim();
    if (!q) return;
    const hit = searchAll(G, q, { limit: 10 });
    const c = hit.find(h => h.type === 'concept') || null;
    const t = !c && hit.find(h => h.type === 'term' && h.concepts.length);
    if (c) location.hash = '#atlas=' + c.id;
    else if (t) location.hash = '#atlas=' + t.concepts[0];
    else location.hash = '#search=' + encodeURIComponent(q);
  });
}

// ---------------------------------------------------------------- 全体像
function overview(view, G, ctx) {
  const e = ctx.esc;
  const all = [...G.concepts.values()];
  const cnt = { none: 0, learning: 0, review: 0, mastered: 0 };
  for (const c of all) cnt[ctx.status(c.id)]++;
  view.innerHTML = `<div class="fade-in atlas">
    <a class="back" href="#concepts">‹ 概念の一覧</a>
    <div class="kicker">知識の地図</div>
    <h1>地学の全体像</h1>
    <p class="sub">地学の概念 ${all.length}個が、前提・原因と結果・観測事実と解釈などの関係 ${G.edges.length}本でつながっています。概念をタップすると、そのまわりのつながりが開きます。</p>
    ${searchBox(G, ctx, 'at')}
    <div class="atlas-mini">${miniMap(G, ctx)}</div>
    <div class="atlas-legend" aria-label="色の意味">${Object.entries(STATUS_CLS).map(([k, cls]) => `<span><i class="${cls}"></i>${e(ctx.STATUS[k])} ${cnt[k]}</span>`).join('')}</div>
    ${FIELD_ORDER.filter(f => all.some(c => c.field === f)).map(f => fieldSection(G, ctx, f)).join('')}
    <p class="muted small">段は、同じ分野の中での前提関係の深さです（上ほど土台、下ほどほかの概念を前提にする）。分野をまたぐ関係は、概念を開くと見られます。</p>
  </div>`;
  bindSearch(G, ctx, 'at');
  view.querySelectorAll('.atlas-mini [data-f]').forEach(g => g.addEventListener('click', () => document.getElementById('af-' + g.dataset.f)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
}

function miniMap(G, ctx) {
  const e = ctx.esc;
  const pos = { SOL: [90, 70], GEO: [270, 70], ATM: [90, 190], AST: [270, 190] };
  const links = fieldLinks(G);
  let g = '';
  for (const [k, n] of links) {
    const [a, b] = k.split('|');
    if (!pos[a] || !pos[b]) continue;
    const [x1, y1] = pos[a], [x2, y2] = pos[b];
    g += `<path d="M${x1} ${y1}L${x2} ${y2}" class="am-link" stroke-width="${Math.min(7, 1 + n)}"/><text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 4}" class="am-n" text-anchor="middle">${n}</text>`;
  }
  for (const f of FIELD_ORDER) {
    const cs = [...G.concepts.values()].filter(c => c.field === f);
    if (!cs.length) continue;
    const done = cs.filter(c => ctx.status(c.id) === 'mastered').length;
    const [x, y] = pos[f];
    g += `<g class="am-field" data-f="${f}" role="button" tabindex="0" aria-label="${e(FIELD_NAME[f])}へ移動"><circle cx="${x}" cy="${y}" r="44"/><text x="${x}" y="${y - 4}" text-anchor="middle" class="am-name">${e(FIELD_NAME[f].replace('・岩石と地球の歴史', '・歴史'))}</text><text x="${x}" y="${y + 15}" text-anchor="middle" class="am-sub">${cs.length}概念・習得 ${done}</text></g>`;
  }
  return `<svg viewBox="0 0 360 260" role="img" aria-label="4つの分野と、分野をまたぐ関係の数" font-family="sans-serif">${g}</svg>`;
}

function fieldSection(G, ctx, f) {
  const e = ctx.esc;
  const tiers = fieldTiers(G, f);
  return `<section class="atlas-field" id="af-${f}"><h2>${e(FIELD_NAME[f])}</h2>
    ${tiers.map((ids, i) => `<div class="atlas-tier"><span class="tier-label">${i === 0 ? '土台' : `${i}段`}</span><div class="tier-nodes">${ids.map(id => nodeChip(G, ctx, id)).join('')}</div></div>`).join('')}
  </section>`;
}
function nodeChip(G, ctx, id) {
  const c = G.concepts.get(id), st = ctx.status(id), n = (G.adj.get(id) || []).length;
  return `<a class="anode ${STATUS_CLS[st]}" href="#atlas=${ctx.esc(id)}" title="${ctx.esc(c.summary || c.name)}"><span>${ctx.esc(c.name)}</span><small>${n}</small></a>`;
}

// ---------------------------------------------------------------- 1つの概念のまわり
function focusView(view, G, ctx, id) {
  const e = ctx.esc;
  const c = G.concepts.get(id);
  const prefs = ctx.prefs;
  const all = neighbors(G, id);
  const present = REL_ORDER.filter(t => all.some(x => x.e.type === t));
  const off = new Set((prefs.atlasOff || []).filter(t => present.includes(t)));
  const hist = (prefs.atlasHist || []).filter(x => x !== id && G.concepts.has(x)).slice(-6);
  const up = broaderOf(G, id), down = narrowerOf(G, id);
  view.innerHTML = `<div class="fade-in atlas">
    <a class="back" href="#atlas">‹ 全体像</a>
    <div class="kicker">知識の地図 · ${e(FIELD_NAME[c.field] || '')}</div>
    <h1>${e(c.name)}</h1>
    ${searchBox(G, ctx, 'af')}
    ${hist.length ? `<nav class="atlas-hist" aria-label="たどってきた概念">${hist.map(h => `<a href="#atlas=${e(h)}">${e(G.concepts.get(h).name)}</a>`).join('<span>›</span>')}<span>›</span><b>${e(c.name)}</b></nav>` : ''}
    ${up.length || down.length ? `<div class="atlas-updown">${up.map(u => `<a class="btn small" href="#atlas=${e(u)}">↑ 上位概念：${e(G.concepts.get(u).name)}</a>`).join('')}${down.length ? `<span class="muted small">下位概念：</span>${down.map(d => `<a class="chip tech" href="#atlas=${e(d)}">${e(G.concepts.get(d).name)}</a>`).join('')}` : ''}</div>` : ''}
    <div class="atlas-filter" role="group" aria-label="表示する関係の種類">${present.map(t => `<button class="rf r-${t} ${off.has(t) ? '' : 'on'}" data-t="${t}" aria-pressed="${!off.has(t)}">${e(REL[t].name)}</button>`).join('')}</div>
    <div class="lab-fig atlas-net" id="atnet"></div>
    <div class="panel atlas-detail">
      <p class="atlas-sum">${e(c.summary || '')}</p>
      <p class="small">${ctx.chip(id)}　この概念を使う問題 ${ctx.count(id)}問</p>
      <a class="btn primary block" href="#concept=${e(id)}">概念のページを開く（習熟・問題）</a>
    </div>
    <h2>つながり</h2>
    <div id="atlist"></div>
    ${linksHTML(G, ctx, id)}
  </div>`;
  const draw = () => {
    const shown = all.filter(x => !off.has(x.e.type));
    document.getElementById('atnet').innerHTML = egoSVG(G, ctx, id, shown);
    document.getElementById('atlist').innerHTML = shown.length ? `<ul class="atlas-rels">${shown.map(x => `<li><span class="rel-tag r-${x.e.type}">${e(relLabel(x))}</span><a href="#atlas=${e(x.other)}">${e(G.concepts.get(x.other).name)}</a>${x.e.pre && x.e.type !== 'requires' ? '<span class="muted small">（前提でもある）</span>' : ''}${x.e.note ? `<small>${e(x.e.note)}</small>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">選んだ種類の関係はありません。</p>';
    view.querySelectorAll('#atnet .an-nb').forEach(g => {
      const go = () => { location.hash = '#atlas=' + g.dataset.id; };
      g.addEventListener('click', go);
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    });
  };
  view.querySelectorAll('.atlas-filter .rf').forEach(b => b.addEventListener('click', () => {
    const t = b.dataset.t;
    if (off.has(t)) off.delete(t); else off.add(t);
    b.classList.toggle('on', !off.has(t)); b.setAttribute('aria-pressed', String(!off.has(t)));
    prefs.atlasOff = [...off]; ctx.save(); draw();
  }));
  prefs.atlasHist = [...hist, id].slice(-7); ctx.save();
  bindSearch(G, ctx, 'af');
  draw();
  ctx.math(view);
}

const short = (s, n = 9) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
// その概念のまわり：上流（上位・前提・原因・根拠）を上、下流（下位・次・結果・解釈）を下、向きのない関係を中心のすぐ下に並べる
function egoSVG(G, ctx, id, shown) {
  const e = ctx.esc;
  const W = 360, ROW = 64, PER = 3, NW = 112, NH = 34;
  const c = G.concepts.get(id);
  const groups = { up: [], side: [], down: [] };
  for (const x of shown) groups[band(x)].push(x);
  const rows = (list) => { const r = []; for (let i = 0; i < list.length; i += PER) r.push(list.slice(i, i + PER)); return r; };
  const beside = groups.side.slice(0, 2), sideRest = groups.side.slice(2);
  const upR = rows(groups.up), sideR = rows(sideRest), downR = rows(groups.down);
  let y = 48;
  const place = (rs, w = NW) => rs.map(r => { const yy = y; y += ROW; return r.map((x, k) => ({ ...x, x: W / 2 + (k - (r.length - 1) / 2) * (w + 6), y: yy, maxW: w })); }).flat();
  const nodes = [...place(upR)];
  const cy = y; y += ROW;
  // 向きのない関係（比較・原理・数式・位置）は2つまで中心の左右に
  beside.forEach((x, k) => nodes.push({ ...x, x: k === 0 ? 52 : W - 52, y: cy, maxW: 100 }));
  nodes.push(...place(sideR));
  nodes.push(...place(downR));
  const H = Math.max(y - ROW + 40, cy + 44);
  const cx = W / 2, cn = short(c.name, beside.length ? 8 : 12), w0 = Math.min(beside.length ? 140 : 200, 30 + cn.length * 14);
  const trim = (x1, y1, x2, y2, hw1, hh1, hw2, hh2) => {
    const dx = x2 - x1, dy = y2 - y1;
    const t1 = Math.min(dx ? hw1 / Math.abs(dx) : 1e9, dy ? hh1 / Math.abs(dy) : 1e9);
    const t2 = 1 - Math.min(dx ? hw2 / Math.abs(dx) : 1e9, dy ? hh2 / Math.abs(dy) : 1e9);
    return [x1 + dx * t1, y1 + dy * t1, x1 + dx * t2, y1 + dy * t2];
  };
  const markers = REL_ORDER.filter(t => REL[t].dir).map(t => `<marker id="am-${t}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="mk r-${t}"/></marker>`).join('');
  let g = '', labels = '';
  for (const nd of nodes) {
    const dir = REL[nd.e.type] && REL[nd.e.type].dir;
    const name = short(G.concepts.get(nd.other).name, nd.maxW < NW ? 7 : 8), w = Math.min(nd.maxW, 22 + name.length * 11.5);
    nd.w = w; nd.name = name;
    // 線の向きは関係の向き（e.a → e.b）
    const [ax, ay, aw, ah, bx, by, bw, bh] = nd.out ? [cx, cy, w0 / 2 + 3, 23, nd.x, nd.y, w / 2 + 3, NH / 2 + 3] : [nd.x, nd.y, w / 2 + 3, NH / 2 + 3, cx, cy, w0 / 2 + 3, 23];
    const [sx, sy, ex, ey] = trim(ax, ay, bx, by, aw, ah, bw, bh);
    g += `<path d="M${sx.toFixed(1)} ${sy.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}" class="ae r-${nd.e.type}${nd.e.type === 'requires' ? ' dash' : ''}" ${dir ? `marker-end="url(#am-${nd.e.type})"` : ''}/>`;
    labels += `<text x="${nd.x.toFixed(1)}" y="${(nd.y - NH / 2 - 4).toFixed(1)}" class="ae-label r-${nd.e.type}" text-anchor="middle">${e(relShort(nd))}</text>`;
  }
  for (const nd of nodes) {
    const o = G.concepts.get(nd.other), st = ctx.status(nd.other);
    g += `<g class="an-nb ${STATUS_CLS[st]}" data-id="${e(nd.other)}" role="link" tabindex="0" aria-label="${e(relLabel(nd))}：${e(o.name)}"><title>${e(o.name)}（${e(relLabel(nd))}）</title><rect x="${(nd.x - nd.w / 2).toFixed(1)}" y="${(nd.y - NH / 2).toFixed(1)}" width="${nd.w.toFixed(1)}" height="${NH}" rx="${NH / 2}"/><text x="${nd.x.toFixed(1)}" y="${(nd.y + 4.5).toFixed(1)}" text-anchor="middle">${e(nd.name)}</text></g>`;
  }
  g += `<g class="an-center ${STATUS_CLS[ctx.status(id)]}"><rect x="${(cx - w0 / 2).toFixed(1)}" y="${cy - 20}" width="${w0.toFixed(1)}" height="40" rx="20"/><text x="${cx}" y="${cy + 5}" text-anchor="middle">${e(cn)}</text></g>`;
  if (!shown.length) g += `<text x="${cx}" y="${cy + 46}" text-anchor="middle" class="am-sub">表示する関係がありません</text>`;
  const legend = `<text x="6" y="13" class="am-sub">↑ 上位・前提・原因・根拠</text><text x="${W - 6}" y="${(H - 6).toFixed(0)}" text-anchor="end" class="am-sub">↓ 下位・次・結果・解釈・応用</text>`;
  return `<svg viewBox="0 0 ${W} ${H.toFixed(0)}" role="img" aria-label="${e(c.name)}とつながる概念 ${shown.length}個" font-family="sans-serif"><defs>${markers}</defs>${legend}${g}${labels}</svg>`;
}

// ---------------------------------------------------------------- 概念につながる用語・法則・探究・計算・誤概念（概念ページと共通）
export function linksHTML(G, ctx, id, { compact = false } = {}) {
  const e = ctx.esc;
  const c = G.concepts.get(id);
  if (!c) return '';
  const laws = (G.lawsOf.get(id) || []).map(x => G.law.get(x)).filter(Boolean);
  const labs = (G.labsOf.get(id) || []).map(x => G.lab.get(x)).filter(Boolean);
  const calcs = (G.calcsOf.get(id) || []).map(x => G.calc.get(x)).filter(Boolean);
  const miscs = (G.miscOf.get(id) || []).map(x => G.misconception.get(x)).filter(Boolean);
  const terms = (c.terms || []).filter(t => G.terms[t]);
  const parts = [];
  if (labs.length || calcs.length) parts.push(`<h3>確かめる</h3><div class="link-cards">${labs.map(x => `<a class="link-card" href="#lab=${e(x.id)}"><span class="lc-kind">${x.kind === 'sim' ? 'シミュレーション' : x.kind === 'catalog' ? '図鑑' : '探究'}</span><b>${e(x.name)}</b></a>`).join('')}${calcs.map(x => `<a class="link-card calc" href="#calc=${e(x.id)}"><span class="lc-kind">計算</span><b>${e(x.name)}</b></a>`).join('')}</div>`);
  if (!compact && laws.length) parts.push(`<h3>法則</h3><div class="chips-row">${laws.map(l => `<a class="chip tech" href="#law=${e(l.id)}">${e(l.name)}</a>`).join('')}</div>`);
  if (terms.length) parts.push(`<h3>用語</h3><div class="chips-row">${terms.map(t => `<a class="chip plain" href="#lab=terms/${e(t)}" title="${e(G.terms[t].def)}">${e(G.terms[t].name)}</a>`).join('')}</div>`);
  if (!compact && miscs.length) parts.push(`<h3>よくある誤解</h3>${miscs.map(m => miscHTML(G, ctx, m)).join('')}`);
  return parts.length ? `<div class="concept-links">${parts.join('')}</div>` : '';
}

// 誤概念1つ（誤解・正しい理解・誤解が生じる理由・確かめる場所）
export function miscHTML(G, ctx, m, { fixOpen = false } = {}) {
  const e = ctx.esc;
  const labs = (m.labs || []).map(x => G.lab.get(x)).filter(Boolean);
  const calcs = (m.calcs || []).map(x => G.calc.get(x)).filter(Boolean);
  return `<div class="misc mc-card">
    <span class="wrong">✗ ${e(m.wrong)}</span><span class="right">→ ${e(m.right)}</span>
    ${m.why ? `<small class="mc-why"><b>なぜ誤解しやすいか</b> ${e(m.why)}</small>` : ''}
    ${m.correction ? `<details class="mc-fix"${fixOpen ? ' open' : ''}><summary>正しく考えるには</summary><p>${e(m.correction)}</p></details>` : ''}
    ${labs.length || calcs.length ? `<div class="mc-go">${labs.map(x => `<a class="linkbtn" href="#lab=${e(x.id)}">${e(x.name)}で確かめる ›</a>`).join('')}${calcs.map(x => `<a class="linkbtn" href="#calc=${e(x.id)}">計算：${e(x.name)} ›</a>`).join('')}</div>` : ''}
  </div>`;
}

// 横断検索の結果（検索画面で使う）。problems は問題の件数だけ別に出す
export function searchHitsHTML(hits, ctx) {
  const e = ctx.esc;
  if (!hits.length) return '';
  return `<div class="xsearch">${hits.map(h => `<a class="xrow" href="${e(h.href)}"><span class="xt t-${h.type}">${TYPE_NAME[h.type]}</span><span class="xm"><b>${e(h.title)}</b><small>${e(h.type === 'misconception' ? '→ ' + h.sub : h.sub)}</small></span><span class="muted">›</span></a>`).join('')}</div>`;
}
export { searchAll, norm };
