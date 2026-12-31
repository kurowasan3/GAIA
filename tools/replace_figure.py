"""既存問題の図を新しい図 ID に置換する・差し戻す（Phase 1-G-4a。設計：docs/figure-id-replacement-design.md の 4・9〜12・14 章）

    python3 tools/replace_figure.py <問題ID> <前の図ID> <新しい図ID> --reason "理由" --dry-run   変更の予定と検証の結果を出すだけ（何も書かない）
    python3 tools/replace_figure.py <問題ID> <前の図ID> <新しい図ID> --reason "理由" --apply     置換する
    python3 tools/replace_figure.py <問題ID> <前の図ID> <新しい図ID> --reason "理由" --revert --apply   差し戻す

  --dry-run か --apply のどちらかを必ず付ける（付けなければ何もしない）。
  新しい図の SVG：--src <ファイル>（問題フォルダの外に用意したもの。<新しい図ID>.svg として写す）。
    付けなければ、問題フォルダに <新しい図ID>.svg を先に置いておく。作図仕様は --spec <ファイル>（<新しい図ID>.fig.json として写す）。
  そのほか：--alt・--caption（新しい図の説明。付けなければ前の図のものを使う）、--wave N、--at YYYY-MM-DD、--content <content フォルダ>（テスト用）

変えるもの：problem.json（新しい図の項目・前の図の supersededBy・問題文／小問／解説の参照）、新しい図のファイル、台帳 content/figure_replacements.json。
変えないもの：文章・解答・採点・問題 ID・quality（人間確認の状態）・ほかの図・ほかの問題。data/ は作り直さない（あとで python3 tools/build_data.py）。

安全のしくみ：
  ・入力の検査：問題・前の図・新しい図の存在、役割と形式の一致、別の問題の図を置換先にしない、すでに置換済み・別の置換先
  ・冪等：同じ引数でもう一度実行すると「適用済み」と判定して何も書かない。別の置換先を指定するとエラー
  ・原子性：content/ の一時コピーで変更し、全検証（置換関係・台帳・Schema・問題の検査・不変条件・文章ハッシュ・ビルド）が通ってから反映する。
    反映は一時ファイルに書いてから入れかえ、途中で失敗したら全部を元に戻す（問題データだけ変わって台帳はそのまま、を残さない）
"""
import argparse
import copy
import datetime
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import figure_registry as FR  # noqa: E402
from content_lib import CONTENT, ROOT, load_knowledge, problem_dirs  # noqa: E402

LEDGER = 'figure_replacements.json'


class ReplaceError(Exception):
    """入力・状態の誤り（何も書かない）"""


class VerifyError(Exception):
    """一時コピーでの検証の失敗（何も書かない）"""


def _dump(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=1) + '\n').encode('utf-8')


def _find(content, pid):
    for d in problem_dirs(content):
        if d.name == pid:
            return d
    raise ReplaceError(f'問題 {pid} がありません')


def _retarget(p, a, b):
    """問題文・小問・解説（別解を含む）の参照 a を b に付けかえる → 付けかえた数"""
    n = 0

    def walk(blocks):
        nonlocal n
        for x in blocks:
            if x.get('type') == 'figure' and x.get('ref') == a:
                x['ref'] = b
                n += 1
            elif x.get('type') == 'parts':
                for it in x.get('items', []):
                    if 'figures' in it and a in it['figures']:
                        n += it['figures'].count(a)
                        it['figures'] = [b if r == a else r for r in it['figures']]
    walk(p['statement']['blocks'])
    for s in p['solutions']:
        walk(s['blocks'])
    return n


def _refs(p):
    return [r for _, r in FR.figure_refs_all(p)]


def _without_figures(p, back=None):
    """図に関わる所（figures と参照名）を除いた問題。back={今の参照名: 前の参照名} で読みかえる"""
    q = copy.deepcopy(p)
    q.pop('figures', None)
    if back:
        for a, b in back.items():
            _retarget(q, a, b)
    return q


def _audit_reason(content, pid, fid):
    p = Path(content) / 'figure_audit.json'
    if not p.exists():
        return None
    r = json.loads(p.read_text(encoding='utf-8')).get('figures', {}).get(f'{pid}/{fid}')
    return {'cls': r['cls'], 'issues': [i[0] for i in r.get('issues', [])]} if r else None


