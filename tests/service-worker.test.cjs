const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
const scope = "https://example.test/ISMusic/";
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  const handlers = {}, stores = new Map(), fetches = [], deletes = [];
  let network = async () => { throw new Error("offline"); };
  const caches = {
    open: async name => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        match: async key => store.get(typeof key === "string" ? key : key.url),
        put: async (key, value) => { store.set(typeof key === "string" ? key : key.url, value); },
        addAll: async requests => { for (const request of requests) store.set(request.url, await network(request)); }
      };
    },
    keys: async () => [...stores.keys()],
    delete: async key => { deletes.push(key); stores.delete(key); }
  };
  const self = { registration: { scope }, location: { origin: "https://example.test" }, clients: { claim: async () => {} }, skipWaiting: async () => {},
    addEventListener: (name, callback) => { handlers[name] = callback; } };
  vm.runInNewContext(source, { self, caches, URL, Request, AbortController, setTimeout, clearTimeout, fetch: async (request, options) => {
    fetches.push({ url: typeof request === "string" ? request : request.url, options });
    return network(request, options);
  } });
  const cache = name => stores.get(name);
  const response = (body, ok = true) => ({ body, ok, clone: () => response(body, ok) });
  const request = (value, mode = "cors", method = "GET") => ({ url: new URL(value, scope).href, mode, method });
  const handle = request => {
    let result;
    handlers.fetch({ request, respondWith: promise => { result = promise; }, waitUntil() {} });
    return result;
  };
  return { handlers, stores, cache, fetches, deletes, response, request, handle, setNetwork: fn => { network = fn; } };
}

test("network wins for HTML and shell assets, and refreshed responses replace stale cache entries", async () => {
  const a = setup();
  const cacheName = "ismusic-shell-v5";
  a.stores.set(cacheName, new Map([[`${scope}index.html`, a.response("old HTML")], [`${scope}js/config.js`, a.response("old config")]]));
  a.setNetwork(request => Promise.resolve(a.response(request.url.endsWith("index.html") ? "new HTML" : "new config")));
  assert.equal((await a.handle(a.request("index.html", "navigate"))).body, "new HTML");
  assert.equal((await a.handle(a.request("js/config.js"))).body, "new config");
  assert.equal(a.cache(cacheName).get(`${scope}index.html`).body, "new HTML");
  assert.equal(a.cache(cacheName).get(`${scope}js/config.js`).body, "new config");
  assert.ok(a.fetches.every(call => call.options.cache === "no-cache"));
  assert.equal(a.fetches[0].options.signal instanceof AbortSignal, true);
});

test("offline shell requests fall back to cached HTML and assets but do not intercept media or other origins", async () => {
  const a = setup();
  a.stores.set("ismusic-shell-v5", new Map([[`${scope}index.html`, a.response("cached HTML")], [`${scope}css/app.css`, a.response("cached CSS")]]));
  assert.equal((await a.handle(a.request("index.html", "navigate"))).body, "cached HTML");
  assert.equal((await a.handle(a.request("css/app.css?v=2"))).body, "cached CSS");
  assert.equal(a.handle(a.request("https://other.test/js/config.js")), undefined);
  assert.equal(a.handle(a.request("audio/song.mp3")), undefined);
  assert.equal(a.handle(a.request("js/config.js", "cors", "POST")), undefined);
  await assert.rejects(a.handle(a.request("js/config.js")), /offline/);
});

test("an HTTP error falls back to the shell without replacing it", async () => {
  const a = setup();
  a.stores.set("ismusic-shell-v5", new Map([[`${scope}js/app.js`, a.response("cached app")]]));
  a.setNetwork(() => Promise.resolve(a.response("error", false)));
  assert.equal((await a.handle(a.request("js/app.js"))).body, "cached app");
  assert.equal(a.cache("ismusic-shell-v5").get(`${scope}js/app.js`).body, "cached app");
  assert.equal((await a.handle(a.request("js/config.js"))).body, "error");
});

test("activation deletes only old app shell caches, not downloaded music or unrelated caches", async () => {
  const a = setup();
  for (const key of ["ismusic-shell-v4", "ismusic-shell-v5", "ismusic_storage_v2", "other-app"]) a.stores.set(key, new Map());
  let activation;
  a.handlers.activate({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.deepEqual(a.deletes, ["ismusic-shell-v4"]);
  assert.deepEqual([...a.stores.keys()], ["ismusic-shell-v5", "ismusic_storage_v2", "other-app"]);
});

test("installation explicitly revalidates every shell resource", async () => {
  const a = setup();
  a.setNetwork(request => { assert.equal(request.cache, "no-cache"); return Promise.resolve(a.response(request.url)); });
  let installation;
  a.handlers.install({ waitUntil: promise => { installation = promise; } });
  await installation;
  assert.ok(a.cache("ismusic-shell-v5").size >= 10);
  assert.equal(a.cache("ismusic-shell-v5").get(`${scope}js/config.js`).body, `${scope}js/config.js`);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
