#!/usr/bin/env python3
"""品質監査（tools/audit_problems.py）が、わざと壊したデータの誤りを見つけ、壊していない問題には出さないことを確かめる。"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import audit_problems as AP  # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        fails += 1


def kinds(A, pid):
    return {k for k, _ in A['problems'].get(pid, [])}


with tempfile.TemporaryDirectory() as tmp:
    C = Path(tmp) / 'content'
    shutil.copytree(ROOT / 'content', C)
    base = AP.audit(C)
    ok(set(base['checks']) == set(AP.CHECKS), '点検の種類の一覧が出る')
    ok(all(k in AP.CHECKS for v in base['problems'].values() for k, _ in v), '指摘はすべて定義済みの点検のどれか')
    ok('fig-dark' not in {k for v in base['problems'].values() for k, _ in v}, '現在の図にダークモードで見えなくなる色はない')

    # 1) 図の記号：本文が「図の地点 Q」と指すのに図に Q がない
    pdir = next(d for d, p in AP.load_problems(C) if p['id'] == 'SOL-VOL-022')
    pj = pdir / 'problem.json'
    p = json.loads(pj.read_text(encoding='utf-8'))
    p['statement']['blocks'][0]['tex'] += '図の地点 Q で観察した．'
    # 2) 解答の数値：解説にない数値
    p['answer']['parts'][0]['tex'] = p['answer']['parts'][0].get('tex', '') + '（約 $987.6\\,\\mathrm{m}$）'
    pj.write_text(json.dumps(p, ensure_ascii=False), encoding='utf-8')
    # 3) 図の色：currentColor の図に暗い色の線
    svg = pdir / 'q-fig.svg'
    s = svg.read_text(encoding='utf-8')
    svg.write_text(s.replace('</svg>', '<line x1="0" y1="0" x2="10" y2="10" stroke="#111111"/></svg>'), encoding='utf-8')
    # 4) 誤概念・能力：関係のない誤概念と「数値計算」を足す
    L = json.loads((C / 'problem_links.json').read_text(encoding='utf-8'))
    e = L['problems']['SOL-VOL-022']
    e['misconceptions'].append({'id': 'MC-LIGHTYEAR-TIME', 'st': 'auto', 'by': 'test'})
    e['abilities'].append({'id': 'graph', 'st': 'auto', 'by': 'test'})
    # 人間確認済みの対応は指摘しない
    e2 = L['problems']['SOL-VOL-006']
    for x in e2['misconceptions']:
        x['st'] = 'human'
    (C / 'problem_links.json').write_text(json.dumps(L, ensure_ascii=False), encoding='utf-8')

    A = AP.audit(C)
    k = kinds(A, 'SOL-VOL-022')
    msgs = ' '.join(m for _, m in A['problems'].get('SOL-VOL-022', []))
    ok('fig-label' in k and 'Q' in msgs, '本文が指す記号が図にないと fig-label')
    ok('ans-num' in k and '987.6' in msgs, '解答の数値が解説にないと ans-num')
    ok('fig-dark' in k, 'currentColor の図に暗い色を直接書くと fig-dark')
    ok('mc-concept' in k, '問題の概念と関係のない誤概念は mc-concept')
    ok('mc-concept' not in kinds(A, 'SOL-VOL-006'), '人間確認済みの誤概念は指摘しない')
    others = {pid: v for pid, v in A['problems'].items() if pid not in ('SOL-VOL-022', 'SOL-VOL-006')}
    ok(others == {pid: v for pid, v in base['problems'].items() if pid not in ('SOL-VOL-022', 'SOL-VOL-006')}, '壊していない問題の指摘は変わらない')

    # 白い下地・黒い文字は style.css が置きかえるので fig-dark にしない
    svg.write_text(s.replace('</svg>', '<rect width="5" height="5" fill="white"/><text fill="black">Z</text></svg>'), encoding='utf-8')
    ok('fig-dark' not in kinds(AP.audit(C), 'SOL-VOL-022'), '白の下地と黒の文字（CSS が背景色・文字色に置きかえる）は指摘しない')

print('失敗 %d' % fails if fails else 'すべて成功')
sys.exit(1 if fails else 0)
