// 問題と知識の対応の確認（管理者用、#review）
//   自動推定の対応（概念・誤概念・能力・選択肢の誤概念）を1問ずつ見て、「確認済み」「修正が必要」「関連性が低い」を付けたり、
//   主概念を変えたり、足したりする。結果はこの端末の gaia.review.v1 にだけ保存し（学習記録とは別。同期しない）、
//   「確認結果を書き出す」で JSON にして、python3 tools/apply_review.py <ファイル> で content/problem_links.json に反映する。
//   品質監査（tools/audit_problems.py）の指摘も問題ごとに見せる。指摘は人が確かめるべき候補で、対応の状態はここでは変えない。
export const FILE_VERSION = '0.4.4';

const KEY = 'gaia.review.v1';
export const ST_NAME = { unreviewed: '未確認', auto: '自動推定', candidate: 'AI確認候補', human: '人間確認済み', 'needs-fix': '修正が必要', weak: '関連性が低い' };
// 概念の役割（main＝primary・sub＝related。prerequisite・extension は v0.4.2 から）
export const ROLE_NAME = { main: '主', sub: '関連', mention: '本文に出てくるだけ', prerequisite: '前提', extension: '発展' };
const ACTION_NAME = { keep: '主概念はこのままでよい', change: '主概念の変更を提案', hold: '判断を保留' };
// 人の判定（AI の提案の評価に使う。tools/ai_review_eval.py が数える）
export const VERDICT_NAME = { 'adopt-ai': 'AI の提案を採用', 'keep-legacy': '従来の主概念を維持', other: '別の概念を選ぶ', hold: '主概念を決められない（保留）', 'problem-quality': '問題自体に修正が必要' };
const LISTS = { concepts: '概念', misconceptions: '誤概念', abilities: '能力', laws: '法則', labs: '探究', calcs: '計算', distractors: '選択肢の誤概念' };

export function loadEdits(ls = globalThis.localStorage) {
  try { const d = JSON.parse(ls.getItem(KEY) || 'null'); return d && d.edits ? d : { edits: {} }; } catch { return { edits: {} }; }
}
function saveEdits(R, ls = globalThis.localStorage) { try { ls.setItem(KEY, JSON.stringify(R)); return true; } catch { return false; } }
// 1件の変更：edits[pid][list][key] = { st, role?, add? }（key は ID、選択肢は「選択肢の文字列|誤概念」）
export function setEdit(R, pid, list, key, val) {
  const p = (R.edits[pid] = R.edits[pid] || {});
  const l = (p[list] = p[list] || {});
  l[key] = { ...(l[key] || {}), ...val };
  return R;
}
export function exportReview(R) {
  return { schema: 'gaia.link-review/1', exported: new Date().toISOString(), note: 'python3 tools/apply_review.py <このファイル> で content/problem_links.json に反映する', edits: R.edits };
}

