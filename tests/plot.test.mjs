// グラフの共通部品（js/lab/model/plot.js・graphs.js）と、作図仕様から作る解説の図の検査
//   ・目盛り：きりのよい値・範囲の中・等間隔、対数軸
//   ・軸名に単位、読み上げの名前・題・数値の表、系列は色以外（線の種類・点の形）でも区別
//   ・ダークモード：色は class と currentColor で指定（CSS が上書きできる）
//   ・文字の実際の大きさ（表示幅 350px）：本文 11px 以上・目盛り 10px 以上（解説用の作図仕様すべて）
//   ・図の要素が viewBox の外に出ない
//   ・物理：半減期で 1/2、屈折波の折れ曲がり点、等密度線が式を満たす
//   node tests/plot.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { plotSVG, niceTicks, logTicks, fmtTick, fontPx, dataTable } from '../js/lab/model/plot.js';
import { decayChart, profileChart, tsChart, refractionChart } from '../js/lab/model/graphs.js';
import { render } from '../tools/geofig.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;

// ---- 目盛り
{
  const t = niceTicks(0, 21, 5);
  ok(t[0] === 0 && t.at(-1) <= 21 && t.every((v, i) => !i || near(v - t[i - 1], t[1] - t[0])), `きりのよい目盛りは等間隔で範囲内（${t}）`);
  ok([1, 2, 2.5, 5].some(m => [1, 10, 100].some(k => near((t[1] - t[0]) / k, m))), '目盛りの間隔は 1・2・2.5・5 × 10ⁿ');
  const tn = niceTicks(-3, 10, 5);
  ok(tn.includes(0) && tn.every(v => v >= -3 && v <= 10) && tn.every((v, i) => !i || near(v - tn[i - 1], tn[1] - tn[0])), `負の範囲もきりのよい値（${tn}）`);
  ok(JSON.stringify(logTicks(0.01, 1000)) === JSON.stringify([0.01, 0.1, 1, 10, 100, 1000]), '対数軸の目盛りは 10 のべき');
  ok(fmtTick(1e6, { log: true }) === '10⁶' && fmtTick(0.1, { log: true }) === '0.1' && fmtTick(0.25) === '0.25', '目盛りの文字（対数は 10ⁿ）');
}

// ---- plotSVG の基本
const spec = { w: 400, h: 300, x: { min: 0, max: 10, label: '時間', unit: 's' }, y: { min: 0, max: 100, label: '距離', unit: 'm' }, alt: 'テスト',
  series: [{ type: 'line', data: [[0, 0], [10, 100]], s: 1, label: 'A' }, { type: 'line', data: [[0, 50], [10, 50]], s: 2, dash: 'dash', label: 'B' }, { type: 'points', data: [[5, 20]], s: 3, marker: 'square', label: 'C' }],
  marks: [{ type: 'vline', at: 5, label: 'x=5' }, { type: 'arrow', from: [1, 90], to: [3, 70], label: '→' }], table: true };
