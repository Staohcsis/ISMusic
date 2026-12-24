const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const user = { uid: "owner", displayName: "Owner" };
const artist = { id: "artist", ownerId: "owner", name: "Artist" };
const track = (id, extra = {}) => ({ id, title: id, artistId: "artist", ownerId: "owner", album: "Single", ...extra });
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = () => new Promise(resolve => setImmediate(resolve));

function backend() {
  const data = new Map(), listeners = new Map();
  const collection = name => {
    const items = data.get(name) || new Map();
    data.set(name, items);
    const notify = () => {
      const snapshot = { docs: [...items].map(([id, value]) => ({ id, data: () => value })), metadata: { fromCache: false } };
      for (const callback of listeners.get(name) || []) callback(snapshot);
    };
    return {
      doc: id => ({
        get: async () => ({ exists: items.has(id), data: () => items.get(id) }),
        set: async (value, options) => { items.set(id, options?.merge ? { ...items.get(id), ...value } : value); notify(); },
        update: async value => { if (!items.has(id)) throw new Error("missing document"); items.set(id, { ...items.get(id), ...value }); notify(); },
        delete: async () => { items.delete(id); notify(); },
        collection: nested => collection(`${name}/${id}/${nested}`)
      }),
      onSnapshot: callback => {
        const group = listeners.get(name) || [];
        group.push(callback); listeners.set(name, group);
        return () => { listeners.set(name, group.filter(item => item !== callback)); };
      },
      emit: (remote = []) => {
        items.clear();
        remote.forEach(item => items.set(item.id, item));
        notify();
      },
      get: async () => ({ docs: [...items].map(([id, value]) => ({ id, data: () => value })) })
    };
  };
  return { collection, data, listeners, batch: () => {
    const writes = [];
    const op = type => (ref, value, options) => writes.push(() => ref[type](value, options));
    return { set: op("set"), update: op("update"), delete: op("delete"), commit: async () => { for (const write of writes) await write(); } };
  } };
}

function setup(db = backend(), uid = "owner") {
  const elements = new Map(), local = new Map(), calls = [];
  let currentView = "view-home";
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {};
      elements.set(id, {
        id, textContent: "", innerHTML: "", value: "", files: [], dataset: {}, listeners,
        classList: {
          add: value => classes.add(value), remove: value => classes.delete(value),
          contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value)
        },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        click: () => listeners.click?.(),
        querySelector: selector => get(`${id}-${selector}`), querySelectorAll: () => [],
        setAttribute() {}, removeAttribute() {}, reset() { this.value = ""; this.files = []; }
      });
    }
    return elements.get(id);
  };
  const App = { hooks: { onInit: [], onRender: [] }, init() {}, renderAll() {}, renderArtistSelect() {}, navigate: view => calls.push(view), openAlbum: (...args) => calls.push(args), openArtist: id => calls.push(id) };
  const Utils = { uid: prefix => `${prefix}_${Math.random()}`, esc: value => String(value ?? ""), toast: (...args) => calls.push(args), confirmDanger: () => true, startTask() {}, finishTask() {}, emptyState: text => text, fmtTime: value => String(value), fmtBytes: value => String(value), releaseDate: () => null, releaseDateHtml: () => "", shuffle: items => [...items] };
  const localStorage = { getItem: key => local.get(key) ?? null, setItem: (key, value) => local.set(key, value), removeItem: key => local.delete(key) };
  const context = vm.createContext({
    document: { getElementById: get, querySelector: selector => selector.includes("section:not") ? get(currentView) : null, querySelectorAll: () => [] },
    localStorage, App, Utils, console, setTimeout, clearTimeout, navigator: {}, StorageEngine: { savedIds: new Set(), syncingIds: new Set() },
    matchMedia: () => ({ matches: false }), firebase: { firestore: { FieldValue: { delete: () => null } } }
  });
  context.window = context;
  vm.runInContext(load("config.js"), context);
  vm.runInContext(load("store.js"), context);
  vm.runInContext(load("plugins.js"), context);
  context.firebase = { apps: [], initializeApp: () => ({}), app: () => ({}), auth: () => ({}), firestore: () => db };
  context.firebase.auth.GoogleAuthProvider = class {};
  context.firebase.firestore.FieldValue = { delete: () => null };
  vm.runInContext(load("firebase-sync.js"), context);
  const Store = vm.runInContext("Store", context);
  const Playlist = vm.runInContext("PlaylistPlugin", context);
  const Album = vm.runInContext("AlbumPlugin", context);
  const Authz = context.AuthzPlugin;
  const plugin = context.FirebaseSyncPlugin;
  plugin.auth = { currentUser: { ...user, uid } };
  plugin.db = db;
  Store.state.currentUser = { ...user, uid };
  Store.state.artists = [artist];
  Playlist.init();
  return { context, Store, Playlist, Album, Authz, plugin, get, calls, db, setView: view => { currentView = `view-${view}`; } };
}

