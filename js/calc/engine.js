// 地学の計算エンジン（画面に依存しない。ブラウザでも Node でも動く）
//   MODELS[id](入力) → { out: { キー: 数値 }, steps: [TeX], notes: [文] }
//   入力・出力の名前・単位・範囲は content/calcs.json にあり、画面（js/calc/view.js）がそれを使う。
//   計算が正しいことは tests/calc.test.mjs で、教科書の値・別の式からの値と照らして確かめる。
export const FILE_VERSION = '0.3.0';

export const CONST = {
  sigma: 5.67e-8,        // シュテファン・ボルツマン定数 [W/(m²·K⁴)]
  c: 2.998e5,            // 光の速さ [km/s]
  g: 9.8,                // 重力加速度 [m/s²]
  sunT: 5772,            // 太陽の表面温度 [K]
  sunM: 4.83,            // 太陽の絶対等級
  wien: 2.898e-3,        // ウィーンの変位則の定数 [m·K]
  pcLy: 3.26,            // 1 pc ＝ 3.26 光年
  mpcKm: 3.086e19,       // 1 Mpc ＝ 3.086×10¹⁹ km
  yearS: 3.156e7,        // 1 年 ＝ 3.156×10⁷ s
  earthArea: 5.10e14,    // 地球の表面積 [m²]
};

// 表示用の数値（有効数字 n 桁。大きい・小さい数は ×10ⁿ）
export function fmt(x, n = 3) {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e5 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    let m = x / 10 ** e;
    let ms = m.toPrecision(n);
    if (Math.abs(+ms) >= 10) { ms = (m / 10).toPrecision(n); return `${ms}\\times10^{${e + 1}}`; }
    return `${ms}\\times10^{${e}}`;
  }
  return String(+x.toPrecision(n)).replace(/e\+?(-?\d+)/, '\\times10^{$1}');
}
const F = (x) => fmt(x, 4);

// 入力の文字列から有効数字の桁数を数える（"0.0350" → 3、"1.2e3" → 2、"1200" → 4）
//   整数の末尾の 0 は、測定値として書かれたものとして有効数字に数える（2 桁にしたいときは 1.2e3 と書く）
export function sigFigs(s) {
  const t = String(s).trim().toLowerCase().replace(/^[+-]/, '').split('e')[0];
  if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return null;
  const d = t.replace('.', '').replace(/^0+/, '');
  return Math.max(1, d.length);
}
// 有効数字 n 桁の表記（TeX）。末尾の 0 も残し、整数部が n 桁より多いときは ×10ⁿ にする（1000 を 2 桁 → 1.0×10³）
export function fmtSig(x, n) {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return n > 1 ? `0.${'0'.repeat(n - 1)}` : '0';
  const e = Math.floor(Math.log10(Math.abs(+x.toPrecision(n))));
  if (e >= n || e < -3) {
    const m = (x / 10 ** e).toFixed(n - 1);
    return `${m}\\times10^{${e}}`;
  }
  return x.toFixed(Math.max(0, n - 1 - e));
}
// 有効数字 n 桁に丸める（数値として）
export function roundSig(x, n) {
  if (!Number.isFinite(x) || x === 0 || !n) return x;
  return +x.toPrecision(n);
}

const deg = Math.PI / 180;

