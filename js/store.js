const Store = {
  STORAGE_KEY: "ismusic_v3_data",
  LIB_KEY: "ismusic_v3_user_library",
  PLAY_KEY: "ismusic_v3_play_counts",
  LEGACY_OWNER_KEY: "ismusic_v3_legacy_owner",
  state: {
    currentUser: null,
    artists: [],
    tracks: [],
    myLibraryIds: [],
    myLibraryAddedAt: {},
    playCounts: {},
    genreCounts: {},
    totalPlayCount: 0,
    currentTrackIndex: -1,
    parsedLyrics: [],
    objectUrls: {}
  },
  load() {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY) || localStorage.getItem("ismusic_v2_data");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.artists)) this.state.artists = parsed.artists;
        if (Array.isArray(parsed.tracks)) this.state.tracks = this.uniqueTracks(parsed.tracks);
      }
    } catch (e) { console.warn("load failed", e); }
  },
  personalKey(key, uid = this.state.currentUser?.uid) { return uid ? `${key}_${uid}` : ""; },
  setUser(user) {
    const previous = this.state.currentUser?.uid;
    if (previous === user?.uid) return;
    if (previous) App.resetPlayback();
    this.state.currentUser = user || null;
    this.state.myLibraryIds = [];
    this.state.myLibraryAddedAt = {};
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
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify({
        artists: this.state.artists,
        tracks: this.state.tracks
      }));
    } catch (e) { console.warn("save failed", e); }
  },
  saveLibrary() {
    try {
      const key = this.personalKey(this.LIB_KEY);
      if (!key) return;
      localStorage.setItem(key, JSON.stringify({
        ids: this.state.myLibraryIds,
        addedAt: this.state.myLibraryAddedAt
      }));
    } catch (e) { console.warn("library save failed", e); }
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
  clearPersonal() {
    const uid = this.state.currentUser?.uid;
    if (!uid) return;
    [this.LIB_KEY, this.PLAY_KEY, window.PlaylistPlugin?.PLAYLIST_KEY].filter(Boolean)
      .forEach(key => localStorage.removeItem(this.personalKey(key, uid)));
    if (localStorage.getItem(this.LEGACY_OWNER_KEY) === uid) {
      [this.LIB_KEY, this.PLAY_KEY, window.PlaylistPlugin?.PLAYLIST_KEY].filter(Boolean)
        .forEach(key => localStorage.removeItem(key));
    }
    this.state.myLibraryIds = [];
    this.state.myLibraryAddedAt = {};
    this.state.playCounts = {};
    this.state.genreCounts = {};
    this.state.totalPlayCount = 0;
    window.PlaylistPlugin?.reset();
    window.Preferences?.clearProfile();
  },
  isInLibrary(trackId) {
    return this.state.myLibraryIds.includes(trackId);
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
  albumTracks(track) {
    if (!track) return [];
    const album = track.album || "Single";
    if (album === "Single") return [track];
    const tracks = this.state.tracks.filter(t => t.artistId === track.artistId && (t.album || "Single") === album);
    if (!tracks.some(t => t.id === track.id)) tracks.push(track);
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