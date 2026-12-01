/* Nebula service worker: keeps the site and its tool libraries on the device, so it works offline.
   - The site's own files: versioned ones (?v=) come from the saved copy; the page itself is fetched fresh when
     online (so a new version loads at once, with new ?v= numbers), the saved copy when offline.
   - Libraries, fonts and OCR data from CDNs: their URLs carry a version and never change, so they're served from
     the saved copy and only downloaded the first time. */
const SHELL = 'nebula-shell';
const LIBS = 'nebula-libs';
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'tessdata.projectnaptha.com'];

// On install, save every page and the versioned scripts and styles each one uses, so all of them work offline
// even if you never opened them online.
const PAGES = ['./', 'studio', 'privacy', 'about'];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll([...PAGES, 'manifest.webmanifest', 'assets/app-icons/icon-192.png', 'assets/aman.webp']);
    const assets = new Set();
    for (const p of PAGES) {
      const html = await (await c.match(p))?.text() || '';
      for (const [, src] of html.matchAll(/(?:src|href)="(assets\/[^"]+\?v=\d+)"/g)) assets.add(src);
    }
    await c.addAll([...assets]).catch(() => {}); // a missing file mustn't stop the install
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(LIBS).then(async cache => {
      const hit = await cache.match(req, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return; // the AI endpoint is never cached
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    // files with ?v= in the URL never change: the saved copy is served at once
    if (url.searchParams.has('v')) { const hit = await cache.match(req); if (hit) return hit; }
    try {
      // always check with the server (never the browser's HTTP cache), so a new deploy is picked up at once
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      // offline: the saved copy; any page of the site falls back to the app itself
      return (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true })) ||
        (req.mode === 'navigate' ? cache.match('./') : Response.error());
    }
  })());
});
