// 解説図（tools/figs/explain.mjs）の検査
//   1. 図の計算値が、問題の答えと合う   2. 文字の大きさ・はみ出し・文字どうしの重なり・色の指定
//   3. 解答用として登録され、問題文から参照されていない   4. 壊れた条件を断る
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { calc, GENERATORS, TYPHOON_STEPS } from '../tools/figs/explain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('  ✗', m); } };
const dir = (id) => path.join(root, 'content/problems', id.slice(0, 3), id);
const problem = (id) => JSON.parse(fs.readFileSync(path.join(dir(id), 'problem.json'), 'utf8'));
const spec = (id) => JSON.parse(fs.readFileSync(path.join(dir(id), 'a-fig.fig.json'), 'utf8'));
const answers = (id) => problem(id).answer.parts.map(p => p.tex.replace(/\\,|\\mathrm|\\boldsymbol|[{}$]/g, ''));

// 1. 計算値が答えの文に出てくる
const has = (id, part, v, d = 1) => {
  const s = Number(v.toFixed(d)), a = answers(id)[part].replace(/−/g, '-');
  ok((a.match(/-?\d+(\.\d+)?/g) || []).map(Number).includes(s), `${id} (${part + 1})：図の値 ${s} が答え「${a}」にない`);
};
const P = (id, i = 0) => calc.parcel(spec(id).parcels[i]);
{
  const s = spec('ATM-CLD-005'); has('ATM-CLD-005', 0, s.parcels[0].zc, 0);
  has('ATM-CLD-006', 0, P('ATM-CLD-006').Ttop); has('ATM-CLD-006', 1, P('ATM-CLD-006').Tend);
  has('ATM-CLD-011', 0, spec('ATM-CLD-011').parcels[0].zc, 0); has('ATM-CLD-011', 1, P('ATM-CLD-011').Ttop); has('ATM-CLD-011', 2, P('ATM-CLD-011').Tend);
  has('ATM-CLD-034', 0, P('ATM-CLD-034', 0).Tend); has('ATM-CLD-034', 0, P('ATM-CLD-034', 1).Tend);
  const e = spec('ATM-CLD-014'), [lfc, el] = calc.crossings(P('ATM-CLD-014').up, e.env, 1, 2800);
  has('ATM-CLD-014', 0, Math.round(lfc / 100) * 100, 0); has('ATM-CLD-014', 1, Math.round(el / 100) * 100, 0);
  const q = spec('ATM-CLD-017'); has('ATM-CLD-017', 1, q.sat.T0 - q.sat.gm * 10); has('ATM-CLD-017', 1, calc.envAt(q.env, 2000)); has('ATM-CLD-017', 2, P('ATM-CLD-017').Ttop); has('ATM-CLD-017', 2, calc.envAt(q.env, 1000));
}
ok(calc.parent(spec('GEO-FOS-009').n) === 0.25, 'GEO-FOS-009：25% になるのは 2 半減期');
{ const f = calc.parent(spec('GEO-FOS-010').n); ok(Math.abs((1 - f) / f - 7) < 1e-9, 'GEO-FOS-010：親：娘 = 1：7'); has('GEO-FOS-010', 0, 13 * spec('GEO-FOS-010').n, 0); }
{ const s = spec('SOL-EQK-008'); has('SOL-EQK-008', 0, calc.hypo({ depth: s.depth, d: 60 }), 0); has('SOL-EQK-008', 1, s.depth, 0); }
{ const s = spec('SOL-EQK-012'); has('SOL-EQK-012', 0, s.depth, 0); has('SOL-EQK-012', 1, calc.hypo({ depth: s.depth, d: 40 }), 0); has('SOL-EQK-012', 2, 40, 0); }
for (const id of ['AST-SKY-003', 'AST-SKY-004', 'AST-SKY-011']) has(id, 0, calc.meridian(spec(id)).alt);
ok(calc.meridian(spec('AST-SKY-011')).side === '北', 'AST-SKY-011：北の空で正中');
has('AST-SKY-005', 0, 90 - spec('AST-SKY-005').lat, 0);
has('SOL-INT-008', 0, spec('SOL-INT-008').columns[1].layers[2].h);
has('SOL-INT-009', 0, Math.round(spec('SOL-INT-009').columns[0].layers[1].h * 100) * 10, 0);
has('SOL-INT-015', 0, spec('SOL-INT-015').columns[1].layers[0].h);
{ const s = spec('SOL-INT-014'), c = calc.refraction(s); has('SOL-INT-014', 2, c.xc, 0); has('SOL-INT-014', 3, s.d, 0); ok(Math.abs(c.t0 - 8) < 0.01, 'SOL-INT-014：切片 8.0 秒'); }
ok(Math.abs(calc.refraction(spec('SOL-INT-027')).xc - 185) < 0.5, 'SOL-INT-027：折れ曲がり点 185 km');
has('AST-PLN-007', 0, calc.elongation(spec('AST-PLN-007').a), 0);
{ const s = spec('AST-PLN-012'); has('AST-PLN-012', 0, (s.r1 + s.r2) / 2, 2); }
{ const s = spec('AST-PLN-014'), c = calc.ellipse(s); has('AST-PLN-014', 0, s.a, 0); has('AST-PLN-014', 1, c.q, 0); has('AST-PLN-014', 2, c.Q, 0); }
{ const s = spec('GEO-STR-016'); has('GEO-STR-016', 0, s.x1 + (s.z1 - s.z0) / Math.tan(s.dip * Math.PI / 180), 0); ok(s.z1 > s.z0, 'GEO-STR-016：露頭はトンネルより高い（トンネルが空中に出ない）'); }
{ const c = calc.dipLayer(spec('GEO-STR-017')); has('GEO-STR-017', 0, c.thick, 0); has('GEO-STR-017', 1, c.depth, 0); }
{ // 台風：問題文の風向の変化の順に並ぶ
  const seq = (side) => TYPHOON_STEPS.map(([dy]) => calc.typhoonWind({ dx: side * 66, dy }).from), q = problem('ATM-JWX-014').statement.blocks[0].tex;
  const inOrder = (list, s) => { let i = 0; for (const x of list) if (x === s[i]) i++; return i === s.length; };
  const [x, y] = [...q.matchAll(/([東西南北]+(?: → [東西南北]+)+)/g)].map(m => m[1].split(' → '));
  ok(inOrder(x, seq(1)), `ATM-JWX-014 X：${seq(1)} が ${x} の順`); ok(inOrder(y, seq(-1)), `ATM-JWX-014 Y：${seq(-1)} が ${y} の順`);
}

