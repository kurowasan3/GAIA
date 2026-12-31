#!/usr/bin/env python3
"""問題・図・知識の対応の品質監査（機械的な点検）。

    python3 tools/audit_problems.py          # content/audit.json と docs/quality-audit.md を書き出す
    python3 tools/audit_problems.py --check  # 書き出し済みのものが最新か確かめる（テスト用）

ここで出すのは「人が確かめるべき候補」だけで、正誤の判定ではない。
問題の本文・解答・解説・図、問題と知識の対応（problem_links.json）の状態は一切変えない。
指摘は確認画面（#review）の「監査の指摘あり」で1問ずつ見られる。直すかどうかは人が決める。

点検の種類（level：check＝人が見るべき候補、info＝表記の揺れなど誤りでないことが多いもの）
  fig-label   本文が「図の X」と指す記号が、図の中の文字に見つからない
  fig-label-weak  本文の記号（A, B, P など）が図の文字に見つからない（図に描かない記号も多いので info）
  fig-dark    文字色が currentColor の図で、背景と見分けにくい色を直接指定している（ダークモードで読めなくなる）
  ans-num     解答の数値が解説にも本文にも出てこない（±2% で比べる。表記の違いでも出るので info）
  concept-main  主概念の語が本文・解答に1度も出ず、同じ分野の別の概念の語が多く出る（自動推定の主概念だけ。AI 確認候補・人間確認済みは対象外）
  mc-concept  結びつけた誤概念の概念が、問題の概念（前提・発展・言及もふくむ）に1つも入っていない（自動推定の対応だけ）
  ab-calc     能力「数値計算」なのに、解答に数値がない
  ab-figure   能力「図表・地図の読解」なのに、図も「図・表・地図」の語もない
  ab-graph    能力「グラフの読解」なのに、図も「グラフ」の語もない
"""
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, load_geo, load_knowledge, load_problems  # noqa: E402

CHECKS = {
    'fig-label': ('check', '図の記号', '本文が「図の X」と指す記号が、図の中の文字に見つからない'),
    'fig-label-weak': ('info', '図の記号（弱）', '本文の記号が図の文字に見つからない（図に描かない記号も多い）'),
    'fig-dark': ('check', '図の色', '背景と見分けにくい色を直接指定している（ダークモード）'),
    'ans-num': ('info', '解答の数値', '解答の数値が解説・本文に見つからない（±2%で比較）'),
    'concept-main': ('check', '主概念', '主概念の語が本文・解答に出ず、別の概念の語が多く出る'),
    'mc-concept': ('check', '誤概念', '誤概念の概念が問題の概念に入っていない'),
    'ab-calc': ('check', '能力（計算）', '「数値計算」なのに解答に数値がない'),
    'ab-figure': ('check', '能力（図表）', '「図表・地図の読解」なのに図も図表の語もない'),
    'ab-graph': ('check', '能力（グラフ）', '「グラフの読解」なのに図もグラフの語もない'),
}

LABEL_STRONG = re.compile(r'図(?:\s*\d)?(?:の|中の|に示す|に示した|で示す)[^。．\n]{0,12}?(?:\$\\mathrm\{([A-Z])\}\$|(?<![\$A-Za-z\\{_])([A-Z]))(?![A-Za-z])(?!\s*波)(?=[\s，、・〜とのはがをでにへ）)]|$)')
LABEL_ANY = re.compile(r'(?<![A-Za-z\\{])([A-Z])(?:\s*[，、・〜]\s*[A-Z])*(?=\s*(?:地点|観測点|層|点|星|岩|断層|線|曲線|領域|付近))')
UNIT_LIKE = set('KMNWVJTSEN')  # 単位・方位に使う1文字は記号と見なさない


