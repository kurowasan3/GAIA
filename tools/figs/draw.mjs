// 解説図の部品：文字・線・矢印・グラフの軸。色は currentColor とクラスだけで指定する（ダークモードは css/style.css が決める）
//   図の幅は W（360）を標準にする。本文の幅が約 350px のスマートフォンでほぼ等倍になり、12 の文字が 11px 以上で読める
export const W = 360;
export const MIN_FONT = 12;
export const n1 = (v) => String(Math.round(v * 10) / 10);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cl = (c) => c ? ` class="${c}"` : '';
export function text(x, y, s, { a = 'middle', size = 12, c = '', b = false } = {}) {
  if (size < MIN_FONT) throw new Error(`文字が小さすぎます（${size}）：${s}`);
  return `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" text-anchor="${a}"${b ? ' font-weight="700"' : ''}${cl(c)} fill="currentColor">${esc(s)}</text>`;
}
export function line(pts, { c = '', w = 1.4, dash = '', arrow = false, close = false, fill = 'none', o = 1 } = {}) {
  const d = 'M' + pts.map(p => `${n1(p[0])} ${n1(p[1])}`).join('L') + (close ? 'Z' : '');
  let s = `<path d="${d}"${cl(c)} fill="${fill}" stroke="currentColor" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}${o !== 1 ? ` opacity="${o}"` : ''} stroke-linejoin="round"/>`;
  if (arrow) s += head(pts[pts.length - 2], pts[pts.length - 1], c);
  return s;
}
// 矢じり（marker を使わない：id の衝突と、色が親から伝わらない問題をさける）
export function head(p, q, c = '', L = 8) {
  const t = Math.atan2(q[1] - p[1], q[0] - p[0]);
  const at = (d) => [q[0] - L * Math.cos(t + d), q[1] - L * Math.sin(t + d)];
  return `<path d="M${n1(q[0])} ${n1(q[1])}L${at(0.42).map(n1).join(' ')}L${at(-0.42).map(n1).join(' ')}Z"${cl(c)} fill="currentColor"/>`;
}
export const dot = (x, y, { r = 3.6, c = '', open = false } = {}) =>
  `<circle cx="${n1(x)}" cy="${n1(y)}" r="${r}"${cl(c)} ${open ? 'fill="none" stroke="currentColor" stroke-width="1.6"' : 'fill="currentColor"'}/>`;
export const circle = (x, y, r, { c = '', w = 1.2, dash = '', fill = 'none', o = 1 } = {}) =>
  `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}"${cl(c)} fill="${fill}"${o !== 1 ? ` fill-opacity="${o}"` : ''} stroke="currentColor" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
export const area = (pts, { c = '', o = 0.12 } = {}) =>
  `<path d="M${pts.map(p => p.map(n1).join(' ')).join('L')}Z"${cl(c)} fill="currentColor" fill-opacity="${o}"/>`;
// 角の弧（度。0 = 右、反時計回り）
export function arc(cx, cy, r, a0, a1, o = {}) {
  const pts = [];
  for (let i = 0; i <= 24; i++) { const t = (a0 + (a1 - a0) * i / 24) * Math.PI / 180; pts.push([cx + r * Math.cos(t), cy - r * Math.sin(t)]); }
  return line(pts, o);
}
export function svg(h, body, alt) {
  if (!alt) throw new Error('alt がありません');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(alt)}" font-family="sans-serif">${body}</svg>`;
}

// グラフの軸。x・y：{min, max, ticks: [数], label: '名前 [単位]', fmt}
export function axes({ x, y, h = 270, L = 52, R = 14, T = 14, B = 44 }) {
  for (const a of [x, y]) {
    if (!/[[［（].+[\]］）]/.test(a.label)) throw new Error(`軸に単位がありません：${a.label}`);
    if (!(a.max > a.min)) throw new Error('軸の範囲が逆です');
    for (const t of a.ticks) if (t < a.min || t > a.max) throw new Error(`目盛り ${t} が軸の範囲の外です`);
  }
  const X = (v) => L + (v - x.min) / (x.max - x.min) * (W - L - R);
  const Y = (v) => h - B - (v - y.min) / (y.max - y.min) * (h - B - T);
  let s = '';
  for (const t of x.ticks) s += line([[X(t), T], [X(t), h - B]], { w: 0.6, o: 0.25 }) + text(X(t), h - B + 16, (x.fmt || String)(t));
  for (const t of y.ticks) s += line([[L, Y(t)], [W - R, Y(t)]], { w: 0.6, o: 0.25 }) + text(L - 5, Y(t) + 4, (y.fmt || String)(t), { a: 'end' });
  s += line([[L, T], [L, h - B], [W - R, h - B]], { w: 1.3 });
  s += text((L + W - R) / 2, h - 7, x.label);
  s += `<text transform="translate(13 ${n1((T + h - B) / 2)}) rotate(-90)" font-size="12" text-anchor="middle" fill="currentColor">${esc(y.label)}</text>`;
  const plot = (pts, o) => {
    for (const [a, b] of pts) if (a < x.min - 1e-9 || a > x.max + 1e-9 || b < y.min - 1e-9 || b > y.max + 1e-9) throw new Error(`点 (${a}, ${b}) が軸の範囲の外です`);
    return line(pts.map(p => [X(p[0]), Y(p[1])]), o);
  };
  return { X, Y, s, plot, h, box: { L, R: W - R, T, B: h - B } };
}
