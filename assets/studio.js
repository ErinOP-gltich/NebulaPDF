/* Nebula Studio: one workspace for one document.
   The file you open is never changed. Every change is a step in S.edits, and what you see is the original with the
   steps up to S.at replayed on top, so undo, redo and the timeline only move S.at. The real PDF is built once, when
   you download. Loaded after engine.js, tools-image.js, tools-more.js and shell.js (not app.js: Studio has its own
   progress, toast and busy display below, which the shared tool code calls). */

/* ---------- what the shared tool code expects from the page ---------- */
function setLoading(on, text = 'Working…', frac) {
  $('st-busy').classList.toggle('hidden', !on);
  document.body.classList.toggle('st-is-busy', on);
  if (!on) return;
  $('st-busy-text').textContent = text;
  $('st-busy-bar').style.width = frac === undefined ? '' : `${Math.round(frac * 100)}%`;
}
const progress = (text, frac) => setLoading(true, text, frac);
let toastTimer;
function showToast(msg, error = false) {
  const t = $('toast');
  t.innerHTML = `${icon(error ? 'x' : 'check')}<span>${esc(msg)}</span>`;
  t.classList.toggle('error', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), error ? 6500 : 3800);
}

/* ---------- the device: older or smaller ones get lighter thumbnails ---------- */
const LITE = LOW_POWER;
const THUMB_PX = Math.round((LITE ? 240 : 300) * Math.min(devicePixelRatio || 1, LITE ? 1.25 : 2));

/* ---------- state ---------- */
const S = {
  files: [], // the original file and any added ones: { file, name, view (pdf.js), sizes: [{w, h}] (pt, as shown), lib (pdf-lib, built lazily) }
  base: [], // the pages as opened: { id, src: { f, p }, rot }
  edits: [], at: 0, // the steps, and how many of them are applied
  sel: new Set(), anchor: null, focus: null,
  name: '', nextId: 1, peek: null, // peek: a timeline step shown while you hover it
  draft: null, // a watermark or page-number setting being tried out in the panel, not yet a step
  tool: null, saved: 0, // the step count at the last download, for the leave-page warning
};
let cur = null; // the state at S.at
const newId = () => `p${S.nextId++}`;

// Replay the steps. Cheap: a few hundred steps over a few hundred pages.
// ponytail: replays from the start each time; cache snapshots if documents with thousands of steps show up.
function stateAt(n) {
  let pages = S.base, marks = [], wm = null, nums = null;
  const clean = {};
  for (let k = 0; k < n; k++) {
    const e = S.edits[k];
    if (e.t === 'turn') pages = pages.map(p => e.ids.includes(p.id) ? { ...p, rot: (p.rot + e.by + 360) % 360 } : p);
    else if (e.t === 'delete') { pages = pages.filter(p => !e.ids.includes(p.id)); marks = marks.filter(m => !e.ids.includes(m.page)); }
    else if (e.t === 'move') {
      const moving = pages.filter(p => e.ids.includes(p.id)), rest = pages.filter(p => !e.ids.includes(p.id));
      let i = e.before ? rest.findIndex(p => p.id === e.before) : -1;
      if (i < 0) i = rest.length;
      pages = [...rest.slice(0, i), ...moving, ...rest.slice(i)];
    } else if (e.t === 'add') {
      let i = e.after ? pages.findIndex(p => p.id === e.after) + 1 : pages.length;
      if (i <= 0) i = pages.length;
      pages = [...pages.slice(0, i), ...e.pages, ...pages.slice(i)];
    } else if (e.t === 'mark') marks = [...marks, ...e.marks];
    else if (e.t === 'unmark') marks = marks.filter(m => !e.ids.includes(m.id));
    else if (e.t === 'remark') marks = marks.map(m => m.id === e.mark.id ? e.mark : m);
    else if (e.t === 'wm') wm = e.v;
    else if (e.t === 'nums') nums = e.v;
    else if (e.t === 'clean') clean[e.k] = true;
  }
  return { pages, marks, wm, nums, clean };
}
const shown = () => S.peek !== null ? stateAt(S.peek) : cur;
const srcOf = p => S.files[p.src.f];
const keyOf = p => `${p.src.f}:${p.src.p}`;
const sizeOf = p => srcOf(p).sizes[p.src.p]; // as the source shows it, before Studio turns it
const shownSize = p => { const s = sizeOf(p); return p.rot % 180 ? { w: s.h, h: s.w } : s; };

function commit(edit, label, pageKey) {
  S.edits.length = S.at; // a change after going back drops the steps after it
  S.edits.push(Object.assign(edit, { label, key: pageKey ?? (cur.pages[0] ? keyOf(cur.pages[0]) : '0:0'), time: Date.now() }));
  S.at = S.edits.length;
  refresh();
  fxFor(edit);
}
function go(n) {
  const from = S.at;
  S.at = Math.max(0, Math.min(S.edits.length, n));
  refresh();
  if (S.at !== from && !calm() && !LITE) { // a quick rewind (or fast-forward) swish across the board
    const d = Math.sign(S.at - from);
    $('st-board').animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-d * 16}px) skewX(${d * 2.5}deg)`, opacity: .55, offset: .35 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }
}
// What a change looks like as it lands: a stamp thumping across every page, or an ink pulse on the page you marked.
function fxFor(e) {
  if (calm() || LITE) return;
  const cards = [...$('st-board').children];
  if (e.t === 'wm' || e.t === 'nums' || e.t === 'clean') cards.forEach((c, i) => c.querySelector('.st-sheet')?.animate(
    [{ transform: 'scale(1)', filter: 'brightness(1)' }, { transform: 'scale(1.07)', filter: 'brightness(1.3)', offset: .3 }, { transform: 'scale(.97)', offset: .65 }, { transform: 'scale(1)', filter: 'brightness(1)' }],
    { duration: 560, delay: Math.min(i, 24) * 38, easing: 'cubic-bezier(.2, .8, .2, 1)' }));
  if (e.t === 'mark' || e.t === 'remark') {
    const ids = new Set((e.marks || [e.mark]).map(m => m.page));
    cards.filter(c => ids.has(c.dataset.id)).forEach(c => c.querySelector('.st-sheet')?.animate(
      [{ boxShadow: '0 0 0 0 rgb(255 90 110 / .85)' }, { boxShadow: '0 0 0 22px rgb(255 90 110 / 0)' }], { duration: 700, easing: 'ease-out' }));
  }
}
function refresh() {
  cur = stateAt(S.at);
  const ids = new Set(cur.pages.map(p => p.id));
  for (const id of S.sel) if (!ids.has(id)) S.sel.delete(id);
  drawBoard();
  if (drawTimeline.at !== S.at || drawTimeline.n !== S.edits.length) drawTimeline();
  $('st-undo').disabled = S.at === 0;
  $('st-redo').disabled = S.at === S.edits.length;
  $('st-count').textContent = `${plural(cur.pages.length, 'page')}${S.sel.size ? ` · ${S.sel.size} selected` : ''}`;
  if ($('st-view').open) viewDraw();
}
// "page 3", "pages 3–5", "4 pages"
function pagesText(ids) {
  const at = ids.map(id => cur.pages.findIndex(p => p.id === id) + 1).filter(Boolean).sort((a, b) => a - b);
  if (at.length === 1) return `page ${at[0]}`;
  if (at.every((n, i) => !i || n === at[i - 1] + 1)) return `pages ${at[0]}–${at.at(-1)}`;
  return plural(at.length, 'page');
}

/* ---------- opening files ---------- */
async function asPdf(f) {
  if (isPdf(f)) return f;
  if (!/\.docx$/i.test(f.name)) throw new UserError(`${f.name} can't be opened in Studio. Use a PDF or a Word (.docx) file.`);
  progress(`Converting ${f.name} to PDF`);
  const [o] = await captureRun('word2pdf', [f]);
  return new File([o.data], `${stem(f)}.pdf`, { type: 'application/pdf' });
}
async function addSource(f) {
  const file = await asPdf(f), view = await openView(file), sizes = [];
  for (let i = 1; i <= view.numPages; i++) {
    const vp = (await view.getPage(i)).getViewport({ scale: 1 });
    sizes.push({ w: vp.width, h: vp.height });
  }
  S.files.push({ file, name: f.name, view, sizes, lib: null });
  return S.files.length - 1;
}
async function openDoc(f) {
  try {
    progress(`Opening ${f.name}`);
    await need('pdflib');
    await fontsReady();
    closeDoc(true);
    const k = await addSource(f);
    S.name = stem(f);
    S.base = S.files[k].sizes.map((_, p) => ({ id: newId(), src: { f: k, p }, rot: 0 }));
    $('st-name').textContent = f.name;
    $('st-empty').classList.add('hidden');
    $('st-work').classList.remove('hidden');
    document.body.classList.add('st-open');
    refresh();
    scrollTo({ top: 0 });
    stHint(TOUCH ? 'Tap a page to select it. Hold, then drag to reorder. Double-tap to open it large.' : 'Click a page to select it, Shift-click for a run. Drag to reorder. Double-click to open it large.');
  } catch (e) {
    showToast(e instanceof UserError ? e.message : `That file couldn't be opened: ${e.message || e}`, true);
  } finally { setLoading(false); }
}
function closeDoc(quiet) {
  if (!quiet && S.at > S.saved && !confirm('Close this file? Your changes since the last download will be lost.')) return;
  S.files.forEach(f => f.view?.destroy?.());
  thumbs.forEach(t => URL.revokeObjectURL(t));
  thumbs.clear();
  thumbWant.length = 0;
  drawTimeline.n = -1; // the next file always draws its own timeline
  Object.assign(S, { files: [], base: [], edits: [], at: 0, sel: new Set(), anchor: null, focus: null, peek: null, draft: null, saved: 0 });
  cur = stateAt(0);
  $('st-board').replaceChildren();
  closePanel();
  if (!quiet) {
    $('st-work').classList.add('hidden');
    $('st-empty').classList.remove('hidden');
    document.body.classList.remove('st-open');
  }
}

