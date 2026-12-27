#!/usr/bin/env python3
"""問題と知識の対応表 content/problem_links.json を作る・更新する（自動推定）。

    python3 tools/estimate_links.py            更新して書き出す
    python3 tools/estimate_links.py --check    書き出さず、いまのファイルが最新の推定と一致するか調べる（一致しなければ終了コード 1）

問題ごとに、主概念・副概念・本文に出てくるだけの概念・法則・用語・誤概念・能力・探究・計算・選択肢と誤概念の対応を持つ。
問題データ（problem.json）は読むだけで書きかえない。難易度・出題形式は problem.json にあるので、ここには写さない。
前提知識は主概念の requires から画面で作るので、ここには写さない。

状態（st）：
  unreviewed  未確認（人が足したが、まだ確かめていない）
  auto        自動推定（このツールが作った。人は確かめていない）
  human       人間確認済み
  needs-fix   修正が必要（人が確かめて、誤りと判断した）
  weak        関連性が低い（人が確かめて、つながりが弱いと判断した）
  candidate   AI 確認候補（AI が問題・解答・解説を読んで提案した。人は確かめていない。tools/ai_link_review.py が書く）
              drop: true がついたものは AI の削除候補（人が判断するまで学習者向けのデータでは使わない）
概念の役割（role）：main 主概念（primary）・sub 関連（related）・mention 本文に出てくるだけ・
  prerequisite 前提（解答に必要な前提の概念）・extension 発展。推定が作るのは main・sub・mention だけ。
自動推定（auto）の項目だけを作り直す。auto 以外（人が確かめたもの・人が足したもの）は消さずに残し、
同じ相手の auto の項目は作らない。選択肢と誤概念の対応（distractors）は推定では作らないので、そのまま残す。
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, load_geo, load_knowledge, load_problems, read  # noqa: E402

OUT = CONTENT / 'problem_links.json'
STATES = ('unreviewed', 'auto', 'human', 'needs-fix', 'weak', 'candidate')
LISTS = ('concepts', 'laws', 'terms', 'misconceptions', 'abilities', 'labs', 'calcs')


def plain(s):
    s = re.sub(r'\$[^$]*\$|\\\[.*?\\\]', ' ', s or '', flags=re.S)
    s = re.sub(r'\\[a-zA-Z]+\*?(\[[^\]]*\])?', ' ', s)
    return re.sub(r'[{}]', ' ', s)


def texts(p):
    st = []
    for b in p['statement']['blocks']:
        if b['type'] == 'text':
            st.append(b['tex'])
        elif b['type'] == 'parts':
            st += [it['tex'] for it in b['items']]
    ans = [x.get('tex', '') for x in p['answer']['parts']] + [x.get('grading', '') for x in p['answer']['parts'] if isinstance(x.get('grading'), str)]
    sol = []
    for s in p.get('solutions', []):
        for b in s.get('blocks', []):
            if b.get('type') == 'text':
                sol.append(b['tex'])
    return plain(' '.join(st)), plain(' '.join(ans)), plain(' '.join(sol))


def lab_id(lab, lab_ids):
    """problem.json の lab（{page, key}）→ labs.json の ID。用語・法則のページは探究ではないので None"""
    if not lab:
        return None
    page, key = lab.get('page'), lab.get('key') or ''
    if page in ('phenomena', 'sky'):
        cand = f'{page}/{key}'
    elif page == 'identify':
        cand = f'identify/{key.split(":")[0]}'
    elif page == 'strata':
        cand = 'strata/columns' if key == 'columns' else 'strata'
    else:
        return None
    return cand if cand in lab_ids else None


# 出題能力の推定：出題形式と、問題文の言葉から
ABILITY_RULES = [
    ('knowledge', lambda p, s, a: bool({'qa', 'term'} & set(p['format'])) or (bool(re.search(r'語(句|を答え)|名称|何というか|用語', s)))),
    ('explain', lambda p, s, a: 'written' in p['format'] or bool(re.search(r'説明せよ|述べよ|理由を', s))),
    ('figure', lambda p, s, a: 'figure' in p['format'] or bool(re.search(r'断面図|天気図|地形図|柱状図|地質図|図(は|の|から|を|で|に)|(次|下|上|右|左|この)の?表|表\s*\d|表のとおり|array', s))),
    ('graph', lambda p, s, a: bool(re.search(r'グラフ|走時曲線|HR\s*図|曲線|縦軸|横軸', s))),
    ('calc', lambda p, s, a: 'calc' in p['format'] or bool(re.search(r'有効数字|求めよ|計算', s))),
    ('causal', lambda p, s, a: bool(re.search(r'なぜ|原因|理由|しくみ|のはなぜ', s))),
    ('predict', lambda p, s, a: bool(re.search(r'どうなる|変化する|変わる|としたら|と仮定|もし|予想', s))),
    ('infer', lambda p, s, a: bool(re.search(r'観測|測定|データ|推定|推定せよ|読み取', s))),
    ('integrate', lambda p, s, a: len(p['concepts']) >= 3),
    ('apply', lambda p, s, a: p['level'] >= 3 and ('written' in p['format'] or bool(re.search(r'考察|検討|説明せよ', s)))),
]


def estimate(p, K, G, lab_ids, calc_by_id, concept_by_id, term_names):
    s_txt, a_txt, sol_txt = texts(p)
    allt = ' '.join([s_txt, a_txt, sol_txt, p.get('topic', '')])
    out = {k: [] for k in LISTS}
    for i, c in enumerate(p['concepts']):
        out['concepts'].append({'id': c, 'role': 'main' if i == 0 else 'sub', 'st': 'auto', 'by': 'problem.json'})
    # 本文に名前（別名）が出てくるだけの概念：主・副とは区別して「言及」として持つ
    for c in K['concepts']:
        if c['id'] in p['concepts']:
            continue
        names = [n for n in [c['name']] + c.get('aka', []) if len(n) >= 3]
        if any(n in s_txt for n in names):
            out['concepts'].append({'id': c['id'], 'role': 'mention', 'st': 'auto', 'by': 'text'})
    for l in p['laws']:
        out['laws'].append({'id': l, 'st': 'auto', 'by': 'problem.json'})
    # 用語：問題の概念の用語のうち、問題文・答え・解説に出てくるもの（最大 8）。探究のリンクが用語ならそれも
    seen = set()
    lab = p.get('lab') or {}
    if lab.get('page') == 'terms' and lab.get('key'):
        out['terms'].append({'id': lab['key'], 'st': 'auto', 'by': 'problem.json'})
        seen.add(lab['key'])
    cand = [t for c in p['concepts'] for t in concept_by_id.get(c, {}).get('terms', [])]
    for t in cand:
        if t in seen:
            continue
        if any(n in allt for n in term_names.get(t, [])):
            out['terms'].append({'id': t, 'st': 'auto', 'by': 'text'})
            seen.add(t)
        if len(out['terms']) >= 8:
            break
    for m in p['misconceptions']:
        out['misconceptions'].append({'id': m, 'st': 'auto', 'by': 'problem.json'})
    for m in K['misconceptions']:
        if p['id'] in m['remedy'] and m['id'] not in p['misconceptions']:
            out['misconceptions'].append({'id': m['id'], 'st': 'auto', 'by': 'remedy'})
    for aid, rule in ABILITY_RULES:
        if rule(p, s_txt, a_txt):
            out['abilities'].append({'id': aid, 'st': 'auto', 'by': 'rule'})
    if not out['abilities']:   # 何も当てはまらない短い問題（多くは選択・順序）は、知識の理解とみなす
        out['abilities'].append({'id': 'knowledge', 'st': 'auto', 'by': 'fallback'})
    li = lab_id(p.get('lab'), lab_ids)
    if li:
        out['labs'].append({'id': li, 'st': 'auto', 'by': 'problem.json'})
    if 'calc' in p['format']:
        for c in p['concepts']:
            for k in concept_by_id.get(c, {}).get('calcs', []):
                cd = calc_by_id[k]
                if (set(cd['laws']) & set(p['laws'])) or c == p['concepts'][0]:
                    if k not in [x['id'] for x in out['calcs']]:
                        out['calcs'].append({'id': k, 'st': 'auto', 'by': 'concept'})
        out['calcs'] = out['calcs'][:2]
    return out


def merge(old, new):
    """auto 以外（人が確かめた・人が足した）を残し、その相手の auto は作らない"""
    res = {}
    for k in LISTS:
        keep = [x for x in (old or {}).get(k, []) if x.get('st') != 'auto']
        kept_ids = {x['id'] for x in keep}
        auto = [dict(x) for x in new[k] if x['id'] not in kept_ids]
        if k == 'concepts' and any(x['role'] == 'main' and x['st'] not in ('needs-fix', 'weak') and not x.get('drop') for x in keep):
            for x in auto:   # 人が主概念を決めたときは、推定の主概念は副概念にする
                if x['role'] == 'main':
                    x['role'] = 'sub'
        res[k] = keep + auto
    res['distractors'] = (old or {}).get('distractors', [])
    if (old or {}).get('ai'):
        res['ai'] = old['ai']   # AI の確認候補の記録（tools/ai_link_review.py）は残す
    if (old or {}).get('verdict'):
        res['verdict'] = old['verdict']   # 人の判定（確認画面）は残す
    # 選択肢から結びついた誤概念も、問題の誤概念に入れる（自動推定）
    have = {x['id'] for x in res['misconceptions']}
    for d in res['distractors']:
        if d['mc'] not in have and d.get('st') not in ('needs-fix', 'weak') and not d.get('drop'):
            res['misconceptions'].append({'id': d['mc'], 'st': 'auto', 'by': 'distractor'})
            have.add(d['mc'])
    return res


def build(old=None):
    """old：今の対応（省略すると content/problem_links.json を読む）"""
    K = load_knowledge()
    G = load_geo()
    probs = load_problems()
    lab_ids = {x['id'] for x in K['labs']}
    calc_by_id = {x['id']: x for x in K['calcs']}
    concept_by_id = {c['id']: c for c in K['concepts']}
    term_names = {t['id']: [n for n in [t['name']] + t.get('aka', []) if len(n) >= 2] for t in G['terms']['terms']}
    if old is None:
        old = read(OUT)['problems'] if OUT.exists() else {}
    out = {}
    for _, p in probs:
        out[p['id']] = merge(old.get(p['id']), estimate(p, K, G, lab_ids, calc_by_id, concept_by_id, term_names))
    return {'schema': 'gaia.problem-links/1',
            'note': '問題と知識の対応。st：unreviewed 未確認／auto 自動推定／human 人間確認済み／needs-fix 修正が必要／weak 関連性が低い／candidate AI 確認候補（drop は AI の削除候補）。'
                    'role：main 主概念／sub 関連／mention 本文に出てくるだけ／prerequisite 前提／extension 発展。'
                    'auto は tools/estimate_links.py が作り直す。AI の確認候補は tools/ai_link_review.py、人が確かめた結果は tools/apply_review.py で反映する',
            'problems': out}


def dump(obj):
    # 1問1行（差分が読みやすいように）
    lines = ['{', f' "schema": {json.dumps(obj["schema"])},', f' "note": {json.dumps(obj["note"], ensure_ascii=False)},', ' "problems": {']
    items = list(obj['problems'].items())
    for i, (k, v) in enumerate(items):
        lines.append(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(",", ":"))}' + (',' if i < len(items) - 1 else ''))
    lines += [' }', '}', '']
    return '\n'.join(lines)


def main():
    text = dump(build())
    if '--check' in sys.argv:
        cur = OUT.read_text(encoding='utf-8') if OUT.exists() else ''
        if cur != text:
            print('content/problem_links.json が最新の推定と一致しません → python3 tools/estimate_links.py を実行してください')
            sys.exit(1)
        print('content/problem_links.json は最新です')
        return
    OUT.write_text(text, encoding='utf-8')
    P = json.loads(text)['problems']
    cnt = {k: sum(len(v[k]) for v in P.values()) for k in LISTS}
    print(f'{len(P)}問の対応を書き出しました：' + '・'.join(f'{k} {n}' for k, n in cnt.items()) + f'・選択肢 {sum(len(v["distractors"]) for v in P.values())}')


if __name__ == '__main__':
    main()
