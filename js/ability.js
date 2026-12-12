// 能力ごとの理解（画面に依存しない。ブラウザでも Node でも動く）
//   問題の「測る能力」（data/index.json の ab。problem_links.json の abilities から）と学習記録（state.log）から、
//   能力ごとに「解いた問題の数」と「最近の結果の平均」を出す。
//   少ない問題の正答率を確定的な評価として扱わないよう、問題が MIN_PROBLEMS 未満なら「評価データ不足」にする。
//   能力の対応はほとんどが自動推定なので、その割合も返す（画面で明示する）。
export const FILE_VERSION = '0.4.1';

export const MIN_PROBLEMS = 5;      // これより少ない問題では評価しない
export const SOLID_PROBLEMS = 15;   // これ以上で「目安」の幅を狭いとみなす

// 1回の記録の得点：完答 1・一部 0.5・不正解 0（古い記録で sg が無いときは、復習の評価 g から）
export function scoreOf(r) {
  if (r.sg === 'full') return 1;
  if (r.sg === 'part') return 0.5;
  if (r.sg === 'none') return 0;
  return r.g >= 3 ? 1 : r.g === 2 ? 0.5 : 0;
}

// 割合 p・数 n のときの 95 % の幅（ウィルソンの方法）。少ないほど幅が広い
export function wilson(p, n, z = 1.96) {
  if (!n) return [0, 1];
  const d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

// abilities：[{id, name}]、abOf(pid) → { ids: [...], auto: 自動推定だけか }（無ければ null）
export function abilityStats(state, abilities, abOf, { recent = 3 } = {}) {
  // 問題ごとに、新しい順に最大 recent 回の結果の平均（同じ問題を何度も解いても1問として数える）
  const byP = new Map();
  for (const r of state.log || []) {
    if (!r || !r.p) continue;
    if (!byP.has(r.p)) byP.set(r.p, []);
    byP.get(r.p).push(r);
  }
  const perProblem = new Map();
  for (const [pid, rs] of byP) {
    rs.sort((a, b) => b.t - a.t);
    const xs = rs.slice(0, recent).map(scoreOf);
    perProblem.set(pid, { score: xs.reduce((s, x) => s + x, 0) / xs.length, n: rs.length });
  }
  return abilities.map(a => {
    let np = 0, sum = 0, n = 0, autoOnly = 0;
    for (const [pid, s] of perProblem) {
      const ab = abOf(pid);
      if (!ab || !ab.ids.includes(a.id)) continue;
      np++; sum += s.score; n += s.n;
      if (ab.auto) autoOnly++;
    }
    const rate = np ? sum / np : null;
    const status = np < MIN_PROBLEMS ? 'insufficient' : np < SOLID_PROBLEMS ? 'tentative' : 'ok';
    return { id: a.id, name: a.name, np, n, rate, range: np ? wilson(rate, np) : null, status, autoShare: np ? autoOnly / np : 0 };
  });
}