/* ---------- thumbnails: drawn once per source page, only when their card is near the screen ---------- */
const thumbs = new Map(); // key -> object URL of a JPEG
const thumbWant = [];
let thumbRunning = false;
function wantThumb(key, soon) {
  if (thumbs.has(key) || thumbWant.includes(key)) { if (soon) thumbWant.splice(thumbWant.indexOf(key), 1), thumbWant.unshift(key); return; }
  soon ? thumbWant.unshift(key) : thumbWant.push(key);
  if (!thumbRunning) pumpThumbs();
}
async function pumpThumbs() {
  thumbRunning = true;
  while (thumbWant.length) {
    const key = thumbWant.shift();
    if (thumbs.has(key)) continue;
    const [f, p] = key.split(':').map(Number), src = S.files[f];
    if (!src) continue;
    try {
      const s = src.sizes[p], c = await renderPage(src.view, p + 1, THUMB_PX / Math.max(s.w, s.h));
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .82));
      c.width = c.height = 0; // let the memory go now, not at the next collection
      if (S.files[f] !== src) continue; // the file was closed (or another opened) meanwhile
      const url = URL.createObjectURL(blob);
      thumbs.set(key, url);
      document.querySelectorAll(`img[data-key="${key}"]`).forEach(img => { img.src = url; img.classList.add('ready'); });
      if (key === '0:0' || S.edits.some(e => e.key === key)) drawTimeline();
    } catch { /* a page pdf.js can't draw keeps its blank sheet */ }
    await new Promise(r => (window.requestIdleCallback || setTimeout)(r, { timeout: 120 })); // let taps and scrolling through
  }
  thumbRunning = false;
}
const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) wantThumb(e.target.dataset.key, true); }), { rootMargin: '400px 0px' });

/* ---------- drawing a page: the source image turned by Studio, its marks, and the watermark and numbers on top ---------- */
// Fonts for measuring the watermark and page numbers exactly as the PDF will (pdf-lib's built-in Helvetica metrics).
let FONTS = null;
async function fontsReady() {
  if (FONTS) return;
  const d = await PDFLib.PDFDocument.create();
  FONTS = { reg: await d.embedFont(PDFLib.StandardFonts.Helvetica), bold: await d.embedFont(PDFLib.StandardFonts.HelveticaBold) };
}
const CSS_COLOR = c => `rgb(${COLORS[c].map(v => Math.round(v * 255)).join(' ')})`;

// The SVG for what sits on top of the finished page, in its points (so it scales with the card).
function overSvg(st, p, i) {
  const { w, h } = shownSize(p), wm = S.draft?.t === 'wm' ? S.draft.v : st.wm, nm = S.draft?.t === 'nums' ? S.draft.v : st.nums;
  let out = '';
  if (wm?.text && stampable(wm.text)) {
    const at = stampSpot(w, h, FONTS.bold.widthOfTextAtSize(wm.text, 96), wm.angle === 'diag');
    out += `<text x="${at.x}" y="${at.y}" font-size="${at.size}" font-family="Helvetica, Arial, sans-serif" font-weight="700" fill="${CSS_COLOR(wm.color)}" fill-opacity="${wm.opacity}" transform="rotate(${-at.turn} ${at.x} ${at.y})">${esc(wm.text)}</text>`;
  }
  if (nm) {
    const start = nm.start || 1, label = numberLabel(nm.fmt, i + start, st.pages.length + start - 1), at = numberSpot(nm.pos, w, h, FONTS.reg.widthOfTextAtSize(label, NUM_SIZE));
    out += `<text x="${at.x}" y="${at.y}" font-size="${NUM_SIZE}" font-family="Helvetica, Arial, sans-serif" fill="#000">${esc(label)}</text>`;
  }
  return out && `<svg class="st-over" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${out}</svg>`;
}
// The marks in the source page's own frame (they turn with the page).
function marksSvg(st, p, highlight) {
  const s = sizeOf(p), ms = st.marks.filter(m => m.page === p.id);
  if (!ms.length && !highlight) return '';
  return `<svg class="st-marks" viewBox="0 0 ${s.w} ${s.h}" preserveAspectRatio="none" aria-hidden="true">${ms.map(m => m.kind === 'redact'
    ? `<rect x="${m.x * s.w}" y="${m.y * s.h}" width="${m.w * s.w}" height="${m.h * s.h}" fill="#000"/>`
    : `<image href="${m.img}" x="${m.x * s.w}" y="${m.y * s.h}" width="${m.w * s.w}" height="${m.h * s.h}" preserveAspectRatio="none"/>`).join('')}${highlight
    ? `<rect class="st-hl" x="${highlight.x * s.w}" y="${highlight.y * s.h}" width="${highlight.w * s.w}" height="${highlight.h * s.h}"/>` : ''}</svg>`;
}
// How big the sheet is inside a card's slot (which is 4:5), and how the turned image sits in it, all in percent.
function sheetBox(p) {
  const s = sizeOf(p), a = p.rot % 180 ? s.h / s.w : s.w / s.h; // shown width / height
  const fw = Math.min(1, a * 1.25);
  return { w: fw * 100, h: fw / (a * 1.25) * 100, iw: p.rot % 180 ? 100 / a : 100, ih: p.rot % 180 ? 100 * a : 100 };
}
// Turn the shortest way round, so 270° to 0° is a quarter turn, not three.
function turnTo(el, rot) {
  const was = el._deg ?? rot, d = ((rot - was) % 360 + 540) % 360 - 180;
  el._deg = was + d;
  return el._deg;
}

/* ---------- the board ---------- */
function makeCard(p) {
  const el = document.createElement('div');
  el.className = 'st-card';
  el.dataset.id = p.id;
  el.setAttribute('role', 'option');
  el.tabIndex = -1;
  el.innerHTML = `<div class="st-slot"><div class="st-sheet"><div class="st-in"><img class="st-img" alt="" draggable="false"><div class="st-mk"></div></div><div class="st-ov"></div></div></div><span class="st-num mono"></span>`;
  return el;
}
function drawBoard(animate = true) {
  const st = shown(), board = $('st-board');
  const old = new Map([...board.children].map(el => [el.dataset.id, el]));
  const before = animate && !calm() ? new Map([...old].map(([id, el]) => [id, el.getBoundingClientRect()])) : null;
  let born = 0;
  st.pages.forEach((p, i) => {
    let el = old.get(p.id);
    if (!el) { el = makeCard(p); el.classList.add('st-new'); el.style.setProperty('--d', `${Math.min(born++, 14) * 45}ms`); }
    old.delete(p.id);
    if (board.children[i] !== el) board.insertBefore(el, board.children[i] || null);
    const key = keyOf(p), img = el.querySelector('.st-img');
    if (el.dataset.key !== key) {
      if (el.dataset.key) seen.unobserve(el);
      el.dataset.key = key;
      img.dataset.key = key;
      img.classList.toggle('ready', thumbs.has(key));
      if (thumbs.has(key)) img.src = thumbs.get(key); else img.removeAttribute('src');
      seen.observe(el);
    }
    const sb = sheetBox(p), sheet = el.querySelector('.st-sheet'), inner = el.querySelector('.st-in');
    // Only touch what changed, so a 300-page document redraws in a frame.
    const sig = `${p.rot}|${sb.w}|${st.marks.filter(m => m.page === p.id).map(m => `${m.id}${m.x}${m.y}${m.w}${m.h}`).join()}|${JSON.stringify(S.draft?.t === 'wm' ? S.draft.v : st.wm)}|${JSON.stringify(S.draft?.t === 'nums' ? S.draft.v : st.nums)}|${st.nums || S.draft?.t === 'nums' ? `${i}/${st.pages.length}` : ''}`;
    if (el._sig !== sig) {
      el._sig = sig;
      sheet.style.cssText = `width:${sb.w}%;height:${sb.h}%`;
      inner.style.cssText = `width:${sb.iw}%;height:${sb.ih}%;transform:translate(-50%,-50%) rotate(${turnTo(inner, p.rot)}deg)`;
      el.querySelector('.st-mk').innerHTML = marksSvg(st, p);
      el.querySelector('.st-ov').innerHTML = overSvg(st, p, i);
    }
    el.querySelector('.st-num').textContent = i + 1;
    const on = S.sel.has(p.id);
    el.classList.toggle('on', on);
    el.setAttribute('aria-selected', on);
    el.setAttribute('aria-label', `Page ${i + 1}${p.rot ? `, turned ${p.rot}°` : ''}${on ? ', selected' : ''}`);
    el.tabIndex = (S.focus ?? st.pages[0]?.id) === p.id ? 0 : -1;
  });
  old.forEach(el => { seen.unobserve(el); flyOut(el, before?.get(el.dataset.id)); });
  board.classList.toggle('peeking', S.peek !== null);
  if (!before) return;
  // FLIP: cards that moved slide from where they were
  for (const el of board.children) {
    const a = before.get(el.dataset.id);
    if (!a) continue;
    const b = el.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }
}

