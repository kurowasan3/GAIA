// 図の品質監査（tools/audit_figures.mjs）の検査。Playwright が必要（node tests/run.mjs --e2e で動く）
//   ・分類の規則（classify）と優先度
//   ・ブラウザでの測定：小さい文字・はみ出し・重なり・縁取りの重ね描きは重なりとしない
//   ・ダークモード：fill のない文字、青・赤・緑の直接指定がアプリの CSS で読める色になる。root に fill="none" のある図は塗らない
//   ・content/figure_audit.json が今の図の一覧と合い、コントラスト・表示のタイミングの指摘がない
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { classify, priority, measure, genFor, LIMITS } from '../tools/audit_figures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// ---- 分類
const base = { fonts: [12, 12, 12], overflow: [], overlaps: [], contrast: { light: 10, dark: 10 }, graphLike: false, unit: false, alt: '十分に長い説明の文章', kind: 'diagram', gen: null, level: 1, role: 'question' };
ok(classify(base).cls === 1, '問題のない図は 1');
ok(classify({ ...base, fonts: [7.5, 9, 9.5] }).cls === 2, '文字が小さいだけなら 2（拡大表示で十分）');
ok(classify({ ...base, overlaps: [['A', 'B']] }).cls === 3 && classify({ ...base, contrast: { light: 10, dark: 2 } }).cls === 3 && classify({ ...base, graphLike: true, unit: false }).cls === 3, 'はみ出し・重なり・コントラスト・単位の欠落は 3（一部修正）');
ok(classify({ ...base, fonts: Array(10).fill(6.5), gen: 'decay' }).cls === 4 && classify({ ...base, fonts: Array(10).fill(6.5) }).cls === 2, '生成器のある図で文字がとても小さければ 4（再作図）、生成器もグラフでもなければ 2');
ok(classify({ ...base, contentFlag: '図の記号' }).cls === 5 && classify({ ...base, alt: '' }).cls === 5, '図の記号の指摘・説明なしは 5（要確認）');
const m4 = { ...base, fonts: Array(10).fill(6.5), gen: 'decay' };
ok(priority({ ...m4, level: 3 }, classify(m4)) > priority({ ...m4, level: 0, role: 'answer' }, classify(m4)), '優先度：国公立2次の問題図は、基礎の解答図より高い');
ok(genFor('走時曲線の図') === 'traveltime・refraction' && genFor('HR図') === 'hr' && genFor('風景') === null, '生成器の候補を説明の語から選ぶ');

