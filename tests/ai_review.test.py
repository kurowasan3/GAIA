#!/usr/bin/env python3
"""AI の確認候補（tools/ai_link_review.py）の検査
  ・反映済みで、何度反映しても同じ（--check）
  ・AI の判断は「AI確認候補」で、人間確認済みにならない
  ・人間確認済み・修正が必要・関連性が低い・人が足した対応のある問題は書きかえない
  ・削除候補（drop）は消さずに残し、学習者向けのデータ（data/）では使わない
  ・problem.json（本文・解答・解説・ID）を変えない
    python3 tests/ai_review.test.py
"""
import copy
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import ai_link_review as AI  # noqa: E402
import content_lib  # noqa: E402

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        bad += 1


REV = json.loads((ROOT / 'content/link_review/ai-v0.4.2.json').read_text(encoding='utf-8'))
L = json.loads((ROOT / 'content/problem_links.json').read_text(encoding='utf-8'))['problems']
probs = {p['id']: p for _, p in content_lib.load_problems()}

r = subprocess.run([sys.executable, str(ROOT / 'tools/ai_link_review.py'), '--check'], capture_output=True, text=True)
ok(r.returncode == 0, f'AI の確認候補は反映済み（{r.stdout.strip()}）')

# 判断の記録
ok(set(REV['concepts']) <= set(probs), '確認候補はすべて実在の問題')
C = {c['id'] for c in content_lib.load_knowledge()['concepts']}
ok(all(x in C for d in REV['concepts'].values() for x in [d['P']] + d.get('R', []) + d.get('Q', []) + d.get('X', [])), '確認候補の概念はすべて知識の地図にある')
ok(all(d.get('why') for d in REV['concepts'].values()), 'すべての判断に理由がある')
acts = [L[p]['ai']['concepts']['action'] for p in REV['concepts']]
ok(acts.count('change') + acts.count('keep') + acts.count('hold') == len(REV['concepts']), '判断は 変更・維持・保留 のどれか')
ok(all(L[p]['ai']['concepts']['action'] == ('hold' if d.get('hold') else 'keep' if d['P'] == (probs[p]['concepts'] or [None])[0] else 'change')
       for p, d in REV['concepts'].items()), '変更・維持は自動推定の主概念（problem.json の先頭）と比べて決まる')

# 人間確認済みにならない・削除候補は消さない
ok(not any(x['st'] == 'human' for e in L.values() for k in ('concepts', 'misconceptions', 'abilities') for x in e[k] if x.get('by') == 'ai-review'), 'AI の対応は人間確認済みにならない')
drops = [(p, x['id']) for p, e in L.items() for x in e['concepts'] if x.get('drop')]
ok(len(drops) > 0 and all(x['st'] == 'candidate' and x['role'] != 'main' for e in L.values() for x in e['concepts'] if x.get('drop')), '削除候補は消さずに、主概念でない AI確認候補として残る')
ok(all(any(x['id'] == probs[p]['concepts'][0] for x in L[p]['concepts']) for p in REV['concepts'] if probs[p]['concepts']),
   'もとの主概念は対応表に残る（主概念のまま・関連・削除候補のどれか）')

# 学習者向けのデータでは削除候補を使わない
idx = {e['id']: e for e in json.loads((ROOT / 'data/index.json').read_text(encoding='utf-8'))['problems']}
ok(all(cid not in idx[p].get('c', [])[1:] for p, cid in drops), '削除候補の概念は data/ の問題の関連概念に入らない')
ok(all(idx[p]['c'][0] == (probs[p]['concepts'] or [None])[0] for p in probs if not any(x['st'] == 'human' for x in L[p]['concepts'])),
   'data/ の主概念（習得度の集計先）は、人が確かめるまで従来の主概念のまま（AI確認候補を使わない）')
