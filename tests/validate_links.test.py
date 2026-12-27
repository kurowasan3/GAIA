#!/usr/bin/env python3
"""参照整合性の検証（tools/validate_content.py の check_links・check_knowledge）が、壊れたデータを見逃さないか確かめる。
content/ を一時フォルダに写し、1か所ずつ壊して検証し、決まったエラーが出ることを確かめる。
    python3 tests/validate_links.test.py
"""
import copy
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import content_lib  # noqa: E402
import validate_content as V  # noqa: E402

base = {n: json.loads((ROOT / 'content' / f'{n}.json').read_text(encoding='utf-8')) for n in ('concepts', 'misconceptions', 'labs', 'calcs')}
n = bad = 0


def run_with(mut):
    """mut(データ) で壊したデータで検証し、エラーの文を返す"""
    data = copy.deepcopy(base)
    mut(data)
    with tempfile.TemporaryDirectory() as d:
        c = Path(d) / 'content'
        shutil.copytree(ROOT / 'content', c, ignore=shutil.ignore_patterns('problems'))
        (c / 'problems').mkdir()
        for name, obj in data.items():
            (c / f'{name}.json').write_text(json.dumps(obj, ensure_ascii=False), encoding='utf-8')
        content_lib._geo.clear()
        K = content_lib.load_knowledge(c)
        R = V.Report()
        old = V.load_geo
        V.load_geo = lambda content=c: content_lib.load_geo(c)
        try:
            V.check_knowledge(K, set(json.loads(json.dumps([pid for m in base['misconceptions']['misconceptions'] for pid in m['remedy']]))), R)
            V.check_links(K, R)
        finally:
            V.load_geo = old
            content_lib._geo.clear()
        return R.errors


def expect(name, mut, needle):
    global n, bad
    n += 1
    errs = run_with(mut)
    if not any(needle in e for e in errs):
        bad += 1
        print(f'  ✗ {name}：「{needle}」のエラーが出ない（出たもの：{errs[:3]}）')


def C(data, cid):
    return next(c for c in data['concepts']['concepts'] if c['id'] == cid)


# 壊していないデータはエラーなし
n += 1
if run_with(lambda d: None):
    bad += 1
    print('  ✗ 正しいデータでエラーが出る：', run_with(lambda d: None)[:3])

expect('存在しない概念への関係', lambda d: C(d, 'foehn')['rels'].append({'to': 'no-such', 'type': 'cause', 'note': 'テスト用の関係'}), '関係の相手 no-such')
expect('使えない関係の種類', lambda d: C(d, 'foehn')['rels'].append({'to': 'humidity', 'type': 'likes', 'note': 'テスト用の関係'}), '関係の種類 likes')
expect('自分自身への関係', lambda d: C(d, 'foehn')['rels'].append({'to': 'foehn', 'type': 'math', 'note': 'テスト用の関係'}), '自分自身')
expect('同じ組の関係が2つ', lambda d: C(d, 'foehn')['rels'].append({'to': 'japan-weather', 'type': 'math', 'note': 'テスト用の関係'}), '関係が2つ')
expect('同じ組を両方の概念に書く', lambda d: C(d, 'japan-weather')['rels'].append({'to': 'foehn', 'type': 'math', 'note': 'テスト用の関係'}), '両方の概念')
expect('存在しない用語', lambda d: C(d, 'foehn')['terms'].append('no-such-term'), '用語 no-such-term')
expect('存在しない探究', lambda d: C(d, 'foehn')['labs'].append('phenomena/nothing'), 'phenomena に nothing')
expect('labs.json にない探究', lambda d: d['labs']['labs'].pop(0), '登録されていません')
expect('存在しない計算', lambda d: C(d, 'foehn')['calcs'].append('no-calc'), '計算モデル no-calc')
expect('存在しない前提', lambda d: C(d, 'foehn')['requires'].append('no-pre'), '前提 no-pre')
expect('前提の循環', lambda d: C(d, 'earth-interior')['requires'].append('seismic-structure'), '循環')


def broader_cycle(d):
    C(d, 'geologic-structures')['rels'].append({'to': 'faults', 'type': 'broader', 'note': 'テスト用の関係'})
    # 両方に書くエラーとは別に、上位概念の循環も検出されること
expect('上位概念の循環', broader_cycle, '上位概念が循環')


def isolate(d):
    c = C(d, 'galaxy')
    c['rels'] = []
    for x in d['concepts']['concepts']:
        x['requires'] = [r for r in x['requires'] if r != 'galaxy']
        x['rels'] = [r for r in x['rels'] if r['to'] != 'galaxy']
expect('孤立した概念', isolate, '概念 galaxy がどの概念ともつながっていません')
expect('重複した概念 ID', lambda d: d['concepts']['concepts'].append(copy.deepcopy(C(d, 'foehn'))), 'ID foehn が重複')
expect('探究の概念がない', lambda d: d['labs']['labs'][0]['concepts'].append('no-concept'), '概念 no-concept')
expect('計算の法則がない', lambda d: d['calcs']['calcs'][0]['laws'].append('no-law'), '法則 no-law')
expect('計算の初期値が範囲外', lambda d: d['calcs']['calcs'][0]['inputs'][0].update(value='999999'), '範囲')
expect('計算の sweep が不正', lambda d: d['calcs']['calcs'][0]['sweep'].update(output='zzz'), 'sweep')
expect('重複した計算 ID', lambda d: d['calcs']['calcs'].append(copy.deepcopy(d['calcs']['calcs'][0])), '重複')
expect('誤概念の存在しない用語', lambda d: d['misconceptions']['misconceptions'][0].setdefault('terms', []).append('no-term'), '用語 no-term')
expect('誤概念の存在しない探究', lambda d: d['misconceptions']['misconceptions'][0].setdefault('labs', []).append('sky/nothing'), 'sky に nothing')
expect('誤概念の存在しない概念', lambda d: d['misconceptions']['misconceptions'][0]['concepts'].append('no-concept'), '概念 no-concept')

# 問題の文字列：制御文字（JSON のエスケープ漏れ）と $$（変換されない数式）
def problem_errs(tex):
    d, p = content_lib.load_problems()[0]
    p = copy.deepcopy(p)
    p['statement']['blocks'][0] = {'type': 'text', 'tex': tex}
    R = V.Report()
    V.check_problem(d, p, content_lib.load_knowledge(), R, {})
    return R.errors


for name, tex, needle in (('タブ＋imes', '光の速さ $3.0\times10^{8}$ m/s', '制御文字'), ('復帰＋ho', '$\rho$', '制御文字'),
                          ('$$ の数式', '次の表。$$x$$', '$$'), ('隣り合う行内数式', '$a$$b$', None), ('正しい数式', '$3.0\\times10^{8}$\n\\[x\\]', None)):
    n += 1
    hit = [e for e in problem_errs(tex) if '制御文字' in e or '$$' in e]
    if (needle is None and hit) or (needle and not any(needle in e for e in hit)):
        bad += 1
        print(f'  ✗ {name}：{hit}')

print(f'validate_links.test: {n} 件中 {n - bad} 件 OK')
sys.exit(1 if bad else 0)
