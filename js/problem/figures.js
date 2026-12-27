// 問題・解答の図を表示する。
//   本文の HTML には <figure class="pfig" data-fig="図ID"></figure> の空の枠だけがあり、
//   ここで data/f-*.json の figs の情報から中身を入れる。
//   解答用（role: "answer"）の図は、allowAnswer を付けて呼ぶまで中身を入れない（ファイルも読まない）。
//   SVG は文字として読み込んで埋め込む（色が明暗の設定に合わせて変わる・将来の操作できる図のため）。
export const FILE_VERSION = '0.4.5';

let esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function setFigureEsc(fn) { esc = fn; }

const svgCache = new Map();
async function loadSVG(src) {
  if (!svgCache.has(src)) {
    svgCache.set(src, fetch(src).then(r => { if (!r.ok) throw new Error(`${src} を読めません（${r.status}）`); return r.text(); })
      .catch(e => { svgCache.delete(src); throw e; }));
  }
  return svgCache.get(src);
}

// 念のための無害化（データは tools/validate_content.py で検査済みだが、表示側でも script・イベント属性・外部参照を落とす）
export function sanitizeSVG(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('SVG を読めません');
  svg.querySelectorAll('script, foreignObject, iframe, object, embed').forEach(n => n.remove());
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || ((n === 'href' || n === 'xlink:href') && !a.value.startsWith('#'))) el.removeAttribute(a.name);
    }
  }
  svg.removeAttribute('width'); svg.removeAttribute('height');
  return svg;
}

function captionHTML(info) {
  return info.cap ? `<figcaption>${info.cap}</figcaption>` : '';
}

// 図の拡大表示：画面いっぱいに開き、ボタンで 1〜4 倍にする（はみ出した分はスクロールで見る）。Esc・閉じるボタン・背景で閉じる
export function openZoom(box) {
  const src = box.querySelector('.fig-body svg, .fig-body img');
  if (!src || typeof HTMLDialogElement === 'undefined') return null;
  const paper = box.querySelector('.fig-body').classList.contains('paper');
  const d = document.createElement('dialog');
  d.className = 'fig-dialog';
  d.setAttribute('aria-label', '図の拡大表示');
  d.innerHTML = `<div class="fz-bar"><button type="button" data-z="-1" aria-label="縮小">−</button><output aria-live="polite">100%</output><button type="button" data-z="1" aria-label="拡大">＋</button><button type="button" class="fz-close">閉じる</button></div>
    <div class="fz-view" tabindex="0"><figure class="pfig"><div class="fig-body${paper ? ' paper' : ''}" role="img"></div></figure></div>`;
  const body = d.querySelector('.fig-body'), view = d.querySelector('.fz-view');
  body.setAttribute('aria-label', box.querySelector('.fig-body').getAttribute('aria-label') || src.getAttribute('alt') || '図');
  body.appendChild(src.cloneNode(true));
  let z = 1;
  const set = (v) => {
    const old = z, cx = view.scrollLeft + view.clientWidth / 2, cy = view.scrollTop + view.clientHeight / 2;
    z = Math.min(4, Math.max(1, v));
    body.style.width = `${z * 100}%`;
    d.querySelector('output').textContent = `${Math.round(z * 100)}%`;
    d.querySelector('[data-z="-1"]').disabled = z <= 1;
    d.querySelector('[data-z="1"]').disabled = z >= 4;
    view.scrollTo(cx * z / old - view.clientWidth / 2, cy * z / old - view.clientHeight / 2);   // 見ていた所を中心に保つ
  };
  d.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b?.dataset.z) set(z + 0.5 * +b.dataset.z);
    else if (b || ev.target === d) d.close();
  });
  d.addEventListener('close', () => d.remove());
  document.body.appendChild(d);
  d.showModal();
  set(1);
  return d;
}
function addZoom(box) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'fig-zoom';
  b.textContent = '拡大';
  b.setAttribute('aria-label', '図を拡大する');
  b.addEventListener('click', (ev) => { ev.stopPropagation(); openZoom(box); });
  box.querySelector('.fig-body').after(b);
}

// container の中の空の図の枠に中身を入れる。描画が終わったら onDone(figure要素) を呼ぶ（数式の描画用）
export function mountFigures(container, figs, { allowAnswer = false, onDone = () => {} } = {}) {
  const jobs = [];
  for (const box of container.querySelectorAll('figure.pfig[data-fig]')) {
    if (box.dataset.mounted) continue;
    const id = box.dataset.fig, info = (figs || {})[id];
    if (!info) { box.innerHTML = `<div class="fig-missing">図 ${esc(id)} がありません</div>`; box.dataset.mounted = '1'; continue; }
    if (info.role === 'answer' && !allowAnswer) { box.hidden = true; continue; }   // 答え合わせまで出さない
    box.hidden = false;
    box.dataset.mounted = '1';
    box.dataset.role = info.role;
    box.dataset.kind = info.kind;
    if (info.w) box.style.setProperty('--fig-w', `${info.w}px`);
    if (info.role === 'answer') box.classList.add('fig-answer');
    if (info.format === 'svg') {
      box.innerHTML = `<div class="fig-body loading" role="img" aria-label="${esc(info.alt)}"></div>${captionHTML(info)}`;
      jobs.push(loadSVG(info.src).then(text => {
        const body = box.querySelector('.fig-body');
        body.classList.remove('loading');
        // 色を直接指定した図（currentColor を使わない）は、ダークモードでも読めるよう白い紙の上に描く
        if (!text.includes('currentColor')) body.classList.add('paper');
        const svg = sanitizeSVG(text);
        svg.setAttribute('aria-hidden', 'true');
        body.appendChild(document.importNode(svg, true));
        addZoom(box);
        onDone(box);
      }).catch(e => { box.querySelector('.fig-body').innerHTML = `<div class="fig-missing">${esc(e.message)}</div>`; }));
    } else if (info.format === 'png' || info.format === 'webp') {
      box.innerHTML = `<div class="fig-body"><img src="${esc(info.src)}" alt="${esc(info.alt)}" loading="lazy" decoding="async"></div>${captionHTML(info)}`;
      addZoom(box);
      onDone(box);
    } else {
      // plot-json はまだ描けない
      box.innerHTML = `<div class="fig-body fig-pending" role="img" aria-label="${esc(info.alt)}">${esc(info.alt)}<small>（準備中の図）</small></div>${captionHTML(info)}`;
      onDone(box);
    }
  }
  return Promise.all(jobs);
}
