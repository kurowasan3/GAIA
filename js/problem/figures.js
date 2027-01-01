// 問題・解答の図を表示する。
//   本文の HTML には <figure class="pfig" data-fig="図ID"></figure> の空の枠だけがあり、
//   ここで data/f-*.json の figs の情報から中身を入れる。
//   解答用（role: "answer"）の図は、allowAnswer を付けて呼ぶまで中身を入れない（ファイルも読まない）。
//   SVG は文字として読み込んで埋め込む（色が明暗の設定に合わせて変わる・将来の操作できる図のため）。
//   描いた図には「拡大」ボタンを付け、図をタップしても全画面の拡大表示（openFigureViewer）を開く。
export const FILE_VERSION = '0.6.0';

let esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function setFigureEsc(fn) { esc = fn; }

const svgCache = new Map();
async function loadSVG(src) {
  if (!svgCache.has(src)) {
    svgCache.set(src, fetch(src).then(r => { if (!r.ok) { const e = new Error(`${src} を読めません（${r.status}）`); e.status = r.status; throw e; } return r.text(); })
      .catch(e => { svgCache.delete(src); throw e; }));
  }
  return svgCache.get(src);
}
// 図が読めなかったときの処理（app.js が登録する）：更新による不整合（本文の版と配信側の版が違う）か、本当に無いか、オフラインかを見分けて表示する。
//   ({ box, info, error, version }) を受け取る。登録が無ければ「読めません」とだけ出す
let failureHandler = null;
export function setFigureFailureHandler(fn) { failureHandler = fn; }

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

// container の中の空の図の枠に中身を入れる。描画が終わったら onDone(figure要素) を呼ぶ（数式の描画用）
//   version：この図を参照する本文のデータの版（図が読めなかったときに、配信側の版と比べる）
export function mountFigures(container, figs, { allowAnswer = false, onDone = () => {}, version = null } = {}) {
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
        addZoom(box, info);
        onDone(box);
      }).catch(e => {
        const body = box.querySelector('.fig-body');
        body.classList.remove('loading');
        body.innerHTML = `<div class="fig-missing">${esc(e.message)}</div>`;
        if (failureHandler) return Promise.resolve(failureHandler({ box, info, error: e, version })).catch(() => {});
      }));
    } else if (info.format === 'png' || info.format === 'webp') {
      box.innerHTML = `<div class="fig-body"><img src="${esc(info.src)}" alt="${esc(info.alt)}" loading="lazy" decoding="async"></div>${captionHTML(info)}`;
      addZoom(box, info);
      onDone(box);
    } else {
      // plot-json はまだ描けない
      box.innerHTML = `<div class="fig-body fig-pending" role="img" aria-label="${esc(info.alt)}">${esc(info.alt)}<small>（準備中の図）</small></div>${captionHTML(info)}`;
      onDone(box);
    }
  }
  return Promise.all(jobs);
}

