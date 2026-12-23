const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const dateUtils = vm.runInNewContext(`${load("utils.js")}; Utils;`, {});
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
    Utils: { esc: value => String(value ?? ""), shuffle: items => [...items], emptyState: title => title, fmtTime: value => String(value), toast: () => {}, releaseDate: dateUtils.releaseDate, releaseDateParts: dateUtils.releaseDateParts, releaseDateHtml: dateUtils.releaseDateHtml },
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

test("new releases combine singles and albums chronologically and filter each tab", () => {
  const { Store, App, get } = setup();
  Store.state.tracks = [
    { id: "single", title: "Single", artistId: "a", album: "Single", createdAt: 3 },
    { id: "album-only", title: "Album only", artistId: "a", album: "Single", singleRelease: false, createdAt: 9 }
  ];
  Store.state.albums = [{ id: "album", name: "Album", artistId: "a", trackIds: ["album-only"], createdAt: 5 }];
  assert.deepEqual(Array.from(Store.newReleases(), item => `${item.kind}:${item.item.id}`), ["album:album", "track:single"]);
  assert.deepEqual(Array.from(Store.newReleases("singles"), item => item.item.id), ["single"]);
  assert.deepEqual(Array.from(Store.newReleases("albums"), item => item.item.id), ["album"]);
  App.activeNewReleases = "albums";
  App.renderNewReleases();
  assert.match(get("newReleasesGrid").innerHTML, /data-action="album"/);
  assert.doesNotMatch(get("newReleasesGrid").innerHTML, /data-action="track"/);
});

test("home rows show at most ten and more opens the full ordered collection", () => {
  const { Store, App, get } = setup();
  Store.state.tracks = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, title: `Track ${index}`, artistId: "a", album: "Single", genre: "Rock", createdAt: index, playCount: index }));
  App.renderHome();
  const count = id => (get(id).innerHTML.match(/data-action="track" data-track-id=/g) || []).length;
  assert.equal(count("homeRecGrid"), 10);
  assert.equal(count("homePopularGrid"), 10);
  assert.equal(get("homeRecMore").classList.contains("hidden"), false);
  assert.equal(get("homePopularMore").classList.contains("hidden"), false);
  App.openHomeMore("recommended");
  App.renderHomeMore();
  assert.equal(get("homeMoreTitle").textContent, "あなたへのおすすめ");
  assert.equal(count("homeMoreGrid"), 12);
  Store.state.tracks = Store.state.tracks.slice(0, 10);
  App.renderHome();
  assert.equal(get("homeRecMore").classList.contains("hidden"), true);
  assert.equal(get("homePopularMore").classList.contains("hidden"), true);
});

test("album and artist home rows also expose more only above ten", () => {
  const { Store, App, get } = setup();
  Store.state.artists = Array.from({ length: 12 }, (_, index) => ({ id: `artist${index}`, name: `Artist ${index}` }));
  Store.state.tracks = Store.state.artists.map((artist, index) => ({ id: `track${index}`, title: `Track ${index}`, artistId: artist.id, album: "Single", createdAt: index }));
  Store.state.albums = Store.state.artists.map((artist, index) => ({ id: `album${index}`, name: `Album ${index}`, artistId: artist.id, trackIds: [`track${index}`] }));
  App.renderHome();
  assert.equal((get("homeAlbumGrid").innerHTML.match(/data-action="album"/g) || []).length, 10);
  assert.equal((get("homeArtistGrid").innerHTML.match(/data-action="artist"/g) || []).length, 10);
  assert.equal(get("homeAlbumMore").classList.contains("hidden"), false);
  assert.equal(get("homeArtistMore").classList.contains("hidden"), false);
  App.openHomeMore("albums");
  App.renderHomeMore();
  assert.equal((get("homeMoreGrid").innerHTML.match(/data-action="album"/g) || []).length, 12);
});

