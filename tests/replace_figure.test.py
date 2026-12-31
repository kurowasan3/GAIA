"""図の置換の道具（tools/replace_figure.py）のテスト（Phase 1-G-4a）
    python3 tests/replace_figure.test.py

content/ の一時コピーで試す（リポジトリの問題データ・図・台帳は変えない）。新しい図は、一時フォルダに
前の図の写しを置いて使う（リポジトリに試験用の図は足さない）。
"""
import contextlib
import io
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import build_data as BD  # noqa: E402
import content_lib  # noqa: E402
import figure_registry as FR  # noqa: E402
import replace_figure as RF  # noqa: E402

n = bad = 0


def ok(cond, msg):
    global n, bad
    n += 1
    if not cond:
        bad += 1
        print('FAIL', msg)


def snapshot(c):
    return {str(p.relative_to(c)): p.read_bytes() for p in Path(c).rglob('*') if p.is_file()}


def quiet(fn, *a, **k):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        r = fn(*a, **k, out=lambda s: print(s))
    return r, buf.getvalue()


def raises(exc, fn, *a, **k):
    try:
        quiet(fn, *a, **k)
    except exc as e:
        return str(e) if not isinstance(e, RF.VerifyError) else repr(e.args)
    return None


def bodies(out):
    B = {}
    for f in Path(out).glob('f-*.json'):
        B.update(json.loads(f.read_text(encoding='utf-8')))
    B.pop('_meta', None)
    return B