// ---------------------------------------------------------------- 拡大表示
// 図の右上の「拡大」ボタン、または図そのもののタップで開く。仕様は docs/design-solution-figures.md の 8.1
function addZoom(box, info) {
  if (box.querySelector(':scope > .fig-zoom')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fig-zoom';
  btn.setAttribute('aria-label', `図を拡大：${info.alt || ''}`);
  btn.title = '図を拡大';
  // 印は CSS（::before）で描く（図の枠の中に svg 要素を増やさない）
  btn.addEventListener('click', (e) => { e.stopPropagation(); openFigureViewer(box, btn); });
  box.appendChild(btn);
  const body = box.querySelector('.fig-body');
  if (body) { body.classList.add('zoomable'); body.addEventListener('click', () => openFigureViewer(box, btn)); }
}

const ZMIN = 1, ZMAX = 8;
export function openFigureViewer(box, opener = null) {
  const body = box.querySelector('.fig-body');
  const src = body && body.querySelector(':scope > svg, :scope > img');
  if (!src || document.querySelector('.figview')) return null;
  const alt = body.getAttribute('aria-label') || (src.getAttribute && src.getAttribute('alt')) || '図';
  const cap = box.querySelector('figcaption');
  const scrollY = window.scrollY, scrollX = window.scrollX;
  const back = opener || document.activeElement;
  const ov = document.createElement('div');
  ov.className = 'figview';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', `拡大表示：${alt}`);
  ov.innerHTML = `<div class="fv-bar"><div class="fv-btns">
      <button type="button" data-z="out" aria-label="縮小">－</button><button type="button" data-z="fit" aria-label="画面に合わせる">等倍</button><button type="button" data-z="in" aria-label="拡大">＋</button>
      <span class="fv-zoom" aria-live="polite">100%</span></div>
      <button type="button" class="fv-close" aria-label="拡大表示を閉じる">閉じる</button></div>
    <div class="fv-stage" tabindex="0" role="img" aria-label="${esc(alt)}（矢印キーで移動、＋・－で拡大縮小）"><div class="fv-canvas${body.classList.contains('paper') ? ' paper' : ''}"></div></div>
    ${cap ? `<div class="fv-cap">${cap.innerHTML}</div>` : ''}`;
  const canvas = ov.querySelector('.fv-canvas'), stage = ov.querySelector('.fv-stage');
  const el = src.cloneNode(true);
  el.setAttribute('aria-hidden', 'true');
  canvas.appendChild(el);
  document.body.appendChild(ov);
  document.documentElement.classList.add('figview-open');
  // 図の縦横比（SVG は viewBox、画像は元の大きさ）
  let ratio = 0.75;
  const vb = el.getAttribute && el.getAttribute('viewBox');
  if (vb) { const [, , w, h] = vb.split(/[\s,]+/).map(Number); if (w > 0 && h > 0) ratio = h / w; }
  else if (el.naturalWidth) ratio = el.naturalHeight / el.naturalWidth;
  let z = 1, base = { w: 0, h: 0 };
  const label = ov.querySelector('.fv-zoom');
  const measure = () => {
    const W = stage.clientWidth - 24, H = stage.clientHeight - 24;
    const w = Math.max(80, Math.min(W, H / ratio));
    base = { w, h: w * ratio };
  };
  // 倍率を変える。(cx, cy)：stage の中で動かさない点（指した点・指の中点）。SVG のレイアウトの大きさを変えるので、にじまない
  const setZoom = (nz, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) => {
    nz = Math.min(ZMAX, Math.max(ZMIN, nz));
    const ox = canvas.offsetLeft, oy = canvas.offsetTop;
    const px = (stage.scrollLeft + cx - ox) / (base.w * z), py = (stage.scrollTop + cy - oy) / (base.h * z);
    z = nz;
    canvas.style.width = `${base.w * z}px`;
    canvas.style.height = `${base.h * z}px`;
    stage.scrollLeft = px * base.w * z + canvas.offsetLeft - cx;
    stage.scrollTop = py * base.h * z + canvas.offsetTop - cy;
    label.textContent = `${Math.round(z * 100)}%`;
    ov.dataset.zoom = z.toFixed(2);
  };
  const fit = () => { measure(); setZoom(1); stage.scrollLeft = 0; stage.scrollTop = 0; };
  fit();
  const close = () => {
    window.removeEventListener('resize', onResize);
    ov.remove();
    document.documentElement.classList.remove('figview-open');
    window.scrollTo(scrollX, scrollY);   // 解説のスクロール位置をもどす
    if (back && back.focus) back.focus({ preventScroll: true });
  };
  const onResize = () => { const keep = z; measure(); setZoom(keep); };
  window.addEventListener('resize', onResize);
  ov.querySelector('.fv-close').addEventListener('click', close);
  ov.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.z === 'fit') fit(); else setZoom(z * (b.dataset.z === 'in' ? 1.5 : 1 / 1.5));
  }));
  // 背景（図の外）をタップすると閉じる
  stage.addEventListener('click', (e) => { if (e.target === stage && !moved) close(); });
  ov.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === '+' || e.key === '=' || e.key === ';') { e.preventDefault(); setZoom(z * 1.5); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoom(z / 1.5); return; }
    if (e.key === '0') { e.preventDefault(); fit(); return; }
    const d = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] }[e.key];
    if (d && e.target === stage) { e.preventDefault(); stage.scrollLeft += d[0]; stage.scrollTop += d[1]; return; }
    if (e.key === 'Tab') {   // ダイアログの中だけを回る
      const f = [...ov.querySelectorAll('button, [tabindex="0"]')];
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    setZoom(z * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  // タッチ・マウス：1本でパン、2本でピンチ、ダブルタップで 1 ↔ 2.5 倍
  const pts = new Map();
  let pinch = null, moved = false, lastTap = 0, lastXY = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    stage.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      const r = stage.getBoundingClientRect();
      setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      moved = true;
    } else if (pts.size === 1) {
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      stage.scrollLeft -= dx; stage.scrollTop -= dy;
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (e.type === 'pointerup' && !moved && pts.size === 0 && e.target !== stage) {
      const now = Date.now(), r = stage.getBoundingClientRect();
      const xy = [e.clientX - r.left, e.clientY - r.top];
      if (now - lastTap < 320 && lastXY && Math.hypot(xy[0] - lastXY[0], xy[1] - lastXY[1]) < 30) { setZoom(z > 1.2 ? 1 : 2.5, xy[0], xy[1]); lastTap = 0; }
      else { lastTap = now; lastXY = xy; }
    }
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  ov.querySelector('.fv-close').focus();
  return { close, setZoom: (v) => setZoom(v), get zoom() { return z; } };
}
