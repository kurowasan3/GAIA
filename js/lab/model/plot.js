// グラフの共通部品：軸・目盛り・格子・系列（折れ線・点・段階・帯）・注記・凡例を SVG の文字列にする。
//   問題・解説の図（tools/geofig.mjs）と探究・計算の画面で同じものを使う。依存なし・DOM なし（node でも動く）。
//
//   plotSVG(spec) → '<svg …>'
//   spec = {
//     w: 400, h: 300,                         // viewBox の大きさ（表示幅 350px で文字が規則の大きさ以上になるよう 360〜420 を目安に）
//     x: { min, max, label, unit, ticks: [..] | step, log, reverse, fmt },   // fmt(v) で目盛りの文字。log は 10 を底とする対数軸
//     y: { 同じ },
//     series: [{ type: 'line' | 'points' | 'step' | 'area', data: [[x, y], …], s: 1〜6（色）, dash: 'solid' | 'dash' | 'dot',
//                width, marker: 'circle' | 'square' | 'triangle', label（凡例・線の名前）, at: 'end' | 番号（線の横に名前を書く位置）,
//                to: [[x, y0], …]（area の下側。省略すると y = 0 または軸の下端）}],
//     marks:  [{ type: 'vline' | 'hline', at, label, s, dash },
//              { type: 'point', x, y, label, s, anchor: 'start' | 'end' | 'middle', dy },
//              { type: 'text', x, y, text, s, anchor, dy },
//              { type: 'arrow', from: [x, y], to: [x, y], s, label },
//              { type: 'xband' | 'yband', from, to, label, s }],
//     legend: 'tr' | 'tl' | 'br' | 'bl' | false（既定：名前のある系列が2つ以上なら 'tr'）,
//     alt: '読み上げ用の説明', title: '図の題（任意）', table: true（<desc> に数値の表を入れる）,
//     font: 13（本文の文字）, tick: 12（目盛りの文字）,
//   }
// 色は class（g-axis・g-grid・g-lbl・g-s1〜g-s6 など）で決め、明暗の設定は CSS（.gplot …）が上書きする。
// SVG 単体で開いたときのために、同じ色を属性でも書いておく（属性より CSS が優先される）。
// 系列は色だけでなく線の種類（dash）と点の形（marker）でも区別できるようにする。
export const FILE_VERSION = '0.6.0';

export const PALETTE = { 1: '#1f5fbf', 2: '#c0392b', 3: '#2e8b57', 4: '#b9770e', 5: '#7d3c98', 6: '#5d6d7e' };
const DASH = { solid: '', dash: '7 4', dot: '2 3', dashdot: '8 3 2 3' };

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (v) => (Math.round(v * 10) / 10).toString();

// きりのよい目盛り（1・2・5 × 10^k）を n 本前後
export function niceTicks(min, max, n = 5) {
  if (!(max > min)) return [min];
  const raw = (max - min) / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || 10 * p;
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : +v.toPrecision(12));
  return out;
}
export function logTicks(min, max) {
  const out = [];
  for (let k = Math.ceil(Math.log10(min) - 1e-9); k <= Math.floor(Math.log10(max) + 1e-9); k++) out.push(10 ** k);
  return out;
}
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export const sup = (s) => String(s).split('').map(c => SUP[c] ?? c).join('');
// 目盛りの文字：整数はそのまま、小数は必要な桁だけ、対数軸は 10ⁿ
export function fmtTick(v, ax = {}) {
  if (ax.fmt) return ax.fmt(v);
  if (ax.log) { const k = Math.round(Math.log10(v)); return Math.abs(k) <= 2 ? String(+v.toPrecision(3)) : `10${sup(k)}`; }
  if (Number.isInteger(v)) return String(v);
  return String(+v.toPrecision(6));
}

function axisScale(ax, a, b) {
  const lo = ax.log ? Math.log10(ax.min) : ax.min, hi = ax.log ? Math.log10(ax.max) : ax.max;
  const [p, q] = ax.reverse ? [b, a] : [a, b];
  return (v) => p + ((ax.log ? Math.log10(v) : v) - lo) / (hi - lo) * (q - p);
}
const axisTitle = (ax) => `${ax.label || ''}${ax.unit ? ` [${ax.unit}]` : ''}`;
const ticksOf = (ax) => (Array.isArray(ax.ticks) ? ax.ticks : ax.log ? logTicks(ax.min, ax.max)
  : ax.step ? niceRange(ax.min, ax.max, ax.step) : niceTicks(ax.min, ax.max, ax.n || 5));
