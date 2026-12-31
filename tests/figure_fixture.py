"""テスト用：一時コピーの content/ に、図の置換・差し戻しを作る（本物の置換の道具 replace_figure.py は G-4 で作る。これはテスト専用）。

    python3 tests/figure_fixture.py replace <content> <問題ID> <前の図ID> <新しい図ID>
    python3 tests/figure_fixture.py revert  <content> <問題ID> <前の図ID> <新しい図ID>

replace：前の図の SVG を写して <desc>GAIA-TEST <問題ID> <新しい図ID></desc> を足した新しい図を作り、
  問題文・小問・解説の参照を付けかえ、前の図に supersededBy を付け、台帳に 1 行（ハッシュの鎖つき）を足す。
revert：参照を前の図に戻し、前の図の supersededBy を外し、新しい図に supersededBy（前の図）を付け、台帳に 1 行足す。
リポジトリの content/ に対しては使わない（使うと止まる）。
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tools'))
import figure_registry as FR  # noqa: E402
from content_lib import ROOT, problem_dirs  # noqa: E402

MARK = 'GAIA-TEST'


def _guard(content):
    if Path(content).resolve() == (ROOT / 'content').resolve():
        raise SystemExit('リポジトリの content/ は書きかえません（一時コピーに使う）')


def find(content, pid):
    for d in problem_dirs(content):
        if d.name == pid:
            return d
    raise KeyError(pid)


def _write(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')


def _retarget(p, a, b):
    """問題文・小問・解説の参照 a を b に付けかえる"""
    def walk(blocks):
        for x in blocks:
            if x.get('type') == 'figure' and x.get('ref') == a:
                x['ref'] = b
            elif x.get('type') == 'parts':
                for it in x.get('items', []):
                    if 'figures' in it:
                        it['figures'] = [b if r == a else r for r in it['figures']]
    walk(p['statement']['blocks'])
    for s in p['solutions']:
        walk(s['blocks'])


def _append(content, entry):
    lp = Path(content) / 'figure_replacements.json'
    L = FR.strict_read(lp) if lp.exists() else {'schema': FR.LEDGER_SCHEMA, 'head': FR.GENESIS, 'entries': []}
    entry = {'seq': len(L['entries']) + 1, 'prev': L['head'], **entry}
    L['entries'].append(entry)
    L['head'] = FR.entry_hash(entry)
    _write(lp, L)
    return entry


def replace(content, pid, old, new, svg_text=None, at='2026-12-21', reason=None):
    _guard(content)
    d = find(content, pid)
    p = FR.strict_read(d / 'problem.json')
    figs = {f['id']: f for f in p['figures']}
    of = figs[old]
    old_svg = (d / of['src']).read_text(encoding='utf-8')
    if new in figs:                                   # 差し戻した図へ、もう一度置換する
        figs[new].pop('supersededBy', None)
    else:
        if svg_text is None:
            svg_text = re.sub(r'(<svg\b[^>]*>)', lambda m: f'{m.group(1)}<desc>{MARK} {pid} {new}</desc>', old_svg, count=1)
        (d / f'{new}.svg').write_text(svg_text, encoding='utf-8')
        nf = {k: v for k, v in of.items() if k not in ('id', 'src', 'supersededBy')}
        p['figures'].append({'id': new, **nf, 'src': f'{new}.svg'})
        figs = {f['id']: f for f in p['figures']}
    of['supersededBy'] = new
    _retarget(p, old, new)
    _write(d / 'problem.json', p)
    return _append(content, {'pid': pid, 'old': old, 'new': new, 'role': of['role'], 'action': 'replace', 'at': at, 'wave': 2,
                             'reason': reason or {'test': True},
                             'files': {'old': FR.sha256_file(d / of['src']), 'new': FR.sha256_file(d / figs[new]['src'])}})


def revert(content, pid, old, new, at='2026-12-22'):
    _guard(content)
    d = find(content, pid)
    p = FR.strict_read(d / 'problem.json')
    figs = {f['id']: f for f in p['figures']}
    figs[old].pop('supersededBy', None)
    figs[new]['supersededBy'] = old
    _retarget(p, new, old)
    _write(d / 'problem.json', p)
    return _append(content, {'pid': pid, 'old': old, 'new': new, 'role': figs[old]['role'], 'action': 'revert', 'at': at,
                             'files': {'old': FR.sha256_file(d / figs[old]['src']), 'new': FR.sha256_file(d / figs[new]['src'])}})


if __name__ == '__main__':
    cmd, content, pid, old, new = sys.argv[1:6]
    e = (replace if cmd == 'replace' else revert)(content, pid, old, new)
    print(json.dumps({'seq': e['seq'], 'action': e['action'], 'pid': pid, 'old': old, 'new': new}, ensure_ascii=False))
