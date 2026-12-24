const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup({ mobile = false, localStorage = { getItem: () => null, setItem() {} } } = {}) {
  const elements = new Map(), calls = [], warnings = [], timers = new Map();
  const media = { matches: mobile, addEventListener: (type, fn) => { media.listener = fn; } };
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {}, attributes = new Map();
      elements.set(id, { id, innerHTML: "", textContent: "", disabled: false, dataset: {}, listeners,
        style: { removeProperty() {} },
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value) },
        setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key),
        removeAttribute: key => attributes.delete(key), querySelector: selector => get(`${id}-${selector}`),
        addEventListener: (type, fn) => { listeners[type] = fn; }, click: () => listeners.click?.(),
        pause() {}, load() {}, play: () => Promise.resolve() });
    }
    return elements.get(id);
  };
  get("view-nowPlaying").classList.add("hidden");
  const bodyClasses = new Set();
  const Store = { state: { currentUser: null, artists: [], tracks: [], parsedLyrics: [], objectUrls: {} }, load() {}, getArtist: () => ({ name: "Artist" }), availableTracks() { return this.state.tracks; } };
  const Utils = vm.runInNewContext(`${load("utils.js")}; Utils;`, {});
  Utils.toast = message => calls.push(message);
  const App = { hooks: { onInit: [] }, init() {}, renderArtistSelect() {} };
  const context = vm.createContext({
    document: {
      getElementById: get, querySelector: selector => selector.includes("section:not") ? get("view-home") : null, querySelectorAll: () => [],
      addEventListener() {},
      body: { classList: { add: value => bodyClasses.add(value), remove: value => bodyClasses.delete(value), contains: value => bodyClasses.has(value), toggle: (value, force) => force ? bodyClasses.add(value) : bodyClasses.delete(value) } },
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } }
    },
    Store, Utils, App, console: { warn: (...args) => warnings.push(args) }, localStorage, navigator: {}, matchMedia: () => media, scrollTo() {},
    ISMusicConfig: { mobileLayoutQuery: "(max-width: 1100px)", appVersion: "1" },
    StorageEngine: { init: async () => {}, savedIds: new Set(), getAudioBlob: async () => null, resolveSourceUrl: () => "", getCoverBlob: async () => null },
    setTimeout: fn => { const id = timers.size + 1; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id)
  });
  context.window = context;
  vm.runInContext(load("firebase-sync.js"), context);
  vm.runInContext(load("preferences.js"), context);
  vm.runInContext(load("app.js"), context);
  const plugin = context.FirebaseSyncPlugin;
  const authz = context.AuthzPlugin;
  plugin.auth = { currentUser: null };
  return { context, Store, Utils, App, plugin, authz, get, calls, warnings, setMobile: value => {
    media.matches = value;
    media.listener?.();
  }, flushTimers: () => { for (const fn of timers.values()) fn(); timers.clear(); } };
}

function storage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

async function setupPlayer(mobile, localStorage = storage()) {
  const a = setup({ mobile, localStorage });
  const app = vm.runInContext("App", a.context);
  app.renderAll = () => {};
  app.renderHome = () => {};
  app.syncPlayerCover = () => {};
  app.updateMediaSession = () => {};
  a.Store.state.tracks = [
    { id: "first", title: "First", lyrics: "01.0|First lyric" },
    { id: "second", title: "Second", lyrics: "02.0|Second lyric" },
    { id: "third", title: "Third", lyrics: "" }
  ];
  a.Store.state.tracks.forEach(track => a.context.StorageEngine.savedIds.add(track.id));
  await app.init();
  return { ...a, app };
}

function assertLyrics(a, open) {
  assert.equal(a.app.lyricsOpen, open);
  assert.equal(a.get("view-nowPlaying").classList.contains("lyrics-open"), open);
  assert.equal(a.get("lyricsContainer").classList.contains("hidden"), !open);
  assert.equal(a.get("btnNowLyrics").getAttribute("aria-expanded"), String(open));
  assert.equal(a.get("btnLyrics").getAttribute("aria-expanded"), String(open));
  assert.equal(a.get("btnNowLyrics").getAttribute("aria-label"), open ? "歌詞を閉じる" : "歌詞を表示");
}

test("account artist status reflects registered, pending and unregistered users", async () => {
  const a = setup();
  const user = { uid: "owner" };
  a.plugin.auth.currentUser = user;
  a.Store.state.currentUser = user;
  a.plugin.getMyPendingRequest = async () => null;
  await a.plugin.syncAccountArtistStatus();
  assert.match(a.get("accountArtistStatus").textContent, /まだありません/);
  a.plugin.getMyPendingRequest = async () => ({ id: "pending" });
  await a.plugin.syncAccountArtistStatus();
  assert.match(a.get("accountArtistStatus").textContent, /申請済みです/);
  assert.equal(a.get("btnAccountArtist").textContent, "申請状況を見る");
  a.Store.state.artists = [{ id: "artist", ownerId: "owner" }];
  await a.plugin.syncAccountArtistStatus();
  assert.equal(a.get("accountArtistStatus").textContent, "登録済みです。");
  assert.equal(a.get("btnAccountArtist").textContent, "アーティストを編集する");
  a.plugin.auth.currentUser = null;
  a.Store.state.currentUser = null;
  await a.plugin.syncAccountArtistStatus();
  assert.equal(a.get("btnAccountArtist").disabled, true);
  a.plugin.auth.currentUser = user;
  a.Store.state.currentUser = user;
  a.Store.state.artists = [];
  a.authz.isAdminUser = true;
  await a.plugin.syncAccountArtistStatus();
  assert.match(a.get("accountArtistStatus").textContent, /直接登録できます/);
  assert.equal(a.get("btnAccountArtist").textContent, "アーティストを登録する");
});

