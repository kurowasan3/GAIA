"""図ID の置換関係・置換の台帳・図ごとの確認記録を検査する（Phase 1-G。設計は docs/figure-id-replacement-design.md の 9〜12 章）。

    python3 tools/figure_registry.py check          置換関係・台帳・確認記録を検査（誤りがあれば終了コード 1）
    python3 tools/figure_registry.py status         図ごとの確認記録が今も有効か（無効になった理由つき）
    python3 tools/figure_registry.py impact OLD.css 共通 CSS を OLD.css から今の CSS に変えたとき、表示の確認が無効になる図
    python3 tools/figure_registry.py deps PID FIG   確認記録に書く依存関係（SVG・作図仕様・生成器・表示・描画処理のハッシュ）

ここでは問題データ・図・台帳を書きかえない（読むだけ）。build_data.py は check_all() を必ず呼び、誤りがあれば止まる。
"""
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, problem_dirs  # noqa: E402

MAX_CHAIN = 8                      # 置換の連鎖は 8 段まで（9 段目でエラー）
GENESIS = '0' * 64                 # 台帳の最初の行の prev
LEDGER_SCHEMA = 'gaia.figure-replacements/1'
REVIEW_SCHEMA = 'gaia.figure-reviews/1'
HEX64 = re.compile(r'^[0-9a-f]{64}$')
ID_RE = re.compile(r'^[a-z][a-z0-9-]*$')
RESULTS = ('ok', 'fix', 'reject')


# ---------------------------------------------------------------- JSON を厳しく読む（キーの重複を見逃さない）
class DuplicateKeyError(ValueError):
    pass


def strict_loads(text, where=''):
    def hook(pairs):
        seen = {}
        for k, v in pairs:
            if k in seen:
                raise DuplicateKeyError(f'{where}：JSON のキー "{k}" が重複しています')
            seen[k] = v
        return seen
    return json.loads(text, object_pairs_hook=hook)


def strict_read(path):
    p = Path(path)
    return strict_loads(p.read_text(encoding='utf-8'), str(p))


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def sha256_file(p):
    return sha256_bytes(Path(p).read_bytes())


