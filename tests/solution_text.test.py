#!/usr/bin/env python3
"""解説の文章と既存の図を変えていないことの検査（docs/design-solution-figures.md の 8.5・8.8）
  ・全問題の解説で、text ブロックをつないだ文字列が v0.4.4 と1字も違わない（段落で分けて図を入れてもよい）
  ・分けた位置が規則（空行の直後・小問の見出しの直前）にかない、数式の中で分けていない
  ・解説の図ブロックは role: answer の図を指す（答え合わせまで出ない）
  ・v0.4.4 にあった図のファイルは1つも変わっていない（新しい図は別の図ID で足す）
  ・解説用の作図仕様（use: solution）は a- の図で、problem.json に登録されている
  ・わざと壊した解説（文章を変えた・数式の中で分けた）を見つける
    python3 tests/solution_text.test.py
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import content_lib  # noqa: E402
from solution_figure import split_ok  # noqa: E402

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        bad += 1


def joined(s):
    return ''.join(b['tex'] for b in s['blocks'] if b['type'] == 'text')


def h16(t):
    return hashlib.sha256(t.encode()).hexdigest()[:16]


def check_splits(p):
    """分けた位置の誤りの一覧"""
    errs = []
    for s in p['solutions']:
        texts = [(i, b['tex']) for i, b in enumerate(s['blocks']) if b['type'] == 'text']
        for (i, a), (j, b) in zip(texts, texts[1:]):
            why = split_ok(a + b, len(a))
            if why:
                errs.append(f'{p["id"]}：{why}（…{a[-15:]}｜{b[:15]}…）')
    return errs


GOLD = json.loads((ROOT / 'tests/golden/solution-text.json').read_text(encoding='utf-8'))['solutions']
probs = content_lib.load_problems()
diff = [p['id'] for _, p in probs if [h16(joined(s)) for s in p['solutions']] != GOLD.get(p['id'])]
ok(len(GOLD) == len(probs) and not diff, f'全 {len(probs)}問の解説の文章が v0.4.4 と完全に一致する（違い {diff[:5]}）')
split = [p for _, p in probs if any(len([b for b in s['blocks'] if b['type'] == 'text']) > 1 for s in p['solutions'])]
errs = [e for p in split for e in check_splits(p)]
ok(not errs, f'分けた解説 {len(split)}問で、分けた位置はすべて規則どおり（{errs[:3]}）')
figrole = {(p['id'], f['id']): f['role'] for _, p in probs for f in p['figures']}
sol_refs = [(p['id'], b['ref']) for _, p in probs for s in p['solutions'] for b in s['blocks'] if b['type'] == 'figure']
ok(all(figrole.get(r) == 'answer' for r in sol_refs), f'解説の図ブロック {len(sol_refs)}個はすべて解答用（role: answer）の図')

# 既存の図
lines = [ln.split('  ', 1) for ln in (ROOT / 'tests/golden/figures-v0.4.4.txt').read_text(encoding='utf-8').splitlines() if ln and not ln.startswith('#')]
changed = [rel for hh, rel in lines if not (ROOT / rel).exists() or hashlib.sha256((ROOT / rel).read_bytes()).hexdigest()[:16] != hh]
ok(len(lines) == 389 and not changed, f'v0.4.4 の図（類題点検で作り直した問題を除く） {len(lines)}枚は1枚も変わっていない（{changed[:3]}）')
old_ids = {(rel.split('/')[-2], rel.split('/')[-1].rsplit('.', 1)[0]) for _, rel in lines}
now_ids = {(p['id'], f['id']) for _, p in probs for f in p['figures']}
ok(old_ids <= now_ids, '既存の図ID はすべて残っている')

# 解説用の作図仕様
specs = [(d, s) for d, _ in probs for s in sorted(d.glob('*.fig.json'))]
sol_specs = [(d, s) for d, s in specs if json.loads(s.read_text(encoding='utf-8')).get('use') == 'solution']
reg = {(p['id'], f['src']): f for _, p in probs for f in p['figures']}
ok(sol_specs and all(s.name.startswith('a-') and reg.get((d.name, s.name.replace('.fig.json', '.svg')), {}).get('role') == 'answer' for d, s in sol_specs),
   f'解説用の作図仕様 {len(sol_specs)}件は a- の図で、解答用の図として登録されている')
ok(all(reg[(d.name, s.name.replace('.fig.json', '.svg'))].get('alt') == json.loads(s.read_text(encoding='utf-8')).get('alt') for d, s in sol_specs),
   '解説の図の読み上げの説明（alt）は作図仕様と同じ')

# 壊した解説を見つける
p = json.loads(json.dumps(next(p for _, p in probs if p['id'] == 'GEO-FOS-023')))
p['solutions'][0]['blocks'][0]['tex'] = p['solutions'][0]['blocks'][0]['tex'].replace('1:3.00', '1:3.0')
ok(h16(joined(p['solutions'][0])) != GOLD['GEO-FOS-023'][0], '文章を1字変えると一致しなくなる')
t = 'これは $a+b$ の式。\n\n(2) 次'
ok(split_ok(t, t.index('+')) != '' and split_ok(t, t.index('(2)')) == '' and split_ok('文。(2) 次', 2) == '' and split_ok('文の途中(2)', 4) != '',
   '数式の中・文の途中では分けられず、空行の直後・小問の見出しの直前では分けられる')
q = {'id': 'X', 'solutions': [{'blocks': [{'type': 'text', 'tex': '式 $x'}, {'type': 'figure', 'ref': 'a-g'}, {'type': 'text', 'tex': '=1$ です'}]}]}
ok(check_splits(q), '数式の中で分けた解説を見つける')

print(f'solution_text.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
