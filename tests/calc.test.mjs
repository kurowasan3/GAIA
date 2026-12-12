// 地学計算ワークベンチの計算エンジン（js/calc/engine.js）の検査
//   ・content/calcs.json の計算モデルと engine.js の MODELS が1対1で、入力・出力のキーが合う
//   ・教科書・計算例の値になる（計算例の文と同じ数値）
//   ・別の考え方（別の式・数値積分・天球のモデル）で求めた値と一致する（同じ式をなぞるだけの検査にしない）
//   ・有効数字の数え方と丸め
//   node tests/calc.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MODELS, run, sigFigs, sigInfo, roundSig, fmt, fmtSig, CONST, LIMITS } from '../js/calc/engine.js';
import { horizonVec, riseSet } from '../js/lab/sky.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const calcs = JSON.parse(fs.readFileSync(path.join(root, 'content/calcs.json'), 'utf8')).calcs;
let n = 0, bad = 0;
const ok = (c, msg) => { n++; if (!c) { bad++; console.log('  ✗', msg); } };
const near = (a, b, rel, msg) => ok(Number.isFinite(a) && Math.abs(a - b) <= Math.abs(b) * rel + 1e-12, `${msg}：${a} ≠ ${b}（許容 ${rel * 100}%）`);
const out = (id, vals) => MODELS[id](vals).out;

// ---------------------------------------------------------------- データとエンジンの対応
const ids = calcs.map(c => c.id);
ok(ids.every(id => MODELS[id]), `calcs.json のすべての計算に engine.js の関数がある（ない：${ids.filter(id => !MODELS[id])}）`);
ok(Object.keys(MODELS).every(id => ids.includes(id)), `engine.js のすべての関数が calcs.json にある（ない：${Object.keys(MODELS).filter(id => !ids.includes(id))}）`);
for (const d of calcs) {
  const r = run(d, {});
  for (const o of d.outputs) ok(Number.isFinite(r.out[o.key]), `${d.id}：初期値で出力 ${o.key} が数になる`);
  ok(Object.keys(r.out).every(k => d.outputs.some(o => o.key === k)), `${d.id}：エンジンの出力がすべて calcs.json にある（${Object.keys(r.out)}）`);
  ok(r.steps.length >= 1 && r.steps.every(s => typeof s === 'string' && s.length > 5), `${d.id}：途中の計算がある`);
  // 範囲の両端でも例外にならない（ただし意図した入力検査の RangeError は除く）
  for (const i of d.inputs) for (const v of [i.min, i.max]) {
    try { const o = MODELS[d.id]({ ...Object.fromEntries(d.inputs.map(x => [x.key, +x.value])), [i.key]: v }).out; ok(Object.values(o).every(x => !Number.isNaN(x)), `${d.id}：${i.key} = ${v} で NaN にならない`); }
    catch (e) { ok(e instanceof RangeError, `${d.id}：${i.key} = ${v} の例外は入力検査（${e.message}）`); }
  }
}

