// 知識のグラフ（js/knowledge/graph.js）の検査：data/knowledge.json を読んで、
//   つながりの向き・逆引き・全体図の段・横断検索（別名・ひらがな・表記ゆれ）を確かめる
//   node tests/graph.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildGraph, neighbors, relLabel, broaderOf, narrowerOf, fieldTiers, fieldLinks, searchAll, norm, REL } from '../js/knowledge/graph.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const K = JSON.parse(fs.readFileSync(path.join(root, 'data/knowledge.json'), 'utf8'));
const lab = JSON.parse(fs.readFileSync(path.join(root, 'data/lab.json'), 'utf8'));
const G = buildGraph(K);
let n = 0, bad = 0;
const ok = (c, msg) => { n++; if (!c) { bad++; console.log('  ✗', msg); } };

// ---------------------------------------------------------------- 辺
ok(G.concepts.size === K.concepts.length, '概念がすべて入る');
ok(G.edges.every(e => G.concepts.has(e.a) && G.concepts.has(e.b) && e.a !== e.b), '辺の両端は存在する別の概念');
ok(G.edges.every(e => REL[e.type]), '辺の種類はすべて定義済み');
const pairs = G.edges.map(e => [e.a, e.b].sort().join('|'));
ok(new Set(pairs).size === pairs.length, '同じ2つの概念の間の辺は1本（前提と関係が重なるときはまとめる）');
const relN = K.concepts.reduce((s, c) => s + c.rels.length, 0);
ok(G.edges.filter(e => e.type !== 'requires').length === relN, `rels はすべて辺になる（${relN}本）`);
for (const c of K.concepts) for (const p of c.requires) {
  ok(G.edges.some(e => [e.a, e.b].sort().join('|') === [p, c.id].sort().join('|')), `前提 ${p} → ${c.id} が辺にある`);
}
ok([...G.adj.values()].every(l => l.length > 0), '孤立した概念がない');
// 前提が関係と重なるとき、pre の印が付く
{ const e = G.edges.find(x => x.a === 'hotspot' && x.b === 'plate-boundaries'); ok(e && e.type === 'broader' && e.pre, 'ホットスポット → プレート：上位概念で、前提でもある'); }

// ---------------------------------------------------------------- 向きと呼び方
{
  const up = neighbors(G, 'faults').find(x => x.other === 'geologic-structures');
  ok(up && up.out && relLabel(up) === '上位概念', '断層から見た地質構造は「上位概念」');
  const down = neighbors(G, 'geologic-structures').find(x => x.other === 'faults');
  ok(down && !down.out && relLabel(down) === '下位概念', '地質構造から見た断層は「下位概念」');
  ok(broaderOf(G, 'faults').includes('geologic-structures') && narrowerOf(G, 'geologic-structures').includes('faults'), '上位・下位の索引が対になる');
  const c1 = neighbors(G, 'plate-boundaries').find(x => x.other === 'earthquake-types');
  ok(c1 && relLabel(c1) === '結果', 'プレート境界から見た地震の種類は「結果」');
  const c2 = neighbors(G, 'earthquake-types').find(x => x.other === 'plate-boundaries');
  ok(c2 && relLabel(c2) === '原因', '地震の種類から見たプレート境界は「原因」');
  const r1 = neighbors(G, 'earth-interior').find(x => x.other === 'seismic-structure');
  ok(r1 && r1.e.type === 'evidence' && relLabel(r1) === '根拠となる観測', '内部構造の根拠は地震波の観測');
  const pre = neighbors(G, 'humidity').find(x => x.other === 'adiabatic');
  ok(pre && pre.e.type === 'requires' && relLabel(pre) === '次に学ぶ', '湿度の次に断熱変化');
  ok(neighbors(G, 'plate-boundaries', ['broader']).every(x => x.e.type === 'broader'), '種類で絞り込める');
}
// プレートテクトニクスのまわり（指示書の例）：海洋底拡大・ホットスポット・地震・マグマ・日本列島（付加体）・断層
{
  const ns = new Set(neighbors(G, 'plate-boundaries').map(x => x.other));
  for (const id of ['seafloor-spreading', 'hotspot', 'earthquake-types', 'magma-generation', 'japan-geology', 'faults', 'metamorphism']) ok(ns.has(id), `プレート境界は ${id} とつながる`);
}