export const MODELS = {
  // ---------------------------------------------------------------- 固体地球
  eratosthenes({ L, theta }) {
    if (!(theta > 0)) throw new RangeError('南中高度の差は 0 より大きくしてください');
    const C = L * 360 / theta, R = C / (2 * Math.PI);
    return {
      out: { C, R },
      steps: [`2\\pi R = L\\times\\dfrac{360^\\circ}{\\theta} = ${F(L)}\\,\\mathrm{km}\\times\\dfrac{360^\\circ}{${F(theta)}^\\circ} = ${F(C)}\\,\\mathrm{km}`,
        `R = \\dfrac{${F(C)}}{2\\pi} = ${F(R)}\\,\\mathrm{km}`],
    };
  },
  omori({ vp, vs, T }) {
    if (!(vp > vs && vs > 0)) throw new RangeError('P 波の方が S 波より速くなるようにしてください');
    const k = vp * vs / (vp - vs), D = k * T, tp = D / vp, ts = D / vs;
    return {
      out: { k, D, tp, ts },
      steps: [`k = \\dfrac{V_PV_S}{V_P-V_S} = \\dfrac{${F(vp)}\\times${F(vs)}}{${F(vp)}-${F(vs)}} = ${F(k)}\\,\\mathrm{km/s}`,
        `D = kT = ${F(k)}\\,\\mathrm{km/s}\\times${F(T)}\\,\\mathrm{s} = ${F(D)}\\,\\mathrm{km}`,
        `t_P = \\dfrac{D}{V_P} = ${F(tp)}\\,\\mathrm{s},\\quad t_S = \\dfrac{D}{V_S} = ${F(ts)}\\,\\mathrm{s}\\quad(t_S-t_P = ${F(ts - tp)}\\,\\mathrm{s})`],
    };
  },
  'magnitude-energy'({ M1, M2 }) {
    const E1 = 10 ** (4.8 + 1.5 * M1), E2 = 10 ** (4.8 + 1.5 * M2), ratio = E2 / E1;
    return {
      out: { E1, E2, ratio },
      steps: [`\\log_{10}E_1 = 4.8+1.5\\times${F(M1)} = ${F(4.8 + 1.5 * M1)}\\ \\Rightarrow\\ E_1 = ${F(E1)}\\,\\mathrm{J}`,
        `\\log_{10}E_2 = 4.8+1.5\\times${F(M2)} = ${F(4.8 + 1.5 * M2)}\\ \\Rightarrow\\ E_2 = ${F(E2)}\\,\\mathrm{J}`,
        `\\dfrac{E_2}{E_1} = 10^{1.5\\times(${F(M2)}-${F(M1)})} = ${F(ratio)}`],
    };
  },
  'airy-root'({ h, t0, rc, rm }) {
    if (!(rm > rc)) throw new RangeError('マントルの密度を地殻より大きくしてください');
    const r = h * rc / (rm - rc), t = t0 + h + r;
    return {
      out: { r, t },
      steps: [`\\rho_c t_0 + \\rho_m r = \\rho_c (h + t_0 + r)\\quad\\text{（補償面で圧力が等しい）}`,
        `r = \\dfrac{\\rho_c}{\\rho_m-\\rho_c}h = \\dfrac{${F(rc)}}{${F(rm)}-${F(rc)}}\\times${F(h)}\\,\\mathrm{km} = ${F(r)}\\,\\mathrm{km}`,
        `\\text{山の下の地殻の厚さ} = t_0 + h + r = ${F(t)}\\,\\mathrm{km}`],
    };
  },
  'heat-flow'({ k, grad }) {
    const q = k * grad / 1000;                 // W/m²（grad は K/km）
    const total = q * CONST.earthArea;         // W
    return {
      out: { q: q * 1000, total },
      steps: [`q = k\\dfrac{\\Delta T}{\\Delta z} = ${F(k)}\\,\\mathrm{W/(m\\cdot K)}\\times\\dfrac{${F(grad)}\\,\\mathrm{K}}{1000\\,\\mathrm m} = ${F(q)}\\,\\mathrm{W/m^2} = ${F(q * 1000)}\\,\\mathrm{mW/m^2}`,
        `\\text{地球全体} = q\\times4\\pi R^2 = ${F(q)}\\times${F(CONST.earthArea)}\\,\\mathrm{m^2} = ${F(total)}\\,\\mathrm W`],
    };
  },
  'plate-speed'({ d, age }) {
    if (!(age > 0)) throw new RangeError('年代は 0 より大きくしてください');
    const v = d / age;                          // km/百万年
    return {
      out: { v, vcm: v * 0.1 },
      steps: [`v = \\dfrac{d}{t} = \\dfrac{${F(d)}\\,\\mathrm{km}}{${F(age)}\\,\\text{百万年}} = ${F(v)}\\,\\mathrm{km}/\\text{百万年}`,
        `1\\,\\mathrm{km}/\\text{百万年} = \\dfrac{10^5\\,\\mathrm{cm}}{10^6\\,\\text{年}} = 0.1\\,\\mathrm{cm/年}\\ \\Rightarrow\\ v = ${F(v * 0.1)}\\,\\mathrm{cm/年}`],
    };
  },
  'tsunami-speed'({ h, L }) {
    const v = Math.sqrt(CONST.g * h), kmh = v * 3.6, time = L * 1000 / v / 60;
    return {
      out: { v, kmh, time },
      steps: [`v = \\sqrt{gh} = \\sqrt{9.8\\times${F(h)}} = ${F(v)}\\,\\mathrm{m/s} = ${F(kmh)}\\,\\mathrm{km/h}`,
        `t = \\dfrac{L}{v} = \\dfrac{${F(L * 1000)}\\,\\mathrm m}{${F(v)}\\,\\mathrm{m/s}} = ${F(time)}\\,\\text{分}`],
    };
  },
  'radiometric-age'({ T, ratio }) {
    if (!(ratio >= 0)) throw new RangeError('D/P は 0 以上にしてください');
    const n = Math.log2(1 + ratio), t = T * n, left = 1 / (1 + ratio);
    return {
      out: { t, n, left: left * 100 },
      steps: [`\\dfrac{P}{P+D} = \\dfrac{1}{1+${F(ratio)}} = ${F(left)} = \\left(\\dfrac12\\right)^{t/T}`,
        `\\dfrac{t}{T} = \\log_2(1+${F(ratio)}) = ${F(n)}`,
        `t = ${F(n)}\\times${F(T)}\\,\\text{年} = ${F(t)}\\,\\text{年}`],
    };
  },
  // ---------------------------------------------------------------- 大気と海洋
  lcl({ T, Td }) {
    if (Td > T) throw new RangeError('露点は気温以下にしてください');
    const h = 125 * (T - Td), h100 = 100 * (T - Td), Tc = T - h / 100;
    return {
      out: { h, h100, Tc },
      steps: [`\\text{気温と露点の差は 100 m で } 1.0-0.2 = 0.8\\,^\\circ\\mathrm C \\text{ ずつ縮む}`,
        `h = \\dfrac{T-T_d}{0.8}\\times100 = 125\\times(${F(T)}-${F(Td)}) = ${F(h)}\\,\\mathrm m`,
        `\\text{凝結高度での気温} = ${F(T)} - \\dfrac{${F(h)}}{100} = ${F(Tc)}\\,^\\circ\\mathrm C`],
      notes: [`露点の低下を考えないときは h = 100 ×（T − Td）＝ ${+h100.toPrecision(4)} m`],
    };
  },
  foehn({ T, Td, H }) {
    if (Td > T) throw new RangeError('露点は気温以下にしてください');
    const zc = 125 * (T - Td);
    const cloud = zc < H;
    const Ttop = cloud ? T - zc / 100 - 0.5 * (H - zc) / 100 : T - H / 100;
    const T2 = Ttop + H / 100;
    const steps = cloud ? [
      `\\text{凝結高度 } h = 125\\times(${F(T)}-${F(Td)}) = ${F(zc)}\\,\\mathrm m`,
      `\\text{山頂} = ${F(T)} - 1.0\\times\\dfrac{${F(zc)}}{100} - 0.5\\times\\dfrac{${F(H)}-${F(zc)}}{100} = ${F(Ttop)}\\,^\\circ\\mathrm C`,
      `\\text{風下} = ${F(Ttop)} + 1.0\\times\\dfrac{${F(H)}}{100} = ${F(T2)}\\,^\\circ\\mathrm C`,
      `\\Delta T = (1.0-0.5)\\times\\dfrac{${F(H)}-${F(zc)}}{100} = ${F(T2 - T)}\\,^\\circ\\mathrm C`,
    ] : [
      `\\text{凝結高度 } ${F(zc)}\\,\\mathrm m \\geq \\text{山の高さ } ${F(H)}\\,\\mathrm m \\text{ なので雲ができない}`,
      `\\text{上りも下りも } 1.0\\,^\\circ\\mathrm C/100\\,\\mathrm m \\Rightarrow \\text{風下} = ${F(T2)}\\,^\\circ\\mathrm C`,
    ];
    return { out: { zc, Ttop, T2, dT: T2 - T }, steps };
  },
  humidity({ T, Td }) {
    if (Td > T) throw new RangeError('露点は気温以下にしてください');
    const es = (t) => 6.1078 * 10 ** (7.5 * t / (t + 237.3));   // テテンスの式 [hPa]
    const E = es(T), e = es(Td), rh = e / E * 100;
    const a = 216.7 * E / (T + 273.15), av = 216.7 * e / (T + 273.15);   // g/m³
    return {
      out: { E, e, rh, a, av },
      steps: [`e_s(T) = 6.11\\times10^{\\frac{7.5T}{T+237.3}}\\ \\Rightarrow\\ e_s(${F(T)}) = ${F(E)}\\,\\mathrm{hPa}`,
        `\\text{水蒸気圧 } e = e_s(T_d) = e_s(${F(Td)}) = ${F(e)}\\,\\mathrm{hPa}`,
        `\\text{相対湿度} = \\dfrac{e}{e_s(T)}\\times100 = ${F(rh)}\\,\\%`,
        `\\text{飽和水蒸気量} = 216.7\\times\\dfrac{e_s}{T+273.15} = ${F(a)}\\,\\mathrm{g/m^3},\\ \\text{水蒸気量} = ${F(av)}\\,\\mathrm{g/m^3}`],
    };
  },
  'radiative-eq-temp'({ S, A }) {
    if (!(A >= 0 && A < 1)) throw new RangeError('アルベドは 0 以上 1 未満にしてください');
    const absorbed = S * (1 - A) / 4, Te = (absorbed / CONST.sigma) ** 0.25;
    return {
      out: { absorbed, Te, Tc: Te - 273.15 },
      steps: [`\\text{受け取る平均} = \\dfrac{S(1-A)}{4} = \\dfrac{${F(S)}\\times(1-${F(A)})}{4} = ${F(absorbed)}\\,\\mathrm{W/m^2}`,
        `\\sigma T_e^4 = ${F(absorbed)}\\ \\Rightarrow\\ T_e = \\left(\\dfrac{${F(absorbed)}}{5.67\\times10^{-8}}\\right)^{1/4} = ${F(Te)}\\,\\mathrm K = ${F(Te - 273.15)}\\,^\\circ\\mathrm C`],
      notes: ['実際の地表の平均気温（約 15 ℃）との差が、温室効果による分'],
    };
  },
  // ---------------------------------------------------------------- 宇宙
  culmination({ phi, dec }) {
    const h = 90 - Math.abs(phi - dec);
    const side = dec < phi ? '南' : dec > phi ? '北' : '天頂';
    const x = -Math.tan(phi * deg) * Math.tan(dec * deg);
    const day = x <= -1 ? 24 : x >= 1 ? 0 : 2 * Math.acos(x) / deg / 15;
    const steps = [`h = 90^\\circ - |\\varphi-\\delta| = 90^\\circ - |${F(phi)}^\\circ-(${F(dec)}^\\circ)| = ${F(h)}^\\circ\\ \\text{（${side}${side === '天頂' ? '' : 'の空'}）}`,
      `\\cos H_0 = -\\tan\\varphi\\tan\\delta = ${F(x)}\\ \\Rightarrow\\ \\text{地平線の上にある時間} = \\dfrac{2H_0}{15^\\circ/\\text{時}} = ${x <= -1 ? '24\\,\\text{時間（沈まない）}' : x >= 1 ? '0\\,\\text{時間（のぼらない）}' : F(day) + '\\,\\text{時間}'}`];
    return { out: { h, day }, steps, notes: [h < 0 ? 'h が負：この天体は地平線より上にのぼらない' : `${side === '天頂' ? '天頂' : side + 'の空'}で南中（子午線を通過）する`] };
  },
  synodic({ P }) {
    if (!(P > 0) || P === 1) throw new RangeError('公転周期は 0 より大きく、1 年以外にしてください');
    const S = 1 / Math.abs(1 - 1 / P);
    return {
      out: { S, days: S * 365.25 },
      steps: [`\\dfrac{1}{S} = \\left|\\dfrac{1}{E}-\\dfrac{1}{P}\\right| = \\left|\\dfrac{1}{1}-\\dfrac{1}{${F(P)}}\\right| = ${F(1 / S)}`,
        `S = ${F(S)}\\,\\text{年} = ${F(S * 365.25)}\\,\\text{日}`],
      notes: [P < 1 ? '内惑星（公転周期が1年より短い）' : '外惑星（公転周期が1年より長い）'],
    };
  },
  kepler3({ a, M }) {
    if (!(a > 0 && M > 0)) throw new RangeError('正の値を入れてください');
    const P = Math.sqrt(a ** 3 / M);
    return {
      out: { P },
      steps: [`P^2 = \\dfrac{a^3}{M} = \\dfrac{${F(a)}^3}{${F(M)}} = ${F(a ** 3 / M)}`, `P = ${F(P)}\\,\\text{年}`],
    };
  },
  luminosity({ R, T }) {
    if (!(R > 0 && T > 0)) throw new RangeError('正の値を入れてください');
    const L = R * R * (T / CONST.sunT) ** 4, Mabs = CONST.sunM - 2.5 * Math.log10(L), lam = CONST.wien / T * 1e9;
    return {
      out: { L, Mabs, lam },
      steps: [`\\dfrac{L}{L_\\odot} = \\left(\\dfrac{R}{R_\\odot}\\right)^2\\left(\\dfrac{T}{T_\\odot}\\right)^4 = ${F(R)}^2\\times\\left(\\dfrac{${F(T)}}{5772}\\right)^4 = ${F(L)}`,
        `M = 4.83 - 2.5\\log_{10}${F(L)} = ${F(Mabs)}`,
        `\\lambda_{\\max} = \\dfrac{2.90\\times10^{-3}}{${F(T)}}\\,\\mathrm m = ${F(lam)}\\,\\mathrm{nm}`],
    };
  },
  parallax({ p }) {
    if (!(p > 0)) throw new RangeError('年周視差は 0 より大きくしてください');
    const d = 1 / p;
    return { out: { d, ly: d * CONST.pcLy }, steps: [`d = \\dfrac{1}{p} = \\dfrac{1}{${F(p)}} = ${F(d)}\\,\\mathrm{pc} = ${F(d * CONST.pcLy)}\\,\\text{光年}`] };
  },
  'distance-modulus'({ m, d }) {
    if (!(d > 0)) throw new RangeError('距離は 0 より大きくしてください');
    const M = m - 5 * Math.log10(d) + 5, ratio = 100 ** ((m - M) / 5);
    return {
      out: { M, ratio },
      steps: [`M = m - 5\\log_{10}d + 5 = ${F(m)} - 5\\log_{10}${F(d)} + 5 = ${F(M)}`,
        `\\text{10 pc の位置に置いたときに比べた暗さ} = 100^{(m-M)/5} = ${F(ratio)}\\,\\text{倍}`],
    };
  },
  hubble({ d, H0 }) {
    if (!(H0 > 0)) throw new RangeError('ハッブル定数は 0 より大きくしてください');
    const v = H0 * d, z = v / CONST.c, age = CONST.mpcKm / H0 / CONST.yearS;
    return {
      out: { v, z, age: age / 1e8 },
      steps: [`v = H_0 r = ${F(H0)}\\,\\mathrm{km/s/Mpc}\\times${F(d)}\\,\\mathrm{Mpc} = ${F(v)}\\,\\mathrm{km/s}`,
        `z \\fallingdotseq \\dfrac{v}{c} = \\dfrac{${F(v)}}{3.00\\times10^5} = ${F(z)}`,
        `\\dfrac{1}{H_0} = \\dfrac{3.086\\times10^{19}\\,\\mathrm{km}}{${F(H0)}\\,\\mathrm{km/s}} = ${F(CONST.mpcKm / H0)}\\,\\mathrm s = ${F(age / 1e8)}\\,\\text{億年}`],
      notes: ['z ≒ v/c は v が光速よりずっと小さいときの近似', '1/H₀ は、膨張の速さがずっと同じだったとしたときの宇宙の年齢の目安'],
    };
  },
};

// 1つのモデルを計算する（入力の検査つき）。def は content/calcs.json の1件
export function run(def, raw) {
  const fn = MODELS[def.id];
  if (!fn) throw new Error(`計算モデル ${def.id} がありません`);
  const vals = {}, sig = [];
  for (const inp of def.inputs) {
    const s = raw[inp.key] ?? String(inp.value);
    const x = Number(String(s).replace(/[，,]/g, '').replace(/[−–]/g, '-'));
    if (!Number.isFinite(x)) throw new RangeError(`「${inp.label}」に数値を入れてください`);
    vals[inp.key] = x;
    if (!inp.exact) { const n = sigFigs(s); if (n) sig.push(n); }
  }
  const r = fn(vals);
  return { ...r, sig: sig.length ? Math.min(...sig) : null, vals };
}
