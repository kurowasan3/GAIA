// 地学計算ワークベンチの画面（#calc：一覧、#calc=ID：1つの計算）
//   計算は engine.js（画面に依存しない）。ここは入力・表示・グラフだけ。
import { MODELS, run, fmt, fmtSig } from './engine.js';

export const FILE_VERSION = '0.3.0';

const FIELD_NAME = { SOL: '固体地球', GEO: '地層・岩石と地球の歴史', ATM: '大気と海洋', AST: '宇宙' };

// ctx：{ esc, math, toast, conceptName(id), lawName(id) }
export function renderCalcList(view, G, ctx) {
  const e = ctx.esc;
  const calcs = [...G.calc.values()];
  view.innerHTML = `<div class="fade-in calc-page">
    <a class="back" href="#lab">‹ 探究</a>
    <div class="kicker">探究 · 計算</div>
    <h1>地学計算ワークベンチ</h1>
    <p class="sub">公式に数値を入れると、途中の計算・単位・有効数字と、条件を変えたときの変化がわかります。公式の意味と、使える条件もいっしょに確かめてください。</p>
    ${['SOL', 'GEO', 'ATM', 'AST'].map(f => {
      const cs = calcs.filter(x => x.field === f);
      return cs.length ? `<h2>${e(FIELD_NAME[f])}</h2><div class="calc-list">${cs.map(x => `<a class="calc-row" href="#calc=${e(x.id)}"><b>${e(x.name)}</b><span class="qhtml">$${x.formula}$</span></a>`).join('')}</div>` : '';
    }).join('')}
  </div>`;
  ctx.math(view);
}

export function renderCalc(view, G, ctx, id) {
  const e = ctx.esc;
  const d = G.calc.get(id);
  if (!d || !MODELS[id]) { location.hash = '#calc'; return; }
  const raw = Object.fromEntries(d.inputs.map(i => [i.key, i.value]));
  const concepts = d.concepts.filter(c => G.concepts.has(c));
  view.innerHTML = `<div class="fade-in calc-page">
    <a class="back" href="#calc">‹ 計算の一覧</a>
    <div class="kicker">計算 · ${e(FIELD_NAME[d.field] || '')}</div>
    <h1>${e(d.name)}</h1>
    <div class="law-formula qhtml">\\[${d.formula}\\]</div>
    <div class="panel calc-about">
      <p><b>意味</b>　${e(d.meaning)}</p>
      <details><summary>導出・物理的な背景</summary><p>${e(d.background)}</p></details>
      <p class="small"><b>使える条件</b>　${e(d.conditions)}</p>
      <p class="small muted"><b>単位の確認</b>　${e(d.dims)}</p>
    </div>
    <h2>数値を入れる</h2>
    <div class="calc-inputs">${d.inputs.map(i => `<div class="ci">
      <label for="ci-${e(i.key)}"><span class="qhtml">$${i.symbol}$</span> ${e(i.label)}${i.unit ? `<span class="muted">［${e(i.unit)}］</span>` : ''}</label>
      <div class="ci-row"><input type="text" inputmode="decimal" id="ci-${e(i.key)}" value="${e(i.value)}" data-k="${e(i.key)}" autocomplete="off">
      <input type="range" min="${i.log ? Math.log10(i.min) : i.min}" max="${i.log ? Math.log10(i.max) : i.max}" step="${i.log ? 0.01 : i.step}" value="${i.log ? Math.log10(+i.value) : i.value}" data-r="${e(i.key)}" aria-label="${e(i.label)}（スライダー）"></div>
    </div>`).join('')}</div>
    <div id="cout" aria-live="polite"></div>
    <h2>条件を変えると</h2>
    <div class="lab-fig" id="csweep"></div>
    <p class="muted small" id="csweep-note"></p>
    <h2>計算例</h2>
    <p class="small">${e(d.example)}</p>
    ${concepts.length || d.laws.length ? `<h2>関係する概念・法則</h2><div class="chips-row">${concepts.map(c => `<a class="chip tech" href="#concept=${e(c)}">${e(G.concepts.get(c).name)}</a>`).join('')}${d.laws.filter(l => G.law.get(l)).map(l => `<a class="chip plain" href="#law=${e(l)}">${e(G.law.get(l).name)}</a>`).join('')}</div>` : ''}
  </div>`;
  const out = view.querySelector('#cout');
  const compute = () => {
    let r;
    try { r = run(d, raw); }
    catch (err) {
      out.innerHTML = `<div class="panel calc-err" role="alert">${e(err.message)}</div>`;
      view.querySelector('#csweep').innerHTML = '';
      return;
    }
    const sig = r.sig;
    out.innerHTML = `<div class="panel calc-result">
      <table class="calc-table"><thead><tr><th>求める量</th><th>計算した値</th><th>${sig ? `有効数字 ${sig} 桁` : ''}</th></tr></thead><tbody>
      ${d.outputs.map(o => {
        const v = r.out[o.key];
        return `<tr><th>${e(o.label)}</th><td class="qhtml">$${fmt(v, 4)}$ ${e(o.unit)}</td><td class="qhtml">${sig ? `<b>$${fmtSig(v, sig)}$</b> ${e(o.unit)}` : ''}</td></tr>`;
      }).join('')}</tbody></table>
      <h3>途中の計算</h3>
      <ol class="calc-steps">${r.steps.map(s => `<li class="qhtml">$${s}$</li>`).join('')}</ol>
      ${(r.notes || []).map(n => `<p class="small muted">${e(n)}</p>`).join('')}
      ${sig ? `<p class="small muted">有効数字は、入力した測定値のうち最も桁数の少ないもの（${sig} 桁）に合わせています。途中の計算は丸めずに進めます。整数の末尾の 0 も有効数字に数えます（2 桁の 1200 は 1.2e3 と入力）。</p>` : ''}
    </div>`;
    ctx.math(out);
    sweep(view, d, raw, ctx);
  };
  view.querySelectorAll('.ci input[type=text]').forEach(inp => inp.addEventListener('input', () => {
    raw[inp.dataset.k] = inp.value;
    const i = d.inputs.find(x => x.key === inp.dataset.k);
    const v = Number(inp.value);
    const rg = view.querySelector(`[data-r="${inp.dataset.k}"]`);
    if (Number.isFinite(v) && rg) rg.value = i.log ? Math.log10(Math.max(v, 1e-300)) : v;
    compute();
  }));
  view.querySelectorAll('.ci input[type=range]').forEach(rg => rg.addEventListener('input', () => {
    const i = d.inputs.find(x => x.key === rg.dataset.r);
    let v = i.log ? 10 ** +rg.value : +rg.value;
    v = i.log ? +v.toPrecision(3) : +(+v).toFixed(Math.max(0, -Math.floor(Math.log10(i.step))));
    const s = String(v);
    raw[i.key] = s;
    view.querySelector(`#ci-${CSS.escape(i.key)}`).value = s;
    compute();
  }));
  ctx.math(view);
  compute();
}