# ---------------------------------------------------------------- 計画（何をどう変えるか。ここでは何も書かない）
def plan(content, pid, old, new, reason, *, revert=False, src=None, spec=None, alt=None, caption=None, wave=None, at=None):
    """戻り値 {'status': 'apply'|'already', 'files': [(パス, 前の中身 or None, 後の中身)], 'entry': 台帳の行, 'summary': {...}}"""
    content = Path(content)
    if not reason or not reason.strip():
        raise ReplaceError('--reason（置換の理由）を書いてください')
    if '/' in new or '\\' in new:
        raise ReplaceError(f'置換先 {new} に「/」があります。別の問題の図を置換先にはできません（図 ID は問題の中だけの名前）')
    if not FR.ID_RE.match(new) or not FR.ID_RE.match(old):
        raise ReplaceError(f'図 ID の形が正しくありません（{old} → {new}。英小文字・数字・ハイフン）')
    if old == new:
        raise ReplaceError('前の図と置換先が同じです')
    pre = FR.check_all(content)
    if pre:
        raise ReplaceError('置換の前の content/ に誤りがあるので、置換しません：' + '／'.join(f'[{r}] {m}' for r, m in pre[:5]))
    d = _find(content, pid)
    pj = d / 'problem.json'
    before_bytes = pj.read_bytes()
    p = FR.strict_read(pj)
    figs = {f['id']: f for f in p['figures']}
    if old not in figs:
        raise ReplaceError(f'{pid} に前の図 {old} がありません')
    of = figs[old]
    L = FR.read_ledger(content)
    at = at or datetime.date.today().isoformat()
    files = []

    if revert:
        if of.get('supersededBy') is None and figs.get(new, {}).get('supersededBy') == old:
            return {'status': 'already', 'files': [], 'entry': None, 'summary': {'msg': f'{pid}：{old} ← {new} はすでに差し戻してあります'}}
        if of.get('supersededBy') != new:
            raise ReplaceError(f'{pid}：{old} は {new} に置換されていないので差し戻せません（今の置換先：{of.get("supersededBy")}）')
        after = copy.deepcopy(p)
        A = {f['id']: f for f in after['figures']}
        A[old].pop('supersededBy', None)
        A[new]['supersededBy'] = old
        n = _retarget(after, new, old)
        files.append((pj, before_bytes, _dump(after)))
        entry = {'pid': pid, 'old': old, 'new': new, 'role': of['role'], 'action': 'revert', 'at': at, 'reason': {'note': reason.strip()},
                 'files': {'old': FR.sha256_file(d / of['src']), 'new': FR.sha256_file(d / figs[new]['src'])}}
        if wave:
            entry['wave'] = wave
    else:
        if 'supersededBy' in of:
            if of['supersededBy'] != new:
                raise ReplaceError(f'{pid}：{old} はすでに {of["supersededBy"]} に置換されています（別の置換先 {new} は指定できません。先に差し戻すか、{of["supersededBy"]} を置換する）')
            # 同じ置換がすでに適用済みか（台帳・参照・ファイルがそろっている）
            last = [e for e in L['entries'] if e['pid'] == pid and e['old'] == old and e['new'] == new]
            if last and last[-1]['action'] == 'replace' and old not in _refs(p):
                if src and FR.sha256_file(Path(src)) != FR.sha256_file(d / figs[new]['src']):
                    raise ReplaceError(f'{pid}：{old} → {new} は適用済みですが、--src の中身が置換済みの図と違います（図を変えるときは新しい図 ID で置換する）')
                return {'status': 'already', 'files': [], 'entry': None, 'summary': {'msg': f'{pid}：{old} → {new} はすでに適用済みです（何も変えません）'}}
            raise ReplaceError(f'{pid}：{old} に supersededBy がありますが、台帳・参照とそろっていません')
        if old not in _refs(p):
            raise ReplaceError(f'{pid}：前の図 {old} はどこからも参照されていません')
        dst_svg = d / f'{new}.svg'
        after = copy.deepcopy(p)
        A = {f['id']: f for f in after['figures']}
        if new in figs:
            nf = figs[new]
            if nf.get('supersededBy') != old:
                raise ReplaceError(f'{pid}：置換先 {new} はこの問題のほかの図です（現行図か、別の図に置換された図）。新しい図 ID を指定してください')
            # 差し戻した図へ、もう一度置換する
            if nf.get('role') != of.get('role') or nf.get('format') != of.get('format'):
                raise ReplaceError(f'{pid}：{old}（{of.get("role")}・{of.get("format")}）と {new}（{nf.get("role")}・{nf.get("format")}）の役割か形式が違います')
            if src and FR.sha256_file(Path(src)) != FR.sha256_file(d / nf['src']):
                raise ReplaceError(f'{pid}：{new} はすでにあります。中身の違う図は、新しい図 ID で置換してください')
            A[new].pop('supersededBy', None)
            new_bytes = None
        else:
            if of.get('format') != 'svg':
                raise ReplaceError(f'{pid}：前の図 {old} の形式 {of.get("format")} の置換には対応していません（SVG だけ）')
            if src:
                s = Path(src).resolve()
                if not s.exists():
                    raise ReplaceError(f'新しい図のファイル {src} がありません')
                if s.suffix.lower() != '.svg':
                    raise ReplaceError(f'新しい図のファイル {s.name} は SVG ではありません（前の図 {old} は {of.get("format")}）。形式は同じにする')
                probs_root = (Path(content) / 'problems').resolve()
                if probs_root in s.parents and s.parent != d.resolve():
                    raise ReplaceError(f'--src {s.name} はほかの問題（{s.parent.name}）の図です。別の問題の図を置換先にはできません')
                if s.parent == d.resolve() and s.name != dst_svg.name:
                    raise ReplaceError(f'--src {s.name} はこの問題の別の図のファイルです')
                new_bytes = s.read_bytes()
                if dst_svg.exists() and dst_svg.read_bytes() != new_bytes:
                    raise ReplaceError(f'{dst_svg.name} がすでにあり、--src と中身が違います')
            else:
                if not dst_svg.exists():
                    raise ReplaceError(f'新しい図 {new} のファイル {dst_svg.name} がありません（--src で渡すか、問題フォルダに置く）')
                new_bytes = dst_svg.read_bytes()
            text = new_bytes.decode('utf-8', errors='replace')
            if not re.search(r'<svg\b', text):
                raise ReplaceError(f'新しい図のファイルが SVG ではありません')
            entry_fig = {k: v for k, v in of.items() if k not in ('id', 'src', 'supersededBy')}
            if alt:
                entry_fig['alt'] = alt
            if caption:
                entry_fig['caption'] = caption
            after['figures'].append({'id': new, **entry_fig, 'src': dst_svg.name})
            A = {f['id']: f for f in after['figures']}
            if not dst_svg.exists():
                files.append((dst_svg, None, new_bytes))
            if spec:
                sp = Path(spec)
                if not sp.exists():
                    raise ReplaceError(f'作図仕様 {spec} がありません')
                files.append((d / f'{new}.fig.json', (d / f'{new}.fig.json').read_bytes() if (d / f'{new}.fig.json').exists() else None, sp.read_bytes()))
        A[old]['supersededBy'] = new
        n = _retarget(after, old, new)
        files.append((pj, before_bytes, _dump(after)))
        new_hash = FR.sha256_bytes(new_bytes) if new_bytes is not None else FR.sha256_file(d / figs[new]['src'])
        rs = {'note': reason.strip()}
        ar = _audit_reason(content, pid, old)
        if ar:
            rs['audit'] = ar
        entry = {'pid': pid, 'old': old, 'new': new, 'role': of['role'], 'action': 'replace', 'at': at, 'reason': rs,
                 'files': {'old': FR.sha256_file(d / of['src']), 'new': new_hash}}
        if wave:
            entry['wave'] = wave
    # 台帳に 1 行（ハッシュの鎖）
    L2 = copy.deepcopy(L)
    entry = {'seq': len(L2['entries']) + 1, 'prev': L2['head'], **entry}
    L2['entries'].append(entry)
    L2['head'] = FR.entry_hash(entry)
    lp = Path(content) / LEDGER
    files.append((lp, lp.read_bytes() if lp.exists() else None, _dump(L2)))
    return {'status': 'apply', 'files': files, 'entry': entry,
            'summary': {'pid': pid, 'old': old, 'new': new, 'action': entry['action'], 'refs': n,
                        'sha_old': entry['files']['old'], 'sha_new': entry['files']['new']}}


