// 知識のグラフ（画面に依存しない。ブラウザでも Node でも動く）
//   data/knowledge.json（概念・法則・誤概念・探究・計算・用語の要約）から、
//   概念どうしのつながり・逆引きの索引・全体図の配置・横断検索を作る。
//   同じ情報を機能ごとに持たないよう、つながりは concepts.json の側にだけ書き、ここで逆向きを作る。
export const FILE_VERSION = '0.3.0';

// 関係の種類。dir：向きがある（a → b）。from：a から見た b の呼び方、to：b から見た a の呼び方
export const REL = {
  requires: { name: '前提知識', from: '次に学ぶ', to: '前提知識', dir: true, short: '前提', sf: '次', st: '前提' },
  broader: { name: '上位・下位', from: '上位概念', to: '下位概念', dir: true, short: '上位', sf: '上位', st: '下位' },
  part: { name: '構成要素', from: '全体', to: '構成要素', dir: true, short: '部分', sf: '全体', st: '部分' },
  cause: { name: '原因・結果', from: '結果', to: '原因', dir: true, short: '原因', sf: '結果', st: '原因' },
  temporal: { name: '時間の前後', from: 'このあと', to: 'この前', dir: true, short: '前後', sf: 'あと', st: '前' },
  evidence: { name: '観測事実と解釈', from: '解釈', to: '根拠となる観測', dir: true, short: '根拠', sf: '解釈', st: '根拠' },
  application: { name: '発展・応用', from: '応用・発展', to: 'もとになる考え', dir: true, short: '応用', sf: '応用', st: 'もと' },
  spatial: { name: '空間的な位置', from: '位置関係', to: '位置関係', dir: false, short: '位置' },
  math: { name: '数学的関係', from: '式でつながる', to: '式でつながる', dir: false, short: '数式' },
  contrast: { name: '比較・対照', from: '比較', to: '比較', dir: false, short: '対比' },
  principle: { name: '共通する原理', from: '共通の原理', to: '共通の原理', dir: false, short: '原理' },
};
// 中心の概念から見て、相手が「上流」（上位・前提・原因・根拠・前・もと）か「下流」か「横」（向きのない関係）か
export function band(link) {
  const R = REL[link.e.type];
  if (!R || !R.dir) return 'side';
  const upWhenOut = link.e.type === 'broader' || link.e.type === 'part';
  return (upWhenOut ? link.out : !link.out) ? 'up' : 'down';
}
// 中心から見た短い呼び方（図の矢印のラベル）
export const relShort = (link) => { const R = REL[link.e.type]; return !R ? link.e.type : !R.dir ? R.short : link.out ? R.sf : R.st; };
export const REL_ORDER = ['broader', 'requires', 'part', 'cause', 'evidence', 'temporal', 'spatial', 'math', 'principle', 'contrast', 'application'];

// 比較用の正規化（catalog.js の normText と同じ規則に、ひらがな → カタカナを加える）
export const norm = (s) => String(s || '').normalize('NFKC').toLowerCase()
  .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
  .replace(/[・･\s、,／/()（）「」\-−ー~〜]/g, '');

export function buildGraph(K) {
  const concepts = new Map(K.concepts.map(c => [c.id, c]));
  const edges = [];
  const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const seen = new Map();
  for (const c of K.concepts) {
    for (const r of c.rels || []) {
      if (!concepts.has(r.to)) continue;
      const pre = (c.requires || []).includes(r.to) || (concepts.get(r.to).requires || []).includes(c.id);
      const e = { a: c.id, b: r.to, type: r.type, note: r.note || '', pre };
      edges.push(e); seen.set(pairKey(c.id, r.to), e);
    }
  }
  for (const c of K.concepts) {
    for (const p of c.requires || []) {
      if (!concepts.has(p) || seen.has(pairKey(p, c.id))) continue;
      const e = { a: p, b: c.id, type: 'requires', note: '', pre: true };
      edges.push(e); seen.set(pairKey(p, c.id), e);
    }
  }
  const adj = new Map([...concepts.keys()].map(id => [id, []]));
  for (const e of edges) {
    adj.get(e.a).push({ other: e.b, e, out: true });
    adj.get(e.b).push({ other: e.a, e, out: false });
  }
  // 逆引き：概念 → 法則・誤概念・探究・計算、用語 → 概念、探究・計算 → 概念
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(v)) m.get(k).push(v); };
  const lawsOf = new Map(), miscOf = new Map(), labsOf = new Map(), calcsOf = new Map(), conceptsOfTerm = new Map(), conceptsOfLab = new Map(), conceptsOfCalc = new Map();
  for (const c of K.concepts) {
    for (const l of c.laws || []) add(lawsOf, c.id, l);
    for (const x of c.labs || []) { add(labsOf, c.id, x); add(conceptsOfLab, x, c.id); }
    for (const x of c.calcs || []) { add(calcsOf, c.id, x); add(conceptsOfCalc, x, c.id); }
    for (const t of c.terms || []) add(conceptsOfTerm, t, c.id);
  }
  for (const l of K.laws || []) for (const c of l.concepts || []) add(lawsOf, c, l.id);
  for (const m of K.misconceptions || []) for (const c of m.concepts || []) add(miscOf, c, m.id);
  for (const x of K.labs || []) for (const c of x.concepts || []) { add(labsOf, c, x.id); add(conceptsOfLab, x.id, c); }
  for (const x of K.calcs || []) for (const c of x.concepts || []) { add(calcsOf, c, x.id); add(conceptsOfCalc, x.id, c); }
  const byId = (list) => new Map((list || []).map(x => [x.id, x]));
  return {
    concepts, edges, adj, lawsOf, miscOf, labsOf, calcsOf, conceptsOfTerm, conceptsOfLab, conceptsOfCalc,
    law: byId(K.laws), misconception: byId(K.misconceptions), lab: byId(K.labs), calc: byId(K.calcs), terms: K.terms || {},
  };
}

