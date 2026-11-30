/* Nebula shell, shared by every page: theme, motion switch, button ripples and scroll reveals.
   Loaded after icons.js (and on the home page after the tools, before app.js). */
const byId = id => document.getElementById(id);
const root = document.documentElement;
const calm = () => root.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(pointer: fine)').matches;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
document.querySelectorAll('[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon, el.className); });

/* ---------- theme: a circle of the new theme grows from the button ---------- */
function setTheme(next, e) {
  const apply = () => {
    root.dataset.theme = next;
    store.set('nebula-theme', next);
    document.querySelector('meta[name=theme-color]').content = next === 'dark' ? '#05060A' : '#F3F4F7';
  };
  if (!document.startViewTransition || calm()) return apply();
  const x = e?.clientX ?? innerWidth - 40, y = e?.clientY ?? 40, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  let done = false;
  const once = () => { if (!done) { done = true; apply(); } };
  root.classList.add('theme-vt');
  const vt = document.startViewTransition(once);
  vt.finished.finally(() => root.classList.remove('theme-vt'));
  setTimeout(() => { if (!done) { vt.skipTransition(); once(); } }, 400); // same safety net as swap()
  vt.ready.then(() => root.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 1100, easing: 'cubic-bezier(.2, 0, 0, 1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
}
byId('theme-btn').onclick = e => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark', e);

// Nebula opens dark. If your device is set to light and you haven't picked a theme, a note says light exists, once.
let noteSeen = false;
try { noteSeen = sessionStorage.getItem('nebula-light-note') === '1'; } catch { /* storage blocked */ }
if (!noteSeen && !store.get('nebula-theme') && !store.get('nebula-light-note') && matchMedia('(prefers-color-scheme: light)').matches) {
  setTimeout(() => {
    const n = document.createElement('div');
    n.className = 'theme-note';
    n.setAttribute('role', 'status');
    n.innerHTML = `${icon('sun')}<p><b>Prefer light?</b> Your device is in light mode, and Nebula has a light theme too.</p>
      <button type="button" class="btn btn-sm" data-note="light">${icon('sun')}Switch to light</button>
      <button type="button" class="icon-btn" data-note="close" aria-label="Keep dark">${icon('x')}</button>`;
    const close = () => { store.set('nebula-light-note', '1'); try { sessionStorage.setItem('nebula-light-note', '1'); } catch { /* blocked: shows again next visit */ } n.classList.add('out'); setTimeout(() => n.remove(), 400); };
    n.onclick = e => {
      const b = e.target.closest('[data-note]');
      if (!b) return;
      if (b.dataset.note === 'light') setTheme('light', e);
      close();
    };
    document.body.append(n);
  }, 1800);
}

/* ---------- motion switch ---------- */
byId('calm-toggle').checked = root.classList.contains('calm');
byId('calm-toggle').onchange = e => { root.classList.toggle('calm', e.target.checked); store.set('nebula-calm', e.target.checked ? '1' : '0'); };

/* ---------- primary buttons lean toward the mouse ---------- */
// Buttons and the drop well lean towards the pointer. They ease there (and back when it leaves) instead of
// jumping, through --mgx/--mgy, so each element's own translate (the well's centring) stays in place.
if (finePointer) {
  const pulled = new Map(); // element -> { x, y, tx, ty }
  let raf = 0;
  const step = () => {
    raf = 0;
    for (const [el, s] of pulled) {
      s.x += (s.tx - s.x) * .14; s.y += (s.ty - s.y) * .14;
      const done = Math.abs(s.tx - s.x) < .1 && Math.abs(s.ty - s.y) < .1;
      if (done) { s.x = s.tx; s.y = s.ty; }
      el.style.setProperty('--mgx', `${s.x.toFixed(2)}px`);
      el.style.setProperty('--mgy', `${s.y.toFixed(2)}px`);
      if (done && !s.tx && !s.ty) pulled.delete(el);
      else if (!done) raf ||= requestAnimationFrame(step);
    }
  };
  let current = null;
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const m = calm() ? null : e.target.closest?.('.btn, .well');
    if (current && current !== m) { const s = pulled.get(current); if (s) { s.tx = s.ty = 0; } }
    current = m;
    if (m) {
      const r = m.getBoundingClientRect(), s = pulled.get(m) || { x: 0, y: 0, tx: 0, ty: 0 }, k = m.classList.contains('well') ? .12 : .18;
      // measured from the element's resting centre, so its own movement doesn't feed back
      s.tx = (e.clientX - (r.left - s.x) - r.width / 2) * k; s.ty = (e.clientY - (r.top - s.y) - r.height / 2) * k * 1.3;
      pulled.set(m, s);
    }
    if (pulled.size) raf ||= requestAnimationFrame(step);
  }, { passive: true });
  // the pointer left the window or the tab: everything settles back
  const release = () => { current = null; pulled.forEach(s => { s.tx = s.ty = 0; }); if (pulled.size) raf ||= requestAnimationFrame(step); };
  addEventListener('pointerout', e => { if (!e.relatedTarget) release(); }, { passive: true }); // left the window
  addEventListener('blur', release);
}

/* ---------- the big footer word glows where the pointer is (every page has it) ---------- */
document.querySelectorAll('.foot-word').forEach(w => w.parentElement.addEventListener('pointermove', e => {
  w.style.setProperty('--mx', `${e.clientX - w.getBoundingClientRect().left}px`);
}, { passive: true }));

/* ---------- ripple on buttons ---------- */
addEventListener('pointerdown', e => {
  const b = e.target.closest('.btn, .btn-ghost, .chip');
  if (!b || calm()) return;
  const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2, s = document.createElement('span');
  s.className = 'ripple';
  Object.assign(s.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
  if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
  b.style.overflow = 'hidden';
  b.append(s);
  setTimeout(() => s.remove(), 650);
});


/* ---------- things rise into view as you scroll (cards are added by app.js, which runs before this fires) ---------- */
const revealer = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); revealer.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.reveal').forEach(el => revealer.observe(el));
  document.querySelectorAll('.h2, .group-head h3').forEach(el => { el.classList.add('wipe'); revealer.observe(el); });
});