# ---------------------------------------------------------------- 一時コピーでの全検証
def verify(content, P):
    """content/ の一時コピーに計画を当てて全検証する → [(検査, 結果, 説明)]。失敗が 1 つでもあれば VerifyError"""
    import build_data as BD
    import validate_content as VC
    content = Path(content)
    res = []
    tmp = Path(tempfile.mkdtemp(prefix='gaia-replace-'))
    try:
        c = tmp / 'content'
        shutil.copytree(content, c)
        for path, _, data in P['files']:
            dst = c / Path(path).resolve().relative_to(content.resolve())
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
        e = P['entry']
        pid, old, new = e['pid'], e['old'], e['new']
        # 1. 置換関係・台帳・確認記録
        errs = FR.check_all(c)
        res.append(('置換関係・台帳（R1〜R8・ハッシュの鎖）', not errs, '／'.join(f'[{r}] {m}' for r, m in errs[:5]) or '誤り 0'))
        # 2. Schema
        try:
            from jsonschema import Draft202012Validator
            sv = Draft202012Validator(json.loads((ROOT / 'tools/schema/problem.schema.json').read_text(encoding='utf-8')))
            lv = Draft202012Validator(json.loads((ROOT / 'tools/schema/figure-replacements.schema.json').read_text(encoding='utf-8')))
            d = _find(c, pid)
            se = [x.message for x in sv.iter_errors(FR.strict_read(d / 'problem.json'))] + [x.message for x in lv.iter_errors(FR.strict_read(c / LEDGER))]
            res.append(('Schema（problem.json・台帳）', not se, '／'.join(se[:3]) or '合う'))
        except ImportError:
            res.append(('Schema（problem.json・台帳）', True, 'jsonschema が無いので省略（python3 tools/check_schema.py で確かめる）'))
        # 3. 問題の検査（validate_content の問題ごとの検査）
        R = VC.Report()
        d = _find(c, pid)
        VC.check_problem(d, FR.strict_read(d / 'problem.json'), load_knowledge(c), R, {})
        res.append(('問題の検査（図の参照と漏れ・SVG の安全性・小問・単位など）', not R.errors, '／'.join(R.errors[:3]) or f'エラー 0（警告 {len(R.warnings)}）'))
        # 4. 不変条件：文章・解答・採点・問題 ID・quality（人間確認）は同じ
        p0 = FR.strict_read(_find(content, pid) / 'problem.json')
        p1 = FR.strict_read(d / 'problem.json')
        back = {new: old} if e['action'] == 'replace' else {old: new}
        same = _without_figures(p0) == _without_figures(p1, back)
        res.append(('文章・解答・採点・問題ID・人間確認の状態が同じ（図の参照名だけが変わる）', same, '同じ' if same else '図以外のところが変わっています'))
        figs0 = {f['id']: f for f in p0['figures']}
        others = all({k: v for k, v in f.items() if k != 'supersededBy'} == {k: v for k, v in figs0[f['id']].items() if k != 'supersededBy'}
                     for f in p1['figures'] if f['id'] in figs0)
        res.append(('ほかの図の項目が同じ', others, '同じ' if others else '既存の図の項目が変わっています'))
        # 5. 文章ハッシュ（台帳の置換を読みかえると、置換前と同じ）
        all0 = [p for _, p in __import__('content_lib').load_problems(content)]
        all1 = [p for _, p in __import__('content_lib').load_problems(c)]
        h0 = FR.compat_text_hash(all0, FR.read_ledger(content))
        h1 = FR.compat_text_hash(all1, FR.read_ledger(c))
        res.append(('v0.4.1 互換の文章ハッシュ（台帳で読みかえ）', h0 == h1, h1[:12]))
        t0 = {p['id']: FR.split_text_hashes(p)[0] for p in all0}
        t1 = {p['id']: FR.split_text_hashes(p)[0] for p in all1}
        res.append(('問題ごとの文章・構造のハッシュ', t0 == t1, '全問同じ' if t0 == t1 else f'違う問題 {[k for k in t0 if t0[k] != t1.get(k)][:3]}'))
        # 6. ビルド（現行図だけ・1 対 1）
        try:
            r = BD.build(c, tmp / 'data')
            bodies = {}
            for f in (tmp / 'data').glob('f-*.json'):
                bodies.update(json.loads(f.read_text(encoding='utf-8')))
            b = bodies[pid]
            cur = new if e['action'] == 'replace' else old
            gone = old if e['action'] == 'replace' else new
            okb = cur in b.get('figs', {}) and gone not in b.get('figs', {})
            res.append(('ビルド（現行図だけを配布・本文の参照と図のファイルが 1 対 1）', okb, f'図 {r["figures"]}枚・dataVersion {r["dataVersion"]}' if okb else f'figs に {sorted(b.get("figs", {}))}'))
        except BD.BuildError as ex:
            res.append(('ビルド（現行図だけを配布・本文の参照と図のファイルが 1 対 1）', False, str(ex).splitlines()[1].strip() if '\n' in str(ex) else str(ex)))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if not all(ok for _, ok, _ in res):
        raise VerifyError(res)
    return res


