const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

async function setup({ online = true, records = [], catalog = null, opfs = false, covers = {}, serviceWorker = null } = {}) {
  const elements = new Map(), values = new Map(), handlers = {}, calls = [], data = new Map(), opfsFiles = new Map();
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {}, attributes = new Map();
      elements.set(id, { id, innerHTML: "", textContent: "", value: "", dataset: {}, style: { setProperty() {}, removeProperty() {} },
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value) },
        setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key), removeAttribute: key => attributes.delete(key),
        querySelector: selector => get(`${id}-${selector}`), querySelectorAll: () => [],
        addEventListener: (type, fn) => { listeners[type] = fn; }, click: () => listeners.click?.(),
        paused: true, pause() {}, load() {}, play: () => { calls.push("play"); return Promise.resolve(); } });
    }
    return elements.get(id);
  };
  const notices = [get("homeNotice"), get("newNotice")];
  const bodyClasses = new Set();
  const navigator = { onLine: online, ...(serviceWorker ? { serviceWorker } : {}) };
  const localStorage = { getItem: key => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  if (catalog) localStorage.setItem("ismusic_v3_data", JSON.stringify(catalog));
  const context = vm.createContext({
    document: { getElementById: get, querySelector: () => null, querySelectorAll: selector => selector === "[data-offline-notice]" ? notices : [],
      addEventListener() {}, body: { classList: { add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name), toggle: (name, force) => force ? bodyClasses.add(name) : bodyClasses.delete(name), contains: name => bodyClasses.has(name) } },
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } } },
    navigator, localStorage, console: { warn() {}, error() {} }, scrollTo() {}, setTimeout, clearTimeout, Blob, Uint8Array, atob,
    location: { protocol: serviceWorker ? "https:" : "file:", reload: () => calls.push("reload") },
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
  for (const [trackId, blob] of Object.entries(covers)) data.set(`coverBlobs:${trackId}`, { trackId, blob });
  Storage.openIdb = async () => ({});
  Storage.writeAudioToOpfs = async (id, blob) => {
    if (!opfs) return false;
    opfsFiles.set(id, new Blob([blob]));
    return true;
  };
  Storage.readAudioFromOpfs = async id => opfsFiles.get(id) || null;
  Storage.idbAll = async store => [...data].filter(([key]) => key.startsWith(`${store}:`)).map(([, value]) => value);
  Storage.idbGet = async (store, key) => data.get(`${store}:${key}`) || null;
  Storage.idbPut = async (store, value) => data.set(`${store}:${value.trackId || value.id}`, value);
  Storage.idbDelete = async (store, key) => data.delete(`${store}:${key}`);
  await App.init();
  return { context, Store, App, Storage, Search, Utils, get, calls, data, opfsFiles, localStorage, notices, setOnline: value => { navigator.onLine = value; handlers[value ? "online" : "offline"]?.(); } };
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

test("large legacy catalogs migrate to IndexedDB and free localStorage without touching downloads", async () => {
  const catalog = { tracks: [{ id: "legacy", title: "Legacy", lyrics: "x".repeat(20000), coverUrl: "data:image/png;base64,large" }], artists: [{ id: "artist", name: "Artist" }], albums: [] };
  const a = await setup({ records: [saved], catalog });
  assert.equal(a.data.get("catalog:library").tracks[0].title, "Legacy");
  assert.equal(a.localStorage.getItem("ismusic_v3_data"), null);
  assert.ok(a.data.has("audioBlobs:saved"));
  assert.equal(a.Store.state.tracks.find(track => track.id === "legacy").title, "Legacy");
  a.Store.state.tracks = [{ id: "fresh", title: "Fresh" }];
  assert.equal(await a.Store.save(), true);
  assert.equal(a.data.get("catalog:library").tracks[0].id, "fresh");
  assert.equal(a.localStorage.getItem("ismusic_v3_data"), null);
});

test("catalog writes coalesce and never retry oversized data in localStorage", async () => {
  const a = await setup();
  let writes = 0;
  const put = a.Storage.idbPut;
  a.Storage.idbPut = async (store, value) => { if (store === "catalog") writes++; return put(store, value); };
  a.localStorage.setItem("ismusic_v3_data", "legacy");
  a.Store.legacyCatalog = { tracks: [] };
  a.Store.state.tracks = [{ id: "first" }];
  const first = a.Store.save();
  a.Store.state.tracks = [{ id: "latest" }];
  const second = a.Store.save();
  assert.equal(first, second);
  assert.equal(await first, true);
  assert.equal(writes, 1);
  assert.equal(a.data.get("catalog:library").tracks[0].id, "latest");
  assert.equal(a.localStorage.getItem("ismusic_v3_data"), null);
});

