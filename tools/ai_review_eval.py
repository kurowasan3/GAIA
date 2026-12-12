#!/usr/bin/env python3
"""AI の確認候補を、人の確認結果と比べて評価する（人が確かめたあとに使う）。

    python3 tools/ai_review_eval.py                       # 評価を表示
    python3 tools/ai_review_eval.py --backup gaia-backup.json   # 学習記録の控えから、習得度の集計先が変わる量も数える
    python3 tools/ai_review_eval.py --md docs/ai-review-eval.md # 結果を Markdown に書き出す

比べるもの
・主概念：人が確かめた主概念（st: human）と AI の提案が一致したか（優先確認の問題と全体）
・関連・削除候補：AI の関連を人が残したか、AI の削除候補を人が「関連性が低い」「修正が必要」で確定したか
・習得度への影響：確定した主概念（従来）と AI の提案で、集計先が変わる問題の数（学習記録の控えがあれば、記録の回数も）
人が確かめていない問題は数に入れない。content/ と data/ は書きかえない。
"""
import collections
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, load_knowledge, load_problems, read  # noqa: E402

HUMAN_NO = ('needs-fix', 'weak')


def evaluate(content=CONTENT, backup=None):
    K = load_knowledge(content)
    L = K['links']
    name = {c['id']: c['name'] for c in K['concepts']}
    legacy = {p['id']: (p['concepts'] or [None])[0] for _, p in load_problems(content)}
    reviews = [read(f) for f in sorted((Path(content) / 'link_review').glob('ai-*.json'))]
    prop = {pid: d for r in reviews for pid, d in r.get('concepts', {}).items()}
    pri = {pid for r in reviews for pid in r.get('priority', {}).get('ids', [])}
    rows, rel, drop = [], collections.Counter(), collections.Counter()
    for pid, d in prop.items():
        e = L[pid]
        hm = [x['id'] for x in e['concepts'] if x['role'] == 'main' and x['st'] == 'human']
        rejected_ai_main = any(x['id'] == d['P'] and x['st'] in HUMAN_NO for x in e['concepts'])
        if not hm and not rejected_ai_main:
            continue   # 主概念をまだ人が確かめていない
        human = hm[0] if hm else None
        rows.append({'pid': pid, 'pri': pid in pri, 'hold': bool(d.get('hold')), 'ai': d['P'], 'human': human,
                     'legacy': legacy[pid], 'agree': human == d['P'] and not rejected_ai_main})
        for x in e['concepts']:
            if x.get('by') != 'ai-review':
                continue
            if x.get('drop'):
                drop['削除候補のまま（未確認）'] += 1
            elif x['role'] == 'sub' and x['id'] in d.get('R', []):
                rel['関連を残した' if x['st'] == 'human' else '関連を外した' if x['st'] in HUMAN_NO else '関連は未確認'] += 1
            elif x['role'] == 'sub' and x['id'] != d['P']:   # 削除候補に人が状態を付けると drop が外れる
                drop['削除候補を人が残した' if x['st'] == 'human' else '削除候補を外すと人が確定' if x['st'] in HUMAN_NO else '削除候補'] += 1

    def rate(rs):
        rs = [r for r in rs if not r['hold']]
        return (sum(r['agree'] for r in rs), len(rs))

    out = {'reviewed': len(rows), 'all': rate(rows), 'priority': rate([r for r in rows if r['pri']]),
           'legacy_right': sum(1 for r in rows if r['human'] and r['human'] == r['legacy']),
           'rows': rows, 'related': dict(rel), 'drop': dict(drop), 'name': name}
    # 習得度の集計先が変わる量：確定した主概念（人の判断、なければ従来）と AI の提案
    moves = collections.Counter()
    for pid, d in prop.items():
        if d.get('hold'):
            continue
        hm = [x['id'] for x in L[pid]['concepts'] if x['role'] == 'main' and x['st'] == 'human']
        now = hm[0] if hm else legacy[pid]
        if now != d['P']:
            moves[(now, d['P'])] += 1
    out['moves'] = moves
    if backup:
        b = json.loads(Path(backup).read_text(encoding='utf-8'))
        st = b.get('state', b)
        log = st.get('log', [])
        n = collections.Counter(x.get('p') for x in log)
        out['log_moves'] = collections.Counter()
        for pid, d in prop.items():
            if d.get('hold') or not n.get(pid):
                continue
            hm = [x['id'] for x in L[pid]['concepts'] if x['role'] == 'main' and x['st'] == 'human']
            now = hm[0] if hm else legacy[pid]
            if now != d['P']:
                out['log_moves'][(now, d['P'])] += n[pid]
    return out


def report(o):
    nm = o['name']
    a, b = o['all']
    pa, pb = o['priority']
    pct = lambda x, y: f'{x}/{y}（{x / y * 100:.0f}%）' if y else '0/0（人の確認がまだない）'  # noqa: E731
    lines = ['# AI の確認候補の評価', '', '`python3 tools/ai_review_eval.py --md` が作る。人が確かめた問題だけを数える。', '',
             f'- 人が主概念を確かめた問題：{o["reviewed"]}問',
             f'- 主概念の一致（保留を除く）：全体 {pct(a, b)}・優先確認 {pct(pa, pb)}',
             f'- 人が従来の主概念を選んだ問題：{o["legacy_right"]}問',
             f'- 関連：{o["related"] or "人の確認なし"}', f'- 削除候補：{o["drop"] or "なし"}', '',
             '## 一致しなかった問題', '']
    miss = [r for r in o['rows'] if not r['agree'] and not r['hold']]
    lines += [f'- {r["pid"]}：AI「{nm.get(r["ai"], r["ai"])}」→ 人「{nm.get(r["human"], r["human"] or "（未決定）")}」' for r in miss] or ['なし']
    lines += ['', '## 習得度の集計先が変わる量（AI の提案をすべて確定した場合）', '', '| いまの主概念 | 提案 | 問題数 |' + (' 記録の回数 |' if 'log_moves' in o else ''),
              '|---|---|---|' + ('---|' if 'log_moves' in o else '')]
    for (f, t), k in o['moves'].most_common():
        lines.append(f'| {nm.get(f, f)} | {nm.get(t, t)} | {k} |' + (f' {o["log_moves"].get((f, t), 0)} |' if 'log_moves' in o else ''))
    return '\n'.join(lines) + '\n'


def main():
    args = sys.argv[1:]
    backup = args[args.index('--backup') + 1] if '--backup' in args else None
    o = evaluate(backup=backup)
    text = report(o)
    if '--md' in args:
        i = args.index('--md')
        path = Path(args[i + 1]) if i + 1 < len(args) and not args[i + 1].startswith('--') else Path('docs/ai-review-eval.md')
        path.write_text(text, encoding='utf-8')
        print(f'{path} を書き出しました')
    else:
        print(text)


if __name__ == '__main__':
    main()
