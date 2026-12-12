// 能力ごとの理解（js/ability.js）の検査
//   ・少ない問題では「評価データ不足」、15 問未満は「暫定」
//   ・同じ問題を何度解いても1問として数え、最新3回の平均を使う
//   ・不確かさの幅（ウィルソン）が、問題が増えるほど狭くなる。既知の値と一致
//   ・学習記録を書きかえない（読むだけ）
//   ・実データ（data/index.json の ab）で、すべての能力が定義済み
//   node tests/ability.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { abilityStats, scoreOf, wilson, MIN_PROBLEMS, SOLID_PROBLEMS } from '../js/ability.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0, bad = 0;
const ok = (c, msg) => { n++; if (!c) { bad++; console.log('  ✗', msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}：${a} ≠ ${b}`);

const AB = [{ id: 'calc', name: '数値計算' }, { id: 'figure', name: '図表・地図の読解' }, { id: 'explain', name: '概念の説明' }];
const tags = (pid) => ({ ids: pid.startsWith('C') ? ['calc'] : pid.startsWith('F') ? ['figure', 'calc'] : ['explain'], auto: true });
const log = (pid, t, sg) => ({ p: pid, t, g: sg === 'full' ? 3 : sg === 'part' ? 2 : 1, sg });

// 得点
ok(scoreOf({ sg: 'full' }) === 1 && scoreOf({ sg: 'part' }) === 0.5 && scoreOf({ sg: 'none' }) === 0, '完答 1・一部 0.5・不正解 0');
ok(scoreOf({ g: 4 }) === 1 && scoreOf({ g: 2 }) === 0.5 && scoreOf({ g: 1 }) === 0, '古い記録（sg なし）は g から');

// 少ない問題は評価しない
{
  const st = { log: [log('C1', 1, 'full'), log('C2', 2, 'full'), log('C3', 3, 'full'), log('C4', 4, 'full')] };
  const r = abilityStats(st, AB, tags);
  const c = r.find(x => x.id === 'calc');
  ok(c.np === 4 && c.status === 'insufficient', `4問では「評価データ不足」（${c.status}）`);
  ok(r.find(x => x.id === 'figure').np === 0 && r.find(x => x.id === 'figure').rate === null, '解いていない能力は割合なし');
}
{
  const st = { log: Array.from({ length: MIN_PROBLEMS }, (_, i) => log('C' + i, i + 1, i % 2 ? 'full' : 'none')) };
  const c = abilityStats(st, AB, tags).find(x => x.id === 'calc');
  ok(c.np === MIN_PROBLEMS && c.status === 'tentative', `${MIN_PROBLEMS}問で「暫定」`);
  near(c.rate, 2 / 5, 1e-12, '5問のうち2問完答 → 0.4');
}
{
  const st = { log: Array.from({ length: SOLID_PROBLEMS }, (_, i) => log('C' + i, i + 1, 'full')) };
  ok(abilityStats(st, AB, tags).find(x => x.id === 'calc').status === 'ok', `${SOLID_PROBLEMS}問で評価する`);
}
// 同じ問題をくり返しても1問。最新3回の平均
{
  const st = { log: [log('C1', 1, 'none'), log('C1', 2, 'none'), log('C1', 3, 'full'), log('C1', 4, 'full'), log('C1', 5, 'full')] };
  const c = abilityStats(st, AB, tags).find(x => x.id === 'calc');
  ok(c.np === 1 && c.n === 5, `同じ問題 5 回 → 1問・記録 5件（${c.np}・${c.n}）`);
  near(c.rate, 1, 1e-12, '最新3回（すべて完答）の平均 → 1');
  const st2 = { log: [log('C1', 5, 'none'), log('C1', 1, 'full'), log('C1', 2, 'full'), log('C1', 3, 'full')] };
  near(abilityStats(st2, AB, tags).find(x => x.id === 'calc').rate, 2 / 3, 1e-12, '時刻順に並んでいなくても、新しい順に最新3回（0・1・1）');
}
// 1つの問題が複数の能力を測る
{
  const st = { log: [log('F1', 1, 'part')] };
  const r = abilityStats(st, AB, tags);
  ok(r.find(x => x.id === 'figure').np === 1 && r.find(x => x.id === 'calc').np === 1, '図と計算の両方を測る問題は、両方に数える');
  ok(r.find(x => x.id === 'figure').autoShare === 1, '自動推定の割合を返す');
}
// 能力の登録がない問題・知らない問題は数えない
ok(abilityStats({ log: [log('Z1', 1, 'full')] }, AB, () => null).every(x => x.np === 0), '能力の登録がない問題は数えない');

// ウィルソンの幅：既知の値（p = 0.5, n = 10 → 0.2366〜0.7634）、n が増えると狭くなる
{
  const [lo, hi] = wilson(0.5, 10);
  near(lo, 0.2366, 1e-3, 'ウィルソン下限（0.5, 10）'); near(hi, 0.7634, 1e-3, 'ウィルソン上限（0.5, 10）');
  const [l2, h2] = wilson(0.8, 25); near(l2, 0.6087, 1e-3, 'ウィルソン下限（0.8, 25）'); near(h2, 0.9114, 1e-3, 'ウィルソン上限（0.8, 25）');
  ok((wilson(0.6, 100)[1] - wilson(0.6, 100)[0]) < (wilson(0.6, 10)[1] - wilson(0.6, 10)[0]), '問題が多いほど幅が狭い');
  ok(wilson(1, 5)[1] === 1 && wilson(0, 5)[0] === 0, '幅は 0〜1 におさまる');
}
// 学習記録を書きかえない
{
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/state-v1.json'), 'utf8'));
  const before = JSON.stringify(fixture);
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
  const byId = new Map(idx.problems.map(e => [e.id, e]));
  const abil = JSON.parse(fs.readFileSync(path.join(root, 'content/abilities.json'), 'utf8')).abilities;
  const r = abilityStats(fixture, abil, (pid) => { const e = byId.get(pid); return e && e.ab ? { ids: e.ab, auto: !e.abh } : null; });
  ok(JSON.stringify(fixture) === before, '学習記録（state）を書きかえない');
  ok(r.length === 10 && r.every(x => ['insufficient', 'tentative', 'ok'].includes(x.status)), '10の能力すべてに状態が付く');
  ok(r.reduce((s, x) => s + x.np, 0) > 0, `記録のある端末では、どれかの能力に問題が数えられる（${r.map(x => x.np).join(',')}）`);
  const ids = new Set(abil.map(a => a.id));
  ok(idx.problems.every(e => (e.ab || []).every(a => ids.has(a))), 'data/index.json の能力はすべて定義済み');
  ok(idx.problems.every(e => (e.ab || []).length >= 1), 'すべての問題に能力が1つ以上');
}

console.log(`ability.test: ${n} 件中 ${n - bad} 件 OK`);
process.exitCode = bad ? 1 : 0;
