const App = {
  audio: document.getElementById("audioEl"),
  activeLyricIndex: -1,
  prevView: "home",
  playerFocusReturn: null,
  activeLibCat: "recent",
  libraryGenre: null,
  libraryDetailOnly: false,
  activeNewReleases: "all",
  pickupTrackId: null,
  homeCollections: {},
  homeMoreKind: null,
  coverObjectUrls: {},
  currentTrackId: null,
  trackPlaying: false,
  playRequest: 0,
  queue: null,
  preview: false,
  playCounted: false,
  lyricsOpen: false,
  offlineMode: false,
  catalogReady: false,
  networkOnline: true,
  manualOffline: false,
  mobileCompact: false,
  mobileNavView: "home",
  mobileNavPreviousView: "home",
  mobileScrollTop: 0,
  mobileScrollDirection: 0,
  mobileScrollTravel: 0,
  mobileTapScrollHold: false,
  mobileScrollIdleTimer: null,
  mobileNavLayout: null,
  titleSyncFrame: null,
  trackPress: null,
  suppressedTrackClick: null,
  detailTrackId: null,
  detailDescriptionTrackId: null,
  detailDescriptionExpanded: false,
  detailPrevView: "home",
  detailArtistId: null,
  detailAlbum: null,
  artistPrevView: "library",
  albumPrevView: "library",
  durationRequests: new Map(),
  deviceSelection: new Set(),
  deviceTracks: [],
  hooks: { onInit: [], onTrackPlay: [], onRender: [] },

  async init() {
    Store.load();
    this.networkOnline = typeof navigator !== "undefined" && navigator.onLine !== false;
    this.syncOfflineUI();
    this.registerServiceWorker();
    window.Preferences?.init();
    const mobile = window.matchMedia(ISMusicConfig.mobileLayoutQuery);
    this.mobileNavLayout = mobile;
    const syncMobileLayout = () => { this.syncLyricsVisibility(mobile.matches); this.syncMobileNav(); };
    syncMobileLayout();
    if (mobile.addEventListener) mobile.addEventListener("change", syncMobileLayout);
    else mobile.addListener(syncMobileLayout);
    this.syncMiniPlayer();
    this.setVolume(window.Preferences?.volume ?? 0.8);
    const version = document.getElementById("appVersion");
    if (version) version.textContent = ISMusicConfig.appVersion;
    const audioHint = document.getElementById("audioUploadHint");
    if (audioHint) audioHint.textContent = `サーバーへ自動保管（${Utils.fmtBytes(ISMusicConfig.maxAudioUploadBytes).replace(".0 ", " ")}まで）`;
    const storageReady = StorageEngine.init().then(async () => {
      await Store.loadCatalog?.();
      StorageEngine.restoreCatalog?.();
      if (StorageEngine.savedIds?.size && this.offlineMode) document.getElementById("loginGate")?.classList.add("hidden");
      this.syncOfflineUI();
      this.renderAll();
    }).catch(err => {
      console.error("[ISMusic:storage] init failed", err);
      Utils.toast("端末の保存機能を初期化できません。再読み込みしてください。");
    });
    this.bindEvents();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => this.syncPlaybackTitles());
      ["miniTitleMarquee", "nowTitleMarquee"].forEach(id => {
        const element = document.getElementById(id);
        if (element) observer.observe(element);
      });
      this.titleResizeObserver = observer;
    }
    this.renderAll();
    await storageReady;
    this.hooks.onInit.forEach(fn => fn(this));
  },

  registerServiceWorker() {
    const worker = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
    if (!worker || !window.location?.protocol || window.location.protocol === "file:") return;
    let controlled = Boolean(worker.controller);
    if (worker.addEventListener) worker.addEventListener("controllerchange", () => {
      if (!worker.controller) return;
      if (!controlled) { controlled = true; return; }
      if (this.canReloadForUpdate()) window.location.reload();
      else Utils.toast("アプリの更新があります。再生・編集が終わったらページを再読み込みしてください。", { duration: 15000 });
    });
    worker.register("./sw.js", { updateViaCache: "none" }).catch(err => console.warn("[ISMusic:offline] service worker failed", err));
  },

  canReloadForUpdate() {
    const view = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)")?.id;
    return Boolean(this.audio?.paused) && !this.preview && !Utils.tasks.size &&
      !["view-uploadTrack", "view-editAlbum", "view-registerArtist", "view-account"].includes(view);
  },

  syncOfflineUI() {
    this.offlineMode = this.manualOffline || !this.networkOnline || !this.catalogReady;
    document.body?.classList.toggle("offline-mode", this.offlineMode);
    document.querySelectorAll("[data-offline-notice]").forEach(el => el.classList.toggle("hidden", !this.offlineMode));
    const offline = document.getElementById("btnGateOffline");
    if (offline) offline.classList.toggle("hidden", !StorageEngine.savedIds?.size);
    if (this.offlineMode) StorageEngine.restoreCatalog?.();
  },

  syncMobileNav() {
    const nav = document.getElementById("mobileNav");
    if (!nav) return;
    if (!this.mobileNavLayout?.matches && this.mobileCompact) this.mobileCompact = false;
    const compact = Boolean(this.mobileCompact && this.mobileNavLayout?.matches);
    document.body?.classList.toggle("mobile-compact", compact);
    const current = document.getElementById("mobileCurrentTab");
    const search = document.getElementById("mobileSearchTab");
    const selected = [...(nav.querySelectorAll?.(".nav-btn") || [])].find(button => button.dataset.view === this.compactNavTarget() && !button.classList.contains("hidden"));
    if (current) {
      const icon = selected?.querySelector?.("use")?.getAttribute("href") || "#icon-home";
      const label = selected?.querySelector?.("span")?.textContent || "ホーム";
      current.querySelector?.("use")?.setAttribute("href", icon);
      current.setAttribute("aria-label", `${label}・ナビゲーションを展開`);
      current.setAttribute("aria-expanded", String(!compact));
      current.inert = !compact;
    }
    if (search) {
      search.setAttribute("aria-expanded", String(!compact));
      search.inert = !compact;
    }
    (nav.querySelectorAll?.(".nav-btn") || []).forEach(button => { button.inert = compact; });
    const next = document.getElementById("miniNext");
    if (next) { next.inert = compact || !this.currentTrackId; next.tabIndex = compact || !this.currentTrackId ? -1 : 0; }
  },

  compactNavTarget() {
    return this.mobileNavView === "search" ? this.mobileNavPreviousView : this.mobileNavView;
  },

  setMobileCompact(compact, fromTap = false) {
    if (!this.mobileNavLayout?.matches) return;
    this.mobileCompact = compact;
    this.mobileScrollDirection = 0;
    this.mobileScrollTravel = 0;
    if (fromTap && !compact) {
      this.mobileTapScrollHold = true;
      if (typeof setTimeout === "function") {
        clearTimeout(this.mobileScrollIdleTimer);
        this.mobileScrollIdleTimer = setTimeout(() => this.endMobileScroll(), 180);
      }
    }
    this.syncMobileNav();
  },

  endMobileScroll(fromScrollEnd = false) {
    if (fromScrollEnd && this.mobileTapScrollHold) return;
    if (typeof clearTimeout === "function") clearTimeout(this.mobileScrollIdleTimer);
    this.mobileScrollIdleTimer = null;
    this.mobileTapScrollHold = false;
    this.mobileScrollDirection = 0;
    this.mobileScrollTravel = 0;
  },

  handleMobileScroll(top) {
    if (!this.mobileNavLayout?.matches || document.body.classList.contains("player-expanded")) return;
    if (typeof setTimeout === "function") {
      clearTimeout(this.mobileScrollIdleTimer);
      this.mobileScrollIdleTimer = setTimeout(() => this.endMobileScroll(), 180);
    }
    const delta = top - this.mobileScrollTop;
    this.mobileScrollTop = top;
    if (!delta) return;
    if (top <= 2) { this.setMobileCompact(false); return; }
    if (this.mobileTapScrollHold) return;
    const direction = delta > 0 ? 1 : -1;
    if (direction !== this.mobileScrollDirection) { this.mobileScrollDirection = direction; this.mobileScrollTravel = 0; }
    this.mobileScrollTravel += Math.abs(delta);
    if (direction > 0 && top <= 72) this.mobileScrollTravel = 0;
    if (direction > 0 && top > 72 && this.mobileScrollTravel >= 14 && !this.mobileCompact) this.setMobileCompact(true);
  },

  setCatalogReady(ready) {
    this.catalogReady = ready;
    this.syncOfflineUI();
    this.renderAll();
  },

  enterOfflineAccess() {
    this.manualOffline = true;
    this.syncOfflineUI();
    document.getElementById("loginGate")?.classList.add("hidden");
    this.renderAll();
  },

  retryConnection() {
    if (!this.networkOnline) { Utils.toast("ネットワーク接続を確認してください。"); return; }
    this.manualOffline = false;
    const plugin = window.FirebaseSyncPlugin;
    if (plugin?.auth?.currentUser) plugin.refreshCatalog();
    else {
      this.syncOfflineUI();
      document.getElementById("loginGate")?.classList.remove("hidden");
    }
  },

  setVolume(volume) {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1) return;
    this.audio.volume = volume;
    this.syncVolume();
  },

  syncVolume() {
    const volume = this.audio.volume;
    const desktop = document.getElementById("volBar");
    const mobile = document.getElementById("nowVol");
    const mini = document.getElementById("miniVol");
    if (desktop) desktop.value = volume;
    if (mobile) mobile.value = volume;
    if (mini) mini.value = volume;
    window.Preferences?.saveVolume(volume);
  },

  getCoverSrc(track) {
    if (!track) return "";
    if (this.coverObjectUrls[track.id]) return this.coverObjectUrls[track.id];
    if (track.coverUrl && (track.coverUrl.startsWith("data:") || track.coverUrl.startsWith("blob:") || (!this.offlineMode && ISMusicConfig.driveAccess === "public" && /^https?:\/\//i.test(track.coverUrl)))) {
      return track.coverUrl;
    }
    const albumCover = (Store.trackAlbums?.(track) || []).map(album => this.getAlbumCoverSrc(album)).find(Boolean);
    if (albumCover) return albumCover;
    if (!this.offlineMode && ISMusicConfig.driveAccess === "public" && typeof StorageEngine?.resolveCoverUrl === "function") {
      return StorageEngine.resolveCoverUrl(track);
    }
    return "";
  },

  getAlbumCoverSrc(album, track = null) {
    const url = album?.coverUrl || "";
    if (url && (url.startsWith("data:") || (!this.offlineMode && /^https?:\/\//i.test(url)) || url.startsWith("blob:"))) return url;
    return track ? this.getCoverSrc(track) : "";
  },

  coverImgHtml(track, fallbackText = "No Cover") {
    const src = this.getCoverSrc(track);
    if (src) return `<img src="${Utils.esc(src)}" alt="">`;
    if (fallbackText === "No Cover") return `<span class="cover-placeholder"><svg class="icon" aria-hidden="true"><use href="#icon-music"></use></svg><span>NO COVER</span></span>`;
    return fallbackText;
  },

  setPlayButton(playing) {
    this.trackPlaying = playing;
    document.body?.classList.toggle("track-playing", playing);
    ["btnPlay", "miniPlay", "nowPlay"].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-${playing ? "pause" : "play"}"></use></svg>`;
      btn.setAttribute("aria-label", playing ? "一時停止" : "再生");
    });
  },

  trackPlaybackHtml() {
    return `<span class="playback-indicator" aria-hidden="true"><i></i><i></i><i></i></span>`;
  },

  syncTrackPlayback() {
    document.body?.classList.toggle("track-playing", this.trackPlaying && Boolean(this.currentTrackId));
    document.querySelectorAll?.("[data-playback-track]")?.forEach(el => {
      const current = Boolean(this.currentTrackId && el.dataset.trackId === this.currentTrackId);
      el.classList.toggle("is-current-track", current);
      if (current) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    });
  },

  setLyricsVisible(open, { persist = true } = {}) {
    this.lyricsOpen = open;
    document.getElementById("view-nowPlaying")?.classList.toggle("lyrics-open", open);
    document.getElementById("lyricsContainer")?.classList.toggle("hidden", !open);
    const btn = document.getElementById("btnNowLyrics");
    if (btn) {
      btn.setAttribute("aria-expanded", String(open));
      btn.setAttribute("aria-label", open ? "歌詞を閉じる" : "歌詞を表示");
      btn.querySelector("span").textContent = open ? "歌詞を閉じる" : "歌詞を表示";
    }
    document.getElementById("btnLyrics")?.setAttribute("aria-expanded", String(open));
    if (persist) window.Preferences?.saveLyricsVisible(window.matchMedia(ISMusicConfig.mobileLayoutQuery).matches, open);
  },

  defaultLyricsVisible(mobile = window.matchMedia(ISMusicConfig.mobileLayoutQuery).matches) { return !mobile; },

  syncLyricsVisibility(mobile = window.matchMedia(ISMusicConfig.mobileLayoutQuery).matches) {
    const open = window.Preferences ? window.Preferences.readLyricsVisible(mobile, this.defaultLyricsVisible(mobile)) : this.defaultLyricsVisible(mobile);
    this.setLyricsVisible(open, { persist: false });
  },

  openLyrics() {
    this.navigate("nowPlaying");
    this.setLyricsVisible(true);
  },

  isLibraryDetailContext(current) {
    return current?.id === "view-library" || (this.libraryDetailOnly && ["view-trackDetail", "view-artistDetail", "view-albumDetail"].includes(current?.id));
  },

  openTrackDetail(id) {
    const track = Store.availableTracks().find(t => t.id === id);
    if (!track) return;
    const current = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)");
    this.libraryDetailOnly = this.isLibraryDetailContext(current);
    if (current && current.id !== "view-trackDetail") this.detailPrevView = current.id.replace("view-", "");
    this.detailTrackId = id;
    this.renderTrackDetail();
    this.navigate("trackDetail");
  },

  openArtist(id) {
    if (!Store.availableArtists().some(artist => artist.id === id)) return;
    const current = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)");
    this.libraryDetailOnly = this.isLibraryDetailContext(current);
    if (current && current.id !== "view-artistDetail") {
      this.artistPrevView = current.id === "view-albumDetail" && this.detailAlbum?.artistId === id ? "library" : current.id.replace("view-", "");
    }
    this.detailArtistId = id;
    this.navigate("artistDetail");
  },

  openAlbum(id = "", artistId = "", name = "") {
    const album = Store.getAlbum(id, artistId, name);
    if (!album) return;
    const current = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)");
    this.libraryDetailOnly = this.isLibraryDetailContext(current);
    if (current && current.id !== "view-albumDetail") this.albumPrevView = current.id.replace("view-", "");
    this.detailAlbum = { id: album.id, artistId: album.artistId, name: album.name };
    if (window.SearchPlugin) {
      SearchPlugin.filters = { ...SearchPlugin.filters, album: album.name, artistId: album.artistId, albumId: album.id || "", type: "tracks" };
    }
    this.navigate("albumDetail");
  },

  albumCardHtml(album, libraryOnly = false) {
    const tracks = Store.albumTrackList(album).filter(track => !libraryOnly || Store.isInLibrary(track.id));
    const track = libraryOnly ? tracks.find(track => track.id === album.track?.id) || tracks[0] : album.track || tracks[0];
    const cover = this.getAlbumCoverSrc(album, track);
    return `<div class="track-card" data-action="album" data-album="${Utils.esc(album.name)}" data-album-id="${Utils.esc(album.id || "")}" data-artist-id="${Utils.esc(album.artistId)}" role="button" tabindex="0">
      <div class="cover-wrap">${cover ? `<img src="${Utils.esc(cover)}" alt="">` : track ? this.coverImgHtml(track, "Album") : "Album"}</div>
      <div class="card-title">${Utils.esc(album.name)}</div><div class="card-meta">${Utils.esc(Store.getArtist(album.artistId).name)}</div>
    </div>`;
  },

  artistCardHtml(artist) {
    return `<div class="artist-card" data-action="artist" data-artist-id="${Utils.esc(artist.id)}" role="button" tabindex="0">
      <div class="cover-wrap">${artist.photoUrl ? `<img src="${Utils.esc(artist.photoUrl)}" alt="" onerror="this.parentElement.textContent='No Photo'">` : "No Photo"}</div>
      <div class="card-title" style="text-align:center;">${Utils.esc(artist.name)}</div>
    </div>`;
  },

  renderArtistDetail() {
    const artist = Store.state.artists.find(item => item.id === this.detailArtistId);
    if (!artist) return;
    const cover = document.getElementById("artistDetailCover");
    cover.innerHTML = artist.photoUrl ? `<img src="${Utils.esc(artist.photoUrl)}" alt="">` : "No Photo";
    document.getElementById("artistDetailName").textContent = artist.name;
    document.getElementById("artistDetailBio").textContent = artist.bio || "";
    const editable = Boolean(window.AuthzPlugin?.canEditArtist(artist));
    document.getElementById("btnArtistCreateAlbum").classList.toggle("hidden", !editable);
    document.getElementById("btnArtistEdit").classList.toggle("hidden", !editable);
    const albums = Store.getAlbums(artist.id).filter(album => !this.libraryDetailOnly || Store.isAlbumInLibrary(album));
    document.getElementById("artistDetailAlbums").innerHTML = albums.length ? albums.map(album => this.albumCardHtml(album, this.libraryDetailOnly && !Store.isAlbumInLibrary(album))).join("") : Utils.emptyState("アルバムはまだありません。", editable ? "アルバムを作成して楽曲をまとめられます。" : "公開されるとここに表示されます。");
    const tracks = Store.availableTracks().filter(track => track.artistId === artist.id && (this.libraryDetailOnly ? Store.isInLibrary(track.id) : editable || Store.isSingle(track) || this.offlineMode));
    document.getElementById("artistDetailTracks").innerHTML = tracks.length ? tracks.map(track => this.trackCardHtml(track, Store.state.tracks.indexOf(track))).join("") : Utils.emptyState("楽曲はまだありません。");
  },

  renderAlbumDetail() {
    const target = this.detailAlbum;
    if (!target) return;
    const album = Store.getAlbum(target.id, target.artistId, target.name);
    if (!album) return;
    const tracks = Store.albumTrackList(album).filter(track => !this.libraryDetailOnly || Store.isAlbumInLibrary(album) || Store.isInLibrary(track.id));
    const cover = document.getElementById("albumDetailCover");
    const coverUrl = this.getAlbumCoverSrc(album, tracks[0]);
    cover.innerHTML = coverUrl ? `<img src="${Utils.esc(coverUrl)}" alt="">` : tracks[0] ? this.coverImgHtml(tracks[0], "No Cover") : "No Cover";
    document.getElementById("albumDetailName").textContent = album.name;
    document.getElementById("albumDetailArtist").textContent = Store.getArtist(album.artistId).name;
    document.getElementById("albumDetailDescription").textContent = album.description || "";
    const editable = Boolean(window.AuthzPlugin?.canEditArtist(Store.getArtist(album.artistId)));
    const edit = document.getElementById("btnAlbumEdit");
    edit.classList.toggle("hidden", !editable || (!album.id && album.name === "Single"));
    edit.textContent = album.id ? "アルバムを編集" : "アルバムとして登録";
    document.getElementById("btnAlbumDelete").classList.toggle("hidden", !editable || !album.id);
    const play = document.getElementById("btnAlbumPlay");
    if (play) {
      play.disabled = !tracks.length;
      play.title = tracks.length ? "アルバムを再生" : "収録曲がありません";
      play.setAttribute("aria-label", tracks.length ? "アルバムを再生" : "収録曲がありません");
    }
    const library = document.getElementById("albumDetailLibrary");
    if (library) {
      const saved = Store.isAlbumInLibrary(album);
      library.disabled = !Store.albumLibraryKey(album);
      library.classList.toggle("selected", saved);
      library.setAttribute("aria-label", saved ? "ライブラリから削除" : "ライブラリに追加");
      library.title = saved ? "ライブラリから削除" : "ライブラリに追加";
      library.querySelector("use")?.setAttribute("href", saved ? "#icon-check" : "#icon-plus");
    }
    document.getElementById("albumDetailTracks").innerHTML = tracks.length ? tracks.map((track, index) => this.albumTrackHtml(track, index, album)).join("") : Utils.emptyState("収録曲はまだありません。");
    const date = Utils.releaseDateHtml(Store.releaseDate(album, true));
    document.getElementById("albumReleaseDate").innerHTML = date ? `公開日：${date}` : "公開日：不明";
  },

  albumTrackHtml(track, index, album = null) {
    return `<div class="album-track${this.currentTrackId === track.id ? " is-current-track" : ""}" data-action="album-track" data-playback-track data-track-id="${Utils.esc(track.id)}" data-track-menu title="長押しでメニューを表示" aria-keyshortcuts="Shift+F10" ${album ? 'data-album-context="true"' : ""} role="button" tabindex="0"${this.currentTrackId === track.id ? ' aria-current="true"' : ""}>
      <span class="album-track-number"><span>${(album ? Store.albumTrackNumber(album, track) : track.trackNumber) || index + 1}</span>${this.trackPlaybackHtml()}</span><strong>${Utils.esc(track.title || "楽曲")}</strong>
      <span class="album-track-duration">${Number.isFinite(track.duration) && track.duration > 0 ? Utils.fmtTime(track.duration) : "--:--"}</span>
      <button type="button" class="icon-btn" data-action="menu" data-track-id="${Utils.esc(track.id)}" aria-label="メニュー" title="メニュー">⋮</button>
    </div>`;
  },

  playAlbumTrack(id) {
    const target = this.detailAlbum;
    return target ? this.playAlbum(target.id, target.artistId, target.name, id) : this.playTrackById(id);
  },

  playAlbum(id = "", artistId = "", name = "", trackId = "") {
    const album = Store.getAlbum(id, artistId, name);
    if (!album) return Utils.toast("アルバムが見つかりません。", { type: "error" });
    const current = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)");
    const libraryOnly = this.isLibraryDetailContext(current);
    const ids = Store.albumTrackList(album).filter(track => !libraryOnly || Store.isAlbumInLibrary(album) || Store.isInLibrary(track.id)).map(track => track.id);
    if (!ids.length) return Utils.toast("このアルバムには再生できる楽曲がありません。");
    const selected = trackId || ids[0];
    const index = Store.state.tracks.findIndex(track => track.id === selected);
    if (index === -1 || !ids.includes(selected)) return Utils.toast("このアルバムの楽曲が見つかりません。", { type: "error" });
    this.queue = ids;
    return this.playTrack(index, { keepQueue: true });
  },

  renderTrackDetail() {
    const track = Store.state.tracks.find(t => t.id === this.detailTrackId);
    if (!track) return;
    if (this.offlineMode && !StorageEngine.savedIds?.has(track.id)) {
      if (document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)")?.id === "view-trackDetail") this.navigate("home");
      return;
    }
    const artist = Store.getArtist(track.artistId);
    document.getElementById("detailCover").innerHTML = this.coverImgHtml(track);
    document.getElementById("detailTitle").textContent = track.title || "楽曲";
    document.getElementById("detailArtist").textContent = artist.name;
    document.getElementById("detailDesc").textContent = track.description || "";
    if (this.detailDescriptionTrackId !== track.id) {
      this.detailDescriptionTrackId = track.id;
      this.detailDescriptionExpanded = false;
    }
    this.scheduleDetailDescription();
    document.getElementById("detailBadges").innerHTML = [Store.trackLabel(track), track.genre, track.bpm ? `${track.bpm} BPM` : "", `再生 ${Store.getPlayCount(track)}回`]
      .filter(Boolean).map(value => `<span class="badge">${Utils.esc(value)}</span>`).join("");
    const albums = Store.trackAlbums(track);
    const albumLinks = document.getElementById("detailAlbums");
    if (albumLinks) {
      albumLinks.innerHTML = albums.map(album => `<button type="button" class="btn btn-sm btn-ghost" data-action="album" data-album-id="${Utils.esc(album.id)}" data-artist-id="${Utils.esc(album.artistId)}" data-album="${Utils.esc(album.name)}">${Utils.esc(album.name)}</button>`).join("");
      albumLinks.classList.toggle("hidden", !albums.length);
    }
    const library = document.getElementById("detailLibrary");
    const inLibrary = Store.isInLibrary(track.id);
    library.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-${inLibrary ? "check" : "plus"}"></use></svg>`;
    library.setAttribute("aria-label", inLibrary ? "ライブラリから削除" : "ライブラリに追加");
    library.title = inLibrary ? "ライブラリから削除" : "ライブラリに追加";
    library.classList.toggle("selected", inLibrary);
    const download = document.getElementById("detailDownload");
    const saved = StorageEngine.savedIds.has(track.id);
    download.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-${saved ? "trash" : "download"}"></use></svg>`;
    download.setAttribute("aria-label", saved ? "ダウンロードを削除" : "ダウンロード");
    download.title = saved ? "ダウンロードを削除" : "ダウンロード";
    const rows = Store.albumTracks(track).filter(item => !this.libraryDetailOnly || Store.isInLibrary(item.id));
    document.getElementById("detailTracks").innerHTML = rows.map((item, index) => this.albumTrackHtml(item, index)).join("");
    document.getElementById("detailTracks").classList.toggle("empty", !rows.length);
    const date = Utils.releaseDateHtml(Store.releaseDate(track));
    document.getElementById("trackReleaseDate").innerHTML = date ? `公開日：${date}` : "公開日：不明";
  },

  syncDetailDescription() {
    const desc = document.getElementById("detailDesc"), button = document.getElementById("detailDescToggle");
    if (!desc || !button) return;
    const mobile = typeof window.matchMedia === "function" && window.matchMedia(ISMusicConfig.mobileLayoutQuery).matches;
    const overflow = mobile && typeof getComputedStyle === "function" && Boolean(desc.textContent.trim()) && (desc.scrollHeight > (parseFloat(getComputedStyle(desc).lineHeight) || 0) * 3 + 2);
    button.classList.toggle("hidden", !overflow);
    desc.classList.toggle("expanded", this.detailDescriptionExpanded);
    button.textContent = this.detailDescriptionExpanded ? "閉じる" : "もっと見る";
    button.setAttribute("aria-expanded", String(this.detailDescriptionExpanded));
  },

  scheduleDetailDescription() {
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(() => this.syncDetailDescription());
    else this.syncDetailDescription();
  },

  hydrateTrackDurations(track) {
    for (const item of Store.albumTracks(track)) {
      if ((Number.isFinite(item.duration) && item.duration > 0) || this.durationRequests.has(item.id)) continue;
      const source = StorageEngine.resolveSourceUrl(item);
      const publicSource = ISMusicConfig.driveAccess === "public" && typeof source === "string" && /^(https?:|blob:|data:)/i.test(source) ? source : "";
      if (!StorageEngine.savedIds.has(item.id) && (this.offlineMode || !publicSource)) continue;
      const pending = (async () => {
        try {
          const cached = await StorageEngine.getAudioBlob(item.id);
          const audio = cached || (!this.offlineMode && publicSource);
          if (!audio) return;
          const duration = await Utils.audioDuration(audio);
          if (!Number.isFinite(duration) || duration <= 0) return;
          const current = Store.state.tracks.find(t => t.id === item.id);
          if (!current) return;
          current.duration = duration;
          Store.save();
          if (this.detailTrackId) this.renderTrackDetail();
        } catch (err) { console.warn("[ISMusic:duration] metadata failed", item.id, err); }
      })();
      this.durationRequests.set(item.id, pending);
    }
  },

  updateMediaSession(track = Store.state.tracks.find(t => t.id === this.currentTrackId)) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    if (!track) { navigator.mediaSession.metadata = null; return; }
    const artist = Store.getArtist(track.artistId);
    const cover = this.getCoverSrc(track);
    const artwork = cover || location.protocol !== "file:" ? [{ src: new URL(cover || "assets/app-icon-touch.png", location.href).href }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({ title: track.title || "楽曲", artist: artist.name || "", album: Store.trackLabel(track), artwork });
  },

  updateMediaPosition() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState || !Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    try { navigator.mediaSession.setPositionState({ duration: this.audio.duration, playbackRate: this.audio.playbackRate || 1, position: Math.max(0, Math.min(this.audio.currentTime || 0, this.audio.duration)) }); }
    catch (err) { if (err.name !== "NotSupportedError") console.warn("[ISMusic:media] position failed", err); }
  },

  closeNowPlaying(target) {
    const sheet = document.getElementById("view-nowPlaying");
    document.body.classList.remove("player-expanded");
    if (sheet?.contains?.(document.activeElement)) {
      const returnTo = this.playerFocusReturn;
      const fallback = document.getElementById("miniPlayer");
      if (returnTo?.isConnected !== false && typeof returnTo?.focus === "function" && returnTo !== sheet) returnTo.focus({ preventScroll: true });
      else fallback?.focus?.({ preventScroll: true });
    }
    if (sheet) {
      sheet.inert = true;
      sheet.setAttribute("aria-hidden", "true");
      sheet.style.removeProperty("--sheet-drag");
    }
    clearTimeout(this.sheetCloseTimer);
    this.sheetCloseTimer = setTimeout(() => {
      if (document.body.classList.contains("player-expanded")) return;
      sheet?.classList.add("hidden");
      document.getElementById("nowPlayingBackdrop")?.classList.add("hidden");
      if (target) this.navigate(target);
    }, 320);
  },

  async removeDownload(trackId) {
    const track = Store.state.tracks.find(t => t.id === trackId);
    if (Utils.tasks.has(`remove:${trackId}`)) return;
    if (!Utils.confirmDanger(`「${track?.title || "この曲"}」のダウンロードを削除しますか？`, "端末の保存データのみ削除します。サーバーの楽曲は削除されません。")) return;
    Utils.startTask(`remove:${trackId}`, `「${track?.title || "楽曲"}」のダウンロードを削除中...`);
    try { await StorageEngine.removeTrackCache(trackId); Utils.finishTask(`remove:${trackId}`, "端末のダウンロードを削除しました"); }
    catch (err) { Utils.finishTask(`remove:${trackId}`, `削除できません: ${err.message}`, true); }
  },

  async renderDeviceManager() {
    const list = document.getElementById("deviceTrackList");
    if (!list) return;
    try {
      const metas = await StorageEngine.idbAll("meta");
      this.deviceTracks = metas.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      this.deviceSelection = new Set([...this.deviceSelection].filter(id => this.deviceTracks.some(item => item.trackId === id)));
      list.innerHTML = this.deviceTracks.length ? this.deviceTracks.map(item => {
        const track = Store.state.tracks.find(t => t.id === item.trackId);
        const artist = track ? Store.getArtist(track.artistId).name : "端末に保存済み";
        return `<label class="device-track"><input type="checkbox" data-device-track="${Utils.esc(item.trackId)}" ${this.deviceSelection.has(item.trackId) ? "checked" : ""}><span><strong>${Utils.esc(track?.title || "不明な楽曲")}</strong><small>${Utils.esc(artist)} · ${Utils.fmtBytes(item.size || 0)}</small></span></label>`;
      }).join("") : Utils.emptyState("端末に保存された楽曲はありません。", "ダウンロードした楽曲をここで整理できます。");
      this.updateDeviceActions();
    } catch (err) { Utils.toast(`端末の楽曲一覧を取得できません: ${err.message}`, { type: "error" }); }
  },

  updateDeviceActions() {
    const count = this.deviceSelection.size;
    const all = document.getElementById("deviceSelectAll");
    if (all) { all.disabled = !this.deviceTracks.length; all.checked = count > 0 && count === this.deviceTracks.length; all.indeterminate = count > 0 && count < this.deviceTracks.length; }
    const label = document.getElementById("deviceSelectionCount");
    if (label) label.textContent = `${count}曲を選択`;
    ["devicePlay", "deviceLibraryAdd", "deviceLibraryRemove", "deviceDelete"].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !count;
    });
  },

  async manageDevice(action) {
    const ids = [...this.deviceSelection];
    if (!ids.length) return;
    if (Utils.tasks.has("device-bulk")) return;
    const known = ids.filter(id => Store.state.tracks.some(t => t.id === id));
    if (action === "play") {
      if (!known.length) return Utils.toast("再生できる楽曲がありません。");
      this.queue = known;
      const index = Store.state.tracks.findIndex(t => t.id === known[0]);
      if (index !== -1) this.playTrack(index, { keepQueue: true });
      return;
    }
    if (action === "delete" && !Utils.confirmDanger(`選択した${ids.length}曲のダウンロードを削除しますか？`, "端末の保存データのみ削除します。サーバーの楽曲は削除されません。")) return;
    if (action === "library-remove" && !Utils.confirmDanger(`選択した${known.length}曲をライブラリから削除しますか？`, "端末のダウンロードは削除されません。")) return;
    if (action !== "delete" && !known.length) return Utils.toast("操作できる楽曲がありません。");
    Utils.startTask("device-bulk", action === "delete" ? "端末の楽曲を削除中..." : "ライブラリを更新中...");
    try {
      if (action === "delete") {
        let done = 0;
        for (const id of ids) {
          await StorageEngine.removeTrackCache(id);
          Utils.updateTask("device-bulk", `端末の楽曲を削除中... ${++done}/${ids.length}`);
        }
        this.deviceSelection.clear();
        Utils.finishTask("device-bulk", `${ids.length}曲のダウンロードを削除しました`);
      } else {
        for (const id of known) {
          if (action === "library-add" && !Store.isInLibrary(id)) {
            Store.state.myLibraryIds.unshift(id);
            Store.state.myLibraryAddedAt[id] = Date.now();
          }
          if (action === "library-remove") {
            Store.state.myLibraryIds = Store.state.myLibraryIds.filter(item => item !== id);
            delete Store.state.myLibraryAddedAt[id];
          }
        }
        Store.saveLibrary();
        this.renderAll();
        Utils.finishTask("device-bulk", `${known.length}曲をライブラリ${action === "library-add" ? "に追加" : "から削除"}しました`);
      }
      await this.renderDeviceManager();
    } catch (err) { Utils.finishTask("device-bulk", `操作に失敗しました: ${err.message || err}`, true); }
  },

  async hydrateCoverUrls(tracks = Store.state.tracks) {
    if (!Array.isArray(tracks) || typeof StorageEngine?.getCoverBlob !== "function") return;
    let changed = false;
    for (const t of tracks) {
      if (!t?.id || this.coverObjectUrls[t.id]) continue;
      if (this.offlineMode && !StorageEngine.savedIds?.has(t.id)) continue;
      const blob = await StorageEngine.getCoverBlob(t.id).catch(() => null);
      if (blob) {
        this.coverObjectUrls[t.id] = URL.createObjectURL(blob);
        changed = true;
      } else if (!this.offlineMode && StorageEngine.savedIds?.has(t.id) && StorageEngine.resolveCoverUrl(t)) {
        StorageEngine.cacheCoverOptional(t);
      }
    }
    if (changed) {
      this.renderHome();
      if (this.homeMoreKind) this.renderHomeMore();
      this.renderNewReleases();
      this.renderLibraryContent();
      if (this.detailTrackId) this.renderTrackDetail();
      if (this.detailArtistId) this.renderArtistDetail();
      if (this.detailAlbum) this.renderAlbumDetail();
      const cur = Store.state.tracks[Store.state.currentTrackIndex];
      if (cur) this.syncPlayerCover(cur);
    }
  },

  syncPlayerCover(track) {
    const thumb = document.getElementById("pThumb");
    const nowCover = document.getElementById("nowCover");
    if (thumb) thumb.innerHTML = this.coverImgHtml(track, "—");
    if (nowCover) nowCover.innerHTML = this.coverImgHtml(track, "No Cover");
    const mini = document.getElementById("miniThumb");
    if (mini) mini.innerHTML = this.coverImgHtml(track, "—");
    if (track) { this.updateMediaSession(track); window.Preferences?.updateCover(track); }
    else if (window.Preferences) { Preferences.coverColor = null; Preferences.applyCoverColor(); }
  },

  trackPressCard(target) { return target?.closest?.("[data-track-menu]") || null; },

  startTrackPress(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target?.closest?.("button, input, select, textarea, a")) return;
    const card = this.trackPressCard(e.target);
    if (!card) return;
    this.cancelTrackPress();
    const press = { card, pointerId: e.pointerId, x: e.clientX, y: e.clientY, opened: false, timer: null };
    this.trackPress = press;
    press.timer = setTimeout(() => {
      if (this.trackPress !== press) return;
      press.opened = true;
      this.openTrackMenu(e, card);
    }, 500);
  },

  moveTrackPress(e) {
    const press = this.trackPress;
    if (press && (e.pointerId === undefined || e.pointerId === press.pointerId) &&
        (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10)) this.cancelTrackPress();
  },

  endTrackPress(e) {
    const press = this.trackPress;
    if (!press || (e.pointerId !== undefined && e.pointerId !== press.pointerId)) return;
    if (press.opened) this.suppressedTrackClick = { card: press.card, until: Date.now() + 500 };
    this.cancelTrackPress();
  },

  cancelTrackPress() {
    if (this.trackPress?.timer) clearTimeout(this.trackPress.timer);
    this.trackPress = null;
  },

  openTrackMenu(e, card) {
    if (!card?.dataset.trackId) return;
    TrackMenu.open(e, card.dataset.trackId, card);
  },

  bindEvents() {
    const main = document.getElementById("mainView");
    window.addEventListener?.("resize", () => { this.schedulePlaybackTitles(); this.scheduleDetailDescription(); });
    main.addEventListener("scroll", () => this.handleMobileScroll(main.scrollTop), { passive: true });
    main.addEventListener("scrollend", () => this.endMobileScroll(true));
    main.addEventListener("pointerdown", e => this.startTrackPress(e), { passive: true });
    main.addEventListener("pointermove", e => this.moveTrackPress(e), { passive: true });
    main.addEventListener("pointerup", e => this.endTrackPress(e));
    main.addEventListener("pointercancel", () => this.cancelTrackPress());
    main.addEventListener("pointerleave", e => this.moveTrackPress(e), { passive: true });
    main.addEventListener("selectstart", e => { if (this.trackPressCard(e.target)) e.preventDefault(); });
    main.addEventListener("contextmenu", e => {
      if (e.target?.closest?.("button, input, select, textarea, a")) return;
      const card = this.trackPressCard(e.target);
      if (!card) return;
      e.preventDefault();
      if (this.trackPress?.card === card && this.trackPress.opened) return;
      if (this.trackPress?.card === card || e.pointerType === "touch") this.suppressedTrackClick = { card, until: Date.now() + 500 };
      this.cancelTrackPress();
      this.openTrackMenu(e, card);
    });
    main.addEventListener("click", e => {
      const suppressed = this.suppressedTrackClick;
      if (!suppressed) return;
      if (Date.now() > suppressed.until) { this.suppressedTrackClick = null; return; }
      if (this.trackPressCard(e.target) !== suppressed.card) return;
      e.preventDefault();
      e.stopPropagation();
      this.suppressedTrackClick = null;
    }, true);
    document.getElementById("mobileCurrentTab")?.addEventListener("click", () => {
      this.setMobileCompact(false, true);
      const target = this.compactNavTarget();
      if (target !== document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)")?.id.replace("view-", "")) this.navigate(target);
      [...(document.getElementById("mobileNav")?.querySelectorAll(".nav-btn") || [])].find(button => button.dataset.view === target)?.focus();
    });
    document.getElementById("mobileSearchTab")?.addEventListener("click", () => {
      this.setMobileCompact(false, true);
      this.navigate("search");
      [...(document.getElementById("mobileNav")?.querySelectorAll(".nav-btn") || [])].find(button => button.dataset.view === "search")?.focus();
    });
    window.addEventListener?.("offline", () => {
      this.networkOnline = false;
      this.syncOfflineUI();
      this.renderAll();
    });
    window.addEventListener?.("online", () => {
      this.networkOnline = true;
      if (window.FirebaseSyncPlugin?.auth?.currentUser) window.FirebaseSyncPlugin.refreshCatalog();
      else this.syncOfflineUI();
    });
    document.getElementById("btnGateOffline")?.addEventListener("click", () => this.enterOfflineAccess());
    document.addEventListener("keydown", e => {
      const gate = document.getElementById("loginGate");
      if (e.key === "Tab" && gate && !gate.classList.contains("hidden")) {
        const buttons = [...gate.querySelectorAll("button:not(:disabled)")];
        const index = buttons.indexOf(document.activeElement);
        if (index === -1 || (e.shiftKey && index === 0) || (!e.shiftKey && index === buttons.length - 1)) {
          e.preventDefault();
          buttons[e.shiftKey ? buttons.length - 1 : 0]?.focus();
        }
      }
    });
    document.getElementById("mainView").addEventListener("click", (e) => {
      const el = e.target.closest("[data-action]");
      if (!el) return;
      const action = el.dataset.action;
      if (action === "navigate") this.navigate(el.dataset.view);
      if (action === "track") this.openTrackDetail(el.dataset.trackId);
      if (action === "menu") { e.stopPropagation(); TrackMenu.open(e, el.dataset.trackId, el); }
      if (action === "library") { e.stopPropagation(); Store.toggleLibrary(el.dataset.trackId); }
      if (action === "download") { e.stopPropagation(); this.saveTrackOnly(el.dataset.trackId); }
      if (action === "remove-cache") { e.stopPropagation(); this.removeDownload(el.dataset.trackId); }
      if (action === "album-track") {
        if (el.dataset.albumContext) this.playAlbumTrack(el.dataset.trackId);
        else this.playTrackById(el.dataset.trackId);
      }
      if (action === "artist") this.openArtist(el.dataset.artistId);
      if (action === "album") this.openAlbum(el.dataset.albumId, el.dataset.artistId, el.dataset.album);
      if (action === "library-genre") { this.libraryGenre = el.dataset.genre; this.renderLibraryContent(); }
      if (action === "library-genres") { this.libraryGenre = null; this.renderLibraryContent(); }
      if (action === "offline-retry") this.retryConnection();
      if (action === "album-create") AlbumPlugin.openCreate(el.dataset.artistId);
      if (action === "home-more") this.openHomeMore(el.dataset.homeKind);
      if (action === "lyric") this.seekToLyric(Number(el.dataset.index));
      if (action === "playlist-play") window.PlaylistPlugin?.play(el.dataset.playlistId);
      if (action === "playlist-delete") window.PlaylistPlugin?.del(el.dataset.playlistId);
      if (action === "stamp-line") {
        window.EditAndStampPlugin?.selectStampLine(Number(el.dataset.index));
      }
      if (action === "approve") window.FirebaseSyncPlugin?.approveRequest(el.dataset.requestId);
      if (action === "reject") window.FirebaseSyncPlugin?.rejectRequest(el.dataset.requestId);
    });
    document.getElementById("mainView").addEventListener("keydown", (e) => {
      const card = this.trackPressCard(e.target);
      if (card && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
        e.preventDefault();
        this.openTrackMenu(e, card);
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-action][tabindex]")) {
        e.preventDefault(); e.target.click();
      }
    });
    document.querySelectorAll("#sidebarNav .nav-btn, #mobileNav .nav-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const view = btn.dataset.view;
        if (view === "registerArtist") window.EditAndStampPlugin?.openMyArtistOrRequest().catch(err => alert(err.message));
        else if (view === "approvals") {
          window.FirebaseSyncPlugin?.renderRequests();
          this.navigate(view);
        } else {
          if (view === "uploadTrack") window.EditAndStampPlugin?.resetTrackForm();
          this.navigate(view);
        }
      });
    });

    document.querySelectorAll("#libCategoryBar .lib-cat-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        this.activeLibCat = btn.dataset.cat;
        this.libraryGenre = null;
        document.querySelectorAll("#libCategoryBar .lib-cat-btn").forEach(b => b.classList.toggle("active", b === btn));
        this.renderLibraryContent();
      });
    });
    document.querySelectorAll("[data-new-release-type]").forEach(btn => {
      btn.addEventListener("click", () => {
        this.activeNewReleases = btn.dataset.newReleaseType;
        this.renderNewReleases();
      });
    });

    document.getElementById("newPickupOpen")?.addEventListener("click", () => { if (this.pickupTrackId) this.openTrackDetail(this.pickupTrackId); });
    document.getElementById("newPickupShuffle")?.addEventListener("click", () => this.renderNewPickup(true));
    document.getElementById("btnShuffleRec")?.addEventListener("click", () => this.renderHome());
    document.getElementById("btnPlay").addEventListener("click", () => this.togglePlay());
    document.getElementById("btnPrev").addEventListener("click", () => this.stepTrack(-1));
    document.getElementById("btnNext").addEventListener("click", () => this.stepTrack(1));
    document.getElementById("nowPrev")?.addEventListener("click", () => this.stepTrack(-1));
    document.getElementById("nowNext")?.addEventListener("click", () => this.stepTrack(1));
    document.getElementById("nowPlay")?.addEventListener("click", () => this.togglePlay());
    document.getElementById("btnClosePlayer")?.addEventListener("click", () => this.closeNowPlaying());
    document.getElementById("nowPlayingHandle")?.addEventListener("click", () => this.closeNowPlaying());
    document.getElementById("nowPlayingBackdrop")?.addEventListener("click", () => this.closeNowPlaying());
    document.getElementById("btnCloseTrackDetail")?.addEventListener("click", () => this.navigate(this.detailPrevView || "home"));
    document.getElementById("detailArtist")?.addEventListener("click", () => {
      const track = Store.state.tracks.find(item => item.id === this.detailTrackId);
      if (track) this.openArtist(track.artistId);
    });
    document.getElementById("btnCloseArtistDetail")?.addEventListener("click", () => this.navigate(this.artistPrevView || "library"));
    document.getElementById("btnCloseAlbumDetail")?.addEventListener("click", () => this.navigate(this.albumPrevView || "library"));
    document.getElementById("btnArtistCreateAlbum")?.addEventListener("click", () => AlbumPlugin.openCreate(this.detailArtistId));
    document.getElementById("btnArtistEdit")?.addEventListener("click", () => {
      const artist = Store.state.artists.find(item => item.id === this.detailArtistId);
      if (artist) EditAndStampPlugin.openMyArtistOrRequest().catch(err => alert(err.message));
    });
    document.getElementById("albumDetailArtist")?.addEventListener("click", () => { if (this.detailAlbum) this.openArtist(this.detailAlbum.artistId); });
    document.getElementById("btnAlbumPlay")?.addEventListener("click", () => {
      if (!this.detailAlbum) return;
      const result = this.playAlbum(this.detailAlbum.id, this.detailAlbum.artistId, this.detailAlbum.name);
      if (result) this.navigate("nowPlaying");
    });
    document.getElementById("btnAlbumEdit")?.addEventListener("click", () => {
      if (!this.detailAlbum) return;
      const album = Store.getAlbum(this.detailAlbum.id, this.detailAlbum.artistId, this.detailAlbum.name);
      if (album?.id) AlbumPlugin.openEdit(album);
      else if (album) AlbumPlugin.openCreate(album.artistId, album.name);
    });
    document.getElementById("btnAlbumDelete")?.addEventListener("click", () => {
      if (this.detailAlbum) AlbumPlugin.delete(Store.getAlbum(this.detailAlbum.id, this.detailAlbum.artistId, this.detailAlbum.name));
    });
    document.getElementById("btnCancelAlbum")?.addEventListener("click", () => {
      if (this.detailAlbum?.artistId === AlbumPlugin.artistId) this.openAlbum(this.detailAlbum.id, this.detailAlbum.artistId, this.detailAlbum.name);
      else this.openArtist(AlbumPlugin.artistId);
    });
    document.getElementById("detailPlay")?.addEventListener("click", () => {
      this.playTrackById(this.detailTrackId);
      this.navigate("nowPlaying");
    });
    document.getElementById("detailLibrary")?.addEventListener("click", () => { Store.toggleLibrary(this.detailTrackId); this.renderTrackDetail(); });
    document.getElementById("detailMenu")?.addEventListener("click", e => { if (this.detailTrackId) TrackMenu.open(e, this.detailTrackId, e.currentTarget); });
    document.getElementById("detailDescToggle")?.addEventListener("click", () => {
      this.detailDescriptionExpanded = !this.detailDescriptionExpanded;
      this.syncDetailDescription();
    });
    document.getElementById("albumDetailLibrary")?.addEventListener("click", () => {
      if (!this.detailAlbum) return;
      const album = Store.getAlbum(this.detailAlbum.id, this.detailAlbum.artistId, this.detailAlbum.name);
      if (album) Store.toggleAlbumLibrary(album);
    });
    document.getElementById("detailDownload")?.addEventListener("click", async () => {
      if (StorageEngine.savedIds.has(this.detailTrackId)) await this.removeDownload(this.detailTrackId);
      else await this.saveTrackOnly(this.detailTrackId);
      this.renderTrackDetail();
    });
    const sheetHeader = document.querySelector("#view-nowPlaying .now-heading");
    let drag = null;
    sheetHeader?.addEventListener("pointerdown", e => {
      if (e.target.closest("button") && e.target.closest("button").id !== "nowPlayingHandle") return;
      drag = { y: e.clientY, id: e.pointerId };
      sheetHeader.setPointerCapture(e.pointerId);
    });
    sheetHeader?.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      const distance = Math.max(0, e.clientY - drag.y);
      document.getElementById("view-nowPlaying")?.style.setProperty("--sheet-drag", `${distance}px`);
    });
    sheetHeader?.addEventListener("pointerup", e => {
      if (!drag || e.pointerId !== drag.id) return;
      const distance = Math.max(0, e.clientY - drag.y);
      drag = null;
      if (distance > 100) this.closeNowPlaying();
      else document.getElementById("view-nowPlaying")?.style.removeProperty("--sheet-drag");
    });
    document.getElementById("miniPlay")?.addEventListener("click", e => { e.stopPropagation(); this.togglePlay(); });
    document.getElementById("miniPrev")?.addEventListener("click", e => { e.stopPropagation(); this.stepTrack(-1); });
    document.getElementById("miniNext")?.addEventListener("click", e => { e.stopPropagation(); this.stepTrack(1); });
    document.getElementById("miniVol")?.addEventListener("click", e => e.stopPropagation());
    document.getElementById("miniVol")?.addEventListener("keydown", e => e.stopPropagation());
    document.getElementById("miniVol")?.addEventListener("input", e => this.setVolume(Number(e.target.value)));
    const mini = document.getElementById("miniPlayer");
    mini?.addEventListener("click", () => this.navigate("nowPlaying"));
    mini?.addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target === mini) { e.preventDefault(); this.navigate("nowPlaying"); }
    });
    document.getElementById("btnLyrics")?.addEventListener("click", () => this.openLyrics());
    document.getElementById("btnNowLyrics")?.addEventListener("click", () => this.setLyricsVisible(!this.lyricsOpen));
    const playerInfo = document.getElementById("playerInfo");
    playerInfo?.addEventListener("click", () => this.navigate("nowPlaying"));
    playerInfo?.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.navigate("nowPlaying"); }
    });
    document.getElementById("volBar").addEventListener("input", e => this.setVolume(Number(e.target.value)));
    document.getElementById("seekBar").addEventListener("input", (e) => { if (this.audio.duration) this.audio.currentTime = Number(e.target.value); });
    document.getElementById("nowVol")?.addEventListener("input", e => this.setVolume(Number(e.target.value)));
    document.getElementById("nowSeek")?.addEventListener("input", e => { if (this.audio.duration) this.audio.currentTime = Number(e.target.value); });
    document.getElementById("btnClearAllCache")?.addEventListener("click", async () => {
      if (Utils.tasks.has("clear-cache")) return;
      if (Utils.confirmDanger("ダウンロード済みの音源をすべて削除しますか？", "端末の保存データのみ削除します。サーバーの楽曲は削除されません。")) {
        try { await StorageEngine.clearAllCache(); } catch (err) { alert(`削除に失敗しました: ${err.message}`); }
      }
    });
    document.getElementById("btnManageDevice")?.addEventListener("click", () => {
      const panel = document.getElementById("deviceManager");
      if (!panel) return;
      panel.classList.toggle("hidden");
      document.getElementById("btnManageDevice").setAttribute("aria-expanded", String(!panel.classList.contains("hidden")));
      if (!panel.classList.contains("hidden")) this.renderDeviceManager();
    });
    document.getElementById("deviceTrackList")?.addEventListener("change", e => {
      const id = e.target.dataset.deviceTrack;
      if (!id) return;
      if (e.target.checked) this.deviceSelection.add(id); else this.deviceSelection.delete(id);
      this.updateDeviceActions();
    });
    document.getElementById("deviceSelectAll")?.addEventListener("change", e => {
      this.deviceSelection = e.target.checked ? new Set(this.deviceTracks.map(item => item.trackId)) : new Set();
      document.querySelectorAll("[data-device-track]").forEach(input => { input.checked = this.deviceSelection.has(input.dataset.deviceTrack); });
      this.updateDeviceActions();
    });
    for (const [id, action] of Object.entries({ devicePlay: "play", deviceLibraryAdd: "library-add", deviceLibraryRemove: "library-remove", deviceDelete: "delete" })) {
      document.getElementById(id)?.addEventListener("click", () => this.manageDevice(action));
    }

    document.getElementById("btnHeaderUpload")?.addEventListener("click", () => {
      window.EditAndStampPlugin?.resetTrackForm();
      this.navigate("uploadTrack");
    });
    document.getElementById("btnHeaderApprovals")?.addEventListener("click", () => {
      window.FirebaseSyncPlugin?.renderRequests();
      this.navigate("approvals");
    });
    document.getElementById("btnCancelTrack")?.addEventListener("click", () => {
      window.EditAndStampPlugin?.resetTrackForm();
      this.navigate("home");
    });
    this.audio.addEventListener("loadedmetadata", () => {
      document.getElementById("seekBar").max = this.audio.duration || 100;
      document.getElementById("timeDur").textContent = Utils.fmtTime(this.audio.duration);
      document.getElementById("nowSeek").max = this.audio.duration || 100;
      document.getElementById("nowTimeDur").textContent = Utils.fmtTime(this.audio.duration);
      this.syncMiniProgress();
      const track = Store.state.tracks.find(t => t.id === this.currentTrackId);
      if (track && Number.isFinite(this.audio.duration) && this.audio.duration > 0 && !track.duration) {
        track.duration = this.audio.duration;
        Store.save();
        if (this.detailTrackId) this.renderTrackDetail();
      }
      if (!this.preview && Store.state.parsedLyrics.some((line, index) => !line.text?.trim() && Number.isFinite(line.time) &&
          !Store.state.parsedLyrics.slice(index + 1).some(next => next.text?.trim() && Number.isFinite(next.time)))) {
        this.renderLyrics();
        this.activeLyricIndex = -1;
        this.onTimeUpdate();
      }
      this.updateMediaPosition();
    });
    this.audio.addEventListener("volumechange", () => this.syncVolume());
    this.audio.addEventListener("timeupdate", () => this.onTimeUpdate());
    this.audio.addEventListener("play", () => {
      this.setPlayButton(true);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    });
    this.audio.addEventListener("playing", () => {
      if (this.preview || this.playCounted || !this.currentTrackId) return;
      const track = Store.state.tracks.find(t => t.id === this.currentTrackId);
      if (!track) return;
      this.playCounted = true;
      Store.recordPlay(track);
      window.FirebaseSyncPlugin?.recordPlay(track.id);
      if (this.detailTrackId === track.id) this.renderTrackDetail();
      this.hooks.onTrackPlay.forEach(fn => fn(track));
    });
    this.audio.addEventListener("error", () => {
      if (this.audio.getAttribute("src")) Utils.toast("音源を再生できません。ファイル形式やダウンロード元を確認してください。");
    });
    this.audio.addEventListener("pause", () => { this.setPlayButton(false); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; });
    this.audio.addEventListener("ended", () => { this.setPlayButton(false); this.onTrackEnded(); });
    if ("mediaSession" in navigator && navigator.mediaSession.setActionHandler) {
      const handlers = {
        play: () => this.audio.play().catch(err => { if (err.name !== "AbortError") Utils.toast(`再生できません: ${err.message}`); }),
        pause: () => this.audio.pause(),
        previoustrack: () => this.stepTrack(-1),
        nexttrack: () => this.stepTrack(1),
        seekto: details => { if (Number.isFinite(details.seekTime)) this.audio.currentTime = Math.max(0, Math.min(this.audio.duration || Infinity, details.seekTime)); },
        seekbackward: details => { this.audio.currentTime = Math.max(0, this.audio.currentTime - (details.seekOffset || 10)); },
        seekforward: details => { this.audio.currentTime = Math.min(this.audio.duration || Infinity, this.audio.currentTime + (details.seekOffset || 10)); }
      };
      Object.entries(handlers).forEach(([action, handler]) => {
        try { navigator.mediaSession.setActionHandler(action, handler); }
        catch (err) { if (err.name !== "NotSupportedError") console.warn("[ISMusic:media] action failed", action, err); }
      });
    }
  },

  navigate(view) {
    if (this.offlineMode && (view === "uploadTrack" || view === "editAlbum" || view === "registerArtist")) {
      Utils.toast("オフライン中は投稿・編集できません。オンラインで再度お試しください。");
      return;
    }
    if (view === "uploadTrack" && window.AuthzPlugin && !AuthzPlugin.canPublish()) {
      alert("楽曲を投稿するには、管理者承認済みのアーティスト登録が必要です。");
      window.EditAndStampPlugin?.openMyArtistOrRequest().catch(err => alert(err.message));
      return;
    }
    if (view === "approvals" && !window.AuthzPlugin?.isAdmin()) view = "home";
    if (view === "uploadTrack" && !window.EditAndStampPlugin?.editingTrackId) this.renderArtistSelect();
    if (view === "nowPlaying" && this.currentTrackId) this.syncPlayerCover(Store.state.tracks.find(t => t.id === this.currentTrackId));
    if (view === "account") {
      window.Preferences?.syncControls();
      window.FirebaseSyncPlugin?.syncAccountArtistStatus();
    }
    const currentVisible = document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)");
    if (currentVisible && view === "nowPlaying" && !document.body.classList.contains("player-expanded")) {
      this.prevView = currentVisible.id.replace("view-", "") || "home";
    }
    if (view === "nowPlaying") {
      clearTimeout(this.sheetCloseTimer);
      const sheet = document.getElementById("view-nowPlaying");
      const backdrop = document.getElementById("nowPlayingBackdrop");
      if (!document.body.classList.contains("player-expanded")) this.playerFocusReturn = document.activeElement;
      sheet.classList.remove("hidden");
      sheet.inert = false;
      sheet.setAttribute("aria-hidden", "false");
      backdrop.classList.remove("hidden");
      void sheet.offsetHeight;
      document.body.classList.add("player-expanded");
      this.schedulePlaybackTitles();
      return;
    }
    document.body.classList.toggle("player-expanded", view === "nowPlaying");
    document.body.classList.toggle("track-detail-view", view === "trackDetail");
    document.querySelectorAll("#mainView > section").forEach(sec => sec.classList.add("hidden"));
    const target = document.getElementById(`view-${view}`);
    if (target) { target.classList.remove("hidden"); target.removeAttribute("aria-hidden"); }
    document.querySelectorAll("#sidebarNav .nav-btn, #mobileNav .nav-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === view);
      if (btn.dataset.view === view) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    const mobileButton = [...(document.getElementById("mobileNav")?.querySelectorAll(".nav-btn") || [])].find(btn => btn.dataset.view === view && !btn.classList.contains("hidden"));
    if (mobileButton) {
      if (view !== "search") this.mobileNavPreviousView = view;
      this.mobileNavView = view;
      this.syncMobileNav();
    }
    if (view === "home") this.renderHome();
    if (view === "newReleases") this.renderNewReleases();
    if (view === "homeMore") this.renderHomeMore();
    if (view === "library") this.renderLibraryContent();
    if (view === "search") window.SearchPlugin?.applyFilters();
    if (view === "approvals") window.FirebaseSyncPlugin?.renderRequests();
    if (view === "trackDetail") { this.renderTrackDetail(); this.hydrateTrackDurations(Store.state.tracks.find(t => t.id === this.detailTrackId)); }
    if (view === "artistDetail") this.renderArtistDetail();
    if (view === "albumDetail") this.renderAlbumDetail();
    const main = document.getElementById("mainView");
    if (main) {
      main.scrollTop = 0;
      this.mobileScrollTop = 0;
      this.mobileScrollDirection = 0;
      this.mobileScrollTravel = 0;
    }
    this.schedulePlaybackTitles();
    window.scrollTo(0, 0);
  },

  renderAll() {
    if (this.offlineMode) StorageEngine.restoreCatalog?.();
    this.renderHome();
    if (this.homeMoreKind) this.renderHomeMore();
    this.renderNewReleases();
    this.renderLibraryContent();
    this.renderArtistSelect();
    window.SearchPlugin?.applyFilters();
    this.hydrateCoverUrls();
    if (this.detailTrackId) this.renderTrackDetail();
    if (this.detailArtistId) this.renderArtistDetail();
    if (this.detailAlbum) this.renderAlbumDetail();
    this.hooks.onRender.forEach(fn => fn(this));
  },

  trackCardHtml(t, idx) {
    const artist = Store.getArtist(t.artistId);

    return `
      <div class="track-card${this.currentTrackId === t.id ? " is-current-track" : ""}" data-action="track" data-playback-track data-track-id="${Utils.esc(t.id)}" data-track-menu role="button" tabindex="0" title="長押しでメニューを表示" aria-keyshortcuts="Shift+F10" aria-label="${Utils.esc(`${t.title}・${artist.name}`)}"${this.currentTrackId === t.id ? ' aria-current="true"' : ""}>
        <div class="cover-wrap">${this.coverImgHtml(t, "No Cover")}${this.trackPlaybackHtml()}</div>
        <div class="card-title">${Utils.esc(t.title)}</div>
        <div class="card-meta">${Utils.esc(artist.name)}</div>
      </div>
    `;
  },

  renderHome() {
    const recGrid = document.getElementById("homeRecGrid");
    const popGrid = document.getElementById("homePopularGrid");
    const recTitle = document.getElementById("recTitle");
    const albums = document.getElementById("homeAlbumGrid");
    const artists = document.getElementById("homeArtistGrid");
    if (albums) this.renderHomeCards("albums", albums, Store.recommendedAlbums(Infinity), album => this.albumCardHtml(album), "おすすめのアルバムはまだありません。", "公開されたアルバムがここに表示されます。");
    if (artists) this.renderHomeCards("artists", artists, Store.recommendedArtists(Infinity), artist => this.artistCardHtml(artist), "おすすめのアーティストはまだいません。", "新しいアーティストがここに表示されます。");
    if (!recGrid || !popGrid) return;

    const tracks = Store.visibleTracks();
    if (!tracks.length) {
      if (recTitle) recTitle.textContent = "あなたへのおすすめ";
      this.renderHomeCards("recommended", recGrid, [], track => this.trackCardHtml(track), this.offlineMode ? "DL済みの楽曲はまだありません。" : "まだ楽曲がありません。", this.offlineMode ? "オンラインで楽曲をダウンロードすると、ここから再生できます。" : "新しい音楽が投稿されると、ここに表示されます。");
      this.renderHomeCards("popular", popGrid, [], track => this.trackCardHtml(track), "人気の楽曲はこれから。", this.offlineMode ? "DL済みの楽曲がここに表示されます。" : "再生された楽曲がここに集まります。");
      return;
    }

    const genreEntries = Object.entries(Store.state.genreCounts).sort((a, b) => b[1] - a[1]);
    const shuffled = Utils.shuffle(tracks);
    let candidates = shuffled;
    if (genreEntries.length) {
      const topGenre = genreEntries[0][0];
      const sameGenre = shuffled.filter(track => track.genre === topGenre);
      if (sameGenre.length) {
        candidates = [...sameGenre, ...shuffled.filter(track => track.genre !== topGenre)];
        recTitle.textContent = `あなたへのおすすめ（${topGenre}）`;
      }
    }
    if (candidates === shuffled) {
      recTitle.textContent = "あなたへのおすすめ（ランダム）";
    }
    const previewLimit = tracks.length <= 6 ? Math.ceil(tracks.length / 2) : (tracks.length <= 10 ? 6 : 10);
    const recommended = new Set(candidates.slice(0, previewLimit).map(track => track.id));
    const ranked = [...tracks].sort((a, b) => Store.getPlayCount(b) - Store.getPlayCount(a) || (b.createdAt || 0) - (a.createdAt || 0));
    const popular = tracks.length <= 10 ? ranked.filter(track => !recommended.has(track.id)) : ranked;
    this.renderHomeCards("recommended", recGrid, tracks.length <= 10 ? candidates.slice(0, previewLimit) : candidates, track => this.trackCardHtml(track), "まだ楽曲がありません。");
    this.renderHomeCards("popular", popGrid, popular, track => this.trackCardHtml(track), "おすすめ以外の人気楽曲はまだありません。");
  },

  renderHomeCards(kind, grid, items, render, emptyTitle, emptyDetail = "") {
    if (!grid) return;
    this.homeCollections[kind] = { items, render };
    grid.classList.toggle("is-empty", !items.length);
    grid.innerHTML = items.length ? items.slice(0, 10).map(render).join("") : Utils.emptyState(emptyTitle, emptyDetail);
    const more = document.getElementById({ recommended: "homeRecMore", popular: "homePopularMore", albums: "homeAlbumMore", artists: "homeArtistMore" }[kind]);
    more?.classList.toggle("hidden", items.length <= 10);
  },

  openHomeMore(kind) {
    if (!this.homeCollections[kind]) return;
    this.homeMoreKind = kind;
    this.navigate("homeMore");
  },

  renderHomeMore() {
    const kind = this.homeMoreKind;
    const collection = this.homeCollections[kind];
    if (!collection) return;
    const title = { recommended: "あなたへのおすすめ", popular: "人気の楽曲", albums: "おすすめアルバム", artists: "おすすめアーティスト" }[kind];
    document.getElementById("homeMoreTitle").textContent = title;
    document.getElementById("homeMoreGrid").innerHTML = collection.items.map(collection.render).join("");
  },

  renderNewReleases() {
    const grid = document.getElementById("newReleasesGrid");
    if (!grid) return;
    this.renderNewPickup();
    document.querySelectorAll("[data-new-release-type]").forEach(btn => {
      const active = btn.dataset.newReleaseType === this.activeNewReleases;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const items = Store.newReleases(this.activeNewReleases);
    grid.innerHTML = items.length ? items.map(({ kind, item }) => kind === "album" ? this.albumCardHtml(item) : this.trackCardHtml(item)).join("") : Utils.emptyState(this.offlineMode ? "DL済みの楽曲はまだありません。" : "新着はまだありません。", this.offlineMode ? "オンラインで楽曲をダウンロードすると、ここから再生できます。" : "新しいシングルやアルバムがここに表示されます。", "spark");
  },

  renderNewPickup(shuffle = false) {
    const pickup = document.getElementById("newPickup");
    if (!pickup) return;
    const tracks = Store.visibleTracks();
    let track = tracks.find(item => item.id === this.pickupTrackId);
    if (!track || (shuffle && tracks.length > 1)) {
      const choices = shuffle ? tracks.filter(item => item.id !== track?.id) : tracks;
      track = choices.length ? Utils.shuffle(choices)[0] : null;
      this.pickupTrackId = track?.id || null;
    }
    pickup.classList.toggle("hidden", !track);
    const title = document.getElementById("newPickupTitle"), artist = document.getElementById("newPickupArtist"), art = document.getElementById("newPickupArt"), button = document.getElementById("newPickupShuffle");
    if (!track) { if (title) title.textContent = ""; if (artist) artist.textContent = ""; if (art) art.innerHTML = ""; return; }
    if (title) title.textContent = track.title || "楽曲";
    if (artist) artist.textContent = Store.getArtist(track.artistId).name;
    if (art) art.innerHTML = `<div class="hero-ring"></div>${this.coverImgHtml(track, "No Cover")}`;
    if (button) button.disabled = tracks.length < 2;
  },

  renderLibraryContent() {
    const box = document.getElementById("libContent");
    if (!box) return;
    const cat = this.activeLibCat;
    const libTracks = Store.availableTracks()
      .map(t => ({ t, idx: Store.state.tracks.indexOf(t), addedAt: Store.state.myLibraryAddedAt[t.id] || 0 }))
      .filter(({ t }) => Store.isInLibrary(t.id));

    if (cat === "recent") {
      const recent = libTracks.sort((a, b) => b.addedAt - a.addedAt);
      if (!recent.length) {
        box.innerHTML = `<div class="empty">ライブラリに登録された曲はまだありません。「ホーム」や「新着」から「＋ ライブラリ」を押して追加できます。</div>`;
        return;
      }
      box.innerHTML = `<div class="section-title" style="margin-top:0;">最近追加した項目</div><div class="grid-cards">${recent.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("")}</div>`;
      return;
    }
    if (cat === "songs") {
      box.innerHTML = libTracks.length ? `<div class="grid-cards">${libTracks.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("")}</div>` : `<div class="empty">登録済みの曲はありません。</div>`;
      return;
    }
    if (cat === "downloaded") {
      const dl = this.offlineMode ? Store.availableTracks().map(t => ({ t, idx: Store.state.tracks.indexOf(t) })) : libTracks.filter(({ t }) => StorageEngine.savedIds.has(t.id));
      box.innerHTML = dl.length ? `<div class="grid-cards">${dl.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("")}</div>` : `<div class="empty">ライブラリに登録したダウンロード済みの楽曲はまだありません。</div>`;
      return;
    }
    if (cat === "artists") {
      const artists = Store.state.artists.filter(artist => libTracks.some(({ t }) => t.artistId === artist.id));
      if (!artists.length) { box.innerHTML = `<div class="empty">ライブラリに登録した曲のアーティストはまだありません。</div>`; return; }
      box.innerHTML = `<div class="grid-cards">${artists.map(artist => this.artistCardHtml(artist)).join("")}</div>`;
      return;
    }
    if (cat === "albums") {
      const list = Store.getAlbums().filter(album => Store.isAlbumInLibrary(album));
      const artist = window.AuthzPlugin?.getMyPrimaryArtist();
      const create = artist ? `<div class="section-heading"><button type="button" class="btn btn-sm" data-action="album-create" data-artist-id="${Utils.esc(artist.id)}">＋ アルバムを作成</button></div>` : "";
      box.innerHTML = `${create}${list.length ? `<div class="grid-cards">${list.map(album => this.albumCardHtml(album)).join("")}</div>` : `<div class="empty">ライブラリに登録したアルバムはまだありません。アルバム詳細から追加できます。</div>`}`;
      return;
    }
    if (cat === "genres") {
      if (this.libraryGenre !== null) {
        const tracks = libTracks.filter(({ t }) => (t.genre || "Other") === this.libraryGenre);
        box.innerHTML = `<div class="back-control"><button type="button" class="btn btn-sm back-btn" data-action="library-genres" aria-label="ジャンル一覧へ戻る" title="ジャンル一覧へ戻る"><svg class="icon" aria-hidden="true"><use href="#icon-back"></use></svg></button></div><div class="section-heading"><span>${Utils.esc(this.libraryGenre)}</span></div>${tracks.length ? `<div class="grid-cards">${tracks.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("")}</div>` : `<div class="empty">このジャンルの登録済みの曲はありません。</div>`}`;
        return;
      }
      const genres = new Map();
      libTracks.forEach(({ t }) => {
        const g = t.genre || "Other";
        genres.set(g, (genres.get(g) || 0) + 1);
      });
      const list = [...genres.entries()];
      box.innerHTML = list.length ? `<div class="lib-cats">${list.map(([g, c]) => `
        <button type="button" class="lib-cat-btn" data-action="library-genre" data-genre="${Utils.esc(g)}">
          <span>${Utils.esc(g)}</span><span class="badge">${c}</span>
        </button>
      `).join("")}</div>` : `<div class="empty">ライブラリに登録した曲のジャンルはまだありません。</div>`;
      return;
    }
    if (cat === "playlists") window.PlaylistPlugin?.renderInto(box);
  },

  renderArtistSelect() {
    const sel = document.getElementById("tArtistId");
    const allowed = window.AuthzPlugin ? AuthzPlugin.getPublishableArtists() : Store.state.artists;
    if (!sel) return;
    sel.innerHTML = allowed.map(a => `<option value="${Utils.esc(a.id)}">${Utils.esc(a.name)}</option>`).join("");
  },

  playTrackById(id) {
    const index = Store.state.tracks.findIndex(t => t.id === id);
    if (index !== -1) return this.playTrack(index);
  },

  syncCurrentIndex() {
    Store.state.currentTrackIndex = this.currentTrackId ? Store.state.tracks.findIndex(t => t.id === this.currentTrackId) : -1;
  },

  resetPlayback() {
    this.playRequest++;
    this.currentTrackId = null;
    this.syncTrackPlayback();
    this.queue = null;
    this.preview = false;
    this.playCounted = false;
    Store.state.currentTrackIndex = -1;
    Store.state.parsedLyrics = [];
    this.activeLyricIndex = -1;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.setPlayButton(false);
    document.getElementById("pTitle").textContent = "未選択";
    document.getElementById("pArtist").textContent = "—";
    document.body.classList.remove("has-track");
    if (document.getElementById("miniTitle")) document.getElementById("miniTitle").textContent = "未選択";
    if (document.getElementById("miniArtist")) document.getElementById("miniArtist").textContent = "—";
    this.syncMiniPlayer();
    document.getElementById("nowTitle").textContent = "再生中の曲はありません";
    this.schedulePlaybackTitles();
    document.getElementById("nowArtist").textContent = "—";
    document.getElementById("timeCur").textContent = "0:00";
    document.getElementById("timeDur").textContent = "0:00";
    document.getElementById("seekBar").value = 0;
    document.getElementById("nowSeek").value = 0;
    document.getElementById("nowTimeCur").textContent = "0:00";
    document.getElementById("nowTimeDur").textContent = "0:00";
    this.syncMiniProgress(0, 0);
    this.syncPlayerCover(null);
    this.updateMediaSession(null);
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
    this.renderLyrics({ resetScroll: true });
  },

  async playTrack(index, { keepQueue = false } = {}) {
    const t = Store.state.tracks[index];
    if (!t) return;
    if (this.offlineMode && !StorageEngine.savedIds?.has(t.id)) {
      Utils.toast("オフライン中はDL済み楽曲のみ再生できます。");
      return;
    }
    const request = ++this.playRequest;
    const trackChanged = this.currentTrackId !== t.id;
    if (!keepQueue) this.queue = null;
    this.currentTrackId = t.id;
    this.setPlayButton(false);
    this.syncTrackPlayback();
    this.preview = false;
    this.playCounted = false;
    Store.state.currentTrackIndex = index;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.syncMiniProgress(0, Number.isFinite(t.duration) ? t.duration : 0);
    const artist = Store.getArtist(t.artistId);
    document.getElementById("pTitle").textContent = t.title;
    document.getElementById("pArtist").textContent = artist.name;
    document.getElementById("miniTitle").textContent = t.title;
    document.getElementById("miniArtist").textContent = artist.name;
    document.getElementById("miniPlayer")?.classList.remove("hidden");
    document.body.classList.add("has-track");
    this.syncMiniPlayer();
    this.syncPlayerCover(t);
    document.getElementById("nowTitle").textContent = t.title;
    this.schedulePlaybackTitles();
    document.getElementById("nowArtist").textContent = artist.name;
    this.updateMediaSession(t);

    Store.state.parsedLyrics = Utils.parseLyrics(t.lyrics);
    this.activeLyricIndex = -1;
    this.renderLyrics({ resetScroll: trackChanged });

    let blob;
    try {
      blob = await StorageEngine.getAudioBlob(t.id);
      if (!blob && !this.offlineMode && StorageEngine.resolveSourceUrl(t)) blob = await StorageEngine.fetchAndCacheTrack(t);
      if (!blob && !this.offlineMode) blob = await StorageEngine.getAudioBlob(t.id);
      if (blob && !this.offlineMode && StorageEngine.savedIds?.has(t.id)) {
        try { await StorageEngine.saveTrackMetadata?.(t); }
        catch (err) { console.warn("[ISMusic:play] metadata cache failed", err); }
        if (StorageEngine.resolveCoverUrl(t)) StorageEngine.cacheCoverOptional(t);
      }
    } catch (err) {
      if (request !== this.playRequest) return;
      console.warn("[ISMusic:play] audio fetch failed", err);
      try { blob = await StorageEngine.getAudioBlob(t.id); } catch (cacheErr) { console.warn("[ISMusic:play] cache failed", cacheErr); }
      if (!blob) Utils.toast(`音源を取得できません: ${err.message}`);
    }
    if (request !== this.playRequest) return;
    if (!blob && this.offlineMode) { Utils.toast("DL済みの音源が見つかりません。オンラインで再ダウンロードしてください。"); return; }
    const cover = StorageEngine.getCoverBlob(t.id).catch(err => { console.warn("[ISMusic:play] cover cache failed", err); return null; });
    if (blob) {
      if (Store.state.objectUrls[t.id]) URL.revokeObjectURL(Store.state.objectUrls[t.id]);
      const url = URL.createObjectURL(blob);
      Store.state.objectUrls[t.id] = url;
      this.audio.src = url;
      this.audio.play().catch(err => {
        if (request === this.playRequest && err.name !== "AbortError") Utils.toast(`再生できません: ${err.message}`);
      });
    } else {
      this.audio.removeAttribute("src");
      this.audio.load();
      if (StorageEngine.resolveSourceUrl(t)) return;
      Utils.toast("音源が未設定です。");
    }
    const coverBlob = await cover;
    if (request !== this.playRequest) return;
    if (coverBlob) {
      if (this.coverObjectUrls[t.id]) URL.revokeObjectURL(this.coverObjectUrls[t.id]);
      this.coverObjectUrls[t.id] = URL.createObjectURL(coverBlob);
      this.syncPlayerCover(t);
    }
  },

  syncMiniPlayer() {
    const mini = document.getElementById("miniPlayer");
    if (!mini) return;
    mini.setAttribute("aria-label", this.currentTrackId ? "再生中の曲を展開" : "再生画面を開く（曲は未選択）");
    const play = document.getElementById("miniPlay"), next = document.getElementById("miniNext"), prev = document.getElementById("miniPrev");
    if (play) play.disabled = !this.currentTrackId;
    if (next) { next.disabled = !this.currentTrackId; const compact = this.mobileNavLayout?.matches && this.mobileCompact; next.inert = compact || !this.currentTrackId; next.tabIndex = compact || !this.currentTrackId ? -1 : 0; }
    if (prev) prev.disabled = !this.currentTrackId;
  },

  syncMiniProgress(current = this.audio.currentTime, duration = this.audio.duration) {
    const progress = document.getElementById("miniProgress"), fill = document.getElementById("miniProgressFill");
    if (!progress || !fill) return;
    const valid = Number.isFinite(duration) && duration > 0;
    const percent = valid && Number.isFinite(current) ? Math.max(0, Math.min(100, current / duration * 100)) : 0;
    fill.style.width = `${percent}%`;
    progress.setAttribute("aria-valuenow", String(Math.round(percent)));
    progress.setAttribute("aria-valuetext", valid ? `${Utils.fmtTime(current)} / ${Utils.fmtTime(duration)}` : "再生位置なし");
  },

  syncPlaybackTitles() {
    for (const id of ["miniTitle", "nowTitle"]) {
      const title = document.getElementById(id), wrapper = document.getElementById(`${id}Marquee`);
      if (!title || !wrapper || !Number.isFinite(wrapper.clientWidth) || !wrapper.clientWidth || !Number.isFinite(title.scrollWidth)) continue;
      const text = title.textContent || "";
      const overflow = ["未選択", "再生中の曲はありません"].includes(text) ? 0 : Math.max(0, title.scrollWidth - wrapper.clientWidth);
      const previous = wrapper.dataset.marqueeText;
      if (previous !== text) {
        wrapper.classList.remove("is-marquee");
        wrapper.dataset.marqueeText = text;
        void title.offsetWidth;
      }
      if (overflow > 1) {
        title.style?.setProperty?.("--marquee-distance", `${-overflow - 8}px`);
        title.style?.setProperty?.("--marquee-duration", `${Math.max(6, Math.min(14, 5 + overflow / 35))}s`);
        wrapper.classList.add("is-marquee");
      } else wrapper.classList.remove("is-marquee");
    }
  },

  schedulePlaybackTitles() {
    if (typeof window.requestAnimationFrame !== "function") { this.syncPlaybackTitles(); return; }
    if (this.titleSyncFrame !== null) return;
    this.titleSyncFrame = window.requestAnimationFrame(() => {
      this.titleSyncFrame = null;
      this.syncPlaybackTitles();
    });
  },

  async saveTrackOnly(trackId, { forceRefetch = false } = {}) {
    const track = Store.state.tracks.find(t => t.id === trackId);
    if (!track) return;
    if (StorageEngine.syncingIds.has(trackId)) return;
    if (this.offlineMode && !StorageEngine.savedIds.has(trackId)) {
      Utils.toast("オフライン中は新しい楽曲をダウンロードできません。");
      return;
    }
    try {
      if (forceRefetch) {
        if (this.coverObjectUrls[trackId]) {
          URL.revokeObjectURL(this.coverObjectUrls[trackId]);
          delete this.coverObjectUrls[trackId];
        }
        await StorageEngine.removeTrackCache(trackId);
      }
      await StorageEngine.fetchAndCacheTrack(track, { waitForCover: true });
      if (StorageEngine.resolveCoverUrl(track) && !await StorageEngine.getCoverBlob(track.id)) {
        Utils.toast("音源は保存しましたが、ジャケットを保存できませんでした。オンラインで再度お試しください。", { type: "error" });
      }
      this.durationRequests.delete(trackId);
      await this.hydrateCoverUrls([track]);
    } catch (err) {
      Utils.toast(`ダウンロード失敗: ${err.message}`);
    }
  },

  renderLyrics({ resetScroll = false } = {}) {
    const box = document.getElementById("lyricsContainer");
    const parsed = Store.state.parsedLyrics;
    const timed = parsed.some(line => Number.isFinite(line.time) && line.text?.trim());
    const lines = parsed.filter(line => line.text?.trim() || (timed && Number.isFinite(line.time)) || (!timed && line.time === null));
    box.classList.toggle("lyrics-timed", timed);
    box.classList.toggle("lyrics-plain", !timed);
    if (!lines.some(line => line.text?.trim())) {
      box.innerHTML = `<div class="empty">歌詞は登録されていません。</div>`;
    } else if (!timed) {
      box.innerHTML = `<div class="lyric-text">${Utils.esc(lines.map(line => line.text || "").join("\n"))}</div>`;
    } else {
      box.innerHTML = lines.map((line, i) => {
        const index = parsed.indexOf(line);
        if (!line.text?.trim()) {
          if (i > 0 && !lines[i - 1].text?.trim()) return "";
          const indices = [index];
          for (let j = i + 1; j < lines.length && !lines[j].text?.trim(); j++) indices.push(parsed.indexOf(lines[j]));
          const timing = this.lyricInterludeTiming(index);
          if (!timing || timing.end - timing.start < 2 - 1e-9) return "";
          return `<div class="lyric-line lyric-interlude" data-idx="${i}" data-index="${index}" data-indices="${indices.join(",")}" aria-hidden="true"><span class="interlude-dots" aria-hidden="true"><span class="interlude-dot">・</span><span class="interlude-dot">・</span><span class="interlude-dot">・</span></span><span class="sr-only">間奏</span></div>`;
        }
        const seek = Number.isFinite(line.time) ? ` data-action="lyric" role="button" tabindex="0"` : "";
        return `<div class="lyric-line" data-idx="${i}" data-index="${index}"${seek}>${Utils.esc(line.text)}</div>`;
      }).join("");
    }
    if (resetScroll) {
      const behavior = box.style.scrollBehavior;
      box.style.scrollBehavior = "auto";
      if (typeof box.scrollTo === "function") box.scrollTo({ top: 0, left: 0, behavior: "auto" });
      box.scrollTop = 0;
      box.scrollLeft = 0;
      box.style.scrollBehavior = behavior || "";
    }
  },
  seekToLyric(idx) {
    const l = Store.state.parsedLyrics[idx];
    if (!l || l.time === null) return;
    this.audio.currentTime = l.time;
    this.audio.play().catch(err => Utils.toast(`再生できません: ${err.message}`));
  },
  scrollLyricIntoFocus(line) {
    const box = document.getElementById("lyricsContainer");
    if (!line || !box?.clientHeight) return;
    const padding = parseFloat(getComputedStyle(box).paddingTop) || 0;
    const top = box.scrollTop + line.getBoundingClientRect().top - box.getBoundingClientRect().top - padding;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (typeof box.scrollTo === "function") box.scrollTo({ top: Math.max(0, top), left: 0, behavior });
    else { box.scrollTop = Math.max(0, top); box.scrollLeft = 0; }
  },
  lyricInterludeTiming(index) {
    const lines = Store.state.parsedLyrics;
    if (!lines[index] || lines[index].text?.trim() || !Number.isFinite(lines[index].time)) return null;
    let first = index;
    while (first > 0 && !lines[first - 1].text?.trim() && Number.isFinite(lines[first - 1].time)) first--;
    const start = lines[first].time;
    const next = lines.slice(index + 1).find(line => line.text?.trim() && Number.isFinite(line.time) && line.time > start);
    const track = Store.state.tracks?.find(item => item.id === this.currentTrackId);
    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : track?.duration;
    const end = next?.time ?? (Number.isFinite(duration) && duration > start ? duration : null);
    return end === null ? null : { start, end };
  },
  lyricInterludeProgress(start, end, time) {
    const duration = Math.max(0, end - start), phase = duration / 3;
    const fade = Math.min(0.3, phase / 2);
    return [0, 1, 2].map(index => {
      const elapsed = time - start - phase * index;
      if (elapsed <= 0) return 0.22;
      return Math.round((0.22 + 0.78 * Math.min(1, elapsed / (fade || 0.001))) * 1000) / 1000;
    });
  },
  onTimeUpdate() {
    const cur = this.audio.currentTime;
    this.syncMiniProgress(cur);
    document.getElementById("seekBar").value = cur;
    document.getElementById("timeCur").textContent = Utils.fmtTime(cur);
    document.getElementById("nowSeek").value = cur;
    document.getElementById("nowTimeCur").textContent = Utils.fmtTime(cur);
    this.updateMediaPosition();
    const lines = Store.state.parsedLyrics;
    if (!lines.some(line => Number.isFinite(line.time) && line.text?.trim())) return;
    let nextIdx = -1;
    let nextTime = -1;
    for (let i = 0; i < lines.length; i++) {
      const time = lines[i].time;
      if (!lines[i].text?.trim()) {
        const timing = this.lyricInterludeTiming(i);
        if (!timing || timing.end - timing.start < 2 - 1e-9) continue;
      }
      if (Number.isFinite(time) && cur >= time && time >= nextTime) { nextIdx = i; nextTime = time; }
    }
    const changed = nextIdx !== this.activeLyricIndex;
    if (changed) {
      this.activeLyricIndex = nextIdx;
      document.querySelectorAll("#lyricsContainer .lyric-line").forEach(el => {
        const indices = el.dataset.indices?.split(",").map(Number) || [Number(el.dataset.index)];
        const active = indices.includes(nextIdx);
        el.classList.toggle("active", active);
        if (el.classList.contains("lyric-interlude")) {
          el.setAttribute("aria-hidden", String(!active));
          if (!active) el.querySelectorAll?.(".interlude-dot")?.forEach(dot => dot.style?.setProperty?.("--dot-opacity", "0.22"));
        }
        if (active) {
          this.scrollLyricIntoFocus(el);
        }
      });
    }
    const current = lines[nextIdx];
    if (!current || current.text?.trim() || !Number.isFinite(current.time)) return;
    const timing = this.lyricInterludeTiming(nextIdx);
    if (!timing) return;
    const progress = this.lyricInterludeProgress(timing.start, timing.end, cur);
    document.querySelectorAll("#lyricsContainer .lyric-interlude.active").forEach(el => {
      el.querySelectorAll?.(".interlude-dot")?.forEach((dot, index) => dot.style?.setProperty?.("--dot-opacity", String(progress[index])));
    });
  },
  togglePlay() { if (this.audio.src) { if (this.audio.paused) this.audio.play().catch(err => Utils.toast(`再生できません: ${err.message}`)); else this.audio.pause(); } },
  onTrackEnded() {
    const mode = window.Preferences?.repeat || "off";
    if (mode === "one") {
      this.playCounted = false;
      this.audio.currentTime = 0;
      this.audio.play().catch(err => Utils.toast(`再生できません: ${err.message}`));
      return;
    }
    if (mode === "single") return;
    this.stepTrack(1, { automatic: true });
  },
  stepTrack(delta, { automatic = false } = {}) {
    const tracks = Store.availableTracks();
    const queue = this.queue?.filter(id => tracks.some(t => t.id === id));
    const ids = queue?.length ? queue : tracks.map(t => t.id);
    if (!ids.length) return;
    if (this.queue && !queue?.length) this.queue = null;
    const current = ids.indexOf(this.currentTrackId);
    if (automatic && (window.Preferences?.repeat || "off") === "off" && current >= 0 && current + delta >= ids.length) return;
    const next = current === -1 ? (delta < 0 ? ids.length - 1 : 0) : (current + delta + ids.length) % ids.length;
    const index = Store.state.tracks.findIndex(t => t.id === ids[next]);
    if (index !== -1) this.playTrack(index, { keepQueue: true });
  }
};