function niceRange(min, max, step) {
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

// 文字の幅の目安（全角 1em、半角 0.55em）。凡例・余白の計算に使う
export function textWidth(s, size) {
  let w = 0;
  for (const c of String(s)) w += c.charCodeAt(0) > 0xff ? 1 : 0.58;
  return w * size;
}

export function plotSVG(spec) {
  const W = spec.w || 400, H = spec.h || 300, F = spec.font || 13, TK = spec.tick || 12;
  const X = spec.x, Y = spec.y;
  const yt = ticksOf(Y), xt = ticksOf(X);
  const ylw = Math.max(...yt.map(v => textWidth(fmtTick(v, Y), TK)), 10);
  const pad = { l: Math.ceil(ylw + 8 + (Y.label || Y.unit ? F + 8 : 0)), r: 14, t: spec.title ? F + 16 : 12, b: TK + 10 + (X.label || X.unit ? F + 10 : 0), ...(spec.pad || {}) };
  const sx = axisScale(X, pad.l, W - pad.r), sy = axisScale(Y, H - pad.b, pad.t);
  const P = ([x, y]) => `${r1(sx(x))} ${r1(sy(y))}`;
  const inX = (v) => v >= Math.min(X.min, X.max) - 1e-9 && v <= Math.max(X.min, X.max) + 1e-9;
  const inY = (v) => v >= Math.min(Y.min, Y.max) - 1e-9 && v <= Math.max(Y.min, Y.max) + 1e-9;
  const col = (s) => PALETTE[s || 1] || PALETTE[1];
  let g = '';
  // 背景・格子・目盛り
  g += `<rect x="0" y="0" width="${W}" height="${H}" class="g-bg" fill="none"/>`;
  for (const v of xt.filter(inX)) {
    const x = r1(sx(v));
    g += `<path d="M${x} ${pad.t}V${H - pad.b}" class="g-grid" stroke="#e6e3da" stroke-width="1"/>`;
    g += `<text x="${x}" y="${r1(H - pad.b + TK + 3)}" font-size="${TK}" text-anchor="middle" class="g-lbl" fill="#555">${esc(fmtTick(v, X))}</text>`;
  }
  for (const v of yt.filter(inY)) {
    const y = r1(sy(v));
    g += `<path d="M${pad.l} ${y}H${W - pad.r}" class="g-grid" stroke="#e6e3da" stroke-width="1"/>`;
    g += `<text x="${pad.l - 5}" y="${r1(sy(v) + TK * 0.36)}" font-size="${TK}" text-anchor="end" class="g-lbl" fill="#555">${esc(fmtTick(v, Y))}</text>`;
  }
  // 帯（xband・yband）は系列の下に描く
  const marks = spec.marks || [];
  for (const m of marks.filter(m => m.type === 'xband' || m.type === 'yband')) {
    const [a, b] = m.type === 'xband' ? [sx(m.from), sx(m.to)] : [sy(m.from), sy(m.to)];
    const lo = Math.min(a, b), hi = Math.max(a, b);
    g += m.type === 'xband'
      ? `<rect x="${r1(lo)}" y="${pad.t}" width="${r1(hi - lo)}" height="${H - pad.b - pad.t}" class="g-band g-s${m.s || 6}" fill="${col(m.s || 6)}" fill-opacity=".12"/>`
      : `<rect x="${pad.l}" y="${r1(lo)}" width="${W - pad.r - pad.l}" height="${r1(hi - lo)}" class="g-band g-s${m.s || 6}" fill="${col(m.s || 6)}" fill-opacity=".12"/>`;
    if (m.label) g += m.type === 'xband'
      ? `<text x="${r1((lo + hi) / 2)}" y="${pad.t + F}" font-size="${F}" text-anchor="middle" class="g-note g-s${m.s || 6} g-halo" fill="${col(m.s || 6)}">${esc(m.label)}</text>`
      : `<text x="${W - pad.r - 4}" y="${r1(lo + F + 2)}" font-size="${F}" text-anchor="end" class="g-note g-s${m.s || 6} g-halo" fill="${col(m.s || 6)}">${esc(m.label)}</text>`;
  }
  // 軸
  g += `<path d="M${pad.l} ${pad.t}V${H - pad.b}H${W - pad.r}" class="g-axis" fill="none" stroke="currentColor" stroke-width="1.3"/>`;
  if (X.label || X.unit) g += `<text x="${r1((pad.l + W - pad.r) / 2)}" y="${H - 5}" font-size="${F}" text-anchor="middle" class="g-axis-t" fill="currentColor">${esc(axisTitle(X))}</text>`;
  if (Y.label || Y.unit) { const cy = r1((pad.t + H - pad.b) / 2); g += `<text x="${F}" y="${cy}" font-size="${F}" text-anchor="middle" class="g-axis-t" fill="currentColor" transform="rotate(-90 ${F} ${cy})">${esc(axisTitle(Y))}</text>`; }
  if (spec.title) g += `<text x="${r1(W / 2)}" y="${F + 2}" font-size="${F}" font-weight="700" text-anchor="middle" class="g-title" fill="currentColor">${esc(spec.title)}</text>`;
  // 系列
  const named = [];
  for (const s of spec.series || []) {
    const c = col(s.s), cls = `g-s${s.s || 1}`, dash = DASH[s.dash || 'solid'] ?? '';
    const pts = s.data.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (s.type === 'area') {
      const lower = s.to || pts.map(([x]) => [x, Y.log ? Y.min : Math.max(Math.min(0, Y.max), Y.min)]);
      g += `<path d="M${[...pts, ...lower.slice().reverse()].map(P).join('L')}Z" class="g-area ${cls}" fill="${c}" fill-opacity=".15" stroke="none"/>`;
    } else if (s.type === 'line' || s.type === 'step') {
      let d = '';
      pts.forEach((p, i) => { if (!i) d += `M${P(p)}`; else if (s.type === 'step') d += `H${r1(sx(p[0]))}V${r1(sy(p[1]))}`; else d += `L${P(p)}`; });
      g += `<path d="${d}" class="g-line ${cls}" fill="none" stroke="${c}" stroke-width="${s.width || 2.2}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linejoin="round"/>`;
    }
    if (s.type === 'points' || s.marker) for (const p of pts) g += markerSVG(sx(p[0]), sy(p[1]), s.marker || 'circle', c, cls);
    if (s.label) {
      named.push({ ...s, c, cls, dash });
      if (s.at !== undefined && pts.length) {
        const p = s.at === 'end' ? pts[pts.length - 1] : pts[Math.max(0, Math.min(pts.length - 1, s.at))];
        g += `<text x="${r1(sx(p[0]) + (s.dx ?? 6))}" y="${r1(sy(p[1]) + (s.dy ?? -6))}" font-size="${F}" font-weight="700" text-anchor="${s.anchor || 'start'}" class="g-note ${cls} g-halo" fill="${c}">${esc(s.label)}</text>`;
      }
    }
  }
  // 注記
  for (const m of marks) {
    const c = col(m.s || 6), cls = `g-s${m.s || 6}`;
    if (m.type === 'vline' || m.type === 'hline') {
      const dash = DASH[m.dash || 'dash'];
      if (m.type === 'vline') {
        const x = r1(sx(m.at));
        g += `<path d="M${x} ${pad.t}V${H - pad.b}" class="g-ref ${cls}" stroke="${c}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
        if (m.label) g += `<text x="${r1(sx(m.at) + (m.dx ?? 4))}" y="${r1(pad.t + F + (m.dy ?? 0))}" font-size="${F}" text-anchor="${m.anchor || 'start'}" class="g-note ${cls} g-halo" fill="${c}">${esc(m.label)}</text>`;
      } else {
        const y = r1(sy(m.at));
        g += `<path d="M${pad.l} ${y}H${W - pad.r}" class="g-ref ${cls}" stroke="${c}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
        if (m.label) g += `<text x="${r1(m.x !== undefined ? sx(m.x) : W - pad.r - 4)}" y="${r1(sy(m.at) - 5 + (m.dy ?? 0))}" font-size="${F}" text-anchor="${m.anchor || 'end'}" class="g-note ${cls} g-halo" fill="${c}">${esc(m.label)}</text>`;
      }
    } else if (m.type === 'point') {
      g += markerSVG(sx(m.x), sy(m.y), m.marker || 'circle', c, cls, 4.5);
      if (m.label) g += `<text x="${r1(sx(m.x) + (m.dx ?? 7))}" y="${r1(sy(m.y) + (m.dy ?? -7))}" font-size="${F}" font-weight="700" text-anchor="${m.anchor || 'start'}" class="g-note ${cls} g-halo" fill="${c}">${esc(m.label)}</text>`;
    } else if (m.type === 'text') {
      g += `<text x="${r1(sx(m.x) + (m.dx ?? 0))}" y="${r1(sy(m.y) + (m.dy ?? 0))}" font-size="${m.size || F}" text-anchor="${m.anchor || 'start'}" class="g-note ${m.s ? cls : 'g-ink'} g-halo" fill="${m.s ? c : 'currentColor'}"${m.bold ? ' font-weight="700"' : ''}>${esc(m.text)}</text>`;
    } else if (m.type === 'arrow') {
      const [x1, y1, x2, y2] = [sx(m.from[0]), sy(m.from[1]), sx(m.to[0]), sy(m.to[1])];
      const a = Math.atan2(y2 - y1, x2 - x1), L = 8;
      const head = `M${r1(x2)} ${r1(y2)}L${r1(x2 - L * Math.cos(a - 0.45))} ${r1(y2 - L * Math.sin(a - 0.45))}L${r1(x2 - L * Math.cos(a + 0.45))} ${r1(y2 - L * Math.sin(a + 0.45))}Z`;
      g += `<path d="M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}" class="g-ref ${cls}" stroke="${c}" stroke-width="1.6"/><path d="${head}" class="g-mark ${cls}" fill="${c}"/>`;
      if (m.label) g += `<text x="${r1((x1 + x2) / 2 + (m.dx ?? 5))}" y="${r1((y1 + y2) / 2 + (m.dy ?? -5))}" font-size="${F}" text-anchor="${m.anchor || 'start'}" class="g-note ${cls} g-halo" fill="${c}">${esc(m.label)}</text>`;
    }
  }
  // 凡例
  const legend = spec.legend ?? (named.filter(s => s.at === undefined).length >= 2 ? 'tr' : false);
  const items = named.filter(s => s.legend !== false && (spec.legend ? true : s.at === undefined));
  if (legend && items.length) {
    const lw = Math.max(...items.map(s => textWidth(s.label, F))) + 40, lh = F + 7, bh = items.length * lh + 8;
    const lx = legend.endsWith('r') ? W - pad.r - lw - 4 : pad.l + 6, ly = legend.startsWith('t') ? pad.t + 4 : H - pad.b - bh - 4;
    g += `<g class="g-legend"><rect x="${r1(lx)}" y="${r1(ly)}" width="${r1(lw)}" height="${bh}" rx="5" class="g-legend-bg" fill="#fff" fill-opacity=".9" stroke="#ccc"/>`;
    items.forEach((s, i) => {
      const y = ly + 4 + lh * (i + 0.5) + 1;
      g += s.type === 'points' ? markerSVG(lx + 16, y, s.marker || 'circle', s.c, s.cls)
        : `<path d="M${r1(lx + 6)} ${r1(y)}h22" class="g-line ${s.cls}" stroke="${s.c}" stroke-width="${s.width || 2.2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>${s.marker ? markerSVG(lx + 17, y, s.marker, s.c, s.cls) : ''}`;
      g += `<text x="${r1(lx + 34)}" y="${r1(y + F * 0.36)}" font-size="${F}" class="g-ink" fill="currentColor">${esc(s.label)}</text>`;
    });
    g += '</g>';
  }
  const alt = spec.alt || spec.title || 'グラフ';
  const desc = spec.table ? `<desc>${esc(dataTable(spec))}</desc>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(alt)}" class="gplot" font-family="sans-serif" color="#222"><title>${esc(alt)}</title>${desc}${g}</svg>`;
}

function markerSVG(x, y, kind, c, cls, r = 4) {
  if (kind === 'square') return `<rect x="${r1(x - r)}" y="${r1(y - r)}" width="${2 * r}" height="${2 * r}" class="g-mark ${cls}" fill="${c}"/>`;
  if (kind === 'triangle') return `<path d="M${r1(x)} ${r1(y - r * 1.2)}L${r1(x + r * 1.1)} ${r1(y + r * 0.8)}L${r1(x - r * 1.1)} ${r1(y + r * 0.8)}Z" class="g-mark ${cls}" fill="${c}"/>`;
  if (kind === 'open') return `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r}" class="g-mark-open ${cls}" fill="none" stroke="${c}" stroke-width="1.8"/>`;
  return `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r}" class="g-mark ${cls}" fill="${c}"/>`;
}

// 読み上げ・数値の表示用：系列ごとの数値の表（文字）
export function dataTable(spec) {
  const fx = (v) => fmtTick(+(+v).toPrecision(4), spec.x), fy = (v) => fmtTick(+(+v).toPrecision(4), spec.y);
  const head = `横軸：${axisTitle(spec.x)}、縦軸：${axisTitle(spec.y)}。`;
  return head + (spec.series || []).filter(s => s.label && s.table !== false).map(s => {
    const k = Math.ceil((s.data.length - 1) / 10);
    const pts = s.data.length > 12 ? s.data.filter((_, i) => i % k === 0 || i === s.data.length - 1) : s.data;
    return `${s.label}：${pts.map(([x, y]) => `(${fx(x)}, ${fy(y)})`).join(' ')}`;
  }).join('。');
}

// 図の中の文字の、実際の表示での大きさ（px）。displayW：表示幅（px）
export function fontPx(svg, displayW = 350) {
  const vb = /viewBox="[\d.\-]+ [\d.\-]+ ([\d.]+) [\d.]+"/.exec(svg);
  const W = vb ? +vb[1] : 400, k = Math.min(displayW, W > 0 ? displayW : W) / W;
  return [...svg.matchAll(/font-size="([\d.]+)"/g)].map(m => +m[1] * k);
}
