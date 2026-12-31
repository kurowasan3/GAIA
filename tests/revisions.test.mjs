// 問題の内容の版と学習記録の整合性（v0.5.1。js/revisions.js・tools/check_revisions.py・store.js の版つきの合わせ方）
//   Lemma v0.70.14 の tests/revisions.test.mjs にならう。node tests/revisions.test.mjs
// 確かめること
//   1. 軽微な修正（版が変わらない）・改題していない問題では、過去の学習記録がそのまま使われる
//   2. 本質的な改題では、旧版の記録が新しい問題の正答率・解いた回数・概念の習熟に使われない（記録は消えない）
//   3. ブックマークが消えない（版で分けない・合わせても消えない）
//   4. 旧版の復習スケジュールが引き継がれない（復習の対象にならない・新しく解くと復習を初めから始める）
//   5. 版の印 v の無い古い記録・バックアップを読める
//   6. 2台の記録をどちらの向きに合わせても同じ結果になる・版の違う復習状態は新しい版を採る
//   7. 実データ：台帳（content/revisions.json）と data/index.json の版が一致する・台帳の点検が未分類の変更で失敗する
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { currentView, archivedOf, isCurrentLog, currentStat, logTag, statTag, epochOf, explainsOf } from '../js/revisions.js';
import { review } from '../js/scheduler.js';
import { dueEntries, loadCatalog } from '../js/catalog.js';
import * as ST from '../js/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const D = 86400000;
const RS = Date.UTC(2026, 11, 31, 11, 55, 46);   // 改題の公開時刻

// 架空の問題：r1・r2 は改題した問題（版 2）、a1〜a3 は改題していない問題（版 1）
const E = new Map([
  ['r1', { id: 'r1', f: 'f1', lv: 3, ep: 2, rs: RS }], ['r2', { id: 'r2', f: 'f1', lv: 3, ep: 2, rs: RS }],
  ['a1', { id: 'a1', f: 'f1', lv: 3 }], ['a2', { id: 'a2', f: 'f2', lv: 3 }], ['a3', { id: 'a3', f: 'f2', lv: 3 }],
]);
// アプリの recordResult と同じ書き方で記録を作る
function answer(s, pid, g, t, { legacy = false } = {}) {
  const e = E.get(pid);
  if (legacy) {   // v0.5.0 までのアプリの書き方（版の印なし・旧版の状態をそのまま続ける）
    s.pstat[pid] = review(s.pstat[pid], g, t);
    s.problems[pid] = { last: t, n: ((s.problems[pid] || {}).n || 0) + 1 };
    s.log.push({ p: pid, t, g });
  } else {
    s.pstat[pid] = { ...review(currentStat(s.pstat[pid], e), g, t), ...statTag(e) };
    s.problems[pid] = { last: t, n: ((s.problems[pid] || {}).n || 0) + 1, ...statTag(e) };
    s.log.push({ p: pid, t, g, ...logTag(e) });
  }
  s.log.sort((x, y) => x.t - y.t);
  return s;
}
const fresh = () => ({ ...ST.freshState(), log: [], pstat: {}, problems: {}, bookmarks: {}, explains: {} });

// ---------------------------------------------------------------- 1. 軽微な修正・改題していない問題
{
  const s = fresh();
  answer(s, 'a1', 4, RS - 10 * D, { legacy: true });
  answer(s, 'a1', 3, RS + 2 * D);
  const v = currentView(s, E);
  ok(v.log.filter(l => l.p === 'a1').length === 2, '1. 改題していない問題：改題の前後の記録がすべて使われる');
  ok(v.pstat.a1 === s.pstat.a1 && v.problems.a1.n === 2, '1. 復習状態・解いた回数はそのまま');
  ok(currentView(s, new Map([['a1', E.get('a1')]])) === s, '1. 改題した問題が無ければ記録をそのまま返す（作り直さない）');
  ok(archivedOf(s, E.get('a1')) === null, '1. 改題していない問題に旧版の注記は出ない');
  ok(epochOf(E.get('a1')) === 1 && epochOf(E.get('r1')) === 2 && epochOf(null) === 1, '1. 問題の版（ep が無ければ 1）');
}

