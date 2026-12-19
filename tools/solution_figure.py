#!/usr/bin/env python3
"""解説の途中に図を入れる（解説の文章は1字も変えない）。

    python3 tools/solution_figure.py <問題ID> --ref a-graph --at '\\textbf{(3)}' --caption '解答図：…'
        解説の text を「--at の文字列が始まる位置」で2つに分け、その間に図ブロックを入れる。
        図は problem.json の figures に role: answer で登録する（alt は作図仕様 <ref>.fig.json の alt）。
        SVG は node tools/geofig.mjs で作る（このスクリプトは作らない）。
    python3 tools/solution_figure.py <問題ID> --ref a-graph --end   解説の最後に図を置く（分けない）
    --check  書きかえずに、分ける位置が規則にかなうかだけ調べる

分けてよい位置（docs/design-solution-figures.md の 8.5。tests/solution_text.test.py も同じ規則で検査する）
  ・空行（\\n\\n）の直後
  ・改行の直後で、次が小問の見出し（\\textbf{(n)}・(n)）で始まるところ
  ・文末（。・．）の直後で、次が小問の見出しで始まるところ
  ・数式（$…$・\\[…\\]）や \\begin…\\end の中では分けない
区切りの文字は前の text の末尾に残すので、text をつなぐと分ける前の解説と同じになる。
"""
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT  # noqa: E402

HEAD = re.compile(r'^(\\textbf\{\s*\(\d+[a-z]?\)\s*\}|\(\d+[a-z]?\)|（\d+）)')


def in_math(t, i):
    """t[:i] の終わりが数式・環境の中か"""
    s = re.sub(r'\\\$', '', t[:i])
    if s.count('$') % 2:
        return True
    if s.count('\\[') != s.count('\\]'):
        return True
    return len(re.findall(r'\\begin\{', s)) != len(re.findall(r'\\end\{', s))


def split_ok(t, i):
    """t を位置 i で分けてよいか。理由（だめなとき）を返す。よければ ''"""
    if i <= 0 or i >= len(t):
        return '先頭・末尾では分けない（--end を使う）'
    if in_math(t, i):
        return '数式・環境の中では分けない'
    before, after = t[:i], t[i:]
    if before.endswith('\n\n'):
        return ''
    if HEAD.match(after) and (before.endswith('\n') or before.rstrip(' \u3000').endswith(('。', '．'))):
        return ''
    return '空行の直後か、小問の見出しの直前（改行・文末のあと）でしか分けない'


def find_problem(pid):
    hit = list(CONTENT.glob(f'problems/*/{pid}/problem.json'))
    if not hit:
        raise SystemExit(f'{pid} がありません')
    return hit[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pid')
    ap.add_argument('--ref', required=True)
    ap.add_argument('--at')
    ap.add_argument('--end', action='store_true')
    ap.add_argument('--caption', default='')
    ap.add_argument('--placement', default='block', choices=['block', 'float-right', 'side-by-side'])
    ap.add_argument('--kind', default='graph')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    path = find_problem(a.pid)
    p = json.loads(path.read_text(encoding='utf-8'))
    if not re.fullmatch(r'a-[a-z0-9-]+', a.ref):
        raise SystemExit('解説の図の ID は a- で始める（例 a-graph）')
    spec = path.with_name(f'{a.ref}.fig.json')
    if not spec.exists():
        raise SystemExit(f'作図仕様 {spec.name} がありません')
    alt = json.loads(spec.read_text(encoding='utf-8')).get('alt')
    if not alt:
        raise SystemExit(f'{spec.name} に alt（読み上げの説明）がありません')
    sol = p['solutions'][0]
    blocks = sol['blocks']
    if any(b.get('type') == 'figure' and b.get('ref') == a.ref for b in blocks):
        print(f'{a.pid}：{a.ref} はもう解説に入っています')
        return
    fig = {'type': 'figure', 'ref': a.ref, **({'placement': a.placement} if a.placement != 'block' else {})}
    if a.end:
        new = blocks + [fig]
    else:
        if not a.at:
            raise SystemExit('--at か --end を指定してください')
        hits = [(k, b['tex'].find(a.at)) for k, b in enumerate(blocks) if b.get('type') == 'text' and a.at in b['tex']]
        if len(hits) != 1 or blocks[hits[0][0]]['tex'].count(a.at) != 1:
            raise SystemExit(f'--at の文字列は解説の中にちょうど1回だけ出るようにしてください（{sum(b.get("tex", "").count(a.at) for b in blocks)} 回）')
        k, i = hits[0]
        t = blocks[k]['tex']
        why = split_ok(t, i)
        if why:
            raise SystemExit(f'{a.pid}：ここでは分けられません（{why}）：…{t[max(0, i - 20):i]}｜{t[i:i + 20]}…')
        new = blocks[:k] + [{'type': 'text', 'tex': t[:i]}, fig, {'type': 'text', 'tex': t[i:]}] + blocks[k + 1:]
    before = ''.join(b['tex'] for b in blocks if b.get('type') == 'text')
    after = ''.join(b['tex'] for b in new if b.get('type') == 'text')
    assert before == after, '分けたあとの文章が元と違います'
    if a.check:
        print(f'{a.pid}：分けられます')
        return
    sol['blocks'] = new
    if not any(f['id'] == a.ref for f in p['figures']):
        p['figures'].append({'id': a.ref, 'role': 'answer', 'kind': a.kind, 'format': 'svg', 'src': f'{a.ref}.svg', 'alt': alt, 'caption': a.caption})
    path.write_text(json.dumps(p, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'{a.pid}：解説に {a.ref} を入れました（text {len([b for b in new if b["type"] == "text"])} 個・図 {len([b for b in new if b["type"] == "figure"])} 個）')


if __name__ == '__main__':
    main()
