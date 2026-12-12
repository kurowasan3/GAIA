#!/usr/bin/env python3
"""管理者の確認結果（#review の「確認結果を書き出す」の JSON）を content/problem_links.json に反映する。

    python3 tools/apply_review.py gaia-link-review-2026-12-12.json [--dry-run]

・確認結果の st（human／needs-fix／weak）をそのまま書く。auto・candidate（AI 確認候補）のまま残っていた対応は、人が確かめた状態になる。
・AI の削除候補（drop）に人が状態を付けたら drop は外す（human＝残す、weak／needs-fix＝使わない、を人が決めたことになる）。
・role: main（主概念にする）なら、その概念を主概念（人間確認済み）にし、それまでの主概念は副概念（自動推定のまま）に下げる。
・add（足した対応）は、st: human・by: review で足す。
・verdict（人の判定）は問題ごとに1つ：adopt-ai（AI の提案を採用）・keep-legacy（従来の主概念を維持）・other（別の概念）・hold（決められない）・problem-quality（問題自体の修正候補）。
・選択肢と誤概念の対応（distractors）は「選択肢の文字列|誤概念ID」で指す。
・problem.json（問題の本文・解答）は書きかえない。反映したら python3 tools/estimate_links.py --check と node tests/run.mjs で確かめる。
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from estimate_links import OUT, dump  # noqa: E402

STATES = {'human', 'needs-fix', 'weak', 'unreviewed'}
VERDICTS = ('adopt-ai', 'keep-legacy', 'other', 'hold', 'problem-quality')


def apply(links, review):
    n, problems = 0, links['problems']
    for pid, lists in review.get('edits', {}).items():
        if pid not in problems:
            raise SystemExit(f'問題 {pid} が problem_links.json にありません')
        e = problems[pid]
        for lst, items in lists.items():
            if lst == 'verdict':   # 人の判定（AI の提案の評価用）：adopt-ai・keep-legacy・other・hold・problem-quality
                v = (items.get('main') or {}).get('v')
                if v not in VERDICTS:
                    raise SystemExit(f'{pid}：判定 {v} は使えません（{"・".join(VERDICTS)}）')
                e['verdict'] = {'v': v, 'by': 'review', **({'note': items['main']['note']} if items['main'].get('note') else {})}
                n += 1
                continue
            if lst not in e:
                raise SystemExit(f'{pid}：対応の種類 {lst} はありません')
            for key, val in items.items():
                st = val.get('st')
                if st not in STATES:
                    raise SystemExit(f'{pid} {lst} {key}：状態 {st} は使えません（{"・".join(sorted(STATES))}）')
                if lst == 'distractors':
                    opt, _, mc = key.rpartition('|')
                    hit = [d for d in e[lst] if d['option'] == opt and d['mc'] == mc]
                    if not hit:
                        raise SystemExit(f'{pid}：選択肢「{opt}」→ {mc} の対応がありません')
                    for d in hit:
                        d['st'] = st
                    n += 1
                    continue
                hit = [x for x in e[lst] if x['id'] == key]
                if val.get('role') == 'main' and lst == 'concepts':
                    for x in e['concepts']:
                        if x['role'] == 'main' and x['id'] != key:
                            x['role'] = 'sub'
                    if hit:
                        for x in hit:
                            x['role'] = 'main'
                    else:
                        e['concepts'].insert(0, {'id': key, 'role': 'main', 'st': st, 'by': 'review'})
                    # 同じ概念が副・言及として重なっていれば1つにする
                    first = next(x for x in e['concepts'] if x['id'] == key)
                    e['concepts'] = [x for x in e['concepts'] if x['id'] != key or x is first]
                    first['st'] = st
                    first.pop('drop', None)
                    n += 1
                    continue
                if hit:
                    for x in hit:
                        x['st'] = st
                        x.pop('drop', None)
                elif val.get('add'):
                    item = {'id': key, 'st': st, 'by': 'review'}
                    if lst == 'concepts':
                        item = {'id': key, 'role': val.get('role', 'sub'), 'st': st, 'by': 'review'}
                    e[lst].append(item)
                else:
                    raise SystemExit(f'{pid}：{lst} に {key} がありません')
                n += 1
    return n


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args:
        print(__doc__)
        return 1
    review = json.loads(Path(args[0]).read_text(encoding='utf-8'))
    if review.get('schema') != 'gaia.link-review/1':
        raise SystemExit('確認結果のファイルではありません（schema が gaia.link-review/1 ではない）')
    links = json.loads(OUT.read_text(encoding='utf-8'))
    n = apply(links, review)
    if '--dry-run' in sys.argv:
        print(f'{n}件を反映できます（--dry-run のため書き出していません）')
        return 0
    OUT.write_text(dump(links), encoding='utf-8')
    print(f'{n}件を content/problem_links.json に反映しました。python3 tools/estimate_links.py --check と node tests/run.mjs で確かめてください')
    return 0


if __name__ == '__main__':
    sys.exit(main())