// ---------------------------------------------------------------- 2. 本質的な改題
{
  const s = fresh();
  for (let i = 0; i < 4; i++) answer(s, 'r1', 4, RS - (20 - i) * D, { legacy: true });   // 旧版で4回完答
  answer(s, 'r2', 4, RS - 5 * D, { legacy: true });
  answer(s, 'a1', 2, RS - 3 * D, { legacy: true });
  const before = clone(s);
  const v = currentView(s, E);
  ok(!v.log.some(l => l.p === 'r1' || l.p === 'r2'), '2. 旧版の解答の記録は見かけの記録に入らない');
  ok(v.log.length === 1 && v.log[0].p === 'a1', '2. 改題していない問題の記録は残る');
  ok(!v.pstat.r1 && !v.problems.r1, '2. 旧版の復習状態・解いた回数も使わない（未着手に戻る）');
  ok(JSON.stringify(s) === JSON.stringify(before), '2. 保存されている記録は書きかえない（消さない）');
  const ar = archivedOf(s, E.get('r1'));
  ok(ar && ar.count === 4 && ar.since === RS && ar.epoch === 2, '2. 旧版の記録の数と改題の時刻が分かる（画面の注記）');
  // 改題後に今のアプリで解く：今の版の記録だけが数えられる
  answer(s, 'r1', 1, RS + 1 * D);
  const v2 = currentView(s, E);
  ok(v2.log.filter(l => l.p === 'r1').length === 1 && v2.problems.r1.n === 1, '2. 改題後の解答だけを数える（保存上の n は 5 のまま）');
  ok(s.problems.r1.n === 5 && s.problems.r1.v === 2, '2. 保存上の解いた回数は減らさない（同期サーバーが拒むため）・版の印が付く');
  ok(archivedOf(s, E.get('r1')).count === 4, '2. 旧版の記録は旧版のまま残る');
  // 更新前のアプリ（v なし）が改題後に解いた記録も旧版として数える（混ざるより数えない）
  answer(s, 'r2', 4, RS + 2 * D, { legacy: true });
  ok(!currentView(s, E).log.some(l => l.p === 'r2'), '2. 古いアプリが改題後に書いた記録（v なし）も旧版');
  ok(isCurrentLog({ p: 'r1', t: 0, g: 4, v: 2 }, E.get('r1')) && !isCurrentLog({ p: 'r1', t: 0, g: 4, v: 1 }, E.get('r1')), '2. 判定は版の印だけで行う（時刻では決めない）');
  // メモも版ごとに分ける
  s.explains.r1 = [{ t: RS - D, text: '旧版のメモ' }, { t: RS + D, text: '新しいメモ', ...logTag(E.get('r1')) }];
  const ex = explainsOf(s, E.get('r1'));
  ok(ex.current.length === 1 && ex.archived.length === 1 && currentView(s, E).explains.r1.length === 1 && s.explains.r1.length === 2, '2. メモは版ごとに分けて見せる（消さない）');
}

// ---------------------------------------------------------------- 3. ブックマーク
{
  const s = fresh();
  answer(s, 'r1', 4, RS - 5 * D, { legacy: true });
  s.bookmarks = { r1: { on: true, t: RS - 4 * D }, a2: { on: true, t: RS - 3 * D } };
  const v = currentView(s, E);
  ok(v.bookmarks.r1 && v.bookmarks.r1.on && v.bookmarks.a2.on, '3. ブックマークは版で分けない（改題した問題でも残る）');
  const m = ST.mergeState(clone(s), { ...fresh(), bookmarks: { a3: { on: true, t: RS } } });
  ok(m.bookmarks.r1.on && m.bookmarks.a2.on && m.bookmarks.a3.on, '3. 合わせてもブックマークは消えない');
}