GOLD_COMPAT = (ROOT / 'tests/golden/problem-text.sha256').read_text().strip()
GOLD_SPLIT = json.loads((ROOT / 'tests/golden/problem-text-split.json').read_text(encoding='utf-8'))['problems']
REPO = bodies(ROOT / 'data')
tmp = Path(tempfile.mkdtemp(prefix='gaia-rf-'))
try:
    c = tmp / 'content'
    shutil.copytree(ROOT / 'content', c)
    stage = tmp / 'stage'
    stage.mkdir()
    D = {pid: next(d for d in content_lib.problem_dirs(c) if d.name == pid) for pid in ('ATM-OCN-034', 'SOL-MAG-024', 'GEO-FOS-023')}

    def staged(pid, fid, ext='.svg'):
        """一時フォルダに置く新しい図（前の図の写しに印を足したもの）"""
        src = D[pid] / f'{fid}.svg'
        t = src.read_text(encoding='utf-8').replace('>', f'><desc>GAIA-TEST {pid}</desc>', 1)
        p = stage / f'{pid}-{fid}-new{ext}'
        p.write_text(t, encoding='utf-8')
        return p
    new1 = staged('ATM-OCN-034', 'q-fig')

    # ---- dry-run：何も書かない（CLI）
    s0 = snapshot(c)
    r = subprocess.run([sys.executable, str(ROOT / 'tools/replace_figure.py'), 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '--reason', '文字が小さい（監査の分類 4）',
                        '--src', str(new1), '--dry-run', '--content', str(c)], capture_output=True, text=True)
    out = r.stdout
    ok(r.returncode == 0 and snapshot(c) == s0 and not list(c.rglob('*.replace-tmp')), f'dry-run はファイルを 1 つも書かない（終了コード {r.returncode} {r.stderr[:200]}）')
    ok('作る   problems/ATM/ATM-OCN-034/q-fig-v2.svg' in out.replace('content/', '') and 'problem.json' in out and 'figure_replacements.json' in out,
       'dry-run：変更するファイル（新しい図・problem.json・台帳）を出す')
    ok(FR.sha256_file(new1) in out and FR.sha256_file(D['ATM-OCN-034'] / 'q-fig.svg') in out and '"action": "replace"' in out and 'q-fig → q-fig-v2' in out,
       'dry-run：前後の図 ID・両方の SHA-256・台帳に足す行を出す')
    ok(out.count('✓') >= 7 and '✗' not in out and 'dry-run：ファイルには何も書いていません' in out, 'dry-run：全検証の結果を出す（すべて ✓）')
    r = subprocess.run([sys.executable, str(ROOT / 'tools/replace_figure.py'), 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '--reason', 'x', '--content', str(c)], capture_output=True, text=True)
    ok(r.returncode != 0 and snapshot(c) == s0, '--dry-run も --apply も付けなければ何もしない')
    s_repo = snapshot(ROOT / 'content')
    r = subprocess.run([sys.executable, str(ROOT / 'tools/replace_figure.py'), 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '--reason', 'x', '--src', str(new1), '--apply'],
                       capture_output=True, text=True, env={'PATH': '/usr/bin:/bin'})
    ok(r.returncode == 3 and snapshot(ROOT / 'content') == s_repo, 'リポジトリの content/ には、GAIA_ALLOW_REPLACE=1 が無ければ反映しない')

    # ---- 正常な置換
    st, out = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '文字が小さい（監査の分類 4）', apply=True, src=new1, wave=2, at='2026-12-21')
    P = FR.strict_read(D['ATM-OCN-034'] / 'problem.json')
    F = {f['id']: f for f in P['figures']}
    L = FR.read_ledger(c)
    e = L['entries'][-1]
    ok(st == 'applied' and FR.check_all(c) == [], f'正常な置換：反映し、置換関係・台帳の誤り 0（{st}）')
    ok(F['q-fig'].get('supersededBy') == 'q-fig-v2' and 'q-fig-v2' in [r for _, r in FR.figure_refs_all(P)] and 'q-fig' not in [r for _, r in FR.figure_refs_all(P)],
       '前の図に supersededBy、参照は新しい図へ')
    ok({k: v for k, v in F['q-fig-v2'].items() if k not in ('id', 'src')} == {k: v for k, v in F['q-fig'].items() if k not in ('id', 'src', 'supersededBy')},
       '新しい図の項目は、前の図の役割・種類・形式・説明を引き継ぐ')
    ok((D['ATM-OCN-034'] / 'q-fig-v2.svg').read_bytes() == new1.read_bytes() and e['files']['new'] == FR.sha256_file(new1)
       and e['files']['old'] == FR.sha256_file(ROOT / 'content/problems/ATM/ATM-OCN-034/q-fig.svg'),
       '新しい図を写し、台帳に新旧の SHA-256 を記録する（前の図はリポジトリと同じ）')
    ok(e['seq'] == 1 and e['prev'] == FR.GENESIS and L['head'] == FR.entry_hash(e) and e['reason']['note'].startswith('文字が小さい') and e['reason'].get('audit', {}).get('cls') == 4 and e['wave'] == 2,
       '台帳の行：連番・ハッシュの鎖・理由（監査の分類つき）・wave')
    ok(not list(c.rglob('*.replace-tmp')), '一時ファイルを残さない')
    s1 = snapshot(c)

    # ---- 同じ引数でもう一度 → 適用済み（何も書かない）
    st, out = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '文字が小さい（監査の分類 4）', apply=True, src=new1)
    ok(st == 'already' and snapshot(c) == s1 and len(FR.read_ledger(c)['entries']) == 1, '同じ引数で 2 回目：適用済みと判定し、台帳も問題データも重ねて変えない')
    st, _ = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '別の理由', apply=True)
    ok(st == 'already' and snapshot(c) == s1, '理由の書き方が違っても、同じ置換は適用済み')
    m = raises(RF.ReplaceError, RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', 'x', apply=True, src=staged('SOL-MAG-024', 'q-fig'))
    ok(m and '中身が置換済みの図と違います' in m and snapshot(c) == s1, '適用済みの置換に中身の違う図を渡すとエラー')
    # ---- 別の置換先 → エラー
    m = raises(RF.ReplaceError, RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v3', 'x', apply=True, src=new1)
    ok(m and 'すでに q-fig-v2 に置換されています' in m and snapshot(c) == s1, f'別の置換先を指定するとエラー（{m}）')

    # ---- 存在しない前の図・新しい図
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-none', 'q-none-v2', 'x', apply=True, src=new1)
    ok(m and '前の図 q-none がありません' in m, '存在しない前の図はエラー')
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True)
    ok(m and 'q-fig-v2.svg がありません' in m, '新しい図のファイルが無ければエラー')
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True, src=stage / 'nothing.svg')
    ok(m and 'ありません' in m, '--src のファイルが無ければエラー')
    m = raises(RF.ReplaceError, RF.run, c, 'NOP-NOP-001', 'q-fig', 'q-fig-v2', 'x', apply=True, src=new1)
    ok(m and '問題 NOP-NOP-001 がありません' in m, '存在しない問題はエラー')
    # ---- 別の問題の図を置換先にする → エラー
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'ATM-OCN-034/q-fig-v2', 'x', apply=True)
    ok(m and '別の問題の図' in m, f'置換先に別の問題の図 ID（問題ID/図ID）を書くとエラー（{m}）')
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True, src=D['ATM-OCN-034'] / 'q-fig-v2.svg')
    ok(m and 'ほかの問題（ATM-OCN-034）の図' in m, f'--src に別の問題のフォルダの図を渡すとエラー（{m}）')
    # ---- 役割・形式の不一致
    png = staged('SOL-MAG-024', 'q-fig', '.png')
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True, src=png)
    ok(m and 'SVG ではありません' in m and '形式は同じ' in m, '形式の違う図（PNG）を渡すとエラー')
    pr = next(p for _, p in content_lib.load_problems(c) if {f['role'] for f in p['figures']} >= {'question', 'answer'})
    qf = next(f['id'] for f in pr['figures'] if f['role'] == 'question')
    af = next(f['id'] for f in pr['figures'] if f['role'] == 'answer')
    m = raises(RF.ReplaceError, RF.run, c, pr['id'], qf, af, 'x', apply=True)
    ok(m and 'ほかの図' in m, f'役割の違う既存の図（{pr["id"]} の問題図 {qf} → 解答図 {af}）を置換先にするとエラー')
    d2 = D['SOL-MAG-024']
    keep = (d2 / 'problem.json').read_bytes()
    P2 = json.loads(keep)
    P2['figures'].append({**P2['figures'][0], 'id': 'q-fig-v2', 'role': 'answer', 'src': 'q-fig.svg', 'supersededBy': 'q-fig'})
    (d2 / 'problem.json').write_text(json.dumps(P2, ensure_ascii=False), encoding='utf-8')
    m = raises(RF.ReplaceError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True)
    ok(m and '役割' in m, f'役割の違う図への置換関係を見つける（{(m or "")[:80]}）')
    (d2 / 'problem.json').write_bytes(keep)
    ok(snapshot(c) == s1, 'エラーの場合はどれも何も書かない')

    # ---- 台帳の更新に失敗 → 部分更新を残さない（問題データ・新しい図も元に戻る）
    new2 = staged('SOL-MAG-024', 'q-fig')
    real_replace = RF.os.replace

    def failing(a, b):
        if Path(b).name == 'figure_replacements.json':
            raise OSError('台帳を書けない（テストで起こした失敗）')
        return real_replace(a, b)
    RF.os.replace = failing
    try:
        m = raises(OSError, RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', 'x', apply=True, src=new2)
    finally:
        RF.os.replace = real_replace
    ok(m and snapshot(c) == s1 and not (d2 / 'q-fig-v2.svg').exists() and not list(c.rglob('*.replace-tmp')),
       '台帳の書きこみに失敗すると、problem.json と新しい図も元に戻り、一時ファイルも残らない')
    ok(FR.check_all(c) == [], '失敗のあとも置換関係・台帳の誤り 0')

    # ---- 人間確認の状態・文章・解答・採点は変わらない（人の確認済みにした問題で試す）
    P2 = json.loads(keep)
    P2['quality']['checks']['human'] = True
    P2['quality']['verified'] = True
    (d2 / 'problem.json').write_text(json.dumps(P2, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    q_before = json.loads((d2 / 'problem.json').read_text(encoding='utf-8'))
    st, _ = quiet(RF.run, c, 'SOL-MAG-024', 'q-fig', 'q-fig-v2', '文字が小さい', apply=True, src=new2)
    q_after = FR.strict_read(d2 / 'problem.json')
    ok(st == 'applied' and q_after['quality'] == q_before['quality'] and q_after['quality']['checks']['human'] is True,
       '人間確認の状態（quality.checks.human・verified）は変えない')
    ok(RF._without_figures(q_before) == RF._without_figures(q_after, {'q-fig-v2': 'q-fig'}), '文章・解答・採点・問題 ID は変えない（図の参照名だけが変わる）')
    (d2 / 'problem.json').write_text(json.dumps({**q_after, 'quality': json.loads(keep)['quality']}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    # ---- 解答図の置換
    new3 = staged('GEO-FOS-023', 'a-graph')
    st, _ = quiet(RF.run, c, 'GEO-FOS-023', 'a-graph', 'a-graph-v2', '解説の図を新しい作図仕様で', apply=True, src=new3)
    ok(st == 'applied' and FR.check_all(c) == [], '解答図の置換')

    # ---- 置換後のビルド
    out1 = tmp / 'data1'
    r = BD.build(c, out1)
    B = bodies(out1)
    ok(FR.verify_output(out1, c) == [] and set(B['ATM-OCN-034']['figs']) == {'q-fig-v2'} and set(B['SOL-MAG-024']['figs']) == {'q-fig-v2'}
       and set(B['GEO-FOS-023']['figs']) == {'a-graph-v2'} and r['figures'] == 401, '置換後のビルドが通り、配布物は現行図だけ')
    ok(all(B[pid].get(k) == REPO[pid].get(k) for pid in ('ATM-OCN-034', 'SOL-MAG-024', 'GEO-FOS-023') for k in ('a', 'in', 'ch', 'wrong', 'choices')),
       '置換後も解答・採点（入力の答え・選択肢・よくある誤答）は今の data/ と同じ')
    ok(all(B[pid] == REPO[pid] for pid in REPO if pid not in ('ATM-OCN-034', 'SOL-MAG-024', 'GEO-FOS-023')), 'ほかの問題の配布データは今の data/ と同じ')
    allp = [p for _, p in content_lib.load_problems(c)]
    ok(FR.compat_text_hash(allp, FR.read_ledger(c)) == GOLD_COMPAT and {p['id']: FR.split_text_hashes(p)[0] for p in allp} == {k: v[0] for k, v in GOLD_SPLIT.items()},
       '文章ハッシュ：v0.4.1 互換（台帳で読みかえ）・問題ごとの文章・構造とも golden と一致')

    # ---- 差し戻し・もう一度差し戻し（冪等）・差し戻し後のビルド
    st, out = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '試しの差し戻し', apply=True, revert=True)
    s2 = snapshot(c)
    st2, _ = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', '試しの差し戻し', apply=True, revert=True)
    ok(st == 'applied' and st2 == 'already' and snapshot(c) == s2 and FR.check_all(c) == [], '差し戻し：反映し、2 回目は適用済み（何も書かない）')
    out2 = tmp / 'data2'
    BD.build(c, out2)
    B2 = bodies(out2)
    ok(FR.verify_output(out2, c) == [] and {k: B2['ATM-OCN-034'].get(k) for k in ('q', 's', 'figs')} == {k: REPO['ATM-OCN-034'].get(k) for k in ('q', 's', 'figs')},
       '差し戻し後のビルドが通り、本文と図が置換前の data/ と同じ')
    P = FR.strict_read(D['ATM-OCN-034'] / 'problem.json')
    ok(P['statement'] == FR.strict_read(ROOT / 'content/problems/ATM/ATM-OCN-034/problem.json')['statement'], '差し戻すと問題文のデータが置換前と同じ')
    # ---- 差し戻した図へもう一度置換（同じ置換先・同じ図）
    st, _ = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', 'もう一度', apply=True)
    ok(st == 'applied' and FR.check_all(c) == [] and len(FR.read_ledger(c)['entries']) == 5, '差し戻した図へ、もう一度置換できる（台帳は 5 行）')
    st3, _ = quiet(RF.run, c, 'ATM-OCN-034', 'q-fig', 'q-fig-v2', 'x', apply=True, revert=True)
    ok(st3 == 'applied', '置換・差し戻しを何度くり返しても台帳と問題データがそろう')
    out3 = tmp / 'data3'
    BD.build(c, out3)
    ok(FR.verify_output(out3, c) == [], 'くり返したあとのビルドも通る')
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'replace_figure.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