function libraryApp() {
  const a = setup();
  vm.runInContext(load("app.js"), a.context);
  const App = vm.runInContext("App", a.context);
  App.navigate = () => {};
  a.Authz.canEditArtist = () => false;
  a.Authz.getMyPrimaryArtist = () => null;
  a.Store.state.artists = [artist, { id: "other", name: "Other" }];
  a.Store.state.tracks = [
    track("one", { album: "Album", genre: "Rock", singleRelease: false }),
    track("two", { album: "Album", genre: "Jazz", singleRelease: false }),
    track("three", { artistId: "other", ownerId: "other", album: "Other album", genre: "Pop" })
  ];
  a.Store.state.albums = [{ id: "album", artistId: "artist", name: "Album", trackIds: ["one", "two"] }];
  const render = cat => { App.activeLibCat = cat; App.renderLibraryContent(); return a.get("libContent").innerHTML; };
  return { ...a, App, render };
}

test("library tracks and playlists sync across devices for the same user", async () => {
  const db = backend();
  const a = setup(db), b = setup(db);
  a.Store.state.myLibraryIds = ["old"];
  a.Store.state.myLibraryAddedAt.old = 12;
  a.Playlist.playlists = [{ id: "custom", name: "Road", trackIds: ["old"] }];
  a.plugin.subscribePersonalLibrary("owner");
  b.plugin.subscribePersonalLibrary("owner");
  db.collection("userLibraries/owner/tracks").emit([]);
  db.collection("userLibraries/owner/playlists").emit([]);
  await flush();
  assert.equal(db.data.get("userLibraries/owner/tracks").get("old").addedAt, 12);
  assert.equal(db.data.get("userLibraries/owner/playlists").get("custom").name, "Road");
  assert.deepEqual([...b.Store.state.myLibraryIds], ["old"]);
  assert.equal(b.Playlist.playlists[0].id, "custom");
  a.Store.toggleLibrary("new");
  await flush();
  assert.equal(b.Store.isInLibrary("new"), true);
  a.Store.toggleLibrary("old");
  await flush();
  assert.equal(b.Store.isInLibrary("old"), false);
  a.Playlist.playlists[0].trackIds.push("new");
  a.Playlist.save();
  await flush();
  assert.deepEqual([...b.Playlist.playlists[0].trackIds], ["old", "new"]);
});

test("offline library changes remain pending and are flushed when connected", async () => {
  const db = backend(), a = setup(db);
  a.Store.toggleLibrary("offline");
  assert.equal(a.Store.isInLibrary("offline"), true);
  assert.equal(a.Store.pendingLibrary("tracks").offline.value.addedAt > 0, true);
  assert.equal(db.data.get("userLibraries/owner/tracks"), undefined);
  a.plugin.subscribePersonalLibrary("owner");
  db.collection("userLibraries/owner/tracks").emit([]);
  await flush();
  assert.equal(db.data.get("userLibraries/owner/tracks").get("offline").addedAt > 0, true);
  assert.deepEqual(Object.keys(a.Store.pendingLibrary("tracks")), []);
});

test("library categories never fall back to unregistered tracks, artists, albums or genres", () => {
  const a = libraryApp();
  for (const cat of ["recent", "songs", "downloaded", "artists", "albums", "genres"]) {
    const html = a.render(cat);
    assert.doesNotMatch(html, /data-track-id|data-artist-id|data-genre/);
  }
  a.Store.state.myLibraryIds = ["one"];
  assert.match(a.render("songs"), /data-track-id="one"/);
  assert.doesNotMatch(a.render("songs"), /data-track-id="two"|data-track-id="three"/);
  assert.match(a.render("recent"), /data-track-id="one"/);
  assert.match(a.render("artists"), /data-artist-id="artist"/);
  assert.doesNotMatch(a.render("artists"), /data-artist-id="other"/);
  assert.doesNotMatch(a.render("albums"), /data-album="Album"/);
  a.Store.toggleAlbumLibrary(a.Store.state.albums[0]);
  assert.match(a.render("albums"), /data-album="Album"/);
  assert.match(a.render("albums"), /class="card-meta">Artist/);
  assert.doesNotMatch(a.render("albums"), /1 曲/);
  assert.doesNotMatch(a.render("albums"), /Other album/);
  assert.match(a.render("genres"), /data-genre="Rock"/);
  assert.doesNotMatch(a.render("genres"), /Jazz|Pop/);
  a.context.StorageEngine.savedIds.add("two");
  assert.doesNotMatch(a.render("downloaded"), /data-track-id/);
  a.context.StorageEngine.savedIds.add("one");
  assert.match(a.render("downloaded"), /data-track-id="one"/);
  assert.doesNotMatch(a.render("downloaded"), /data-track-id="two"/);
});