// 2・3. すべての解説図
const width = (s, f) => [...s].reduce((w, c) => w + (/[\u0000-\u00ff−]/.test(c) ? 0.56 : 1), 0) * f;
let figs = 0;
for (const f of fs.readdirSync(path.join(root, 'content/problems'))) for (const id of fs.readdirSync(path.join(root, 'content/problems', f))) {
  for (const file of fs.readdirSync(dir(id)).filter(x => x.endsWith('.fig.json'))) {
    const s = JSON.parse(fs.readFileSync(path.join(dir(id), file), 'utf8'));
    if (!Object.hasOwn(GENERATORS, s.gen)) continue;
    figs++;
    const svg = fs.readFileSync(path.join(dir(id), file.replace('.fig.json', '.svg')), 'utf8'), p = problem(id), fid = file.replace('.fig.json', '');
    const [, W, H] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
    ok(!/(?:fill|stroke)="(?!currentColor|none)/.test(svg) && !/NaN|undefined|Infinity/.test(svg), `${id}：色の直接指定・壊れた数がない`);
    const box = [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="([\d.]+)" text-anchor="(\w+)"[^>]*>([^<]*)</g)].map(m => {
      const fs1 = +m[3], w = width(m[5], fs1), x = +m[1] - (m[4] === 'end' ? w : m[4] === 'middle' ? w / 2 : 0);
      return { t: m[5], x0: x, x1: x + w, y0: +m[2] - fs1 * 0.8, y1: +m[2] + fs1 * 0.12, fs1 };
    });
    for (const b of box) {
      ok(b.fs1 * 350 / W >= 11, `${id}：「${b.t}」が幅 350px で 11px 未満`);
      ok(b.x0 >= -1 && b.x1 <= W + 1 && b.y0 >= -1 && b.y1 <= H + 1, `${id}：「${b.t}」が図からはみ出す`);
    }
    for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) {
      const [a, b] = [box[i], box[j]];
      ok(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) < 1.5 || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 1.5, `${id}：「${a.t}」と「${b.t}」が重なる`);
    }
    const reg = p.figures.find(x => x.id === fid);
    ok(reg?.role === 'answer' && !JSON.stringify(p.statement).includes(`"${fid}"`) && reg.alt === s.alt && reg.alt.length >= 20, `${id}：解答用として登録され、代替テキストが仕様と同じ`);
  }
}
ok(figs >= 26, `解説図 ${figs} 枚`);

// 4. 壊れた条件を断る
const throws = (g, s, m) => { let t = false; try { GENERATORS[g]({ alt: 'テスト', ...s }); } catch { t = true; } ok(t, m); };
{ const s = spec('SOL-INT-015'); s.columns[1].layers[0].h = 4; throws('isostasy', s, '重さがつり合わない柱を断る'); }
{ const s = spec('ATM-CLD-005'); s.dew.T = 15; throws('lapse', s, '凝結高度で気温と露点が合わない条件を断る'); }
{ const s = spec('ATM-CLD-006'); s.x = [5, 25, 5]; throws('lapse', s, '軸の外に出る点を断る'); }
{ const s = spec('GEO-FOS-009'); delete s.alt; s.alt = ''; throws('decay', s, '代替テキストがない図を断る'); }

console.log(`figs.test: ${n} 件中 ${n - bad} 件 OK（解説図 ${figs} 枚）`);
process.exitCode = bad ? 1 : 0;