# ---------------------------------------------------------------- 反映（全部か、何もしないか）
def commit(files):
    """一時ファイルにすべて書いてから順に入れかえる。途中で失敗したら、入れかえた分を元に戻し、一時ファイルを消す"""
    staged, done = [], []
    try:
        for path, before, data in files:
            path = Path(path)
            cur = path.read_bytes() if path.exists() else None
            if cur != before:
                raise ReplaceError(f'{path.name} が計画のあとに変わりました（ほかの作業と重なった可能性）。やり直してください')
            t = path.with_name(f'.{path.name}.replace-tmp')
            t.write_bytes(data)
            staged.append((t, path, before))
        for t, path, before in staged:
            os.replace(t, path)
            done.append((path, before))
    except BaseException:
        for path, before in reversed(done):
            if before is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(before)
        for t, _, _ in staged:
            Path(t).unlink(missing_ok=True)
        raise


def restore(files):
    """計画の前の中身に戻す（作ったファイルは消す）"""
    for path, before, _ in reversed(files):
        if before is None:
            Path(path).unlink(missing_ok=True)
        else:
            Path(path).write_bytes(before)


def run(content, pid, old, new, reason, *, apply=False, out=print, **kw):
    """計画 → 検証 → （apply なら）反映。戻り値：'already'|'dry-run'|'applied'"""
    P = plan(content, pid, old, new, reason, **kw)
    if P['status'] == 'already':
        out(P['summary']['msg'])
        return 'already'
    s = P['summary']
    out(f'{"差し戻し" if s["action"] == "revert" else "置換"}：{s["pid"]}  {s["old"]} → {s["new"]}（参照の付けかえ {s["refs"]}か所）')
    out(f'  前の図の SHA-256：{s["sha_old"]}')
    out(f'  新しい図の SHA-256：{s["sha_new"]}')
    out('  変更するファイル：')
    for path, before, _ in P['files']:
        rel = Path(path).resolve().relative_to(Path(content).resolve().parent) if Path(content).resolve().parent in Path(path).resolve().parents else path
        out(f'    {"作る  " if before is None else "変える"} {rel}')
    out('  台帳に追記する行：')
    out('    ' + json.dumps(P['entry'], ensure_ascii=False))
    try:
        res = verify(content, P)
    except VerifyError as e:
        for name, ok, msg in e.args[0]:
            out(f'  {"✓" if ok else "✗"} {name}：{msg}')
        raise
    for name, ok, msg in res:
        out(f'  ✓ {name}：{msg}')
    if not apply:
        out('dry-run：ファイルには何も書いていません（反映するには --apply）')
        return 'dry-run'
    commit(P['files'])
    after = FR.check_all(content)
    if after:   # ありえないはず（一時コピーで同じ検査が通っている）。念のため元に戻す
        restore(P['files'])
        raise VerifyError([('反映後の検査', False, '／'.join(m for _, m in after[:3]))])
    out('反映しました。次に python3 tools/build_data.py で data/ を作り直し、node tools/audit_figures.mjs で監査を作り直してください')
    return 'applied'