test("account artist button opens the same request and edit flow", () => {
  const a = setup();
  a.context.EditAndStampPlugin = { openMyArtistOrRequest: async () => a.calls.push("open") };
  a.context.Preferences.bindAccount();
  a.get("btnAccountArtist").click();
  assert.deepEqual(a.calls, ["open"]);
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="btnAccountArtist"/);
});

test("blank and timestamp-only lyric lines are ignored without affecting time indexes", () => {
  const a = setup();
  const lines = a.Utils.parseLyrics(" \n01:12.0| \nintro\n04.5|\n05.0|  \n06.0|next");
  assert.deepEqual(Array.from(lines, line => [line.time, line.text]), [[null, "intro"], [6, "next"]]);
  a.Store.state.parsedLyrics = [{ time: 0, text: "first" }, { time: 2, text: "  " }, { time: 4, text: "last" }];
  const app = vm.runInContext("App", a.context);
  app.renderLyrics();
  const html = a.get("lyricsContainer").innerHTML;
  assert.doesNotMatch(html, /data-index="1"/);
  assert.match(html, /data-index="2"/);
  assert.equal((html.match(/class="lyric-line"/g) || []).length, 2);
  a.Store.state.parsedLyrics = [{ time: 2, text: "" }];
  app.renderLyrics();
  assert.match(a.get("lyricsContainer").innerHTML, /歌詞は登録されていません/);
});

test("lyrics default to hidden on mobile and visible on desktop without saving the defaults", async () => {
  const localStorage = storage();
  const mobile = await setupPlayer(true, localStorage);
  assertLyrics(mobile, false);
  assert.equal(localStorage.getItem(mobile.context.Preferences.lyricsKey(true)), null);
  const desktop = await setupPlayer(false, localStorage);
  assertLyrics(desktop, true);
  assert.equal(localStorage.getItem(desktop.context.Preferences.lyricsKey(false)), null);
  desktop.get("btnNowLyrics").click();
  assertLyrics(desktop, false);
  const anotherMobile = await setupPlayer(true, localStorage);
  assertLyrics(anotherMobile, false);
  assert.equal(localStorage.getItem(desktop.context.Preferences.lyricsKey(false)), "false");
});

test("mobile lyrics retain explicit choices across sheet reopen, track changes and reset", async () => {
  const a = await setupPlayer(true);
  a.app.navigate("nowPlaying");
  a.get("btnNowLyrics").click();
  assertLyrics(a, true);
  a.get("btnClosePlayer").click();
  a.flushTimers();
  assert.equal(a.get("view-nowPlaying").classList.contains("hidden"), true);
  a.app.navigate("nowPlaying");
  assertLyrics(a, true);
  await a.app.playTrack(0);
  assertLyrics(a, true);
  assert.match(a.get("lyricsContainer").innerHTML, /First lyric/);
  await a.app.stepTrack(1);
  assertLyrics(a, true);
  assert.match(a.get("lyricsContainer").innerHTML, /Second lyric/);
  await a.app.playTrack(2);
  assertLyrics(a, true);
  assert.match(a.get("lyricsContainer").innerHTML, /歌詞は登録されていません/);
  a.app.resetPlayback();
  assertLyrics(a, true);
  a.get("btnNowLyrics").click();
  assertLyrics(a, false);
  a.app.closeNowPlaying();
  a.flushTimers();
  a.app.navigate("nowPlaying");
  await a.app.playTrack(0);
  assertLyrics(a, false);
  a.get("btnLyrics").click();
  assertLyrics(a, true);
});

test("lyrics choices survive reloads and account changes while each layout keeps its own default", async () => {
  const localStorage = storage();
  let a = await setupPlayer(true, localStorage);
  a.get("btnNowLyrics").click();
  a = await setupPlayer(true, localStorage);
  assertLyrics(a, true);
  a.setMobile(false);
  assertLyrics(a, true);
  a.get("btnNowLyrics").click();
  assertLyrics(a, false);
  a.setMobile(true);
  assertLyrics(a, true);
  a.context.Preferences.loadUser("first");
  a.get("btnNowLyrics").click();
  a.context.Preferences.loadUser("second");
  a.context.Preferences.clearProfile("second");
  a = await setupPlayer(true, localStorage);
  assertLyrics(a, false);
  a.setMobile(false);
  assertLyrics(a, false);
  a = await setupPlayer(false, localStorage);
  assertLyrics(a, false);
});

test("invalid and unavailable stored lyrics fall back to layout defaults without blocking controls", async () => {
  const localStorage = storage();
  localStorage.setItem("ismusic_lyrics_visible_mobile", "invalid");
  localStorage.setItem("ismusic_lyrics_visible_desktop", "");
  let a = await setupPlayer(true, localStorage);
  assertLyrics(a, false);
  a.setMobile(false);
  assertLyrics(a, true);
  a = await setupPlayer(true, { getItem() { throw new Error("read blocked"); }, setItem() { throw new Error("write blocked"); } });
  assertLyrics(a, false);
  a.get("btnNowLyrics").click();
  assertLyrics(a, true);
  assert.equal(a.warnings.filter(([message]) => message === "lyrics preference load failed" || message === "lyrics preference save failed").length, 2);
  a = await setupPlayer(false, { getItem() { throw new Error("read blocked"); }, setItem() { throw new Error("write blocked"); } });
  assertLyrics(a, true);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
