"""図の置換関係・台帳・図ごとの確認記録の検査（tools/figure_registry.py）の単体テスト（Phase 1-G）
    python3 tests/figure_registry.test.py

小さな一時の content/ を作って試す（リポジトリの問題データ・図は変えない）。設計：docs/figure-id-replacement-design.md の 6・9〜12 章
"""
import copy
import hashlib
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / 'tests'))
import figure_registry as FR  # noqa: E402
import figure_fixture as FX  # noqa: E402

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    if not cond:
        bad += 1
        print('FAIL', msg)


SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><text x="5" y="20" fill="currentColor">{t}</text></svg>'


def problem(pid, figs, q_refs, s_refs=()):
    return {'id': pid, 'statement': {'blocks': [{'type': 'text', 'tex': '図を見て答えよ。'}] + [{'type': 'figure', 'ref': r} for r in q_refs]},
            'answer': {'parts': [{'id': 'main', 'tex': '1'}]},
            'solutions': [{'id': 's1', 'kind': 'main', 'blocks': [{'type': 'text', 'tex': '解説。'}] + [{'type': 'figure', 'ref': r} for r in s_refs]}],
            'figures': figs, 'quality': {'status': 'published', 'checks': {'schema': True, 'human': False}}}


def fig(fid, role='question', sb=None, fmt='svg'):
    f = {'id': fid, 'role': role, 'kind': 'diagram', 'format': fmt, 'src': f'{fid}.svg', 'alt': f'図 {fid} の説明'}
    if sb is not None:
        f['supersededBy'] = sb
    return f


def make(tmp, probs, ledger=None, reviews=None, raw=None):
    """一時の content/ を作る。probs：[問題]。raw：{問題ID: problem.json の文字列}（重複キーの試験用）"""
    c = Path(tmp) / 'content'
    if c.exists():
        shutil.rmtree(c)
    for p in probs:
        d = c / 'problems' / p['id'][:3] / p['id']
        d.mkdir(parents=True)
        (d / 'problem.json').write_text((raw or {}).get(p['id']) or json.dumps(p, ensure_ascii=False, indent=1), encoding='utf-8')
        for f in p['figures']:
            (d / f['src']).write_text(SVG.format(t=f['id']), encoding='utf-8')
    if ledger is not None:
        (c / 'figure_replacements.json').write_text(json.dumps(ledger, ensure_ascii=False), encoding='utf-8')
    if reviews is not None:
        (c / 'figure_reviews.json').write_text(json.dumps(reviews, ensure_ascii=False), encoding='utf-8')
    return c


def rules(errs):
    return sorted({r for r, _ in errs})


