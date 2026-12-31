#!/usr/bin/env python3
"""配信用のフォルダ dist/ を作る（アプリが動くのに必要なファイルだけ）。

    python3 tools/build_dist.py            # dist/ を作り直す
    python3 tools/build_dist.py OUT        # 出力先を変える

リポジトリを非公開にしたあとは、GitHub Pages（リポジトリ全体が配信される）ではなく、
この dist/ だけを Cloudflare Pages などに置く。content/（正規データ）・tools/・tests/・docs/・supabase/ は配信しない。

入れるもの：index.html・privacy.html・terms.html・manifest.webmanifest・sw.js・css/・js/・vendor/・icons/・data/*.json
足すもの　：_headers（セキュリティヘッダー。Cloudflare Pages・Netlify の書式）・robots.txt（検索・収集ツールに読ませない）
確かめること：sw.js の FILES がすべて揃っている、data/index.json の分野ファイルがすべてある、配信してはいけないものが無い。
"""
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ['index.html', 'privacy.html', 'terms.html', 'manifest.webmanifest', 'sw.js']
DIRS = ['css', 'js', 'vendor', 'icons']
FORBIDDEN = ['content', 'tools', 'tests', 'docs', 'supabase', '.github', 'README.md']


def supabase_origin():
    m = re.search(r"SUPABASE_URL\s*=\s*'([^']*)'", (ROOT / 'js' / 'config.js').read_text(encoding='utf-8'))
    url = (m.group(1) if m else '').rstrip('/')
    return re.match(r'https://[^/]+', url).group(0) if url else ''


def csp_parts(meta=False):
    supa = supabase_origin()
    # script-src の 'unsafe-eval'：js/parser.js の compile() が new Function で式を関数にするため（数値の採点）。
    # style-src の 'unsafe-inline'：画面の HTML と KaTeX が style 属性を使うため。
    parts = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        f"connect-src 'self' {supa}".strip(),
        "manifest-src 'self'",
        "worker-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
    ]
    # meta では frame-ancestors が効かない（ブラウザが警告を出す）ので外す。ほかは同じ（v0.5.1。Lemma v0.70.11）
    return [x for x in parts if not (meta and x.startswith('frame-ancestors'))]


META_CSP = '<meta http-equiv="Content-Security-Policy" content="{}">'


def add_meta_csp(path):
    """HTML の <meta charset> の直後に CSP を書く（GitHub Pages はヘッダーを付けられないので、CSP は HTML の中にも書く）。"""
    html = path.read_text(encoding='utf-8')
    tag = META_CSP.format('; '.join(csp_parts(meta=True)))
    m = re.search(r'<meta charset="utf-8">\n?', html, re.I)
    if not m:
        raise SystemExit(f'{path.name} に <meta charset="utf-8"> が無い')
    path.write_text(html[:m.end()] + '  ' + tag + '\n' + html[m.end():], encoding='utf-8')


def headers_text():
    csp = '; '.join(csp_parts())
    return f"""/*
  Content-Security-Policy: {csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Robots-Tag: noindex, nofollow, noarchive

/sw.js
  Cache-Control: no-cache

/data/*
  Cache-Control: no-cache
"""


ROBOTS = """# GAIA のアプリ本体は検索・収集の対象にしない（利用規約 3. 禁止事項）
User-agent: *
Disallow: /
"""


def build(out):
    out = Path(out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for f in PAGES:
        shutil.copy2(ROOT / f, out / f)
        if f.endswith('.html'):
            add_meta_csp(out / f)
    for d in DIRS:
        shutil.copytree(ROOT / d, out / d, ignore=shutil.ignore_patterns('.*', '__pycache__'))
    (out / 'data').mkdir()
    for f in sorted((ROOT / 'data').glob('*.json')):
        shutil.copy2(f, out / 'data' / f.name)
    if (ROOT / 'data' / 'assets').exists():   # 問題の図（SVG）
        shutil.copytree(ROOT / 'data' / 'assets', out / 'data' / 'assets')
    (out / '_headers').write_text(headers_text(), encoding='utf-8')
    (out / 'robots.txt').write_text(ROBOTS, encoding='utf-8')
    return check(out)


def check(out):
    out = Path(out)
    bad = []
    sw = (out / 'sw.js').read_text(encoding='utf-8')
    files = re.findall(r'"([^"]+)"', sw[sw.index('const FILES'):sw.index('];', sw.index('const FILES'))])
    for f in files:
        if f != './' and not (out / f).exists():
            bad.append(f'sw.js の FILES にある {f} が dist に無い')
    idx = json.loads((out / 'data' / 'index.json').read_text(encoding='utf-8'))
    for fld in {p['f'] for p in idx['problems']}:
        if not (out / 'data' / f'f-{fld}.json').exists():
            bad.append(f'data/f-{fld}.json が無い')
    # 図：現行図だけが 1 対 1 で入っている（前の図・どこからも使われていない図のファイルが無い。Phase 1-G）
    sys.path.insert(0, str(ROOT / 'tools'))
    import figure_registry as FR
    bad += FR.verify_output(out / 'data')
    for f in FORBIDDEN:
        if (out / f).exists():
            bad.append(f'配信してはいけない {f} が入っている')
    for p in out.rglob('*'):
        if p.suffix in ('.xlsx', '.py', '.pyc', '.mjs', '.cjs', '.sql', '.md') or p.name.endswith('.fig.json'):
            bad.append(f'配信してはいけない種類のファイル {p.relative_to(out)}')
    for f in PAGES:
        if f.endswith('.html') and 'http-equiv="Content-Security-Policy"' not in (out / f).read_text(encoding='utf-8'):
            bad.append(f'{f} の meta に CSP が無い（GitHub Pages ではヘッダーを付けられない）')
    if 'Content-Security-Policy' not in (out / '_headers').read_text(encoding='utf-8'):
        bad.append('_headers に CSP が無い')
    n = sum(1 for p in out.rglob('*') if p.is_file())
    size = sum(p.stat().st_size for p in out.rglob('*') if p.is_file())
    return {'files': n, 'bytes': size, 'problems': bad}


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else ROOT / 'dist'
    r = build(out)
    for b in r['problems']:
        print('✗', b)
    print(f"dist：{r['files']}ファイル・{r['bytes'] / 1e6:.1f} MB → {out}")
    sys.exit(1 if r['problems'] else 0)
