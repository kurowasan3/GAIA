// 解説図の生成器。問題の条件（数値）だけを作図仕様に書き、図の中の値はここで計算する。
//   calc.* は数値だけを返す（tests/figs.test.mjs が問題の答えと照合する）
import { W, text, line, dot, circle, area, arc, axes, svg, n1 } from './draw.mjs';

const rad = Math.PI / 180;
const num = (v, d = 1) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace(/\.0+$/, '').replace('-', '−');

// ---------------------------------------------------------------- 計算
export const calc = {
  // 空気塊：T0 [℃]、zc 凝結高度 [m]、top 上がる高さ [m]、減率 gd・gm [℃/100 m]
  parcel({ T0, zc = Infinity, top, gd = 1, gm = 0.5 }) {
    const up = (z) => z <= zc ? T0 - gd * z / 100 : T0 - gd * zc / 100 - gm * (z - zc) / 100;
    return { up, Tc: up(Math.min(zc, top)), Ttop: up(top), Tend: up(top) + gd * top / 100 };
  },
  envAt(env, z) {
    for (let i = 1; i < env.length; i++) if (z <= env[i][0]) { const [a, b] = [env[i - 1], env[i]]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); }
    return env[env.length - 1][1];
  },
  // 空気塊と周囲の気温が等しくなる高さ（下から順に）
  crossings(up, env, z0, z1) {
    const f = (z) => up(z) - calc.envAt(env, z), out = [];
    for (let z = z0; z < z1; z += 1) if (f(z) * f(z + 1) < 0) out.push(z + f(z) / (f(z) - f(z + 1)));
    return out;
  },
  parent: (n) => 0.5 ** n,
  hypo: ({ depth, d }) => Math.hypot(depth, d),
  // 南から天頂を通って北へ測った角
  meridian: ({ lat, dec }) => { const th = 90 - lat + dec; return { th, alt: Math.min(th, 180 - th), side: th <= 90 ? '南' : '北' }; },
  refraction: ({ v1, v2, d }) => { const t0 = 2 * d * Math.sqrt(v2 * v2 - v1 * v1) / (v1 * v2); return { t0, xc: t0 / (1 / v1 - 1 / v2) }; },
  columnMass: (col) => col.layers.reduce((s, l) => s + l.h * l.rho, 0),
  elongation: (a) => Math.asin(a) / rad,
  ellipse: ({ a, e }) => ({ c: a * e, b: a * Math.sqrt(1 - e * e), q: a * (1 - e), Q: a * (1 + e) }),
  dipLayer: ({ width, dip }) => ({ thick: width * Math.sin(dip * rad), depth: width * Math.tan(dip * rad) }),
};

const range = (a, b, s) => { const o = []; for (let v = a; v <= b + 1e-9; v += s) o.push(Math.round(v * 1e6) / 1e6); return o; };

