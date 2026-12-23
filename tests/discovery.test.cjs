const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const artists = [{ id: "a", name: "North", bio: "Aurora collective" }, { id: "b", name: "South", bio: "Jazz group" }];
const tracks = [
  { id: "one", title: "Aurora Song", artistId: "a", album: "Night Drive", albumId: "night", singleRelease: true, genre: "Rock", createdAt: 1, playCount: 0 },
  { id: "two", title: "Blue", artistId: "b", album: "Blue Album", genre: "Jazz", createdAt: 2, playCount: 2 }
];
const albums = [{ id: "night", name: "Night Drive", artistId: "a", description: "Aurora journeys", trackIds: ["one"] }, { id: "empty", name: "Empty Album", artistId: "b", description: "Hidden phrase", trackIds: [] }];

function setup() {
  const elements = new Map(), types = ["all", "tracks", "albums", "artists"].map(type => {
    const button = element(`type-${type}`);
    button.dataset.searchType = type;
    return button;
  });
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set(), listeners = {};
      elements.set(id, { id, innerHTML: "", textContent: "", value: "", dataset: {}, disabled: false, listeners,
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value) },
        setAttribute(name, value) { this[name] = value; }, addEventListener: (type, fn) => { listeners[type] = fn; }, click: () => listeners.click?.() });
    }
    return elements.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: element, querySelector: () => null, querySelectorAll: selector => selector === "[data-search-type]" ? types : [] },
    StorageEngine: { savedIds: new Set(), syncingIds: new Set() },
    Utils: { esc: value => String(value ?? ""), shuffle: items => [...items], emptyState: title => title, fmtTime: value => String(value) },
    ISMusicConfig: { driveAccess: "public" }, console
  });
  context.window = context;
  vm.runInContext(load("store.js"), context);
  vm.runInContext(load("app.js"), context);
  vm.runInContext(load("plugins.js"), context);
  const Store = vm.runInContext("Store", context), App = vm.runInContext("App", context), Search = vm.runInContext("SearchPlugin", context);
  Store.state.artists = artists.map(item => ({ ...item }));
  Store.state.tracks = tracks.map(item => ({ ...item }));
  Store.state.albums = albums.map(item => ({ ...item }));
  App.navigate = view => { App.view = view; if (view === "search") Search.applyFilters(); };
  Search.init();
  return { Store, App, Search, get: element, types };
}

test("mixed search returns artists, albums and tracks and normalizes full-width queries", () => {
  const { Search, get } = setup();
  Search.setFilter({ q: "ＡＵＲＯＲＡ" });
  assert.match(get("searchArtistsGrid").innerHTML, /data-artist-id="a"/);
  assert.match(get("searchAlbumsGrid").innerHTML, /data-album-id="night"/);
  assert.match(get("searchGrid").innerHTML, /data-track-id="one"/);
  assert.doesNotMatch(get("searchGrid").innerHTML, /data-track-id="two"/);
  assert.equal(get("searchArtistGroup").classList.contains("hidden"), false);
  assert.equal(get("searchAlbumGroup").classList.contains("hidden"), false);
});

test("search tabs show matching categories and can browse all artists or albums without a query", () => {
  const { Search, get, types } = setup();
  types[3].click();
  assert.equal(Search.filters.type, "artists");
  assert.match(get("searchArtistsGrid").innerHTML, /data-artist-id="a"/);
  assert.match(get("searchArtistsGrid").innerHTML, /data-artist-id="b"/);
  assert.equal(get("searchAlbumGroup").classList.contains("hidden"), true);
  assert.equal(get("fGenre").disabled, true);
  types[2].click();
  assert.match(get("searchAlbumsGrid").innerHTML, /data-album-id="empty"/);
  assert.equal(get("searchArtistGroup").classList.contains("hidden"), true);
  Search.setFilter({ q: "Hidden phrase", type: "albums" });
  assert.match(get("searchAlbumsGrid").innerHTML, /data-album-id="empty"/);
  assert.doesNotMatch(get("searchAlbumsGrid").innerHTML, /data-album-id="night"/);
});

test("track filters stay exact and empty searches show explicit category feedback", () => {
  const { Search, get } = setup();
  Search.filterByAlbum("Night Drive", "a", "night");
  assert.match(get("searchGrid").innerHTML, /data-track-id="one"/);
  assert.doesNotMatch(get("searchGrid").innerHTML, /data-track-id="two"/);
  assert.equal(get("searchArtistGroup").classList.contains("hidden"), true);
  Search.setFilter({ q: "missing" });
  assert.match(get("searchGrid").innerHTML, /楽曲・アルバム・アーティストがありません/);
  Search.setFilter({ q: "missing", type: "artists" });
  assert.match(get("searchGrid").innerHTML, /アーティストがありません/);
});

test("typing a query updates all categories and reset restores track browsing", () => {
  const { get, types } = setup();
  get("fQuery").value = "Aurora";
  get("fQuery").listeners.input();
  assert.match(get("searchArtistsGrid").innerHTML, /data-artist-id="a"/);
  assert.match(get("searchAlbumsGrid").innerHTML, /data-album-id="night"/);
  types[3].click();
  get("fClear").click();
  assert.equal(get("fQuery").value, "");
  assert.equal(types[0]["aria-pressed"], "true");
  assert.equal(get("searchArtistGroup").classList.contains("hidden"), true);
  assert.match(get("searchGrid").innerHTML, /data-track-id="two"/);
});

test("recommendations use personal history and global popularity with no duplicate or Single albums", () => {
  const { Store } = setup();
  Store.state.genreCounts = { Rock: 5 };
  Store.state.myLibraryIds = ["one"];
  Store.state.tracks.push({ id: "single", title: "Single", artistId: "a", album: "Single", genre: "Rock" });
  assert.equal(Store.recommendedAlbums()[0].id, "night");
  assert.equal(Store.recommendedArtists()[0].id, "a");
  assert.equal(Store.recommendedAlbums().some(album => album.name === "Single" || album.id === "empty"), false);
  Store.state.genreCounts = {};
  Store.state.myLibraryIds = [];
  Store.state.tracks.find(track => track.id === "two").playCount = 99;
  assert.equal(Store.recommendedArtists()[0].id, "b");
  assert.equal(new Set(Store.recommendedArtists().map(artist => artist.id)).size, Store.recommendedArtists().length);
});

test("home renders separate clickable album and artist recommendations even without tracks", () => {
  const { Store, App, get } = setup();
  App.renderHome();
  assert.match(get("homeAlbumGrid").innerHTML, /data-action="album" data-album="Night Drive"/);
  assert.match(get("homeArtistGrid").innerHTML, /data-action="artist" data-artist-id="a"/);
  Store.state.tracks = [];
  App.renderHome();
  assert.match(get("homeAlbumGrid").innerHTML, /おすすめのアルバムはまだありません/);
  assert.match(get("homeArtistGrid").innerHTML, /data-artist-id="a"/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