ok(all(idx[p].get('cc', idx[p]['c'])[0] == d['P'] for p, d in REV['concepts'].items() if not d.get('hold')), 'AI の提案は data/ の cc（未確認の提案）に入る')
pri = REV.get('priority', {}).get('ids', [])
ok(len(pri) == 46 and all(L[p]['ai']['concepts']['action'] == 'change' and p[:7] in ('AST-GAL', 'ATM-OCN') for p in pri), '優先確認は銀河と宇宙・海洋で主概念の変更を提案した 46問')
ab_drop = [(p, x['id']) for p, e in L.items() for x in e['abilities'] if x.get('drop')]
ok(ab_drop and all(a not in idx[p].get('ab', []) for p, a in ab_drop), '削除候補の能力は data/ の能力に入らない')
nochg = [p for p in probs if p not in REV['concepts'] and not any(x.get('by') == 'ai-review' for x in L[p]['concepts'])]
ok(all(idx[p].get('c', []) == probs[p]['concepts'] for p in nochg), 'AI が確かめていない問題の概念は今までどおり（problem.json）')

# 人の判断を上書きしない：人間確認済みの対応を置いた複製で反映し直す
links = copy.deepcopy(L)
pid = 'AST-GAL-017'
for x in links[pid]['concepts']:
    x['st'] = 'human'
    x.pop('drop', None)
links[pid]['concepts'][0]['id'], before = 'cosmology', None
links[pid]['concepts'] = [x for i, x in enumerate(links[pid]['concepts']) if i == 0 or x['id'] != 'cosmology']
before = copy.deepcopy(links[pid]['concepts'])
links['AST-STR-019']['abilities'][0]['st'] = 'weak'
ab_before = copy.deepcopy(links['AST-STR-019']['abilities'])
log = {'skipped': [], 'pid': None, 'base': {p: (v['concepts'] or [None])[0] for p, v in probs.items()}}
AI.apply(links, REV, log)
ok(links[pid]['concepts'] == before and (pid, 'concepts') in log['skipped'], '人間確認済みの概念のある問題は、AI が書きかえない')
ok(links['AST-STR-019']['abilities'] == ab_before and ('AST-STR-019', 'abilities') in log['skipped'], '人が「関連性が低い」とした能力のある問題は、AI が書きかえない')

# 人が AI の主概念を確かめると、その問題の習得度の集計先が変わる（build_data.concepts_of）
import tempfile, shutil  # noqa: E401,E402
import apply_review as AR  # noqa: E402
import build_data as BD  # noqa: E402
with tempfile.TemporaryDirectory() as tmp:
    c2 = Path(tmp) / 'content'
    shutil.copytree(ROOT / 'content', c2)
    lj = json.loads((c2 / 'problem_links.json').read_text(encoding='utf-8'))
    AR.apply(lj, {'edits': {'AST-GAL-017': {'concepts': {'stellar-properties': {'role': 'main', 'st': 'human'}, 'cosmology': {'st': 'weak'}, 'adiabatic': {'st': 'weak'}}},
                            'AST-GAL-018': {'concepts': {'stellar-evolution': {'role': 'main', 'st': 'human'}, 'cosmology': {'st': 'human'}}}}})
    (c2 / 'problem_links.json').write_text(json.dumps(lj, ensure_ascii=False), encoding='utf-8')
    BD.build(c2, Path(tmp) / 'data')
    ix = {e['id']: e for e in json.loads((Path(tmp) / 'data/index.json').read_text(encoding='utf-8'))['problems']}
    ok(ix['AST-GAL-017']['c'][0] == 'stellar-properties' and 'cosmology' not in ix['AST-GAL-017']['c'], '人が主概念を確かめ、旧主概念を「関連性が低い」にすると、集計先は新しい主概念だけ')
    ok(ix['AST-GAL-018']['c'][:2] == ['stellar-evolution', 'cosmology'], '人が旧主概念を残すと、旧主概念は関連として残る')
    ok(ix['AST-GAL-022']['c'][0] == 'cosmology', '人が確かめていない問題の集計先は変わらない')