def svg_text(path):
    s = path.read_text(encoding='utf-8')
    t = ' '.join(re.sub(r'<[^>]+>', '', x) for x in re.findall(r'<text[^>]*>(.*?)</text>', s, flags=re.S))
    return unicodedata.normalize('NFKC', t)   # 𝑇ₛ のような数式用の文字も T として比べる


def svg_tokens(t):
    return set(re.findall(r'(?<![A-Za-z])([A-Z])(?![a-z])', t))


def lum(h):
    h = h.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    f = lambda c: c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4  # noqa: E731
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


DARK_BG = lum('#16171b')
NAMED = {'black': '#000000', 'white': '#ffffff'}
HALO = {'#fff', '#ffffff', 'white'}   # style.css が背景色に置きかえる白（--fig-halo）
INK = {'#000', '#000000', 'black'}    # style.css が文字色（currentColor）に置きかえる黒


def dark_issues(path):
    """currentColor の図だけを見る（使っていない図は白い紙の上に描くので色はそのまま見える）"""
    s = path.read_text(encoding='utf-8')
    if 'currentColor' not in s:
        return []
    s = re.sub(r'<(mask|clipPath|filter)\b.*?</\1>', '', s, flags=re.S)
    out = []
    for m in re.finditer(r'<(\w+)\b[^>]*?\b(fill|stroke)="([^"]+)"[^>]*>', s):
        raw = m.group(3).strip().lower()
        c = NAMED.get(raw, raw)
        if not re.fullmatch(r'#[0-9a-f]{3}|#[0-9a-f]{6}', c) or raw in HALO or raw in INK:
            continue
        op = re.search(r'\b(?:fill-|stroke-)?opacity="([\d.]+)"', m.group(0))
        if op and float(op.group(1)) < 0.35:
            continue
        L = lum(c)
        if (max(L, DARK_BG) + 0.05) / (min(L, DARK_BG) + 0.05) < 1.6:   # 暗い背景の上で見えない
            out.append(f'{m.group(1)} の {m.group(2)}="{m.group(3)}"')
    return sorted(set(out))


def norm_num(s):
    s = s.replace('\\,', '').replace('\\ ', '').replace('\\!', '').replace('{,}', '').replace('−', '-').replace('－', '-')
    s = re.sub(r'(\d)\s*(?:\\times|×)\s*10\^?\{?(-?\d+)\}?', r'\1e\2', s)
    s = re.sub(r'(\d)\s*万', r'\1e4', s)
    s = re.sub(r'(\d)\s*億', r'\1e8', s)
    return s


def nums(s):
    out = []
    for x in re.findall(r'-?\d+(?:\.\d+)?(?:e-?\d+)?', norm_num(s)):
        try:
            out.append(float(x))
        except ValueError:
            pass
    return out


def text_of(blocks):
    out = []
    for b in blocks:
        if b.get('type') == 'text':
            out.append(b['tex'])
        elif b.get('type') == 'parts':
            out += [it['tex'] for it in b['items']]
    return ' '.join(out)


