#!/usr/bin/env python3
"""正規データ（content/）→ アプリ用データ（data/）

    python3 tools/build_data.py [content フォルダ] [data フォルダ]

書き出すもの
  data/index.json        一覧（単元・問題の要約）。format = "gaia.data/1"
  data/f-<単元ID>.json    本文（問題文・答え・解説の HTML と、図の情報）
  data/knowledge.json    概念・法則・誤概念
  data/lab.json          探究（岩石・化石の識別、恒星・惑星、用語のつながり）と単元の一覧
  data/search.json       検索用の索引
  data/collections.json  問題セット
  data/assets/<問題ID>/  図のファイル（名前に中身のハッシュを付ける＝内容が変わればキャッシュも変わる）

本文の HTML では、図は <figure class="pfig" data-fig="図ID"></figure> の空の枠として置き、
アプリが表示するときに figs の情報で中身を入れる（解答用の図は答え合わせまで入れない）。
quality.status が "published" 以外の問題は出さない。
"""
import hashlib
from datetime import datetime
import json
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, load_geo, load_knowledge, load_problems, read  # noqa: E402
from latex_html import WARN, render  # noqa: E402
import tags as TG  # noqa: E402
import figure_registry as FR  # noqa: E402

FORMAT = 'gaia.data/1'
# 難易度の名前（Lemma に合わせる）。アプリに出すのは、問題が1問以上ある難易度だけ（used_levels）
LEVELS = {0: '基礎', 1: '標準', 2: '入試基礎', 3: '入試標準', 4: '入試発展', 5: '地学探究'}


def esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


def blocks_html(blocks, ctx):
    out = []
    for b in blocks:
        t = b['type']
        if t == 'text':
            out.append(render(b['tex'], ctx))
        elif t == 'figure':
            pl = b.get('placement', 'block')
            out.append(f'<figure class="pfig pl-{pl}" data-fig="{esc(b["ref"])}"></figure>')
        elif t == 'parts':
            items = []
            for it in b['items']:
                figs = ''.join(f'<figure class="pfig" data-fig="{esc(r)}"></figure>' for r in it.get('figures', []))
                items.append(f'<li value="{esc(re.sub(r"[^0-9]", "", it["id"]) or 1)}"><span class="lb">({esc(it["id"])})</span>'
                             f'{render(it["tex"], ctx)}{figs}</li>')
            out.append('<ol>' + ''.join(items) + '</ol>')
    return '<br class="p">'.join(x for x in out if x)


def answer_html(parts, ctx):
    if len(parts) == 1 and parts[0]['id'] == 'main':
        return render(parts[0]['tex'], ctx)
    return '　'.join(f'({p["id"]}) {render(p["tex"], ctx)}' for p in parts)


def grading_spec(parts):
    """小問ごとの入力用の答えを、js/answer.js の書式（1行1小問）にまとめる"""
    lines = []
    for p in parts:
        if 'grading' not in p:
            continue
        lines.append(p['grading'] if p['id'] == 'main' else f'({p["id"]}) {p["grading"]}')
    return '\n'.join(lines) if lines else None


def asset_name(path):
    h = hashlib.sha256(path.read_bytes()).hexdigest()[:8]
    return f'{path.stem}-{h}{path.suffix}'


def plain(tex):
    """検索用の平文：数式と命令を除く"""
    t = re.sub(r'\$[^$]*\$|\\\[.*?\\\]', ' ', str(tex or ''), flags=re.S)
    t = re.sub(r'\\[a-zA-Z]+', ' ', t)
    return re.sub(r'[{}\\&]', ' ', t)


BUILD_REV = 'build-0.5.1'   # v0.5.1：改題した問題に版 ep と公開時刻 rs（content/revisions.json）。v0.4.3：問題の概念（c）を確定した概念に、AI の提案を cc に分けた。v0.4.4：search.json に AI 提案だけの概念名（3番目）


def data_version(content, problem_dirs):
    h = hashlib.sha256()
    h.update(BUILD_REV.encode())   # data/ の作り方を変えたら上げる（同じ content/ でも data/ が変わるので、端末のキャッシュを捨てさせる）
    files = [content / n for n in ('taxonomy.json', 'concepts.json', 'laws.json', 'misconceptions.json', 'tags.json', 'choices.json', 'labs.json', 'calcs.json', 'abilities.json', 'problem_links.json', 'audit.json', 'revisions.json')]
    files += sorted((content / 'geo').rglob('*.json'))
    files += sorted((content / 'collections').glob('*.json')) if (content / 'collections').exists() else []
    files += sorted((content / 'link_review').glob('*.json')) if (content / 'link_review').exists() else []
    for d in problem_dirs:
        files += sorted(p for p in d.iterdir() if p.is_file() and not p.name.endswith('.fig.json'))
    for p in files:
        if p.exists():
            h.update(str(p.relative_to(content)).encode())
            h.update(p.read_bytes())
    return h.hexdigest()[:12]


