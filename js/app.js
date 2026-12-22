const App = {
  audio: document.getElementById("audioEl"),
  activeLyricIndex: -1,
  prevView: "home",
  activeLibCat: "recent",
  coverObjectUrls: {},
  currentTrackId: null,
  playRequest: 0,
  queue: null,
  preview: false,
  playCounted: false,
  lyricsOpen: false,
  deviceSelection: new Set(),
  deviceTracks: [],
  hooks: { onInit: [], onTrackPlay: [], onRender: [] },

  async init() {
    Store.load();
    window.Preferences?.init();
    this.audio.volume = Number(document.getElementById("volBar")?.value || 0.8);
    const audioHint = document.getElementById("audioUploadHint");
    if (audioHint) audioHint.textContent = `サーバーへ自動保管（${Utils.fmtBytes(ISMusicConfig.maxAudioUploadBytes).replace(".0 ", " ")}まで）`;
    try { await StorageEngine.init(); } catch (err) {
      console.error("[ISMusic:storage] init failed", err);
      Utils.toast("端末の保存機能を初期化できません。再読み込みしてください。");
    }
    this.bindEvents();
    this.renderAll();
    this.hooks.onInit.forEach(fn => fn(this));
  },

  getCoverSrc(track) {
    if (!track) return "";
    if (this.coverObjectUrls[track.id]) return this.coverObjectUrls[track.id];
    if (track.coverUrl && (track.coverUrl.startsWith("data:") || track.coverUrl.startsWith("blob:") || (ISMusicConfig.driveAccess === "public" && /^https?:\/\//i.test(track.coverUrl)))) {
      return track.coverUrl;
    }
    if (ISMusicConfig.driveAccess === "public" && typeof StorageEngine?.resolveCoverUrl === "function") {
      return StorageEngine.resolveCoverUrl(track);
    }
    return "";
  },

  coverImgHtml(track, fallbackText = "No Cover") {
    const src = this.getCoverSrc(track);
    if (src) return `<img src="${Utils.esc(src)}" alt="">`;
    if (fallbackText === "No Cover") return `<span class="cover-placeholder"><svg class="icon" aria-hidden="true"><use href="#icon-music"></use></svg><span>NO COVER</span></span>`;
    return fallbackText;
  },

  setPlayButton(playing) {
    ["btnPlay", "miniPlay"].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-${playing ? "pause" : "play"}"></use></svg>`;
      btn.setAttribute("aria-label", playing ? "一時停止" : "再生");
    });
  },

  setLyricsVisible(open) {
    this.lyricsOpen = open;
    document.getElementById("lyricsPanel")?.classList.toggle("hidden", !open);
    const btn = document.getElementById("btnNowLyrics");
    if (btn) {
      btn.setAttribute("aria-expanded", String(open));
      btn.querySelector("span").textContent = open ? "歌詞を閉じる" : "歌詞を表示";
    }
    document.getElementById("btnLyrics")?.setAttribute("aria-expanded", String(open));
  },

  openLyrics() {
    this.openingLyrics = true;
    this.navigate("nowPlaying");
    this.openingLyrics = false;
    this.setLyricsVisible(!this.lyricsOpen);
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
      const blob = await StorageEngine.getCoverBlob(t.id).catch(() => null);
      if (blob) {
        this.coverObjectUrls[t.id] = URL.createObjectURL(blob);
        changed = true;
      } else if (ISMusicConfig.driveAccess === "authenticated" && t.coverFileId) {
        StorageEngine.cacheCoverOptional(t);
      }
    }
    if (changed) {
      this.renderHome();
      this.renderNewReleases();
      this.renderLibraryContent();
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
    if (track) window.Preferences?.updateCover(track);
    else if (window.Preferences) { Preferences.coverColor = null; Preferences.applyCoverColor(); }
  },

  bindEvents() {
    document.addEventListener("keydown", e => {
      const gate = document.getElementById("loginGate");
      if (e.key === "Tab" && gate && !gate.classList.contains("hidden")) {
        e.preventDefault();
        document.getElementById("btnGateGoogleLogin")?.focus();
      }
    });
    document.getElementById("mainView").addEventListener("click", (e) => {
      const el = e.target.closest("[data-action]");
      if (!el) return;
      const action = el.dataset.action;
      if (action === "navigate") this.navigate(el.dataset.view);
      if (action === "track") this.playTrackById(el.dataset.trackId);
      if (action === "menu") { e.stopPropagation(); TrackMenu.open(e, el.dataset.trackId, el); }
      if (action === "library") { e.stopPropagation(); Store.toggleLibrary(el.dataset.trackId); }
      if (action === "download") { e.stopPropagation(); this.saveTrackOnly(el.dataset.trackId); }
      if (action === "remove-cache") { e.stopPropagation(); this.removeDownload(el.dataset.trackId); }
      if (action === "card-play") { e.stopPropagation(); this.playTrackById(el.dataset.trackId); }
      if (action === "artist") window.SearchPlugin?.filterByArtist(el.dataset.artistId);
      if (action === "album") window.SearchPlugin?.filterByAlbum(el.dataset.album);
      if (action === "genre") window.SearchPlugin?.filterByGenre(el.dataset.genre);
      if (action === "lyric") this.seekToLyric(Number(el.dataset.index));
      if (action === "playlist-play") window.PlaylistPlugin?.play(el.dataset.playlistId);
      if (action === "playlist-delete") window.PlaylistPlugin?.del(el.dataset.playlistId);
      if (action === "stamp-line") {
        window.EditAndStampPlugin.cursorIndex = Number(el.dataset.index);
        window.EditAndStampPlugin.renderStampList();
      }
      if (action === "approve") window.FirebaseSyncPlugin?.approveRequest(el.dataset.requestId);
      if (action === "reject") window.FirebaseSyncPlugin?.rejectRequest(el.dataset.requestId);
    });
    document.getElementById("mainView").addEventListener("keydown", (e) => {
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
        document.querySelectorAll("#libCategoryBar .lib-cat-btn").forEach(b => b.classList.toggle("active", b === btn));
        this.renderLibraryContent();
      });
    });

    document.getElementById("btnShuffleRec")?.addEventListener("click", () => this.renderHome());
    document.getElementById("btnPlay").addEventListener("click", () => this.togglePlay());
    document.getElementById("btnPrev").addEventListener("click", () => this.stepTrack(-1));
    document.getElementById("btnNext").addEventListener("click", () => this.stepTrack(1));
    document.getElementById("miniPlay")?.addEventListener("click", e => { e.stopPropagation(); this.togglePlay(); });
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
    document.getElementById("volBar").addEventListener("input", (e) => { this.audio.volume = Number(e.target.value); });
    document.getElementById("seekBar").addEventListener("input", (e) => { if (this.audio.duration) this.audio.currentTime = Number(e.target.value); });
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
    document.getElementById("btnCancelTrack")?.addEventListener("click", () => {
      window.EditAndStampPlugin?.resetTrackForm();
      this.navigate("home");
    });
    this.audio.addEventListener("loadedmetadata", () => {
      document.getElementById("seekBar").max = this.audio.duration || 100;
      document.getElementById("timeDur").textContent = Utils.fmtTime(this.audio.duration);
    });
    this.audio.addEventListener("timeupdate", () => this.onTimeUpdate());
    this.audio.addEventListener("play", () => {
      this.setPlayButton(true);
    });
    this.audio.addEventListener("playing", () => {
      if (this.preview || this.playCounted || !this.currentTrackId) return;
      const track = Store.state.tracks.find(t => t.id === this.currentTrackId);
      if (!track) return;
      this.playCounted = true;
      Store.recordPlay(track);
      window.FirebaseSyncPlugin?.recordPlay(track.id);
      this.renderNowBadges(track);
      this.hooks.onTrackPlay.forEach(fn => fn(track));
    });
    this.audio.addEventListener("error", () => {
      if (this.audio.getAttribute("src")) Utils.toast("音源を再生できません。ファイル形式やダウンロード元を確認してください。");
    });
    this.audio.addEventListener("pause", () => this.setPlayButton(false));
    this.audio.addEventListener("ended", () => this.onTrackEnded());
  },

  navigate(view) {
    if (view === "uploadTrack" && window.AuthzPlugin && !AuthzPlugin.canPublish()) {
      alert("楽曲を投稿するには、管理者承認済みのアーティスト登録が必要です。");
      window.EditAndStampPlugin?.openMyArtistOrRequest().catch(err => alert(err.message));
      return;
    }
    if (view === "approvals" && !window.AuthzPlugin?.isAdmin()) view = "home";
    if (view === "uploadTrack" && !window.EditAndStampPlugin?.editingTrackId) this.renderArtistSelect();
    if (view === "nowPlaying" && this.currentTrackId) this.syncPlayerCover(Store.state.tracks.find(t => t.id === this.currentTrackId));
    document.body.classList.toggle("player-expanded", view === "nowPlaying");
    if (view === "account") window.Preferences?.syncControls();
    const currentVisible = document.querySelector("#mainView > section:not(.hidden)");
    if (view === "nowPlaying" && currentVisible?.id !== "view-nowPlaying" && !this.openingLyrics) this.setLyricsVisible(false);
    if (currentVisible && view === "nowPlaying") {
      this.prevView = currentVisible.id.replace("view-", "") || "home";
    }
    document.querySelectorAll("#mainView > section").forEach(sec => sec.classList.add("hidden"));
    const target = document.getElementById(`view-${view}`);
    if (target) target.classList.remove("hidden");
    document.querySelectorAll("#sidebarNav .nav-btn, #mobileNav .nav-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === view);
      if (btn.dataset.view === view) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (view === "home") this.renderHome();
    if (view === "newReleases") this.renderNewReleases();
    if (view === "library") this.renderLibraryContent();
    if (view === "search") window.SearchPlugin?.applyFilters();
    if (view === "approvals") window.FirebaseSyncPlugin?.renderRequests();
  },

  renderAll() {
    this.renderHome();
    this.renderNewReleases();
    this.renderLibraryContent();
    this.renderArtistSelect();
    window.SearchPlugin?.applyFilters();
    this.hydrateCoverUrls();
    const current = Store.state.tracks.find(t => t.id === this.currentTrackId);
    if (current) this.renderNowBadges(current);
    this.hooks.onRender.forEach(fn => fn(this));
  },

  renderNowBadges(track) {
    document.getElementById("nowBadges").innerHTML = [
      StorageEngine.savedIds.has(track.id) ? "DL済" : "未DL",
      track.album || "Single",
      track.genre,
      track.bpm ? `${track.bpm} BPM` : "",
      `再生 ${Store.getPlayCount(track)}回`,
      `あなたの再生 ${Store.getPersonalPlayCount(track.id)}回`,
      `あなたの合計 ${Store.state.totalPlayCount || 0}回`
    ].filter(Boolean).map(x => `<span class="badge">${Utils.esc(x)}</span>`).join("");
  },

  trackCardHtml(t, idx, { showLibBtn = true } = {}) {
    const artist = Store.getArtist(t.artistId);
    const isSaved = StorageEngine.savedIds.has(t.id);
    const isSyncing = StorageEngine.syncingIds.has(t.id);
    const inLib = Store.isInLibrary(t.id);
    const plays = Store.getPlayCount(t);

    const statusBadge = isSyncing
      ? `<span class="badge badge-syncing">取得中...</span>`
      : (isSaved ? `<span class="badge badge-cached">DL済</span>` : `<span class="badge">未DL</span>`);

    return `
      <div class="track-card" data-action="track" data-track-id="${Utils.esc(t.id)}" role="button" tabindex="0">
        <button type="button" class="more-btn" title="メニュー" data-action="menu" data-track-id="${Utils.esc(t.id)}">⋮</button>
        <div class="cover-wrap">
          ${this.coverImgHtml(t, "No Cover")}
        </div>
        <div class="card-title">${Utils.esc(t.title)}</div>
        <div class="card-meta">${Utils.esc(artist.name)} · ${Utils.esc(t.album || "Single")}</div>
        <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
          ${statusBadge}
          ${inLib ? `<span class="badge badge-lib">ライブラリ</span>` : ""}
          ${t.genre ? `<span class="badge">${Utils.esc(t.genre)}</span>` : ""}
          ${plays > 0 ? `<span class="badge">▶ ${plays}</span>` : ""}
        </div>
        ${showLibBtn ? `
          <div class="card-actions" data-action="ignore">
            <button type="button" class="btn btn-sm card-library ${inLib ? "btn-ok" : "btn-ghost"}" aria-label="${inLib ? "ライブラリから削除" : "ライブラリに追加"}" title="${inLib ? "ライブラリから削除" : "ライブラリに追加"}" data-action="library" data-track-id="${Utils.esc(t.id)}">
              <svg class="icon" aria-hidden="true"><use href="#icon-${inLib ? "check" : "plus"}"></use></svg>
            </button>
            <button type="button" class="btn btn-sm btn-ghost card-play" aria-label="再生" title="再生" data-action="card-play" data-track-id="${Utils.esc(t.id)}"><svg class="icon" aria-hidden="true"><use href="#icon-play"></use></svg><span>再生</span></button>
            <button type="button" class="btn btn-sm ${isSaved ? "btn-danger" : "btn-ghost"} card-download" ${isSyncing ? "disabled" : ""} aria-label="${isSyncing ? "ダウンロード中" : (isSaved ? "ダウンロードを削除" : "ダウンロード")}" title="${isSyncing ? "ダウンロード中" : (isSaved ? "ダウンロードを削除" : "ダウンロード")}" data-action="${isSaved ? "remove-cache" : "download"}" data-track-id="${Utils.esc(t.id)}"><svg class="icon" aria-hidden="true"><use href="#icon-${isSaved ? "trash" : "download"}"></use></svg></button>
          </div>
        ` : ""}
      </div>
    `;
  },

  renderHome() {
    const recGrid = document.getElementById("homeRecGrid");
    const popGrid = document.getElementById("homePopularGrid");
    const recTitle = document.getElementById("recTitle");
    if (!recGrid || !popGrid) return;

    const tracks = Store.state.tracks;
    if (!tracks.length) {
      recGrid.innerHTML = Utils.emptyState("まだ楽曲がありません。", "新しい音楽が投稿されると、ここに表示されます。");
      popGrid.innerHTML = Utils.emptyState("人気の楽曲はこれから。", "再生された楽曲がここに集まります。", "spark");
      return;
    }

    const genreEntries = Object.entries(Store.state.genreCounts).sort((a, b) => b[1] - a[1]);
    const recLimit = tracks.length <= 6 ? Math.ceil(tracks.length / 2) : 6;
    let candidates = [];
    if (genreEntries.length) {
      const topGenre = genreEntries[0][0];
      const sameGenre = tracks.map((t, idx) => ({ t, idx })).filter(({ t }) => t.genre === topGenre);
      if (sameGenre.length) {
        candidates = Utils.shuffle(sameGenre).slice(0, recLimit);
        recTitle.textContent = `あなたへのおすすめ（${topGenre}）`;
      }
    }
    if (!candidates.length) {
      candidates = Utils.shuffle(tracks.map((t, idx) => ({ t, idx }))).slice(0, recLimit);
      recTitle.textContent = "あなたへのおすすめ（ランダム）";
    }
    recGrid.innerHTML = candidates.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("");

    const recommended = new Set(candidates.map(({ t }) => t.id));
    const popular = tracks
      .map((t, idx) => ({ t, idx, plays: Store.getPlayCount(t) }))
      .filter(({ t }) => !recommended.has(t.id))
      .sort((a, b) => b.plays - a.plays || (b.t.createdAt || 0) - (a.t.createdAt || 0))
      .slice(0, 6);
    popGrid.innerHTML = popular.length ? popular.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("") : `<div class="empty">おすすめ以外の人気楽曲はまだありません。</div>`;
  },

  renderNewReleases() {
    const grid = document.getElementById("newReleasesGrid");
    if (!grid) return;
    if (!Store.state.tracks.length) { grid.innerHTML = Utils.emptyState("まだ楽曲がありません。", "新着の楽曲が投稿されると、ここに表示されます。", "spark"); return; }
    const sorted = Store.state.tracks.map((t, idx) => ({ t, idx })).sort((a, b) => (b.t.createdAt || 0) - (a.t.createdAt || 0));
    grid.innerHTML = sorted.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("");
  },

  renderLibraryContent() {
    const box = document.getElementById("libContent");
    if (!box) return;
    const cat = this.activeLibCat;
    const libTracks = Store.state.tracks
      .map((t, idx) => ({ t, idx, addedAt: Store.state.myLibraryAddedAt[t.id] || 0 }))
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
      const dl = Store.state.tracks.map((t, idx) => ({ t, idx })).filter(({ t }) => StorageEngine.savedIds.has(t.id));
      box.innerHTML = dl.length ? `<div class="grid-cards">${dl.map(({ t, idx }) => this.trackCardHtml(t, idx)).join("")}</div>` : `<div class="empty">ダウンロード済みの楽曲はまだありません。</div>`;
      return;
    }
    if (cat === "artists") {
      if (!Store.state.artists.length) { box.innerHTML = `<div class="empty">承認済みのアーティストはまだありません。</div>`; return; }
      box.innerHTML = `<div class="grid-cards">${Store.state.artists.map(a => `
        <div class="artist-card" data-action="artist" data-artist-id="${Utils.esc(a.id)}" role="button" tabindex="0">
          <div class="cover-wrap">${a.photoUrl ? `<img src="${Utils.esc(a.photoUrl)}" alt="" onerror="this.parentElement.textContent='No Photo'">` : "No Photo"}</div>
          <div class="card-title" style="text-align:center;">${Utils.esc(a.name)}</div>
          <div class="card-meta" style="text-align:center;">${Utils.esc(a.bio || "")}</div>
        </div>
      `).join("")}</div>`;
      return;
    }
    if (cat === "albums") {
      const albums = new Map();
      (libTracks.length ? libTracks : Store.state.tracks.map((t, idx) => ({ t, idx }))).forEach(({ t }) => {
        const key = t.album || "Single";
        if (!albums.has(key)) albums.set(key, { name: key, track: t, count: 0 });
        albums.get(key).count++;
      });
      const list = [...albums.values()];
      box.innerHTML = list.length ? `<div class="grid-cards">${list.map(al => `
        <div class="track-card" data-action="album" data-album="${Utils.esc(al.name)}" role="button" tabindex="0">
          <div class="cover-wrap">${this.coverImgHtml(al.track, "Album")}</div>
          <div class="card-title">${Utils.esc(al.name)}</div>
          <div class="card-meta">${al.count} 曲</div>
        </div>
      `).join("")}</div>` : `<div class="empty">アルバムはありません。</div>`;
      return;
    }
    if (cat === "genres") {
      const genres = new Map();
      (libTracks.length ? libTracks : Store.state.tracks.map((t, idx) => ({ t, idx }))).forEach(({ t }) => {
        const g = t.genre || "Other";
        genres.set(g, (genres.get(g) || 0) + 1);
      });
      const list = [...genres.entries()];
      box.innerHTML = list.length ? `<div class="lib-cats">${list.map(([g, c]) => `
        <button type="button" class="lib-cat-btn" data-action="genre" data-genre="${Utils.esc(g)}">
          <span>${Utils.esc(g)}</span><span class="badge">${c}</span>
        </button>
      `).join("")}</div>` : `<div class="empty">ジャンル情報はありません。</div>`;
      return;
    }
    if (cat === "playlists") window.PlaylistPlugin?.renderInto(box);
  },

  renderArtistSelect() {
    const sel = document.getElementById("tArtistId");
    const allowed = window.AuthzPlugin ? AuthzPlugin.getPublishableArtists() : Store.state.artists;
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
    this.queue = null;
    this.preview = false;
    this.playCounted = false;
    Store.state.currentTrackIndex = -1;
    Store.state.parsedLyrics = [];
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.setPlayButton(false);
    document.getElementById("pTitle").textContent = "未選択";
    document.getElementById("pArtist").textContent = "—";
    document.getElementById("miniPlayer")?.classList.add("hidden");
    document.body.classList.remove("has-track");
    if (document.getElementById("miniTitle")) document.getElementById("miniTitle").textContent = "未選択";
    if (document.getElementById("miniArtist")) document.getElementById("miniArtist").textContent = "—";
    document.getElementById("nowTitle").textContent = "再生中の曲はありません";
    document.getElementById("nowArtist").textContent = "—";
    document.getElementById("nowDesc").textContent = "";
    document.getElementById("nowBadges").innerHTML = "";
    document.getElementById("timeCur").textContent = "0:00";
    document.getElementById("timeDur").textContent = "0:00";
    document.getElementById("seekBar").value = 0;
    this.syncPlayerCover(null);
    this.renderLyrics();
    this.setLyricsVisible(false);
  },

  async playTrack(index, { keepQueue = false } = {}) {
    const t = Store.state.tracks[index];
    if (!t) return;
    const request = ++this.playRequest;
    if (!keepQueue) this.queue = null;
    if (this.currentTrackId !== t.id) this.setLyricsVisible(false);
    this.currentTrackId = t.id;
    this.preview = false;
    this.playCounted = false;
    Store.state.currentTrackIndex = index;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    const artist = Store.getArtist(t.artistId);
    document.getElementById("pTitle").textContent = t.title;
    document.getElementById("pArtist").textContent = artist.name;
    document.getElementById("miniTitle").textContent = t.title;
    document.getElementById("miniArtist").textContent = artist.name;
    document.getElementById("miniPlayer")?.classList.remove("hidden");
    document.body.classList.add("has-track");
    this.syncPlayerCover(t);
    document.getElementById("nowTitle").textContent = t.title;
    document.getElementById("nowArtist").textContent = artist.name;
    document.getElementById("nowDesc").textContent = t.description || "";
    this.renderNowBadges(t);

    Store.state.parsedLyrics = Utils.parseLyrics(t.lyrics);
    this.activeLyricIndex = -1;
    this.renderLyrics();

    let blob;
    try {
      blob = await StorageEngine.getAudioBlob(t.id);
      if (!blob && StorageEngine.resolveSourceUrl(t)) blob = await StorageEngine.fetchAndCacheTrack(t);
      if (!blob) blob = await StorageEngine.getAudioBlob(t.id);
    } catch (err) {
      if (request !== this.playRequest) return;
      console.warn("[ISMusic:play] audio fetch failed", err);
      try { blob = await StorageEngine.getAudioBlob(t.id); } catch (cacheErr) { console.warn("[ISMusic:play] cache failed", cacheErr); }
      if (!blob) Utils.toast(`音源を取得できません: ${err.message}`);
    }
    if (request !== this.playRequest) return;
    const coverBlob = await StorageEngine.getCoverBlob(t.id).catch(err => { console.warn("[ISMusic:play] cover cache failed", err); return null; });
    if (request !== this.playRequest) return;
    if (coverBlob) {
      if (this.coverObjectUrls[t.id]) URL.revokeObjectURL(this.coverObjectUrls[t.id]);
      this.coverObjectUrls[t.id] = URL.createObjectURL(coverBlob);
      this.syncPlayerCover(t);
    }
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
  },

  async saveTrackOnly(trackId, { forceRefetch = false } = {}) {
    const track = Store.state.tracks.find(t => t.id === trackId);
    if (!track) return;
    if (StorageEngine.syncingIds.has(trackId)) return;
    try {
      if (forceRefetch) {
        if (this.coverObjectUrls[trackId]) {
          URL.revokeObjectURL(this.coverObjectUrls[trackId]);
          delete this.coverObjectUrls[trackId];
        }
        await StorageEngine.removeTrackCache(trackId);
      }
      await StorageEngine.fetchAndCacheTrack(track);
      await this.hydrateCoverUrls([track]);
    } catch (err) {
      Utils.toast(`ダウンロード失敗: ${err.message}`);
    }
  },

  renderLyrics() {
    const box = document.getElementById("lyricsContainer");
    const lines = Store.state.parsedLyrics;
    if (!lines.length) { box.innerHTML = `<div class="empty">歌詞は登録されていません。</div>`; return; }
    box.innerHTML = lines.map((l, i) => `
      <div class="lyric-line" data-idx="${i}" data-action="lyric" data-index="${i}" role="button" tabindex="0">
        ${l.time !== null ? `<span class="lyric-time">${Utils.fmtTime(l.time)}</span>` : ""}
        ${Utils.esc(l.text)}
      </div>
    `).join("");
  },
  seekToLyric(idx) {
    const l = Store.state.parsedLyrics[idx];
    if (!l || l.time === null) return;
    this.audio.currentTime = l.time;
    this.audio.play().catch(err => Utils.toast(`再生できません: ${err.message}`));
  },
  onTimeUpdate() {
    const cur = this.audio.currentTime;
    document.getElementById("seekBar").value = cur;
    document.getElementById("timeCur").textContent = Utils.fmtTime(cur);
    const lines = Store.state.parsedLyrics;
    if (!lines.length) return;
    let nextIdx = -1;
    let nextTime = -1;
    for (let i = 0; i < lines.length; i++) {
      const time = lines[i].time;
      if (time !== null && cur >= time && time >= nextTime) { nextIdx = i; nextTime = time; }
    }
    if (nextIdx !== this.activeLyricIndex) {
      this.activeLyricIndex = nextIdx;
      document.querySelectorAll("#lyricsContainer .lyric-line").forEach((el, i) => {
        const active = i === nextIdx;
        el.classList.toggle("active", active);
        if (active) el.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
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
    const queue = this.queue?.filter(id => Store.state.tracks.some(t => t.id === id));
    const ids = queue?.length ? queue : Store.state.tracks.map(t => t.id);
    if (!ids.length) return;
    if (this.queue && !queue?.length) this.queue = null;
    const current = ids.indexOf(this.currentTrackId);
    if (automatic && (window.Preferences?.repeat || "off") === "off" && current >= 0 && current + delta >= ids.length) return;
    const next = current === -1 ? (delta < 0 ? ids.length - 1 : 0) : (current + delta + ids.length) % ids.length;
    const index = Store.state.tracks.findIndex(t => t.id === ids[next]);
    if (index !== -1) this.playTrack(index, { keepQueue: true });
  }
};