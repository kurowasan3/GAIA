#!/usr/bin/env python3
"""問題と知識の対応（content/problem_links.json）の検査
  ・対応表が最新の推定と一致し、推定は「人間確認済み」を作らない
  ・すべての問題に主概念が1つ・能力が1つ以上、参照先がすべて存在する
  ・管理者の確認結果を反映（apply_review）→ 推定し直し（estimate_links.merge）しても、人の判断が残り、主概念は1つのまま
  ・壊した対応表を検証（validate_content.check_problem_links）が見逃さない
    python3 tests/links.test.py
"""
import copy
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import apply_review as AR  # noqa: E402
import content_lib  # noqa: E402
import estimate_links as EL  # noqa: E402
import validate_content as V  # noqa: E402

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    if not cond:
        bad += 1
        print('  ✗', msg)


L = json.loads((ROOT / 'content/problem_links.json').read_text(encoding='utf-8'))
P = L['problems']
probs = content_lib.load_problems()
pids = {p['id'] for _, p in probs}
K = content_lib.load_knowledge()

# ---------------------------------------------------------------- 最新・自動推定の区別
r = subprocess.run([sys.executable, str(ROOT / 'tools/estimate_links.py'), '--check'], capture_output=True, text=True)
ok(r.returncode == 0, f'対応表が最新の推定と一致する（{r.stdout.strip()}）')
ok(set(P) == pids, 'すべての問題に対応があり、存在しない問題の対応はない')
built = EL.build()['problems']
ok(not any(x['st'] == 'human' for e in built.values() for k in EL.LISTS for x in e[k] if x.get('by') in ('problem.json', 'text', 'rule', 'remedy', 'concept', 'fallback', 'distractor')),
   '推定（by が problem.json・text・rule など）は「人間確認済み」を作らない')
ok(all(x['st'] == 'auto' or (x['st'] == 'candidate' and x.get('by') == 'ai-review') for e in P.values() for k in EL.LISTS for x in e[k] if x.get('by') != 'review'),
   '人が確かめていない対応は「自動推定」か「AI確認候補」（by: ai-review）だけ')
ok(not any(x['st'] == 'human' for e in P.values() for k in EL.LISTS for x in e[k] if x.get('by') == 'ai-review'), 'AI の確認候補は「人間確認済み」にならない')
for pid, e in P.items():
    mains = [x for x in e['concepts'] if x['role'] == 'main' and x['st'] not in ('needs-fix', 'weak')]
    if len(mains) != 1:
        ok(False, f'{pid}：主概念が {len(mains)} 個')
ok(all(len([x for x in e['abilities'] if x['st'] not in ('needs-fix', 'weak')]) >= 1 for e in P.values()), 'すべての問題に測る能力が1つ以上')
ab_ids = {a['id'] for a in K['abilities']}
ok(len(ab_ids) == 10 and all(x['id'] in ab_ids for e in P.values() for x in e['abilities']), '能力は定義した10種類だけ')
# 主概念と本文に出てくるだけの概念を区別：言及は主・副に入っていない概念だけ
pc = {p['id']: p['concepts'] for _, p in probs}
ok(all(x['id'] not in pc[pid] for pid, e in P.items() for x in e['concepts'] if x['role'] == 'mention'), '「本文に出てくるだけ」の概念は、問題の主・副概念と重ならない')
AIR = json.loads((ROOT / 'content/link_review/ai-v0.4.2.json').read_text(encoding='utf-8'))['concepts']
mainof = lambda e: [x for x in e['concepts'] if x['role'] == 'main' and not x.get('drop')]  # noqa: E731
ok(all(len(mainof(e)) == 1 and mainof(e)[0]['id'] == pc[pid][0] for pid, e in P.items() if pid not in AIR or AIR[pid].get('hold')),
   '推定の主概念は problem.json の先頭の概念（AI が確かめていない問題・保留の問題）')
ok(all(mainof(P[pid])[0]['id'] == d['P'] and mainof(P[pid])[0]['st'] == 'candidate' for pid, d in AIR.items() if not d.get('hold')),
   'AI が確かめた問題の主概念は AI の判断（AI確認候補）')
# 誤概念：補強問題に挙げた問題、選択肢から結びついた問題は、その誤概念を持つ
for m in K['misconceptions']:
    for pid in m['remedy']:
        ok(any(x['id'] == m['id'] for x in P[pid]['misconceptions']), f'{m["id"]} の補強問題 {pid} が、その誤概念につながっている')
for pid, e in P.items():
    for d in e['distractors']:
        ok(any(x['id'] == d['mc'] for x in e['misconceptions']), f'{pid}：選択肢の誤概念 {d["mc"]} が問題の誤概念にもある')
        ok(d['certainty'] in ('likely', 'possible'), f'{pid}：選択肢の確からしさ')