test("catalog database errors are surfaced once and preserve existing local fallback data", async () => {
  const a = await setup();
  a.localStorage.setItem("ismusic_v3_data", "legacy");
  a.Store.legacyCatalog = { tracks: [] };
  a.Storage.idbPut = async () => { throw new Error("database full"); };
  a.Store.state.tracks = [{ id: "new" }];
  assert.equal(await a.Store.save(), false);
  assert.equal(await a.Store.save(), false);
  assert.equal(a.calls.filter(message => String(message).includes("カタログを端末に保存できません")).length, 1);
  assert.equal(a.localStorage.getItem("ismusic_v3_data"), "legacy");
});

test("IndexedDB upgrades preserve download stores and add a separate catalog store", async () => {
  const stores = new Set(["meta", "audioBlobs", "coverBlobs"]);
  const requests = [];
  const indexedDB = { open: (name, version) => {
    const request = {};
    requests.push({ name, version });
    Promise.resolve().then(() => {
      request.onupgradeneeded({ target: { result: { objectStoreNames: { contains: name => stores.has(name) }, createObjectStore: name => stores.add(name) } } });
      request.onsuccess();
    });
    return request;
  } };
  const storage = vm.runInNewContext(`${load("storage.js")}; StorageEngine;`, { indexedDB });
  await storage.openIdb();
  assert.deepEqual([...stores], ["meta", "audioBlobs", "coverBlobs", "catalog"]);
  assert.equal(requests[0].name, "ismusic_storage_v2");
  assert.ok(requests[0].version >= 3);
});

test("offline startup restores richer saved title, artist, lyrics and track and album artwork over stale catalog data", async () => {
  const track = { id: "saved", title: "Saved title", artistId: "artist", albumId: "album", updatedAt: 20, lyrics: "00.0|Saved lyric", coverUrl: "https://example.test/cover" };
  const artist = { id: "artist", name: "Saved artist", updatedAt: 20 };
  const album = { id: "album", name: "Saved album", artistId: "artist", trackIds: ["saved"], updatedAt: 20, coverUrl: "data:image/png;base64,YQ==" };
  const cover = new Blob(["jacket"], { type: "image/png" });
  const a = await setup({ online: false, records: [{ trackId: "saved", backend: "indexeddb", track, artist, albums: [album] }], covers: { saved: cover },
    catalog: { tracks: [{ id: "saved", title: "Stale title", artistId: "artist", updatedAt: 10, lyrics: "" }], artists: [{ id: "artist", name: "Stale artist", updatedAt: 10 }], albums: [{ id: "album", name: "Stale album", artistId: "artist", trackIds: [], updatedAt: 10 }] } });
  await a.App.hydrateCoverUrls();
  assert.equal(a.Store.state.tracks[0].title, "Saved title");
  assert.equal(a.Store.state.artists[0].name, "Saved artist");
  assert.equal(a.Store.state.albums[0].name, "Saved album");
  await a.App.playTrack(0);
  assert.equal(a.get("nowTitle").textContent, "Saved title");
  assert.equal(a.get("pArtist").textContent, "Saved artist");
  assert.match(a.get("lyricsContainer").innerHTML, /Saved lyric/);
  assert.match(a.get("nowCover").innerHTML, /blob:/);
  a.App.detailAlbum = { id: "album", artistId: "artist", name: "Saved album" };
  a.App.renderAlbumDetail();
  assert.match(a.get("albumDetailCover").innerHTML, /data:image\/png;base64,YQ==/);
});

test("offline album artwork is a fallback for tracks without their own cover and newer empty lyrics stay empty", async () => {
  const track = { id: "saved", title: "Saved", artistId: "artist", albumId: "album", lyrics: "", updatedAt: 20 };
  const album = { id: "album", name: "Album", artistId: "artist", trackIds: ["saved"], coverUrl: "data:image/png;base64,YQ==" };
  const a = await setup({ online: false, records: [{ trackId: "saved", backend: "indexeddb", track: { ...track, lyrics: "old lyric", updatedAt: 10 }, albums: [album] }],
    catalog: { tracks: [track], artists: [{ id: "artist", name: "Artist" }] } });
  assert.equal(a.Store.state.tracks[0].lyrics, "");
  await a.App.playTrack(0);
  assert.match(a.get("lyricsContainer").innerHTML, /歌詞は登録されていません/);
  assert.match(a.get("nowCover").innerHTML, /data:image\/png;base64,YQ==/);
});