// ---- ブラウザでの測定
const S = (body, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" ${attrs}>${body}<path d="M0 0" stroke="currentColor"/></svg>`;
const figs = [
  { key: 'small', role: 'question', svg: S('<text x="20" y="40" font-size="8" fill="currentColor">小さい</text>') },
  { key: 'big', role: 'question', svg: S('<text x="20" y="40" font-size="16" fill="currentColor">大きい</text>') },
  { key: 'over', role: 'question', svg: S('<text x="380" y="40" font-size="16" fill="currentColor">はみ出す文字</text>') },
  { key: 'lap', role: 'question', svg: S('<text x="20" y="40" font-size="16" fill="currentColor">重なる</text><text x="30" y="42" font-size="16" fill="currentColor">文字</text>') },
  { key: 'halo', role: 'question', svg: S('<text x="20" y="40" font-size="16" stroke="#fff" stroke-width="4" fill="#fff">縁</text><text x="20" y="40" font-size="16" fill="currentColor">縁</text>') },
  { key: 'nofill', role: 'question', svg: S('<text x="20" y="40" font-size="16">色なし</text>') },
  { key: 'blue', role: 'question', svg: S('<text x="20" y="40" font-size="16" fill="#1f5fbf">青</text><text x="80" y="40" font-size="16" fill="#c0392b">赤</text>') },
  { key: 'rootnone', role: 'question', svg: S('<rect x="10" y="10" width="100" height="50"/><text x="20" y="40" font-size="16" fill="currentColor">枠</text>', 'fill="none" stroke="currentColor"') },
];
const M = await measure(figs);
ok(Math.min(...M.small.fonts) < LIMITS.small && Math.min(...M.big.fonts) > 12, `実際の大きさを測る（8 → ${Math.min(...M.small.fonts).toFixed(1)}px、16 → ${Math.min(...M.big.fonts).toFixed(1)}px）`);
ok(M.over.overflow.length === 1 && M.big.overflow.length === 0, 'はみ出した文字を見つける');
ok(M.lap.overlaps.length === 1 && M.halo.overlaps.length === 0, '重なった文字を見つけ、縁取りの重ね描きは重なりとしない');
ok(M.nofill.contrast.dark >= 3 && M.nofill.contrast.light >= 3, `fill のない文字もダークモードで読める（${M.nofill.contrast.dark?.toFixed(1)}:1）`);
ok(M.blue.contrast.dark >= 3 && M.blue.contrast.light >= 3, `青・赤の直接指定もダークモードで読める（${M.blue.contrast.dark?.toFixed(1)}:1）`);
ok(M.rootnone.rectFill === 'none', `root に fill="none" のある図の枠は塗らない（${M.rootnone.rectFill}）`);

// ---- 既定の色の規則はダークモードのときだけ（ライトモードは af6ab75 と同じ描画：fill のない文字は純黒）
{
  const { chromium } = (await import('module')).createRequire(import.meta.url)('playwright');
  const css = fs.readFileSync(path.join(root, 'css/style.css'), 'utf8');
  const br = await chromium.launch();
  const fillOf = async (scheme, theme) => {
    const pg = await br.newPage({ colorScheme: scheme });
    await pg.setContent(`<!doctype html><html${theme ? ` data-theme="${theme}"` : ''}><head><meta charset="utf-8"><style>${css}</style></head><body><figure class="pfig"><div class="fig-body">${S('<text x="20" y="40" font-size="16">色なし</text>')}</div></figure><div class="figview" style="position:static"><div class="fv-canvas">${S('<text x="20" y="40" font-size="16">色なし</text>')}</div></div></body></html>`);
    const r = await pg.evaluate(() => [...document.querySelectorAll('text')].map(t => getComputedStyle(t).fill));
    await pg.close(); return r;
  };
  const black = 'rgb(0, 0, 0)';
  const L = await fillOf('light', null), LL = await fillOf('light', 'light'), DL = await fillOf('dark', 'light');
  const D = await fillOf('dark', null), LD = await fillOf('light', 'dark');
  await br.close();
  ok([...L, ...LL, ...DL].every(f => f === black), `ライトモードでは fill のない文字は純黒のまま（OS ライト・アプリでライト・OS ダークでアプリがライト）：${[...L, ...LL, ...DL]}`);
  ok([...D, ...LD].every(f => f !== black), `ダークモード（OS ダーク・アプリでダーク）では文字色になる：${[...D, ...LD]}`);
}

// ---- 結果のファイル
const A = JSON.parse(fs.readFileSync(path.join(root, 'content/figure_audit.json'), 'utf8'));
const svgFigs = [];
for (const fld of fs.readdirSync(path.join(root, 'content/problems'))) for (const pid of fs.readdirSync(path.join(root, 'content/problems', fld))) {
  const pj = path.join(root, 'content/problems', fld, pid, 'problem.json');
  if (fs.existsSync(pj)) for (const f of JSON.parse(fs.readFileSync(pj, 'utf8')).figures) if (f.format === 'svg') svgFigs.push(`${pid}/${f.id}`);
}
const keys = Object.keys(A.figures);
ok(keys.length === svgFigs.length && svgFigs.every(k => A.figures[k]), `figure_audit.json が今の図 ${svgFigs.length}枚と合う（作り直すには node tools/audit_figures.mjs）`);
ok(keys.every(k => [1, 2, 3, 4, 5].includes(A.figures[k].cls)), 'すべての図に分類がある');
// 明暗で色が変わる図（currentColor）にコントラストの指摘がない（CSS の置きかえが効いている）。白い紙の上に描く図の指摘は一部修正の候補として残る
const lowCon = keys.filter(k => A.figures[k].issues.some(([t]) => t === 'contrast'));
ok(lowCon.every(k => /AST-STR-0\d\d\/q-hr$/.test(k)), `コントラストの指摘は、白い紙の上の HR 図（既存の作図仕様の図）だけ（${lowCon}）`);
ok(!keys.some(k => A.figures[k].issues.some(([t]) => t === 'timing')), '表示のタイミングの指摘がない');
ok(keys.filter(k => A.figures[k].generated && k.endsWith('/a-graph')).every(k => A.figures[k].cls === 1), 'plot.js で作った解説の図はすべて「問題なし」');

console.log(`figure_audit.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
