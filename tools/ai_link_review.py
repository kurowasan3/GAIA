#!/usr/bin/env python3
"""AI による確認候補（content/link_review/ai-*.json）を content/problem_links.json に反映する。

    python3 tools/ai_link_review.py            反映して書き出す
    python3 tools/ai_link_review.py --check    書き出さず、反映済みか調べる（違えば終了コード 1）

AI の判断は人間確認済みではない。反映した対応は st: candidate（AI 確認候補）になり、
AI が「要らない」とした既存の主・関連概念や能力は drop: true（削除候補）として残す（消さない）。
削除候補は、人が確認画面（#review）で判断するまで学習者向けのデータ（data/）では使わない。

守ること
・人間確認済み（human）・修正が必要（needs-fix）・関連性が低い（weak）・人が足した未確認（unreviewed）の対応が
  1つでもある種類（概念・能力・誤概念）は、その問題では書きかえない（AI が人の判断を上書きしない）
・problem.json（本文・解答・解説・ID）は読むだけ
・反映したあと、自動推定（tools/estimate_links.py）の作り直しと同じ形にそろえる（--check が両方で通るように）
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, load_problems, read  # noqa: E402
import estimate_links as EL  # noqa: E402

HUMAN = ('human', 'needs-fix', 'weak', 'unreviewed')
ROLE = (('P', 'main'), ('R', 'sub'), ('Q', 'prerequisite'), ('X', 'extension'))


def review_files(content=CONTENT):
    return sorted((Path(content) / 'link_review').glob('ai-*.json'))


def touched_by_human(lst):
    return any(x.get('st') in HUMAN for x in lst)


def apply_concepts(e, dec, rev, log):
    pid = log['pid']
    if touched_by_human(e['concepts']):
        log['skipped'].append((pid, 'concepts'))
        return
    ai = e.setdefault('ai', {'rev': rev})
    ai['rev'] = rev
    if dec.get('hold'):
        ai['concepts'] = {'action': 'hold', 'why': dec['why']}
        return
    main = log['base'].get(pid)   # 比べる相手は自動推定の主概念（problem.json の先頭）。何度反映しても同じ結果になるように
    want, seen = [], set()
    for key, role in ROLE:
        for cid in ([dec[key]] if key == 'P' else dec.get(key, [])):
            if cid not in seen:
                want.append({'id': cid, 'role': role, 'st': 'candidate', 'by': 'ai-review'})
                seen.add(cid)
    rest = []
    for x in e['concepts']:
        if x['id'] in seen:
            continue
        if x['role'] in ('main', 'sub', 'prerequisite', 'extension'):
            rest.append({'id': x['id'], 'role': 'sub', 'st': 'candidate', 'by': 'ai-review', 'drop': True})
        else:
            rest.append(x)   # 本文に出てくるだけ（mention）は自動推定のまま
    e['concepts'] = want + rest
    ai['concepts'] = {'action': 'keep' if main == dec['P'] else 'change', 'why': dec['why']}


def apply_simple(e, lst, sets, why, rev, log, field):
    if touched_by_human(e[lst]):
        log['skipped'].append((log['pid'], lst))
        return
    for xid, act in sets.items():
        hit = [x for x in e[lst] if x['id'] == xid]
        if not hit:
            raise SystemExit(f'{log["pid"]}：{lst} に {xid} がありません')
        for x in hit:
            x['st'] = 'candidate'
            x['by'] = 'ai-review'
            if act == 'drop':
                x['drop'] = True
            else:
                x.pop('drop', None)
    ai = e.setdefault('ai', {'rev': rev})
    ai[field] = why


def apply(links, review, log):
    rev = review['rev']
    for pid, dec in review.get('concepts', {}).items():
        log['pid'] = pid
        apply_concepts(links[pid], dec, rev, log)
    for pid, dec in review.get('abilities', {}).items():
        log['pid'] = pid
        apply_simple(links[pid], 'abilities', dec['set'], dec['why'], rev, log, 'abilities')
    for pid, dec in review.get('misconceptions', {}).items():
        log['pid'] = pid
        e = links[pid]
        apply_simple(e, 'misconceptions', dec['set'], dec['why'], rev, log, 'misconceptions')
        if not touched_by_human(e['concepts']):
            have = {x['id'] for x in e['concepts']}
            for cid in dec.get('prerequisite', []):
                if cid not in have:   # 誤概念の概念を前提として足す（AI 確認候補）
                    e['concepts'].append({'id': cid, 'role': 'prerequisite', 'st': 'candidate', 'by': 'ai-review'})


def build(content=CONTENT):
    links = read(EL.OUT)['problems']
    log = {'skipped': [], 'pid': None, 'base': {p['id']: (p['concepts'] or [None])[0] for _, p in load_problems(content)}}
    for f in review_files(content):
        review = read(f)
        if review.get('schema') != 'gaia.ai-link-review/1':
            raise SystemExit(f'{f.name}：AI の確認候補のファイルではありません')
        missing = [p for s in ('concepts', 'abilities', 'misconceptions') for p in review.get(s, {}) if p not in links]
        if missing:
            raise SystemExit(f'{f.name}：problem_links.json にない問題 {missing[:5]}')
        apply(links, review, log)
    # 自動推定の作り直しと同じ形にそろえる（auto 以外を先に、auto は推定し直したもの）
    return EL.build(old=links), log


def main():
    obj, log = build()
    text = EL.dump(obj)
    if '--check' in sys.argv:
        cur = EL.OUT.read_text(encoding='utf-8') if EL.OUT.exists() else ''
        if cur != text:
            print('AI の確認候補が content/problem_links.json に反映されていません → python3 tools/ai_link_review.py を実行してください')
            sys.exit(1)
        print('AI の確認候補は反映済みです')
        return
    EL.OUT.write_text(text, encoding='utf-8')
    P = obj['problems']
    cand = sum(1 for e in P.values() for k in EL.LISTS for x in e[k] if x['st'] == 'candidate')
    drop = sum(1 for e in P.values() for k in EL.LISTS for x in e[k] if x.get('drop'))
    print(f'AI の確認候補を反映しました：候補 {cand}件（うち削除候補 {drop}件）、AI の記録のある問題 {sum(1 for e in P.values() if e.get("ai"))}問')
    if log['skipped']:
        print('人の判断があるため変えなかったもの：', log['skipped'])


if __name__ == '__main__':
    main()