test("manual download waits for the jacket and stores it alongside audio and metadata", async () => {
  const a = await setup();
  a.App.setCatalogReady(true);
  const track = { id: "new", title: "New track", artistId: "artist", lyrics: "lyrics", audioUrl: "https://example.test/audio", coverFileId: "cover" };
  a.Store.state.tracks = [track];
  a.Store.state.artists = [{ id: "artist", name: "Artist" }];
  a.Store.state.albums = [{ id: "album", artistId: "artist", name: "Album", trackIds: ["new"], coverUrl: "data:image/png;base64,YQ==" }];
  let releaseCover, done = false;
  a.Storage.fetchMedia = async url => {
    if (url === track.audioUrl) return { ok: true, blob: async () => new Blob(["audio"], { type: "audio/mpeg" }) };
    assert.match(url, /cover/);
    await new Promise(resolve => { releaseCover = resolve; });
    return { ok: true, blob: async () => new Blob(["jacket"], { type: "image/png" }) };
  };
  a.Storage.resolveCoverUrl = () => "https://example.test/cover";
  const pending = a.App.saveTrackOnly(track.id).then(() => { done = true; });
  for (let i = 0; i < 20 && !releaseCover; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof releaseCover, "function");
  assert.equal(done, false);
  releaseCover();
  await pending;
  assert.equal(done, true);
  assert.equal(await a.data.get("coverBlobs:new").blob.text(), "jacket");
  assert.equal(a.data.get("meta:new").track.lyrics, "lyrics");
  assert.equal(a.data.get("meta:new").albums[0].coverUrl, "data:image/png;base64,YQ==");
});

test("embedded track jackets are stored as blobs without network access", async () => {
  const a = await setup();
  a.Storage.fetchMedia = async () => { throw new Error("network must not be used"); };
  const blob = await a.Storage.fetchAndCacheCover({ id: "data", coverUrl: "data:image/png;base64,YQ==" });
  assert.equal(blob.type, "image/png");
  assert.equal(await blob.text(), "a");
  assert.equal(a.data.get("coverBlobs:data").blob, blob);
});

test("refreshing an existing download updates metadata without changing its OPFS backend and retries missing covers", async () => {
  const track = { id: "old", title: "Updated title", artistId: "artist", lyrics: "Updated lyrics", coverFileId: "cover" };
  const a = await setup({ opfs: true, records: [{ trackId: "old", backend: "opfs", track: { id: "old", title: "Old title" } }] });
  a.opfsFiles.set("old", new Blob(["audio"], { type: "audio/mpeg" }));
  a.Storage.resolveCoverUrl = () => "https://example.test/cover";
  let attempts = 0;
  a.Storage.fetchMedia = async () => {
    attempts++;
    if (attempts === 1) throw new Error("temporary");
    return { ok: true, blob: async () => new Blob(["jacket"], { type: "image/png" }) };
  };
  assert.equal(await a.Storage.cacheCoverOptional(track), null);
  const audio = await a.Storage.fetchAndCacheTrack(track, { waitForCover: true });
  assert.equal(await audio.text(), "audio");
  assert.equal(attempts, 2);
  assert.equal(a.data.get("meta:old").backend, "opfs");
  assert.equal(a.data.get("meta:old").track.title, "Updated title");
  assert.equal(a.data.get("meta:old").track.lyrics, "Updated lyrics");
  assert.equal(await a.data.get("coverBlobs:old").blob.text(), "jacket");
});

test("OPFS playback restores the MIME type of an upload without downloading it again", async () => {
  const track = { id: "own", title: "Own upload", artistId: "artist", audioFileName: "track.M4A", driveFileId: "remote" };
  const a = await setup({ opfs: true, catalog: { tracks: [track], artists: [{ id: "artist", name: "Artist" }] } });
  a.App.setCatalogReady(true);
  await a.Storage.saveAudioBlob(track, new Blob(["audio"], { type: "application/octet-stream" }));
  assert.equal(a.data.get("meta:own").track.audioFileName, "track.M4A");
  assert.equal(a.data.get("meta:own").mime, "audio/mp4");
  assert.equal(a.opfsFiles.get("own").type, "");
  a.Storage.fetchAndCacheTrack = async () => { throw new Error("should not refetch"); };
  const played = [];
  a.context.URL.createObjectURL = blob => { played.push(blob); return "blob:own"; };
  await a.App.playTrack(0);
  assert.equal(played[0].type, "audio/mp4");
  assert.equal(await played[0].text(), "audio");
  assert.ok(a.calls.includes("play"));
});

