// 地学のグラフ：plot.js の上に、物理の式から曲線を作る。問題・解説の図（tools/geofig.mjs）と探究の画面で同じものを使う。
//   既定の大きさ（viewBox の幅 320）は、390px 幅の端末の解説の中の図（表示幅 約 280px）で本文 11px・目盛り 10px 以上になる大きさ。
//   decayChart     放射壊変：親核種・娘核種の割合の時間変化
//   profileChart   気温の高度分布：空気塊（乾燥・湿潤断熱）と周囲の気温、凝結高度など
//   tsChart        水温・塩分図（T-S 図）：等密度線と水塊の点
//   refractionChart 走時曲線：直接波と屈折波（水平2層）
import { plotSVG, niceTicks } from './plot.js';
export const FILE_VERSION = '0.5.1';

const lin = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);

// 放射壊変。T：半減期、tmax：横軸の最大（T と同じ単位）、div・unit：横軸の表示の単位（例 1e8・'億年'）。
//   parent・daughter：系列の名前。marks：[{ t, label }]（その時刻の親・娘の割合を点と補助線で示す）。
//   ratioLines：[{ p, label }]（親の割合 p の水平線）。inHalfLives：横軸を「半減期の何倍か」で描く
export function decayChart({ T = 1, tmax = 5, div = 1, unit = '', label = '経過時間', parent = '親核種', daughter = '娘核種',
  marks = [], ratioLines = [], inHalfLives = false, w = 320, h = 260, alt, title, labelAt = 20, daughterAt = 88 } = {}) {
  const N = 100, xs = lin(0, tmax, N);
  const X = (t) => (inHalfLives ? t / T : t / div);
  const xmax = X(tmax);
  const series = [
    { type: 'line', data: xs.map(t => [X(t), 0.5 ** (t / T)]), s: 1, label: parent, at: labelAt, dx: 6, dy: -8 },
    { type: 'line', data: xs.map(t => [X(t), 1 - 0.5 ** (t / T)]), s: 2, dash: 'dash', label: daughter, at: daughterAt, dx: 0, dy: 22, anchor: 'middle' },
  ];
  const mk = [];
  for (const r of ratioLines) mk.push({ type: 'hline', at: r.p, label: r.label, s: r.s || 6, dash: 'dot', x: r.x, anchor: r.anchor });
  for (const m of marks) {
    const p = 0.5 ** (m.t / T);
    mk.push({ type: 'vline', at: X(m.t), label: m.label, s: m.s || 6, anchor: m.anchor, dx: m.dx });
    mk.push({ type: 'point', x: X(m.t), y: p, s: 1, label: m.parentLabel, dy: m.pdy, dx: m.pdx, anchor: m.panchor });
    mk.push({ type: 'point', x: X(m.t), y: 1 - p, s: 2, marker: 'square', label: m.daughterLabel, dy: m.ddy, dx: m.ddx, anchor: m.danchor });
  }
  return plotSVG({
    w, h, alt: alt || '放射壊変による親核種と娘核種の割合の変化', title, table: true, legend: false,
    x: { min: 0, max: xmax, label: inHalfLives ? '経過時間（半減期の何倍か）' : label, unit: inHalfLives ? '' : unit, ticks: inHalfLives ? lin(0, xmax, Math.round(xmax)) : niceTicks(0, xmax, 5) },
    y: { min: 0, max: 1, label: '原子の数の割合', ticks: [0, 0.25, 0.5, 0.75, 1], fmt: (v) => ({ 0: '0', 0.25: '1/4', 0.5: '1/2', 0.75: '3/4', 1: '1' })[v] ?? String(v) },
    series, marks: mk,
  });
}

// 気温の高度分布。横軸 気温 [℃]、縦軸 高度 [m]。
//   lines：[{ pts: [[T, z], …], label, s, dash, at, dx, dy, anchor }]（折れ線。空気塊の上昇・下降、周囲の気温など）
//   levels：[{ z, label }]（凝結高度・山頂などの水平線）。points：[{ T, z, label }]
export function profileChart({ lines = [], levels = [], points = [], tmin, tmax, zmax, w = 320, h = 300, alt, title, zstep, tstep } = {}) {
  const Ts = lines.flatMap(l => l.pts.map(p => p[0])).concat(points.map(p => p.T));
  const zs = lines.flatMap(l => l.pts.map(p => p[1])).concat(levels.map(l => l.z));
  const lo = tmin ?? Math.floor(Math.min(...Ts) / 5) * 5 - (Math.min(...Ts) % 5 === 0 ? 5 : 0);
  const hi = tmax ?? Math.ceil(Math.max(...Ts) / 5) * 5 + (Math.max(...Ts) % 5 === 0 ? 5 : 0);
  const zt = zmax ?? Math.ceil(Math.max(...zs) / 500) * 500;
  return plotSVG({
    w, h, alt: alt || '気温の高度分布', title, table: true, legend: false,
    x: { min: lo, max: hi, label: '気温', unit: '℃', ...(tstep ? { step: tstep } : {}) },
    y: { min: 0, max: zt, label: '高度', unit: 'm', ...(zstep ? { step: zstep } : {}) },
    series: lines.map(l => ({ type: 'line', data: l.pts, s: l.s, dash: l.dash, label: l.label, at: l.at, dx: l.dx, dy: l.dy, anchor: l.anchor, marker: l.marker, width: l.width })),
    marks: [...levels.map(l => ({ type: 'hline', at: l.z, label: l.label, s: l.s || 6, dash: l.dash || 'dash', x: l.x, anchor: l.anchor, dy: l.dy })),
      ...points.map(p => ({ type: 'point', x: p.T, y: p.z, label: p.label, s: p.s || 6, dx: p.dx, dy: p.dy, anchor: p.anchor, marker: p.marker }))],
  });
}