// ---------------------------------------------------------------- 計算例・教科書の値
near(out('eratosthenes', { L: 925, theta: 7.2 }).C, 46250, 1e-9, 'エラトステネス：925 km、7.2° → 46250 km');
near(out('eratosthenes', { L: 450, theta: 4.05 }).C, 40000, 1e-9, 'エラトステネス：450 km、4.05° → 40000 km');
near(out('omori', { vp: 6.0, vs: 3.5, T: 10 }).k, 8.4, 1e-9, '大森公式：k ＝ 8.4 km/s');
near(out('omori', { vp: 6.0, vs: 3.5, T: 10 }).D, 84, 1e-9, '大森公式：D ＝ 84 km');
near(out('magnitude-energy', { M1: 6, M2: 8 }).ratio, 1000, 1e-9, 'M が 2 大きい → 1000 倍');
near(out('magnitude-energy', { M1: 6, M2: 7 }).ratio, 31.62, 1e-3, 'M が 1 大きい → 約 32 倍');
near(out('magnitude-energy', { M1: 6, M2: 7 }).E1, 6.31e13, 1e-3, 'M6 のエネルギー 6.3×10¹³ J');
near(out('airy-root', { h: 3, t0: 30, rc: 2.7, rm: 3.3 }).r, 13.5, 1e-9, '山の根：3 km → 13.5 km');
near(out('heat-flow', { k: 2.5, grad: 30 }).q, 75, 1e-9, '地殻熱流量 75 mW/m²');
near(out('heat-flow', { k: 2.5, grad: 30 }).total, 3.825e13, 1e-9, '地球全体 3.8×10¹³ W');
near(out('plate-speed', { d: 3000, age: 40 }).vcm, 7.5, 1e-9, 'プレートの速さ 7.5 cm/年');
near(out('tsunami-speed', { h: 4000, L: 1000 }).kmh, 712.8, 1e-3, '津波 4000 m → 713 km/h');
near(out('radiometric-age', { T: 4.47e9, ratio: 1 }).t, 4.47e9, 1e-9, 'D/P ＝ 1 → 半減期1回');
near(out('radiometric-age', { T: 5730, ratio: 3 }).t, 11460, 1e-9, 'D/P ＝ 3 → 半減期2回');
near(out('lcl', { T: 25, Td: 17 }).h, 1000, 1e-9, '凝結高度 1000 m');
const fo = out('foehn', { T: 25, Td: 17, H: 2000 });
near(fo.zc, 1000, 1e-9, 'フェーン：凝結高度'); near(fo.Ttop, 10, 1e-9, 'フェーン：山頂 10 ℃'); near(fo.T2, 30, 1e-9, 'フェーン：風下 30 ℃'); near(fo.dT, 5, 1e-9, 'フェーン：5 ℃ 上昇');
near(out('foehn', { T: 25, Td: 10, H: 1000 }).T2, 25, 1e-9, '凝結高度が山より高い → 風下でも同じ気温');
near(out('humidity', { T: 25, Td: 17 }).rh, 61.2, 5e-3, '相対湿度 約 61 %');
near(out('humidity', { T: 25, Td: 25 }).rh, 100, 1e-9, '露点 ＝ 気温 → 100 %');
near(out('humidity', { T: 20, Td: 20 }).a, 17.3, 1e-2, '20 ℃ の飽和水蒸気量 17.3 g/m³（理科年表の値）');
near(out('humidity', { T: 30, Td: 30 }).E, 42.43, 5e-3, '30 ℃ の飽和水蒸気圧 42.4 hPa');
near(out('radiative-eq-temp', { S: 1366, A: 0.3 }).Te, 255, 5e-3, '放射平衡温度 255 K');
const cu = out('culmination', { phi: 35, dec: 23.4 });
near(cu.h, 78.4, 1e-9, '北緯35°・夏至の南中高度 78.4°'); near(cu.day, 14.35, 3e-3, '北緯35°・夏至の昼の長さ 約14.3時間');
near(out('culmination', { phi: 35, dec: 0 }).day, 12, 1e-9, '春分の昼の長さ 12 時間');
near(out('culmination', { phi: 35, dec: 60 }).day, 24, 1e-9, '周極星は沈まない');
near(out('culmination', { phi: 35, dec: -60 }).day, 0, 1e-9, '南の空低い星はのぼらない');
near(out('synodic', { P: 1.88 }).S, 2.136, 1e-3, '火星の会合周期 2.14 年');
near(out('synodic', { P: 0.615 }).S, 1.597, 1e-3, '金星の会合周期 1.60 年');
near(out('kepler3', { a: 5.2, M: 1 }).P, 11.86, 1e-3, '木星の公転周期 11.9 年');
near(out('kepler3', { a: 1, M: 1 }).P, 1, 1e-12, '地球：1 天文単位 → 1 年');
near(out('luminosity', { R: 1, T: 5772 }).L, 1, 1e-12, '太陽 → L ＝ 1');
near(out('luminosity', { R: 1, T: 5772 }).Mabs, 4.83, 1e-9, '太陽 → 絶対等級 4.83');
near(out('luminosity', { R: 760, T: 3600 }).L, 8.74e4, 5e-3, 'ベテルギウス L ≒ 8.7×10⁴');
near(out('luminosity', { R: 1, T: 5772 }).lam, 502, 1e-2, '太陽の λmax 約 500 nm');
near(out('parallax', { p: 0.1 }).ly, 32.6, 1e-9, '0.1″ → 32.6 光年');
near(out('distance-modulus', { m: 5, d: 100 }).M, 0, 1e-12, 'm＝5、100 pc → M＝0');
near(out('distance-modulus', { m: 5, d: 10 }).M, 5, 1e-12, '10 pc では m ＝ M');
near(out('hubble', { d: 100, H0: 70 }).v, 7000, 1e-12, 'ハッブル：100 Mpc → 7000 km/s');
near(out('hubble', { d: 100, H0: 70 }).age, 139.7, 2e-3, '1/H₀ ≒ 140 億年');

