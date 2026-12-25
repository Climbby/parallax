/*
  Offline play. After one visit the game runs with no network and no server.
  /api/ is always the network and is never cached.
*/

const PREFIX = 'parallax-';
const CACHE = `${PREFIX}v1`;
/** Every page of the game is this one document, so it is cached under one key. */
const SHELL = new URL('./', self.location.href).href;
const EXTRAS = ['./manifest.webmanifest', './og-card.png'].map((path) => new URL(path, SHELL).href);
const STATIC_FILE = /\.(js|css|png|svg|webp|ico|woff2?|webmanifest)$/;
const MATCH = { ignoreVary: true };

const isHtml = (response) => (response.headers.get('Content-Type') ?? '').includes('text/html');

/** The server answers a missing file with the page itself, which must never be stored as that file. */
const isCacheable = (response) => response.status === 200 && !isHtml(response);

async function cacheFile(cache, url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!isCacheable(response)) throw new Error(`Not cacheable: ${url}`);
  await cache.put(url, response);
}

/** The built scripts and styles the page asks for. */
function assetUrls(html) {
  const urls = [];
  for (const [, path] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const url = new URL(path, SHELL);
    if (url.origin === self.location.origin && url.pathname.includes('/assets/')) urls.push(url.href);
  }
  return urls;
}

async function fetchPage() {
  let response = await fetch(SHELL, { cache: 'no-cache' });
  if (!response.ok) response = await fetch(new URL('index.html', SHELL), { cache: 'no-cache' });
  if (response.status !== 200 || !isHtml(response)) throw new Error('No page');
  return response;
}

/*
  The page is stored only after every file it names, so a cached page always works offline.
  This file doesn't change between deploys, so this is also how a new build gets in.
*/
async function refreshShell() {
  const response = await fetchPage();
  const html = await response.text();
  // The dev server's page: caching it would serve stale code while developing.
  if (html.includes('/@vite/client')) throw new Error('Development server');

  const cache = await caches.open(CACHE);
  const assets = assetUrls(html);
  for (const url of assets) {
    // Built files have a hash in their name, so a stored one is still right.
    if (!(await cache.match(url, MATCH))) await cacheFile(cache, url);
  }
  // The page just served may still be loading its files, so those stay until the next refresh.
  const previous = await cache.match(SHELL, MATCH);
  const keep = new Set([...assets, ...(previous ? assetUrls(await previous.text()) : [])]);
  // A new Response: a redirected one can't answer a navigation, and the text is already decoded.
  await cache.put(SHELL, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));

  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.includes('/assets/') && !keep.has(request.url)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await refreshShell();
      const cache = await caches.open(CACHE);
      await Promise.allSettled(EXTRAS.map((url) => cacheFile(cache, url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Only this game's caches: the origin may hold others.
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

const offlineApi = () =>
  new Response(JSON.stringify({ ok: false, error: 'offline' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

/** The stored page at once, with a newer one fetched for next time. */
function answerPage(event) {
  const cached = caches.open(CACHE).then((cache) => cache.match(SHELL, MATCH));
  event.waitUntil(cached.then((hit) => hit && refreshShell()).catch(() => {}));
  event.respondWith(cached.then((hit) => hit ?? fetch(event.request)));
}

function answerFile(event) {
  const { request } = event;
  const opened = caches.open(CACHE);
  const cached = opened.then((cache) => cache.match(request, MATCH));
  const fresh = Promise.all([opened, cached]).then(async ([cache, hit]) => {
    // Hashed build files never change.
    if (hit && new URL(request.url).pathname.includes('/assets/')) return hit;
    const response = await fetch(request);
    if (isCacheable(response)) await cache.put(request, response.clone()).catch(() => {});
    return response;
  });
  event.waitUntil(fresh.catch(() => {}));
  event.respondWith(cached.then((hit) => hit ?? fresh));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request).catch(offlineApi));
    return;
  }
  if (request.method !== 'GET') return;

  const isFile = STATIC_FILE.test(url.pathname);
  if (request.mode === 'navigate' && !isFile) answerPage(event);
  else if (isFile) answerFile(event);
});
