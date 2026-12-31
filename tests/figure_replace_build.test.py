"""図の置換とビルドの通しのテスト（Phase 1-G。設計：docs/figure-id-replacement-design.md の 6・11・12 章）
    python3 tests/figure_replace_build.test.py                 テスト
    python3 tests/figure_replace_build.test.py --write-golden  tests/golden/problem-text-split.json を作り直す（文章を変えたときだけ）

content/ の一時コピーで図を置換して data/ を作り、次を確かめる（リポジトリの問題データ・図・data/ は変えない）：
  ・配布物には現行図だけが 1 対 1 で入り、前の図・前の図のファイルが無い。本文の参照はすべて現行図
  ・同じ名前の新しい図（q-fig-v2）を 2 問が持っても、それぞれの図が出る
  ・v0.4.1 互換の文章ハッシュは台帳の置換だけを読みかえて一致し、台帳の外の変更・文章・段落の順の変更は見つける
  ・問題ごとの文章・構造のハッシュと図参照のハッシュ（新しい golden）
  ・置換関係の誤り・重複キーではビルドが data/ に触る前に止まる。混入した前の図を見つける
  ・差し戻すと、本文と図が置換前と同じになる
"""
import copy
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / 'tests'))
import build_data as BD  # noqa: E402
import content_lib  # noqa: E402
import figure_fixture as FX  # noqa: E402
import figure_registry as FR  # noqa: E402

GOLD_SPLIT = ROOT / 'tests/golden/problem-text-split.json'
GOLD_COMPAT = (ROOT / 'tests/golden/problem-text.sha256').read_text().strip()
REPL = [('ATM-OCN-034', 'q-fig', 'q-fig-v2'), ('SOL-MAG-024', 'q-fig', 'q-fig-v2'), ('GEO-FOS-023', 'a-graph', 'a-graph-v2')]

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    if not cond:
        bad += 1
        print('FAIL', msg)


def probs_of(content):
    return [p for _, p in content_lib.load_problems(content)]


def split_all(probs, refmap=None):
    return {p['id']: list(FR.split_text_hashes(p, refmap)) for p in probs}


real = probs_of(ROOT / 'content')
if '--write-golden' in sys.argv:
    GOLD_SPLIT.write_text(json.dumps({'note': '問題ごとの文章・構造のハッシュと図参照のハッシュ（tools/figure_registry.py split_text_hashes。設計 11.2）。'
                                      '[文章・構造, 図参照]。文章を変えたときだけ tests/figure_replace_build.test.py --write-golden で作り直す',
                                      'problems': split_all(real)}, ensure_ascii=False, indent=0) + '\n', encoding='utf-8')
    print('tests/golden/problem-text-split.json を書きました')
    sys.exit(0)

GOLD = json.loads(GOLD_SPLIT.read_text(encoding='utf-8'))['problems']
ok(split_all(real) == GOLD and len(GOLD) == len(real), f'今の {len(real)}問の文章・構造と図参照のハッシュが golden と一致')
ok(FR.compat_text_hash(real, FR.read_ledger()) == GOLD_COMPAT, '今の問題の v0.4.1 互換の文章ハッシュが golden と一致')


def load_bodies(out):
    B = {}
    for f in sorted(Path(out).glob('f-*.json')):
        for pid, b in json.loads(f.read_text(encoding='utf-8')).items():
            if pid != '_meta':
                B[pid] = b
    return B