tmp = tempfile.mkdtemp(prefix='gaia-figreg-')
try:
    # ---- 今のリポジトリ：誤り 0（台帳・確認記録は空）
    ok(FR.check_all(ROOT / 'content') == [], '今の content/ は置換関係・台帳・確認記録の誤り 0')

    # ---- 重複した JSON のキーを拒否する
    try:
        FR.strict_loads('{"id": "a", "id": "b"}', 'x')
        ok(False, '重複キーを拒否する')
    except FR.DuplicateKeyError as e:
        ok('"id"' in str(e), f'重複キーを拒否する（{e}）')
    p = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2')], ['q-fig-v2'])
    text = json.dumps(p, ensure_ascii=False).replace('"supersededBy": "q-fig-v2"', '"supersededBy": "q-fig-v2", "supersededBy": "q-fig-v3"')
    c = make(tmp, [p], raw={p['id']: text})
    ok(any(r == 'json' and 'supersededBy' in m for r, m in FR.check_all(c)), 'problem.json の supersededBy の重複キーを見つける（普通の json.load では後ろの値で上書きされて見えない）')
    c = make(tmp, [problem('AAA-BBB-001', [fig('q-fig')], ['q-fig'])])
    (c / 'figure_replacements.json').write_text('{"schema": "gaia.figure-replacements/1", "head": "0", "head": "1", "entries": []}', encoding='utf-8')
    ok(any(r == 'json' for r, _ in FR.check_all(c)), '台帳の重複キーを見つける')

    # ---- R1〜R7（台帳とそろった正しい置換を基準に、1 つずつ壊す）
    def replaced(pid='AAA-BBB-001', role='question'):
        return problem(pid, [fig('q-fig', role, sb='q-fig-v2'), fig('q-fig-v2', role)], ['q-fig-v2'] if role == 'question' else [], ['q-fig-v2'] if role == 'answer' else [])

    def ledger_for(c, items):
        """items：[(pid, old, new, action)]。台帳をハッシュの鎖つきで書く"""
        L = {'schema': FR.LEDGER_SCHEMA, 'head': FR.GENESIS, 'entries': []}
        for pid, old, new, act in items:
            d = next(x for x in (c / 'problems').glob(f'*/{pid}'))
            P = json.loads((d / 'problem.json').read_text(encoding='utf-8'))
            role = next(f['role'] for f in P['figures'] if f['id'] == old)
            e = {'seq': len(L['entries']) + 1, 'prev': L['head'], 'pid': pid, 'old': old, 'new': new, 'role': role, 'action': act, 'at': '2026-12-21',
                 'files': {'old': FR.sha256_file(d / f'{old}.svg'), 'new': FR.sha256_file(d / f'{new}.svg')}}
            L['entries'].append(e)
            L['head'] = FR.entry_hash(e)
        (c / 'figure_replacements.json').write_text(json.dumps(L, ensure_ascii=False), encoding='utf-8')
        return L

    c = make(tmp, [replaced()])
    ledger_for(c, [('AAA-BBB-001', 'q-fig', 'q-fig-v2', 'replace')])
    ok(FR.check_all(c) == [], f'正しい置換（台帳つき）は誤り 0 {FR.check_all(c)}')
    c = make(tmp, [replaced()])
    ok(rules(FR.check_all(c)) == ['R8'], f'台帳に無い置換関係は R8 {rules(FR.check_all(c))}')

    def only(p):
        return rules(FR.relation_errors(p))
    P = replaced(); P['figures'][0]['supersededBy'] = ['q-fig-v2']
    ok('R1' in only(P), 'R1：置換先が文字列 1 つでない')
    P = replaced(); P['figures'][0]['supersededBy'] = 'q-fig-v9'
    ok('R2' in only(P), 'R2：置換先が実在しない')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2', role='answer')], [], ['q-fig-v2'])
    ok('R2' in only(P), 'R2：置換先の役割が違う')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2', fmt='png')], ['q-fig-v2'])
    ok('R2' in only(P), 'R2：置換先の形式が違う')
    c = make(tmp, [replaced()]); dd = next((c / 'problems').glob('*/AAA-BBB-001')); (dd / 'q-fig-v2.svg').unlink()
    ok('R2' in rules(FR.relation_errors(json.loads((dd / 'problem.json').read_text()), dd)), 'R2：置換先のファイルが無い')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig')], [])
    ok('R3' in only(P), 'R3：自分自身を置換先にする')
    P = problem('AAA-BBB-001', [fig('a', sb='b'), fig('b', sb='a'), fig('c')], ['c'])
    ok('R3' in only(P), 'R3：循環 a→b→a')
    P = problem('AAA-BBB-001', [fig('a', sb='c'), fig('b', sb='c'), fig('c')], ['c'])
    ok('R4' in only(P), 'R4：2 つの図が同じ置換先')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2')], ['q-fig', 'q-fig-v2'])
    ok('R6' in only(P), 'R6：問題文が前の図を参照する')
    P = problem('AAA-BBB-001', [fig('a-fig', 'answer', sb='a-fig-v2'), fig('a-fig-v2', 'answer')], [], ['a-fig'])
    ok('R6' in only(P), 'R6：解説が前の図を参照する')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2')], [])
    P['statement']['blocks'].append({'type': 'parts', 'items': [{'id': '1', 'tex': 'x', 'figures': ['q-fig']}]})
    ok('R6' in only(P), 'R6：小問が前の図を参照する')
    P = problem('AAA-BBB-001', [fig('q-fig', sb='q-fig-v2'), fig('q-fig-v2')], [])
    ok('R7' in only(P), 'R7：現行図がどこからも参照されない')
    ok(only(replaced()) == [], '前の図は「どこからも参照されない」の誤りにしない')

    # ---- 連鎖：7 段・8 段は通り、9 段は誤り。最終的な現行図に 1 つに決まる
    def chain(k):
        ids = ['q-fig'] + [f'q-fig-v{i}' for i in range(2, k + 2)]
        return problem('AAA-BBB-001', [fig(a, sb=b) for a, b in zip(ids, ids[1:])] + [fig(ids[-1])], [ids[-1]]), ids
    for k in (7, 8):
        P, ids = chain(k)
        figs = {f['id']: f for f in P['figures']}
        ok(only(P) == [] and FR.resolve(figs, 'q-fig') == (ids[-1], k) and all(FR.resolve(figs, x)[0] == ids[-1] for x in ids),
           f'{k} 段の連鎖は通り、どこからでも現行図 {ids[-1]} に解決する')
    P, ids = chain(9)
    ok('R5' in only(P), '9 段の連鎖は R5 の誤り')
    try:
        FR.resolve({f['id']: f for f in P['figures']}, 'q-fig')
        ok(False, '9 段の連鎖は resolve でも止まる')
    except FR.ChainError as e:
        ok('8 段' in str(e), f'9 段の連鎖は resolve でも止まる（{e}）')

    # ---- 台帳：再生・差し戻し・もう一度置換・ハッシュの鎖・改変の検出
    c = make(tmp, [problem('AAA-BBB-001', [fig('q-fig')], ['q-fig'])])
    FX.replace(c, 'AAA-BBB-001', 'q-fig', 'q-fig-v2')
    ok(FR.check_all(c) == [], f'テスト用の置換（台帳つき）は誤り 0 {FR.check_all(c)[:3]}')
    FX.revert(c, 'AAA-BBB-001', 'q-fig', 'q-fig-v2')
    pr = FR.strict_read(next((c / 'problems').glob('*/AAA-BBB-001')) / 'problem.json')
    ok(FR.check_all(c) == [] and {f['id']: f.get('supersededBy') for f in pr['figures']} == {'q-fig': None, 'q-fig-v2': 'q-fig'}
       and [b['ref'] for b in pr['statement']['blocks'] if b['type'] == 'figure'] == ['q-fig'], '差し戻すと参照が前の図に戻り、新しい図に印が付く（誤り 0）')
    ok(FR.ledger_ref_map(FR.read_ledger(c)) == {}, '差し戻したあとは、読みかえる参照が無い（差し戻しをさかのぼらない）')
    FX.replace(c, 'AAA-BBB-001', 'q-fig', 'q-fig-v2')
    ok(FR.check_all(c) == [], '差し戻した図へ、もう一度置換できる（誤り 0）')
    FX.replace(c, 'AAA-BBB-001', 'q-fig-v2', 'q-fig-v3')
    L = FR.read_ledger(c)
    ok(FR.check_all(c) == [] and len(L['entries']) == 4 and FR.ledger_ref_map(L) == {('AAA-BBB-001', 'q-fig-v3'): 'q-fig'},
       '連鎖 q-fig→v2→v3 を台帳からさかのぼると、v0.4.1 の図 ID（q-fig）に戻る')
    good = json.loads((c / 'figure_replacements.json').read_text(encoding='utf-8'))

    def tampered(fn):
        L2 = copy.deepcopy(good)
        fn(L2)
        (c / 'figure_replacements.json').write_text(json.dumps(L2, ensure_ascii=False), encoding='utf-8')
        e = FR.check_all(c)
        (c / 'figure_replacements.json').write_text(json.dumps(good, ensure_ascii=False), encoding='utf-8')
        return ' '.join(m for _, m in e)
    ok('prev' in tampered(lambda L: L['entries'][0].update(at='2026-01-01')), '前の行を書きかえると prev の鎖で見つかる')
    ok('head' in tampered(lambda L: L['entries'][-1].update(note='x')), '最後の行を書きかえると head で見つかる')
    ok('head' in tampered(lambda L: L['entries'].pop()), '最後の行を消すと head と R8 で見つかる')
    ok('seq' in tampered(lambda L: L['entries'].pop(1)), '途中の行を消すと seq・prev で見つかる')
    ok('seq' in tampered(lambda L: L['entries'].reverse()), '行を入れかえると見つかる')
    ok('ありません' in tampered(lambda L: L['entries'][0].update(old='q-fig-x')), '台帳の図 ID が無い')
    d1 = next((c / 'problems').glob('*/AAA-BBB-001'))
    orig = (d1 / 'q-fig.svg').read_text(encoding='utf-8')
    (d1 / 'q-fig.svg').write_text(orig.replace('</svg>', '<!-- x --></svg>'), encoding='utf-8')
    ok(any('置換したときから変わっています' in m for _, m in FR.check_all(c)), '前の図のファイルを変えると見つかる')
    (d1 / 'q-fig.svg').write_text(orig, encoding='utf-8')
    pj = json.loads((d1 / 'problem.json').read_text(encoding='utf-8'))
    pj2 = copy.deepcopy(pj); pj2['figures'] = [f for f in pj2['figures'] if f['id'] != 'q-fig']
    (d1 / 'problem.json').write_text(json.dumps(pj2, ensure_ascii=False), encoding='utf-8')
    e = FR.check_all(c)
    ok(any('前の図・置換の記録は消さない' in m for _, m in e) and any(r == 'R8' for r, _ in e), '前の図の項目を消すと見つかる（履歴を短くするために消さない）')
    (d1 / 'problem.json').write_text(json.dumps(pj, ensure_ascii=False), encoding='utf-8')
    ok(FR.check_all(c) == [], '元に戻すと誤り 0')

    # ---- 図ごとの確認記録：形・依存関係・無効になる範囲
    c = make(tmp, [problem('AAA-BBB-001', [fig('q-fig')], ['q-fig'])])
    d1 = next((c / 'problems').glob('*/AAA-BBB-001'))
    P1 = FR.strict_read(d1 / 'problem.json')
    now = FR.figure_deps(d1, P1, 'q-fig')
    rv = {'pid': 'AAA-BBB-001', 'fig': 'q-fig', 'sha256': now['sha256'], 'deps': {k: now[k] for k in ('spec', 'gen', 'display', 'renderer', 'audit')},
          'auto': {'at': '2026-12-21', 'tool': 'audit_figures.mjs', 'cls': 1, 'issues': []},
          'ai': {'at': '2026-12-21', 'model': 'test', 'content': 'ok', 'display': 'ok'},
          'human': {'at': '2026-12-22', 'by': 'tester', 'content': 'ok', 'display': 'ok'}}
    c2 = make(tmp, [problem('AAA-BBB-001', [fig('q-fig')], ['q-fig'])], reviews={'schema': FR.REVIEW_SCHEMA, 'reviews': [rv]})
    ok(FR.check_all(c2) == [], f'正しい確認記録は誤り 0 {FR.check_all(c2)[:2]}')
    ok(FR.review_shape_errors({'pid': 'A', 'fig': 'b', 'sha256': 'x', 'deps': {}}, 1) != [], '形の正しくない確認記録を見つける')
    ok(FR.review_shape_errors({**rv, 'human': {'at': '2026-12-22', 'content': 'good'}}, 1) != [], '結果は ok・fix・reject のどれか')
    st = FR.figure_status([rv], 'AAA-BBB-001', 'q-fig', now)
    ok(st['human_ok'] and st['human.content']['by'] == 'tester' and not st['stale'], '有効な記録：人の確認済み・確認者を引ける')
    ai_only = {k: v for k, v in rv.items() if k != 'human'}
    ok(not FR.figure_status([ai_only], 'AAA-BBB-001', 'q-fig', now)['human_ok'], 'AI の確認だけでは人の確認済みにならない')
    # SVG を変える → すべて無効（新しい中身に引き継がない）
    now2 = {**now, 'sha256': hashlib.sha256(b'changed').hexdigest()}
    v = FR.review_validity(rv, now2)
    ok(all(v[k] == 'stale' for k in ('auto', 'ai.content', 'ai.display', 'human.content', 'human.display')) and not FR.figure_status([rv], 'AAA-BBB-001', 'q-fig', now2)['human_ok'],
       'SVG が変わると、自動・AI・人の確認がすべて無効（引き継がない）')
    # 表示（当たる CSS）だけが変わる → 見た目の確認だけ無効、中身の確認は有効
    v = FR.review_validity(rv, {**now, 'display': '1' * 64})
    ok(v['human.content'] == 'valid' and v['ai.content'] == 'valid' and v['human.display'] == 'stale' and v['auto'] == 'stale' and '共通 CSS' in ' '.join(v['reasons']),
       '当たる CSS が変わると、見た目の確認（auto・display）だけ無効で、中身の確認（content）は有効')
    v = FR.review_validity(rv, {**now, 'renderer': '2' * 64})
    ok(v['human.display'] == 'stale' and v['human.content'] == 'valid', '描画処理（figures.js）が変わると見た目の確認だけ無効')
    v = FR.review_validity(rv, {**now, 'audit': '3' * 64})
    ok(v['auto'] == 'stale' and v['human.display'] == 'valid' and v['ai.display'] == 'valid', '監査の道具が変わると auto だけ無効')
    v = FR.review_validity(rv, {**now, 'spec': '4' * 64, 'gen': {'name': 'plot', 'ver': '5' * 64}})
    ok(all(v[k] == 'valid' for k in ('auto', 'ai.content', 'human.content', 'human.display')) and v['notes'], '作図仕様・生成器が変わっても無効にしない（再現の確認を促す注意だけ）')
    # 問題ごとの確認状態は変えない・ファイルを書きかえない
    before = {p: p.read_bytes() for p in c2.rglob('*') if p.is_file()}
    FR.check_all(c2); FR.figure_status([rv], 'AAA-BBB-001', 'q-fig', now2)
    ok(before == {p: p.read_bytes() for p in c2.rglob('*') if p.is_file()}, '検査・状態の計算はファイルを書きかえない（問題の quality も変えない）')
    rv2 = {**rv, 'fig': 'q-nothing'}
    c3 = make(tmp, [problem('AAA-BBB-001', [fig('q-fig')], ['q-fig'])], reviews={'schema': FR.REVIEW_SCHEMA, 'reviews': [rv2]})
    ok(any('q-nothing' in m for _, m in FR.check_all(c3)), '確認記録の図が無ければ誤り')

    # ---- 生成器の版：使うファイルだけを見る
    ok(FR.gen_version('plot') != FR.gen_version('weather') and 'js/lab/model/plot.js' in FR.js_closure('js/lab/model/graphs.js'),
       '生成器ごとに版を分ける（graphs.js は plot.js も含む）')

    # ---- 共通 CSS の変更の影響範囲（今の 401 枚で）
    css = (ROOT / 'css/style.css').read_text(encoding='utf-8')
    probs, _ = FR.load_all()
    facts = {}
    for pid, (d, p) in probs.items():
        for f in FR.current_figures(p):
            t = (d / f['src']).read_text(encoding='utf-8')
            facts[f'{pid}/{f["id"]}'] = (FR.svg_facts(t, FR.placement_of(p, f['id']), f.get('role')), t)

    def impacted(old_css):
        return {k for k, (F, _) in facts.items() if FR.display_version(old_css, F) != FR.display_version(css, F)}
    ok(impacted(css) == set(), '同じ CSS なら影響 0 枚')
    # (1) Phase 1-D で足したダークモードの規則を外した CSS（＝af6ab75 の CSS）から今の CSS に変えたとき
    before_1d = re.sub(r'/\* fill を書いていない文字.*?\n(?=\n/\* 図（本文中の枠)', '', css, flags=re.S)
    ok(before_1d != css and 'svg:not([fill])' not in before_1d and '[fill="#1f5fbf"]' not in before_1d, '比べる CSS（Phase 1-D の規則を外したもの）を作れる')
    hit = impacted(before_1d)
    pal = ('fill="#1f5fbf"', 'fill="#c0392b"', 'fill="#2e8b57"', 'stroke="#1f5fbf"', 'stroke="#c0392b"', 'stroke="#2e8b57"')
    expect = {k for k, (F, _) in facts.items() if F['themed'] and (not F['root_fill'] or any(a in F['attrs'] for a in pal))}
    paper = {k for k, (F, _) in facts.items() if not F['themed']}
    ok(hit == expect, f'Phase 1-D の CSS の影響は、色が明暗で変わる図のうち root に fill が無いか青・赤・緑を使う図だけ（{len(hit)}枚／{len(facts)}枚、予想 {len(expect)}枚）')
    ok(not (hit & paper) and len(hit) < len(facts), f'白い紙の上の図（{len(paper)}枚）は影響を受けず、すべての図を一律に無効にしない')
    # (2) グラフの系列 5 の色だけを変える → その系列を使う図だけ
    css_s5 = css.replace('.gplot .g-s5 {', '.gplot .g-s5 { opacity: .9;', 1)
    hit5 = {k for k, (F, _) in facts.items() if FR.display_version(css_s5, F) != FR.display_version(css, F)}
    use5 = {k for k, (F, _) in facts.items() if 'g-s5' in F['classes']}
    ok(css_s5 != css and hit5 and hit5 == use5, f'グラフの系列 5 の規則を変えると、系列 5 を使う図（{len(hit5)}枚）だけ')
    # (3) ダークモードの系列 1 の色（変数）を変える → 系列 1 を使う図だけ
    m = re.search(r'--fig-s1:\s*#7fa8f0', css)
    css_v = css[:m.start()] + '--fig-s1: #80a8f0' + css[m.end():] if m else css
    hitv = {k for k, (F, _) in facts.items() if FR.display_version(css_v, F) != FR.display_version(css, F)}
    ok(m and hitv and all(('g-s1' in facts[k][0]['classes']) or any('1f5fbf' in a for a in facts[k][0]['attrs']) for k in hitv),
       f'ダークの系列 1 の色（変数）を変えると、系列 1 の色を使う図（{len(hitv)}枚）だけ')
    # (4) ボタンなど図でない部品の規則を変えても影響 0
    css_ui = css.replace('figure.pfig .fig-zoom {', 'figure.pfig .fig-zoom { opacity: .9;', 1)
    ok(impacted(css_ui) == set(), '拡大ボタンの規則を変えても、図の確認は無効にならない')
    # (5) 図の枠全体の規則を変える → すべての図（本当に全部に効く変更だけが全部になる）
    css_all = css.replace('figure.pfig .fig-body svg {', 'figure.pfig .fig-body svg { image-rendering: auto;', 1)
    ok(impacted(css_all) == set(facts), '図の枠全体に効く規則を変えると、すべての図が対象')
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'figure_registry.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