test("legacy OPFS and IndexedDB records restore WAV, M4A and MP3 from names or headers", async () => {
  const a = await setup();
  const headers = [
    ["wav", "RIFF0000WAVE", "audio/wav"],
    ["m4a", "0000ftypM4A ", "audio/mp4"],
    ["id3", "ID3rest", "audio/mpeg"],
    ["frame", new Uint8Array([0xff, 0xfb, 0x90, 0]), "audio/mpeg"]
  ];
  for (const [id, data, mime] of headers) {
    const blob = new Blob([data], { type: "application/octet-stream" });
    a.data.set(`meta:${id}`, { trackId: id, backend: "indexeddb", mime: "audio/mpeg" });
    a.data.set(`audioBlobs:${id}`, { blob });
    const restored = await a.Storage.getAudioBlob(id);
    assert.equal(restored.type, mime);
    assert.deepEqual(new Uint8Array(await restored.arrayBuffer()), new Uint8Array(await blob.arrayBuffer()));
  }
  a.data.set("meta:old", { trackId: "old", backend: "opfs", mime: "audio/mpeg", track: { id: "old", audioFileName: "legacy.wav" } });
  a.opfsFiles.set("old", new Blob(["legacy"]));
  assert.equal((await a.Storage.getAudioBlob("old")).type, "audio/wav");
  a.data.set("meta:stored", { trackId: "stored", backend: "opfs", mime: "audio/mp4" });
  a.opfsFiles.set("stored", new Blob(["legacy"]));
  assert.equal((await a.Storage.getAudioBlob("stored")).type, "audio/mp4");
  a.data.set("meta:header", { trackId: "header", backend: "opfs", mime: "audio/mpeg" });
  a.opfsFiles.set("header", new Blob(["RIFF0000WAVE"], { type: "application/octet-stream" }));
  assert.equal((await a.Storage.getAudioBlob("header")).type, "audio/wav");
  const known = new Blob(["audio"], { type: "audio/mpeg" });
  assert.equal(await a.Storage.normalizeAudioBlob({ audioFileName: "track.mp3" }, known), known);
});

test("first network playback and download normalize generic audio responses", async () => {
  const a = await setup();
  a.App.setCatalogReady(true);
  const track = { id: "remote", title: "Remote", artistId: "artist", audioUrl: "https://example.test/audio" };
  a.Store.state.tracks = [track];
  a.Storage.fetchMedia = async url => {
    assert.equal(url, track.audioUrl);
    return { ok: true, blob: async () => new Blob(["0000ftypM4A "], { type: "application/octet-stream" }) };
  };
  a.Storage.cacheCoverOptional = () => {};
  const blob = await a.Storage.fetchAndCacheTrack(track);
  assert.equal(blob.type, "audio/mp4");
  assert.equal(a.data.get("meta:remote").mime, "audio/mp4");
  assert.equal(a.data.get("audioBlobs:remote").blob.type, "audio/mp4");
});

test("the app starts before Firebase SDKs and caches its shell for offline navigation", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const worker = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
  assert.match(html, /<script defer id="firebaseFirestoreSdk"/);
  assert.ok(html.indexOf('id="firebaseFirestoreSdk"') < html.indexOf('src="./js/firebase-sync.js"'));
  assert.match(worker, /request\.mode === "navigate"/);
  assert.match(worker, /fetchShell\(request, new URL\("\.\/index\.html"/);
  assert.match(worker, /cache\.match\(key\)/);
  assert.match(load("app.js"), /worker\.register\("\.\/sw\.js", \{ updateViaCache: "none" \}\)/);
});

test("initial service worker control does not reload but an update reloads an idle page", async () => {
  const listeners = {}, registrations = [];
  const serviceWorker = { controller: null, addEventListener: (name, callback) => { listeners[name] = callback; }, register: async (...args) => registrations.push(args) };
  const a = await setup({ serviceWorker });
  assert.deepEqual(JSON.parse(JSON.stringify(registrations[0])), ["./sw.js", { updateViaCache: "none" }]);
  serviceWorker.controller = {};
  listeners.controllerchange();
  assert.equal(a.calls.includes("reload"), false);
  serviceWorker.controller = {};
  listeners.controllerchange();
  assert.equal(a.calls.includes("reload"), true);
});

test("service worker updates do not interrupt playback or editing", async () => {
  const listeners = {};
  const serviceWorker = { controller: {}, addEventListener: (name, callback) => { listeners[name] = callback; }, register: async () => {} };
  const a = await setup({ serviceWorker });
  a.get("audioEl").paused = false;
  serviceWorker.controller = {};
  listeners.controllerchange();
  assert.equal(a.calls.includes("reload"), false);
  assert.ok(a.calls.some(message => String(message).includes("再生・編集が終わったら")));
  a.get("audioEl").paused = true;
  a.App.preview = true;
  listeners.controllerchange();
  assert.equal(a.calls.includes("reload"), false);
  a.App.preview = false;
  a.Utils.startTask("upload", "upload");
  listeners.controllerchange();
  assert.equal(a.calls.includes("reload"), false);
});

test("the displayed version and the config use the same release version", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const config = vm.runInNewContext(`${load("config.js")}; ISMusicConfig;`);
  assert.match(config.appVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(html.match(/<span id="appVersion">([^<]+)<\/span>/)?.[1], config.appVersion);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