# ---------------------------------------------------------------- 確認結果の反映と、推定し直し
L2 = copy.deepcopy(L)
pid = 'SOL-EQK-003'
review = {'schema': 'gaia.link-review/1', 'edits': {
    pid: {'concepts': {'hypocenter-location': {'st': 'human'}, 'seismic-waves': {'st': 'human', 'role': 'main'}},
          'misconceptions': {'MC-PS-EPI': {'st': 'human', 'add': True}},
          'abilities': {'infer': {'st': 'weak'}}},
    'SOL-EQK-010': {'distractors': {'マグニチュードは観測点ごとに違う|MC-MAG-INTENSITY': {'st': 'human'}}},
}}
cnt = AR.apply(L2, review)
e = L2['problems'][pid]
ok(cnt == 5, f'確認結果 5 件を反映（{cnt}）')
ok([x['id'] for x in e['concepts'] if x['role'] == 'main'] == ['seismic-waves'], '主概念を変えると、前の主概念は副概念になる')
ok(next(x for x in e['concepts'] if x['id'] == 'seismic-waves')['st'] == 'human', '主概念にした概念は人間確認済み')
ok(len([x for x in e['concepts'] if x['id'] == 'seismic-waves']) == 1, '同じ概念が2つにならない')
ok(any(x['id'] == 'MC-PS-EPI' and x['st'] == 'human' and x['by'] == 'review' for x in e['misconceptions']), '足した誤概念は人間確認済み')
ok(next(x for x in e['abilities'] if x['id'] == 'infer')['st'] == 'weak', '「関連性が低い」を付けられる')
ok(next(d for d in L2['problems']['SOL-EQK-010']['distractors'] if d['option'] == 'マグニチュードは観測点ごとに違う')['st'] == 'human', '選択肢の対応を確認済みにできる')
# 推定し直しても人の判断が残る
old = L2['problems']
remerged = {p['id']: EL.merge(old.get(p['id']), EL.estimate(p, K, content_lib.load_geo(), {x['id'] for x in K['labs']}, {x['id']: x for x in K['calcs']}, {c['id']: c for c in K['concepts']},
                                                                  {t['id']: [t['name']] for t in content_lib.load_geo()['terms']['terms']})) for _, p in probs if p['id'] in (pid, 'SOL-EQK-010')}
e2 = remerged[pid]
ok([x['id'] for x in e2['concepts'] if x['role'] == 'main' and x['st'] not in ('needs-fix', 'weak')] == ['seismic-waves'], '推定し直しても、人が決めた主概念のまま（主概念は1つ）')
ok(next(x for x in e2['abilities'] if x['id'] == 'infer')['st'] == 'weak', '推定し直しても「関連性が低い」が残る')
ok(any(x['id'] == 'MC-PS-EPI' and x['st'] == 'human' for x in e2['misconceptions']), '推定し直しても足した誤概念が残る')
ok(next(d for d in remerged['SOL-EQK-010']['distractors'] if d['option'] == 'マグニチュードは観測点ごとに違う')['st'] == 'human', '推定し直しても選択肢の確認が残る')
# 反映した表も検証を通る
K2 = dict(K, links={**L['problems'], **{k: remerged[k] for k in remerged}})
R = V.Report(); V.check_problem_links(K2, probs, R)
ok(not R.errors, f'確認結果を反映した対応表が検証を通る {R.errors[:3]}')
bad_review = {'schema': 'gaia.link-review/1', 'edits': {pid: {'concepts': {'no-such': {'st': 'human'}}}}}
try:
    AR.apply(copy.deepcopy(L), bad_review)
    ok(False, '存在しない対応への確認結果は反映を止める')
except SystemExit:
    ok(True, '')
try:
    AR.apply(copy.deepcopy(L), {'schema': 'gaia.link-review/1', 'edits': {pid: {'concepts': {'hypocenter-location': {'st': 'auto'}}}}})
    ok(False, '確認結果で「自動推定」に戻すことはできない')
except SystemExit:
    ok(True, '')


# ---------------------------------------------------------------- 壊した対応表を見逃さない
def expect(name, mut, needle):
    links = copy.deepcopy(L['problems'])
    mut(links)
    R = V.Report()
    V.check_problem_links(dict(K, links=links), probs, R)
    ok(any(needle in e for e in R.errors), f'{name}：「{needle}」が出ない {R.errors[:2]}')


expect('存在しない概念', lambda l: l[pid]['concepts'].append({'id': 'no-such', 'role': 'sub', 'st': 'auto'}), 'no-such')
expect('主概念が2つ', lambda l: l[pid]['concepts'].append({'id': 'faults', 'role': 'main', 'st': 'auto'}), '主概念が 2 個')
expect('自動推定で主概念を変える', lambda l: l[pid]['concepts'].__setitem__(0, {'id': 'faults', 'role': 'main', 'st': 'auto'}), 'problem.json の先頭')
expect('存在しない能力', lambda l: l[pid]['abilities'].append({'id': 'telepathy', 'st': 'auto'}), 'telepathy')
expect('存在しない誤概念', lambda l: l[pid]['misconceptions'].append({'id': 'MC-NONE', 'st': 'auto'}), 'MC-NONE')
expect('同じ能力が2つ', lambda l: l[pid]['abilities'].append(dict(l[pid]['abilities'][0])), '重複')
expect('問題の対応がない', lambda l: l.pop(pid), '対応がありません')
expect('存在しない問題の対応', lambda l: l.__setitem__('XXX-YYY-999', l[pid]), 'XXX-YYY-999')
expect('問題にない選択肢', lambda l: l[pid]['distractors'].append({'option': 'ありえない選択肢', 'mc': 'MC-PS-EPI', 'certainty': 'possible', 'st': 'auto'}), '問題の選択肢にありません')
expect('正解の選択肢に誤概念', lambda l: l['SOL-EQK-010']['distractors'].append({'option': '1つの地震のマグニチュードは1つだが、震度は場所によって違う', 'mc': 'MC-MAG-INTENSITY', 'certainty': 'likely', 'st': 'auto'}), '正解です')

print(f'links.test: {n} 件中 {n - bad} 件 OK（問題 {len(P)}・選択肢の対応 {sum(len(e["distractors"]) for e in P.values())}）')
sys.exit(1 if bad else 0)
