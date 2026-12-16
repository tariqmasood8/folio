// Folio: the PDF in its own window (View → Layout → PDF in a separate window), e.g. on a second screen.
// The main window sends { type: 'load' } after every compile and { type: 'sync' } for Ctrl+J; a double-click here asks the
// main window to jump to the source.
import * as pdfjs from './vendor/pdfjs/build/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/build/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
document.documentElement.dataset.theme = get('theme', 'light');
const W = { token: null, root: null, rel: null, doc: null, pages: [], zoom: get('pdfWinZoom', 'fit'), scale: 1, current: 1, seq: 0 };
const view = $('pdfView');
const toMain = (msg) => { if (window.opener && !window.opener.closed) window.opener.postMessage(msg, location.origin); };

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== window.opener) return;
  const d = e.data || {};
  if (d.type === 'load') { W.token = d.token; W.root = d.root; load(d.rel); }
  else if (d.type === 'sync') showSync(d.result);
});
toMain({ type: 'ready' });

function fitScale(base) {
  if (W.zoom === 'fit') return Math.max(0.3, (view.clientWidth - 28) / base.width);
  if (W.zoom === 'page') return Math.max(0.2, Math.min((view.clientWidth - 28) / base.width, (view.clientHeight - 20) / base.height));
  return W.zoom;
}
const zoomText = () => (W.zoom === 'fit' ? 'Fit width' : W.zoom === 'page' ? 'Fit page' : Math.round(W.zoom * 100) + '%');
async function load(rel, keepPlace = true) {
  if (!rel) return;
  const seq = ++W.seq;
  let data;
  try {
    const r = await fetch(`/api/pdf?root=${encodeURIComponent(W.root)}&path=${encodeURIComponent(rel)}&t=${Date.now()}`, { headers: { 'X-Token': W.token } });
    if (!r.ok) throw new Error('PDF not found');
    data = new Uint8Array(await r.arrayBuffer());
  } catch { return; }
  if (seq !== W.seq) return;
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  if (seq !== W.seq) { doc.destroy(); return; }
  const same = W.rel === rel, keep = same && keepPlace ? { top: view.scrollTop, scale: W.scale } : null;
  const old = W.doc; W.doc = doc; W.rel = rel;
  $('pwName').textContent = rel.split('/').pop(); document.title = rel.split('/').pop() + ' · Folio';
  $('pwTime').textContent = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const first = await doc.getPage(1);
  W.scale = fitScale(first.getViewport({ scale: 1 }));
  $('zoomLabel').textContent = zoomText();
  view.querySelector('.pdf-empty')?.remove();
  while (W.pages.length > doc.numPages) W.pages.pop().div.remove();
  for (let i = 1; i <= doc.numPages; i++) {
    const page = i === 1 ? first : await doc.getPage(i);
    const vp = page.getViewport({ scale: W.scale });
    let pg = W.pages[i - 1];
    if (!pg) { const div = document.createElement('div'); div.className = 'pdf-page'; div.ondblclick = (e) => inverse(e, i); view.appendChild(div); pg = W.pages[i - 1] = { div }; }
    pg.page = page; pg.dirty = true;
    pg.div.style.width = Math.floor(vp.width) + 'px'; pg.div.style.height = Math.floor(vp.height) + 'px';
    pg.div.style.setProperty('--scale-factor', W.scale);
  }
  if (keep) view.scrollTop = keep.top * (W.scale / keep.scale); else if (!same) view.scrollTop = 0;
  renderVisible();
  if (old && old !== doc) setTimeout(() => old.destroy(), 2000);
}
function renderVisible() {
  const top = view.scrollTop - 400, bottom = view.scrollTop + view.clientHeight + 400;
  let current = 1;
  W.pages.forEach((pg, i) => {
    const y = pg.div.offsetTop, h = pg.div.offsetHeight;
    if (y <= view.scrollTop + view.clientHeight / 3) current = i + 1;
    if (pg.dirty && y + h >= top && y <= bottom) renderPage(pg);
  });
  W.current = current;
  if (document.activeElement !== $('pageIn')) $('pageIn').value = W.pages.length ? current : '–';
  $('pageCount').textContent = '/ ' + (W.pages.length || '–');
}
async function renderPage(pg) {
  if (pg.busy) return; pg.busy = true; pg.dirty = false;
  const page = pg.page, dpr = window.devicePixelRatio || 1, vp = page.getViewport({ scale: W.scale * dpr });
  const canvas = document.createElement('canvas'); canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  try {
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    const oldC = pg.div.querySelector('canvas'); oldC ? oldC.replaceWith(canvas) : pg.div.prepend(canvas);
    try {
      const tl = document.createElement('div'); tl.className = 'textLayer';
      await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: page.getViewport({ scale: W.scale }) }).render();
      if (pg.page === page) { const oldT = pg.div.querySelector('.textLayer'); oldT ? oldT.replaceWith(tl) : canvas.after(tl); }
    } catch {}
  } catch { pg.dirty = true; }
  pg.busy = false;
}
function inverse(e, page) {
  const r = e.currentTarget.getBoundingClientRect();
  toMain({ type: 'inverse', rel: W.rel, page, x: (e.clientX - r.left) / W.scale, y: (e.clientY - r.top) / W.scale });
  try { window.opener.focus(); } catch {}
}
function showSync(res) {
  const pg = W.pages[res.page - 1]; if (!pg) return;
  const top = (res.y - res.h) * W.scale;
  view.scrollTo({ top: pg.div.offsetTop + top - view.clientHeight / 3, behavior: 'smooth' });
  const f = document.createElement('div'); f.className = 'pdf-flash';
  f.style.top = top - 2 + 'px'; f.style.height = Math.max(14, res.h * W.scale + 6) + 'px';
  pg.div.appendChild(f); setTimeout(() => f.remove(), 1700);
}
const setZoom = (z) => { W.zoom = z; try { localStorage.setItem('pdfWinZoom', JSON.stringify(z)); } catch {} if (W.rel) load(W.rel); };
const goPage = (n) => { const pg = W.pages[n - 1]; if (pg) view.scrollTop = pg.div.offsetTop - 4; };
$('zoomIn').onclick = () => setZoom(Math.min(4, +(W.scale * 1.15).toFixed(2)));
$('zoomOut').onclick = () => setZoom(Math.max(0.3, +(W.scale / 1.15).toFixed(2)));
$('zoomLabel').onclick = () => setZoom(W.zoom === 'fit' ? 'page' : W.zoom === 'page' ? 1 : 'fit');
$('pgPrev').onclick = () => goPage(Math.max(1, W.current - 1));
$('pgNext').onclick = () => goPage(Math.min(W.pages.length, W.current + 1));
$('pageIn').onfocus = (e) => e.target.select();
$('pageIn').onkeydown = (e) => { if (e.key === 'Enter') { const v = parseInt(e.target.value, 10); if (v) goPage(Math.max(1, Math.min(W.pages.length, v))); e.target.blur(); } };
$('pageIn').onblur = renderVisible;
let raf = 0;
view.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(renderVisible); });
view.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(Math.min(4, Math.max(0.3, +(W.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(2)))); } }, { passive: false });
let rt = 0;
new ResizeObserver(() => { if ((W.zoom === 'fit' || W.zoom === 'page') && W.rel) { clearTimeout(rt); rt = setTimeout(() => load(W.rel), 250); } }).observe(view);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); toMain({ type: 'compile' }); }
  else if (e.target !== $('pageIn') && (e.key === 'PageDown' || e.key === 'ArrowRight')) { e.preventDefault(); goPage(Math.min(W.pages.length, W.current + 1)); }
  else if (e.target !== $('pageIn') && (e.key === 'PageUp' || e.key === 'ArrowLeft')) { e.preventDefault(); goPage(Math.max(1, W.current - 1)); }
});