class BuildError(RuntimeError):
    pass


def build(content=CONTENT, out=ROOT / 'data'):
    content, out = Path(content), Path(out)
    # 図の置換関係・台帳・確認記録を必ず検査し、誤りがあれば data/ に触る前に止める（Phase 1-G。設計 9 章）
    errs = FR.check_all(content)
    if errs:
        raise BuildError('図の置換関係に誤りがあるので、data/ を作りません：\n' + '\n'.join(f'  [{r}] {m}' for r, m in errs[:40]))
    K = load_knowledge(content)
    tax = K['taxonomy']
    probs = load_problems(content)
    version = data_version(content, [d for d, _ in probs])
    field_name = {f['key']: f['name'] for f in tax['fields']}
    field_order = {f['key']: f['order'] for f in tax['fields']}
    units = sorted(tax['units'], key=lambda u: (field_order[u['field']], u['order']))
    tagdict = TG.load(content)
    cmap = TG.canonical_map(tagdict) if tagdict else {}
    concept_name = {c['id']: c['name'] for c in K['concepts']}
    law_name = {x['id']: x['name'] for x in K['laws']}
    unknown = set()

    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob('f-*.json'):
        old.unlink()
    if (out / 'assets').exists():
        shutil.rmtree(out / 'assets')

    index, bodies, search, hidden = [], {}, [], 0
    # 頻出度（1=低 2=中 3=高）：problem.json の frequency。無ければ、主な概念（concepts の先頭）を扱う問題の数から
    #   問題を「主な概念を扱う問題の数」で並べ、上位およそ 3割＝高・下位およそ 2割＝低・残り＝中（問題が増えても割合が変わらないよう順位で決める）
    #   （よく使われる考え方ほど、問題集・入試に繰り返し出る、という近似）
    main_n = {}
    for _, p in probs:
        if p['quality']['status'] == 'published' and p['concepts']:
            main_n[p['concepts'][0]] = main_n.get(p['concepts'][0], 0) + 1
    ranked = sorted(main_n.get(p['concepts'][0], 0) for _, p in probs if p['quality']['status'] == 'published' and p['concepts'])
    hi_n = ranked[int(len(ranked) * 0.7)] if ranked else 1
    lo_n = ranked[int(len(ranked) * 0.2)] if ranked else 0
    def freq(p):
        if p.get('frequency'):
            return p['frequency']
        n = main_n.get(p['concepts'][0], 0) if p['concepts'] else 0
        return 3 if n > hi_n or (n == hi_n and n > lo_n) else 1 if n <= lo_n else 2
    choices = read(content / 'choices.json')['choices'] if (content / 'choices.json').exists() else {}
    links = K.get('links') or {}
    audit = read(content / 'audit.json') if (content / 'audit.json').exists() else {'checks': {}, 'problems': {}}   # tools/audit_problems.py の点検結果
    ok_st = lambda x: x.get('st') not in ('needs-fix', 'weak') and not x.get('drop')   # noqa: E731  修正が必要・関連性が低い・AI の削除候補は使わない

    def concepts_of(p):
        """確定した問題の概念（習得度・知識の地図の「この問題で扱う概念」・今日の演習・類題に使う）。先頭が主概念。
        主概念は、人間確認済み（human）の主概念があればそれ、なければ従来の主概念（problem.json の先頭）。
        AI 確認候補（candidate）は人が確かめるまで入れない（未確認の変更で習得度の集計先を変えない）。
        関連は、従来の概念（problem.json）と人が確かめて足した関連。AI の削除候補・人が「修正が必要」「関連性が低い」としたものは除く
        （ただし主概念は、人が確かめるまで従来のまま）"""
        legacy = p['concepts']
        lk = links.get(p['id'])
        if not lk:
            return legacy
        by_id = {}
        for x in lk['concepts']:
            by_id.setdefault(x['id'], []).append(x)
        human_main = [x['id'] for x in lk['concepts'] if x['role'] == 'main' and x['st'] == 'human']
        main = human_main[0] if human_main else (legacy[0] if legacy else None)
        if main is None:
            return []
        rejected = lambda cid: any(x['st'] in ('needs-fix', 'weak') for x in by_id.get(cid, []))  # noqa: E731
        dropped = lambda cid: any(x.get('drop') for x in by_id.get(cid, []))  # noqa: E731
        subs = [c for c in legacy if c != main and not rejected(c) and not dropped(c)]
        subs += [x['id'] for x in lk['concepts'] if x['role'] == 'sub' and x['st'] == 'human' and x['id'] not in subs and x['id'] != main]
        if human_main and legacy and legacy[0] != main and not rejected(legacy[0]) and legacy[0] not in subs and not dropped(legacy[0]):
            subs.append(legacy[0])   # 人が主概念を変えたとき、従来の主概念は関連に（人が外したときは除く）
        return [main] + subs

    def proposal_of(p):
        """AI 確認候補をふくむ提案の概念（主概念 → 関連）。確定した概念と違うときだけ data/ の cc に入れる（検索・知識の地図の「未確認」表示・確認画面）"""
        lk = links.get(p['id'])
        if not lk:
            return []
        cs = [x['id'] for x in lk['concepts'] if ok_st(x) and x['role'] == 'main'][:1]
        cs += [x['id'] for x in lk['concepts'] if ok_st(x) and x['role'] == 'sub' and x['id'] not in cs]
        return cs
    review_meta = {}
    for f in sorted((content / 'link_review').glob('ai-*.json')) if (content / 'link_review').exists() else []:
        for pid in read(f).get('priority', {}).get('ids', []):
            review_meta[pid] = 1   # 人が最初に確かめる問題（確認画面の「優先確認」）
    # 内容の版の台帳（v0.5.1。tools/check_revisions.py）：本質的に改題した問題に版 ep と時刻 rs（ミリ秒）を付ける。
    #   アプリは ep の版より前の学習記録を「旧版の記録」として残し、習熟度・復習・統計には使わない（js/revisions.js）
    revs = read(content / 'revisions.json').get('problems', {}) if (content / 'revisions.json').exists() else {}
    mc_problems = {}
    for d, p in probs:
        if p['quality']['status'] != 'published':
            hidden += 1
            continue
        ctx = {'id': p['id'], 'unknown': unknown}
        e = {'id': p['id'], 'f': p['unit'], 'lv': p['level'], 'fm': p['format']}
        rv = revs.get(p['id'])
        if rv and rv.get('epoch', 1) > 1:
            e['ep'] = rv['epoch']
            e['rs'] = int(datetime.fromisoformat(rv['since'].replace('Z', '+00:00')).timestamp() * 1000)
        if p.get('minutes'):
            e['t'] = p['minutes']
        if p.get('topic'):
            e['th'] = p['topic']
        if p.get('course'):
            e['co'] = p['course']
        tg = list(dict.fromkeys(TG.to_canonical(t, cmap) for t in p.get('tags', [])))
        if tg:
            e['tg'] = tg
        cs = concepts_of(p)
        if cs:
            e['c'] = cs
        cc = proposal_of(p)
        if cc and cc != cs:
            e['cc'] = cc   # AI 確認候補による提案（未確認。習得度には使わない）
        if p['misconceptions']:
            e['m'] = p['misconceptions']
        if p['laws']:
            e['l'] = p['laws']
        if p.get('lab'):
            e['zk'] = p['lab']['page'] + ('/' + p['lab']['key'] if p['lab'].get('key') else '')
        if p['quality'].get('verified'):
            e['ok'] = 1
        lk = links.get(p['id'])
        if lk:
            ab = [x['id'] for x in lk['abilities'] if ok_st(x)]
            if ab:
                e['ab'] = ab
            if any(x['st'] == 'human' for x in lk['abilities']):
                e['abh'] = 1
            for x in lk['misconceptions']:
                if ok_st(x):
                    mc_problems.setdefault(x['id'], []).append(p['id'])
        v = freq(p)
        if v != 2:
            e['v'] = v
        # 図：ファイルを data/assets/<ID>/ に写し、本文からは ID で引く
        figs = {}
        for fg in p['figures']:
            if 'supersededBy' in fg:
                continue   # 前の図（置換済み）は配布物に入れない。現行図だけ（設計 12 章）
            info = {k: fg[k] for k in ('role', 'kind', 'format', 'alt') if k in fg}
            if fg.get('caption'):
                info['cap'] = render(fg['caption'], ctx)
            if fg.get('width'):
                info['w'] = fg['width']
            if fg.get('src'):
                src = d / fg['src']
                name = asset_name(src)
                dst = out / 'assets' / p['id'] / name
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
                info['src'] = f'data/assets/{p["id"]}/{name}'
            figs[fg['id']] = info
        sol = p['solutions'][0]
        b = {'q': blocks_html(p['statement']['blocks'], ctx),
             'a': answer_html(p['answer']['parts'], ctx),
             's': blocks_html(sol['blocks'], ctx),
             'k': render(p['idea']['tex'], ctx) if p.get('idea') else ''}
        alts = [s for s in p['solutions'][1:]]
        if alts:
            b['alt'] = [{'id': s['id'], 'kind': s['kind'], 'html': blocks_html(s['blocks'], ctx)} for s in alts]
        if figs:
            b['figs'] = figs
        spec = grading_spec(p['answer']['parts'])
        if spec:
            b['in'] = spec
            e['in'] = 1
            if choices.get(p['id']):
                b['ch'] = choices[p['id']]   # 選択式の選択肢（欄ごと。先頭が正解。tools/make_choices.mjs が作る）
        if lk:
            # 問題と知識の対応（状態つき）。[ID, 状態] の組。概念は [ID, 役割, 状態]
            b['lk'] = {'c': [[x['id'], x['role'], x['st']] for x in lk['concepts'] if ok_st(x)],
                       **{k[0]: [[x['id'], x['st']] for x in lk[n] if ok_st(x)] for k, n in (('l', 'laws'), ('t', 'terms'), ('m', 'misconceptions'), ('a', 'abilities'), ('z', 'labs'), ('x', 'calcs'))}}
            dm = [[x['option'], x['mc'], x['certainty'], x['st']] for x in lk['distractors'] if ok_st(x)]
            if dm:
                b['dm'] = dm
            # 確認画面だけが使うもの：AI の削除候補（学習者向けの lk には入れない）と AI の判断の記録
            drop = [[n, x['id']] for n in ('concepts', 'misconceptions', 'abilities') for x in lk[n] if x.get('drop')]
            if drop:
                b['lkd'] = drop
            if lk.get('verdict'):
                b['vd'] = lk['verdict']['v']   # 人の判定（確認画面だけが使う）
            if lk.get('ai'):
                b['rv'] = {**lk['ai'], **({'pri': 1} if review_meta.get(p['id']) else {})}
        if audit['problems'].get(p['id']):
            b['au'] = audit['problems'][p['id']]   # 品質監査の指摘（確認画面だけが使う。人が確かめるべき候補）
        wrong = {pt['id']: pt['wrong'] for pt in p['answer']['parts'] if pt.get('wrong')}
        if wrong:
            b['wrong'] = wrong
        if p.get('lab'):
            b['zk'] = p['lab']
        if p.get('choices'):
            b['choices'] = [{**c, 'html': render(c['tex'], ctx)} for c in p['choices']]
        if p['laws']:
            b['laws'] = p['laws']
        index.append(e)
        bodies.setdefault(p['unit'], {'_meta': {'dataVersion': version}})[p['id']] = b
        conf = concepts_of(p)
        words = [p.get('topic', ''), field_name[p['field']]] + tg + [concept_name.get(c, '') for c in conf] \
            + [law_name.get(x, '') for x in p['laws']]
        text = ' '.join(blocks_html_text(p['statement']['blocks']))
        item = [p['id'], TG.norm(plain(' '.join(words)) + ' ' + plain(text))]
        cand = [concept_name.get(c, '') for c in proposal_of(p) if c not in conf]
        if cand:
            item.append(TG.norm(plain(' '.join(cand))))   # AI 確認候補だけの概念名（この語で見つかった問題には「AI未確認」と付ける）
        search.append(item)

    fields = [{'key': u['key'], 'subject': field_name[u['field']], 'fieldKey': u['field'], 'name': u['name']}
              for u in units if u['key'] in bodies]
    idx = {'format': FORMAT, 'dataVersion': version, 'generated': read(content / 'meta.json')['generated'],
           'source': 'content/', 'count': len(index), 'levels': {k: v for k, v in LEVELS.items() if any(e['lv'] == k for e in index)},
           'subjects': [f['name'] for f in sorted(tax['fields'], key=lambda f: f['order'])],
           'fields': fields, 'problems': index}
    dump(out / 'index.json', idx)
    for key, b in bodies.items():
        dump(out / f'f-{key}.json', b)
    # 概念・誤概念が参照する用語は、名前と説明だけを knowledge.json に入れる（知識の地図・検索が lab.json を読まずに済むように）
    G = load_geo(content)
    used = {t for c in K['concepts'] for t in c.get('terms', [])} | {t for m in K['misconceptions'] for t in m.get('terms', [])}
    term_brief = {t['id']: {'name': t['name'], 'def': t['def'], **({'aka': t['aka']} if t.get('aka') else {})}
                  for t in G['terms']['terms'] if t['id'] in used}
    knowledge = {'dataVersion': version,
                 'concepts': K['concepts'],
                 'laws': [law_html(x, unknown) for x in K['laws']],
                 'misconceptions': K['misconceptions'],
                 'labs': K['labs'],
                 'calcs': K['calcs'],
                 'abilities': K['abilities'],
                 'mcProblems': mc_problems,
                 'linkStats': link_stats(links),
                 'auditChecks': audit['checks'],
                 'terms': term_brief}
    dump(out / 'knowledge.json', knowledge)
    build_lab(content, out, version)
    dump(out / 'search.json', {'dataVersion': version, 'items': search})
    ids = {e['id'] for e in index}
    cols = []
    for f in sorted((content / 'collections').glob('*.json')) if (content / 'collections').exists() else []:
        c = read(f)
        if c.get('visibility', 'public') == 'private':
            continue
        items = [it for it in c['items'] if it['id'] in ids]
        if items:
            cols.append({k: v for k, v in {**c, 'items': items}.items() if k != 'schema'})
    cols.sort(key=lambda c: (c.get('order', 10 ** 6), c['id']))
    dump(out / 'collections.json', {'dataVersion': version, 'collections': cols})
    # 書き出した data/ に現行図だけが 1 対 1 で入っているか（本文の参照・figs・ファイル）
    bad = FR.verify_output(out, content)
    if bad:
        raise BuildError('書き出した data/ の図が正しくありません：\n' + '\n'.join('  ' + m for m in bad[:40]))
    return {'count': len(index), 'fields': len(fields), 'hidden': hidden, 'auto': sum(1 for e in index if e.get('in')),
            'figures': sum(len(b.get('figs', {})) for v in bodies.values() for k, b in v.items() if k != '_meta'),
            'dataVersion': version, 'unknown': sorted(unknown), 'warn': list(WARN)}