// A deleted page leaves with a flourish: it's lifted out of the grid (so the others can slide into its place at
// once) and tumbles away. Without motion it just goes.
function flyOut(el, rect) {
  if (!rect || calm()) return el.remove();
  const host = $('st-fx'), h = host.getBoundingClientRect();
  Object.assign(el.style, { position: 'absolute', left: `${rect.left - h.left}px`, top: `${rect.top - h.top}px`, width: `${rect.width}px`, margin: 0 });
  el.classList.remove('st-new');
  host.append(el);
  const spin = (Math.random() - .5) * 50;
  el.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${spin * 2}px, -60px) rotate(${spin}deg) scale(.4)`, opacity: 0, filter: 'blur(2px)' }],
    { duration: 520, easing: 'cubic-bezier(.5, 0, .75, 0)' }).finished.then(() => el.remove(), () => el.remove());
}

/* the wild bits: cards tilt toward the pointer, a scan sweeps the board, confetti for a download */
const FX = !LITE && matchMedia('(pointer: fine)').matches;
function tiltWire() {
  if (!FX) return;
  const board = $('st-board');
  let last = null, raf = 0, ev = null;
  board.addEventListener('pointermove', e => {
    ev = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const card = calm() || document.body.classList.contains('st-dragging') ? null : ev.target.closest?.('.st-card');
      if (last && last !== card) { last.style.removeProperty('--rx'); last.style.removeProperty('--ry'); }
      last = card;
      if (!card) return;
      const r = card.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
      card.style.setProperty('--rx', `${((.5 - y) * 14).toFixed(2)}deg`);
      card.style.setProperty('--ry', `${((x - .5) * 16).toFixed(2)}deg`);
      card.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
      card.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    });
  }, { passive: true });
  board.addEventListener('pointerleave', () => { last?.style.removeProperty('--rx'); last?.style.removeProperty('--ry'); last = null; });
}
function confetti(from) {
  if (calm()) return;
  const c = Object.assign(document.createElement('canvas'), { className: 'st-confetti' }), ctx = c.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  document.body.append(c);
  const r = from?.getBoundingClientRect() || { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const ox = r.left + r.width / 2, oy = r.top + r.height / 2, colors = ['#FF5A6E', '#FFB547', '#2FE0D0', '#9B8CFF', '#EEF0F7'];
  const bits = Array.from({ length: LITE ? 50 : 140 }, () => {
    const a = Math.PI + Math.random() * Math.PI * .9 - .05, v = 6 + Math.random() * 10;
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, w: 4 + Math.random() * 6, h: 6 + Math.random() * 9, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: colors[Math.random() * colors.length | 0] };
  });
  const t0 = performance.now();
  const frame = t => {
    const k = (t - t0) / 1800;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = Math.max(0, 1 - k * k);
    for (const b of bits) {
      b.vy += .32; b.vx *= .985; b.x += b.vx; b.y += b.vy; b.r += b.vr;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h * Math.abs(Math.cos(b.r * 2))); ctx.restore();
    }
    if (k < 1) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}
/* selecting: click, Shift-click a run, Ctrl/Cmd-click one more */
function select(id, e = {}) {
  const ids = cur.pages.map(p => p.id);
  if (e.shiftKey && S.anchor && ids.includes(S.anchor)) {
    const [a, b] = [ids.indexOf(S.anchor), ids.indexOf(id)].sort((x, y) => x - y);
    if (!(e.metaKey || e.ctrlKey)) S.sel.clear();
    ids.slice(a, b + 1).forEach(i => S.sel.add(i));
  } else if (e.metaKey || e.ctrlKey || e.toggle) {
    S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id);
    S.anchor = id;
  } else {
    S.sel = new Set([id]);
    S.anchor = id;
  }
  S.focus = id;
  refresh();
}
const chosen = () => cur.pages.filter(p => S.sel.has(p.id)).map(p => p.id);

/* dragging pages: mouse drags at once; on touch a short hold starts the drag, so the board still scrolls */
function boardDown(e) {
  const card = e.target.closest('.st-card');
  if (!card || e.button > 0) return;
  const id = card.dataset.id, x0 = e.clientX, y0 = e.clientY, touch = e.pointerType !== 'mouse';
  let drag = null, timer = 0, moved = false;
  const begin = ev => {
    if (!S.sel.has(id)) { S.sel = new Set([id]); S.anchor = id; refresh(); }
    drag = startDrag(chosen(), ev);
  };
  if (touch) timer = setTimeout(() => { if (!moved) { navigator.vibrate?.(8); begin(e); } }, 320);
  const move = ev => {
    if (drag) { ev.preventDefault(); return drag.move(ev); }
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 6) { moved = true; clearTimeout(timer); if (!touch) begin(ev); }
  };
  const up = ev => {
    clearTimeout(timer);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    if (drag) return drag.end(ev.type === 'pointerup');
    if (!moved && ev.type === 'pointerup') {
      const now = Date.now();
      if (card._last && now - card._last < 320) { card._last = 0; return openPage(id); } // double click or double tap
      card._last = now;
      select(id, e);
    }
  };
  addEventListener('pointermove', move, { passive: false });
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}
function startDrag(ids, e) {
  const board = $('st-board'), cards = [...board.children];
  document.body.classList.add('st-dragging');
  const ghost = document.createElement('div');
  ghost.className = 'st-ghost';
  const first = cur.pages.find(p => p.id === ids[0]);
  const stack = ids.slice(0, 3).map(id => cur.pages.find(p => p.id === id)).reverse();
  ghost.innerHTML = stack.map((p, k) => `<span class="st-ghost-pg" style="--k:${stack.length - 1 - k}">${thumbs.has(keyOf(p)) ? `<img src="${thumbs.get(keyOf(p))}" alt="">` : ''}</span>`).join('') + `<b>${ids.length}</b>`;
  if (ids.length < 2) ghost.querySelector('b').remove();
  document.body.append(ghost);
  const line = document.createElement('div');
  line.className = 'st-drop-line';
  board.append(line);
  cards.forEach(c => c.classList.toggle('lifted', ids.includes(c.dataset.id)));
  // card positions in page coordinates, so scrolling while dragging doesn't throw them off
  const rects = cards.map(c => { const r = c.getBoundingClientRect(); return { id: c.dataset.id, l: r.left + scrollX, t: r.top + scrollY, w: r.width, h: r.height }; });
  const br = board.getBoundingClientRect(), bx = br.left + scrollX, by = br.top + scrollY;
  let at = null, lastE = e, raf = 0;
  const place = () => {
    const px = lastE.clientX + scrollX, py = lastE.clientY + scrollY;
    ghost.style.transform = `translate3d(${lastE.clientX + 12}px, ${lastE.clientY + 12}px, 0)`;
    // the row under the pointer, then the first card in it whose middle is right of the pointer
    const row = rects.filter(r => py >= r.t - 8 && py <= r.t + r.h + 8);
    const inRow = row.length ? row : rects.filter(r => Math.abs(r.t - rects.reduce((b, q) => Math.abs(q.t - py) < Math.abs(b - py) ? q.t : b, rects[0].t)) < 2);
    const target = inRow.find(r => px < r.l + r.w / 2);
    const idx = target ? rects.indexOf(target) : rects.indexOf(inRow.at(-1)) + 1;
    at = idx;
    const ref = target || inRow.at(-1), lx = target ? ref.l - 7 : ref.l + ref.w + 5;
    line.style.transform = `translate3d(${lx - bx}px, ${ref.t - by}px, 0)`;
    line.style.height = `${ref.h}px`;
    // scroll when the pointer is near the top or bottom of the window
    const edge = 70, v = lastE.clientY < edge ? -(edge - lastE.clientY) / 3 : lastE.clientY > innerHeight - edge ? (lastE.clientY - innerHeight + edge) / 3 : 0;
    if (v) { scrollBy(0, v); raf = requestAnimationFrame(place); } else raf = 0;
  };
  place();
  return {
    move(ev) { lastE = ev; if (!raf) raf = requestAnimationFrame(place); },
    end(drop) {
      cancelAnimationFrame(raf);
      ghost.remove(); line.remove();
      cards.forEach(c => c.classList.remove('lifted'));
      document.body.classList.remove('st-dragging');
      if (!drop || at === null) return;
      const order = rects.map(r => r.id), before = order.slice(at).find(id => !ids.includes(id)) || null;
      const now = cur.pages.map(p => p.id), next = [...now.filter(id => !ids.includes(id))];
      const bi = before ? next.indexOf(before) : next.length;
      next.splice(bi, 0, ...ids.filter(id => now.includes(id)));
      if (next.join() === now.join()) return;
      commit({ t: 'move', ids, before }, `Moved ${pagesText(ids)}`, keyOf(cur.pages.find(p => p.id === ids[0])));
    },
  };
}

/* keyboard on the board */
function boardKey(e) {
  const ids = cur.pages.map(p => p.id);
  if (!ids.length) return;
  const i = Math.max(0, ids.indexOf(S.focus ?? ids[0]));
  const cards = [...$('st-board').children], top0 = cards[0]?.offsetTop;
  const cols = Math.max(1, cards.findIndex(c => c.offsetTop !== top0) === -1 ? cards.length : cards.findIndex(c => c.offsetTop !== top0));
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: -1e9, End: 1e9 }[e.key];
  const mod = e.metaKey || e.ctrlKey;
  if (step !== undefined) {
    e.preventDefault();
    const j = Math.max(0, Math.min(ids.length - 1, i + step));
    if (e.altKey && S.sel.size) { // move the selected pages one place
      const sel = chosen(), first = ids.indexOf(sel[0]), last = ids.indexOf(sel.at(-1));
      const rest = ids.filter(id => !S.sel.has(id));
      if (step < 0 && first > 0) commit({ t: 'move', ids: sel, before: ids[first - 1] }, `Moved ${pagesText(sel)}`);
      if (step > 0 && last < ids.length - 1) commit({ t: 'move', ids: sel, before: rest[rest.indexOf(ids[last + 1]) + 1] || null }, `Moved ${pagesText(sel)}`);
      return focusCard();
    }
    S.focus = ids[j];
    if (e.shiftKey) select(ids[j], { shiftKey: true }); else if (!mod) select(ids[j]); else refresh();
    return focusCard();
  }
  if (e.key === ' ') { e.preventDefault(); select(ids[i], { toggle: true }); return focusCard(); }
  if (e.key === 'Enter') { e.preventDefault(); return openPage(ids[i]); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return act('delete'); }
  if (e.key.toLowerCase() === 'r' && !mod) { e.preventDefault(); return act(e.shiftKey ? 'left' : 'right'); }
  if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); S.sel = new Set(ids); return refresh(); }
  if (e.key === 'Escape' && S.sel.size) { S.sel.clear(); refresh(); }
}
const focusCard = () => $('st-board').querySelector(`[data-id="${S.focus}"]`)?.focus({ preventScroll: false });

/* ---------- tools ---------- */
const RAIL = [
  ['left', 'Turn left', 'rotate-cw', 'flip-x'], ['right', 'Turn right', 'rotate-cw'], ['delete', 'Delete', 'trash-2'],
  ['first', 'Move to start', 'arrow-up'], ['last', 'Move to end', 'arrow-down'], ['add', 'Add pages', 'file-up'], null,
  ['sign', 'Sign', 'signature'], ['watermark', 'Watermark', 'stamp'], ['numbers', 'Page numbers', 'list-ordered'], ['redact', 'Redact', 'eye-off'], null,
  ['leak', 'Leak check', 'shield-check'], ['workflow', 'Save as Workflow', 'bolt'],
];
function drawRail() {
  $('st-rail').innerHTML = RAIL.map(r => r ? `<button type="button" class="st-tool" data-act="${r[0]}" aria-label="${r[1]}" title="${r[1]}">${icon(r[2], r[3] || '')}<span>${r[1]}</span></button>` : '<hr>').join('');
  $('st-rail').onclick = e => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act); };
}
const needSel = () => { const ids = chosen(); if (!ids.length) { showToast('Select one or more pages first.', true); return null; } return ids; };
function act(a) {
  if (a === 'left' || a === 'right') {
    const ids = chosen().length ? chosen() : cur.pages.map(p => p.id);
    return commit({ t: 'turn', ids, by: a === 'left' ? -90 : 90 }, `Turned ${chosen().length ? pagesText(ids) : 'every page'} ${a}`, keyOf(cur.pages.find(p => p.id === ids[0])));
  }
  if (a === 'delete') {
    const ids = needSel();
    if (!ids) return;
    if (ids.length === cur.pages.length) return showToast('A PDF needs at least one page.', true);
    const label = `Deleted ${pagesText(ids)}`, key = keyOf(cur.pages.find(p => p.id === ids[0]));
    S.sel.clear();
    return commit({ t: 'delete', ids }, label, key);
  }
  if (a === 'first' || a === 'last') {
    const ids = needSel();
    if (!ids) return;
    const before = a === 'first' ? cur.pages.find(p => !ids.includes(p.id))?.id || null : null;
    const now = cur.pages.map(p => p.id), rest = now.filter(id => !ids.includes(id)), at = before ? rest.indexOf(before) : rest.length;
    if ([...rest.slice(0, at), ...ids, ...rest.slice(at)].join() === now.join()) return showToast(`Already at the ${a === 'first' ? 'start' : 'end'}.`);
    return commit({ t: 'move', ids, before }, `Moved ${pagesText(ids)} to the ${a === 'first' ? 'start' : 'end'}`, keyOf(cur.pages.find(p => p.id === ids[0])));
  }
  if (a === 'add') return $('st-add-file').click();
  if (a === 'leak') return leakCheck();
  if (a === 'workflow') return saveWorkflow();
  openPanel(a);
}
async function addPages(f) {
  try {
    progress(`Adding ${f.name}`);
    const k = await addSource(f), after = chosen().at(-1) || null;
    const pages = S.files[k].sizes.map((_, p) => ({ id: newId(), src: { f: k, p }, rot: 0 }));
    commit({ t: 'add', pages, after }, `Added ${plural(pages.length, 'page')} from ${f.name}`, `${k}:0`);
    S.sel = new Set(pages.map(p => p.id));
    refresh();
  } catch (e) { showToast(e instanceof UserError ? e.message : `${f.name} couldn't be added.`, true); }
  finally { setLoading(false); }
}