// ---------------------------------------------------------------- 別の考え方と一致するか
// 大森公式：S 波と P 波の到着時刻の差を、距離から直接計算すると T に戻る
for (const [vp, vs, T] of [[6, 3.5, 10], [7.8, 4.4, 33], [5.5, 3.2, 4]]) {
  const o = out('omori', { vp, vs, T });
  near(o.D / vs - o.D / vp, T, 1e-12, `大森公式：D/V_S − D/V_P ＝ T（${vp}, ${vs}, ${T}）`);
}
// アイソスタシー：補償面での柱の重さ（密度 × 厚さの和）が、山のある柱とない柱で等しい
for (const h of [1, 3, 5.5, 8]) {
  const { r } = out('airy-root', { h, t0: 30, rc: 2.7, rm: 3.3 });
  const depth = 30 + r;   // 海面からの補償面の深さ
  near(2.7 * (h + 30 + r), 2.7 * 30 + 3.3 * (depth - 30), 1e-12, `アイソスタシー：柱の重さが等しい（h ＝ ${h}）`);
}
// 放射年代：求めた t で (1/2)^(t/T) を計算すると、残っている親核種の割合 P/(P+D) に戻る
for (const ratio of [0.1, 1, 3, 7.5]) {
  const T = 1.25e9, { t } = out('radiometric-age', { T, ratio });
  near(0.5 ** (t / T), 1 / (1 + ratio), 1e-12, `放射年代：壊変の式に戻すと割合が一致（D/P ＝ ${ratio}）`);
}
// 凝結高度・フェーン：空気塊を 1 m ずつ持ち上げて、気温と露点を数値的に追う
function parcel(T0, Td0, H) {
  let T = T0, Td = Td0, z = 0, zc = null;
  for (; z < H; z += 1) {
    if (zc === null && T - Td <= 1e-9) zc = z;
    if (zc === null) { T -= 0.01; Td -= 0.002; } else { T -= 0.005; }
  }
  if (zc === null && T - Td <= 1e-9) zc = z;
  const Ttop = T;
  return { zc, Ttop, T2: Ttop + H * 0.01 };
}
for (const [T, Td, H] of [[25, 17, 2000], [30, 18, 3000], [15, 11, 1500], [20, 5, 1200]]) {
  const p = parcel(T, Td, H), f = out('foehn', { T, Td, H });
  if (p.zc !== null && p.zc < H) near(f.zc, p.zc, 2e-3, `凝結高度：数値で追った高さと一致（${T}, ${Td}）`);
  near(f.T2, p.T2, 1e-3, `フェーン：数値で追った風下の気温と一致（${T}, ${Td}, ${H}）`);
}
// 南中高度・昼の長さ：天球のシミュレーション（js/lab/sky.js）と同じ値になる
for (const [phi, dec] of [[35, 23.4], [35, -23.4], [43, 10], [-34, -20], [60, 23.4], [10, 40]]) {
  const c = out('culmination', { phi, dec });
  const alt = Math.asin(horizonVec(phi, dec, 0)[2]) * 180 / Math.PI;
  near(c.h, alt, 1e-9, `南中高度：天球のモデル（時角 0 の高度）と一致（φ ${phi}、δ ${dec}）`);
  const rs = riseSet(phi, dec);
  const day = rs.always ? 24 : rs.never ? 0 : 2 * rs.H0 / 15;
  near(c.day, day, 1e-9, `昼の長さ：天球のモデルの出没と一致（φ ${phi}、δ ${dec}）`);
}
// 会合周期：1日ずつ角度を進めて、地球と惑星の角度の差が 360° になる日数を数える
for (const P of [0.241, 0.615, 1.881, 11.86]) {
  let d = 0, diff = 0;
  while (diff < 360) { d += 0.01; diff = Math.abs(360 / 365.25 - 360 / (P * 365.25)) * d; }
  near(out('synodic', { P }).days, d, 1e-3, `会合周期：角度の差を数えた日数と一致（P ＝ ${P}）`);
}
// ケプラーの第3法則：万有引力と円運動から（SI 単位で）求めた周期と一致
{
  const G = 6.674e-11, Msun = 1.989e30, AU = 1.496e11, yr = 3.156e7;
  for (const a of [0.387, 1, 5.2, 30.1]) {
    const P = 2 * Math.PI * Math.sqrt((a * AU) ** 3 / (G * Msun)) / yr;
    near(out('kepler3', { a, M: 1 }).P, P, 3e-3, `ケプラー：万有引力から求めた周期と一致（a ＝ ${a}）`);
  }
}
// 光度：L ＝ 4πR²σT⁴ を SI 単位で計算し、太陽の値で割ったものと一致
{
  const Rsun = 6.957e8, Lsun = 4 * Math.PI * Rsun ** 2 * CONST.sigma * CONST.sunT ** 4;
  near(Lsun, 3.83e26, 1e-2, '太陽の光度 3.8×10²⁶ W（定数の確認）');
  for (const [R, T] of [[0.01, 10000], [10, 4500], [760, 3600]]) {
    const L = 4 * Math.PI * (R * Rsun) ** 2 * CONST.sigma * T ** 4;
    near(out('luminosity', { R, T }).L, L / Lsun, 1e-9, `光度：SI 単位の式と一致（R ${R}、T ${T}）`);
  }
}
// 等級：明るさの比が 100 倍で 5 等級差、距離 2 倍で 2.5 log 4 ＝ 1.505 等暗く
near(out('distance-modulus', { m: 5, d: 20 }).M - out('distance-modulus', { m: 5, d: 10 }).M, -2.5 * Math.log10(4), 1e-12, '等級：距離が 2 倍 → 明るさ 1/4');
// ハッブル：1/H₀ を秒・年に直す
near(out('hubble', { d: 1, H0: 70 }).age * 1e8 * CONST.yearS * 70, CONST.mpcKm, 1e-9, 'ハッブル：1/H₀ の単位換算');
// 放射平衡：吸収 ＝ 放射
{ const o = out('radiative-eq-temp', { S: 1366, A: 0.3 }); near(CONST.sigma * o.Te ** 4, 1366 * 0.7 / 4, 1e-12, '放射平衡：σT⁴ ＝ S(1−A)/4'); }