def audit(content=CONTENT):
    K = load_knowledge(content)
    L = K['links']
    T = {t['id']: t for t in load_geo(content)['terms']['terms']}
    CB = {c['id']: c for c in K['concepts']}
    MC = {m['id']: m for m in K['misconceptions']}
    words = {}
    for c in K['concepts']:
        ws = [(c['name'], 3)] + [(a, 3) for a in c.get('aka', [])]
        ws += [(n, 1) for t in c.get('terms', []) if t in T for n in [T[t]['name']] + T[t].get('aka', [])]
        words[c['id']] = [(w, s) for w, s in ws if len(w) >= 2]
    flags = defaultdict(list)
    for d, p in load_problems(content):
        pid = p['id']
        st = text_of(p['statement']['blocks'])
        ans = ' '.join(x.get('tex', '') for x in p['answer']['parts'])
        sol = ' '.join(text_of(s['blocks']) for s in p.get('solutions', []))
        cur = [f for f in p['figures'] if 'supersededBy' not in f]   # 前の図（置換済み）は点検しない（設計 12 章）
        qfigs = [f for f in cur if f['role'] == 'question' and f['src'].endswith('.svg')]
        # 図の記号
        if qfigs:
            stl = re.sub(r'_\{?\\(?:mathrm|text)\{[^}]*\}\}?|_\{[^}]*\}|_[A-Za-z0-9]', '', st)   # 添字は記号ではない
            stl = re.sub(r'X\s*線|[PS]\s*波', '', stl)   # X 線・P 波・S 波は記号ではない
            toks = set().union(*(svg_tokens(svg_text(d / f['src'])) for f in qfigs))
            other = set(re.findall(r'別の[^。．，、]{0,15}?([A-Z])(?![A-Za-z])', stl))   # 「別の沈み込み帯 W」のように図の外の例として出す記号
            strong = sorted({a or b for a, b in LABEL_STRONG.findall(stl)} - toks - other)
            if strong:
                flags[pid].append(['fig-label', '図に見つからない記号：' + '・'.join(strong)])
            weak = set()
            for m in LABEL_ANY.finditer(stl):
                weak |= set(re.findall(r'[A-Z]', m.group(0)))
            weak = sorted(weak - toks - set(strong) - UNIT_LIKE)
            if weak:
                flags[pid].append(['fig-label-weak', '図の文字にない記号：' + '・'.join(weak)])
        for f in cur:
            if f['src'].endswith('.svg'):
                iss = dark_issues(d / f['src'])
                if iss:
                    flags[pid].append(['fig-dark', f"{f['src']}：" + '，'.join(iss[:3])])
        # 解答の数値
        S = nums(sol) + nums(st)
        for part in p['answer']['parts']:
            A = [x for x in nums(part.get('tex', '')) if not (x.is_integer() and abs(x) < 10)]
            miss = [x for x in A if not any(abs(abs(x) - abs(y)) <= 0.02 * abs(x) for y in S)]
            if miss:
                lab = '' if part['id'] == 'main' else f"({part['id']}) "
                flags[pid].append(['ans-num', lab + '解説に見つからない数値：' + '，'.join(f'{v:g}' for v in miss[:4])])
        e = L.get(pid)
        if not e:
            continue
        # 主概念
        mains = [x for x in e['concepts'] if x.get('role') == 'main' and not x.get('drop')]
        if mains and mains[0]['st'] == 'auto':   # 人や AI が確かめたもの（human・candidate）は対象外
            head = p.get('topic', '') + ' ' + ' '.join(p.get('tags', [])) + ' ' + (p.get('idea') or {}).get('tex', '')
            body = st + ' ' + ans
            ev = {cid: sum(s * (3 * head.count(w) + body.count(w)) for w, s in ws)
                  for cid, ws in words.items() if CB[cid]['field'] == p['field']}
            m = mains[0]['id']
            if ev:
                best = max(ev, key=lambda c: (ev[c], c))
                if best != m and ev.get(m, 0) == 0 and ev[best] >= 20:
                    flags[pid].append(['concept-main', f"主概念「{CB[m]['name']}」の語が出ない。候補：「{CB[best]['name']}」"])
        # 誤概念
        pc = {x['id'] for x in e['concepts'] if not x.get('drop')}   # 前提・発展・言及もふくむ
        for x in e['misconceptions']:
            mc = MC.get(x['id'])
            if mc and x['st'] == 'auto' and mc.get('concepts') and not (set(mc['concepts']) & pc):
                flags[pid].append(['mc-concept', f"「{mc['wrong']}」の概念（{'・'.join(CB[c]['name'] for c in mc['concepts'] if c in CB)}）が問題にない"])
        # 能力
        ab = {x['id'] for x in e['abilities'] if x['st'] == 'auto'}
        has_fig = bool(p['figures']) or any(b.get('type') == 'table' for b in p['statement']['blocks'])
        if 'calc' in ab and not re.search(r'\d', ans):
            flags[pid].append(['ab-calc', '解答に数値がない'])
        if 'figure' in ab and not has_fig and not re.search(r'図|表|地図|地形図', st):
            flags[pid].append(['ab-figure', '図も図表の語もない'])
        if 'graph' in ab and not has_fig and 'グラフ' not in st:
            flags[pid].append(['ab-graph', '図もグラフの語もない'])
    return {'schema': 'gaia.audit/1',
            'note': 'tools/audit_problems.py が content/ から機械的に作る。人が確かめるべき候補であって、正誤の判定ではない。手で書きかえない',
            'checks': {k: {'level': v[0], 'name': v[1], 'desc': v[2]} for k, v in CHECKS.items()},
            'problems': {k: flags[k] for k in sorted(flags)}}