// ---------------------------------------------------------------- 4. 復習スケジュール
{
  const s = fresh();
  answer(s, 'r1', 1, RS - 30 * D, { legacy: true });   // 旧版で間違えた：復習の時期が来ている
  answer(s, 'a1', 1, RS - 30 * D, { legacy: true });
  const idx = [...E.values()];
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ format: 'gaia.data/1', count: idx.length, problems: idx.map(e => ({ ...e, fm: ['written'] })), fields: [{ key: 'f1', name: 'f1' }, { key: 'f2', name: 'f2' }] }) });
  await loadCatalog();
  const dueAll = dueEntries(s).map(e => e.id), dueCur = dueEntries(currentView(s, E)).map(e => e.id);
  ok(dueAll.includes('r1') && !dueCur.includes('r1') && dueCur.includes('a1'), '4. 旧版の復習状態は復習の対象にしない（改題していない問題は対象のまま）');
  ok(currentStat(s.pstat.r1, E.get('r1')) === undefined && currentStat(s.pstat.a1, E.get('a1')) === s.pstat.a1, '4. 旧版の復習状態は「無かったもの」として扱う');
  const oldReps = s.pstat.r1.reps;
  answer(s, 'r1', 4, RS + D);
  ok(s.pstat.r1.reps === 1 && s.pstat.r1.v === 2 && oldReps >= 1 && s.pstat.r1.last === RS + D, '4. 新しく解くと復習を初めから始める（版の印つき）');
}

// ---------------------------------------------------------------- 5. 古い記録・バックアップを読める
{
  const s = fresh();
  answer(s, 'r1', 4, RS - 5 * D, { legacy: true });
  answer(s, 'a1', 3, RS - 4 * D, { legacy: true });
  s.schema = 4;
  const store = ST.createStore((() => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; })(), { app: '0.5.1' });
  const r = store.save(s);
  ok(r.ok, '5. v の無い古い記録を保存できる');
  const loaded = store.load().state;
  ok(loaded.log.length === 2 && currentView(loaded, E).log.length === 1, '5. 読み込んだ古い記録も版で分けて見る（記録は2件のまま）');
  const bk = ST.makeBackup(s, '0.5.0');
  const back = ST.readBackup(clone(bk));
  ok(back.state.log.length === 2 && archivedOf(back.state, E.get('r1')).count === 1, '5. 古いバックアップを読める（改題前の記録は旧版として残る）');
}

// ---------------------------------------------------------------- 6. 2台の記録を合わせる
{
  const A = fresh(), B = fresh();
  answer(A, 'r1', 3, RS - 10 * D, { legacy: true });   // 端末A：旧版を解いた（更新前）
  answer(A, 'a1', 4, RS - 9 * D, { legacy: true });
  answer(B, 'r1', 2, RS - 10 * D, { legacy: true }); B.log = []; B.pstat = {}; B.problems = {};
  answer(B, 'r1', 4, RS + 2 * D);                        // 端末B：新しい版を解いた
  answer(B, 'a2', 3, RS + 3 * D);
  const AB = ST.mergeState(clone(A), clone(B)), BA = ST.mergeState(clone(B), clone(A));
  const vAB = currentView(AB, E), vBA = currentView(BA, E);
  ok(JSON.stringify(vAB.log) === JSON.stringify(vBA.log), '6. どちらの向きに合わせても、今の版の解答の記録は同じ');
  ok(AB.pstat.r1.v === 2 && BA.pstat.r1.v === 2 && AB.pstat.r1.last === RS + 2 * D, '6. 版の違う復習状態は新しい版の方を採る（旧版の続きとして計算し直さない）');
  ok(AB.problems.r1.v === 2 && BA.problems.r1.v === 2, '6. 解いた回数の版の印は大きい方を残す');
  ok(AB.log.length === 4 && archivedOf(AB, E.get('r1')).count === 1, '6. 旧版の記録も消さずに残る');
  ok(vAB.problems.r1.n === 1 && vBA.problems.r1.n === 1, '6. 画面に出す解いた回数は今の版の記録の数');
  // オフラインの端末が古いデータのまま（v:1）で解いた記録を合わせても、新しい版に混ざらない
  const C = fresh();
  C.log.push({ p: 'r1', t: RS + 4 * D, g: 4, v: 1 });
  C.pstat.r1 = review(undefined, 4, RS + 4 * D); C.problems.r1 = { last: RS + 4 * D, n: 1 };
  const m = ST.mergeState(clone(AB), C);
  ok(currentView(m, E).log.filter(l => l.p === 'r1').length === 1 && m.pstat.r1.v === 2, '6. 古いデータのまま解いた記録（v:1）は旧版のまま・新しい版の復習状態を保つ');
}