// ---------------------------------------------------------------- 入力の検査
const throws = (fn, msg) => { let t = false; try { fn(); } catch (e) { t = e instanceof RangeError; } ok(t, msg); };
throws(() => MODELS.omori({ vp: 3, vs: 4, T: 5 }), 'P 波が S 波より遅いと入力の誤り');
throws(() => MODELS.lcl({ T: 10, Td: 15 }), '露点 > 気温は入力の誤り');
throws(() => MODELS['airy-root']({ h: 1, t0: 30, rc: 3.3, rm: 2.7 }), 'マントルが地殻より軽いと入力の誤り');
throws(() => MODELS.synodic({ P: 1 }), '公転周期 1 年は会合周期が定まらない');
throws(() => run(calcs.find(c => c.id === 'omori'), { vp: 'abc' }), '数でない入力は誤り');

// ---------------------------------------------------------------- 有効数字
ok(sigFigs('0.0350') === 3, '0.0350 は 3 桁'); ok(sigFigs('1200') === null && sigInfo('1200').ambiguous && sigInfo('1200').min === 2 && sigInfo('1200').max === 4, '1200 は曖昧（2〜4 桁）');
ok(sigFigs('1.2e3') === 2, '1.2e3 は 2 桁'); ok(sigFigs('2.0e3') === 2 && sigFigs('2.000e3') === 4, '2.0e3 は 2 桁、2.000e3 は 4 桁');
ok(sigFigs('2000.') === 4, '2000. は 4 桁（小数点で末尾の 0 も有効と示す）'); ok(sigFigs('10') === null && sigFigs('2000') === null, '10・2000 は曖昧');
ok(sigFigs('0') === 1 && sigFigs('305') === 3 && sigFigs('0.010') === 2, '0・305・0.010'); ok(sigFigs('1.20e3') === 3, '1.20e3 は 3 桁');
ok(sigFigs('6.0') === 2, '6.0 は 2 桁'); ok(sigFigs('25') === 2, '25 は 2 桁'); ok(sigFigs('x') === null && sigInfo('x') === null, '数でなければ null');
ok(roundSig(84.0, 2) === 84 && roundSig(8.4e4, 1) === 8e4 && roundSig(0.012345, 3) === 0.0123, '有効数字の丸め');
ok(fmt(46250, 2) === '46000' || fmt(46250, 2) === '4.6\\times10^{4}', `表示：${fmt(46250, 2)}`);
ok(fmt(6.31e13, 3) === '6.31\\times10^{13}', `大きい数は ×10ⁿ：${fmt(6.31e13, 3)}`);
ok(fmt(9.996e5, 3) === '1.00\\times10^{6}', `繰り上がり：${fmt(9.996e5, 3)}`);
ok(fmtSig(1000, 2) === '1.0\\times10^{3}', `1000 を 2 桁：${fmtSig(1000, 2)}`);
ok(fmtSig(5, 2) === '5.0', `5 を 2 桁：${fmtSig(5, 2)}`);
ok(fmtSig(84, 2) === '84' && fmtSig(8.4, 2) === '8.4' && fmtSig(0.0123456, 3) === '0.0123', `2・3 桁：${fmtSig(84, 2)} ${fmtSig(8.4, 2)} ${fmtSig(0.0123456, 3)}`);
ok(fmtSig(9.96, 2) === '10', `繰り上がり 9.96 → 10：${fmtSig(9.96, 2)}`);
ok(fmtSig(99.6, 2) === '1.0\\times10^{2}', `繰り上がり 99.6 → 1.0×10²：${fmtSig(99.6, 2)}`);
ok(fmtSig(6.31e13, 2) === '6.3\\times10^{13}' && fmtSig(2.5e-5, 2) === '2.5\\times10^{-5}', `大きい・小さい数：${fmtSig(6.31e13, 2)} ${fmtSig(2.5e-5, 2)}`);
ok(fmtSig(-18.15, 2) === '-18', `負の数：${fmtSig(-18.15, 2)}`);
{ const d = calcs.find(c => c.id === 'omori');
  const r0 = run(d, {}); ok(r0.sig === 2 && !r0.ambiguous.length, `初期値（10 は sig: 2 と登録）は 2 桁：${r0.sig}`);
  const r = run(d, { vp: '6.0', vs: '3.5', T: '20' }); ok(r.sig === null && r.ambiguous.length === 1 && r.ambiguous[0].key === 'T', '人が 20 と入れると曖昧で、有効数字は不明');
  const r2 = run(d, { vp: '6.0', vs: '3.5', T: '20' }, { digits: 3 }); ok(r2.sig === 3, '桁数を指定すれば、その桁数');
  ok(JSON.stringify(r.out) === JSON.stringify(r2.out), '有効数字の指定で計算の値は変わらない（丸めは表示だけ）');
  const r3 = run(d, { vp: '6.0', vs: '3.5', T: '2.0e1' }); ok(r3.sig === 2 && r3.out.D === 168, '2.0e1 は 2 桁、値は 20 として計算');
  const r4 = run(d, { vp: '6.0', vs: '3.5', T: '20' }, { assumed: { T: 3 } }); ok(r4.sig === 2, 'スライダーで決めた値は刻みの桁（3）まで有効とみなし、全体は 6.0・3.5 の 2 桁');
  ok(run(d, { T: '70' }).warnings.some(w => w.includes('60 秒')), '大森公式：T > 60 s で近似の注意');
  ok(run(d, { T: '1000' }).warnings.some(w => w.includes('範囲')), '想定の範囲の外の入力に注意'); }