// ---------------------------------------------------------------- 高さと気温
// {parcels: [{T0, zc, top, gd, gm, down, name}], dew: {T, rate}, env: [[z, T]…], x: [最小, 最大, 間隔], y: [最大, 間隔], marks: true}
function lapse(s) {
  const A = axes({ x: { min: s.x[0], max: s.x[1], ticks: range(s.x[0], s.x[1], s.x[2]), label: '気温 [℃]', fmt: (v) => num(v) }, y: { min: 0, max: s.y[0], ticks: range(0, s.y[0], s.y[1]), label: '高さ [m]' }, h: 290 });
  let g = A.s;
  const at = (T, z, str, o = {}) => text(A.X(T) + (o.dx ?? 7), A.Y(z) + (o.dy ?? 4), str, { a: o.a || 'start', c: o.c, b: true });
  const hline = (z, str, a = 'end') => line([[A.box.L, A.Y(z)], [A.box.R, A.Y(z)]], { w: 1, dash: '2 3', o: 0.8 }) + text(a === 'end' ? A.box.R - 2 : A.box.L + 4, A.Y(z) - 5, str, { a });
  if (s.env) {
    g += A.plot(s.env.map(([z, T]) => [T, z]), { w: 2, dash: '7 4' });
    const [z, T] = [s.envLabel, calc.envAt(s.env, s.envLabel)];
    g += at(T, z, '周囲の気温', { dx: s.envSide === 'left' ? -8 : 8, a: s.envSide === 'left' ? 'end' : 'start' });
  }
  for (const p of s.parcels) {
    const c = calc.parcel(p), zs = [0, ...(p.zc < p.top ? [p.zc] : []), p.top];
    g += A.plot(zs.map(z => [c.up(z), z]), { c: 'f-vel', w: 2.4 });
    if (p.down) g += A.plot([[c.Ttop, p.top], [c.Tend, 0]], { c: 'f-force', w: 2.4, dash: '9 3' });
    for (const z of zs) g += dot(A.X(c.up(z)), A.Y(z), { c: 'f-vel' });
    if (p.down) g += dot(A.X(c.Tend), A.Y(0), { c: 'f-force' });
    if (p.zc < p.top && p.zcLabel !== false) g += hline(p.zc, `凝結高度 ${p.zc} m`, p.zcSide);
    if (s.temps !== false) {
      g += at(p.T0, 0, `${num(p.T0)}℃`, { c: 'f-vel', dx: -15, dy: p.t0Dy ?? -5, a: 'end' });
      if (p.zc < p.top) g += at(c.Tc, p.zc, `${num(c.Tc)}℃`, { c: 'f-vel', dx: -8, dy: 14, a: 'end' });
      g += at(c.Ttop, p.top, `${p.down ? '山頂 ' : ''}${num(c.Ttop)}℃`, { c: 'f-vel', dx: 0, dy: -8, a: 'middle' });
      if (p.down) g += at(c.Tend, 0, `${num(c.Tend)}℃`, { c: 'f-force', dx: 6, dy: -7 });
    }
    for (const l of p.labels || []) g += at(l.T, l.z, l.s, { c: l.c, a: l.a, dx: 0 });
  }
  if (s.level) g += hline(s.level[0], s.level[1]);
  if (s.sat) {
    const q = s.sat, T1 = q.T0 - q.gm * (q.z1 - q.z0) / 100, p = s.parcels[0], Tp = calc.parcel(p).Ttop;
    if (Math.abs(calc.envAt(s.env, q.z0) - q.T0) > 0.05) throw new Error('飽和した空気塊の出発点が周囲の気温と一致しません');
    g += A.plot([[q.T0, q.z0], [T1, q.z1]], { c: 'f-force', w: 2.4 });
    for (const [T, z, c] of [[q.T0, q.z0, ''], [T1, q.z1, 'f-force'], [calc.envAt(s.env, q.z1), q.z1, '']]) g += dot(A.X(T), A.Y(z), { c });
    g += at(T1, q.z1, `飽和 ${num(T1)}℃`, { c: 'f-force' }) + at(calc.envAt(s.env, q.z1), q.z1, `周囲 ${num(calc.envAt(s.env, q.z1))}℃`, { dx: -8, a: 'end' });
    g += at(q.T0, q.z0, `周囲 ${num(q.T0)}℃`) + at(Tp, p.top, `${num(Tp)}℃`, { c: 'f-vel', dx: -8, a: 'end' });
  }
  if (s.dew) {
    const p = s.parcels[0], zc = p.zc, Td = (z) => s.dew.T - s.dew.rate * z / 100;
    if (Math.abs(calc.parcel(p).up(zc) - Td(zc)) > 0.05) throw new Error('凝結高度で気温と露点が一致しません');
    g += A.plot([[Td(0), 0], [Td(zc), zc]], { c: 'f-comp', w: 2, dash: '3 3' }) + dot(A.X(Td(0)), A.Y(0), { c: 'f-comp' });
    g += at(Td(zc * s.dew.at), zc * s.dew.at, '露点', { c: 'f-comp', dx: -7, a: 'end' });
  }
  if (s.marks) {
    const p = s.parcels[0], [lfc, el] = calc.crossings(calc.parcel(p).up, s.env, 1, s.y[0]);
    g += hline(lfc, `自力で上昇し始める 約 ${Math.round(lfc / 100) * 100} m`) + hline(el, `雲頂 約 ${Math.round(el / 100) * 100} m`);
    for (const z of [lfc, el]) g += dot(A.X(calc.parcel(p).up(z)), A.Y(z), { c: 'f-force', open: true, r: 5 });
  }
  return svg(A.h, g, s.alt);
}