// ctx：{ esc, math, toast, download, entryById, ENTRIES, FIELDS, LEVELS, getBody, ensureBodies, G, abilities }
export async function renderReview(view, ctx, arg) {
  const e = ctx.esc;
  const R = loadEdits();
  const q = new URLSearchParams(arg || '');
  const unit = q.get('u') || '', stf = q.get('s') || 'auto', page = +(q.get('p') || 0), idq = (q.get('id') || '').trim().toUpperCase();
  const PER = 10;
  const stOf = (pid, list, key, base) => ((((R.edits[pid] || {})[list] || {})[key]) || {}).st || base;
  let ids = ctx.ENTRIES.filter(x => (!unit || x.f === unit) && (!idq || x.id.includes(idq))).map(x => x.id);
  await ctx.ensureBodies(ids).catch(() => {});   // 絞り込みは本文（対応・監査の指摘）を見て行うので、対象の問題をすべて読む
  const AC = ctx.auditChecks || {};
  const hasSt = (pid, st) => {
    const b = ctx.getBody(pid) || {};
    if (st === 'audit') return (b.au || []).some(([k]) => (AC[k] || {}).level === 'check');
    if (st === 'audit-all') return !!(b.au || []).length;
    if (st === 'ai') return !!b.rv;
    if (st === 'pri') return !!(b.rv && b.rv.pri);
    if (st === 'ai-change') return !!(b.rv && b.rv.concepts && b.rv.concepts.action === 'change');
    const lk = b.lk;
    if (!lk) return st === 'auto';
    const all = [...lk.c.map(x => stOf(pid, 'concepts', x[0], x[2])), ...lk.m.map(x => stOf(pid, 'misconceptions', x[0], x[1])), ...lk.a.map(x => stOf(pid, 'abilities', x[0], x[1]))];
    if (st === 'candidate' && (b.lkd || []).length) return true;
    return st === 'all' || all.includes(st);
  };
  ids = ids.filter(pid => hasSt(pid, stf));
  const shown = ids.slice(page * PER, page * PER + PER);
  await ctx.ensureBodies(shown).catch(() => {});
  const nEdits = Object.values(R.edits).reduce((s, p) => s + Object.values(p).reduce((t, l) => t + Object.keys(l).length, 0), 0);
  const stats = ctx.linkStats || {};
  const sumSt = (st) => Object.values(stats).reduce((s, d) => s + (d[st] || 0), 0);
  const href = (o) => '#review=' + new URLSearchParams({ u: unit, s: stf, p: String(page), id: idq, ...o }).toString();
  view.innerHTML = `<div class="fade-in review-page">
    <a class="back" href="#settings">‹ 設定</a>
    <div class="kicker">管理者用</div>
    <h1>問題と知識の対応の確認</h1>
    <p class="sub">自動で推定した対応（概念・誤概念・能力・選択肢）を確かめます。確かめた結果はこの端末にだけ保存され、学習記録には入りません。「確認結果を書き出す」で JSON にし、<code>python3 tools/apply_review.py</code> でデータに反映します。</p>
    <div class="panel small">データ全体：人間確認済み <b>${sumSt('human')}</b>・AI確認候補 ${sumSt('candidate')}・自動推定 ${sumSt('auto')}・修正が必要 ${sumSt('needs-fix')}・関連性が低い ${sumSt('weak')}・未確認 ${sumSt('unreviewed')}<br>この端末で確かめた（まだ反映していない）変更：<b id="rvn">${nEdits}</b>件
      <div class="btn-row"><button class="btn" id="rvexp" ${nEdits ? '' : 'disabled'}>確認結果を書き出す</button><button class="btn ghost" id="rvclr" ${nEdits ? '' : 'disabled'}>この端末の確認結果を消す</button></div></div>
    <div class="rv-filter">
      <select id="rvu" aria-label="単元"><option value="">すべての単元</option>${ctx.FIELDS.map(f => `<option value="${e(f.key)}" ${f.key === unit ? 'selected' : ''}>${e(f.name)}</option>`).join('')}</select>
      <select id="rvs" aria-label="状態"><option value="all" ${stf === 'all' ? 'selected' : ''}>すべての状態</option>${Object.entries(ST_NAME).map(([k, v]) => `<option value="${k}" ${k === stf ? 'selected' : ''}>${v}を含む</option>`).join('')}<option value="pri" ${stf === 'pri' ? 'selected' : ''}>優先確認（銀河と宇宙・海洋）</option><option value="ai" ${stf === 'ai' ? 'selected' : ''}>AIの確認候補あり</option><option value="ai-change" ${stf === 'ai-change' ? 'selected' : ''}>AIが主概念の変更を提案</option><option value="audit" ${stf === 'audit' ? 'selected' : ''}>監査の指摘あり</option><option value="audit-all" ${stf === 'audit-all' ? 'selected' : ''}>監査の指摘あり（参考を含む）</option></select>
      <input id="rvid" placeholder="問題ID" value="${e(idq)}" aria-label="問題IDで探す">
    </div>
    <p class="muted small">${ids.length}問（${page * PER + 1}〜${Math.min(ids.length, page * PER + PER)}）</p>
    <div id="rvlist">${shown.map(pid => card(pid)).join('') || '<p class="muted">当てはまる問題はありません。</p>'}</div>
    <div class="btn-row">${page > 0 ? `<a class="btn" href="${href({ p: String(page - 1) })}">‹ 前の${PER}問</a>` : ''}${(page + 1) * PER < ids.length ? `<a class="btn" href="${href({ p: String(page + 1) })}">次の${PER}問 ›</a>` : ''}</div>
  </div>`;
  function chipBtns(pid, list, key, st, extra = '', label = '') {
    return `<span class="rv-st st-${e(st)}">${e(label && st === 'candidate' ? label : ST_NAME[st] || st)}</span>
      <span class="rv-acts" data-pid="${e(pid)}" data-list="${e(list)}" data-key="${e(key)}">
        <button data-st="human" title="確かめて正しい">✓ 確認</button><button data-st="needs-fix" title="誤り">修正</button><button data-st="weak" title="つながりが弱い">弱い</button>${extra}</span>`;
  }
  function card(pid) {
    const x = ctx.entryById.get(pid), b = ctx.getBody(pid) || {}, lk = b.lk || { c: [], m: [], a: [], l: [], z: [], x: [], t: [] };
    const G = ctx.G;
    const cName = (id) => (G.concepts.get(id) || {}).name || id;
    const q = (b.q || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160);
    const row = (label, inner) => `<div class="rv-row"><span class="rv-l">${label}</span><div>${inner}</div></div>`;
    const conRows = lk.c.map(([id, role, st]) => `<div class="rv-item"><b>${e(cName(id))}</b><span class="muted small">${e(ROLE_NAME[role] || role)}</span>${chipBtns(pid, 'concepts', id, stOf(pid, 'concepts', id, st), role !== 'main' ? '<button data-role="main">主概念にする</button>' : '')}</div>`).join('');
    const mcRows = lk.m.map(([id, st]) => `<div class="rv-item"><b>${e((G.misconception.get(id) || {}).wrong || id)}</b>${chipBtns(pid, 'misconceptions', id, stOf(pid, 'misconceptions', id, st))}</div>`).join('');
    const abRows = lk.a.map(([id, st]) => `<div class="rv-item"><b>${e((ctx.abilities.find(a => a.id === id) || {}).name || id)}</b>${chipBtns(pid, 'abilities', id, stOf(pid, 'abilities', id, st))}</div>`).join('');
    const drops = b.lkd || [];
    const dropName = (list, id) => list === 'concepts' ? cName(id) : list === 'misconceptions' ? ((G.misconception.get(id) || {}).wrong || id) : ((ctx.abilities.find(a => a.id === id) || {}).name || id);
    const dropRows = drops.map(([list, id]) => `<div class="rv-item rv-drop"><b>${e(dropName(list, id))}</b><span class="muted small">${e(LISTS[list])}</span>${chipBtns(pid, list, id, stOf(pid, list, id, 'candidate'), '', 'AIの削除候補')}</div>`).join('');
    const rv = b.rv;
    const cNow = (x && x.c) || [], cProp = (x && x.cc) || [];
    const nTry = ctx.attemptsOf ? ctx.attemptsOf(pid) : 0;
    const dest = cProp.length && cProp[0] !== cNow[0]
      ? `<p class="rv-dest">習得度の集計先：いまは <b>${e(cName(cNow[0]))}</b>（確定・従来）。AI の提案 <b>${e(cName(cProp[0]))}</b> を「主概念にする」で確かめると、この問題はその概念の習得度に数えられます${nTry ? `（この端末の記録 ${nTry}回分が移ります）` : ''}。</p>` : '';
    const checklist = rv && rv.pri ? `<ol class="rv-check"><li>解くために本当に必要な知識が主概念か</li><li>主概念と関連の区別は適切か</li><li>主概念を1つに絞ってよいか（決めにくければ「弱い」「修正」にせず残す）</li><li>記録を移したとき習得度の変化は自然か</li></ol>` : '';
    const vdNow = ((((R.edits[pid] || {}).verdict || {}).main) || {}).v || b.vd || '';
    const aiMain = (lk.c.find(([, role, st]) => role === 'main' && st === 'candidate') || [])[0] || '';
    const verdictSel = rv ? `<label class="rv-verdict small">判定：<select class="rv-vd" data-pid="${e(pid)}" data-ai="${e(aiMain)}" data-legacy="${e(cNow[0] || '')}" aria-label="判定"><option value="">（未判定）</option>${Object.entries(VERDICT_NAME).map(([k, v]) => `<option value="${k}" ${k === vdNow ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : '';
    const aiNote = rv ? `<div class="rv-ai"><b>AIの確認候補</b>（${e(rv.rev || '')}、人間確認済みではありません）${rv.pri ? '<span class="rv-st st-candidate">優先確認</span>' : ''}${dest}${checklist}${rv.concepts ? `<p class="small">${e(ACTION_NAME[rv.concepts.action] || '')}：${e(rv.concepts.why)}</p>` : ''}${rv.abilities ? `<p class="small">能力：${e(rv.abilities)}</p>` : ''}${rv.misconceptions ? `<p class="small">誤概念：${e(rv.misconceptions)}</p>` : ''}</div>` : '';
    const dmRows = (b.dm || []).map(([opt, mc, cert, st]) => `<div class="rv-item"><b>「${e(opt)}」</b><span class="muted small">→ ${e((G.misconception.get(mc) || {}).wrong || mc)}（${cert === 'likely' ? 'その誤解を表す' : 'その誤解でも選びうる'}）</span>${chipBtns(pid, 'distractors', `${opt}|${mc}`, stOf(pid, 'distractors', `${opt}|${mc}`, st))}</div>`).join('');
    const addSel = (list, opts) => `<select class="rv-add" data-pid="${e(pid)}" data-list="${list}" aria-label="${LISTS[list]}を足す"><option value="">＋ ${LISTS[list]}を足す</option>${opts.map(([v, l]) => `<option value="${e(v)}">${e(l)}</option>`).join('')}</select>`;
    return `<article class="rv-card panel" id="rv-${e(pid)}">
      <div class="rv-head"><b>${e(pid)}</b> <span class="muted small">${e(x ? x.th || '' : '')}・${e(x ? ctx.LEVELS[x.lv] : '')}・${e(x ? (x.fm || []).join('・') : '')}</span> <a class="linkbtn" href="#ids=${e(pid)}">解いてみる</a></div>
      <p class="small rv-q">${e(q)}…</p>
      ${aiNote}${verdictSel}
      ${row('概念', conRows + addSel('concepts', [...G.concepts.values()].map(c => [c.id, c.name])))}
      ${row('誤概念', (mcRows || '<span class="muted small">なし</span>') + addSel('misconceptions', [...G.misconception.values()].map(m => [m.id, m.wrong])))}
      ${row('能力', abRows + addSel('abilities', ctx.abilities.map(a => [a.id, a.name])))}
      ${dmRows ? row('選択肢', dmRows) : ''}
      ${dropRows ? row('削除候補', dropRows + '<p class="muted small">AI が「この問題には関係しない」と提案した対応です。学習者向けのデータでは使っていません。✓ 確認 で残し、「弱い」「修正」で外すことを確定します。</p>') : ''}
      ${(b.au || []).length ? row('監査', `<ul class="rv-audit">${b.au.map(([k, msg]) => { const c = AC[k] || {}; return `<li class="${c.level === 'check' ? 'rv-au-check' : 'rv-au-info'}"><b>${e(c.name || k)}</b>${c.level === 'check' ? '' : '<span class="muted small">（参考）</span>'}：${e(msg)}</li>`; }).join('')}</ul><p class="muted small">機械的な点検で見つけた候補です。正しいかどうかは問題・図・解説を見て判断してください（ここでは状態を変えません）。</p>`) : ''}
    </article>`;
  }
  const save = () => { if (!saveEdits(R)) ctx.toast('この端末に保存できませんでした'); const n = Object.values(R.edits).reduce((s, p) => s + Object.values(p).reduce((t, l) => t + Object.keys(l).length, 0), 0); view.querySelector('#rvn').textContent = n; view.querySelector('#rvexp').disabled = !n; view.querySelector('#rvclr').disabled = !n; };
  view.querySelectorAll('.rv-acts button').forEach(btn => btn.addEventListener('click', () => {
    const box = btn.parentElement, { pid, list, key } = box.dataset;
    if (btn.dataset.role) setEdit(R, pid, list, key, { role: 'main', st: 'human' });
    else setEdit(R, pid, list, key, { st: btn.dataset.st });
    save();
    const st = btn.dataset.role ? 'human' : btn.dataset.st;
    const tag = box.previousElementSibling; tag.className = `rv-st st-${st}`; tag.textContent = ST_NAME[st] + (btn.dataset.role ? '（主概念に）' : '');
  }));
  view.querySelectorAll('.rv-add').forEach(sel => sel.addEventListener('change', () => {
    if (!sel.value) return;
    const other = ((((R.edits[sel.dataset.pid] || {}).verdict || {}).main) || {}).v === 'other';   // 判定が「別の概念」なら、足した概念を主概念にする
    const asMain = other && sel.dataset.list === 'concepts';
    setEdit(R, sel.dataset.pid, sel.dataset.list, sel.value, { st: 'human', add: true, ...(sel.dataset.list === 'concepts' ? { role: asMain ? 'main' : 'sub' } : {}) });
    save(); ctx.toast(asMain ? '主概念として足しました（確認済みとして）' : `${LISTS[sel.dataset.list]}を足しました（確認済みとして）`);
    sel.selectedIndex = 0;
  }));
  view.querySelectorAll('.rv-vd').forEach(sel => sel.addEventListener('change', () => {
    const { pid, ai, legacy } = sel.dataset, v = sel.value;
    if (!v) return;
    setEdit(R, pid, 'verdict', 'main', { v });
    // 判定に合わせて主概念も人間確認済みにする（採用＝AI の主概念、維持＝従来の主概念）。別の概念は「主概念にする」で選ぶ
    if (v === 'adopt-ai' && ai) setEdit(R, pid, 'concepts', ai, { role: 'main', st: 'human' });
    if (v === 'keep-legacy' && legacy) setEdit(R, pid, 'concepts', legacy, { role: 'main', st: 'human' });
    save();
    ctx.toast(v === 'other' ? '判定を保存しました。主概念にする概念を「主概念にする」か「＋ 概念を足す」で選んでください' : `判定「${VERDICT_NAME[v]}」を保存しました`);
  }));
  const go = (o) => { location.hash = href({ p: '0', ...o }); };
  view.querySelector('#rvu').addEventListener('change', (ev) => go({ u: ev.target.value }));
  view.querySelector('#rvs').addEventListener('change', (ev) => go({ s: ev.target.value }));
  view.querySelector('#rvid').addEventListener('change', (ev) => go({ id: ev.target.value }));
  view.querySelector('#rvexp').addEventListener('click', () => ctx.download(`gaia-link-review-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportReview(R), null, 1), 'application/json'));
  view.querySelector('#rvclr').addEventListener('click', () => { if (confirm('この端末で確かめた結果（まだ反映していないもの）を消しますか？')) { R.edits = {}; save(); location.reload(); } });
}