// 適用範囲の注意（境界の内側では出ない）
const W = (id, v) => (LIMITS[id] ? LIMITS[id](v) : []).filter(Boolean);
ok(W('hubble', { d: 5, H0: 70 }).length === 1 && W('hubble', { d: 100, H0: 70 }).length === 0, 'ハッブル：10 Mpc 未満で注意、100 Mpc では出ない');
ok(W('hubble', { d: 1000, H0: 70 }).some(w => w.includes('0.1')), 'ハッブル：z > 0.1 で注意');
ok(W('parallax', { p: 1 }).length === 1 && W('parallax', { p: 0.1 }).length === 0, '年周視差：0.77″ をこえると注意');
ok(W('humidity', { T: 45, Td: 10 }).length === 1 && W('humidity', { T: 25, Td: 17 }).length === 0, 'テテンスの式：40 ℃ をこえると注意');
ok(W('radiometric-age', { T: 4.47e9, ratio: 2 }).length === 1 && W('radiometric-age', { T: 4.47e9, ratio: 0.5 }).length === 0, '放射年代：地球の年齢より古いと注意');
ok(W('plate-speed', { d: 3000, age: 10 }).length === 1 && W('plate-speed', { d: 3000, age: 40 }).length === 0, 'プレートの速さ：20 cm/年をこえると注意');
ok(W('synodic', { P: 1.05 }).length === 1 && W('synodic', { P: 1.88 }).length === 0, '会合周期：1 年に近いと注意');
ok(Object.keys(LIMITS).sort().join() === Object.keys(MODELS).sort().join(), 'すべての計算モデルに適用範囲の注意の関数がある');
// 初期値の有効数字：曖昧な初期値には sig がある
for (const d of calcs) for (const i of d.inputs) if (!i.exact && sigInfo(i.value).ambiguous) ok(i.sig >= 1, `${d.id}.${i.key}：曖昧な初期値 ${i.value} に sig がある`);
for (const d of calcs) { const r = run(d, {}); ok(r.sig !== null && !r.ambiguous.length && !r.warnings.length, `${d.id}：初期値で有効数字が決まり、注意が出ない（${r.sig}・${r.warnings}）`); }
{ const r = run(calcs.find(c => c.id === 'kepler3'), { a: '5.20', M: '1' }); ok(r.sig === 3, `定数（exact）は有効数字に数えない：${r.sig}`); }

console.log(`calc.test: ${n} 件中 ${n - bad} 件 OK（計算モデル ${calcs.length}）`);
process.exitCode = bad ? 1 : 0;