def canon(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def entry_hash(entry):
    """台帳の 1 行のハッシュ（次の行の prev・台帳の head に書く）"""
    return sha256_bytes(canon(entry))


# ---------------------------------------------------------------- 問題の中の図と参照
def figure_refs_all(p):
    """問題文・小問・解説（別解を含む）の図の参照 [(場所, 図ID)]"""
    out = []

    def walk(blocks, where):
        for b in blocks:
            if b.get('type') == 'figure':
                out.append((where, b.get('ref')))
            elif b.get('type') == 'parts':
                for it in b.get('items', []):
                    for r in it.get('figures', []):
                        out.append((f'{where} 小問({it.get("id")})', r))
    walk(p.get('statement', {}).get('blocks', []), '問題文')
    for i, s in enumerate(p.get('solutions', [])):
        walk(s.get('blocks', []), '解説' if i == 0 else f'別解{i}')
    return out


def superseded_ids(p):
    return {f['id'] for f in p.get('figures', []) if 'supersededBy' in f}


def current_figures(p):
    """現行図（supersededBy の無い図）の項目"""
    return [f for f in p.get('figures', []) if 'supersededBy' not in f]


class ChainError(ValueError):
    pass


def resolve(figs, fid):
    """図ID を置換の連鎖でたどり、最終的な現行図を返す → (現行図ID, 段数)。figs：{図ID: 項目}"""
    if fid not in figs:
        raise ChainError(f'図 {fid} がありません')
    seen, cur = [fid], fid
    while 'supersededBy' in figs[cur]:
        nxt = figs[cur]['supersededBy']
        if not isinstance(nxt, str) or nxt not in figs:
            raise ChainError(f'図 {cur} の置換先 {nxt!r} がありません')
        if nxt in seen:
            raise ChainError(f'置換が循環しています：{" → ".join(seen + [nxt])}')
        seen.append(nxt)
        if len(seen) - 1 > MAX_CHAIN:
            raise ChainError(f'置換の連鎖が {MAX_CHAIN} 段を超えています：{" → ".join(seen)}')
        cur = nxt
    return cur, len(seen) - 1


def relation_errors(p, d=None):
    """1 問の置換関係（R1〜R7）の誤り [(規則, 説明)]。d があれば置換先のファイルの存在も見る"""
    errs = []
    figs = {}
    for f in p.get('figures', []):
        figs.setdefault(f.get('id'), f)
    sb = {f['id']: f['supersededBy'] for f in p.get('figures', []) if 'supersededBy' in f}
    for fid, t in sb.items():
        # R1：置換先は文字列 1 つ
        if not isinstance(t, str) or not ID_RE.match(t):
            errs.append(('R1', f'図 {fid} の置換先 {t!r} が図ID の形ではありません（文字列 1 つ）'))
            continue
        # R2：置換先は同じ問題に実在し、役割・形式が同じで、ファイルがある
        if t not in figs:
            errs.append(('R2', f'図 {fid} の置換先 {t} が figures にありません'))
            continue
        a, b = figs[fid], figs[t]
        if a.get('role') != b.get('role'):
            errs.append(('R2', f'図 {fid}（{a.get("role")}）と置換先 {t}（{b.get("role")}）の役割が違います'))
        if a.get('format') != b.get('format'):
            errs.append(('R2', f'図 {fid}（{a.get("format")}）と置換先 {t}（{b.get("format")}）の形式が違います'))
        if d is not None and b.get('src') and not (Path(d) / b['src']).exists():
            errs.append(('R2', f'置換先 {t} のファイル {b["src"]} がありません'))
        # R3：自分自身
        if t == fid:
            errs.append(('R3', f'図 {fid} が自分自身を置換先にしています'))
    # R4：2 つ以上の図が同じ置換先を持たない
    by_target = {}
    for fid, t in sb.items():
        if isinstance(t, str):
            by_target.setdefault(t, []).append(fid)
    for t, srcs in by_target.items():
        if len(srcs) > 1:
            errs.append(('R4', f'図 {"・".join(sorted(srcs))} が同じ置換先 {t} を持っています'))
    # R3・R5：循環と連鎖の長さ（現行図に 1 つに決まるか）
    reported = set()
    for fid in sb:
        try:
            resolve(figs, fid)
        except ChainError as e:
            m = str(e)
            if m not in reported:
                reported.add(m)
                errs.append(('R3' if '循環' in m else 'R5', m))
    # R6：問題データは前の図を参照しない
    for where, r in figure_refs_all(p):
        if r in sb:
            errs.append(('R6', f'{where} が前の図 {r}（置換先 {sb[r]}）を参照しています'))
    # R7：現行図はどこかから参照される（前の図は除く）
    used = {r for _, r in figure_refs_all(p)}
    for f in current_figures(p):
        if f['id'] not in used:
            errs.append(('R7', f'現行図 {f["id"]} がどこからも参照されていません'))
    return errs


# ---------------------------------------------------------------- 置換の台帳
def replay(entries):
    """台帳の行を順に再生して、あるべき置換関係 {pid: {前の図: 置換先}} と、再生できない行の誤りを返す"""
    state, errs = {}, []
    for e in entries:
        pid, old, new, act = e.get('pid'), e.get('old'), e.get('new'), e.get('action')
        sb = state.setdefault(pid, {})
        where = f'台帳 {e.get("seq")} 行目（{pid} {old}→{new} {act}）'
        if act == 'replace':
            if old in sb:
                errs.append(('R8', f'{where}：{old} はすでに {sb[old]} に置換されています'))
            if new in sb and sb[new] != old:
                errs.append(('R8', f'{where}：置換先 {new} は現行図ではありません（{sb[new]} に置換済み）'))
            sb.pop(new, None)          # 差し戻した図に戻す（同じ置換先へもう一度置換）ときは、置換先の印を外す
            sb[old] = new
        elif act == 'revert':
            if sb.get(old) != new:
                errs.append(('R8', f'{where}：{old} は {new} に置換されていないので差し戻せません'))
            sb.pop(old, None)
            sb[new] = old
        else:
            errs.append(('R8', f'{where}：action は replace か revert です'))
    return state, errs


def ledger_errors(ledger, probs):
    """台帳そのものの形・ハッシュの鎖・問題データとのそろい（R8）。probs：{pid: (フォルダ, 問題)}"""
    errs = []
    if not isinstance(ledger, dict) or ledger.get('schema') != LEDGER_SCHEMA:
        return [('ledger', f'台帳の schema が {LEDGER_SCHEMA} ではありません')]
    entries = ledger.get('entries')
    if not isinstance(entries, list):
        return [('ledger', '台帳の entries が配列ではありません')]
    prev = GENESIS
    for i, e in enumerate(entries, 1):
        if not isinstance(e, dict):
            errs.append(('ledger', f'台帳 {i} 行目が辞書ではありません'))
            continue
        if e.get('seq') != i:
            errs.append(('ledger', f'台帳 {i} 行目の seq が {e.get("seq")} です（行を消した・入れかえた可能性）'))
        if e.get('prev') != prev:
            errs.append(('ledger', f'台帳 {i} 行目の prev が前の行のハッシュと合いません（前の行が書きかえられた可能性）'))
        prev = entry_hash(e)
        for k in ('pid', 'old', 'new', 'role', 'action', 'at', 'files'):
            if k not in e:
                errs.append(('ledger', f'台帳 {i} 行目に {k} がありません'))
        pid = e.get('pid')
        if pid not in probs:
            errs.append(('ledger', f'台帳 {i} 行目の問題 {pid} がありません'))
            continue
        d, p = probs[pid]
        figs = {f['id']: f for f in p.get('figures', [])}
        for k in ('old', 'new'):
            fid = e.get(k)
            if fid not in figs:
                errs.append(('ledger', f'台帳 {i} 行目の図 {pid}/{fid} がありません（前の図・置換の記録は消さない）'))
                continue
            if figs[fid].get('role') != e.get('role'):
                errs.append(('ledger', f'台帳 {i} 行目の図 {pid}/{fid} の役割が台帳（{e.get("role")}）と違います'))
        files = e.get('files') if isinstance(e.get('files'), dict) else {}
        for k in ('old', 'new'):
            if not HEX64.match(str(files.get(k, ''))):
                errs.append(('ledger', f'台帳 {i} 行目の files.{k} が SHA-256 ではありません'))
        # 前の図のファイルは変えない（置換したときのハッシュのまま）
        of = figs.get(e.get('old'))
        if e.get('action') == 'replace' and of and of.get('src') and HEX64.match(str(files.get('old', ''))):
            fp = Path(d) / of['src']
            if fp.exists() and sha256_file(fp) != files['old']:
                errs.append(('ledger', f'台帳 {i} 行目：前の図 {pid}/{e.get("old")} のファイルが置換したときから変わっています'))
    if ledger.get('head', GENESIS) != prev:
        errs.append(('ledger', '台帳の head が最後の行のハッシュと合いません（最後の行が書きかえられたか消された可能性）'))
    # R8：再生した置換関係と問題データの supersededBy がそろう
    state, rerrs = replay([e for e in entries if isinstance(e, dict)])
    errs += rerrs
    for pid, (_, p) in probs.items():
        actual = {f['id']: f['supersededBy'] for f in p.get('figures', []) if 'supersededBy' in f}
        expect = state.get(pid, {})
        if actual != expect:
            extra = {k: v for k, v in actual.items() if expect.get(k) != v}
            miss = {k: v for k, v in expect.items() if actual.get(k) != v}
            if extra:
                errs.append(('R8', f'{pid}：台帳に無い置換関係 {extra}'))
            if miss:
                errs.append(('R8', f'{pid}：台帳にある置換関係が problem.json にありません {miss}'))
    return errs


def ledger_ref_map(ledger):
    """互換の文章ハッシュ用：{(pid, 今の参照名): 置換をさかのぼった元の図ID}。
    台帳にある置換だけをたどる。差し戻し（revert）は「元に戻した」なので、さかのぼる辺にしない"""
    origin, state = {}, {}
    for e in ledger.get('entries', []):
        pid, old, new = e.get('pid'), e.get('old'), e.get('new')
        o = origin.setdefault(pid, {})
        sb = state.setdefault(pid, {})
        if e.get('action') == 'replace':
            o[new] = o.get(old, old)
            sb.pop(new, None)
            sb[old] = new
        elif e.get('action') == 'revert':
            sb.pop(old, None)
            sb[new] = old
    out = {}
    for pid, o in origin.items():
        for fid, root in o.items():
            if fid != root and fid not in state.get(pid, {}):   # 今の現行図だけ（参照されうるのは現行図）
                out[(pid, fid)] = root
    return out


def _remap_blocks(blocks, pid, refmap):
    out = []
    for b in blocks:
        if b.get('type') == 'figure' and (pid, b.get('ref')) in refmap:
            b = {**b, 'ref': refmap[(pid, b['ref'])]}
        elif b.get('type') == 'parts':
            b = {**b, 'items': [{**it, 'figures': [refmap.get((pid, r), r) for r in it['figures']]} if 'figures' in it else it for it in b['items']]}
        out.append(b)
    return out


def compat_text_hash(probs, ledger=None):
    """v0.4.1 互換の文章ハッシュ（tests/golden/problem-text.sha256。設計 11 章）。
    計算は v0.4.1 からのまま。台帳にある置換だけ、参照名を元の図 ID に読みかえてから計算する。probs：[問題]（問題ID の順）"""
    refmap = ledger_ref_map(ledger) if ledger else {}
    h = hashlib.sha256()
    for p in probs:
        st = {**p['statement'], 'blocks': _remap_blocks(p['statement']['blocks'], p['id'], refmap)}
        h.update(p['id'].encode())
        # 解説は text ブロックをつないだ文字列で比べる（v0.5：段落で分けて図を入れても、文章が同じなら同じ値）
        sol = [''.join(b['tex'] for b in s['blocks'] if b['type'] == 'text') for s in p['solutions']]
        h.update(json.dumps([st, p['answer'], sol], ensure_ascii=False, sort_keys=True).encode())
    return h.hexdigest()


FIG_MASK = '\u00a7fig'


def split_text_hashes(p, refmap=None):
    """問題ごとの 2 つのハッシュ（設計 11.2）→ (文章・構造, 図参照)。
    文章・構造：問題文・解答・解説（別解を含む）のブロックを、図の参照名だけ伏せて JSON にしたもの（文章・段落の順・小問・図の位置を見る）
    図参照：参照名を出てくる順に並べたもの。refmap を渡すと、台帳の置換を元の図 ID に読みかえる"""
    refmap = refmap or {}
    refs = []

    def mask(blocks):
        out = []
        for b in blocks:
            if b.get('type') == 'figure':
                refs.append(refmap.get((p['id'], b['ref']), b['ref']))
                b = {**b, 'ref': FIG_MASK}
            elif b.get('type') == 'parts':
                items = []
                for it in b['items']:
                    if 'figures' in it:
                        refs.extend(refmap.get((p['id'], r), r) for r in it['figures'])
                        it = {**it, 'figures': [FIG_MASK] * len(it['figures'])}
                    items.append(it)
                b = {**b, 'items': items}
            out.append(b)
        return out
    body = [p['id'], {**p['statement'], 'blocks': mask(p['statement']['blocks'])}, p['answer'],
            [{**s, 'blocks': mask(s['blocks'])} for s in p['solutions']]]
    t = sha256_bytes(json.dumps(body, ensure_ascii=False, sort_keys=True).encode())[:16]
    r = sha256_bytes(json.dumps(refs, ensure_ascii=False).encode())[:16]
    return t, r


# ---------------------------------------------------------------- 図ごとの確認記録と依存関係
# 生成器 → 生成に使うファイル（tools/geofig.mjs と、そこから import するもの・読むデータ）
GEN_FILES = {
    'strata': ['js/lab/model/strata.js'],
    'columns': ['js/lab/strata.js'],
    'weather': ['js/lab/model/maps.js'], 'topo': ['js/lab/model/maps.js'],
    'rock': ['js/lab/model/specimens.js', 'content/geo/identify.json'], 'fossil': ['js/lab/model/specimens.js'],
    'traveltime': ['js/lab/model/charts.js'], 'hr': ['js/lab/model/charts.js', 'content/geo/sky.json'],
    'decay': ['js/lab/model/graphs.js'], 'profile': ['js/lab/model/graphs.js'], 'ts': ['js/lab/model/graphs.js'],
    'refraction': ['js/lab/model/graphs.js'], 'plot': ['js/lab/model/plot.js'],
}
RENDERER = 'js/problem/figures.js'
AUDIT_TOOL = 'tools/audit_figures.mjs'


def js_closure(rel, root=ROOT):
    """JS ファイルと、そこから相対 import するファイル（再帰）"""
    out, todo = [], [rel]
    while todo:
        r = todo.pop()
        if r in out:
            continue
        out.append(r)
        p = root / r
        if p.suffix not in ('.js', '.mjs') or not p.exists():
            continue
        for m in re.finditer(r"""import\s[^'"]*?from\s+['"](\.[^'"]+)['"]""", p.read_text(encoding='utf-8')):
            todo.append(str((p.parent / m.group(1)).resolve().relative_to(root)))
    return sorted(out)


def gen_version(name, root=ROOT):
    """生成器の版：geofig.mjs と、その生成器が使うファイルのハッシュ"""
    files = ['tools/geofig.mjs']
    for f in GEN_FILES.get(name, []):
        files += js_closure(f, root)
    h = hashlib.sha256()
    for f in sorted(set(files)):
        p = root / f
        h.update(f.encode())
        h.update(p.read_bytes() if p.exists() else b'(none)')
    return h.hexdigest()


def renderer_version(root=ROOT):
    """表示の描画処理（figures.js）の版。FILE_VERSION の行は除く（版番号を上げただけでは無効にしない）"""
    t = (root / RENDERER).read_text(encoding='utf-8')
    return sha256_bytes(re.sub(r"^export const FILE_VERSION = .*$", '', t, flags=re.M).encode())


# --- CSS：図の表示に関係する規則を、図ごとに「当たりうる規則」だけ集める
def css_rules(text):
    """[(文脈（@media など）, セレクタ, 本文)]（入れ子の @media に対応する簡単な読み方）"""
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    rules, stack, buf = [], [], []
    for ch in text:
        if ch == '{':
            stack.append(''.join(buf).strip())
            buf = []
        elif ch == '}':
            body = ''.join(buf).strip()
            buf = []
            if stack:
                sel = stack.pop()
                if not sel.startswith('@'):
                    rules.append((' '.join(stack), sel, body))
        elif ch == ';' and not stack:
            buf = []           # @import などの文
        else:
            buf.append(ch)
    return rules


def split_top(s, sep=','):
    out, depth, cur = [], 0, []
    for ch in s:
        if ch in '([':
            depth += 1
        elif ch in ')]':
            depth -= 1
        if ch == sep and depth == 0:
            out.append(''.join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    if ''.join(cur).strip():
        out.append(''.join(cur).strip())
    return out


FIG_CONTAINERS = {'pfig', 'fig-body', 'fv-canvas', 'figview', 'paper', 'zoomable'}
FIG_MARK = re.compile(r'\.(pfig|fig-body|fv-canvas|gplot)\b')
UI_ONLY = re.compile(r'\.(fig-zoom|fig-missing|fig-pending|loading|fv-bar|fv-btns|fv-zoom|fv-close|fv-stage|fv-cap|figview-open)\b|figcaption|\[hidden\]')
ELEMENTS = {'text', 'tspan', 'line', 'path', 'rect', 'circle', 'ellipse', 'polyline', 'polygon', 'g', 'img', 'use', 'image'}


def svg_facts(svg_text, placement=None, role=None):
    root = re.search(r'<svg\b[^>]*>', svg_text)
    root_tag = root.group(0) if root else ''
    return {
        'themed': 'currentColor' in svg_text,
        'root_fill': bool(re.search(r'\sfill="', root_tag)),
        'attrs': set(re.findall(r'\b((?:fill|stroke)="[^"]*")', svg_text)),
        'classes': {c for m in re.findall(r'\bclass="([^"]*)"', svg_text) for c in m.split()},
        'tags': set(re.findall(r'<([a-z][a-zA-Z0-9]*)\b', svg_text)),
        'placement': placement or 'block',
        'role': role,
    }


def selector_applies(sel, F):
    """セレクタ 1 つ（カンマで分けたもの）が、この図に当たりうるか（当たる可能性があれば True：安全側）"""
    if not FIG_MARK.search(sel) or UI_ONLY.search(sel):
        return False
    s = sel.replace(':not(mask *)', '')
    if ':not(.paper)' in s:
        if not F['themed']:
            return False
        s = s.replace(':not(.paper)', '')
    if re.search(r'\.paper\b', s) and F['themed']:
        return False
    if 'svg:not([fill])' in s:
        if F['root_fill']:
            return False
        s = s.replace('svg:not([fill])', 'svg')
    s = re.sub(r':not\([^()]*\)', '', s)
    attrs = re.findall(r'\[((?:fill|stroke)="[^"]*")\]', s)
    if attrs and not any(a in F['attrs'] for a in attrs):
        return False
    s = re.sub(r'\[[^\]]*\]', '', s)
    for c in re.findall(r'\.([a-zA-Z][\w-]*)', s):
        if c in FIG_CONTAINERS:
            continue
        if c.startswith('pl-'):
            if F['placement'] != c[3:]:
                return False
        elif c == 'fig-answer':
            if F['role'] != 'answer':
                return False
        elif c not in F['classes']:
            return False
    s = re.sub(r'::?[\w-]+', ' ', s)
    s = re.sub(r'[.#][\w-]+', ' ', s)
    for t in re.findall(r'\b([a-z][a-z0-9]*)\b', s):
        if t in ELEMENTS and t not in F['tags']:
            return False
    return True


def css_vars(rules):
    """:root・html で定義した CSS 変数 [(文脈, セレクタ, 名前, 値)]。
    ほかの規則の中の変数（.gplot .g-s1 { --c: … } など）は、その規則が当たる図の「当たる規則」に入るので、ここでは集めない"""
    out = []
    for ctx, sel, body in rules:
        if not re.search(r':root|\bhtml\b', sel):
            continue
        for m in re.finditer(r'(--[\w-]+)\s*:\s*([^;]+)', body):
            out.append((ctx, sel, m.group(1), m.group(2).strip()))
    return out


def display_parts(css_text, F):
    """この図の表示に当たりうる CSS 規則と、それが使う CSS 変数の定義（CSS の順）"""
    rules = css_rules(css_text)
    hit, used = [], set()
    for ctx, sel, body in rules:
        alts = [a for a in split_top(sel) if selector_applies(a, F)]
        if alts:
            hit.append(('rule', ctx, ', '.join(alts), body))
            used |= set(re.findall(r'var\((--[\w-]+)', body))
    allv = css_vars(rules)
    todo = set(used)
    while todo:                       # 変数の値が別の変数を使う場合もたどる
        v = todo.pop()
        for _, _, n, val in allv:
            if n == v:
                for w in re.findall(r'var\((--[\w-]+)', val):
                    if w not in used:
                        used.add(w)
                        todo.add(w)
    hit += [('var', ctx, sel, f'{n}: {val}') for ctx, sel, n, val in allv if n in used]
    return hit


def display_version(css_text, F):
    return sha256_bytes(canon(display_parts(css_text, F)))


def placement_of(p, fid):
    for b in p.get('statement', {}).get('blocks', []) + [b for s in p.get('solutions', []) for b in s.get('blocks', [])]:
        if b.get('type') == 'figure' and b.get('ref') == fid:
            return b.get('placement', 'block')
    return 'block'


def figure_deps(d, p, fid, root=ROOT, css_text=None):
    """確認記録に書く依存関係。d：問題のフォルダ"""
    f = next(x for x in p['figures'] if x['id'] == fid)
    svg = Path(d) / f['src']
    text = svg.read_text(encoding='utf-8')
    spec = svg.with_name(svg.name.replace('.svg', '.fig.json'))
    gen = None
    if spec.exists():
        name = strict_read(spec).get('gen')
        gen = {'name': name, 'ver': gen_version(name, root)}
    css_text = css_text if css_text is not None else (root / 'css/style.css').read_text(encoding='utf-8')
    F = svg_facts(text, placement_of(p, fid), f.get('role'))
    return {
        'sha256': sha256_file(svg),
        'spec': sha256_file(spec) if spec.exists() else None,
        'gen': gen,
        'display': display_version(css_text, F),
        'renderer': renderer_version(root),
        'audit': sha256_file(root / AUDIT_TOOL),
    }


def review_shape_errors(rv, i):
    errs = []
    w = f'確認記録 {i} 行目'
    for k in ('pid', 'fig', 'sha256', 'deps'):
        if k not in rv:
            errs.append(('review', f'{w} に {k} がありません'))
    if 'sha256' in rv and not HEX64.match(str(rv['sha256'])):
        errs.append(('review', f'{w} の sha256 が SHA-256 ではありません'))
    deps = rv.get('deps') if isinstance(rv.get('deps'), dict) else {}
    for k in ('display', 'renderer'):
        if not HEX64.match(str(deps.get(k, ''))):
            errs.append(('review', f'{w} の deps.{k} がありません'))
    for who in ('ai', 'human'):
        x = rv.get(who)
        if x is None:
            continue
        if not isinstance(x, dict) or 'at' not in x or not any(k in x for k in ('content', 'display')):
            errs.append(('review', f'{w} の {who} に at と content・display のどちらかが要ります'))
            continue
        for k in ('content', 'display'):
            if k in x and x[k] not in RESULTS:
                errs.append(('review', f'{w} の {who}.{k} は {"・".join(RESULTS)} のどれかです'))
    a = rv.get('auto')
    if a is not None and not (isinstance(a, dict) and 'at' in a and isinstance(a.get('cls'), int)):
        errs.append(('review', f'{w} の auto に at と cls（分類）が要ります'))
    if not any(k in rv for k in ('auto', 'ai', 'human')):
        errs.append(('review', f'{w} に auto・ai・human のどれもありません'))
    return errs


def review_validity(rv, now):
    """1 行の確認記録が今も有効か。now：figure_deps() の値。
    戻り値 {auto, ai.content, ai.display, human.content, human.display: 'valid'|'stale'|None, reasons: [...], notes: [...]}

    無効にする規則（設計 10 章・Phase 1-G の追加仕様 B）：
      SVG のハッシュが違う        → すべて無効（中身が変わった。確認を新しい中身に引き継がない）
      表示（CSS）・描画処理が違う  → 見た目の確認（auto、ai/human の display）だけ無効。中身の確認（content）は有効のまま
      監査の道具が違う            → auto だけ無効
      作図仕様・生成器が違う      → どれも無効にしない（表示されるのは SVG なので）。再現できるかの確認を促す（notes）
    """
    dep = rv.get('deps', {})
    reasons, notes = [], []
    svg_same = rv.get('sha256') == now['sha256']
    if not svg_same:
        reasons.append('SVG のファイルが確認したときと違う')
    disp_same = dep.get('display') == now['display']
    rend_same = dep.get('renderer') == now['renderer']
    if svg_same and not disp_same:
        reasons.append('この図に当たる共通 CSS が変わった')
    if svg_same and not rend_same:
        reasons.append('図の描画処理（figures.js）が変わった')
    audit_same = dep.get('audit') == now['audit']
    if (dep.get('spec') != now['spec']) or ((dep.get('gen') or {}).get('ver') != (now['gen'] or {}).get('ver')):
        notes.append('作図仕様か生成器が変わった：node tools/geofig.mjs --check で SVG が作り直せるか確かめる（確認は無効にしない）')
    look = svg_same and disp_same and rend_same
    out = {'reasons': reasons, 'notes': notes}
    if 'auto' in rv:
        out['auto'] = 'valid' if (look and audit_same) else 'stale'
        if look and not audit_same:
            reasons.append('監査の道具が変わった（auto だけ無効）')
    for who in ('ai', 'human'):
        x = rv.get(who) or {}
        if 'content' in x:
            out[f'{who}.content'] = 'valid' if svg_same else 'stale'
        if 'display' in x:
            out[f'{who}.display'] = 'valid' if look else 'stale'
    return out


def figure_status(reviews, pid, fid, now):
    """その図の確認の状態。各欄は、今も有効な記録のうち最後のものを使う"""
    st = {'auto': None, 'ai.content': None, 'ai.display': None, 'human.content': None, 'human.display': None, 'stale': [], 'notes': []}
    for i, rv in enumerate(reviews, 1):
        if rv.get('pid') != pid or rv.get('fig') != fid:
            continue
        v = review_validity(rv, now)
        for k in ('auto', 'ai.content', 'ai.display', 'human.content', 'human.display'):
            if v.get(k) == 'valid':
                who, _, asp = k.partition('.')
                st[k] = rv[who] if not asp else {'result': rv[who][asp], 'at': rv[who]['at'], 'by': rv[who].get('by'), 'line': i}
            elif v.get(k) == 'stale':
                st['stale'].append((i, k, v['reasons']))
        st['notes'] += v['notes']
    # 人の確認済み：有効な人の記録で、中身も見た目も ok のときだけ（AI の確認は数えない）
    st['human_ok'] = bool(st['human.content'] and st['human.content']['result'] == 'ok'
                          and st['human.display'] and st['human.display']['result'] == 'ok')
    return st


# ---------------------------------------------------------------- まとめて検査
def load_all(content=CONTENT):
    """problem.json を厳しく読む（キーの重複は誤り）→ ({pid: (フォルダ, 問題)}, 誤り)"""
    probs, errs = {}, []
    for d in problem_dirs(content):
        try:
            p = strict_read(d / 'problem.json')
        except (DuplicateKeyError, ValueError) as e:
            errs.append(('json', str(e)))
            continue
        probs[p['id']] = (d, p)
    return probs, errs


def read_ledger(content=CONTENT):
    p = Path(content) / 'figure_replacements.json'
    return strict_read(p) if p.exists() else {'schema': LEDGER_SCHEMA, 'head': GENESIS, 'entries': []}


def read_reviews(content=CONTENT):
    p = Path(content) / 'figure_reviews.json'
    return strict_read(p) if p.exists() else {'schema': REVIEW_SCHEMA, 'reviews': []}


def check_all(content=CONTENT):
    """置換関係（R1〜R7）・台帳（R8 とハッシュの鎖）・確認記録の形を検査 → [(規則, 説明)]（空なら合格）"""
    content = Path(content)
    probs, errs = load_all(content)
    for pid, (d, p) in probs.items():
        errs += [(r, f'{pid}：{m}') for r, m in relation_errors(p, d)]
    try:
        ledger = read_ledger(content)
        errs += ledger_errors(ledger, probs)
    except (DuplicateKeyError, ValueError) as e:
        errs.append(('json', str(e)))
    try:
        R = read_reviews(content)
        if R.get('schema') != REVIEW_SCHEMA or not isinstance(R.get('reviews'), list):
            errs.append(('review', f'確認記録の schema が {REVIEW_SCHEMA} ではありません'))
        else:
            for i, rv in enumerate(R['reviews'], 1):
                errs += review_shape_errors(rv, i)
                pid, fid = rv.get('pid'), rv.get('fig')
                if pid not in probs or fid not in {f['id'] for f in probs[pid][1].get('figures', [])}:
                    errs.append(('review', f'確認記録 {i} 行目の図 {pid}/{fid} がありません'))
    except (DuplicateKeyError, ValueError) as e:
        errs.append(('json', str(e)))
    return errs


# ---------------------------------------------------------------- 配布物の検査（build_data.py・build_dist.py が使う）
def verify_output(out, content=CONTENT):
    """書き出した data/ に、現行図だけが 1 対 1 で入っているか → [説明]（空なら合格）
      ・本文の HTML（問題文・解説・別解）の data-fig がすべて、その問題の figs にある
      ・figs のキーは現行図だけ（前の図が入っていない）
      ・figs の src と data/assets/<問題ID>/ のファイルが 1 対 1（前の図のファイル・余分なファイルが無い）"""
    out = Path(out)
    probs, _ = load_all(content)
    errs = []
    seen_files = set()
    for f in sorted(out.glob('f-*.json')):
        bodies = json.loads(f.read_text(encoding='utf-8'))
        for pid, b in bodies.items():
            if pid == '_meta':
                continue
            figs = b.get('figs', {})
            html = b.get('q', '') + b.get('s', '') + ''.join(a.get('html', '') for a in b.get('alt', []))
            for r in re.findall(r'data-fig="([^"]+)"', html):
                if r not in figs:
                    errs.append(f'{pid}：本文が図 {r} を参照していますが、figs にありません')
            old = superseded_ids(probs[pid][1]) if pid in probs else set()
            for k, info in figs.items():
                if k in old:
                    errs.append(f'{pid}：前の図 {k} が配布物の figs に入っています')
                if info.get('src'):
                    seen_files.add(info['src'])
                    if not (out.parent / info['src']).exists() and not (out / info['src'].split('data/', 1)[-1]).exists():
                        errs.append(f'{pid}：図 {k} のファイル {info["src"]} がありません')
    assets = out / 'assets'
    if assets.exists():
        for fp in sorted(assets.rglob('*')):
            if fp.is_file():
                rel = 'data/' + str(fp.relative_to(out)).replace('\\', '/')
                if rel not in seen_files:
                    errs.append(f'配布物に、どの問題からも使われていない図のファイル {rel} があります（前の図の混入）')
    return errs


# ---------------------------------------------------------------- CLI
def main():
    a = sys.argv[1:]
    cmd = a[0] if a else 'check'
    if cmd == 'check':
        errs = check_all()
        probs, _ = load_all()
        n_sb = sum(len(superseded_ids(p)) for _, p in probs.values())
        L, R = read_ledger(), read_reviews()
        print(f'図の置換関係を検査：問題 {len(probs)}問・前の図 {n_sb}枚・台帳 {len(L["entries"])}行・確認記録 {len(R["reviews"])}行、誤り {len(errs)}件')
        for r, m in errs[:60]:
            print(f'  [{r}] {m}')
        sys.exit(1 if errs else 0)
    if cmd == 'deps':
        probs, _ = load_all()
        d, p = probs[a[1]]
        print(json.dumps(figure_deps(d, p, a[2]), ensure_ascii=False, indent=1))
        return
    if cmd == 'status':
        probs, _ = load_all()
        R = read_reviews()
        keys = sorted({(rv['pid'], rv['fig']) for rv in R['reviews']})
        for pid, fid in keys:
            d, p = probs[pid]
            st = figure_status(R['reviews'], pid, fid, figure_deps(d, p, fid))
            print(f'{pid}/{fid}：人の確認済み {"はい" if st["human_ok"] else "いいえ"}')
            for i, k, why in st['stale']:
                print(f'    無効 {i}行目 {k}：{"／".join(why)}')
            for n in sorted(set(st['notes'])):
                print(f'    注意：{n}')
        print(f'確認記録のある図 {len(keys)}枚')
        return
    if cmd == 'impact':
        old_css = Path(a[1]).read_text(encoding='utf-8')
        new_css = (ROOT / 'css/style.css').read_text(encoding='utf-8')
        probs, _ = load_all()
        hit, total = [], 0
        for pid, (d, p) in sorted(probs.items()):
            for f in current_figures(p):
                if f.get('format') != 'svg':
                    continue
                total += 1
                F = svg_facts((d / f['src']).read_text(encoding='utf-8'), placement_of(p, f['id']), f.get('role'))
                if display_version(old_css, F) != display_version(new_css, F):
                    hit.append(f'{pid}/{f["id"]}')
        print(f'表示の確認が無効になる図 {len(hit)}枚／現行図 {total}枚')
        for h in hit[:40]:
            print('  ', h)
        return
    sys.exit(__doc__)


if __name__ == '__main__':
    main()
