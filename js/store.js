const Store = {
  STORAGE_KEY: "ismusic_v3_data",
  LIB_KEY: "ismusic_v3_user_library",
  PLAY_KEY: "ismusic_v3_play_counts",
  LIB_SYNC_KEY: "ismusic_v3_library_sync",
  LEGACY_OWNER_KEY: "ismusic_v3_legacy_owner",
  catalogSavePending: null,
  catalogSaveResolve: null,
  catalogStorageFailed: false,
  legacyCatalog: null,
  state: {
    currentUser: null,
    artists: [],
    tracks: [],
    albums: [],
    myLibraryIds: [],
    myLibraryAddedAt: {},
    myLibraryAlbumIds: [],
    myLibraryAlbumAddedAt: {},
    playCounts: {},
    genreCounts: {},
    totalPlayCount: 0,
    currentTrackIndex: -1,
    parsedLyrics: [],
    objectUrls: {}
  },
  isOffline() { return typeof App !== "undefined" && Boolean(App.offlineMode); },
  isDownloaded(id) { return typeof StorageEngine !== "undefined" && Boolean(StorageEngine.savedIds?.has(id)); },
  availableTracks() { return this.isOffline() ? this.state.tracks.filter(track => this.isDownloaded(track.id)) : this.state.tracks; },
  availableArtists() {
    if (!this.isOffline()) return this.state.artists;
    const ids = new Set(this.availableTracks().map(track => track.artistId));
    return this.state.artists.filter(artist => ids.has(artist.id));
  },
  mergeDownloadedItem(current, saved) {
    if (!current) return saved;
    if (!saved) return current;
    const currentTime = Number(current.updatedAt) || 0, savedTime = Number(saved.updatedAt) || 0;
    const result = currentTime > savedTime ? { ...saved, ...current } : { ...current, ...saved };
    if (currentTime === savedTime) {
      for (const [key, value] of Object.entries(saved)) {
        if (current[key] === undefined || current[key] === null || current[key] === "" || (Array.isArray(current[key]) && !current[key].length)) result[key] = value;
      }
    }
    if (current.title === "ダウンロード済みの曲" && saved.title && saved.title !== current.title) result.title = saved.title;
    return result;
  },
  mergeDownloadedCatalog(records) {
    const tracks = new Map(this.state.tracks.map(track => [track.id, track]));
    const artists = new Map(this.state.artists.map(artist => [artist.id, artist]));
    const albums = new Map(this.state.albums.map(album => [album.id, album]));
    for (const record of records) {
      if (!record?.trackId) continue;
      const saved = record.track?.id === record.trackId ? record.track : null;
      const current = tracks.get(record.trackId);
      if (saved || !current) tracks.set(record.trackId, this.mergeDownloadedItem(current, saved || { id: record.trackId, title: "ダウンロード済みの曲", artistId: "" }));
      if (record.artist?.id) artists.set(record.artist.id, this.mergeDownloadedItem(artists.get(record.artist.id), record.artist));
      for (const album of record.albums || []) if (album?.id) albums.set(album.id, this.mergeDownloadedItem(albums.get(album.id), album));
    }
    this.state.tracks = [...tracks.values()];
    this.state.artists = [...artists.values()];
    this.state.albums = [...albums.values()];
  },
  load() {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY) || localStorage.getItem("ismusic_v2_data");
      if (saved) {
        this.legacyCatalog = JSON.parse(saved);
        this.applyCatalog(this.legacyCatalog);
      }
    } catch (e) { console.warn("load failed", e); }
  },
  applyCatalog(catalog) {
    if (!catalog) return;
    if (Array.isArray(catalog.artists)) this.state.artists = catalog.artists;
    if (Array.isArray(catalog.tracks)) this.state.tracks = this.uniqueTracks(catalog.tracks);
    if (Array.isArray(catalog.albums)) this.state.albums = catalog.albums;
  },
  catalogSnapshot() {
    return { artists: this.state.artists, tracks: this.state.tracks, albums: this.state.albums };
  },
  clearLegacyCatalog() {
    for (const key of [this.STORAGE_KEY, "ismusic_v2_data"]) {
      try { localStorage.removeItem(key); } catch (err) { console.warn("[ISMusic:storage] legacy catalog cleanup failed", err); }
    }
    this.legacyCatalog = null;
  },
  async loadCatalog() {
    if (typeof StorageEngine === "undefined" || typeof StorageEngine.getCatalog !== "function" || !StorageEngine.db) return;
    try {
      const saved = await StorageEngine.getCatalog();
      if (saved) this.applyCatalog(saved);
      if (this.legacyCatalog && !saved) await StorageEngine.saveCatalog(this.legacyCatalog);
      if (saved || this.legacyCatalog) this.clearLegacyCatalog();
    } catch (err) { console.warn("[ISMusic:storage] catalog restore failed", err); }
  },
  personalKey(key, uid = this.state.currentUser?.uid) { return uid ? `${key}_${uid}` : ""; },
  setUser(user) {
    const previous = this.state.currentUser?.uid;
    if (previous === user?.uid) return;
    if (previous) App.resetPlayback();
    this.state.currentUser = user || null;
    this.state.myLibraryIds = [];
    this.state.myLibraryAddedAt = {};
    this.state.myLibraryAlbumIds = [];
    this.state.myLibraryAlbumAddedAt = {};
    this.state.playCounts = {};
    this.state.genreCounts = {};
    this.state.totalPlayCount = 0;
    if (user) this.loadPersonal(user.uid);
    window.PlaylistPlugin?.init();
    window.Preferences?.loadUser(user?.uid);
  },
  claimLegacy(uid) {
    const owner = localStorage.getItem(this.LEGACY_OWNER_KEY);
    if (!owner) {
      localStorage.setItem(this.LEGACY_OWNER_KEY, uid);
      return true;
    }
    return owner === uid;
  },
  loadPersonal(uid) {
    try {
      const legacy = this.claimLegacy(uid);
      const libRaw = localStorage.getItem(this.personalKey(this.LIB_KEY, uid)) || (legacy && localStorage.getItem(this.LIB_KEY));
      if (libRaw) {
        const lib = JSON.parse(libRaw);
        this.state.myLibraryIds = Array.isArray(lib.ids) ? lib.ids : [];
        this.state.myLibraryAddedAt = lib.addedAt || {};
        this.state.myLibraryAlbumIds = Array.isArray(lib.albumIds) ? lib.albumIds : [];
        this.state.myLibraryAlbumAddedAt = lib.albumAddedAt || {};
      }
      const playRaw = localStorage.getItem(this.personalKey(this.PLAY_KEY, uid)) || (legacy && localStorage.getItem(this.PLAY_KEY));
      if (playRaw) {
        const p = JSON.parse(playRaw);
        this.state.playCounts = p.tracks || {};
        this.state.genreCounts = p.genres || {};
        this.state.totalPlayCount = p.total || 0;
      }
    } catch (e) { console.warn("personal data load failed", e); }
  },
  save() {
    if (typeof StorageEngine === "undefined" || typeof StorageEngine.saveCatalog !== "function" || !StorageEngine.db) return Promise.resolve(false);
    if (!this.catalogSavePending) {
      this.catalogSavePending = new Promise(resolve => { this.catalogSaveResolve = resolve; });
      Promise.resolve().then(() => this.flushCatalog());
    }
    return this.catalogSavePending;
  },
  async flushCatalog() {
    const resolve = this.catalogSaveResolve;
    this.catalogSavePending = null;
    this.catalogSaveResolve = null;
    try {
      await StorageEngine.saveCatalog(this.catalogSnapshot());
      this.catalogStorageFailed = false;
      if (this.legacyCatalog) this.clearLegacyCatalog();
      if (resolve) resolve(true);
      return true;
    } catch (err) {
      if (!this.catalogStorageFailed) {
        console.warn("[ISMusic:storage] catalog save failed", err);
        if (typeof Utils !== "undefined" && typeof Utils.toast === "function") Utils.toast("カタログを端末に保存できません。音源は維持されています。", { type: "error" });
      }
      this.catalogStorageFailed = true;
      if (resolve) resolve(false);
      return false;
    }
  },
  saveLibrary(sync = true) {
    try {
      const key = this.personalKey(this.LIB_KEY);
      if (!key) return;
      if (sync) {
        const previous = JSON.parse(localStorage.getItem(key) || "{}");
        const oldIds = Array.isArray(previous.ids) ? previous.ids : [];
        oldIds.filter(id => !this.state.myLibraryIds.includes(id)).forEach(id => this.queueLibraryChange("tracks", id, null));
        this.state.myLibraryIds.filter(id => !oldIds.includes(id)).forEach(id => this.queueLibraryChange("tracks", id, { addedAt: this.state.myLibraryAddedAt[id] || Date.now() }));
        const oldAlbums = Array.isArray(previous.albumIds) ? previous.albumIds : [];
        oldAlbums.filter(id => !this.state.myLibraryAlbumIds.includes(id)).forEach(id => this.queueLibraryChange("albums", id, null));
        this.state.myLibraryAlbumIds.filter(id => !oldAlbums.includes(id)).forEach(id => this.queueLibraryChange("albums", id, { addedAt: this.state.myLibraryAlbumAddedAt[id] || Date.now() }));
      }
      localStorage.setItem(key, JSON.stringify({
        ids: this.state.myLibraryIds,
        addedAt: this.state.myLibraryAddedAt,
        albumIds: this.state.myLibraryAlbumIds,
        albumAddedAt: this.state.myLibraryAlbumAddedAt
      }));
    } catch (e) { console.warn("library save failed", e); }
  },
  librarySyncKey(uid = this.state.currentUser?.uid) { return uid ? `${this.LIB_SYNC_KEY}_${uid}` : ""; },
  pendingLibrary(kind, uid = this.state.currentUser?.uid) {
    const key = this.librarySyncKey(uid);
    if (!key) return {};
    try { return JSON.parse(localStorage.getItem(key) || "{}")[kind] || {}; }
    catch (err) { console.warn("library sync load failed", err); return {}; }
  },
  queueLibraryChange(kind, id, value, uid = this.state.currentUser?.uid) {
    const key = this.librarySyncKey(uid);
    if (!key || window.FirebaseSyncPlugin?.auth?.currentUser?.uid !== uid) return;
    try {
      const data = JSON.parse(localStorage.getItem(key) || "{}");
      data[kind] = data[kind] || {};
      data[kind][id] = { value, token: Utils.uid("sync") };
      localStorage.setItem(key, JSON.stringify(data));
      window.FirebaseSyncPlugin?.flushLibraryChange(uid, kind, id);
    } catch (err) { console.warn("library sync save failed", err); Utils.toast("ライブラリの同期待機データを保存できません。", { type: "error" }); }
  },
  clearLibraryChange(kind, id, token, uid) {
    const key = this.librarySyncKey(uid);
    if (!key) return;
    try {
      const data = JSON.parse(localStorage.getItem(key) || "{}");
      if (data[kind]?.[id]?.token !== token) return;
      delete data[kind][id];
      localStorage.setItem(key, JSON.stringify(data));
    } catch (err) { console.warn("library sync cleanup failed", err); }
  },
  applyLibrarySnapshot(kind, items, uid) {
    if (this.state.currentUser?.uid !== uid) return;
    const values = new Map(items.map(item => [item.id, item]));
    for (const [id, change] of Object.entries(this.pendingLibrary(kind, uid))) {
      if (change.value === null) values.delete(id);
      else values.set(id, { ...change.value, id });
    }
    if (kind === "tracks") {
      this.state.myLibraryAddedAt = {};
      values.forEach((value, id) => { this.state.myLibraryAddedAt[id] = Number(value.addedAt) || Date.now(); });
      this.state.myLibraryIds = [...values.keys()].sort((a, b) => this.state.myLibraryAddedAt[b] - this.state.myLibraryAddedAt[a]);
      this.saveLibrary(false);
    } else if (kind === "albums") {
      this.state.myLibraryAlbumAddedAt = {};
      values.forEach((value, id) => { this.state.myLibraryAlbumAddedAt[id] = Number(value.addedAt) || Date.now(); });
      this.state.myLibraryAlbumIds = [...values.keys()].sort((a, b) => this.state.myLibraryAlbumAddedAt[b] - this.state.myLibraryAlbumAddedAt[a]);
      this.saveLibrary(false);
    } else {
      window.PlaylistPlugin?.applyCloudPlaylists([...values.values()]);
    }
    App.renderAll();
  },
  savePlays() {
    try {
      const key = this.personalKey(this.PLAY_KEY);
      if (!key) return;
      localStorage.setItem(key, JSON.stringify({
        tracks: this.state.playCounts,
        genres: this.state.genreCounts,
        total: this.state.totalPlayCount
      }));
    } catch (e) { console.warn("play history save failed", e); }
  },
  clearPersonal(uid = this.state.currentUser?.uid) {
    if (!uid) return;
    [this.LIB_KEY, this.PLAY_KEY, this.LIB_SYNC_KEY, window.PlaylistPlugin?.PLAYLIST_KEY].filter(Boolean)
      .forEach(key => localStorage.removeItem(this.personalKey(key, uid)));
    ["tracks", "albums", "playlists"].forEach(kind => localStorage.removeItem(`ismusic_v3_library_migrated_${uid}:${kind}`));
    if (localStorage.getItem(this.LEGACY_OWNER_KEY) === uid) {
      [this.LIB_KEY, this.PLAY_KEY, window.PlaylistPlugin?.PLAYLIST_KEY].filter(Boolean)
        .forEach(key => localStorage.removeItem(key));
      localStorage.removeItem(this.LEGACY_OWNER_KEY);
    }
    this.state.myLibraryIds = [];
    this.state.myLibraryAddedAt = {};
    this.state.myLibraryAlbumIds = [];
    this.state.myLibraryAlbumAddedAt = {};
    this.state.playCounts = {};
    this.state.genreCounts = {};
    this.state.totalPlayCount = 0;
    window.PlaylistPlugin?.reset();
    window.Preferences?.clearProfile(uid);
  },
  isInLibrary(trackId) {
    return this.state.myLibraryIds.includes(trackId);
  },
  albumLibraryKey(album) {
    if (!album) return "";
    return album.id || (album.artistId && album.name ? `legacy:${album.artistId}:${encodeURIComponent(album.name)}` : "");
  },
  isAlbumInLibrary(album) {
    const key = this.albumLibraryKey(album);
    return Boolean(key && this.state.myLibraryAlbumIds.includes(key));
  },
  toggleAlbumLibrary(album) {
    const key = this.albumLibraryKey(album);
    if (!key) return;
    if (this.isAlbumInLibrary(album)) {
      if (!Utils.confirmDanger("このアルバムをライブラリから削除しますか？", "収録曲のライブラリ登録やダウンロードは削除されません。")) return;
      this.state.myLibraryAlbumIds = this.state.myLibraryAlbumIds.filter(id => id !== key);
      delete this.state.myLibraryAlbumAddedAt[key];
      Utils.toast("アルバムをライブラリから削除しました");
    } else {
      this.state.myLibraryAlbumIds.unshift(key);
      this.state.myLibraryAlbumAddedAt[key] = Date.now();
      Utils.toast("アルバムをライブラリに登録しました");
    }
    this.saveLibrary();
    App.renderAll();
  },
  toggleLibrary(trackId) {
    if (this.isInLibrary(trackId)) {
      if (!Utils.confirmDanger("この曲をライブラリから削除しますか？", "ダウンロード済みの音源は削除されません。")) return;
      this.state.myLibraryIds = this.state.myLibraryIds.filter(id => id !== trackId);
      delete this.state.myLibraryAddedAt[trackId];
      Utils.toast("ライブラリから削除しました");
    } else {
      this.state.myLibraryIds.unshift(trackId);
      this.state.myLibraryAddedAt[trackId] = Date.now();
      Utils.toast("ライブラリに登録しました");
    }
    this.saveLibrary();
    App.renderAll();
  },
  recordPlay(track) {
    if (!track) return;
    this.state.playCounts[track.id] = (this.state.playCounts[track.id] || 0) + 1;
    this.state.totalPlayCount = (this.state.totalPlayCount || 0) + 1;
    if (track.genre) {
      const count = Object.prototype.hasOwnProperty.call(this.state.genreCounts, track.genre) ? this.state.genreCounts[track.genre] : 0;
      this.state.genreCounts = { ...this.state.genreCounts, [track.genre]: count + 1 };
    }
    this.savePlays();
  },
  getPersonalPlayCount(trackId) { return this.state.playCounts[trackId] || 0; },
  syncPersonalPlays(counts) {
    this.state.playCounts = { ...this.state.playCounts };
    for (const [trackId, count] of Object.entries(counts)) {
      this.state.playCounts[trackId] = Math.max(this.state.playCounts[trackId] || 0, count);
    }
    this.savePlays();
  },
  syncTotalPlays(count) {
    this.state.totalPlayCount = Math.max(this.state.totalPlayCount || 0, count);
    this.savePlays();
  },
  getPlayCount(track) {
    return track.playCount ?? this.state.playCounts[track.id] ?? 0;
  },
  getArtist(id) {
    return this.state.artists.find(a => a.id === id) || { name: "Unknown Artist", bio: "", photoUrl: "", ownerId: "" };
  },
  releaseDate(item, album = false) {
    if (!item) return null;
    const date = Utils.releaseDate(item.createdAt) || Utils.releaseDate(item.updatedAt);
    if (date || !album) return date;
    const dates = this.albumTrackList(item).map(track => this.releaseDate(track)).filter(Boolean).sort((a, b) => a - b);
    return dates[0] || null;
  },
  isSingle(track) {
    if (typeof track?.singleRelease === "boolean") return track.singleRelease;
    return Boolean(track);
  },
  trackLabel(track) {
    if (track?.singleRelease === false) return "アルバム収録";
    if (track?.singleRelease === true || track?.albumId || !track?.album || track.album === "Single") return "Single";
    if (track?.album && track.album !== "Single" && !track.albumId) return track.album;
    return "アルバム収録";
  },
  visibleTracks() { return this.availableTracks().filter(track => this.isOffline() || this.isSingle(track)); },
  trackAlbums(track) {
    if (!track) return [];
    return this.getAlbums(track.artistId).filter(album => album.id && this.trackInAlbum(track, album));
  },
  trackInAlbum(track, album) {
    if (!track || !album || track.artistId !== album.artistId) return false;
    if (album.id) {
      if (Array.isArray(album.trackIds)) return album.trackIds.includes(track.id);
      return track.albumId === album.id || (!track.albumId && track.album === album.name);
    }
    if (album.name === "Single") return track.singleRelease === true || (track.singleRelease !== false && !track.albumId && (!track.album || track.album === "Single"));
    return !track.albumId && track.album === album.name;
  },
  newReleases(type = "all") {
    const items = [];
    if (type !== "albums") {
      this.visibleTracks().forEach(track => items.push({ kind: "track", item: track, date: track.createdAt || track.updatedAt || 0 }));
    }
    if (type !== "singles") {
      this.getAlbums().filter(album => album.name !== "Single").forEach(album => {
        const date = album.createdAt || album.updatedAt || Math.max(0, ...this.albumTrackList(album).map(track => track.createdAt || track.updatedAt || 0));
        items.push({ kind: "album", item: album, date });
      });
    }
    return items.sort((a, b) => b.date - a.date);
  },
  recommendationScore(track) {
    return (this.getPersonalPlayCount(track.id) || 0) * 4
      + (this.state.genreCounts[track.genre] || 0) * 2
      + (this.isInLibrary(track.id) ? 5 : 0)
      + (Number(track.playCount) || 0);
  },
  rankedRecommendations(items, limit) {
    return Utils.shuffle(items).sort((a, b) => b.score - a.score || b.date - a.date || String(a.name || "").localeCompare(String(b.name || ""), "ja"))
      .slice(0, limit).map(item => item.value);
  },
  recommendedAlbums(limit = 6) {
    return this.rankedRecommendations(this.getAlbums().filter(album => album.name !== "Single" && album.count > 0).map(album => {
      const tracks = this.albumTrackList(album);
      const scores = tracks.map(track => this.recommendationScore(track));
      return { value: album, name: album.name, score: Math.max(...scores) + scores.reduce((total, score) => total + score, 0) * 0.15,
        date: Math.max(album.createdAt || 0, ...tracks.map(track => track.createdAt || 0)) };
    }), limit);
  },
  recommendedArtists(limit = 6) {
    return this.rankedRecommendations(this.availableArtists().map(artist => {
      const tracks = this.availableTracks().filter(track => track.artistId === artist.id);
      const scores = tracks.map(track => this.recommendationScore(track));
      return { value: artist, name: artist.name, score: (tracks.length ? 1 : 0) + Math.max(0, ...scores) + scores.reduce((total, score) => total + score, 0) * 0.15,
        date: Math.max(artist.createdAt || 0, ...tracks.map(track => track.createdAt || 0)) };
    }), limit);
  },
  getAlbums(artistId = "") {
    const albums = new Map();
    this.state.albums.filter(album => !artistId || album.artistId === artistId).forEach(album => {
      albums.set(`${album.artistId}:${album.id}`, { ...album, track: null });
    });
    this.availableTracks().filter(track => !artistId || track.artistId === artistId).forEach(track => {
      const name = track.album || "Single";
      if (name === "Single" && !this.isSingle(track)) return;
      if (name !== "Single" && track.singleRelease === true) {
        const singleKey = `${track.artistId}:legacy:Single`;
        if (!albums.has(singleKey)) albums.set(singleKey, { id: "", artistId: track.artistId, name: "Single", track, legacy: true });
      }
      if (name !== "Single" && (track.albumId || this.state.albums.some(album => album.artistId === track.artistId && album.name === name))) return;
      const key = `${track.artistId}:legacy:${name}`;
      if (!albums.has(key)) albums.set(key, { id: "", artistId: track.artistId, name, track, legacy: true });
    });
    return [...albums.values()].map(album => {
      const tracks = this.albumTrackList(album);
      return { ...album, track: tracks[0] || album.track || null, count: tracks.length };
    }).filter(album => !this.isOffline() || album.count || this.isAlbumInLibrary(album));
  },
  getAlbum(id, artistId = "", name = "") {
    const album = this.state.albums.find(album => album.id === id) || this.getAlbums(artistId).find(album => !album.id && album.name === name);
    return this.isOffline() && album && !this.albumTrackList(album).length && !this.isAlbumInLibrary(album) ? null : album;
  },
  albumTrackList(album) {
    if (!album) return [];
    const order = Array.isArray(album.trackIds) ? album.trackIds : [];
    const tracks = this.availableTracks().filter(track => this.trackInAlbum(track, album));
    return tracks
      .sort((a, b) => {
        const an = Number(album.trackNumbers?.[a.id] ?? (Array.isArray(album.trackIds) ? null : a.trackNumber)) || null;
        const bn = Number(album.trackNumbers?.[b.id] ?? (Array.isArray(album.trackIds) ? null : b.trackNumber)) || null;
        if (an && bn && an !== bn) return an - bn;
        if (an && !bn) return -1;
        if (!an && bn) return 1;
        const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
        if (ai !== -1 && bi !== -1 && ai !== bi) return ai - bi;
        return String(a.title || "").localeCompare(String(b.title || ""), "ja");
      });
  },
  albumTrackNumber(album, track) {
    const number = album?.trackNumbers?.[track.id] ?? (album && !Array.isArray(album.trackIds) && this.trackInAlbum(track, album) ? track.trackNumber : null);
    return Number(number) || null;
  },
  albumTracks(track) {
    if (!track) return [];
    if (track.singleRelease === true || !track.album || track.album === "Single") return [track];
    if (track.albumId) {
      const album = this.state.albums.find(item => item.id === track.albumId);
      if (album) return this.albumTrackList(album);
      return [track];
    }
    const album = track.album;
    const tracks = this.availableTracks().filter(t => !t.albumId && t.artistId === track.artistId && t.album === album);
    if (!tracks.some(t => t.id === track.id) && (!this.isOffline() || this.isDownloaded(track.id))) tracks.push(track);
    return tracks
      .sort((a, b) => {
        const an = Number(a.trackNumber) || null, bn = Number(b.trackNumber) || null;
        if (an && bn && an !== bn) return an - bn;
        if (an && !bn) return -1;
        if (!an && bn) return 1;
        return String(a.title || "").localeCompare(String(b.title || ""), "ja");
      });
  },
  uniqueTracks(tracks) {
    const unique = new Map();
    for (const track of tracks) {
      if (!track?.id) continue;
      const current = unique.get(track.id);
      if (!current) { unique.set(track.id, track); continue; }
      const preferred = (track.updatedAt || 0) > (current.updatedAt || 0) ? { ...current, ...track } : current;
      if (typeof current.playCount === "number" || typeof track.playCount === "number") {
        preferred.playCount = Math.max(current.playCount || 0, track.playCount || 0);
      }
      unique.set(track.id, preferred);
    }
    return [...unique.values()];
  },
  replaceTracks(tracks) {
    this.state.tracks = this.uniqueTracks(tracks).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    App.syncCurrentIndex();
  },
  upsertTrack(track) {
    if (!track?.id) return;
    const index = this.state.tracks.findIndex(item => item.id === track.id);
    if (index === -1) {
      this.state.tracks = this.uniqueTracks([track, ...this.state.tracks]);
    } else {
      const current = this.state.tracks[index];
      this.state.tracks[index] = { ...current, ...track };
      if (typeof current.playCount === "number") {
        this.state.tracks[index].playCount = Math.max(current.playCount, track.playCount || 0);
      }
      this.state.tracks = this.uniqueTracks(this.state.tracks);
    }
    App.syncCurrentIndex();
  }
};