/* the side panel for tools with settings */
const field = (id, label, inner) => `<label class="field"><span class="field-label">${label}</span>${inner}</label>`;
const pick = (id, opts, v) => `<select id="${id}" class="input">${opts.map(([k, l]) => `<option value="${k}"${String(k) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
function openPanel(tool) {
  S.tool = tool;
  S.draft = null;
  document.body.dataset.tool = tool;
  document.querySelectorAll('.st-tool').forEach(b => b.classList.toggle('on', b.dataset.act === tool));
  const p = $('st-panel'), head = (t, ic) => `<div class="st-panel-head"><h2>${icon(ic)}${t}</h2><button type="button" class="icon-btn" id="sp-close" aria-label="Close">${icon('x')}</button></div>`;
  if (tool === 'watermark') {
    const v = cur.wm || { text: 'CONFIDENTIAL', angle: 'diag', color: 'grey', opacity: .2 };
    p.innerHTML = head('Watermark', 'stamp') + field('', 'Text', `<input id="sp-text" class="input" value="${esc(v.text)}" maxlength="60">`) +
      `<div class="field-row">${field('', 'Direction', pick('sp-angle', [['diag', 'Diagonal'], ['flat', 'Level']], v.angle))}${field('', 'Colour', pick('sp-color', [['grey', 'Grey'], ['red', 'Red'], ['blue', 'Blue'], ['black', 'Black']], v.color))}</div>` +
      field('', 'Strength', pick('sp-op', [['.2', 'Faint'], ['.35', 'Medium'], ['.6', 'Strong'], ['1', 'Solid']], v.opacity)) +
      `<p class="hint">Shown on every page as you type. It goes on top, upright, whichever way a page is turned.</p>
      <div class="st-panel-do"><button type="button" class="btn btn-sm" id="sp-apply">${icon('stamp')}Apply</button>${cur.wm ? `<button type="button" class="btn-ghost btn-sm" id="sp-remove">${icon('trash-2')}Remove</button>` : ''}</div>`;
    const read = () => ({ text: val('sp-text').trim(), angle: val('sp-angle'), color: val('sp-color'), opacity: +val('sp-op') });
    const latin = LATIN_ONLY;
    p.oninput = p.onchange = () => { S.draft = { t: 'wm', v: read() }; $('sp-text').setCustomValidity(stampable(S.draft.v.text) ? '' : latin); drawBoard(false); };
    S.draft = { t: 'wm', v: read() };
    $('sp-apply').onclick = () => { const v2 = read(); if (!v2.text) return showToast('Type the watermark text.', true); if (!stampable(v2.text)) return showToast(latin, true); S.draft = null; commit({ t: 'wm', v: v2 }, `Watermark “${v2.text}”`); closePanel(); };
    if ($('sp-remove')) $('sp-remove').onclick = () => { S.draft = null; commit({ t: 'wm', v: null }, 'Removed the watermark'); closePanel(); };
  } else if (tool === 'numbers') {
    const v = cur.nums || { pos: 'bottom-center', fmt: 'of', start: 1 };
    p.innerHTML = head('Page numbers', 'list-ordered') +
      field('', 'Position', pick('sp-pos', [['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-center', 'Top centre'], ['top-right', 'Top right'], ['top-left', 'Top left']], v.pos)) +
      `<div class="field-row">${field('', 'Style', pick('sp-fmt', [['n', '1'], ['page', 'Page 1'], ['of', 'Page 1 of 9'], ['slash', '1 / 9']], v.fmt))}${field('', 'Start at', `<input id="sp-start" class="input" type="number" min="1" value="${v.start}" inputmode="numeric">`)}</div>
      <p class="hint">Numbers follow the page order, so they update as you move and delete pages.</p>
      <div class="st-panel-do"><button type="button" class="btn btn-sm" id="sp-apply">${icon('list-ordered')}Apply</button>${cur.nums ? `<button type="button" class="btn-ghost btn-sm" id="sp-remove">${icon('trash-2')}Remove</button>` : ''}</div>`;
    const read = () => ({ pos: val('sp-pos'), fmt: val('sp-fmt'), start: Math.max(1, parseInt(val('sp-start')) || 1) });
    p.oninput = p.onchange = () => { S.draft = { t: 'nums', v: read() }; drawBoard(false); };
    S.draft = { t: 'nums', v: read() };
    $('sp-apply').onclick = () => { S.draft = null; commit({ t: 'nums', v: read() }, 'Page numbers'); closePanel(); };
    if ($('sp-remove')) $('sp-remove').onclick = () => { S.draft = null; commit({ t: 'nums', v: null }, 'Removed page numbers'); closePanel(); };
  } else if (tool === 'sign') {
    p.innerHTML = head('Sign', 'signature') + `<div class="seg" role="group" aria-label="How to sign" id="o-sigmode">
        <button type="button" class="seg-btn" data-k="draw" aria-pressed="true" onclick="segPick(this)">${icon('signature')}Draw</button>
        <button type="button" class="seg-btn" data-k="type" aria-pressed="false" onclick="segPick(this)">${icon('type')}Type</button>
        <button type="button" class="seg-btn" data-k="upload" aria-pressed="false" onclick="segPick(this)">${icon('img')}Upload</button></div>
      <div id="o-sigmode-type" class="options-sub hidden">${field('', 'Your name', '<input id="o-sigtext" class="input" autocomplete="name" placeholder="Jane Doe">')}${field('', 'Style', pick('o-sigfont', SIG_FONTS, SIG_FONTS[0][0]))}</div>
      <div id="o-sigmode-upload" class="options-sub hidden">${field('', 'Photo or scan of your signature', '<input id="o-sigfile" type="file" accept="image/*" class="input file-pick">')}</div>
      <canvas id="pad" class="pad" width="900" height="260" aria-label="Signature pad"></canvas>
      <div class="row"><button type="button" class="chip" id="sp-clear">${icon('trash-2')}Clear</button></div>
      ${field('', 'Size on the page', '<input id="sp-size" type="range" min="10" max="60" value="28">')}
      <p class="hint">Then click a page on the board, or the button below, and click where the signature goes. Drag it to move it; drag its corner to resize.</p>
      <div class="st-panel-do"><button type="button" class="btn btn-sm" id="sp-place">${icon('signature')}Place on ${S.sel.size ? 'the selected page' : 'page 1'}</button></div>`;
    padInit();
    const clear = () => $('pad').getContext('2d').clearRect(0, 0, 900, 260);
    $('sp-clear').onclick = clear;
    $('o-sigmode').addEventListener('pick', e => { clear(); if (e.detail === 'type') { sigType(); $('o-sigtext').focus(); } if (e.detail === 'upload' && $('o-sigfile').files[0]) sigUpload($('o-sigfile').files[0]); });
    $('o-sigtext').oninput = $('o-sigfont').onchange = sigType;
    $('o-sigfile').onchange = e => e.target.files[0] && sigUpload(e.target.files[0]);
    $('sp-place').onclick = () => openPage(chosen()[0] || cur.pages[0].id, 'sign');
  } else if (tool === 'redact') {
    p.innerHTML = head('Redact', 'eye-off') + `<p class="hint">Open a page and drag over anything to hide. Pages with a black box are rebuilt as images when you download, so what's under it is gone for good.</p>
      <div class="st-panel-do"><button type="button" class="btn btn-sm" id="sp-open">${icon('eye-off')}Draw boxes on ${S.sel.size ? 'the selected page' : 'page 1'}</button></div>
      <h3 class="st-sub">Find and black out</h3>
      ${field('', 'Words or phrases, one per line', '<textarea id="sp-find" class="input" rows="3" placeholder="Jane Smith&#10;Account 4471"></textarea>')}
      <div class="check-grid">${Object.entries(FIND_PRESETS).map(([k, [, l]]) => check(`sp-p-${k}`, l, false)).join('')}</div>
      <div class="field-row">${check('sp-whole', 'Whole words only', true)}${check('sp-case', 'Match capitals', false)}</div>
      <div class="st-panel-do"><button type="button" class="btn-ghost btn-sm" id="sp-find-go">${icon('search')}Find</button><span class="hint" id="sp-found" aria-live="polite"></span></div>`;
    $('sp-open').onclick = () => openPage(chosen()[0] || cur.pages[0].id, 'redact');
    $('sp-find-go').onclick = () => findAndRedact();
  }
  $('sp-close').onclick = closePanel;
  p.classList.remove('hidden');
  document.body.classList.add('st-panel-open');
  drawBoard(false);
  p.querySelector('input, select, textarea, canvas')?.focus?.({ preventScroll: true });
}
function closePanel() {
  S.tool = null;
  S.draft = null;
  delete document.body.dataset.tool;
  document.querySelectorAll('.st-tool').forEach(b => b.classList.remove('on'));
  $('st-panel').classList.add('hidden');
  $('st-panel').replaceChildren();
  document.body.classList.remove('st-panel-open');
  if (cur) drawBoard(false);
}
// Search the pages' text (each source page once) and black out every match, as one step.
async function findAndRedact() {
  const pats = makePatterns(val('sp-find').split('\n'), { exact: $('sp-case').checked, whole: $('sp-whole').checked, presets: Object.keys(FIND_PRESETS).filter(k => $(`sp-p-${k}`).checked) });
  if (!pats.length) return showToast('Type what to look for, or tick a kind of data.', true);
  try {
    const marks = [];
    for (const [k, p] of cur.pages.entries()) {
      progress(`Searching page ${k + 1} of ${cur.pages.length}`, k / cur.pages.length);
      const { lines } = await pageLines(srcOf(p).view, p.src.p + 1);
      for (const line of lines) for (const re of pats) {
        re.lastIndex = 0;
        for (const m of line.text.matchAll(re)) {
          const box = m[0].trim() && lineBox(line, m.index, m.index + m[0].length);
          if (box) marks.push({ id: newId(), page: p.id, kind: 'redact', ...box });
        }
      }
    }
    setLoading(false);
    $('sp-found').textContent = marks.length ? `${marks.length} found` : 'Nothing found.';
    if (marks.length) commit({ t: 'mark', marks }, `Blacked out ${marks.length} ${marks.length === 1 ? 'match' : 'matches'}`, keyOf(cur.pages.find(p => p.id === marks[0].page)));
  } finally { setLoading(false); }
}

/* ---------- the large page view: place signatures, draw redactions, move and resize marks, compare ---------- */
const V = { id: null, mode: 'move', compare: false, hl: null };
// A point on the page as shown (0..1) to the source page's own frame, and back. Studio turns pages clockwise.
const toSrc = (u, v, rot) => rot === 90 ? [v, 1 - u] : rot === 180 ? [1 - u, 1 - v] : rot === 270 ? [1 - v, u] : [u, v];
function boxToSrc(a, b, rot) {
  const [x1, y1] = toSrc(a.u, a.v, rot), [x2, y2] = toSrc(b.u, b.v, rot);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}
async function openPage(id, mode = 'move', hl = null) {
  Object.assign(V, { id, mode, compare: false, hl });
  const d = $('st-view');
  if (!d.open) d.showModal();
  await viewDraw(true);
}
async function viewDraw(render) {
  const d = $('st-view'), st = cur, i = st.pages.findIndex(p => p.id === V.id);
  if (i < 0) return d.close();
  const p = st.pages[i], s = sizeOf(p), sh = shownSize(p);
  if (render || !d.querySelector('.sv-stage')) {
    d.innerHTML = `<div class="sv-top">
        <div class="sv-nav"><button type="button" class="icon-btn" data-sv="prev" aria-label="Previous page">${icon('chevron-left')}</button><span class="mono" id="sv-label"></span><button type="button" class="icon-btn" data-sv="next" aria-label="Next page">${icon('chevron-right')}</button></div>
        <div class="seg" role="group" aria-label="What a click does" id="sv-mode">
          <button type="button" class="seg-btn" data-k="move">${icon('click')}Move</button>
          <button type="button" class="seg-btn" data-k="sign">${icon('signature')}Sign</button>
          <button type="button" class="seg-btn" data-k="redact">${icon('eye-off')}Redact</button></div>
        <div class="sv-end"><button type="button" class="chip" data-sv="compare" aria-pressed="false">${icon('eye')}Compare</button>
          <button type="button" class="icon-btn" data-sv="close" aria-label="Close">${icon('x')}</button></div>
      </div>
      <div class="sv-body"><div class="sv-was hidden"><span class="label">Original</span><div class="sv-sheet sv-orig"></div></div>
        <div class="sv-now"><span class="label sv-now-label hidden">Now</span><div class="sv-sheet sv-stage" data-mode=""><div class="sv-in"><canvas></canvas><div class="sv-marks"></div></div><div class="sv-over"></div></div></div></div>
      <p class="sv-hint hint" id="sv-hint"></p>`;
    d.onclick = e => {
      const b = e.target.closest('[data-sv]');
      if (e.target === d) return d.close();
      if (!b) return;
      const k = b.dataset.sv, ids = cur.pages.map(q => q.id), j = ids.indexOf(V.id);
      if (k === 'close') d.close();
      if (k === 'prev' && j > 0) { V.id = ids[j - 1]; viewDraw(true); }
      if (k === 'next' && j < ids.length - 1) { V.id = ids[j + 1]; viewDraw(true); }
      if (k === 'compare') { V.compare = !V.compare; viewDraw(true); }
      if (k === 'repeat') repeatMark(b.dataset.mark);
      if (k === 'del') commit({ t: 'unmark', ids: [b.dataset.mark] }, b.dataset.kind === 'redact' ? 'Removed a black box' : 'Removed a signature', keyOf(p));
    };
    $('sv-mode').onclick = e => { const b = e.target.closest('[data-k]'); if (b) { V.mode = b.dataset.k; if (V.mode === 'sign' && S.tool !== 'sign') openPanel('sign'); viewDraw(); } };
    d.onkeydown = e => {
      if (e.target.matches('input, textarea')) return;
      if (e.key === 'ArrowLeft') d.querySelector('[data-sv=prev]').click();
      if (e.key === 'ArrowRight') d.querySelector('[data-sv=next]').click();
    };
    const stageEl = d.querySelector('.sv-stage');
    stageEl.onpointerdown = viewDown;
    // the page is drawn at the size it's shown, up to twice the screen's pixels
    const fit = () => {
      const W = Math.min(innerWidth - 48, (V.compare ? (innerWidth - 72) / 2 : 980)), H = innerHeight - 190, a = sh.w / sh.h;
      const w = Math.min(W, H * a);
      d.querySelectorAll('.sv-sheet').forEach(el => { el.style.width = `${w}px`; el.style.height = `${w / a}px`; });
      return w;
    };
    const w = fit(), px = w * Math.min(devicePixelRatio || 1, LITE ? 1.5 : 2) / sh.w;
    const c = await renderPage(srcOf(p).view, p.src.p + 1, px);
    const old = stageEl.querySelector('canvas');
    c.className = old.className;
    old.replaceWith(c);
    if (V.compare) {
      const o = await renderPage(srcOf(p).view, p.src.p + 1, px * (p.rot % 180 ? s.w / sh.w : 1));
      const orig = d.querySelector('.sv-orig');
      orig.replaceChildren(o);
      orig.style.height = `${w / (sh.w / sh.h)}px`; // as tall as the page beside it; the width follows its own shape
      orig.style.width = `${w / (sh.w / sh.h) * s.w / s.h}px`;
      d.querySelector('.sv-was').classList.remove('hidden');
      d.querySelector('.sv-now-label').classList.remove('hidden');
      d.classList.add('comparing');
    } else d.classList.remove('comparing');
  }
  const stageEl = d.querySelector('.sv-stage'), inner = d.querySelector('.sv-in');
  const sb = sheetBox(p);
  inner.style.cssText = `width:${sb.iw}%;height:${sb.ih}%;transform:translate(-50%,-50%) rotate(${p.rot}deg)`;
  stageEl.dataset.mode = V.mode;
  d.querySelectorAll('#sv-mode [data-k]').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === V.mode));
  d.querySelector('[data-sv=compare]').setAttribute('aria-pressed', V.compare);
  $('sv-label').textContent = `Page ${i + 1} of ${st.pages.length}`;
  $('sv-hint').textContent = { move: 'Drag a signature or black box to move it, or its corner to resize it.', sign: 'Click where your signature goes.', redact: 'Drag over anything to black it out.' }[V.mode];
  // marks: HTML boxes in the source frame, so they turn with the page
  d.querySelector('.sv-marks').innerHTML = st.marks.filter(m => m.page === p.id).map(m => `<div class="sv-mark sv-${m.kind}" data-mark="${m.id}" style="left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%">${m.kind === 'sign' ? `<img src="${m.img}" alt="Signature" draggable="false">` : ''}<i class="sv-handle" data-handle="1"></i>
      <span class="sv-tools"><button type="button" class="chip" data-sv="del" data-mark="${m.id}" data-kind="${m.kind}" aria-label="Remove">${icon('trash-2')}</button>${m.kind === 'redact' ? `<button type="button" class="chip" data-sv="repeat" data-mark="${m.id}" title="Black out this spot on every page">${icon('stack')}Every page</button>` : ''}</span></div>`).join('') +
    (V.hl ? `<div class="sv-hl" style="left:${V.hl.x * 100}%;top:${V.hl.y * 100}%;width:${V.hl.w * 100}%;height:${V.hl.h * 100}%"></div>` : '');
  d.querySelector('.sv-over').innerHTML = overSvg(st, p, i);
}
function viewDown(e) {
  if (e.target.closest('.sv-tools')) return;
  const stageEl = e.currentTarget, r = stageEl.getBoundingClientRect(), p = cur.pages.find(q => q.id === V.id);
  const at = ev => ({ u: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), v: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) });
  const a = at(e), markEl = e.target.closest('.sv-mark');
  try { stageEl.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  const done = fn => { stageEl.onpointermove = null; stageEl.onpointerup = ev => { stageEl.onpointermove = stageEl.onpointerup = null; fn(ev); }; };
  if (markEl) { // move or resize a mark
    e.preventDefault();
    const m = cur.marks.find(q => q.id === markEl.dataset.mark), resize = !!e.target.closest('[data-handle]'), [sx, sy] = toSrc(a.u, a.v, p.rot);
    let next = m;
    stageEl.onpointermove = ev => {
      const b = at(ev), [x, y] = toSrc(b.u, b.v, p.rot);
      next = resize ? { ...m, w: Math.max(.02, x - m.x), h: Math.max(.01, m.kind === 'sign' ? (x - m.x) * m.h / m.w : y - m.y) }
        : { ...m, x: Math.min(1 - m.w, Math.max(0, m.x + x - sx)), y: Math.min(1 - m.h, Math.max(0, m.y + y - sy)) };
      Object.assign(markEl.style, { left: `${next.x * 100}%`, top: `${next.y * 100}%`, width: `${next.w * 100}%`, height: `${next.h * 100}%` });
    };
    stageEl.onpointerup = () => {
      stageEl.onpointermove = stageEl.onpointerup = null;
      if (next !== m) commit({ t: 'remark', mark: next }, `${resize ? 'Resized' : 'Moved'} a ${m.kind === 'sign' ? 'signature' : 'black box'}`, keyOf(p));
    };
    return;
  }
  if (V.mode === 'sign') {
    const s = padImage();
    if (!s) { if (S.tool !== 'sign') openPanel('sign'); return showToast('Draw, type or upload your signature in the panel first.', true); }
    // sized on the page as shown, then stored in the source frame; the picture is turned to match, so it reads upright
    const sh = shownSize(p), w = +($('sp-size')?.value || 28) / 100, h = w * s.ratio * sh.w / sh.h;
    const box = boxToSrc({ u: a.u - w / 2, v: a.v - h / 2 }, { u: a.u + w / 2, v: a.v + h / 2 }, p.rot);
    return turnImage(s.url, -p.rot).then(img => commit({ t: 'mark', marks: [{ id: newId(), page: p.id, kind: 'sign', img, ...box }] }, `Signed ${pagesText([p.id])}`, keyOf(p)));
  }
  if (V.mode === 'redact') {
    const ghost = document.createElement('div');
    ghost.className = 'sv-drawing';
    stageEl.append(ghost);
    stageEl.onpointermove = ev => {
      const b = at(ev);
      Object.assign(ghost.style, { left: `${Math.min(a.u, b.u) * 100}%`, top: `${Math.min(a.v, b.v) * 100}%`, width: `${Math.abs(b.u - a.u) * 100}%`, height: `${Math.abs(b.v - a.v) * 100}%` });
    };
    stageEl.onpointerup = ev => {
      stageEl.onpointermove = stageEl.onpointerup = null;
      ghost.remove();
      const box = boxToSrc(a, at(ev), p.rot);
      if (box.w > .006 && box.h > .004) commit({ t: 'mark', marks: [{ id: newId(), page: p.id, kind: 'redact', ...box }] }, `Blacked out part of ${pagesText([p.id])}`, keyOf(p));
    };
  }
}
// A picture turned by a multiple of 90°, as a PNG data URL.
async function turnImage(url, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (!deg) return url;
  const img = await loadImg(url), side = deg % 180, c = Object.assign(document.createElement('canvas'), { width: side ? img.height : img.width, height: side ? img.width : img.height });
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(deg * Math.PI / 180);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  return c.toDataURL('image/png');
}
function repeatMark(id) {
  const m = cur.marks.find(q => q.id === id);
  if (!m) return;
  const marks = cur.pages.filter(p => p.id !== m.page).map(p => ({ ...m, id: newId(), page: p.id }));
  if (marks.length) commit({ t: 'mark', marks }, `Blacked out the same spot on ${plural(marks.length + 1, 'page')}`, keyOf(cur.pages.find(p => p.id === m.page)));
  showToast(`Blacked out on every page. Undo takes it back.`);
}

