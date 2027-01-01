// 解説の小問見出しの集計。全問の解説を、画面と同じ関数（js/solution.js）で組み立てて数える。配信物には入らない
// v0.6.0：Lemma の tools/solution_stats.mjs を GAIA のデータ（data/f-*.json）に合わせて取り込んだ
//   node tools/solution_stats.mjs                 集計を表示
//   node tools/solution_stats.mjs --list KIND     その分類の問題番号を表示（KIND：all・part・none・broken）
//   node tools/solution_stats.mjs --json OUT      集計と問題ごとの分類を JSON に書き出す
//   node tools/solution_stats.mjs --check         「崩れ」が1問でもあれば終了コード 1
// 分類（問題文の小問の数 n と、解説で見出しになった小問の数 h で分ける）
//   noparts：問題文に (1)(2) の小問が無い（見出しの対象外）
//   all    ：(1)〜(n) のすべてが見出しになった
//   part   ：一部（1〜n−1 個）が見出しになった
//   none   ：小問はあるが、見出しは0（今までどおりの表示）
// 「崩れ」：組み立てた HTML のタグの開閉が合わない、解説があるのに空になる、数式の数が減る、のどれか
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { formatSolution, solutionSections } from '../js/solution.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const index = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
const bodies = {};
for (const f of fs.readdirSync(path.join(root, 'data'))) {
  if (!/^f-.*\.json$/.test(f)) continue;
  const d = JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));
  for (const [id, b] of Object.entries(d.bodies || d)) if (!id.startsWith('_') && b && typeof b === 'object') bodies[id] = b;
}

// 問題文の小問の数：(1) から順に、続けて現れる番号の最大（数式の中の (1) は数えない）
const noMath = (h) => (h || '').replace(/\$[^$]*\$|\\\[[\s\S]*?\\\]/g, ' ');
function partsOf(q) {
  const t = noMath(q);
  let n = 0;
  while (t.includes(`(${n + 1})`)) n++;
  return n;
}
const mathCount = (h) => (h.match(/\$[^$]*\$|\\\[[\s\S]*?\\\]/g) || []).length;
function balanced(h) {
  const st = [];
  for (const m of h.matchAll(/<(\/?)([a-zA-Z]+)\b[^>]*?(\/?)>/g)) {
    const [, close, tag0, self] = m; const tag = tag0.toLowerCase();
    if (self || /^(br|hr|img|input|wbr)$/.test(tag)) continue;
    if (!close) st.push(tag);
    else if (st.pop() !== tag) return false;
  }
  return st.length === 0;
}

const rows = [];
for (const e of index.problems) {
  const b = bodies[e.id];
  if (!b) { rows.push({ id: e.id, kind: 'broken', why: '本文が無い' }); continue; }
  const n = partsOf(b.q);
  const out = solutionSections(formatSolution(b.s || ''));
  const heads = [...out.matchAll(/<div class="sh">\((\d+)\)<\/div>/g)].map(m => +m[1]);
  const h = new Set(heads).size;
  const why = [];
  if ((b.s || '').trim() && !out.trim()) why.push('空になった');
  if (!balanced(out)) why.push('タグの開閉が合わない');
  if (mathCount(out) < mathCount(b.s || '')) why.push(`数式の数が減った（${mathCount(b.s || '')}→${mathCount(out)}）`);
  if (heads.some((x, i) => x !== i + 1)) why.push(`見出しの番号が順でない（${heads.join(',')}）`);
  const kind = why.length ? 'broken' : n < 2 ? 'noparts' : h >= n ? 'all' : h > 0 ? 'part' : 'none';
  rows.push({ id: e.id, kind, n, h, why: why.join('・') || undefined });
}

const count = (k) => rows.filter(r => r.kind === k).length;
const summary = { total: rows.length, all: count('all'), part: count('part'), none: count('none'), noparts: count('noparts'), broken: count('broken') };
summary.withParts = summary.all + summary.part + summary.none;
summary.headed = summary.all + summary.part;

if (args[0] === '--list') {
  const k = args[1] || 'none';
  for (const r of rows.filter(r => r.kind === k)) console.log(r.id, r.n ?? '', r.h ?? '', r.why || '');
} else if (args[0] === '--json') {
  fs.writeFileSync(args[1], JSON.stringify({ summary, rows }, null, 1));
  console.log('書き出しました', args[1]);
} else {
  console.log(`全 ${summary.total} 問`);
  console.log(`  小問のある問題 ${summary.withParts} 問`);
  console.log(`    見出しにした（全部）   ${summary.all}`);
  console.log(`    見出しにした（一部）   ${summary.part}`);
  console.log(`    そのまま（見出し0）    ${summary.none}`);
  console.log(`  小問の無い問題（対象外） ${summary.noparts}`);
  console.log(`  崩れ                     ${summary.broken}`);
}
if (args.includes('--check') && summary.broken) { console.log('崩れがあります'); process.exitCode = 1; }