# 人の判定（5分類）と評価ツール：一致率・採用・維持・別の概念・保留・集計先の変化・移動した記録
import ai_review_eval as EV  # noqa: E402
import estimate_links as EL2  # noqa: E402
with tempfile.TemporaryDirectory() as tmp:
    c3 = Path(tmp) / 'content'
    shutil.copytree(ROOT / 'content', c3)
    lj = json.loads((c3 / 'problem_links.json').read_text(encoding='utf-8'))
    AR.apply(lj, {'edits': {
        'AST-GAL-017': {'verdict': {'main': {'v': 'adopt-ai'}}, 'concepts': {'stellar-properties': {'role': 'main', 'st': 'human'}}},
        'AST-GAL-018': {'verdict': {'main': {'v': 'keep-legacy'}}, 'concepts': {'cosmology': {'role': 'main', 'st': 'human'}}},
        'AST-GAL-020': {'verdict': {'main': {'v': 'other'}}, 'concepts': {'galaxy': {'role': 'main', 'st': 'human'}}},
        'AST-GAL-021': {'verdict': {'main': {'v': 'hold'}}},
        'AST-GAL-022': {'verdict': {'main': {'v': 'problem-quality', 'note': 'test'}}},
        'AST-GAL-024': {'verdict': {'main': {'v': 'adopt-ai'}}}}})
    ok(lj['problems']['AST-GAL-022']['verdict'] == {'v': 'problem-quality', 'by': 'review', 'note': 'test'}, '判定は problem_links.json の verdict に入る')
    try:
        AR.apply(copy.deepcopy(lj), {'edits': {'AST-GAL-017': {'verdict': {'main': {'v': 'maybe'}}}}})
        ok(False, '定義にない判定は反映しない')
    except SystemExit:
        ok(True, '定義にない判定は反映しない')
    ok(EL2.merge(lj['problems']['AST-GAL-021'], EL2.build(old=lj['problems'])['problems']['AST-GAL-021']).get('verdict', {}).get('v') == 'hold', '推定し直しても判定は残る')
    (c3 / 'problem_links.json').write_text(json.dumps(lj, ensure_ascii=False), encoding='utf-8')
    bk = Path(tmp) / 'backup.json'
    bk.write_text(json.dumps({'format': 'gaia-backup', 'state': {'log': [{'p': 'AST-GAL-017', 't': 1, 'g': 3}] * 3 + [{'p': 'AST-GAL-020', 't': 2, 'g': 1}, {'p': 'AST-GAL-018', 't': 3, 'g': 3}]}}), encoding='utf-8')
    o = EV.evaluate(c3, backup=bk)
    S = EV.summary(o['rows'])
    ok(S['judged'] == 6 and S['count']['adopt-ai'] == 2 and S['count']['keep-legacy'] == 1 and S['count']['other'] == 1 and S['count']['hold'] == 1 and S['count']['problem-quality'] == 1,
       '判定を5分類で数える（採用・維持・別の概念・保留・問題品質）')
    ok(S['agree'] == (1, 3), f'一致率は人が主概念を確かめた問題で数える（{S["agree"]}）')
    ok(S['moved'] == 2 and S['log'] == 4, f'集計先が変わった問題 2・移動した記録 4（{S["moved"]}・{S["log"]}）')
    iss = {r['pid']: r['issue'] for r in o['rows'] if r['issue']}
    ok('AST-GAL-024' in iss and 'AST-GAL-017' not in iss, '採用なのに主概念を確かめていない問題を食い違いとして出す')
    ok('移動した学習記録 | 4' in EV.report(o), '報告に 7 つの指標が出る')

# 何度反映しても同じ
links2 = copy.deepcopy(L)
log2 = {'skipped': [], 'pid': None, 'base': log['base']}
AI.apply(links2, REV, log2)
ok(AI.EL.build(old=links2)['problems'] == L, '反映し直しても同じ結果（冪等）')

# 問題の本文・解答・解説・ID は変えない（v0.4.1 と同じ）
h = hashlib.sha256()
for d, p in content_lib.load_problems():
    h.update(p['id'].encode())
    # 解説は text ブロックをつないだ文字列で比べる（v0.5：段落で分けて図を入れても、文章が同じなら同じ値）
    sol = [''.join(b['tex'] for b in s['blocks'] if b['type'] == 'text') for s in p['solutions']]
    h.update(json.dumps([p['statement'], p['answer'], sol], ensure_ascii=False, sort_keys=True).encode())
gold = (ROOT / 'tests/golden/problem-text.sha256')
ok(gold.exists() and gold.read_text().strip() == h.hexdigest(), f'問題の本文・解答・解説の文章が v0.4.1 から変わっていない（{h.hexdigest()[:12]}）')

print(f'ai_review.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