test("album library registration is explicit and syncs independently from track registration", async () => {
  const db = backend(), a = setup(db), b = setup(db);
  a.Store.state.albums = [{ id: "album", artistId: "artist", name: "Album", trackIds: ["one"] }];
  a.plugin.subscribePersonalLibrary("owner");
  b.plugin.subscribePersonalLibrary("owner");
  db.collection("userLibraries/owner/albums").emit([]);
  a.Store.toggleAlbumLibrary(a.Store.state.albums[0]);
  await flush();
  assert.equal(b.Store.isAlbumInLibrary(a.Store.state.albums[0]), true);
  assert.equal(b.Store.isInLibrary("one"), false);
  assert.equal(db.data.get("userLibraries/owner/albums").get("album").addedAt > 0, true);
  a.Store.toggleAlbumLibrary(a.Store.state.albums[0]);
  await flush();
  assert.equal(b.Store.isAlbumInLibrary(a.Store.state.albums[0]), false);
});

test("library genre, artist and album details and playback only expose registered tracks", () => {
  const a = libraryApp();
  a.Store.state.myLibraryIds = ["one"];
  a.setView("library");
  a.render("genres");
  a.App.libraryGenre = "Rock";
  assert.match(a.render("genres"), /data-track-id="one"/);
  assert.match(a.get("libContent").innerHTML, /class="btn btn-sm back-btn" data-action="library-genres" aria-label="ジャンル一覧へ戻る"/);
  assert.match(a.get("libContent").innerHTML, /href="#icon-back"/);
  a.App.libraryGenre = "Jazz";
  assert.doesNotMatch(a.render("genres"), /data-track-id/);
  a.App.libraryGenre = null;
  a.App.openArtist("artist");
  a.App.renderArtistDetail();
  assert.match(a.get("artistDetailTracks").innerHTML, /data-track-id="one"/);
  assert.doesNotMatch(a.get("artistDetailTracks").innerHTML, /data-track-id="two"/);
  assert.doesNotMatch(a.get("artistDetailAlbums").innerHTML, /data-album="Album"/);
  a.Store.toggleAlbumLibrary(a.Store.state.albums[0]);
  a.App.renderArtistDetail();
  assert.match(a.get("artistDetailAlbums").innerHTML, /data-album="Album"/);
  a.App.openAlbum("album", "artist", "Album");
  a.App.renderAlbumDetail();
  assert.match(a.get("albumDetailTracks").innerHTML, /data-track-id="one"/);
  assert.match(a.get("albumDetailTracks").innerHTML, /data-track-id="two"/);
  a.App.playTrack = () => {};
  a.App.playAlbum("album", "artist", "Album");
  assert.deepEqual(Array.from(a.App.queue), ["one", "two"]);
  a.setView("library");
  a.App.playAlbum("album", "artist", "Album");
  assert.deepEqual(Array.from(a.App.queue), ["one", "two"]);
  a.App.openTrackDetail("one");
  a.App.renderTrackDetail();
  assert.match(a.get("detailTracks").innerHTML, /data-track-id="one"/);
  assert.match(a.get("detailTracks").innerHTML, /data-action="menu"/);
  assert.doesNotMatch(a.get("detailTracks").innerHTML, /data-track-id="two"/);
  a.setView("home");
  a.App.openAlbum("album", "artist", "Album");
  a.App.renderAlbumDetail();
  assert.match(a.get("albumDetailTracks").innerHTML, /data-track-id="two"/);
  a.App.playAlbum("album", "artist", "Album");
  assert.deepEqual(Array.from(a.App.queue), ["one", "two"]);
});