def dump(A):
    lines = ['{', f' "schema": {json.dumps(A["schema"])},', f' "note": {json.dumps(A["note"], ensure_ascii=False)},',
             f' "checks": {json.dumps(A["checks"], ensure_ascii=False)},', ' "problems": {']
    items = list(A['problems'].items())
    for i, (k, v) in enumerate(items):
        lines.append(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' + (',' if i < len(items) - 1 else ''))
    lines += [' }', '}', '']
    return '\n'.join(lines)


def report(A, n_problems):
    cnt = Counter(f[0] for v in A['problems'].values() for f in v)
    per = Counter()
    for v in A['problems'].values():
        for k in {f[0] for f in v}:
            per[k] += 1
    checks = A['checks']
    n_check = sum(1 for v in A['problems'].values() if any(checks[f[0]]['level'] == 'check' for f in v))
    out = ['# 品質監査（機械的な点検）', '',
           '`python3 tools/audit_problems.py` が content/ から作る。表の数はすべてそのとき数えたもの。手で書きかえない。', '',
           'ここに出るのは**人が確かめるべき候補**で、誤りと決まったものではない。問題の本文・解答・解説・図と、',
           '問題と知識の対応の状態（自動推定／人間確認済みなど）はこの点検では変えない。',
           '確認画面（設定 → 問題と知識の対応の確認、`#review`）で「監査の指摘あり」を選ぶと1問ずつ見られる。', '',
           f'全 {n_problems}問のうち、指摘（check）のある問題 **{n_check}問**、info だけの問題を含めると {len(A["problems"])}問。', '',
           '| 点検 | 区分 | 内容 | 問題数 | 件数 |', '|---|---|---|---|---|']
    for k, c in checks.items():
        out.append(f"| `{k}` {c['name']} | {c['level']} | {c['desc']} | {per[k]} | {cnt[k]} |")
    out += ['', '## 指摘（check）の一覧', '']
    for pid, v in A['problems'].items():
        cs = [f for f in v if checks[f[0]]['level'] == 'check']
        if cs:
            out.append(f"- **{pid}**：" + '／'.join(f"{checks[k]['name']}：{m}" for k, m in cs))
    return '\n'.join(out) + '\n'


def main():
    A = audit()
    n = len(load_problems())
    text = dump(A)
    path = CONTENT / 'audit.json'
    if '--check' in sys.argv:
        if not path.exists() or path.read_text(encoding='utf-8') != text:
            print('content/audit.json が最新ではありません → python3 tools/audit_problems.py を実行してください')
            sys.exit(1)
        print(f'監査の結果は最新です（指摘のある問題 {len(A["problems"])}問）')
        return
    path.write_text(text, encoding='utf-8')
    (ROOT / 'docs' / 'auto-audit.md').write_text(report(A, n), encoding='utf-8')
    cnt = Counter(f[0] for v in A['problems'].values() for f in v)
    print(f'{n}問を点検：指摘のある問題 {len(A["problems"])}問', dict(cnt))


if __name__ == '__main__':
    main()