// ---------------------------------------------------------------- 放射壊変
// {n: 半減期の何倍か, x: 最大, half: '5730 年', mark: 'グラフに書く時間'}
function decay(s) {
  const A = axes({ x: { min: 0, max: s.x, ticks: range(0, s.x, 1), label: '経過した時間（半減期の何倍か）' }, y: { min: 0, max: 100, ticks: [0, 25, 50, 75, 100], label: 'はじめの親核種に対する割合 [%]' } });
  const curve = (f) => range(0, s.x, 0.05).map(t => [t, f(t)]);
  const P = (t) => 100 * calc.parent(t);
  let g = A.s + A.plot(curve(P), { c: 'f-vel', w: 2.4 });
  g += text(A.X(0.28), A.Y(P(0.28)) - 8, '親核種', { a: 'start', c: 'f-vel', b: true });
  if (s.daughter) g += A.plot(curve(t => 100 - P(t)), { c: 'f-force', w: 2.2, dash: '8 3' }) + text(A.X(0.45), A.Y(100 - P(0.45)) + 18, '娘核種', { a: 'start', c: 'f-force', b: true });
  const p = P(s.n);
  g += line([[A.X(s.n), A.box.B], [A.X(s.n), A.Y(s.daughter ? 100 - p : p)]], { dash: '4 3' }) + dot(A.X(s.n), A.Y(p), { c: 'f-vel' });
  g += text(A.X(s.n) + 6, A.Y(p) - 7, `${num(p)}%`, { a: 'start', c: 'f-vel', b: true });
  if (s.daughter) g += dot(A.X(s.n), A.Y(100 - p), { c: 'f-force' }) + text(A.X(s.n) + 4, A.Y(100 - p) + 17, `${num(100 - p)}%`, { a: 'start', c: 'f-force', b: true });
  else g += line([[A.box.L, A.Y(p)], [A.X(s.n), A.Y(p)]], { dash: '4 3' });
  g += text(A.X(s.n) + 6, A.Y(s.markAt), s.mark, { a: 'start', b: true });
  return svg(A.h, g, s.alt);
}

// ---------------------------------------------------------------- 震源・震央・観測点の断面
// {depth, stations: [{d, name}]}（距離は km。縦横は同じ縮尺）
function hypo(s) {
  const far = Math.max(...s.stations.map(x => x.d)), k = Math.min(215 / far, 200 / s.depth);
  const x0 = 82, y0 = 56, X = (d) => x0 + d * k, yh = y0 + s.depth * k, H = yh + 34;
  let g = area([[8, y0], [W - 8, y0], [W - 8, H - 4], [8, H - 4]], { o: 0.06 }) + line([[8, y0], [W - 8, y0]], { w: 2 });
  g += text(W - 10, y0 + 16, '地表', { a: 'end' });
  g += line([[x0, y0], [x0, yh]], { dash: '5 3' });
  for (const t of s.stations) {
    if (!t.d) continue;
    const R = calc.hypo({ depth: s.depth, d: t.d }), xs = X(t.d);
    g += line([[x0, yh], [xs, y0]], { c: 'f-force', w: 2.2 });
    g += text((x0 + xs) / 2 + 12, (y0 + yh) / 2 + 14, `震源距離 ${num(R)} km`, { a: 'start', c: 'f-force', b: true });
    g += text((x0 + xs) / 2, y0 - 8, `震央距離 ${num(t.d)} km`, { c: 'f-vel', b: true });
    g += line([[x0, y0], [xs, y0]], { c: 'f-vel', w: 3 }) + dot(xs, y0, { r: 4.5 }) + text(xs, y0 - 26, `観測点${t.name ? ' ' + t.name : ''}`);
    g += line([[x0 + 9, y0], [x0 + 9, y0 + 9], [x0, y0 + 9]], { w: 1 });
  }
  const at0 = s.stations.find(t => !t.d);
  g += dot(x0, y0, { r: 4.5 }) + text(x0, y0 - 26, at0 ? `震央（観測点 ${at0.name}）` : '震央');
  g += text(x0 - 7, (y0 + yh) / 2, '深さ', { a: 'end', b: true }) + text(x0 - 7, (y0 + yh) / 2 + 16, `${num(s.depth)} km`, { a: 'end', b: true });
  g += dot(x0, yh, { r: 6, c: 'f-force' }) + text(x0, yh + 22, '震源', { b: true });
  return svg(H, g, s.alt);
}

