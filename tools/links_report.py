#!/usr/bin/env python3
"""問題と知識の対応の状況を docs/problem-links-status.md に書き出す（数はすべて content/ から数える）。

    python3 tools/links_report.py
"""
import collections
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import ROOT, load_knowledge, load_problems  # noqa: E402

ST = ['human', 'candidate', 'auto', 'unreviewed', 'needs-fix', 'weak']
ST_NAME = {'human': '人間確認済み', 'candidate': 'AI確認候補', 'auto': '自動推定', 'unreviewed': '未確認', 'needs-fix': '修正が必要', 'weak': '関連性が低い'}
AREA_NAME = {'earth-structure': '地球の構造', 'plate-tectonics': 'プレートテクトニクス', 'earthquake': '地震', 'volcano': '火山', 'rocks-minerals': '岩石・鉱物', 'strata-structure': '地層・地質構造',
             'history-fossils': '地史・化石', 'weather': '気象', 'ocean': '海洋', 'astronomy': '天文', 'solar-system': '太陽系', 'cosmology': '宇宙論'}
LIST_NAME = {'concepts': '概念', 'laws': '法則', 'terms': '用語', 'misconceptions': '誤概念', 'abilities': '能力', 'labs': '探究', 'calcs': '計算', 'distractors': '選択肢 → 誤概念'}


def main():
    K = load_knowledge()
    L = K['links']
    probs = load_problems()
    field = {p['id']: p['field'] for _, p in probs}
    FN = {f['key']: f['name'] for f in K['taxonomy']['fields']}
    out = ['# 問題と知識の対応状況', '', '`python3 tools/links_report.py` が content/ から作る。手で書きかえない。', '',
           f'問題 {len(L)}問。対応は `content/problem_links.json`（状態つき）。', '', '## 状態ごとの数', '',
           '| 対応 | ' + ' | '.join(ST_NAME[s] for s in ST) + ' | 合計 |', '|---|' + '---|' * (len(ST) + 1)]
    for k, name in LIST_NAME.items():
        c = collections.Counter(x['st'] for e in L.values() for x in e[k])
        out.append(f'| {name} | ' + ' | '.join(str(c.get(s, 0)) for s in ST) + f' | {sum(c.values())} |')
    drop = collections.Counter(k for e in L.values() for k in LIST_NAME if k != 'distractors' for x in e[k] if x.get('drop'))
    out += ['', f'AI確認候補のうち削除候補（drop。学習者向けのデータでは使わない）：' + '、'.join(f'{LIST_NAME[k]} {n}' for k, n in drop.items()) if drop else '']
    ai = collections.Counter(e['ai']['concepts']['action'] for e in L.values() if (e.get('ai') or {}).get('concepts'))
    if ai:
        out.append(f'AI が主概念を確かめた問題：{sum(ai.values())}問（変更を提案 {ai.get("change", 0)}・このままでよい {ai.get("keep", 0)}・保留 {ai.get("hold", 0)}）。人間確認済みではない')
    out += ['', '## 概念', '']
    live = lambda x: not x.get('drop')  # noqa: E731
    roles = collections.Counter(x['role'] for e in L.values() for x in e['concepts'] if live(x))
    out.append(f'- 主概念（primary）{roles["main"]}・関連（related）{roles["sub"]}・前提（prerequisite）{roles["prerequisite"]}・発展（extension）{roles["extension"]}・本文に出てくるだけ（言及）{roles["mention"]}')
    out.append(f'- 主概念が1つの問題：{sum(1 for e in L.values() if len([x for x in e["concepts"] if x["role"] == "main" and live(x)]) == 1)}問')
    main = collections.Counter(x['id'] for e in L.values() for x in e['concepts'] if x['role'] == 'main' and live(x))
    few = sorted((n, c) for c, n in main.items() if n <= 3)
    out.append(f'- 主概念として使われる問題が 3問以下の概念：{"、".join(f"{c}（{n}）" for n, c in few) or "なし"}')
    out += ['', '## 誤概念', '']
    mp = collections.Counter()
    for e in L.values():
        for x in {x['id'] for x in e['misconceptions']}:
            mp[x] += 1
    out.append(f'- 誤概念 {len(K["misconceptions"])}、問題との接続 {sum(len(e["misconceptions"]) for e in L.values())}本、誤概念につながる問題 {sum(1 for e in L.values() if e["misconceptions"])}問')
    area = collections.Counter(m['area'] for m in K['misconceptions'])
    out.append('- 分野ごとの誤概念：' + '、'.join(f'{AREA_NAME[a]} {area.get(a, 0)}' for a in AREA_NAME))
    dm = [d for e in L.values() for d in e['distractors']]
    out.append(f'- 選択肢と誤概念の対応 {len(dm)}（その誤解を表す likely {sum(1 for d in dm if d["certainty"] == "likely")}・その誤解でも選びうる possible {sum(1 for d in dm if d["certainty"] == "possible")}）')
    by = collections.Counter(x.get('by') for e in L.values() for x in e['misconceptions'])
    out.append('- 問題 → 誤概念の由来：' + '、'.join(f'{k} {v}' for k, v in by.most_common()))
    out += ['', '## 能力', '']
    A = {a['id']: a['name'] for a in K['abilities']}
    ab = collections.Counter(x['id'] for e in L.values() for x in e['abilities'])
    out.append('| 能力 | 問題数 |')
    out.append('|---|---|')
    for a, name in A.items():
        out.append(f'| {name} | {ab.get(a, 0)} |')
    out.append('')
    out.append(f'能力の登録 {sum(ab.values())}（1問あたり平均 {sum(ab.values()) / len(L):.1f}）。推定の規則は `tools/estimate_links.py` の `ABILITY_RULES`（出題形式と問題文の言葉）。'
               f'何も当てはまらない問題は「用語・知識の理解」とした（{sum(1 for e in L.values() for x in e["abilities"] if x.get("by") == "fallback")}問）。')
    out += ['', '## 分野ごと', '', '| 分野 | 問題 | 誤概念につながる問題 | 選択肢の対応 |', '|---|---|---|---|']
    for f in ['SOL', 'GEO', 'ATM', 'AST']:
        ps = [pid for pid in L if field.get(pid) == f]
        out.append(f'| {FN[f]} | {len(ps)} | {sum(1 for p in ps if L[p]["misconceptions"])} | {sum(len(L[p]["distractors"]) for p in ps)} |')
    out.append('')
    (ROOT / 'docs' / 'problem-links-status.md').write_text('\n'.join(out), encoding='utf-8')
    print('docs/problem-links-status.md を書き出しました')


if __name__ == '__main__':
    main()