// ---------------------------------------------------------------- 逆引き
ok((G.labsOf.get('isostasy') || []).includes('phenomena/isostasy'), 'アイソスタシー → シミュレーション');
ok((G.calcsOf.get('isostasy') || []).includes('airy-root'), 'アイソスタシー → 計算');
ok((G.lawsOf.get('isostasy') || []).includes('isostasy-airy'), 'アイソスタシー → 法則');
ok((G.miscOf.get('foehn') || []).includes('MC-FOEHN-SAME'), 'フェーン → 誤概念');
ok((G.conceptsOfTerm.get('foehn') || []).includes('foehn'), '用語「フェーン現象」→ 概念');
ok((G.conceptsOfLab.get('phenomena/adiabatic') || []).includes('foehn'), '探究「断熱変化」→ 概念');
ok((G.conceptsOfCalc.get('omori') || []).includes('hypocenter-location'), '計算「大森公式」→ 概念');
for (const x of K.labs) ok((x.concepts || []).every(c => (G.labsOf.get(c) || []).includes(x.id)), `探究 ${x.id} は、その概念から引ける`);
for (const x of K.calcs) ok((x.concepts || []).every(c => (G.calcsOf.get(c) || []).includes(x.id)), `計算 ${x.id} は、その概念から引ける`);
ok(K.concepts.every(c => (c.terms || []).every(t => K.terms[t])), 'knowledge.json に、概念が参照する用語の要約がすべて入っている');
ok(K.misconceptions.every(m => (m.terms || []).every(t => K.terms[t])), 'knowledge.json に、誤概念が参照する用語の要約がすべて入っている');

// ---------------------------------------------------------------- 全体図の段
for (const f of ['SOL', 'GEO', 'ATM', 'AST']) {
  const tiers = fieldTiers(G, f);
  const all = tiers.flat();
  const inField = K.concepts.filter(c => c.field === f).map(c => c.id);
  ok(all.length === inField.length && inField.every(id => all.includes(id)), `${f}：すべての概念がどれかの段にある`);
  const tierOf = new Map(tiers.flatMap((t, i) => t.map(id => [id, i])));
  for (const id of inField) for (const p of G.concepts.get(id).requires) {
    if (tierOf.has(p)) ok(tierOf.get(p) < tierOf.get(id), `${f}：前提 ${p} は ${id} より上の段`);
  }
  ok(tiers[0].length > 0, `${f}：土台の段がある`);
}
{ const fl = fieldLinks(G); ok(fl.size >= 4, `分野をまたぐ関係がある（${[...fl.entries()].map(([k, v]) => k + ':' + v).join(' ')}）`); }

// ---------------------------------------------------------------- 横断検索
const top = (q, opt) => searchAll(G, q, { terms: lab.terms.terms, ...opt });
const first = (q) => top(q)[0];
ok(norm('フェーン') === norm('ふぇーん'), 'ひらがなとカタカナを同じに扱う');
ok(norm('ＨＲ図') === norm('HR図'), '全角と半角を同じに扱う');
{ const h = first('フェーン現象'); ok(h && h.type === 'concept' && h.id === 'foehn', `「フェーン現象」→ 概念 foehn（${h && h.type}:${h && h.id}）`); }
{ const h = first('ふぇーん'); ok(h && h.id === 'foehn', 'ひらがな「ふぇーん」でも見つかる'); }
{ const h = first('地殻均衡'); ok(h && h.type === 'concept' && h.id === 'isostasy', '別名「地殻均衡」→ アイソスタシー'); }
{ const h = first('プレートテクトニクス'); ok(h && h.type === 'concept' && h.id === 'plate-boundaries', '「プレートテクトニクス」→ プレートとプレート境界'); }
{ const hs = top('コリオリ'); ok(hs.some(h => h.type === 'term' && h.id === 'coriolis') && hs.some(h => h.type === 'concept' && h.id === 'winds'), '旧称「コリオリ」→ 用語「転向力」と概念「風を生む力」'); }
{ const hs = top('大森公式'); ok(['concept', 'law', 'calc', 'term'].every(t => hs.some(h => h.type === t)), `「大森公式」で概念・法則・計算・用語が出る（${[...new Set(hs.map(h => h.type))]}）`); }
{ const hs = top('会合周期'); ok(hs.some(h => h.type === 'misconception' && h.id === 'MC-SYNODIC-ORBIT'), '「会合周期」で誤概念も出る'); ok(hs.some(h => h.type === 'lab' && h.id === 'sky/planets') || hs.some(h => h.type === 'calc' && h.id === 'synodic'), '「会合周期」で探究か計算が出る'); }
{ const hs = top('断熱 雲'); ok(hs.length && hs.every(h => h.score > 0), '空白で区切った語をすべて含むものだけ'); }
ok(top('あいうえおかきくけこ').length === 0, '関係のない語では何も出ない');
ok(top('').length === 0, '空の検索は空');
ok(top('地震').every(h => h.href.startsWith('#')), 'すべての結果に移動先がある');
ok(top('地震', { limit: 5 }).length <= 5, '件数の上限');

console.log(`graph.test: ${n} 件中 ${n - bad} 件 OK（概念 ${G.concepts.size}・辺 ${G.edges.length}）`);
process.exitCode = bad ? 1 : 0;
