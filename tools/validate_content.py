#!/usr/bin/env python3
"""正規データ（content/）の整合検査。JSON Schema では見られない「ファイルどうし・データどうし」の関係を調べる。

    python3 tools/validate_content.py                 いつもの検査（CI でも実行）
    python3 tools/validate_content.py --write-golden  問題ID の台帳 tests/golden/ids.txt を今のデータで作り直す

調べること
  ID      問題ID の重複、フォルダ名・分野フォルダとの一致、台帳（tests/golden/ids.txt）にある ID が消えていないか
  分類    unit が field の下にあるか（taxonomy.json）
  図      ID の重複、参照先ファイルの有無、参照されない図・フォルダ内の孤立ファイル、
          問題文が解答用の図を参照していないか（解答図の漏れ）、解答用の図が解説から参照されているか
  SVG     XML として読めるか、viewBox、script・foreignObject・on* 属性・外部 URL・埋め込み画像（base64）が無いか、大きさ
  探究    探究のデータ（content/geo/）の ID の重複・用語のつながりの参照、問題から探究へのリンク（lab）
  参照    concepts / laws / misconceptions / remedy / 探究へのリンク（lab）
  小問    問題文の小問 ID と答えの小問 ID の一致
  単位    入力用の答えに書いた単位 [ ] が単位表にあるか
エラーが1件でもあれば終了コード 1。警告は表示するだけ。
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, figure_refs, load_geo, load_knowledge, load_problems, part_ids, read  # noqa: E402

GOLDEN = ROOT / 'tests' / 'golden' / 'ids.txt'
SVGNS = '{http://www.w3.org/2000/svg}'
MAX_SVG = 200_000
MAX_IMG = 600_000

# 高校地学で使う単位（入力用の答えの [ ] に書けるもの）
UNITS = set('''km m mm cm km/s m/s s 秒 分 時間 日 年 万年 億年 百万年 cm/年 ℃ °C ° K hPa Pa % ％ ‰ 倍 等 等級 天文単位 光年 パーセク pc
g/cm^3 kg/m^3 W/m^2 kW/m^2 J g/kg g/m^3 km/h km^2 個 回 本 度 時 方向 nT μm m^3 L kg W mgal mm/年 ℃/km Mpc g m/s^2'''.split())


class Report:
    def __init__(self):
        self.errors, self.warnings = [], []

    def err(self, where, msg):
        self.errors.append(f'{where}: {msg}')

    def warn(self, where, msg):
        self.warnings.append(f'{where}: {msg}')


# ---------------------------------------------------------------- SVG
def tag(el):
    return el.tag.replace(SVGNS, '')


def check_svg_file(path, R, where):
    data = path.read_bytes()
    if len(data) > MAX_SVG:
        R.err(where, f'{path.name} が大きすぎます（{len(data)} バイト、上限 {MAX_SVG}）')
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        R.err(where, f'{path.name} を XML として読めません：{e}')
        return None
    if tag(root) != 'svg':
        R.err(where, f'{path.name} の最上位が <svg> ではありません')
    if not root.get('viewBox'):
        R.err(where, f'{path.name} に viewBox がありません（拡大縮小できない）')
    for el in root.iter():
        t = tag(el)
        if t in ('script', 'foreignObject', 'iframe', 'object', 'embed'):
            R.err(where, f'{path.name} に <{t}> があります（使えません）')
        for k, v in el.attrib.items():
            name = k.split('}')[-1]
            if name.lower().startswith('on'):
                R.err(where, f'{path.name} にイベント属性 {name} があります')
            if name == 'href' and not v.startswith('#'):
                R.err(where, f'{path.name} が外部を参照しています（{v[:40]}）')
            if 'base64' in v:
                R.err(where, f'{path.name} に埋め込み画像（base64）があります。画像は別ファイルにしてください')
    return root


# ---------------------------------------------------------------- 問題
def check_problem(d, p, K, R, ids_seen):
    pid = p['id']
    where = f'{pid}'
    for at, t in problem_texts(p):
        # 行内数式が隣り合うと $a$$b$ になる。行内数式を消しても残る $$ だけが表示数式のつもりのもの
        if '$$' in re.sub(r'(?<!\$)\$(?!\$)[^$]+\$', '', t):
            R.err(p['id'], f'{at} に $$ があります（表示数式は \\[ … \\] で書く。$$ は変換されず、表や反応式が崩れて出る）')
    for at, around in control_chars(p):
        R.err(p['id'], f'{at} に制御文字があります（数式の \\ が1つ足りない：{around}）')
    if pid in ids_seen:
        R.err(where, f'問題ID が重複しています（{ids_seen[pid]} と {d}）')
    ids_seen[pid] = d
    if d.name != pid:
        R.err(where, f'フォルダ名 {d.name} が問題ID と違います')
    if d.parent.name != p['field']:
        R.err(where, f'分野フォルダ {d.parent.name} と field {p["field"]} が違います（分野を移すときはフォルダも移す。ID は変えない）')
    units = {u['key']: u for u in K['taxonomy']['units']}
    if p['unit'] not in units:
        R.err(where, f'単元 {p["unit"]} が taxonomy.json にありません')
    elif units[p['unit']]['field'] != p['field']:
        R.err(where, f'単元 {p["unit"]} は分野 {units[p["unit"]]["field"]} のものです（field は {p["field"]}）')

    # 図
    figs = {}
    for fg in p['figures']:
        if fg['id'] in figs:
            R.err(where, f'図ID {fg["id"]} が重複しています')
        figs[fg['id']] = fg
    q_refs = figure_refs(p['statement']['blocks'])
    s_refs = [r for s in p['solutions'] for r in figure_refs(s['blocks'])]
    for r in q_refs + s_refs:
        if r not in figs:
            R.err(where, f'図 {r} を参照していますが、figures にありません')
    for r in q_refs:
        if r in figs and figs[r]['role'] == 'answer':
            R.err(where, f'問題文が解答用の図 {r} を参照しています（答え合わせ前に見えてしまう）')
    for fid, fg in figs.items():
        if fid not in q_refs and fid not in s_refs:
            R.err(where, f'図 {fid} がどこからも参照されていません')
        if fg['role'] == 'question' and fid not in q_refs:
            R.warn(where, f'問題用の図 {fid} が問題文で使われていません')
        if fg['role'] == 'answer' and fid not in s_refs:
            R.err(where, f'解答用の図 {fid} が解説で使われていません')
    used_files = {'problem.json'}
    for fg in p['figures']:
        if fg.get('src'):
            f = d / fg['src']
            used_files.add(fg['src'])
            if not f.exists():
                R.err(where, f'図 {fg["id"]} のファイル {fg["src"]} がありません')
                continue
            if f.suffix == '.svg':
                spec = f.with_name(f.name.replace('.svg', '.fig.json'))
                if spec.exists():
                    used_files.add(spec.name)
                check_svg_file(f, R, where)
            elif f.stat().st_size > MAX_IMG:
                R.err(where, f'{fg["src"]} が大きすぎます（{f.stat().st_size} バイト。長辺 1600px 以下の WebP に）')
    for f in d.iterdir():
        if f.is_file() and f.name not in used_files:
            R.err(where, f'フォルダに使われていないファイル {f.name} があります')

    # 小問
    q_parts = part_ids(p['statement']['blocks'])
    a_parts = [x['id'] for x in p['answer']['parts']]
    if q_parts and q_parts != a_parts:
        R.err(where, f'問題文の小問 {q_parts} と答えの小問 {a_parts} が対応していません')
    if not q_parts and a_parts != ['main']:
        R.err(where, f'小問の無い問題の答えは id "main" 1つにしてください（今は {a_parts}）')

    # 参照
    concepts = {c['id'] for c in K['concepts']}
    laws = {x['id'] for x in K['laws']}
    mcs = {m['id'] for m in K['misconceptions']}
    for c in p['concepts']:
        if c not in concepts:
            R.err(where, f'概念 {c} が concepts.json にありません')
    for x in p['laws']:
        if x not in laws:
            R.err(where, f'法則 {x} が laws.json にありません')
    mc_refs = list(p['misconceptions'])
    mc_refs += [c['misconception'] for c in (p.get('choices') or []) if c.get('misconception')]
    mc_refs += [c['misconception'] for c in (p.get('predict') or {}).get('choices', []) if c.get('misconception')]
    mc_refs += [w['misconception'] for x in p['answer']['parts'] for w in x.get('wrong', [])]
    for m in mc_refs:
        if m not in mcs:
            R.err(where, f'誤概念 {m} が misconceptions.json にありません')
    if not p['concepts']:
        R.warn(where, 'concepts が空です')

    # 探究へのリンク
    if p.get('lab'):
        check_lab_ref(p['lab'], R, where, lab_keys(load_geo(), K))

    # 単位
    for x in p['answer']['parts']:
        for u in re.findall(r'\[([^\[\]]+)\]\s*$', x.get('grading', '')):
            if u.strip() not in UNITS:
                R.err(where, f'({x["id"]}) の単位 [{u}] が単位表にありません（tools/validate_content.py の UNITS）')

    # 公開状態
    q = p['quality']
    if q['status'] == 'published' and any(f.get('format') in ('png', 'webp') for f in p['figures']) and not q['checks'].get('human'):
        R.warn(where, '写真・画像の図は人の確認（checks.human）を付けてから公開してください')


def control_chars(o, path=''):
    """文字列に混じった制御文字（改行以外）。JSON で \\times を \times と書くとタブ＋imes になり、数式が崩れる"""
    if isinstance(o, str):
        for m in re.finditer(r'[\x00-\x09\x0b-\x1f\x7f]', o):
            yield path, o[max(0, m.start() - 12):m.start()] + repr(m.group())[1:-1] + o[m.end():m.end() + 12]
    elif isinstance(o, dict):
        for k, v in o.items():
            yield from control_chars(v, f'{path}/{k}')
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from control_chars(v, f'{path}/{i}')


def problem_texts(p):
    """問題の中の文章（LaTeX）を [(場所, 文章)] で"""
    out = []
    def blocks(bs, where):
        for b in bs:
            if b['type'] == 'text':
                out.append((where, b['tex']))
            elif b['type'] == 'parts':
                for it in b['items']:
                    out.append((f'{where}({it["id"]})', it['tex']))
    blocks(p['statement']['blocks'], '問題文')
    for s in p['solutions']:
        blocks(s['blocks'], '解説')
    for x in p['answer']['parts']:
        out.append((f'答え({x["id"]})', x['tex']))
    for c in p.get('choices') or []:
        out.append(('選択肢', c['tex']))
    return out


LAB_PAGES = ('identify', 'strata', 'phenomena', 'sky', 'terms', 'laws')
# js/lab/model/strata.js の TEMPLATES と同じ（tests/catalog.test.mjs で照合）
STRATA_KEYS = ('fault-unconf', 'tilt-unconf-dike', 'dike-fault', 'fold-unconf-fault', 'pluton', 'fault-dike', 'two-unconf', 'columns')
PHEN_KEYS = ('seismic', 'adiabatic', 'hotspot', 'isostasy', 'radiometric')
SKY_KEYS = ('sphere', 'planets', 'moon', 'kepler', 'hr')


def lab_keys(G, K):
    I = G['identify']
    ident = {f'rock:{x["id"]}' for x in I['rocks']} | {f'fossil:{x["id"]}' for x in I['fossils']} \
        | {f'weather:{x}' for x in I['weather']} | {f'topo:{x}' for x in I['topo']} | {'rock', 'fossil', 'weather', 'topo'}
    return {'identify': ident, 'strata': set(STRATA_KEYS), 'phenomena': set(PHEN_KEYS), 'sky': set(SKY_KEYS),
            'terms': {t['id'] for t in G['terms']['terms']}, 'laws': {x['id'] for x in K['laws']}}


def check_lab_ref(z, R, where, keys):
    page, key = z.get('page'), z.get('key')
    if page not in LAB_PAGES:
        R.err(where, f'探究のページ {page} がありません（{"・".join(LAB_PAGES)}）')
        return
    if key and key not in keys[page]:
        R.err(where, f'探究 {page} に {key} がありません')


def check_geo_data(R):
    """探究のデータ（content/geo/）：ID の重複・用語のつながり・単元"""
    G = load_geo()
    I = G['identify']
    for name in ('rocks', 'minerals', 'fossils'):
        ids = [x['id'] for x in I[name]]
        for d in {x for x in ids if ids.count(x) > 1}:
            R.err('geo/identify.json', f'{name} の ID {d} が重複しています')
    minerals = {m['id'] for m in I['minerals']} | {'C'}
    for r in I['rocks']:
        for k in list(r.get('minerals', {})) + list(r.get('groundMinerals', {})):
            if k not in minerals:
                R.err('geo/identify.json', f'{r["id"]} の鉱物 {k} がありません')
    T = G['terms']
    ids = [t['id'] for t in T['terms']]
    for d in {x for x in ids if ids.count(x) > 1}:
        R.err('geo/terms.json', f'用語 {d} が重複しています')
    units = {u['key'] for u in load_knowledge()['taxonomy']['units']}
    for t in T['terms']:
        if t['unit'] not in units:
            R.err('geo/terms.json', f'{t["id"]} の単元 {t["unit"]} がありません')
    for l in T['links']:
        for k in ('a', 'b'):
            if l[k] not in ids:
                R.err('geo/terms.json', f'つながり {l["a"]}–{l["b"]} の {l[k]} がありません')
        if l['rel'] not in T['relations']:
            R.err('geo/terms.json', f'つながり {l["a"]}–{l["b"]} の関係 {l["rel"]} がありません')
    lone = [t['id'] for t in T['terms'] if not any(l['a'] == t['id'] or l['b'] == t['id'] for l in T['links'])]
    for x in lone:
        R.warn('geo/terms.json', f'用語 {x} がどの用語ともつながっていません')
    S = G['sky']
    for name in ('stars', 'planets', 'objects'):
        ids = [x['id'] for x in S[name]]
        for d in {x for x in ids if ids.count(x) > 1}:
            R.err('geo/sky.json', f'{name} の ID {d} が重複しています')


# ---------------------------------------------------------------- 知識（概念・法則・誤概念）
def check_knowledge(K, problem_ids, R):
    for name, items in (('concepts', K['concepts']), ('laws', K['laws']), ('misconceptions', K['misconceptions']), ('labs', K['labs']), ('calcs', K['calcs'])):
        seen = set()
        for it in items:
            if it['id'] in seen:
                R.err(f'{name}.json', f'ID {it["id"]} が重複しています')
            seen.add(it['id'])
    concepts = {c['id']: c for c in K['concepts']}
    laws = {x['id'] for x in K['laws']}
    fields = {f['key'] for f in K['taxonomy']['fields']}
    for c in K['concepts']:
        if c['field'] not in fields:
            R.err('concepts.json', f'{c["id"]} の分野 {c["field"]} がありません')
        for r in c['requires']:
            if r not in concepts:
                R.err('concepts.json', f'{c["id"]} の前提 {r} がありません')
        for x in c['laws']:
            if x not in laws:
                R.err('concepts.json', f'{c["id"]} の法則 {x} が laws.json にありません')
    # 前提関係に循環が無いか
    state = {}

    def visit(cid, path):
        if state.get(cid) == 1:
            R.err('concepts.json', f'前提関係が循環しています：{" → ".join(path + [cid])}')
            return
        if state.get(cid) == 2 or cid not in concepts:
            return
        state[cid] = 1
        for r in concepts[cid]['requires']:
            visit(r, path + [cid])
        state[cid] = 2
    for cid in concepts:
        visit(cid, [])
    for x in K['laws']:
        for c in x['concepts']:
            if c not in concepts:
                R.err('laws.json', f'{x["id"]} の概念 {c} が concepts.json にありません')
    for m in K['misconceptions']:
        for c in m['concepts']:
            if c not in concepts:
                R.err('misconceptions.json', f'{m["id"]} の概念 {c} がありません')
        for pid in m['remedy']:
            if pid not in problem_ids:
                R.err('misconceptions.json', f'{m["id"]} の補強問題 {pid} がありません')

# ---------------------------------------------------------------- 知識のつながり（概念の関係・用語・探究・計算・誤概念）
REL_TYPES = ('broader', 'part', 'cause', 'spatial', 'temporal', 'evidence', 'math', 'contrast', 'principle', 'application')


def check_links(K, R):
    """共通 ID の参照：概念 → 概念・用語・探究・計算、探究・計算 → 概念・法則、誤概念 → 用語・探究・計算"""
    G = load_geo()
    concepts = {c['id']: c for c in K['concepts']}
    terms = {t['id'] for t in G['terms']['terms']}
    laws = {x['id'] for x in K['laws']}
    keys = lab_keys(G, K)
    lab_ids = [x['id'] for x in K['labs']]
    calc_ids = [x['id'] for x in K['calcs']]
    for name, ids in (('labs.json', lab_ids), ('calcs.json', calc_ids)):
        for d in {x for x in ids if ids.count(x) > 1}:
            R.err(name, f'ID {d} が重複しています')

    def lab_ok(where, ref):
        page, _, key = ref.partition('/')
        check_lab_ref({'page': page, 'key': key or None}, R, where, keys)
        if ref not in lab_ids:
            R.err(where, f'探究 {ref} が labs.json に登録されていません')

    names = {}
    for c in K['concepts']:
        w = f'concepts.json {c["id"]}'
        for n in [c['name']] + c.get('aka', []):
            names.setdefault(n, set()).add(c['id'])
        pairs = set()
        for r in c['rels']:
            if r['to'] not in concepts:
                R.err(w, f'関係の相手 {r["to"]} がありません')
            if r['to'] == c['id']:
                R.err(w, '自分自身への関係があります')
            if r['type'] not in REL_TYPES:
                R.err(w, f'関係の種類 {r["type"]} は使えません（{"・".join(REL_TYPES)}）')
            if r['to'] in pairs:
                R.err(w, f'{r["to"]} への関係が2つあります（1組に1つ）')
            pairs.add(r['to'])
            back = [x for x in concepts.get(r['to'], {}).get('rels', []) if x['to'] == c['id']]
            if back:
                R.err(w, f'{r["to"]} との関係が両方の概念に書かれています（どちらか一方に）')
        for t in c['terms']:
            if t not in terms:
                R.err(w, f'用語 {t} が geo/terms.json にありません')
        if len(set(c['terms'])) != len(c['terms']):
            R.err(w, '用語が重複しています')
        for x in c['labs']:
            lab_ok(w, x)
        for x in c['calcs']:
            if x not in calc_ids:
                R.err(w, f'計算モデル {x} が calcs.json にありません')
    # 上位概念（broader）の循環
    up = {c['id']: [r['to'] for r in c['rels'] if r['type'] == 'broader'] for c in K['concepts']}
    for cid in up:
        seen, stack = set(), list(up[cid])
        while stack:
            x = stack.pop()
            if x == cid:
                R.err('concepts.json', f'上位概念が循環しています（{cid}）')
                break
            if x not in seen:
                seen.add(x)
                stack += up.get(x, [])
    # 孤立した概念（前提・関係のどちらでも、どの概念ともつながっていない）
    deg = {cid: 0 for cid in concepts}
    for c in K['concepts']:
        for r in c['requires'] + [x['to'] for x in c['rels']]:
            if r in deg:
                deg[r] += 1
                deg[c['id']] += 1
    for cid, n in deg.items():
        if n == 0:
            R.err('concepts.json', f'概念 {cid} がどの概念ともつながっていません')
    for n, cs in names.items():
        if len(cs) > 1:
            R.warn('concepts.json', f'名前・別名「{n}」が複数の概念にあります：{"・".join(sorted(cs))}')
    for x in K['labs']:
        w = f'labs.json {x["id"]}'
        page, _, key = x['id'].partition('/')
        check_lab_ref({'page': page, 'key': key or None}, R, w, keys)
        for c in x['concepts']:
            if c not in concepts:
                R.err(w, f'概念 {c} がありません')
    for x in K['calcs']:
        w = f'calcs.json {x["id"]}'
        for c in x['concepts']:
            if c not in concepts:
                R.err(w, f'概念 {c} がありません')
        for l in x['laws']:
            if l not in laws:
                R.err(w, f'法則 {l} がありません')
        ins = [i['key'] for i in x['inputs']]
        outs = [o['key'] for o in x['outputs']]
        if len(set(ins)) != len(ins) or len(set(outs)) != len(outs):
            R.err(w, '入力・出力のキーが重複しています')
        for i in x['inputs']:
            v = float(i['value'])
            if not (i['min'] <= v <= i['max']):
                R.err(w, f'入力 {i["key"]} の初期値 {i["value"]} が範囲 {i["min"]}〜{i["max"]} の外です')
        if x['sweep']['input'] not in ins or x['sweep']['output'] not in outs:
            R.err(w, 'sweep の入力・出力がありません')
    for m in K['misconceptions']:
        w = f'misconceptions.json {m["id"]}'
        for t in m.get('terms', []):
            if t not in terms:
                R.err(w, f'用語 {t} がありません')
        for x in m.get('labs', []):
            lab_ok(w, x)
        for x in m.get('calcs', []):
            if x not in calc_ids:
                R.err(w, f'計算モデル {x} がありません')
    # 誤概念が補強問題にも探究・計算にもつながっていないと、誤答のあとに案内できない
    for m in K['misconceptions']:
        if not (m['remedy'] or m.get('labs') or m.get('calcs')):
            R.warn('misconceptions.json', f'{m["id"]} から案内できる問題・探究・計算がありません')


# ---------------------------------------------------------------- 問題と知識の対応（problem_links.json）
def pick_options(p):
    """問題の「選ぶ」「すべて選ぶ」欄の選択肢と正解：[(選択肢の list, 正解の番号の set（0 始まり）)]"""
    out = []
    for part in p['answer']['parts']:
        g = part.get('grading')
        if not isinstance(g, str):
            continue
        for m in re.finditer(r'(すべて選ぶ|選ぶ)\{([^{}]*)\}\s*=\s*([\d,\s]+)', g):
            opts = [o.strip() for o in m.group(2).split('|')]
            ans = {int(x) - 1 for x in re.findall(r'\d+', m.group(3))}
            out.append((opts, ans))
    return out


def check_problem_links(K, probs, R, choices=None):
    L = K.get('links') or {}
    pids = {p['id']: p for _, p in probs}
    if not L:
        R.err('problem_links.json', 'ありません（python3 tools/estimate_links.py で作る）')
        return
    sets = {'concepts': {c['id'] for c in K['concepts']}, 'laws': {x['id'] for x in K['laws']},
            'terms': {t['id'] for t in load_geo()['terms']['terms']}, 'misconceptions': {m['id'] for m in K['misconceptions']},
            'abilities': {a['id'] for a in K['abilities']}, 'labs': {x['id'] for x in K['labs']}, 'calcs': {x['id'] for x in K['calcs']}}
    for pid in L:
        if pid not in pids:
            R.err('problem_links.json', f'問題 {pid} がありません')
    for pid, p in pids.items():
        w = f'problem_links.json {pid}'
        e = L.get(pid)
        if not e:
            R.err(w, '対応がありません（tools/estimate_links.py を実行）')
            continue
        for k, ids in sets.items():
            seen = set()
            for x in e[k]:
                if x['id'] not in ids:
                    R.err(w, f'{k} の {x["id"]} がありません')
                key = (x['id'], x.get('role')) if k == 'concepts' else x['id']
                if key in seen:
                    R.err(w, f'{k} の {x["id"]} が重複しています')
                seen.add(key)
        mains = [x for x in e['concepts'] if x['role'] == 'main' and x['st'] not in ('needs-fix', 'weak') and not x.get('drop')]
        if len(mains) != 1:
            R.err(w, f'主概念が {len(mains)} 個です（1つにする）')
        elif p['concepts'] and mains[0]['id'] != p['concepts'][0] and mains[0]['st'] not in ('human', 'candidate'):
            R.err(w, f'主概念 {mains[0]["id"]} が problem.json の先頭 {p["concepts"][0]} と違います（人が確かめたか AI の確認候補のときだけ変えられる）')
        elif mains[0]['st'] == 'candidate' and not (e.get('ai') or {}).get('concepts'):
            R.err(w, 'AI の確認候補の主概念に、AI の判断の記録（ai.concepts）がありません')
        vd = (e.get('verdict') or {}).get('v')
        if vd:
            hm = [x['id'] for x in e['concepts'] if x['role'] == 'main' and x['st'] == 'human']
            aip = next((x['id'] for x in e['concepts'] if x.get('by') == 'ai-review' and x['role'] == 'main'), None)
            legacy = p['concepts'][0] if p['concepts'] else None
            if vd == 'adopt-ai' and not (hm and hm[0] == aip):
                R.warn(w, '判定は「AI の提案を採用」なのに、AI の主概念が人間確認済みの主概念になっていません')
            if vd == 'keep-legacy' and not (hm and hm[0] == legacy):
                R.warn(w, '判定は「従来の主概念を維持」なのに、従来の主概念が人間確認済みの主概念になっていません')
            if vd == 'other' and not (hm and hm[0] not in (aip, legacy)):
                R.warn(w, '判定は「別の概念」なのに、AI・従来のどちらでもない人間確認済みの主概念がありません')
        for x in e['concepts']:
            if x.get('drop') and x['role'] == 'main':
                R.err(w, f'削除候補の {x["id"]} が主概念のままです')
        for k in ('concepts', 'misconceptions', 'abilities'):
            for x in e[k]:
                if x.get('drop') and x['st'] != 'candidate':
                    R.err(w, f'{k} の {x["id"]}：削除候補（drop）は AI の確認候補（candidate）だけにつける')
        if not [x for x in e['abilities'] if x['st'] not in ('needs-fix', 'weak')]:
            R.warn(w, '測る能力が1つもありません')
        opts = pick_options(p)
        extra = [o for o in (choices or {}).get(pid, [])]
        for d in e['distractors']:
            if d['mc'] not in sets['misconceptions']:
                R.err(w, f'選択肢の誤概念 {d["mc"]} がありません')
            hit = [(o, a) for o, a in opts if d['option'] in o]
            if not hit and not any(d['option'] in c for c in extra):
                R.err(w, f'選択肢「{d["option"]}」が問題の選択肢にありません')
            for o, a in hit:
                if o.index(d['option']) in a:
                    R.err(w, f'選択肢「{d["option"]}」は正解です（誤答の選択肢にだけ誤概念を結びつける）')
    for m in K['misconceptions']:
        for l in m.get('laws', []):
            if l not in sets['laws']:
                R.err(f'misconceptions.json {m["id"]}', f'法則 {l} がありません')
        used = any(any(x['id'] == m['id'] for x in L[pid]['misconceptions']) for pid in L)
        if not used and not m['remedy']:
            R.warn('misconceptions.json', f'{m["id"]} につながる問題がありません')


def main():
    R = Report()
    K = load_knowledge()
    probs = load_problems()
    ids_seen = {}
    for d, p in probs:
        check_problem(d, p, K, R, ids_seen)
    check_knowledge(K, set(ids_seen), R)
    check_links(K, R)
    ch = read(CONTENT / 'choices.json')['choices'] if (CONTENT / 'choices.json').exists() else {}
    check_problem_links(K, probs, R, {pid: [o for f in v for o in (f if isinstance(f, list) else [])] for pid, v in ch.items()} if isinstance(ch, dict) else {})
    check_geo_data(R)
    ids = sorted(ids_seen)
    if '--write-golden' in sys.argv:
        GOLDEN.parent.mkdir(parents=True, exist_ok=True)
        old = set(GOLDEN.read_text(encoding='utf-8').split()) if GOLDEN.exists() else set()
        GOLDEN.write_text('\n'.join(sorted(old | set(ids))) + '\n', encoding='utf-8')
        print(f'台帳 tests/golden/ids.txt を更新しました（{len(old | set(ids))}件）')
    elif GOLDEN.exists():
        lost = sorted(set(GOLDEN.read_text(encoding='utf-8').split()) - set(ids))
        for x in lost:
            R.err('台帳', f'問題ID {x} が消えています（ID は消さない。出さないときは quality.status を hidden に）')
    nfig = sum(len(p['figures']) for _, p in probs)
    print(f'問題 {len(probs)}問・図 {nfig}枚・概念 {len(K["concepts"])}・法則 {len(K["laws"])}・誤概念 {len(K["misconceptions"])}・'
          f'探究のデータ を検査：エラー {len(R.errors)}件、警告 {len(R.warnings)}件')
    for e in R.errors[:60]:
        print('  ✗', e)
    for w in R.warnings[:30]:
        print('  ・', w)
    sys.exit(1 if R.errors else 0)


if __name__ == '__main__':
    main()