/* ---------- the timeline ---------- */
function drawTimeline() {
  const grew = S.edits.length > (drawTimeline.n ?? 0) && S.at === S.edits.length;
  Object.assign(drawTimeline, { at: S.at, n: S.edits.length });
  const steps = [{ label: `Opened ${S.files[0]?.name || ''}`, key: '0:0' }, ...S.edits];
  $('st-time').innerHTML = `<span class="label st-time-label">Timeline</span><ol class="st-steps">${steps.map((e, k) => `<li><button type="button" class="st-step${k === S.at ? ' now' : ''}${k > S.at ? ' undone' : ''}" data-step="${k}" aria-current="${k === S.at ? 'step' : 'false'}" title="${esc(e.label)}">
      <span class="st-step-pic">${thumbs.has(e.key) ? `<img src="${thumbs.get(e.key)}" alt="">` : ''}</span><span class="st-step-text"><b>${k ? `${k}.` : ''} ${esc(e.label)}</b></span></button></li>`).join('')}</ol>`;
  const ol = $('st-time').querySelector('.st-steps'), now = ol.querySelector('.now');
  if (grew && S.edits.length) now?.classList.add('fresh'); // the newest step slides in
  if (now) ol.scrollTo({ left: now.offsetLeft - ol.clientWidth / 2 + now.offsetWidth / 2, behavior: calm() ? 'auto' : 'smooth' }); // not scrollIntoView: that scrolls the page too
}
function timelineWire() {
  const t = $('st-time');
  t.onclick = e => { const b = e.target.closest('[data-step]'); if (b) { S.peek = null; go(+b.dataset.step); } };
  // hover (or press and hold on touch) shows the board at that step without going there
  const peek = k => { if (S.peek !== k) { S.peek = k; drawBoard(false); } };
  const unpeek = () => { if (S.peek !== null) { S.peek = null; drawBoard(false); } };
  t.onpointerover = e => { const b = e.target.closest('[data-step]'); if (b && e.pointerType === 'mouse') peek(+b.dataset.step); };
  t.onpointerleave = unpeek;
  let hold;
  t.ontouchstart = e => { const b = e.target.closest('[data-step]'); if (b) hold = setTimeout(() => peek(+b.dataset.step), 350); };
  t.ontouchend = t.ontouchcancel = () => { clearTimeout(hold); unpeek(); };
}

