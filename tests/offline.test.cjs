const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

async function setup({ online = true, records = [], catalog = null } = {}) {
  const elements = new Map(), values = new Map(), handlers = {}, calls = [], data = new Map();
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {}, attributes = new Map();
      elements.set(id, { id, innerHTML: "", textContent: "", value: "", dataset: {}, style: { setProperty() {}, removeProperty() {} },
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value) },
        setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key), removeAttribute: key => attributes.delete(key),
        querySelector: selector => get(`${id}-${selector}`), querySelectorAll: () => [],
        addEventListener: (type, fn) => { listeners[type] = fn; }, click: () => listeners.click?.(),
        pause() {}, load() {}, play: () => { calls.push("play"); return Promise.resolve(); } });
    }
    return elements.get(id);
  };
  const notices = [get("homeNotice"), get("newNotice")];
  const bodyClasses = new Set();
  const navigator = { onLine: online };
  const localStorage = { getItem: key => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  if (catalog) localStorage.setItem("ismusic_v3_data", JSON.stringify(catalog));
  const context = vm.createContext({
    document: { getElementById: get, querySelector: () => null, querySelectorAll: selector => selector === "[data-offline-notice]" ? notices : [],
      addEventListener() {}, body: { classList: { add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name), toggle: (name, force) => force ? bodyClasses.add(name) : bodyClasses.delete(name), contains: name => bodyClasses.has(name) } },
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } } },
    navigator, localStorage, console: { warn() {}, error() {} }, scrollTo() {}, setTimeout, clearTimeout,
    addEventListener: (name, fn) => { handlers[name] = fn; },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    ISMusicConfig: { mobileLayoutQuery: "", driveAccess: "public", appVersion: "1" },
    URL: { createObjectURL: () => `blob:${calls.length}`, revokeObjectURL() {} }
  });
  context.window = context;
  vm.runInContext(load("store.js"), context);
  vm.runInContext(load("storage.js"), context);
  vm.runInContext(load("utils.js"), context);
  vm.runInContext(load("app.js"), context);
  vm.runInContext(load("plugins.js"), context);
  const Store = vm.runInContext("Store", context), App = vm.runInContext("App", context), Storage = vm.runInContext("StorageEngine", context), Search = vm.runInContext("SearchPlugin", context), Utils = vm.runInContext("Utils", context);
  Utils.toast = message => calls.push(message);
  Utils.shuffle = items => [...items];
  for (const record of records) {
    data.set(`meta:${record.trackId}`, record);
    data.set(`audioBlobs:${record.trackId}`, { trackId: record.trackId, blob: { size: 10, type: "audio/mpeg" } });
  }
  Storage.openIdb = async () => ({});
  Storage.writeAudioToOpfs = async () => false;
  Storage.idbAll = async store => [...data].filter(([key]) => key.startsWith(`${store}:`)).map(([, value]) => value);
  Storage.idbGet = async (store, key) => data.get(`${store}:${key}`) || null;
  Storage.idbPut = async (store, value) => data.set(`${store}:${value.trackId}`, value);
  Storage.idbDelete = async (store, key) => data.delete(`${store}:${key}`);
  App.syncPlayerCover = () => {};
  await App.init();
  return { context, Store, App, Storage, Search, get, calls, data, localStorage, notices, setOnline: value => { navigator.onLine = value; handlers[value ? "online" : "offline"]?.(); } };
}

const saved = {
  trackId: "saved", backend: "indexeddb", track: { id: "saved", title: "Saved", artistId: "artist", album: "Album", albumId: "album", genre: "Rock", lyrics: "00.0|Saved lyric", singleRelease: false },
  artist: { id: "artist", name: "Artist" }, albums: [{ id: "album", name: "Album", artistId: "artist", trackIds: ["saved", "other"] }]
};
const other = { id: "other", title: "Other", artistId: "artist", album: "Album", albumId: "album", genre: "Jazz", audioUrl: "https://example.test/other" };

