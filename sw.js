const CACHE = "ismusic-shell-v10";
const SHELL = [
  "./", "./index.html", "./css/app.css",
  "./js/config.js", "./js/store.js", "./js/utils.js", "./js/storage.js", "./js/app.js",
  "./js/preferences.js", "./js/plugins.js", "./js/upload.js", "./js/firebase-sync.js",
  "./assets/app-background.jpg", "./assets/app-icon-dark.png", "./assets/app-icon-light.png", "./assets/app-icon-touch.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new Request(new URL(path, self.registration.scope).href, { cache: "no-cache" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("ismusic-shell-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

async function fetchShell(request, key) {
  const cache = await caches.open(CACHE);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(request, { cache: "no-cache", signal: controller.signal });
    if (response.ok) {
      await cache.put(key, response.clone());
      return response;
    }
    return await cache.match(key) || response;
  } catch (err) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw err;
  } finally { clearTimeout(timer); }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetchShell(request, new URL("./index.html", self.registration.scope).href));
    return;
  }
  const key = SHELL.map(path => new URL(path, self.registration.scope).href).find(url => new URL(url).pathname === new URL(request.url).pathname);
  if (key) event.respondWith(fetchShell(request, key));
});