// 水温・塩分図（T-S 図）。rho(T, S) で密度、isopycnals：等密度線の値の列、points：[{ T, S, label, s }]、arrows：[{ from: [S, T], to: [S, T], label }]
//   横軸 塩分、縦軸 水温。等密度線は rho = 一定 を満たす (S, T) を数値的に求めて描く
export function tsChart({ rho, isopycnals = [], points = [], arrows = [], smin, smax, tmin, tmax, w = 320, h = 300, alt, title, isoLabel = (v) => v.toFixed(2) } = {}) {
  const series = [];
  for (const r of isopycnals) {
    const pts = [];
    for (const S of lin(smin, smax, 60)) {
      // T について二分法（密度は水温が上がると小さくなる、の範囲で）
      let a = tmin - 20, b = tmax + 20;
      if ((rho(a, S) - r) * (rho(b, S) - r) > 0) continue;
      for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if ((rho(a, S) - r) * (rho(m, S) - r) <= 0) b = m; else a = m; }
      const T = (a + b) / 2;
      if (T >= tmin && T <= tmax) pts.push([S, T]);
    }
    // 等密度線の値は、線の下の端の近く（右側）に書く（上の端は枠の外に出やすい）
    if (pts.length >= 2) series.push({ type: 'line', data: pts, s: 6, dash: 'dot', width: 1.3, label: isoLabel(r), at: Math.floor(pts.length * 0.12), dx: 6, dy: 4, anchor: 'start', table: false });
  }
  return plotSVG({
    w, h, alt: alt || '水温・塩分図（T-S 図）', title, table: true, legend: false,
    x: { min: smin, max: smax, label: '塩分', step: niceStep(smax - smin) },
    y: { min: tmin, max: tmax, label: '水温', unit: '℃', step: niceStep(tmax - tmin) },
    series,
    marks: [...arrows.map(a => ({ type: 'arrow', from: a.from, to: a.to, label: a.label, s: a.s || 2, dx: a.dx, dy: a.dy, anchor: a.anchor })),
      ...points.map(p => ({ type: 'point', x: p.S, y: p.T, label: p.label, s: p.s || 1, marker: p.marker, dx: p.dx, dy: p.dy, anchor: p.anchor }))],
  });
}
function niceStep(range) { const t = niceTicks(0, range, 5); return t[1] - t[0]; }

// 走時曲線（直接波と屈折波）。v1・v2：上の層と下の層の速さ [km/s]、t0：屈折波の切片 [s]（または d：上の層の厚さ [km]）。
//   data：[{ x, t, label }]（観測値の点）。xmax：横軸の最大 [km]
export function refractionChart({ v1, v2, t0, d, data = [], xmax, w = 320, h = 270, alt, title, crossLabel = '折れ曲がり' } = {}) {
  const T0 = t0 ?? 2 * d * Math.sqrt(v2 * v2 - v1 * v1) / (v1 * v2);
  const xc = T0 / (1 / v1 - 1 / v2);
  const X = xmax ?? Math.ceil(Math.max(xc * 1.6, ...data.map(p => p.x)) / 50) * 50;
  const tmax = Math.ceil(Math.max(X / v1 * 0.75, X / v2 + T0, ...data.map(p => p.t)) / 10) * 10;
  return plotSVG({
    w, h, alt: alt || '直接波と屈折波の走時曲線', title, table: true, legend: false,
    x: { min: 0, max: X, label: '震央距離', unit: 'km' },
    y: { min: 0, max: tmax, label: '到着までの時間', unit: 's' },
    series: [
      { type: 'line', data: [[0, 0], [xc, xc / v1]], s: 1, label: `直接波（${v1.toFixed(1)} km/s）`, width: 2.4, legend: false },
      { type: 'line', data: [[xc, xc / v1], [Math.min(X, tmax * v1), Math.min(X, tmax * v1) / v1]], s: 1, dash: 'dash', width: 1.4, table: false },
      { type: 'line', data: [[0, T0], [X, X / v2 + T0]], s: 2, dash: 'dash', width: 1.4, table: false },
      { type: 'line', data: [[xc, xc / v2 + T0], [X, X / v2 + T0]], s: 2, label: `屈折波（${v2.toFixed(1)} km/s）`, width: 2.4, legend: false },
    ],
    marks: [
      { type: 'vline', at: xc, label: `${crossLabel} ${+xc.toPrecision(3)} km`, s: 6, dx: 5, dy: 0 },
      { type: 'point', x: 0, y: T0, s: 2, label: `切片 ${+T0.toPrecision(3)} s`, dx: 7, dy: 16 },
      { type: 'text', x: xc * 0.28, y: xc * 0.28 / v1, text: `直接波（${v1.toFixed(1)} km/s）`, s: 1, dx: 10, dy: 10, bold: true },
      { type: 'text', x: X * 0.98, y: X * 0.98 / v2 + T0, text: `屈折波（${v2.toFixed(1)} km/s）`, s: 2, dx: 0, dy: 26, anchor: 'end', bold: true },
      ...data.map(p => ({ type: 'point', x: p.x, y: p.t, s: 3, marker: 'square', label: p.label, dx: p.dx ?? -6, dy: p.dy ?? -8, anchor: p.anchor || 'end' })),
    ],
  });
}