// a から見た相手の呼び方（例：「上位概念」「原因」）
export function relLabel(link) {
  const R = REL[link.e.type];
  if (!R) return link.e.type;
  return link.out ? R.from : R.to;
}

// 1つの概念のまわり。types を指定すると、その種類の関係だけ
export function neighbors(G, id, types = null) {
  const ts = types && new Set(types);
  return (G.adj.get(id) || []).filter(x => !ts || ts.has(x.e.type))
    .sort((x, y) => REL_ORDER.indexOf(x.e.type) - REL_ORDER.indexOf(y.e.type) || (x.out === y.out ? 0 : x.out ? -1 : 1));
}
export const broaderOf = (G, id) => (G.adj.get(id) || []).filter(x => x.e.type === 'broader' && x.out).map(x => x.other);
export const narrowerOf = (G, id) => (G.adj.get(id) || []).filter(x => x.e.type === 'broader' && !x.out).map(x => x.other);

// 全体図の配置：分野ごとに、同じ分野の中の前提関係の深さで段に分ける（0 段目 ＝ 前提のない土台）
export function fieldTiers(G, field) {
  const ids = [...G.concepts.values()].filter(c => c.field === field).map(c => c.id);
  const inField = new Set(ids);
  const depth = new Map();
  const d = (id, stack = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (stack.has(id)) return 0;   // 循環は検証で弾くが、念のため
    stack.add(id);
    const pre = (G.concepts.get(id).requires || []).filter(x => inField.has(x));
    const v = pre.length ? 1 + Math.max(...pre.map(x => d(x, stack))) : 0;
    stack.delete(id);
    depth.set(id, v);
    return v;
  };
  ids.forEach(id => d(id));
  const tiers = [];
  for (const id of ids) (tiers[depth.get(id)] = tiers[depth.get(id)] || []).push(id);
  return tiers.map(t => t || []);
}

// 分野どうしをつなぐ関係の数（全体図の上の小さな地図用）
export function fieldLinks(G) {
  const out = new Map();
  for (const e of G.edges) {
    const fa = G.concepts.get(e.a).field, fb = G.concepts.get(e.b).field;
    if (fa === fb) continue;
    const k = [fa, fb].sort().join('|');
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
}

// 横断検索：概念・用語・法則・探究・計算・誤概念。terms は用語の全一覧（lab.json）があればそれを使う
export function searchAll(G, q, { terms = null, limit = 40 } = {}) {
  const words = String(q || '').split(/[\s　]+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  const score = (title, akas, body) => {
    let s = 0;
    for (const w of words) {
      const t = norm(title), as = (akas || []).map(norm), b = norm(body);
      const v = t === w ? 100 : as.includes(w) ? 98 : t.startsWith(w) ? 60 : t.includes(w) ? 45 : as.some(a => a.includes(w)) ? 35 : b.includes(w) ? 10 : 0;
      if (!v) return 0;
      s += v;
    }
    return s;
  };
  const push = (type, id, title, sub, akas, body, href, extra = {}) => {
    const s = score(title, akas, body);
    if (s) out.push({ type, id, title, sub, href, score: s + (TYPE_BONUS[type] || 0), ...extra });
  };
  for (const c of G.concepts.values()) push('concept', c.id, c.name, c.summary || '', c.aka, c.summary, `#concept=${c.id}`);
  const T = terms ? terms : Object.entries(G.terms).map(([id, t]) => ({ id, ...t }));
  for (const t of T) push('term', t.id, t.name, t.def, t.aka, t.def, `#lab=terms/${t.id}`, { concepts: G.conceptsOfTerm.get(t.id) || [] });
  for (const l of G.law.values()) push('law', l.id, l.name, l.conditions || '', [], `${l.conditions || ''} ${l.basis || ''}`, `#law=${l.id}`);
  for (const x of G.lab.values()) push('lab', x.id, x.name, x.how, [], `${x.how} ${x.model}`, `#lab=${x.id}`);
  for (const x of G.calc.values()) push('calc', x.id, x.name, x.meaning, [], `${x.meaning} ${x.background}`, `#calc=${x.id}`);
  for (const m of G.misconception.values()) {
    const c = (m.concepts || [])[0];
    push('misconception', m.id, m.wrong, m.right, [], `${m.right} ${m.why || ''}`, c ? `#concept=${c}` : '#concepts');
  }
  out.sort((a, b) => b.score - a.score || a.title.length - b.title.length);
  return out.slice(0, limit);
}
const TYPE_BONUS = { concept: 3, law: 2, calc: 1, lab: 1, term: 0, misconception: -1 };
export const TYPE_NAME = { concept: '概念', term: '用語', law: '法則', lab: '探究', calc: '計算', misconception: '誤概念', problem: '問題' };