/* ---------- building the PDF ---------- */
async function libOf(k) {
  const f = S.files[k];
  return f.lib ??= await openPdf(f.file);
}
async function buildPdf(st, { check = false } = {}) {
  await need('pdflib');
  const out = await PDFLib.PDFDocument.create(), cache = {}, n = st.pages.length;
  for (const [i, p] of st.pages.entries()) {
    progress(check ? `Checking page ${i + 1} of ${n}` : `Building page ${i + 1} of ${n}`, i / n * (check ? .4 : .9));
    const ms = st.marks.filter(m => m.page === p.id), boxes = ms.filter(m => m.kind === 'redact');
    let page;
    if (boxes.length) { // true redaction: the page becomes a picture with the boxes burnt in
      await addImagePage(out, await pageJpeg(srcOf(p).view, p.src.p + 1, 200, .9, (ctx, c) => {
        ctx.fillStyle = '#000';
        boxes.forEach(b => ctx.fillRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height));
      }));
      page = out.getPage(out.getPageCount() - 1);
    } else {
      [page] = await out.copyPages(await libOf(p.src.f), [p.src.p]);
      out.addPage(page);
    }
    for (const m of ms.filter(q => q.kind === 'sign')) {
      const img = cache[m.img] ??= await out.embedPng(m.img), fr = frame(page), pt = fr.at(m.x * fr.w, (m.y + m.h) * fr.h);
      page.drawImage(img, { x: pt.x, y: pt.y, width: m.w * fr.w, height: m.h * fr.h, rotate: PDFLib.degrees(fr.r) });
    }
    if (p.rot) page.setRotation(PDFLib.degrees((page.getRotation().angle + p.rot) % 360));
  }
  if (st.nums) await stampNumbers(out, st.nums);
  if (st.wm?.text) await stampText(out, st.wm);
  if (st.clean.annots) dropAnnots(out, type => type === 'Link' || type === 'Widget');
  if (st.clean.forms) dropAnnots(out, type => type !== 'Widget');
  // keep the document's own details (title, author…) unless you removed them; the software is always Nebula
  const src = await libOf(0);
  if (!st.clean.meta) {
    for (const k of ['Title', 'Author', 'Subject', 'Creator']) { const v = src[`get${k}`]?.(); if (v) out[`set${k}`](v); }
    const kw = src.getKeywords?.();
    if (kw) out.setKeywords([kw]);
  }
  out.setProducer('Nebula Studio');
  if (st.clean.meta) out.setCreator('Nebula Studio');
  return out;
}