test("back controls are icon-only with accessible names and share the chevron symbol", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /<symbol id="icon-back"/);
  assert.match(html, /id="detailMenu" aria-label="メニュー" title="メニュー"/);
  for (const id of ["btnClosePlayer", "btnCloseTrackDetail", "btnCloseArtistDetail", "btnCloseAlbumDetail"]) {
    assert.match(html, new RegExp(`<div class="back-control"><button type="button" class="btn btn-sm back-btn" id="${id}" aria-label="戻る" title="戻る"><svg class="icon" aria-hidden="true"><use href="#icon-back"></use></svg></button></div>\\s*<div class="(?:page-header|now-heading)">`));
  }
  assert.match(html, /class="btn btn-sm back-btn" data-action="navigate" data-view="home" aria-label="ホームへ戻る"/);
});

test("only back button wrappers float; headings and their backgrounds remain in normal flow", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "css", "app.css"), "utf8");
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{ ([^}]+) \\}`))?.[1] || "";
  assert.match(rule(".back-control"), /position: sticky/);
  assert.match(rule(".back-control"), /width: 44px; height: 44px; margin-bottom: -44px/);
  assert.match(rule(".back-control"), /pointer-events: none/);
  assert.match(rule(".back-control .back-btn"), /pointer-events: auto/);
  assert.doesNotMatch(rule(".back-control"), /background:/);
  assert.match(rule(".back-control + .page-header"), /padding-left: 56px/);
  assert.match(rule(".back-control + .section-heading"), /padding-left: 56px/);
  assert.match(rule(".back-control + .now-heading"), /min-height: 60px/);
  assert.doesNotMatch(rule(".page-header"), /position: sticky|background:/);
  assert.doesNotMatch(rule(".section-heading"), /position: sticky|background:/);
  assert.doesNotMatch(rule(".now-heading"), /position: sticky|background:/);
  assert.doesNotMatch(css, /\.has-back/);
});

test("track and album rows use borderless separators without a line above release dates", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "css", "app.css"), "utf8");
  assert.match(css, /\.album-track-list \{ display: grid; gap: 0;/);
  assert.match(css, /\.album-track \{[^}]*border: 0; border-radius: 0; background: transparent/);
  assert.match(css, /\.album-track:first-child \{ border-top: 1px solid var\(--border\); \}/);
  assert.match(css, /\.album-track \{ border-bottom: 1px solid var\(--border\); \}/);
  assert.match(css, /\.release-date \{[^}]*padding-top: 0; border: 0;/);
  assert.doesNotMatch(css, /\.album-track \+ \.album-track/);
});

test("playlist counts and playback in the library use only registered tracks", () => {
  const a = libraryApp();
  a.Store.state.myLibraryIds = ["one"];
  a.Playlist.playlists = [{ id: "list", name: "List", trackIds: ["two", "one"] }];
  a.App.playTrack = () => {};
  a.Playlist.renderInto(a.get("libContent"));
  assert.match(a.get("libContent").innerHTML, /1 曲/);
  a.Playlist.play("list");
  assert.deepEqual(Array.from(a.App.queue), ["one"]);
  a.Store.state.myLibraryIds = [];
  a.Playlist.renderInto(a.get("libContent"));
  assert.match(a.get("libContent").innerHTML, /0 曲/);
  a.Playlist.play("list");
  assert.deepEqual(Array.from(a.App.queue), ["one"]);
  assert.equal(a.calls.some(call => String(call).includes("再生できる曲がありません")), true);
});

test("legacy albums group by artist and explicit albums retain empty albums", () => {
  const { Store } = setup();
  Store.state.tracks = [track("one", { album: "Same" }), track("two", { album: "Same", artistId: "other" }), track("single")];
  Store.state.albums = [{ id: "empty", artistId: "artist", name: "Empty" }];
  const albums = Store.getAlbums();
  assert.equal(albums.filter(item => item.name === "Same").length, 2);
  assert.equal(Store.albumTrackList(albums.find(item => item.name === "Same" && item.artistId === "artist"))[0].id, "one");
  assert.equal(albums.find(item => item.id === "empty").count, 0);
  assert.equal(albums.find(item => item.name === "Single").count, 1);
});

test("creator albums own their track references and editing does not mutate tracks", async () => {
  const db = backend(), a = setup(db);
  a.Store.state.tracks = [track("one"), track("two")];
  await db.collection("tracks").doc("one").set(a.Store.state.tracks[0]);
  await db.collection("tracks").doc("two").set(a.Store.state.tracks[1]);
  a.Album.openCreate("artist");
  a.get("albumName").value = "Debut";
  a.get("albumDescription").value = "Album description";
  a.Album.selected.add("one");
  await a.Album.save();
  const album = a.Store.state.albums[0];
  assert.equal(album.name, "Debut");
  assert.deepEqual([...album.trackIds], ["one"]);
  assert.equal(a.Store.state.tracks[0].albumId, undefined);
  assert.equal(a.Store.state.tracks[0].album, "Single");
  assert.equal(a.Store.state.tracks[1].album, "Single");
  a.Album.openEdit(album);
  a.get("albumName").value = "Renamed";
  a.Album.selected.delete("one");
  a.Album.selected.add("two");
  await a.Album.save();
  assert.deepEqual([...a.Store.state.albums[0].trackIds], ["two"]);
  assert.equal(a.Store.state.tracks[0].albumId, undefined);
  assert.equal(a.Store.state.tracks[1].albumId, undefined);
  assert.equal(a.Store.state.tracks[1].album, "Single");
  assert.equal(db.data.get("albums").get(album.id).name, "Renamed");
});

test("a track can belong to multiple albums with independent order and single release", async () => {
  const a = setup();
  a.Store.state.tracks = [track("one", { singleRelease: true }), track("two", { singleRelease: false })];
  a.Store.state.albums = [
    { id: "first", artistId: "artist", name: "First", trackIds: ["one", "two"], trackNumbers: { one: 2, two: 1 } },
    { id: "best", artistId: "artist", name: "Best", trackIds: ["one"], trackNumbers: { one: 1 } }
  ];
  assert.deepEqual(a.Store.albumTrackList(a.Store.state.albums[0]).map(item => item.id), ["two", "one"]);
  assert.deepEqual(a.Store.albumTrackList(a.Store.state.albums[1]).map(item => item.id), ["one"]);
  assert.deepEqual(Array.from(a.Store.trackAlbums(a.Store.state.tracks[0]), item => item.id), ["first", "best"]);
  assert.deepEqual(a.Store.visibleTracks().map(item => item.id), ["one"]);
  const single = a.Store.getAlbums("artist").find(item => item.name === "Single");
  assert.deepEqual(a.Store.albumTrackList(single).map(item => item.id), ["one"]);
  await a.Album.delete(a.Store.state.albums[0]);
  assert.deepEqual(Array.from(a.Store.trackAlbums(a.Store.state.tracks[0]), item => item.id), ["best"]);
  assert.equal(a.Store.state.tracks[0].singleRelease, true);
});

test("legacy album data is used only until album references are saved", () => {
  const a = setup();
  a.Store.state.tracks = [track("one", { albumId: "old", album: "Old" }), track("two", { album: "Old" })];
  a.Store.state.albums = [{ id: "old", artistId: "artist", name: "Old" }];
  assert.deepEqual(a.Store.albumTrackList(a.Store.state.albums[0]).map(item => item.id), ["one", "two"]);
  assert.equal(a.Store.isSingle(a.Store.state.tracks[0]), true);
  a.Store.state.albums[0].trackIds = ["two"];
  assert.deepEqual(a.Store.albumTrackList(a.Store.state.albums[0]).map(item => item.id), ["two"]);
  assert.equal(a.Store.isSingle(a.Store.state.tracks[0]), true);
});

test("single release defaults on for old album-linked tracks and explicit false stays album-only", () => {
  const a = setup();
  a.Store.state.albums = [{ id: "old", artistId: "artist", name: "Old", trackIds: ["one"] }];
  a.Store.state.tracks = [track("one", { albumId: "old", album: "Old" }), track("two", { singleRelease: false })];
  assert.equal(a.Store.isSingle(a.Store.state.tracks[0]), true);
  assert.equal(a.Store.isSingle(a.Store.state.tracks[1]), false);
  assert.deepEqual(a.Store.visibleTracks().map(item => item.id), ["one"]);
});

test("account cleanup uses the explicit UID even if auth already cleared the current user", () => {
  const a = setup();
  const calls = [];
  a.context.Preferences = { clearProfile: uid => calls.push(uid) };
  a.context.localStorage.setItem(a.Store.personalKey(a.Store.LIB_KEY, "owner"), "old");
  a.context.localStorage.setItem(a.Store.LEGACY_OWNER_KEY, "owner");
  a.Store.state.currentUser = null;
  a.Store.clearPersonal("owner");
  assert.equal(a.context.localStorage.getItem(a.Store.personalKey(a.Store.LIB_KEY, "owner")), null);
  assert.equal(a.context.localStorage.getItem(a.Store.LEGACY_OWNER_KEY), null);
  assert.deepEqual(calls, ["owner"]);
});

test("track editor exposes single release as a checked-by-default option", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /<input type="checkbox" id="tSingleRelease" checked>/);
  assert.match(html, /Singleを配信する/);
  assert.doesNotMatch(html, /id="tAlbum"/);
});

test("artist editing links to the public page only when an artist exists", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="btnViewMyArtist" data-action="artist"/);
  const elements = new Map(), calls = [];
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, { value: "", textContent: "", dataset: {}, classList: { add: value => classes.add(value), remove: value => classes.delete(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value), contains: value => classes.has(value) } });
    }
    return elements.get(id);
  };
  const context = vm.createContext({ document: { getElementById: get }, App: { hooks: { onInit: [] }, navigate: view => calls.push(view) }, AuthzPlugin: { getMyPrimaryArtist: () => artist, isAdmin: () => false } });
  context.window = context;
  vm.runInContext(load("upload.js"), context);
  const plugin = vm.runInContext("EditAndStampPlugin", context);
  plugin.showArtistPhoto = () => {};
  await plugin.openMyArtistOrRequest();
  assert.equal(get("btnViewMyArtist").classList.contains("hidden"), false);
  assert.equal(get("btnViewMyArtist").dataset.artistId, "artist");
  context.AuthzPlugin.getMyPrimaryArtist = () => null;
  context.FirebaseSyncPlugin = { getMyPendingRequest: async () => ({ id: "pending", name: "Pending" }) };
  await plugin.openMyArtistOrRequest();
  assert.equal(get("btnViewMyArtist").classList.contains("hidden"), true);
  assert.equal(get("btnViewMyArtist").dataset.artistId, undefined);
});

test("album creation is unavailable to listeners and same-artist names cannot duplicate", async () => {
  const a = setup();
  a.Store.state.currentUser = { uid: "listener" };
  a.Album.openCreate("artist");
  assert.equal(a.get("albumName").value, "");
  assert.equal(a.calls.some(call => String(call).includes("本人")), true);
  a.Store.state.currentUser = user;
  a.Store.state.albums = [{ id: "existing", artistId: "artist", name: "Debut" }];
  a.Album.openCreate("artist");
  a.get("albumName").value = "debut";
  await a.Album.save();
  assert.equal(a.Store.state.albums.length, 1);
  assert.equal(a.calls.some(call => String(call).includes("すでに")), true);
});

test("artist detail shows bio, albums and tracks and hides creator actions for listeners", () => {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, { textContent: "", innerHTML: "", classList: { toggle: (name, force) => force ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) } });
    }
    return elements.get(id);
  };
  const Store = { state: { artists: [{ ...artist, bio: "Artist bio" }], tracks: [track("one")] }, availableArtists() { return this.state.artists; }, availableTracks() { return this.state.tracks; },
    getArtist: () => artist, getAlbums: () => [{ id: "album", artistId: "artist", name: "Debut" }], albumTrackList: () => [track("one")], isInLibrary: () => false, getPlayCount: () => 0, isSingle: () => true, trackLabel: () => "Single", releaseDate: () => null };
  const context = vm.createContext({ document: { getElementById: get, querySelector: () => null }, Store, Utils: { esc: value => String(value ?? ""), emptyState: text => text, releaseDateHtml: () => "" }, StorageEngine: { savedIds: new Set(), syncingIds: new Set() }, AuthzPlugin: { canEditArtist: () => false }, ISMusicConfig: { driveAccess: "public" } });
  context.window = context;
  vm.runInContext(load("app.js"), context);
  const App = vm.runInContext("App", context);
  App.navigate = view => { App.view = view; };
  App.openArtist("artist");
  App.renderArtistDetail();
  assert.equal(App.view, "artistDetail");
  assert.equal(get("artistDetailBio").textContent, "Artist bio");
  assert.match(get("artistDetailAlbums").innerHTML, /Debut/);
  assert.match(get("artistDetailTracks").innerHTML, /one/);
  assert.equal(get("btnArtistCreateAlbum").classList.contains("hidden"), true);
  assert.equal(get("btnArtistEdit").classList.contains("hidden"), true);
  context.AuthzPlugin.canEditArtist = () => true;
  App.renderArtistDetail();
  assert.equal(get("btnArtistCreateAlbum").classList.contains("hidden"), false);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
