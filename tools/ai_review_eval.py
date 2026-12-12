#!/usr/bin/env python3
"""AI の確認候補を、人の確認結果（判定と人間確認済みの主概念）と比べて評価する。人が確かめたあとに使う。

    python3 tools/ai_review_eval.py                              # 評価を表示
    python3 tools/ai_review_eval.py --backup gaia-backup.json    # 学習記録の控えから、実際に移る記録の数も数える
    python3 tools/ai_review_eval.py --md [docs/ai-review-eval.md] # Markdown に書き出す

人の判定（確認画面の「判定」。problem_links.json の verdict）
  adopt-ai         AI と人が一致（AI の提案を採用）
  keep-legacy      人が従来の主概念を維持（AI の提案を不採用）
  other            別の概念を選択（AI・従来案ともに不採用）
  hold             主概念を決められない（保留）
  problem-quality  問題自体に問題がある（問題品質の修正候補）

指標（全体と優先確認の 46問それぞれ）
  1 AI と人の主概念の一致率（人が主概念を確かめた問題のうち、人の主概念 = AI の提案）
  2 AI の提案を採用した割合   3 従来の主概念を維持した割合   4 AI・従来案以外を選んだ割合
  5 保留率   （ほかに 問題品質の修正候補の数）
  6 習得度の集計先が変わった問題の数（人間確認済みの主概念 ≠ 従来の主概念）
  7 実際に移動した学習記録の数（--backup を渡したとき。6 の問題の記録の回数）
判定と主概念が食い違う問題（例：採用なのに AI の主概念が人間確認済みでない）も一覧にする。
人が判定していない問題は数に入れない。content/ と data/ は書きかえない。
"""
import collections
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, load_knowledge, load_problems, read  # noqa: E402

VERDICTS = {'adopt-ai': 'AI の提案を採用', 'keep-legacy': '従来の主概念を維持', 'other': 'AI・従来案以外を選択',
            'hold': '保留', 'problem-quality': '問題品質の修正候補'}


def evaluate(content=CONTENT, backup=None):
    K = load_knowledge(content)
    L = K['links']
    name = {c['id']: c['name'] for c in K['concepts']}
    legacy = {p['id']: (p['concepts'] or [None])[0] for _, p in load_problems(content)}
    reviews = [read(f) for f in sorted((Path(content) / 'link_review').glob('ai-*.json'))]
    prop = {pid: d for r in reviews for pid, d in r.get('concepts', {}).items()}
    pri = {pid for r in reviews for pid in r.get('priority', {}).get('ids', [])}
    log_n = collections.Counter()
    if backup:
        b = json.loads(Path(backup).read_text(encoding='utf-8'))
        st = b.get('state', b)
        log_n = collections.Counter(x.get('p') for x in st.get('log', []))
    rows = []
    for pid, d in prop.items():
        e = L[pid]
        v = (e.get('verdict') or {}).get('v')
        hm = next((x['id'] for x in e['concepts'] if x['role'] == 'main' and x['st'] == 'human'), None)
        if not v and not hm:
            continue
        issue = ''
        if v == 'adopt-ai' and hm != d['P']:
            issue = '採用なのに AI の主概念が人間確認済みでない'
        elif v == 'keep-legacy' and hm != legacy[pid]:
            issue = '維持なのに従来の主概念が人間確認済みでない'
        elif v == 'other' and (not hm or hm in (d['P'], legacy[pid])):
            issue = '別の概念なのに、AI・従来以外の人間確認済みの主概念がない'
        elif not v:
            issue = '主概念は確かめたが判定がない'
        moved = bool(hm and hm != legacy[pid])
        rows.append({'pid': pid, 'pri': pid in pri, 'v': v, 'ai': d['P'], 'human': hm, 'legacy': legacy[pid],
                     'agree': bool(hm) and hm == d['P'], 'moved': moved, 'log': log_n.get(pid, 0) if moved else 0, 'issue': issue})
    return {'rows': rows, 'name': name, 'n_prop': len(prop), 'n_pri': len(pri), 'backup': bool(backup)}


def summary(rows):
    judged = [r for r in rows if r['v']]
    c = collections.Counter(r['v'] for r in judged)
    with_main = [r for r in rows if r['human']]
    return {'judged': len(judged), 'count': c, 'agree': (sum(r['agree'] for r in with_main), len(with_main)),
            'moved': sum(r['moved'] for r in rows), 'log': sum(r['log'] for r in rows)}


def report(o):
    nm = o['name']
    pct = lambda x, y: f'{x}/{y}（{x / y * 100:.0f}%）' if y else '—（判定なし）'  # noqa: E731
    lines = ['# AI の確認候補の評価', '', '`python3 tools/ai_review_eval.py --md` が作る。人が判定した問題・人が主概念を確かめた問題だけを数える。', '',
             '| 指標 | 全体 | 優先確認 |', '|---|---|---|']
    a, p = summary(o['rows']), summary([r for r in o['rows'] if r['pri']])
    lines.append(f'| 判定した問題 | {a["judged"]} / {o["n_prop"]} | {p["judged"]} / {o["n_pri"]} |')
    lines.append(f'| 1 AI と人の主概念の一致率 | {pct(*a["agree"])} | {pct(*p["agree"])} |')
    for i, k in enumerate(['adopt-ai', 'keep-legacy', 'other', 'hold'], start=2):
        lines.append(f'| {i} {VERDICTS[k]}の割合 | {pct(a["count"][k], a["judged"])} | {pct(p["count"][k], p["judged"])} |')
    lines.append(f'| （{VERDICTS["problem-quality"]}） | {a["count"]["problem-quality"]} | {p["count"]["problem-quality"]} |')
    lines.append(f'| 6 習得度の集計先が変わった問題 | {a["moved"]} | {p["moved"]} |')
    lines.append(f'| 7 実際に移動した学習記録 | {a["log"] if o["backup"] else "（--backup で数える）"} | {p["log"] if o["backup"] else "—"} |')
    lines += ['', '## AI と人が違った問題', '']
    diff = [r for r in o['rows'] if r['human'] and not r['agree']]
    lines += [f'- {r["pid"]}（{VERDICTS.get(r["v"], "判定なし")}）：AI「{nm.get(r["ai"], r["ai"])}」・従来「{nm.get(r["legacy"], r["legacy"])}」→ 人「{nm.get(r["human"], r["human"])}」' for r in diff] or ['なし']
    lines += ['', '## 判定と主概念の食い違い（直してから評価する）', '']
    lines += [f'- {r["pid"]}：{r["issue"]}' for r in o['rows'] if r['issue']] or ['なし']
    q = [r for r in o['rows'] if r['v'] == 'problem-quality']
    lines += ['', '## 問題品質の修正候補', ''] + ([f'- {r["pid"]}' for r in q] or ['なし'])
    return '\n'.join(lines) + '\n'


def main():
    args = sys.argv[1:]
    backup = args[args.index('--backup') + 1] if '--backup' in args else None
    text = report(evaluate(backup=backup))
    if '--md' in args:
        i = args.index('--md')
        path = Path(args[i + 1]) if i + 1 < len(args) and not args[i + 1].startswith('--') else Path('docs/ai-review-eval.md')
        path.write_text(text, encoding='utf-8')
        print(f'{path} を書き出しました')
    else:
        print(text)


if __name__ == '__main__':
    main()