// 1つの入力を範囲いっぱいに動かしたときの、1つの出力のグラフ（ほかの入力はいまの値）
function sweep(view, d, raw, ctx) {
  const e = ctx.esc;
  const inp = d.inputs.find(i => i.key === d.sweep.input), outp = d.outputs.find(o => o.key === d.sweep.output);
  const N = 120, pts = [];
  const lx = !!inp.log;
  const a = lx ? Math.log10(inp.min) : inp.min, b = lx ? Math.log10(inp.max) : inp.max;
  for (let k = 0; k <= N; k++) {
    const t = a + (b - a) * k / N, x = lx ? 10 ** t : t;
    try {
      const y = MODELS[d.id]({ ...Object.fromEntries(d.inputs.map(i => [i.key, Number(raw[i.key])])), [inp.key]: x }).out[outp.key];
      if (Number.isFinite(y) && (!d.sweep.log || y > 0)) pts.push([t, d.sweep.log ? Math.log10(y) : y]);
    } catch { /* 範囲外の点は描かない */ }
  }
  const host = view.querySelector('#csweep');
  if (pts.length < 2) { host.innerHTML = ''; return; }
  const W = 340, H = 210, L = 52, B = 34, T = 12, Rr = 10;
  let ymin = Math.min(...pts.map(p => p[1])), ymax = Math.max(...pts.map(p => p[1]));
  if (ymax - ymin < 1e-12) { ymin -= 1; ymax += 1; }
  const X = (t) => L + (t - a) / (b - a) * (W - L - Rr), Y = (y) => H - B - (y - ymin) / (ymax - ymin) * (H - B - T);
  const tick = (lo, hi, n = 4) => { const s = []; for (let k = 0; k <= n; k++) s.push(lo + (hi - lo) * k / n); return s; };
  const lab = (v, log) => (log ? fmt(10 ** v, 2) : fmt(v, 3));
  let g = `<rect width="${W}" height="${H}" class="g-bg"/>`;
  for (const t of tick(a, b)) g += `<path d="M${X(t).toFixed(1)} ${T}V${H - B}" class="g-grid"/><text x="${X(t).toFixed(1)}" y="${H - B + 13}" class="g-lbl" text-anchor="middle">${e(plain(lab(t, lx)))}</text>`;
  for (const y of tick(ymin, ymax)) g += `<path d="M${L} ${Y(y).toFixed(1)}H${W - Rr}" class="g-grid"/><text x="${L - 4}" y="${(Y(y) + 3.5).toFixed(1)}" class="g-lbl" text-anchor="end">${e(plain(lab(y, d.sweep.log)))}</text>`;
  g += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('')}" class="g-line"/>`;
  const cur = Number(raw[inp.key]);
  try {
    const cy = MODELS[d.id](Object.fromEntries(d.inputs.map(i => [i.key, Number(raw[i.key])]))).out[outp.key];
    const ct = lx ? Math.log10(cur) : cur, cyy = d.sweep.log ? Math.log10(cy) : cy;
    if (ct >= a && ct <= b && Number.isFinite(cyy)) g += `<circle cx="${X(ct).toFixed(1)}" cy="${Y(cyy).toFixed(1)}" r="5" class="g-pt"/>`;
  } catch { /* なし */ }
  g += `<text x="${(L + W) / 2}" y="${H - 4}" class="g-axis-t" text-anchor="middle">${e(inp.label)}${inp.unit ? ` [${e(inp.unit)}]` : ''}${lx ? '（対数目盛）' : ''}</text>`;
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${e(inp.label)}を変えたときの${e(outp.label)}" font-family="sans-serif">${g}</svg>`;
  view.querySelector('#csweep-note').textContent = `縦軸：${outp.label}${outp.unit ? ` [${outp.unit}]` : ''}${d.sweep.log ? '（対数目盛）' : ''}。点はいまの入力の値。ほかの入力はいまの値のまま。`;
}
const plain = (tex) => String(tex).replace(/\\times10\^\{(-?\d+)\}/, '×10^$1');