/* ---------- leak check (unique to Nebula): what's in the file you're about to share ---------- */
async function findLeaks() {
  document.body.classList.add('st-scanning');
  try { return await findLeaksIn(); } finally { document.body.classList.remove('st-scanning'); }
}
async function findLeaksIn() {
  const st = cur, doc = await buildPdf(st, { check: true }), bytes = await doc.save();
  const view = await openView(new File([bytes], 'check.pdf', { type: 'application/pdf' }));
  const found = [];
  try {
    const hits = await findMatches(view, makePatterns([], { presets: ['email', 'phone', 'card'] }));
    for (const h of hits) {
      const p = st.pages[h.page - 1];
      if (!p) continue;
      // the hit is on the page as shown; marks live in the source frame
      const box = boxToSrc({ u: h.box.x, v: h.box.y }, { u: h.box.x + h.box.w, v: h.box.y + h.box.h }, p.rot);
      const kind = /@/.test(h.text) ? 'Email address' : h.text.replace(/\D/g, '').length >= 13 ? 'Card or account number' : 'Phone number';
      found.push({ k: 'text', kind, text: h.text, page: p.id, n: h.page, box });
    }
  } finally { view.destroy?.(); }
  let comments = 0, fields = 0;
  for (const page of doc.getPages()) for (const r of pageAnnots(page)?.asArray() || []) {
    const t = annotType(doc, r);
    if (t === 'Widget') fields++; else if (t !== 'Link' && t !== 'Popup') comments++;
  }
  if (comments) found.push({ k: 'clean', key: 'annots', kind: 'Comments and markup', text: `${plural(comments, 'comment, note or highlight')} that anyone opening the file can read` });
  if (fields) found.push({ k: 'clean', key: 'forms', kind: 'Form answers', text: `${plural(fields, 'form field')}, with whatever was typed into ${fields === 1 ? 'it' : 'them'}` });
  const meta = ['Title', 'Author', 'Subject', 'Keywords', 'Creator'].map(k => [k, doc[`get${k}`]?.()]).filter(([, v]) => v && !/^Nebula/.test(v));
  if (meta.length) found.push({ k: 'clean', key: 'meta', kind: 'Hidden file details', text: meta.map(([k, v]) => `${k === 'Creator' ? 'Made with' : k}: ${v}`).join(' · ') });
  return found;
}
async function leakCheck(then) {
  let found;
  try { found = await findLeaks(); } catch (e) {
    setLoading(false);
    showToast(e instanceof UserError ? e.message : `The check failed: ${e.message || e}`, true);
    if (then && confirm('The leak check couldn’t finish. Download the file anyway?')) then();
    return;
  }
  setLoading(false);
  const d = $('st-dlg');
  const row = (f, i) => `<li class="lk-item" data-i="${i}"><span class="lk-kind">${icon(f.k === 'text' ? 'search' : f.key === 'meta' ? 'info' : f.key === 'forms' ? 'form' : 'chat')}</span>
      <div class="lk-what"><b>${esc(f.kind)}${f.n ? ` · page ${f.n}` : ''}</b><span class="mono">${esc(f.text)}</span></div>
      <div class="lk-do">${f.k === 'text' ? `<button type="button" class="chip" data-lk="see">${icon('eye')}See</button>` : ''}<button type="button" class="chip" data-lk="fix">${icon(f.k === 'text' ? 'eye-off' : 'trash-2')}${f.k === 'text' ? 'Black out' : 'Remove'}</button><button type="button" class="chip" data-lk="keep">Keep</button></div></li>`;
  d.innerHTML = `<form method="dialog" class="st-dlg-in lk">
      <div class="st-dlg-head"><h2>${icon('shield-check')}Leak check</h2><button class="icon-btn" value="close" aria-label="Close">${icon('x')}</button></div>
      ${found.length ? `<p class="hint">Checked on this device, in the file exactly as it will download. ${plural(found.length, 'thing')} you might not mean to share:</p>
        <ul class="lk-list">${found.map(row).join('')}</ul>` : `<p class="lk-clear">${icon('check')}Nothing found: no email addresses, phone or card numbers, comments, form answers or hidden details.</p>`}
      <div class="st-dlg-do">${found.length ? `<button type="button" class="btn-ghost btn-sm" data-lk="all">${icon('eye-off')}Fix all</button>` : ''}
        <button type="button" class="btn btn-sm" data-lk="go">${then ? `${icon('download')}Download now` : `${icon('check')}Done`}</button></div></form>`;
  const fix = fs => {
    const texts = fs.filter(f => f.k === 'text');
    if (texts.length) commit({ t: 'mark', marks: texts.map(f => ({ id: newId(), page: f.page, kind: 'redact', ...f.box })) }, texts.length === 1 ? `Blacked out ${texts[0].kind.toLowerCase()} on page ${texts[0].n}` : `Blacked out ${texts.length} leaks`, keyOf(cur.pages.find(p => p.id === texts[0].page)));
    for (const f of fs.filter(q => q.k === 'clean')) commit({ t: 'clean', k: f.key }, { annots: 'Removed comments and markup', forms: 'Removed form fields and their answers', meta: 'Removed hidden file details' }[f.key]);
  };
  d.onclick = e => {
    const b = e.target.closest('[data-lk]');
    if (!b) return;
    const li = b.closest('[data-i]'), f = li && found[+li.dataset.i];
    if (b.dataset.lk === 'see') { d.close(); openPage(f.page, 'move', f.box); }
    if (b.dataset.lk === 'fix') { fix([f]); li.classList.add('done', 'fixed'); li.querySelector('.lk-do').innerHTML = `<span class="lk-ok">${icon('check')}Fixed</span>`; }
    if (b.dataset.lk === 'keep') { li.classList.add('done'); li.querySelector('.lk-do').innerHTML = '<span class="lk-ok">Kept</span>'; }
    if (b.dataset.lk === 'all') { fix(found.filter((_, i) => !d.querySelector(`[data-i="${i}"]`).classList.contains('done'))); d.querySelectorAll('.lk-item:not(.done)').forEach(x => { x.classList.add('done', 'fixed'); x.querySelector('.lk-do').innerHTML = `<span class="lk-ok">${icon('check')}Fixed</span>`; }); }
    if (b.dataset.lk === 'go') { d.close(); then?.(); }
  };
  if (!d.open) d.showModal();
}

/* ---------- download: the one file, in the format you choose ---------- */
const DL = { fmt: 'pdf', layout: 'exact', level: 'none', check: true };
function openDownload() {
  if (!cur?.pages.length) return;
  const d = $('st-dlg');
  d.innerHTML = `<form method="dialog" class="st-dlg-in">
      <div class="st-dlg-head"><h2>${icon('download')}Download</h2><button class="icon-btn" value="close" aria-label="Close">${icon('x')}</button></div>
      <div class="seg" role="group" aria-label="Format" id="dl-fmt">
        <button type="button" class="seg-btn" data-k="pdf" aria-pressed="${DL.fmt === 'pdf'}">${icon('file-text')}PDF</button>
        <button type="button" class="seg-btn" data-k="word" aria-pressed="${DL.fmt === 'word'}">${icon('file-type')}Word</button></div>
      ${field('', 'File name', `<input id="dl-name" class="input" value="${esc(S.name)}" spellcheck="false">`)}
      <div id="dl-pdf" class="${DL.fmt === 'pdf' ? '' : 'hidden'}">
        ${field('', 'Make it smaller', pick('dl-level', [['none', 'No: keep it as it is'], ['lossless', 'Lossless: keeps the text'], ['light', 'Light: pages as sharp images'], ['medium', 'Recommended: much smaller'], ['strong', 'Strong: smallest']], DL.level))}
        <div class="field-row">${field('', 'Password to open (optional)', '<input id="dl-pw" class="input" type="password" autocomplete="new-password">')}${field('', 'Repeat password', '<input id="dl-pw2" class="input" type="password" autocomplete="new-password">')}</div>
      </div>
      <div id="dl-word" class="${DL.fmt === 'word' ? '' : 'hidden'}">${field('', 'Layout', pick('dl-layout', [['exact', 'Exact: looks just like the PDF'], ['flow', 'Flowing: easiest to edit']], DL.layout))}</div>
      ${check('dl-check', 'Run the leak check first', DL.check)}
      <div class="st-dlg-do"><button type="button" class="btn-ghost btn-sm" id="dl-wf">${icon('bolt')}Save as Workflow</button><button type="button" class="btn btn-sm" id="dl-go">${icon('download')}Download</button></div>
      <p class="hint" id="dl-note">One file, made on this device.</p></form>`;
  $('dl-fmt').onclick = e => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    DL.fmt = b.dataset.k;
    $('dl-fmt').querySelectorAll('[data-k]').forEach(x => x.setAttribute('aria-pressed', x === b));
    $('dl-pdf').classList.toggle('hidden', DL.fmt !== 'pdf');
    $('dl-word').classList.toggle('hidden', DL.fmt !== 'word');
  };
  $('dl-wf').onclick = () => { readDl(); saveWorkflow(); };
  $('dl-go').onclick = () => {
    const opts = readDl();
    if (opts.pw && opts.pw !== val('dl-pw2')) return showToast("The passwords don't match.", true);
    d.close();
    if (DL.check) leakCheck(() => download(opts)); else download(opts);
  };
  d.showModal();
}
function readDl() {
  Object.assign(DL, { level: val('dl-level'), layout: val('dl-layout'), check: $('dl-check').checked });
  S.name = val('dl-name').trim().replace(/\.(pdf|docx)$/i, '') || S.name;
  return { name: S.name, fmt: DL.fmt, level: DL.level, layout: DL.layout, pw: val('dl-pw') };
}
async function download(o) {
  try {
    const doc = await buildPdf(cur);
    let bytes = await doc.save({ useObjectStreams: o.level === 'lossless' });
    if (['light', 'medium', 'strong'].includes(o.level)) {
      const view = await openView(new File([bytes], 'x.pdf'));
      bytes = await rasterize(view, ...{ light: [150, .8], medium: [110, .65], strong: [72, .5] }[o.level]);
      view.destroy?.();
    }
    let data = bytes, name = `${o.name}.pdf`;
    if (o.fmt === 'word') {
      const box = document.body.appendChild(Object.assign(document.createElement('div'), { hidden: true }));
      try {
        box.innerHTML = TOOLS.pdf2word.options();
        $('o-layout').value = o.layout;
        $('o-ocr').checked = false;
        const [r] = await captureRun('pdf2word', [new File([bytes], `${o.name}.pdf`, { type: 'application/pdf' })]);
        data = r.data;
        name = `${o.name}.docx`;
      } finally { box.remove(); }
    } else if (o.pw) {
      const locked = await PDFLib.PDFDocument.load(bytes);
      locked.encrypt({ userPassword: o.pw, ownerPassword: o.pw });
      data = await locked.save();
    }
    setLoading(false);
    S.saved = S.at;
    save(data, name);
  } catch (e) {
    setLoading(false);
    showToast(e instanceof UserError ? e.message : `Download failed: ${e.message || e}`, true);
  }
}
// A long build ends after the browser's "just clicked" window, so it won't start the download itself: offer a button.
window.onSaved = (file, auto) => {
  if (auto) { confetti($('st-download')); return showToast(`Downloaded ${file.name}`); }
  const d = $('st-dlg');
  d.innerHTML = `<form method="dialog" class="st-dlg-in"><div class="st-dlg-head"><h2>${icon('check')}Your file is ready</h2><button class="icon-btn" value="close" aria-label="Close">${icon('x')}</button></div>
    <p class="hint">${esc(file.name)}, ${kb(file.size)}. This took a moment, so your browser needs one more click to save it.</p>
    <div class="st-dlg-do"><button type="button" class="btn btn-sm" id="dl-again">${icon('download')}Save ${esc(file.name.split('.').pop().toUpperCase())}</button></div></form>`;
  $('dl-again').onclick = () => { save(file, file.name); d.close(); confetti($('st-download')); };
  if (!d.open) d.showModal();
};