// ---------------------------------------------------------------- 7. 実データ
{
  const led = JSON.parse(fs.readFileSync(path.join(root, 'content/revisions.json'), 'utf8'));
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
  const revised = Object.entries(led.problems).filter(([, r]) => r.epoch > 1);
  const byId = new Map(idx.problems.map(e => [e.id, e]));
  ok(revised.length >= 235, `7. 台帳に本質的な改題が記録されている（${revised.length}問）`);
  ok(revised.every(([pid, r]) => !byId.has(pid) || (byId.get(pid).ep === r.epoch && byId.get(pid).rs === Date.parse(r.since))), '7. data/index.json の ep・rs が台帳と一致する');
  ok(idx.problems.filter(e => e.ep).length === revised.filter(([pid]) => byId.has(pid)).length, '7. 改題していない問題に ep は付かない');
  // 点検ツール：内容を変えて記録しないと失敗する（一時フォルダの写しで）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gaia-rev-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools'));
    fs.copyFileSync(path.join(root, 'tools/check_revisions.py'), path.join(tmp, 'tools/check_revisions.py'));
    fs.cpSync(path.join(root, 'content/problems'), path.join(tmp, 'content/problems'), { recursive: true });
    fs.copyFileSync(path.join(root, 'content/revisions.json'), path.join(tmp, 'content/revisions.json'));
    const run = (args = []) => { try { execFileSync('python3', ['tools/check_revisions.py', ...args], { cwd: tmp, stdio: 'pipe' }); return 0; } catch (e) { return e.status || 1; } };
    ok(run() === 0, '7. 点検：今のデータは台帳と一致する');
    const pf = path.join(tmp, 'content/problems/GEO/GEO-STR-018/problem.json');
    const p = JSON.parse(fs.readFileSync(pf, 'utf8'));
    p.answer.parts[0].tex += '（変更）';
    fs.writeFileSync(pf, JSON.stringify(p, null, 1) + '\n');
    ok(run() !== 0, '7. 点検：答えを変えて記録しないと失敗する');
    ok(run(['--record', 'minor', 'GEO-STR-018', '--reason', '言い回し']) === 0 && run() === 0, '7. minor として記録すると通る');
    const led2 = JSON.parse(fs.readFileSync(path.join(tmp, 'content/revisions.json'), 'utf8'));
    ok(led2.problems['GEO-STR-018'].epoch === 1, '7. minor では版を上げない');
    p.statement.blocks[0].tex += '（条件を変更）';
    fs.writeFileSync(pf, JSON.stringify(p, null, 1) + '\n');
    ok(run(['--record', 'major', 'GEO-STR-018', '--reason', '条件の変更', '--at', '2027-01-02T00:00:00Z']) === 0, '7. major として記録できる');
    const led3 = JSON.parse(fs.readFileSync(path.join(tmp, 'content/revisions.json'), 'utf8'));
    ok(led3.problems['GEO-STR-018'].epoch === 2 && led3.problems['GEO-STR-018'].since === '2027-01-02T00:00:00Z', '7. major で版が上がり時刻が残る');
    // 問題文の図の中身を変えても検出する
    const fig = path.join(tmp, 'content/problems/GEO/GEO-STR-018/q-fig.svg');
    fs.appendFileSync(fig, '<!-- x -->');
    ok(run() !== 0, '7. 点検：問題文の図の中身を変えて記録しないと失敗する');
    // 解説だけの変更は記録しなくてよい
    fs.copyFileSync(path.join(root, 'content/problems/GEO/GEO-STR-018/q-fig.svg'), fig);
    p.solutions[0].blocks[0].tex += '（解説の補足）';
    fs.writeFileSync(pf, JSON.stringify(p, null, 1) + '\n');
    ok(run() === 0, '7. 解説だけの変更は内容の値に入らない');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

console.log(`revisions: ${pass} 件 OK${fail ? `、${fail} 件 FAIL` : ''}`);
if (fail) process.exit(1);