// ---------------------------------------------------------------- 子午線の面で見た天球（左が南、右が北）
// {lat, dec, name}：天体の南中・正中高度   {lat, circumpolar: true}：周極星の範囲
function meridian(s) {
  const cx = W / 2, cy = 186, R = 140, pt = (th, r = R) => [cx - r * Math.cos(th * rad), cy - r * Math.sin(th * rad)];
  const lab = (th, str, o = {}) => { const [x, y] = pt(th, R + (o.r ?? 13)); const c = -Math.cos(th * rad); return text(x + (o.dx || 0), y + (o.dy ?? 4), str, { a: o.a || (c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle'), ...o }); };
  const ang = (r, a, b, o) => arc(cx, cy, r, 180 - a, 180 - b, o);
  let g = arc(cx, cy, R, 180, 0, { w: 1.2 }) + line([[12, cy], [W - 12, cy]], { w: 2 });
  g += text(18, cy + 18, '南', { b: true }) + text(W - 18, cy + 18, '北', { b: true }) + text(cx, cy + 18, '観測者') + dot(cx, cy);
  g += line([pt(90), [cx, cy]], { dash: '2 3', o: 0.7 }) + text(cx, cy - R - 8, '天頂');
  const eq = 90 - s.lat;
  if (s.circumpolar) {
    const pole = 180 - s.lat, lim = 180 - 2 * s.lat;
    const fan = [[cx, cy]]; for (let t = lim; t <= 180; t += 2) fan.push(pt(t));
    g += area(fan, { c: 'f-vel', o: 0.16 }) + line([[cx, cy], pt(pole)], { c: 'f-vel', w: 2.2 }) + line([[cx, cy], pt(lim)], { c: 'f-force', w: 1.8, dash: '6 3' });
    g += line([[cx, cy], pt(eq)], { w: 1.6, dash: '6 3' }) + lab(eq, '天の赤道');
    g += lab(pole, '天の北極', { c: 'f-vel', b: true, dx: -18, dy: -4 }) + text(pt(152, 84)[0], pt(162, 84)[1] + 4, `${num(s.lat)}°`, { c: 'f-vel', b: true });
    g += text(pt(lim + s.lat / 2, 84)[0], pt(lim + s.lat / 2, 84)[1] + 4, `${num(s.lat)}°`, { c: 'f-vel', b: true });
    g += text(pt(70, 46)[0], pt(70, 46)[1], '90°') + ang(30, eq, pole);
    g += lab(lim, `赤緯 +${num(90 - s.lat)}°`, { c: 'f-force', b: true, dx: 6, dy: -4, a: 'start' });
    return svg(cy + 28, g, s.alt);
  }
  const m = calc.meridian(s), south = m.th <= 90, a0 = south ? 0 : 180;
  g += line([[cx, cy], pt(eq)], { w: 1.6, dash: '6 3' }) + lab(eq, '天の赤道', { dy: s.eqDy });
  g += line([[cx, cy], pt(m.th)], { c: 'f-force', w: 2.2 }) + dot(...pt(m.th), { r: 6, c: 'f-force' }) + lab(m.th, s.name, { c: 'f-force', b: true, dy: s.nameDy, r: 15 });
  g += ang(52, a0, m.th, { c: 'f-force', w: 1.8 });
  const mid = (a0 + m.th) / 2; g += text(pt(mid, 60)[0], pt(mid, 60)[1] + 4, `${num(m.alt)}°`, { c: 'f-force', b: true, a: south ? 'end' : 'start' });
  g += ang(92, eq, m.th, { c: 'f-vel', w: 1.8 });
  const me = (eq + m.th) / 2; g += text(pt(me, 108)[0], pt(me, 108)[1] + 4, `${num(Math.abs(s.dec))}°`, { c: 'f-vel', b: true });
  g += ang(30, 90, eq); const mz = (90 + eq) / 2; g += ((m.th - 90) * (m.th - eq) < 0 ? text(cx + (south ? 7 : -7), cy - 36, `${num(Math.abs(s.lat))}°`, { a: south ? 'start' : 'end' }) : text(pt(mz, 42)[0], pt(mz, 42)[1] + 2, `${num(Math.abs(s.lat))}°`));
  return svg(cy + 28, g, s.alt);
}

// ---------------------------------------------------------------- アイソスタシーの柱
// {unit, columns: [{name, up, layers: [{n, h, rho, k, lab, draw}]}], base}（up：基準の高さより上に出る分、draw：厚さのわからない層をかく高さ）
const FILL = { ice: 0.05, sea: 0.12, crust: 0.24, mantle: 0.42 };
function isostasy(s) {
  const [a, b] = s.columns.map(calc.columnMass);
  if (Math.abs(a - b) > 0.005 * a) throw new Error(`柱の重さがつり合いません（${a} と ${b}）`);
  const dh = (l) => l.draw ?? l.h * s.px, up = Math.max(...s.columns.map(c => c.up)) * s.px, y0 = 34 + up, w = 104;
  const xs = [48, 208]; let g = '', bot = 0;
  s.columns.forEach((c, i) => {
    let y = y0 - c.up * s.px;
    g += text(xs[i] + w / 2, 14, c.name, { b: true });
    for (const l of c.layers) {
      const h = dh(l), P = [[xs[i], y], [xs[i] + w, y], [xs[i] + w, y + h], [xs[i], y + h]];
      g += area(P, { c: l.k === 'sea' || l.k === 'ice' ? 'f-vel' : l.k === 'mantle' ? 'f-force' : '', o: FILL[l.k] }) + line(P, { close: true, w: 1.2 });
      const t = `${l.n}（${l.rho.toFixed(1 + (l.k === 'ice'))}）`;
      if (h >= 34) g += text(xs[i] + w / 2, y + h / 2 - 3, t) + text(xs[i] + w / 2, y + h / 2 + 13, l.lab, { b: true });
      else g += text(xs[i] + w / 2, y + h / 2 + 4, `${l.n} ${l.lab}`);
      y += h;
    }
    bot = Math.max(bot, y); c._y = y;
  });
  if (Math.abs(s.columns[0]._y - s.columns[1]._y) > 0.6) throw new Error('柱の底がそろっていません');
  g += line([[14, y0], [W - 14, y0]], { dash: '6 4', w: 1 }) + text(16, y0 - 5, s.base, { a: 'start' });
  g += line([[14, bot], [W - 14, bot]], { w: 2.4, c: 'f-force' }) + text(W / 2, bot + 17, '補償面（ここにかかる重さが等しい）', { c: 'f-force', b: true });
  return svg(bot + 26, g, s.alt);
}

// ---------------------------------------------------------------- 直接波と屈折波の走時
function refraction(s) {
  const c = calc.refraction(s), A = axes({ x: { min: 0, max: s.x[0], ticks: range(0, s.x[0], s.x[1]), label: '震央距離 [km]' }, y: { min: 0, max: s.y[0], ticks: range(0, s.y[0], s.y[1]), label: '到着までの時間 [秒]' }, h: 290 });
  const t1 = (x) => x / s.v1, t2 = (x) => x / s.v2 + c.t0, end = Math.min(s.x[0], s.y[0] * s.v1);
  let g = A.s + A.plot([[0, 0], [end, t1(end)]], { w: 1.4, dash: '6 3', c: 'f-vel' }) + A.plot([[0, c.t0], [s.x[0], t2(s.x[0])]], { w: 1.4, dash: '2 3', c: 'f-force' });
  g += A.plot([[0, 0], [c.xc, t1(c.xc)]], { w: 3, c: 'f-vel' }) + A.plot([[c.xc, t1(c.xc)], [s.x[0], t2(s.x[0])]], { w: 3, c: 'f-force' });
  const X = A.X, Y = A.Y, q = s.x[0];
  g += text(X(c.xc * 0.33) + 8, Y(t1(c.xc * 0.33)) + 16, `直接波（傾き 1/${num(s.v1)}）`, { a: 'start', c: 'f-vel', b: true });
  g += text(X(q) - 4, Y(t2(q)) + s.refDy, `屈折波（傾き 1/${num(s.v2)}）`, { a: 'end', c: 'f-force', b: true });
  g += dot(X(c.xc), Y(t1(c.xc)), { r: 5 }) + line([[X(c.xc), Y(t1(c.xc))], [X(c.xc), A.box.B]], { dash: '4 3' });
  g += text(X(c.xc) + s.xcDx, A.box.B - 8, s.xcLab, { a: s.xcDx > 0 ? 'start' : 'end', b: true });
  g += dot(X(0), Y(c.t0), { c: 'f-force' }) + text(X(0) + 7, Y(c.t0) - 37, `切片 ${s.t0Lab}`, { a: 'start', c: 'f-force' });
  return svg(A.h, g, s.alt);
}

// ---------------------------------------------------------------- 惑星の軌道（北側から見た図。公転は反時計回り）
const sun = (x, y) => dot(x, y, { r: 9, c: 'f-cur' }) + text(x, y + 25, '太陽', { b: true });
function elongation(s) {
  const cx = W / 2, cy = 158, R = 128, r = R * s.a, th = calc.elongation(s.a);
  // 地球を下に置く。金星の軌道への接線の接点（太陽−金星−地球が直角）
  const E = [cx, cy + R], f = (90 - th) * rad, V = [cx - r * Math.sin(f), cy + r * Math.cos(f)];
  let g = circle(cx, cy, R, { dash: '5 4' }) + circle(cx, cy, r);
  g += line([[cx, cy], E], { w: 1.4 }) + line([[cx, cy], V], { w: 1.4 }) + line([E, V], { c: 'f-force', w: 2.2 });
  const u = [(cx - V[0]) / r, (cy - V[1]) / r], v = [(E[0] - V[0]), (E[1] - V[1])], vl = Math.hypot(...v), k = 11;
  g += line([[V[0] + u[0] * k, V[1] + u[1] * k], [V[0] + (u[0] + v[0] / vl) * k, V[1] + (u[1] + v[1] / vl) * k], [V[0] + v[0] / vl * k, V[1] + v[1] / vl * k]], { w: 1 });
  g += arc(E[0], E[1], 36, 90, 90 + th, { c: 'f-force' }) + text(E[0] - 17, E[1] - 44, `${num(th, 0)}°`, { c: 'f-force', b: true });
  g += dot(cx, cy, { r: 9, c: 'f-cur' }) + text(cx, cy - 16, '太陽', { b: true }) + dot(...E, { r: 6, c: 'f-vel' }) + text(E[0], E[1] + 21, '地球', { b: true }) + dot(...V, { r: 5 }) + text(V[0] - 6, V[1] + 21, '金星', { a: 'end', b: true });
  g += text(cx + 8, cy + R / 2, '1 天文単位', { a: 'start' }) + text((cx + V[0]) / 2 - 2, (cy + V[1]) / 2 - 9, num(s.a, 2), { a: 'end' });
  return svg(cy + R + 30, g, s.alt);
}
function ellipsePts(cx, cy, a, b, t0 = 0, t1 = 360) { const o = []; for (let t = t0; t <= t1; t += 3) o.push([cx + a * Math.cos(t * rad), cy - b * Math.sin(t * rad)]); return o; }
function transfer(s) {
  const k = 128 / s.r1, cx = W / 2, cy = 144, a = (s.r1 + s.r2) / 2, e = (s.r1 - s.r2) / (s.r1 + s.r2), el = calc.ellipse({ a, e });
  // 太陽 (cx, cy) が焦点。遠日点 A は右、近日点 B は左。北から見て反時計回りに A → 上 → B
  const ox = cx + el.c * k; let g = circle(cx, cy, s.r1 * k, { dash: '5 4' }) + circle(cx, cy, s.r2 * k, { dash: '2 3' });
  const half = ellipsePts(ox, cy, a * k, el.b * k, 0, 180); g += line(half, { c: 'f-force', w: 2.6 }) + line(ellipsePts(ox, cy, a * k, el.b * k, 180, 360), { c: 'f-force', w: 1.2, dash: '4 3' });
  g += line([half[28], half[32]], { c: 'f-force', w: 2.6, arrow: true });
  const A = [cx + s.r1 * k, cy], B = [cx - s.r2 * k, cy];
  g += line([B, A], { w: 1 }) + sun(cx, cy) + dot(...A, { r: 5, c: 'f-force' }) + dot(...B, { r: 5, c: 'f-force' });
  g += text(A[0] + 9, cy - 8, 'A', { a: 'start', b: true, size: 14 }) + text(B[0] - 9, cy - 8, 'B', { a: 'end', b: true, size: 14 });
  g += text((cx + A[0]) / 2 + 6, cy - 7, num(s.r1, 2)) + text((cx + B[0]) / 2 - 2, cy - 7, num(s.r2, 2));
  g += text(cx, cy + s.r1 * k + 20, `長軸 AB = ${num(s.r1 + s.r2, 2)} 天文単位 → 長半径 ${num(a, 2)} 天文単位`, { b: true });
  return svg(cy + s.r1 * k + 30, g, s.alt);
}
function ellipse(s) {
  const c = calc.ellipse(s), k = 150 / s.a, cx = W / 2, cy = 26 + c.b * k, S = [cx + c.c * k, cy], P = [cx + s.a * k, cy], Q = [cx - s.a * k, cy];
  let g = line(ellipsePts(cx, cy, s.a * k, c.b * k), { w: 2 }) + line([Q, P], { w: 1 }) + sun(...S);
  g += dot(cx, cy) + text(cx, cy + 18, '中心') + dot(...P, { r: 5, c: 'f-force' }) + dot(...Q, { r: 5, c: 'f-vel' });
  g += text(P[0] - 9, cy - 34, '近日点', { a: 'end', c: 'f-force', b: true }) + text(Q[0] + 9, cy - 12, '遠日点', { a: 'start', c: 'f-vel', b: true });
  g += text((cx + S[0]) / 2, cy - 8, `ae = ${num(c.c)}`);
  const dim = (x0, x1, y, str, cc) => line([[x0, y], [x1, y]], { c: cc, arrow: true }) + line([[x1, y], [x0, y]], { c: cc, arrow: true }) + text((x0 + x1) / 2, y + 16, str, { c: cc, b: true });
  const y = cy + c.b * k + 18;
  g += dim(Q[0], S[0], y, `a + ae = ${num(c.Q)}`, 'f-vel') + dim(S[0], P[0], y, `a − ae = ${num(c.q)}`, 'f-force');
  return svg(y + 26, g, s.alt);
}

// ---------------------------------------------------------------- 傾いた地層の断面
function dipLayer(s) {   // 水平な地表、右（北）へ傾く層
  const c = calc.dipLayer(s), k = 2.1, x0 = 70, y0 = 46, t = Math.tan(s.dip * rad), X = (v) => x0 + v * k, Yd = (v) => y0 + v * k, end = (W - 10 - x0) / k;
  const xb = X(s.width), H = Yd(end * t) + 12, up = (end - s.width) * t;
  let g = area([[x0, y0], [xb, y0], [X(end), Yd(up)], [X(end), Yd(end * t)]], { c: 'f-cur', o: 0.24 });
  g += line([[x0, y0], [X(end), Yd(end * t)]], { w: 1.8 }) + line([[xb, y0], [X(end), Yd(up)]], { w: 1.8 }) + line([[8, y0], [W - 8, y0]], { w: 2.2 });
  g += text(14, y0 - 8, '南', { b: true }) + text(W - 14, y0 - 8, '北', { b: true }) + text((x0 + xb) / 2, y0 - 10, `地表の幅 ${num(s.width)} m`, { b: true });
  g += line([[xb, y0], [xb, Yd(c.depth)]], { c: 'f-vel', w: 2.4, dash: '6 3' }) + dot(xb, Yd(c.depth), { c: 'f-vel' }) + text(xb + 8, Yd(c.depth * 0.62), `${num(c.depth, 0)} m`, { a: 'start', c: 'f-vel', b: true });
  // 上面の露頭から下面へ下ろした垂線＝厚さ
  const f = [X(s.width * Math.cos(s.dip * rad) ** 2), Yd(s.width * Math.cos(s.dip * rad) * Math.sin(s.dip * rad))];
  g += line([[xb, y0], f], { c: 'f-force', w: 2.4 }) + dot(...f, { c: 'f-force' }) + text(f[0] - 10, f[1] + 18, `厚さ ${num(c.thick)} m`, { a: 'end', c: 'f-force', b: true });
  g += arc(x0, y0, 34, 0, -s.dip) + text(x0 + 42, y0 + 16, `${num(s.dip)}°`, { a: 'start' }) + text(X(end) - 12, Yd((up + end * t) / 2) + 4, '砂岩層', { a: 'end' });
  return svg(H, g, s.alt);
}
function dipTunnel(s) {  // {z0: トンネルの標高, x1, z1: 露頭, dip}。東へ下がる境界面
  const k = 1.12, x0 = 40, z2 = s.z1 + 45, Y = (z) => 24 + (z2 + 20 - z) * k, X = (v) => x0 + v * k, hit = s.x1 + (s.z1 - s.z0) / Math.tan(s.dip * rad);
  const gd = [[-30, s.z0 - 10], [0, s.z0], [s.x1, s.z1], [275, z2]], yb = Y(s.z0 - 50);
  let g = area([...gd.map(p => [X(p[0]), Y(p[1])]), [X(275), yb], [X(-30), yb]], { o: 0.07 }) + line(gd.map(p => [X(p[0]), Y(p[1])]), { w: 2.2 });
  const far = s.x1 + (s.z1 - s.z0 + 40) / Math.tan(s.dip * rad);
  g += line([[X(s.x1), Y(s.z1)], [X(far), Y(s.z0 - 40)]], { c: 'f-force', w: 2.2 }) + text(X(far) - 16, Y(s.z0 - 40) + 2, '境界面', { a: 'end', c: 'f-force', b: true });
  g += line([[X(0), Y(s.z0)], [X(hit), Y(s.z0)]], { c: 'f-vel', w: 3 }) + dot(X(hit), Y(s.z0), { c: 'f-vel', r: 5 }) + dot(X(0), Y(s.z0), { r: 5 }) + text(X(0) - 2, Y(s.z0) - 11, 'Q', { b: true, size: 14 });
  g += line([[X(s.x1), Y(s.z1)], [X(s.x1), Y(s.z0)]], { dash: '4 3' }) + dot(X(s.x1), Y(s.z1), { c: 'f-force', r: 5 }) + text(X(s.x1) - 8, Y(s.z1) - 12, `露頭（標高 ${s.z1} m）`, { a: 'end', b: true });
  g += text(X(s.x1) - 6, Y((s.z0 + s.z1) / 2) + 6, `${s.z1 - s.z0} m`, { a: 'end' }) + text(X(s.x1 / 2), Y(s.z0) + 18, `${s.x1} m`, { c: 'f-vel', b: true }) + text(X((s.x1 + hit) / 2), Y(s.z0) + 18, `${num(hit - s.x1)} m`, { c: 'f-vel', b: true });
  g += text(X(hit) + 9, Y(s.z0) + 4, `標高 ${s.z0} m`, { a: 'start' }) + text(16, yb + 18, '西', { b: true }) + text(W - 16, yb + 18, '東', { b: true });
  return svg(yb + 26, g, s.alt);
}

// ---------------------------------------------------------------- P波の初動の押し引きと横ずれ断層（真上から見た図）
function firstMotion(s) {
  const cx = W / 2, cy = 150, R = 118; let g = circle(cx, cy, R, { w: 1, o: 0 });
  const q = (a0) => { const p = [[cx, cy]]; for (let t = a0; t <= a0 + 90; t += 3) p.push([cx + R * Math.cos(t * rad), cy - R * Math.sin(t * rad)]); return p; };
  g += area(q(0), { c: 'f-force', o: 0.16 }) + area(q(180), { c: 'f-force', o: 0.16 });
  g += line([[cx - R, cy], [cx + R, cy]], { dash: '5 4' }) + line([[cx, cy - R], [cx, cy + R]], { w: 3 });
  const at = (a, r) => [cx + r * Math.cos(a * rad), cy - r * Math.sin(a * rad)];
  for (const [a, t] of [[45, '押し'], [225, '押し'], [135, '引き'], [315, '引き']]) { const [x, y] = at(a, 62); g += text(x, y + 4, t, { b: true, size: 14, c: t === '押し' ? 'f-force' : '' }); }
  g += line([[cx + 16, cy + 42], [cx + 16, cy - 42]], { c: 'f-vel', w: 3, arrow: true }) + line([[cx - 16, cy - 42], [cx - 16, cy + 42]], { c: 'f-vel', w: 3, arrow: true });
  g += line([at(135, R + 34), at(135, R - 16)], { w: 4, arrow: true }) + line([at(315, R + 34), at(315, R - 16)], { w: 4, arrow: true });
  g += text(at(135, R + 34)[0] - 4, at(135, R + 34)[1] - 4, '圧縮', { b: true, a: 'end' }) + text(at(315, R + 34)[0] + 4, at(315, R + 34)[1] + 12, '圧縮', { b: true, a: 'start' });
  g += text(cx, cy - R - 8, '北', { b: true }) + text(cx, cy + R + 19, '断層（南北）', { b: true });
  return svg(cy + R + 30, g, s.alt);
}

// ---------------------------------------------------------------- 北へ進む台風と風向（真上から見た図）
const DIR8 = ['東', '北東', '北', '北西', '西', '南西', '南', '南東'];
// 観測点が進路の東（side = 1）・西（-1）に dx、台風の中心が観測点より dy だけ北にあるときの風向。反時計回りに、内向き 20° で吹きこむ
calc.typhoonWind = ({ dx, dy }) => { const to = Math.atan2(-dy, dx) / rad + 110; return { to, from: DIR8[Math.round((((to + 180) % 360) + 360) % 360 / 45) % 8] }; };
export const TYPHOON_STEPS = [[-85, 255], [0, 170], [65, 105]];   // [中心の北へのずれ, 図の y]
function typhoon(s) {
  const pan = (ox, name, side) => {
    const cx = ox + 90 - side * 22; let g = text(ox + 90, 16, name, { b: true });
    g += line([[cx, 296], [cx, 34]], { w: 1.4, dash: '5 4', arrow: true }) + text(cx - side * 9, 46, '進路', { a: side > 0 ? 'end' : 'start' });
    TYPHOON_STEPS.forEach(([dy, y], i) => {
      const w = calc.typhoonWind({ dx: side * 66, dy }), L = 17, u = [Math.cos(w.to * rad) * L, -Math.sin(w.to * rad) * L], p = [cx + side * 62, y];
      g += circle(cx, y, 12, { w: 1.4 }) + text(cx, y + 5, i + 1, { size: 14, b: true });
      g += line([[p[0] - u[0], p[1] - u[1]], [p[0] + u[0], p[1] + u[1]]], { c: 'f-vel', w: 2.6, arrow: true });
      g += text(p[0], y + 32, `${w.from}の風`, { c: 'f-vel', b: true });
    });
    return g;
  };
  const g = pan(0, s.names[1], -1) + pan(180, s.names[0], 1) + line([[180, 6], [180, 296]], { w: 0.8, o: 0.4 });
  return svg(302, g, s.alt);
}

export const GENERATORS = { lapse, decay, hypo, meridian, isostasy, refraction, elongation, transfer, ellipse, 'dip-layer': dipLayer, 'dip-tunnel': dipTunnel, 'first-motion': firstMotion, typhoon };
