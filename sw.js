// オフラインで動かすためのキャッシュ。
//   コード用  … VERSION（アプリを更新したら上げる）。古い版は activate で消す
//   データ用  … gaia-data-<dataVersion>（data/ の中身の版。data/index.json を取り直して版が変わったら、古い問題データを捨てる）
// どちらも「まずネットワーク、つながらなければキャッシュ」なので、更新はすぐ反映される。
// キャッシュ名は必ず gaia- で始める。同じドメイン（github.io）の Lemma・ぶつりば・CELESTIA と
// キャッシュ置き場を共有しているので、消すときは自分の接頭辞のものだけを消す。
const PREFIX = 'gaia-';
const VERSION = PREFIX + 'v0.6.0';
const FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css",
  "js/app.js",
  "js/parser.js",
  "js/scheduler.js",
  "js/catalog.js",
  "js/answer.js",
  "js/ui.js",
  "js/sync.js",
  "js/store.js",
  "js/revisions.js",
  "js/solution.js",
  "js/records.js",
  "js/mastery.js",
  "js/problem/figures.js",
  "js/lab.js",
  "js/lab/common.js",
  "js/lab/identify.js",
  "js/lab/strata.js",
  "js/lab/phenomena.js",
  "js/lab/sky.js",
  "js/lab/terms.js",
  "js/lab/model/strata.js",
  "js/lab/model/maps.js",
  "js/lab/model/specimens.js",
  "js/lab/model/charts.js",
  "js/lab/model/plot.js",
  "js/lab/model/graphs.js",
  "js/config.js",
  "js/knowledge/graph.js",
  "js/knowledge/atlas.js",
  "js/calc/engine.js",
  "js/calc/view.js",
  "js/ability.js",
  "js/review/view.js",
  "privacy.html",
  "terms.html",
  "vendor/katex.min.js",
  "vendor/katex.min.css",
  "vendor/auto-render.min.js",
  "vendor/mhchem.min.js",
  "icons/icon-192.png",
  "icons/favicon-32.png",
  "icons/apple-touch-icon.png",
  "vendor/fonts/KaTeX_AMS-Regular.woff2",
  "vendor/fonts/KaTeX_Caligraphic-Bold.woff2",
  "vendor/fonts/KaTeX_Caligraphic-Regular.woff2",
  "vendor/fonts/KaTeX_Fraktur-Bold.woff2",
  "vendor/fonts/KaTeX_Fraktur-Regular.woff2",
  "vendor/fonts/KaTeX_Main-Bold.woff2",
  "vendor/fonts/KaTeX_Main-BoldItalic.woff2",
  "vendor/fonts/KaTeX_Main-Italic.woff2",
  "vendor/fonts/KaTeX_Main-Regular.woff2",
  "vendor/fonts/KaTeX_Math-BoldItalic.woff2",
  "vendor/fonts/KaTeX_Math-Italic.woff2",
  "vendor/fonts/KaTeX_SansSerif-Bold.woff2",
  "vendor/fonts/KaTeX_SansSerif-Italic.woff2",
  "vendor/fonts/KaTeX_SansSerif-Regular.woff2",
  "vendor/fonts/KaTeX_Script-Regular.woff2",
  "vendor/fonts/KaTeX_Size1-Regular.woff2",
  "vendor/fonts/KaTeX_Size2-Regular.woff2",
  "vendor/fonts/KaTeX_Size3-Regular.woff2",
  "vendor/fonts/KaTeX_Size4-Regular.woff2",
  "vendor/fonts/KaTeX_Typewriter-Regular.woff2",
];

const DATA_PREFIX = PREFIX + 'data-';
const isData = (url) => url.pathname.includes('/data/');

// いまのデータ用キャッシュの名前（無ければ null）
async function currentDataCache() {
  const keys = await caches.keys();
  return keys.find((k) => k.startsWith(DATA_PREFIX)) || null;
}
// データの版が変わったら、新しい名前のキャッシュに切り替えて古いものを消す
async function useDataVersion(v) {
  const name = DATA_PREFIX + (v || 'legacy');
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith(DATA_PREFIX) && k !== name).map((k) => caches.delete(k)));
  return caches.open(name);
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(FILES);
    // 問題の一覧だけは最初から入れておく（本文は開いた分野から順に入る）
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (res.ok) {
        const v = (await res.clone().json()).dataVersion;
        await (await useDataVersion(v)).put('data/index.json', res);
      }
    } catch (err) { /* オフラインでのインストールは一覧なしで続ける */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION && !k.startsWith(DATA_PREFIX)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function fromNetwork(req, url) {
  const res = await fetch(req, { cache: 'no-cache' });
  if (!res.ok) {
    // 配信側の不具合（500 など）や更新の失敗で問題データが取れないときは、手元にある同じ URL のデータを使う（使っている版を保つ）。
    //   図のファイル名には中身のハッシュが付いているので、同じ URL なら中身も同じ（版は混ざらない）
    if (isData(url)) { const c = await caches.match(req); if (c) return c; }
    return res;
  }
  const copy = res.clone();
  if (!isData(url)) {
    (await caches.open(VERSION)).put(req, copy);
  } else if (url.pathname.endsWith('/data/index.json')) {
    const v = (await copy.clone().json()).dataVersion;
    (await useDataVersion(v)).put(req, copy);
  } else {
    const name = await currentDataCache();
    (await caches.open(name || DATA_PREFIX + 'legacy')).put(req, copy);
  }
  return res;
}

// まずネットワーク、つながらなければキャッシュ（更新がすぐ反映されるように）
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 配信側の今の版を確かめる問い合わせ（?gaia-probe）：キャッシュを使わず、キャッシュの切り替えもしない（使っている版を消さない）
  if (url.searchParams.has('gaia-probe')) return;
  e.respondWith(fromNetwork(e.request, url).catch(() => caches.match(e.request).then((r) => r || (isData(url) ? Response.error() : caches.match('./')))));
});