/* ---------- save as Workflow (unique to Nebula): the whole-file changes, ready to run on other files ---------- */
function saveWorkflow() {
  const st = cur, steps = [], left = [];
  const rots = new Set(st.pages.map(p => p.rot));
  if (rots.size === 1 && st.pages[0].rot) steps.push({ id: 'rotate', v: { 'o-angle': String(st.pages[0].rot), 'o-ranges': '' } });
  else if (rots.size > 1) left.push('turning some pages');
  if (st.clean.annots) steps.push({ id: 'removeannots', v: { 'o-acomments': true, 'o-amarkup': true, 'o-alinks': false } });
  if (st.clean.meta) steps.push({ id: 'pdfclean', v: {} });
  if (st.wm?.text) steps.push({ id: 'watermark', v: { 'o-wkind': 'text', 'o-text': st.wm.text, 'o-angle': st.wm.angle, 'o-color': st.wm.color, 'o-opacity': String(st.wm.opacity) } });
  if (st.nums) steps.push({ id: 'numbers', v: { 'o-pos': st.nums.pos, 'o-fmt': st.nums.fmt, 'o-start': String(st.nums.start) } });
  if (DL.level !== 'none') steps.push({ id: 'compress', v: { 'o-level': DL.level === 'lossless' ? 'lossless' : DL.level } });
  if (S.edits.slice(0, S.at).some(e => e.t === 'delete' || e.t === 'move' || e.t === 'add')) left.push('page moves, deletions and additions');
  if (st.marks.some(m => m.kind === 'sign')) left.push('signatures');
  if (st.marks.some(m => m.kind === 'redact')) left.push('black boxes');
  if (st.clean.forms) left.push('removing form fields');
  if (!steps.length) return showToast(`Nothing here can run on other files yet: ${left.join(', ') || 'make a whole-file change first'}. Add a watermark, page numbers or a turn of every page.`, true);
  let had = [];
  try { had = JSON.parse(localStorage.getItem('nebula-workflow')) || []; } catch { /* none */ }
  if (had.length && !confirm(`This replaces your saved Workflow (${plural(had.length, 'step')}) with ${plural(steps.length, 'step')} from Studio. Replace it?`)) return;
  try { localStorage.setItem('nebula-workflow', JSON.stringify(steps)); } catch { return showToast("Your browser isn't letting this site save anything.", true); }
  const d = $('st-dlg');
  d.innerHTML = `<form method="dialog" class="st-dlg-in"><div class="st-dlg-head"><h2>${icon('bolt')}Saved as a Workflow</h2><button class="icon-btn" value="close" aria-label="Close">${icon('x')}</button></div>
    <ol class="wf-saved">${steps.map(s => `<li>${icon(TOOLS[s.id].icon)}${esc(TOOLS[s.id].name)}</li>`).join('')}</ol>
    ${left.length ? `<p class="hint">Left out, because they belong to this file's pages: ${esc(left.join(', '))}.</p>` : ''}
    <div class="st-dlg-do"><button class="btn-ghost btn-sm" value="close" id="wf-stay">Stay here</button><a class="btn btn-sm" href="/#workflow" target="_blank" rel="noopener">${icon('bolt')}Open Workflow</a></div></form>`;
  if (!d.open) d.showModal();
}

/* ---------- the tour ---------- */
const TOUR = [
  ['#st-board', 'Your pages', 'Every page of your file, in order. Click to select, Shift-click for a run, double-click to open one large. Drag pages to reorder them.'],
  ['#st-rail', 'Tools', 'Turn, delete, move and add pages, or sign, stamp, number and redact. Tools with settings open a panel beside the board.'],
  ['[data-act="watermark"]', 'See it before it happens', 'The watermark and page numbers show on the board as you type, and the pointer changes to match the tool you’re using.'],
  ['#st-time', 'Timeline', 'Every change is a step. Hover a step to see the file as it was, click it to go back. Undo and redo are up top too.'],
  ['[data-act="leak"]', 'Leak check', 'Before you share, Nebula looks for email addresses, phone and card numbers, comments, form answers and hidden details, and blacks them out with one click.'],
  ['[data-act="workflow"]', 'Save as Workflow', 'Turn what you did into steps you can run on other files in one go.'],
  ['#st-download', 'One download', 'Nothing downloads until you press this. Choose PDF or Word, make it smaller or add a password, and get one file.'],
];
function tour(k = 0) {
  document.querySelector('.st-tour')?.remove();
  if (k >= TOUR.length) return tourEnd();
  const [sel, title, text] = TOUR[k], el = document.querySelector(sel);
  if (!el) return tour(k + 1);
  el.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  const t = document.createElement('div');
  t.className = 'st-tour';
  t.innerHTML = `<div class="st-spot"></div><div class="st-tip" role="dialog" aria-modal="true" aria-labelledby="tour-t"><p class="label">${k + 1} of ${TOUR.length}</p><h3 id="tour-t">${title}</h3><p>${text}</p>
    <div class="st-tip-do"><button type="button" class="btn-ghost btn-sm" data-t="skip">Skip</button>${k ? '<button type="button" class="btn-ghost btn-sm" data-t="back">Back</button>' : ''}<button type="button" class="btn btn-sm" data-t="next">${k === TOUR.length - 1 ? 'Finish' : 'Next'}</button></div></div>`;
  document.body.append(t);
  const place = () => {
    const r = el.getBoundingClientRect(), pad = 8, spot = t.querySelector('.st-spot'), tip = t.querySelector('.st-tip');
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${Math.min(r.height, innerHeight) + pad * 2}px` });
    const tw = tip.offsetWidth, th = tip.offsetHeight, below = r.bottom + 14 + th < innerHeight;
    if (r.width < 180 && r.right + 20 + tw < innerWidth) { // a narrow target, like a rail button: beside it
      tip.style.left = `${r.right + 20}px`;
      tip.style.top = `${Math.max(12, Math.min(innerHeight - th - 12, r.top + r.height / 2 - th / 2))}px`;
      return;
    }
    tip.style.left = `${Math.max(12, Math.min(innerWidth - tw - 12, r.left + r.width / 2 - tw / 2))}px`;
    tip.style.top = `${below ? Math.min(r.bottom + 14, innerHeight - th - 12) : Math.max(12, r.top - th - 14)}px`;
  };
  setTimeout(place, calm() ? 0 : 380);
  place();
  t._place = place;
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true });
  t.onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; cleanup(); b.dataset.t === 'next' ? tour(k + 1) : b.dataset.t === 'back' ? tour(k - 1) : tourEnd(); };
  const key = e => { if (e.key === 'Escape') { cleanup(); tourEnd(); } if (e.key === 'ArrowRight') { cleanup(); tour(k + 1); } if (e.key === 'ArrowLeft' && k) { cleanup(); tour(k - 1); } };
  const cleanup = () => { removeEventListener('resize', place); removeEventListener('scroll', place); removeEventListener('keydown', key); t.remove(); };
  addEventListener('keydown', key);
  t.querySelector('[data-t=next]').focus();
}
function tourEnd() {
  document.querySelector('.st-tour')?.remove();
  try { localStorage.setItem('nebula-studio-tour', '1'); } catch { /* private mode */ }
}
async function startTour() {
  if (!cur?.pages.length) await openDoc(await sampleFile());
  if (cur?.pages.length) tour(0);
}
// A small report made right here, so the tour and "Try it" need no download. Page 5 has contact details for the leak check.
async function sampleFile() {
  await need('pdflib');
  const doc = await PDFLib.PDFDocument.create(), f = await doc.embedFont(PDFLib.StandardFonts.Helvetica), b = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const pages = [['Quarterly report', 'Northwind Studio · Q3'], ['Contents', '1. Summary  2. Results  3. Team  4. Contact  5. Appendix'], ['Summary', 'Revenue grew 12% on the quarter, and costs stayed flat.'],
    ['Results', 'Online sales led the growth, with the new app close behind.'], ['Contact', 'Questions? Jane Doe, jane.doe@example.com, +1 415 555 0134'], ['Appendix', 'Figures are unaudited and rounded to the nearest thousand.']];
  const tint = [[1, .35, .43], [1, .71, .28], [.18, .88, .82], [.36, .7, 1], [.61, .55, 1], [.43, .9, .63]];
  pages.forEach(([title, body], i) => {
    const p = doc.addPage([595, 842]);
    p.drawRectangle({ x: 0, y: 780, width: 595, height: 62, color: PDFLib.rgb(...tint[i]) });
    p.drawText(title, { x: 56, y: 700, size: 34, font: b, color: PDFLib.rgb(.07, .08, .12) });
    p.drawText(body, { x: 56, y: 660, size: 13, font: f, color: PDFLib.rgb(.2, .22, .3), maxWidth: 480, lineHeight: 18 });
    for (let l = 0; l < 14; l++) p.drawRectangle({ x: 56, y: 600 - l * 26, width: 483 - (l * 37 % 160), height: 7, color: PDFLib.rgb(.88, .89, .92) });
    p.drawText(`Sample page ${i + 1}`, { x: 56, y: 40, size: 9, font: f, color: PDFLib.rgb(.5, .52, .6) });
  });
  doc.setTitle('Quarterly report');
  doc.setAuthor('Jane Doe');
  return new File([await doc.save()], 'sample-report.pdf', { type: 'application/pdf' });
}

/* ---------- wiring ---------- */
function stHint(t) { $("st-hint").textContent = t; }
function wire() {
  drawRail();
  tiltWire();
  // the landing demo only plays while you can see it
  new IntersectionObserver(([e]) => $('st-drop').classList.toggle('dm-off', !e.isIntersecting)).observe($('st-drop'));
  timelineWire();
  const pickFile = () => $('st-file').click();
  $('st-drop').onclick = pickFile;
  $('st-open').onclick = pickFile;
  $('st-drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); } };
  $('st-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openDoc(f); };
  $('st-add-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addPages(f); };
  $('st-sample').onclick = async () => openDoc(await sampleFile());
  $('st-tour-start').onclick = startTour;
  $('st-help').onclick = startTour;
  $('st-undo').onclick = () => go(S.at - 1);
  $('st-redo').onclick = () => go(S.at + 1);
  $('st-close').onclick = () => closeDoc(false);
  $('st-download').onclick = openDownload;
  const board = $('st-board');
  board.addEventListener('pointerdown', boardDown);
  board.addEventListener('keydown', boardKey);
  board.addEventListener('focusin', e => { const c = e.target.closest('.st-card'); if (c) S.focus = c.dataset.id; });
  board.oncontextmenu = e => { if (e.target.closest('.st-card') && e.pointerType !== 'mouse') e.preventDefault(); }; // long-press drags instead
  // drop a file anywhere: before a file is open it opens it, after it adds its pages
  addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); document.body.classList.add('st-drop-on'); } });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('st-drop-on'); });
  addEventListener('drop', e => {
    const f = e.dataTransfer?.files?.[0];
    document.body.classList.remove('st-drop-on');
    if (!f) return;
    e.preventDefault();
    cur?.pages.length ? addPages(f) : openDoc(f);
  });
  addEventListener('keydown', e => {
    if (!cur?.pages.length || e.target.closest('input, textarea, select, dialog')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); go(S.at + (e.shiftKey ? 1 : -1)); }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); go(S.at + 1); }
  });
  addEventListener('beforeunload', e => { if (cur?.pages.length && S.at > S.saved) { e.preventDefault(); e.returnValue = ''; } });
  cur = stateAt(0);
  let seenTour = false;
  try { seenTour = localStorage.getItem('nebula-studio-tour') === '1'; } catch { /* private mode */ }
  if (!seenTour) $('st-tour-start').classList.add('attention');
}
wire();