REPO_BODIES = load_bodies(ROOT / 'data')
tmp = Path(tempfile.mkdtemp(prefix='gaia-figbuild-'))
try:
    c = tmp / 'content'
    shutil.copytree(ROOT / 'content', c)
    for pid, old, new in REPL:
        FX.replace(c, pid, old, new)
    ok(FR.check_all(c) == [], f'置換した一時コピーは置換関係・台帳の誤り 0 {FR.check_all(c)[:3]}')

    # ---- ビルド：現行図だけ
    out = tmp / 'data'
    r = BD.build(c, out)
    B = load_bodies(out)
    ok(r['figures'] == 401 and r['dataVersion'] != json.loads((ROOT / 'data/index.json').read_text())['dataVersion'],
       f'置換後も図は 401 枚（前の図は数えない）・データの版が変わる（{r["figures"]}）')
    for pid, old, new in REPL:
        b = B[pid]
        html = b['q'] + b['s']
        d = FX.find(c, pid)
        old_asset = BD.asset_name(d / f'{old}.svg')
        files = sorted(p.name for p in (out / 'assets' / pid).iterdir())
        ok(set(b['figs']) == {new} and f'data-fig="{new}"' in html and f'data-fig="{old}"' not in html,
           f'{pid}：figs と本文の参照は新しい図 {new} だけ')
        ok(files == [Path(b['figs'][new]['src']).name] and old_asset not in files and not list(out.rglob(old_asset)),
           f'{pid}：配布物の図のファイルは新しい図 1 つだけ（前の図 {old_asset} が無い）')
    fos = B['GEO-FOS-023']
    ok(fos['figs']['a-graph-v2']['role'] == 'answer' and 'a-graph' not in fos['q'] and 'data-fig="a-graph-v2"' in fos['s'],
       '解答図の置換：解説に新しい図、問題文に解答図が無い（答え合わせ前に出ない）')
    s1, s2 = B['ATM-OCN-034']['figs']['q-fig-v2']['src'], B['SOL-MAG-024']['figs']['q-fig-v2']['src']
    ok(s1 != s2 and '/ATM-OCN-034/' in s1 and '/SOL-MAG-024/' in s2, '同じ名前の新しい図（q-fig-v2）を 2 問が持っても、それぞれの問題の図を指す')
    ok(FR.verify_output(out, c) == [], '書き出した data/ の検査（本文の参照・figs・ファイルが 1 対 1）')
    others = [pid for pid in REPO_BODIES if pid not in {x[0] for x in REPL} and REPO_BODIES[pid] != B.get(pid)]
    ok(not others, f'置換しない問題の本文・図は、今の data/ と同じ（違い {others[:3]}）')
    for pid, old, new in REPL:
        d = FX.find(c, pid)
        P = FR.strict_read(d / 'problem.json')
        f_old = next(f for f in P['figures'] if f['id'] == old)
        e = next(e for e in FR.read_ledger(c)['entries'] if e['pid'] == pid)
        ok(f_old.get('supersededBy') == new and FR.sha256_file(d / f_old['src']) == e['files']['old'] == FR.sha256_file(ROOT / 'content' / d.relative_to(c) / f_old['src']),
           f'{pid}：前の図 {old} は項目もファイルも残り、台帳のハッシュ・リポジトリの図と同じ')

    # ---- 文章ハッシュ
    P2 = probs_of(c)
    L = FR.read_ledger(c)
    ok(FR.compat_text_hash(P2) != GOLD_COMPAT, '置換後、読みかえないと v0.4.1 互換のハッシュは一致しない')
    ok(FR.compat_text_hash(P2, L) == GOLD_COMPAT, '台帳の置換だけを読みかえると v0.4.1 互換のハッシュが一致する')
    S2 = split_all(P2)
    ok(all(S2[k][0] == GOLD[k][0] for k in GOLD), '置換で、全問の文章・構造のハッシュは変わらない')
    ok({k for k in GOLD if S2[k][1] != GOLD[k][1]} == {x[0] for x in REPL}, '図参照のハッシュは、置換した問題だけ変わる')
    ok(split_all(P2, FR.ledger_ref_map(L)) == GOLD, '図参照のハッシュも、台帳の置換を読みかえると golden に戻る')

    def mutate(fn):
        Q = copy.deepcopy(P2)
        fn({p['id']: p for p in Q})
        return Q
    Q = mutate(lambda M: M['ATM-OCN-034']['statement']['blocks'][0].update(tex=M['ATM-OCN-034']['statement']['blocks'][0]['tex'] + '。'))
    ok(FR.compat_text_hash(Q, L) != GOLD_COMPAT and FR.split_text_hashes(next(p for p in Q if p['id'] == 'ATM-OCN-034'))[0] != GOLD['ATM-OCN-034'][0],
       '置換した問題の文章を 1 字変えると、読みかえても一致しない（両方のハッシュで見つかる）')
    Q = mutate(lambda M: M['ATM-OCN-034']['statement']['blocks'].reverse())
    ok(FR.compat_text_hash(Q, L) != GOLD_COMPAT and FR.split_text_hashes(next(p for p in Q if p['id'] == 'ATM-OCN-034'))[0] != GOLD['ATM-OCN-034'][0],
       '段落の順（図の位置）を変えると見つかる')
    pid9 = next(p['id'] for p in P2 if p['id'] not in {x[0] for x in REPL} and any(b['type'] == 'figure' for b in p['statement']['blocks']))

    def rename(M):
        b = next(b for b in M[pid9]['statement']['blocks'] if b['type'] == 'figure')
        b['ref'] = b['ref'] + '-v2'
    Q = mutate(rename)
    ok(FR.compat_text_hash(Q, L) != GOLD_COMPAT and FR.split_text_hashes(next(p for p in Q if p['id'] == pid9), FR.ledger_ref_map(L))[1] != GOLD[pid9][1],
       f'台帳に無い参照名の変更（{pid9}）は、互換のハッシュでも図参照のハッシュでも見つかる')
    ok(FR.split_text_hashes(next(p for p in Q if p['id'] == pid9))[0] == GOLD[pid9][0], '参照名だけの変更は、文章・構造のハッシュを変えない（図参照のハッシュで見る）')

    # ---- ビルドが止まる場合（data/ に触る前）
    def build_fails(edit, what):
        c2 = tmp / 'content2'
        if c2.exists():
            shutil.rmtree(c2)
        shutil.copytree(c, c2)
        edit(c2)
        out2 = tmp / 'data2'
        if out2.exists():
            shutil.rmtree(out2)
        out2.mkdir()
        (out2 / 'f-SENTINEL.json').write_text('{}', encoding='utf-8')
        try:
            BD.build(c2, out2)
            ok(False, f'{what} でビルドが止まる')
        except BD.BuildError as e:
            ok((out2 / 'f-SENTINEL.json').exists() and not (out2 / 'index.json').exists(), f'{what} でビルドが止まり、data/ に触らない（{str(e).splitlines()[1].strip()[:60]}）')

    def refer_old(c2):
        d = FX.find(c2, 'ATM-OCN-034')
        P = json.loads((d / 'problem.json').read_text(encoding='utf-8'))
        P['statement']['blocks'].append({'type': 'figure', 'ref': 'q-fig'})
        (d / 'problem.json').write_text(json.dumps(P, ensure_ascii=False), encoding='utf-8')
    build_fails(refer_old, '前の図への参照（R6）')

    def dup_key(c2):
        d = FX.find(c2, 'SOL-MAG-024')
        t = (d / 'problem.json').read_text(encoding='utf-8')
        (d / 'problem.json').write_text(t.replace('"supersededBy": "q-fig-v2"', '"supersededBy": "q-fig-v2",\n   "supersededBy": "q-fig"', 1), encoding='utf-8')
    build_fails(dup_key, 'problem.json の重複キー')

    def cycle(c2):
        d = FX.find(c2, 'GEO-FOS-023')
        P = json.loads((d / 'problem.json').read_text(encoding='utf-8'))
        next(f for f in P['figures'] if f['id'] == 'a-graph-v2')['supersededBy'] = 'a-graph'
        (d / 'problem.json').write_text(json.dumps(P, ensure_ascii=False), encoding='utf-8')
    build_fails(cycle, '置換の循環（R3）')

    def no_ledger(c2):
        (c2 / 'figure_replacements.json').write_text(json.dumps({'schema': FR.LEDGER_SCHEMA, 'head': FR.GENESIS, 'entries': []}), encoding='utf-8')
    build_fails(no_ledger, '台帳に無い置換（R8）')

    # ---- 配布物への前の図の混入を見つける
    planted = out / 'assets' / 'ATM-OCN-034' / BD.asset_name(FX.find(c, 'ATM-OCN-034') / 'q-fig.svg')
    shutil.copyfile(FX.find(c, 'ATM-OCN-034') / 'q-fig.svg', planted)
    ok(any('使われていない図のファイル' in m for m in FR.verify_output(out, c)), '配布物に前の図のファイルが混ざると見つける')
    planted.unlink()
    fpath = next(f for f in out.glob('f-*.json') if 'ATM-OCN-034' in json.loads(f.read_text(encoding='utf-8')))
    keep = fpath.read_text(encoding='utf-8')
    Bf = json.loads(keep)
    Bf['ATM-OCN-034']['figs']['q-fig'] = dict(Bf['ATM-OCN-034']['figs']['q-fig-v2'])
    fpath.write_text(json.dumps(Bf, ensure_ascii=False), encoding='utf-8')
    ok(any('前の図 q-fig が配布物の figs' in m for m in FR.verify_output(out, c)), '配布物の figs に前の図が混ざると見つける')
    Bf['ATM-OCN-034']['q'] += '<figure class="pfig" data-fig="q-none"></figure>'
    fpath.write_text(json.dumps(Bf, ensure_ascii=False), encoding='utf-8')
    ok(any('q-none' in m for m in FR.verify_output(out, c)), '本文が figs に無い図を参照すると見つける')
    fpath.write_text(keep, encoding='utf-8')

    # ---- 差し戻し：本文と図が置換前と同じ
    for pid, old, new in REPL:
        FX.revert(c, pid, old, new)
    ok(FR.check_all(c) == [], '差し戻したあとも置換関係・台帳の誤り 0')
    out3 = tmp / 'data3'
    BD.build(c, out3)
    B3 = load_bodies(out3)
    for pid, old, new in REPL:
        ok({k: B3[pid].get(k) for k in ('q', 's', 'figs')} == {k: REPO_BODIES[pid].get(k) for k in ('q', 's', 'figs')},
           f'{pid}：差し戻すと、本文（問題文・解説）と図が置換前の data/ と同じ')
    P3 = probs_of(c)
    R3 = {p['id']: p for p in P3}
    ok(all(R3[pid]['statement'] == next(p for p in real if p['id'] == pid)['statement'] and R3[pid]['solutions'] == next(p for p in real if p['id'] == pid)['solutions'] for pid, _, _ in REPL),
       '差し戻すと、問題文・解説のデータが置換前と同じ')
    ok(FR.compat_text_hash(P3) == GOLD_COMPAT and split_all(P3) == GOLD, '差し戻すと、読みかえなしで両方のハッシュが golden と一致')
    ok(FR.verify_output(out3, c) == [] and all(sorted(p.name for p in (out3 / 'assets' / pid).iterdir()) == sorted(p.name for p in (ROOT / 'data/assets' / pid).iterdir()) for pid, _, _ in REPL),
       '差し戻したあとの配布物の図のファイルは、今の data/ と同じ')
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'figure_replace_build.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