test("offline startup restores downloaded metadata and only exposes downloaded tracks", async () => {
  const a = await setup({ online: false, records: [saved], catalog: { tracks: [other], artists: [], albums: [] } });
  assert.equal(a.App.offlineMode, true);
  assert.equal(a.get("loginGate").classList.contains("hidden"), true);
  assert.ok(a.notices.every(el => !el.classList.contains("hidden")));
  assert.deepEqual(Array.from(a.Store.availableTracks(), track => track.id), ["saved"]);
  assert.match(a.get("homeRecGrid").innerHTML, /Saved/);
  assert.doesNotMatch(a.get("homeRecGrid").innerHTML, /Other/);
  assert.match(a.get("newReleasesGrid").innerHTML, /Saved/);
  assert.doesNotMatch(a.get("newReleasesGrid").innerHTML, /Other/);
  a.Search.applyFilters();
  assert.match(a.get("searchGrid").innerHTML, /Saved/);
  assert.doesNotMatch(a.get("searchGrid").innerHTML, /Other/);
  const savedIndex = a.Store.state.tracks.findIndex(track => track.id === "saved");
  await a.App.playTrack(savedIndex);
  assert.equal(a.get("audioEl").src, "blob:0");
  assert.ok(a.calls.includes("play"));
  const otherIndex = a.Store.state.tracks.findIndex(track => track.id === "other");
  await a.App.playTrack(otherIndex);
  assert.ok(a.calls.includes("オフライン中はDL済み楽曲のみ再生できます。"));
  assert.equal(a.App.currentTrackId, "saved");
});

test("legacy downloaded metadata without a track still creates a playable fallback", async () => {
  const a = await setup({ online: false, records: [{ trackId: "legacy", backend: "indexeddb" }] });
  const track = a.Store.state.tracks.find(track => track.id === "legacy");
  assert.equal(track.title, "ダウンロード済みの曲");
  assert.equal(a.Store.availableTracks().length, 1);
  assert.equal(a.get("loginGate").classList.contains("hidden"), true);
  await a.App.playTrack(0);
  assert.ok(a.calls.includes("play"));
});

test("sync pending and connectivity transitions restrict only while offline mode is active", async () => {
  const a = await setup({ records: [saved], catalog: { tracks: [other], artists: [], albums: [] } });
  assert.equal(a.App.offlineMode, true);
  assert.equal(a.get("btnGateOffline").classList.contains("hidden"), false);
  a.App.setCatalogReady(true);
  assert.equal(a.App.offlineMode, false);
  assert.ok(a.notices.every(el => el.classList.contains("hidden")));
  assert.equal(a.Store.availableTracks().length, 2);
  a.setOnline(false);
  assert.equal(a.App.offlineMode, true);
  assert.deepEqual(Array.from(a.Store.availableTracks(), track => track.id), ["saved"]);
  a.setOnline(true);
  assert.equal(a.App.offlineMode, false);
  a.App.enterOfflineAccess();
  assert.equal(a.App.offlineMode, true);
  a.App.retryConnection();
  assert.equal(a.App.offlineMode, false);
});

test("download snapshots persist track, lyrics, artist and album without account email", async () => {
  const a = await setup();
  a.App.setCatalogReady(true);
  a.Store.state.artists = [{ id: "artist", name: "Artist", ownerEmail: "private@example.test" }];
  a.Store.state.albums = [{ id: "album", name: "Album", artistId: "artist", trackIds: ["saved"] }];
  const track = { ...saved.track, ownerEmail: "private@example.test" };
  a.Store.state.tracks = [track];
  await a.Storage.saveAudioBlob(track, { size: 20, type: "audio/mpeg" });
  const record = a.data.get("meta:saved");
  assert.equal(record.track.lyrics, "00.0|Saved lyric");
  assert.equal(record.artist.name, "Artist");
  assert.equal(record.albums[0].id, "album");
  assert.equal(record.track.ownerEmail, undefined);
  assert.equal(record.artist.ownerEmail, undefined);
  assert.ok(a.Storage.savedIds.has("saved"));
  a.Store.state.tracks = [];
  a.Storage.restoreCatalog();
  assert.equal(a.Store.state.tracks[0].title, "Saved");
});

test("the app starts before Firebase SDKs and caches its shell for offline navigation", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const worker = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
  assert.match(html, /<script defer id="firebaseFirestoreSdk"/);
  assert.ok(html.indexOf('id="firebaseFirestoreSdk"') < html.indexOf('src="./js/firebase-sync.js"'));
  assert.match(worker, /request\.mode === "navigate"/);
  assert.match(worker, /cache\.match\(new URL\("\.\/index\.html"/);
  assert.match(load("app.js"), /serviceWorker\.register\("\.\/sw\.js"\)/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