test("release dates use Japan time and albums show only their year on cards", () => {
  const { Store, App, get } = setup();
  const date = Date.UTC(2025, 0, 1, 15, 0);
  Store.state.albums[0].createdAt = date;
  Store.state.albums[0].updatedAt = Date.UTC(2026, 0, 1);
  const card = App.albumCardHtml(Store.state.albums[0]);
  assert.match(card, /<time datetime="2025-01-02">2025<\/time>/);
  assert.doesNotMatch(card, /2025年/);
  App.detailAlbum = { id: "night", artistId: "a", name: "Night Drive" };
  App.renderAlbumDetail();
  assert.match(get("albumReleaseDate").innerHTML, /公開日：<time datetime="2025-01-02">2025年1月2日<\/time>/);
  assert.equal(dateUtils.releaseDateHtml({ seconds: date / 1000 }), '<time datetime="2025-01-02">2025年1月2日</time>');
  assert.equal(dateUtils.releaseDateHtml("invalid"), "");
});

test("track details show their publication date and legacy albums use the earliest track date", () => {
  const { Store, App, get } = setup();
  const date = Date.UTC(2024, 4, 3);
  Store.state.tracks[0].createdAt = date;
  Store.state.tracks[0].updatedAt = Date.UTC(2026, 0, 1);
  App.detailTrackId = "one";
  App.renderTrackDetail();
  assert.match(get("trackReleaseDate").innerHTML, /公開日：<time datetime="2024-05-03">2024年5月3日<\/time>/);
  Store.state.tracks[0].createdAt = null;
  Store.state.tracks[0].updatedAt = null;
  App.renderTrackDetail();
  assert.equal(get("trackReleaseDate").innerHTML, "公開日：不明");
  const album = { id: "", artistId: "b", name: "Blue Album" };
  Store.state.tracks[1].createdAt = date;
  assert.equal(Store.releaseDate(album, true).getTime(), date);
});

test("album cards expose playback and disable it when there are no tracks", () => {
  const { Store, App } = setup();
  const card = App.albumCardHtml(Store.state.albums[0]);
  assert.match(card, /data-action="album-play" data-album-id="night"/);
  assert.match(card, /aria-label="Night Driveを再生"/);
  assert.doesNotMatch(card, /disabled/);
  assert.match(App.albumCardHtml(Store.state.albums[1]), /title="収録曲がありません" disabled/);
});

test("album playback queues ordered tracks and detail playback is disabled for empty albums", () => {
  const { Store, App, get } = setup();
  Store.state.tracks = [
    { id: "a-track", title: "A", artistId: "a" },
    { id: "b-track", title: "B", artistId: "a" },
    { id: "c-track", title: "C", artistId: "a" }
  ];
  Store.state.albums[0].trackIds = ["c-track", "a-track"];
  Store.state.albums[0].trackNumbers = { "a-track": 2, "c-track": 1 };
  const calls = [];
  App.playTrack = (index, options) => { calls.push({ index, options }); return "playing"; };
  assert.equal(App.playAlbum("night", "a", "Night Drive"), "playing");
  assert.deepEqual(Array.from(App.queue), ["c-track", "a-track"]);
  assert.equal(calls[0].index, 2);
  assert.equal(calls[0].options.keepQueue, true);
  App.detailAlbum = { id: "night", artistId: "a", name: "Night Drive" };
  App.playAlbumTrack("a-track");
  assert.equal(calls[1].index, 0);
  assert.deepEqual(Array.from(App.queue), ["c-track", "a-track"]);
  App.renderAlbumDetail();
  assert.equal(get("btnAlbumPlay").disabled, false);
  App.detailAlbum = { id: "empty", artistId: "b", name: "Empty Album" };
  App.renderAlbumDetail();
  assert.equal(get("btnAlbumPlay").disabled, true);
  assert.equal(App.playAlbum("empty", "b", "Empty Album"), undefined);
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="btnAlbumPlay" disabled/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
