const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  const elements = new Map(), calls = [];
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {};
      elements.set(id, { id, innerHTML: "", textContent: "", disabled: false, dataset: {}, listeners,
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value) },
        setAttribute() {}, addEventListener: (type, fn) => { listeners[type] = fn; }, click: () => listeners.click?.() });
    }
    return elements.get(id);
  };
  const Store = { state: { currentUser: null, artists: [], parsedLyrics: [] } };
  const Utils = vm.runInNewContext(`${load("utils.js")}; Utils;`, {});
  Utils.toast = message => calls.push(message);
  const App = { hooks: { onInit: [] }, init() {}, renderArtistSelect() {} };
  const context = vm.createContext({ document: { getElementById: get, querySelector: () => null, querySelectorAll: () => [] }, Store, Utils, App, console });
  context.window = context;
  vm.runInContext(load("firebase-sync.js"), context);
  vm.runInContext(load("preferences.js"), context);
  vm.runInContext(load("app.js"), context);
  const plugin = context.FirebaseSyncPlugin;
  const authz = context.AuthzPlugin;
  plugin.auth = { currentUser: null };
  return { context, Store, Utils, App, plugin, authz, get, calls };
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

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