def main(argv=None):
    ap = argparse.ArgumentParser(description='既存問題の図を新しい図 ID に置換する・差し戻す')
    ap.add_argument('pid')
    ap.add_argument('old')
    ap.add_argument('new')
    ap.add_argument('--reason', required=True)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--dry-run', action='store_true')
    g.add_argument('--apply', action='store_true')
    ap.add_argument('--revert', action='store_true')
    ap.add_argument('--src')
    ap.add_argument('--spec')
    ap.add_argument('--alt')
    ap.add_argument('--caption')
    ap.add_argument('--wave', type=int)
    ap.add_argument('--at')
    ap.add_argument('--content', default=str(CONTENT))
    a = ap.parse_args(argv)
    if Path(a.content).resolve() == CONTENT.resolve() and a.apply and os.environ.get('GAIA_ALLOW_REPLACE') != '1':
        print('リポジトリの content/ に反映するには、環境変数 GAIA_ALLOW_REPLACE=1 を付けてください（Wave 2 の作業のとき）', file=sys.stderr)
        return 3
    try:
        run(a.content, a.pid, a.old, a.new, a.reason, apply=a.apply, revert=a.revert, src=a.src, spec=a.spec,
            alt=a.alt, caption=a.caption, wave=a.wave, at=a.at)
    except ReplaceError as e:
        print(f'エラー：{e}', file=sys.stderr)
        return 1
    except VerifyError:
        print('検証に失敗したので、何も書いていません', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