const svg = plotSVG(spec);
ok(svg.includes('時間 [s]') && svg.includes('距離 [m]'), '軸名に単位が付く');
ok(/role="img"/.test(svg) && svg.includes('<title>テスト</title>') && /<desc>[^<]*A：/.test(svg), '読み上げの名前・題・数値の表（desc）');
ok(svg.includes('class="gplot"') && /class="g-line g-s1"/.test(svg) && /class="g-axis"[^>]*stroke="currentColor"/.test(svg), '色は class と currentColor（ダークモードで CSS が上書きできる）');
ok(/g-s2"[^>]*stroke-dasharray/.test(svg) && /<rect[^>]*class="g-mark g-s3"/.test(svg), '系列は線の種類・点の形でも区別できる');
ok(svg.includes('class="g-legend"') && (svg.match(/class="g-ink"/g) || []).length >= 3, '凡例が出る');
ok(!/NaN|undefined/.test(svg), 'NaN・undefined がない');
const nums = (s, attr) => [...s.matchAll(new RegExp(`\\b${attr}="(-?[\\d.]+)"`, 'g'))].map(m => +m[1]);
const inBox = (s) => { const W = +/viewBox="0 0 ([\d.]+)/.exec(s)[1], H = +/viewBox="0 0 [\d.]+ ([\d.]+)/.exec(s)[1]; return [...nums(s, 'x'), ...nums(s, 'cx')].every(v => v >= -1 && v <= W + 1) && [...nums(s, 'y'), ...nums(s, 'cy')].every(v => v >= -1 && v <= H + 1); };
ok(inBox(svg), '文字・点が viewBox の中にある');
// 文字の広がり（幅の目安）も viewBox の中にあるか
import { textWidth } from '../js/lab/model/plot.js';
const textInBox = (s) => {
  const W = +/viewBox="0 0 ([\d.]+)/.exec(s)[1], H = +/viewBox="0 0 [\d.]+ ([\d.]+)/.exec(s)[1];
  const bad = [];
  for (const m of s.matchAll(/<text x="(-?[\d.]+)" y="(-?[\d.]+)"[^>]*font-size="([\d.]+)"(?:[^>]*text-anchor="(\w+)")?[^>]*>([^<]*)</g)) {
    if (/transform=/.test(m[0])) continue;
    const y = +m[2];
    if (y - +m[3] * 0.85 < -1 || y + +m[3] * 0.25 > H + 1) { bad.push(m[5]); continue; }   // 上下のはみ出し
    const x = +m[1], fs = +m[3], a = m[4] || 'start', w = textWidth(m[5].replace(/&[a-z]+;/g, '&'), fs);
    const [l, r] = a === 'end' ? [x - w, x] : a === 'middle' ? [x - w / 2, x + w / 2] : [x, x + w];
    if (l < -1 || r > W + 1) bad.push(m[5]);
  }
  return bad;
};
ok(!textInBox(svg).length, `文字が横にはみ出さない（${textInBox(svg)}）`);
ok(dataTable(spec).startsWith('横軸：時間 [s]、縦軸：距離 [m]。'), '数値の表は軸名から始まる');
const logSvg = plotSVG({ x: { min: 0.1, max: 1000, log: true, label: '周期', unit: '年' }, y: { min: 0.1, max: 100, log: true, label: '半径', unit: 'au' }, series: [{ type: 'line', data: [[1, 1], [1000, 100]] }] });
ok(logSvg.includes('>10³<') && inBox(logSvg), '対数軸を描ける');

// ---- 物理
{
  const d = decayChart({ T: 7e8, tmax: 2.1e9, div: 1e8, unit: '億年', marks: [{ t: 1.4e9, label: '14 億年' }] });
  const pts = [...d.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="4.5" class="g-mark g-s1"/g)].map(m => [+m[1], +m[2]]);
  ok(pts.length === 1, '放射壊変：時刻の印の点');
  const desc = /<desc>([^<]*)<\/desc>/.exec(d)[1];
  const half = /<desc>([^<]*)<\/desc>/.exec(decayChart({ T: 1, tmax: 5, inHalfLives: true }))[1];
  ok(/親核種：\(0, 1\)/.test(desc) && half.includes('(1, 1/2)') && half.includes('(2, 1/4)') && half.includes('娘核種：(0, 0)'), `放射壊変：半減期で 1/2、2倍で 1/4（${half.slice(0, 90)}…）`);
  const r = refractionChart({ v1: 6, v2: 8, t0: 8, data: [{ x: 120, t: 20 }] });
  ok(r.includes('折れ曲がり 192 km') && r.includes('切片 8 s'), '屈折波：折れ曲がり点 192 km（x/6 = x/8 + 8）');
  const rho = (T, S) => 1027 - 0.1 * (T - 5) + 0.8 * (S - 34);
  const ts = tsChart({ rho, isopycnals: [1027.04], smin: 32, smax: 35.5, tmin: -3, tmax: 10, points: [{ S: 33.8, T: 3, label: 'P' }] });
  ok(ts.includes('1027.04') && inBox(ts), 'T-S 図：等密度線とその値');
  const prof = profileChart({ lines: [{ pts: [[20, 0], [14, 600], [9, 1600]], label: '上昇' }], levels: [{ z: 600, label: '凝結' }] });
  ok(prof.includes('気温 [℃]') && prof.includes('高度 [m]') && inBox(prof), '気温の高度分布：軸と単位');
}

// ---- 作図仕様から作る解説の図（use: solution）：作り直すと同じ・文字の大きさ・範囲
{
  const specs = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.fig.json')) specs.push(p); } };
  walk(path.join(root, 'content/problems'));
  const sol = specs.filter(p => JSON.parse(fs.readFileSync(p, 'utf8')).use === 'solution');
  ok(sol.length >= 3, `解説用の作図仕様がある（${sol.length}件）`);
  for (const p of sol) {
    const id = path.basename(path.dirname(p));
    const s = render(JSON.parse(fs.readFileSync(p, 'utf8')), id.toLowerCase() + '-a');
    const svgFile = fs.readFileSync(p.replace(/\.fig\.json$/, '.svg'), 'utf8');
    ok(svgFile === s + '\n', `${id}：作り直すと同じ SVG`);
    const px = fontPx(s, 350);
    const ticks = [...s.matchAll(/font-size="([\d.]+)"[^>]*class="g-lbl"/g)].length;
    const body = [...s.matchAll(/font-size="([\d.]+)"[^>]*class="(?!g-lbl)/g)].map(m => +m[1] * 350 / +/viewBox="0 0 ([\d.]+)/.exec(s)[1]);
    ok(Math.min(...px) >= 10 && Math.min(...body) >= 11 && ticks > 0, `${id}：表示幅 350px で本文 ${Math.min(...body).toFixed(1)}px・目盛り ${Math.min(...px).toFixed(1)}px（本文 11 以上・目盛り 10 以上）`);
    const [W, H] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(s).slice(1).map(Number);
    ok(H / W <= 1.6 && inBox(s) && !textInBox(s).length, `${id}：縦長すぎず（高さ/幅 ${(H / W).toFixed(2)}）、要素・文字が viewBox の中（${textInBox(s)}）`);
    const titles = [...s.matchAll(/class="g-axis-t"[^>]*>([^<]*)/g)].map(m => m[1]);
    ok(s.includes('class="gplot"') && titles.length === 2 && titles.some(t => /\[[^\]]+\]/.test(t)), `${id}：色は class で指定、両方の軸に名前があり単位も書く（${titles.join('・')}）`);
  }
}

console.log(`plot.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
