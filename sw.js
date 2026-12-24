const CACHE = "ismusic-shell-v3";
const SHELL = [
  "./", "./index.html", "./css/app.css",
  "./js/config.js", "./js/store.js", "./js/utils.js", "./js/storage.js", "./js/app.js",
  "./js/preferences.js", "./js/plugins.js", "./js/upload.js", "./js/firebase-sync.js",
  "./assets/app-background.jpg", "./assets/app-icon-dark.png", "./assets/app-icon-light.png", "./assets/app-icon-touch.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new URL(path, self.registration.scope).href))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("ismusic-shell-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(new URL("./index.html", self.registration.scope).href);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const response = await fetch(request, { signal: controller.signal });
        if (response.ok) {
          await cache.put(new URL("./index.html", self.registration.scope).href, response.clone());
          return response;
        }
        return cached || response;
      } catch (err) {
        if (cached) return cached;
        throw err;
      } finally { clearTimeout(timer); }
    })());
    return;
  }
  if (!SHELL.some(path => new URL(path, self.registration.scope).href === request.url)) return;
  const network = fetch(request).then(async response => {
    if (response.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  event.respondWith(caches.open(CACHE).then(cache => cache.match(request)).then(cached => cached || network));
});