def link_stats(links):
    """対応表の状態ごとの数（画面の「対応の確認状況」と docs 用）"""
    out = {}
    for e in links.values():
        for k in ('concepts', 'laws', 'terms', 'misconceptions', 'abilities', 'labs', 'calcs', 'distractors'):
            for x in e[k]:
                d = out.setdefault(k, {})
                d[x['st']] = d.get(x['st'], 0) + 1
    return out


def build_lab(content, out, version):
    """探究のデータ（content/geo/*.json）と単元の一覧を1つにまとめる"""
    G = load_geo(content)
    tax = read(Path(content) / 'taxonomy.json')
    z = {'dataVersion': version, 'units': [{'key': u['key'], 'name': u['name'], 'field': u['field']} for u in tax['units']]}
    for k, v in G.items():
        z[k] = {kk: vv for kk, vv in v.items() if kk != 'schema'}
    dump(out / 'lab.json', z)


def law_html(x, unknown):
    """法則：式・条件・根拠・導出の手順を HTML に（数式はアプリの KaTeX が描く）"""
    ctx = {'id': x['id'], 'unknown': unknown}
    out = {**x, 'html': f'${x["tex"]}$', 'condHtml': render(x['conditions'], ctx)}
    if x.get('basis'):
        out['basisHtml'] = render(x['basis'], ctx)
    if x.get('derivation'):
        out['steps'] = [render(st['tex'], ctx) for st in x['derivation']]
    return out


def blocks_html_text(blocks):
    for b in blocks:
        if b['type'] == 'text':
            yield b['tex']
        elif b['type'] == 'parts':
            for it in b['items']:
                yield it['tex']


def dump(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def main():
    args = sys.argv[1:]
    try:
        r = build(args[0] if args else CONTENT, args[1] if len(args) > 1 else ROOT / 'data')
    except BuildError as e:
        print(e, file=sys.stderr)
        sys.exit(1)
    print(f"{r['count']}問を書き出しました（{r['fields']}単元、図 {r['figures']}枚、入力して採点できる問題 {r['auto']}問、"
          f"非公開 {r['hidden']}問、dataVersion {r['dataVersion']}）")
    if r['unknown']:
        print('文章中の未対応命令（名前だけ表示）:', ', '.join(r['unknown']))
    for w in r['warn'][:50]:
        print('  注意', w)


if __name__ == '__main__':
    main()
