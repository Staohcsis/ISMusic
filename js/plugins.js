const TrackMenu = {
  el: document.getElementById("trackMenu"),
  closeListener: null,
  closeTimer: null,
  open(e, trackId, anchor = e.currentTarget) {
    const track = Store.state.tracks.find(t => t.id === trackId);
    if (!track) return;
    if (this.closeTimer) clearTimeout(this.closeTimer);
    if (this.closeListener) document.removeEventListener("click", this.closeListener);
    this.closeListener = null;
    const isSaved = StorageEngine.savedIds.has(trackId);
    const inLib = Store.isInLibrary(trackId);
    const canEdit = window.AuthzPlugin?.canEditTrack(track);
    const canDelete = window.AuthzPlugin?.canDeleteTrack(track);

    const items = [];
    items.push(`<button type="button" data-act="lib">${inLib ? "ライブラリから削除" : "ライブラリに登録"}</button>`);
    if (!isSaved) items.push(`<button type="button" data-act="save">ダウンロード（再生用保存）</button>`);
    else items.push(`<button type="button" data-act="removeCache" class="danger">ダウンロード削除</button>`);
    items.push(`<button type="button" data-act="pl">プレイリストに追加</button>`);
    if (canEdit) items.push(`<button type="button" data-act="edit">楽曲を編集</button>`);
    if (canDelete) items.push(`<button type="button" data-act="delete" class="danger">楽曲を削除</button>`);

    this.el.innerHTML = items.join("");
    const rect = anchor.getBoundingClientRect();
    this.el.classList.remove("hidden");
    const width = this.el.offsetWidth;
    const height = this.el.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const below = rect.bottom + 6;
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6);
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;

    this.el.querySelectorAll("button").forEach(btn => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.act;
        this.el.classList.add("hidden");
        if (this.closeListener) { document.removeEventListener("click", this.closeListener); this.closeListener = null; }
        if (act === "lib") Store.toggleLibrary(trackId);
        if (act === "save") await App.saveTrackOnly(trackId);
        if (act === "removeCache") await App.removeDownload(trackId);
        if (act === "pl") window.PlaylistPlugin?.addToPlaylistPrompt(trackId);
        if (act === "edit") window.EditAndStampPlugin?.openEditTrack(trackId);
        if (act === "delete") await window.EditAndStampPlugin?.deleteTrack(trackId);
      });
    });
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.closeListener = ev => {
        if (!this.el.contains(ev.target)) {
          this.el.classList.add("hidden");
          document.removeEventListener("click", this.closeListener);
          this.closeListener = null;
        }
      };
      document.addEventListener("click", this.closeListener);
    }, 0);
  }
};

const SearchPlugin = {
  filters: { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "", albumId: "", type: "all" },
  init() {
    const sync = () => {
      this.filters.q = (document.getElementById("fQuery")?.value || "").trim().toLowerCase();
      this.filters.genre = document.getElementById("fGenre")?.value || "";
      this.filters.bpmMin = document.getElementById("fBpmMin")?.value || "";
      this.filters.bpmMax = document.getElementById("fBpmMax")?.value || "";
      this.filters.sort = document.getElementById("fSort")?.value || "newest";
      this.filters.artistId = "";
      this.filters.album = "";
      this.filters.albumId = "";
      this.applyFilters();
    };
    document.querySelectorAll("[data-search-type]").forEach(button => button.addEventListener("click", () => {
      this.filters.type = button.dataset.searchType;
      this.applyFilters();
    }));
    ["fQuery", "fGenre", "fBpmMin", "fBpmMax", "fSort"].forEach(id => {
      document.getElementById(id)?.addEventListener("input", sync);
      document.getElementById(id)?.addEventListener("change", sync);
    });
    document.getElementById("fClear")?.addEventListener("click", () => {
      this.filters = { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "", albumId: "", type: "all" };
      ["fQuery", "fBpmMin", "fBpmMax"].forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
      if (document.getElementById("fGenre")) document.getElementById("fGenre").value = "";
      if (document.getElementById("fSort")) document.getElementById("fSort").value = "newest";
      this.applyFilters();
    });
  },
  setFilter(values) {
    this.filters = { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "", albumId: "", type: "all", ...values };
    for (const [id, value] of Object.entries({ fQuery: this.filters.q, fGenre: this.filters.genre, fBpmMin: "", fBpmMax: "", fSort: "newest" })) {
      const el = document.getElementById(id); if (el) el.value = value;
    }
    App.navigate("search");
  },
  filterByArtist(artistId) { this.setFilter({ artistId }); },
  filterByGenre(genre) { this.setFilter({ genre }); },
  filterByAlbum(album, artistId = "", albumId = "") { this.setFilter({ album, artistId, albumId }); },
  filterByQuery(q) { this.setFilter({ q: q.toLowerCase() }); },
  matchesQuery(query, ...values) {
    const normalize = value => String(value || "").normalize("NFKC").toLocaleLowerCase();
    const normalized = normalize(query);
    return !normalized || values.some(value => normalize(value).includes(normalized));
  },
  searchNameOrder(a, b, query) {
    const normalize = value => String(value || "").normalize("NFKC").toLocaleLowerCase();
    const term = normalize(query);
    const aName = normalize(a.name), bName = normalize(b.name);
    const aScore = aName === term ? 2 : (aName.startsWith(term) ? 1 : 0);
    const bScore = bName === term ? 2 : (bName.startsWith(term) ? 1 : 0);
    return bScore - aScore || aName.localeCompare(bName, "ja");
  },
  applyFilters() {
    const grid = document.getElementById("searchGrid");
    if (!grid) return;
    const type = this.filters.type || "all";
    document.querySelectorAll("[data-search-type]").forEach(button => {
      const active = button.dataset.searchType === type;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const genreSel = document.getElementById("fGenre");
    if (genreSel) {
      const cur = this.filters.genre;
      const genres = [...new Set(Store.availableTracks().map(t => t.genre).filter(Boolean))];
      genreSel.innerHTML = `<option value="">全ジャンル</option>` + genres.map(g => `<option value="${Utils.esc(g)}">${Utils.esc(g)}</option>`).join("");
      genreSel.value = genres.includes(cur) ? cur : "";
    }
    const minB = !this.filters.bpmMin ? -Infinity : Number(this.filters.bpmMin);
    const maxB = !this.filters.bpmMax ? Infinity : Number(this.filters.bpmMax);
    const hasTrackFilters = Boolean(this.filters.genre || this.filters.bpmMin || this.filters.bpmMax || this.filters.artistId || this.filters.album || this.filters.albumId);
    const query = String(this.filters.q || "").trim();
    const showArtists = type === "artists" || (type === "all" && query && !hasTrackFilters);
    const showAlbums = type === "albums" || (type === "all" && query && !hasTrackFilters);
    const showTracks = type === "all" || type === "tracks";
    ["fGenre", "fBpmMin", "fBpmMax", "fSort"].forEach(id => {
      const control = document.getElementById(id);
      if (control) control.disabled = type === "artists" || type === "albums";
    });
    const artistItems = showArtists ? Store.availableArtists().filter(artist => this.matchesQuery(query, artist.name, artist.bio)).sort((a, b) => this.searchNameOrder(a, b, query)) : [];
    const albumItems = showAlbums ? Store.getAlbums().filter(album => this.matchesQuery(query, album.name, album.description, Store.getArtist(album.artistId).name)).sort((a, b) => this.searchNameOrder(a, b, query)) : [];
    const setGroup = (groupId, gridId, items, render) => {
      const group = document.getElementById(groupId);
      const target = document.getElementById(gridId);
      if (group) group.classList.toggle("hidden", !items.length);
      if (target) target.innerHTML = items.map(render).join("");
    };
    setGroup("searchArtistGroup", "searchArtistsGrid", artistItems, artist => App.artistCardHtml(artist));
    setGroup("searchAlbumGroup", "searchAlbumsGrid", albumItems, album => App.albumCardHtml(album));
    const items = Store.availableTracks().map(track => ({ track, origIndex: Store.state.tracks.indexOf(track) })).filter(({ track }) => {
      if (!showTracks) return false;
      if (this.filters.artistId && track.artistId !== this.filters.artistId) return false;
      if (this.filters.genre && track.genre !== this.filters.genre) return false;
      if (this.filters.albumId || this.filters.album) {
        if (this.filters.albumId || this.filters.artistId) {
          const album = Store.getAlbum(this.filters.albumId || "", this.filters.artistId, this.filters.album);
          if (album ? !Store.trackInAlbum(track, album) : this.filters.albumId || (track.album || "Single") !== this.filters.album) return false;
        } else if (!Store.getAlbums(track.artistId).some(album => album.name === this.filters.album && Store.trackInAlbum(track, album))) return false;
      } else if (!Store.isOffline() && !Store.isSingle(track)) return false;
      const bpm = Number(track.bpm);
      if (minB > -Infinity && (!bpm || bpm < minB)) return false;
      if (maxB < Infinity && (!bpm || bpm > maxB)) return false;
      const trackAlbums = Store.trackAlbums(track);
      if (query && !this.matchesQuery(query, track.title, track.albumId ? "" : track.album, track.genre, track.description, track.lyrics, Store.getArtist(track.artistId).name, ...trackAlbums.flatMap(album => [album.name, album.description]))) return false;
      return true;
    });
    items.sort((a, b) => {
      if (this.filters.sort === "popular") return Store.getPlayCount(b.track) - Store.getPlayCount(a.track);
      if (this.filters.sort === "bpmAsc") return (a.track.bpm || 9999) - (b.track.bpm || 9999);
      if (this.filters.sort === "bpmDesc") return (b.track.bpm || -1) - (a.track.bpm || -1);
      if (this.filters.sort === "title") return a.track.title.localeCompare(b.track.title, "ja");
      return (b.track.createdAt || 0) - (a.track.createdAt || 0);
    });
    const trackHeading = document.getElementById("searchTrackHeading");
    trackHeading?.classList.toggle("hidden", !items.length || (!artistItems.length && !albumItems.length));
    if (items.length) grid.innerHTML = items.map(({ track, origIndex }) => App.trackCardHtml(track, origIndex)).join("");
    else if (type === "tracks" || (type === "all" && !artistItems.length && !albumItems.length)) {
      grid.innerHTML = Utils.emptyState(type === "tracks" ? "条件に合う楽曲がありません。" : (query && !hasTrackFilters ? "条件に合う楽曲・アルバム・アーティストがありません。" : "条件に合う楽曲がありません。"), "キーワードやジャンルを変えて検索してみてください。", "search");
    } else if (type === "artists" && !artistItems.length) {
      grid.innerHTML = Utils.emptyState("条件に合うアーティストがありません。", "キーワードを変えて検索してみてください。", "search");
    } else if (type === "albums" && !albumItems.length) {
      grid.innerHTML = Utils.emptyState("条件に合うアルバムがありません。", "キーワードを変えて検索してみてください。", "search");
    } else grid.innerHTML = "";
  }
};
window.SearchPlugin = SearchPlugin;
App.hooks.onInit.push(() => SearchPlugin.init());

const PlaylistPlugin = {
  PLAYLIST_KEY: "ismusic_v2_playlists",
  playlists: [],
  init() {
    try {
      const uid = Store.state.currentUser?.uid;
      const key = Store.personalKey(this.PLAYLIST_KEY);
      const legacy = uid && Store.claimLegacy(uid);
      const raw = key ? localStorage.getItem(key) || (legacy && localStorage.getItem(this.PLAYLIST_KEY)) : null;
      this.playlists = raw ? this.validPlaylists(JSON.parse(raw)) : [{ id: "pl_default", name: "お気に入り", trackIds: [] }];
    } catch (err) { console.warn("playlist load failed", err); this.reset(); }
  },
  validPlaylists(items) {
    if (!Array.isArray(items)) return [];
    return items.filter(item => item?.id && typeof item.name === "string").map(item => ({ id: item.id, name: item.name, trackIds: Array.isArray(item.trackIds) ? [...new Set(item.trackIds.filter(id => typeof id === "string"))] : [] }));
  },
  applyCloudPlaylists(items) {
    this.playlists = this.validPlaylists(items);
    if (!this.playlists.length) {
      const raw = localStorage.getItem(Store.personalKey(this.PLAYLIST_KEY));
      const previous = raw ? this.validPlaylists(JSON.parse(raw)) : null;
      if (!previous || previous.some(item => item.id === "pl_default" && !item.trackIds.length)) this.reset();
    }
    this.save(false);
  },
  reset() { this.playlists = [{ id: "pl_default", name: "お気に入り", trackIds: [] }]; },
  libraryTrackIds(pl) {
    const tracks = new Set(Store.availableTracks().filter(track => Store.isInLibrary(track.id)).map(track => track.id));
    return pl.trackIds.filter(id => tracks.has(id));
  },
  save(sync = true) {
    const key = Store.personalKey(this.PLAYLIST_KEY);
    if (!key) return;
    try {
      if (sync) {
        const previous = this.validPlaylists(JSON.parse(localStorage.getItem(key) || "[]"));
        previous.filter(item => !this.playlists.some(current => current.id === item.id)).forEach(item => Store.queueLibraryChange("playlists", item.id, null));
        this.playlists.filter(item => JSON.stringify(item) !== JSON.stringify(previous.find(old => old.id === item.id))).forEach(item => {
          Store.queueLibraryChange("playlists", item.id, { name: item.name, trackIds: item.trackIds, updatedAt: Date.now() });
        });
      }
      localStorage.setItem(key, JSON.stringify(this.playlists));
    } catch (err) { console.warn("playlist save failed", err); }
  },
  renderInto(box) {
    box.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:16px;">
        <input type="text" id="newPlName" placeholder="新しいプレイリスト名" style="max-width:260px;flex:1;" />
        <button type="button" class="btn" id="btnCreatePl">作成</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${this.playlists.map(pl => {
          const count = this.libraryTrackIds(pl).length;
          return `
            <div class="form-card" style="max-width:none;padding:16px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div><strong>${Utils.esc(pl.name)}</strong><span class="badge" style="margin-left:8px;">${count} 曲</span></div>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn btn-sm" data-action="playlist-play" data-playlist-id="${Utils.esc(pl.id)}">▶ 再生</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-action="playlist-delete" data-playlist-id="${Utils.esc(pl.id)}">削除</button>
                </div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
    document.getElementById("btnCreatePl")?.addEventListener("click", () => {
      const name = document.getElementById("newPlName").value.trim();
      if (!name) return;
      this.playlists.push({ id: Utils.uid("pl"), name, trackIds: [] });
      this.save();
      App.renderLibraryContent();
    });
  },
  addToPlaylistPrompt(trackId) {
    if (!this.playlists.length) this.init();
    const ans = prompt(`追加するプレイリスト番号:\n${this.playlists.map((p, i) => `${i + 1}: ${p.name}`).join("\n")}`, "1");
    const pl = this.playlists[Number(ans) - 1];
    if (!pl) return;
    if (!pl.trackIds.includes(trackId)) pl.trackIds.push(trackId);
    this.save();
    Utils.toast(`「${pl.name}」に追加しました`);
  },
  play(plId) {
    const pl = this.playlists.find(p => p.id === plId);
    if (!pl || !pl.trackIds.length) return;
    const ids = this.libraryTrackIds(pl);
    if (!ids.length) return Utils.toast("プレイリストに再生できる曲がありません。");
    App.queue = ids;
    const idx = Store.state.tracks.findIndex(t => t.id === ids[0]);
    if (idx !== -1) App.playTrack(idx, { keepQueue: true });
  },
  del(plId) {
    const pl = this.playlists.find(p => p.id === plId);
    if (!Utils.confirmDanger(`「${pl?.name || "このプレイリスト"}」を削除しますか？`, "プレイリスト内の楽曲自体は削除されません。")) return;
    this.playlists = this.playlists.filter(p => p.id !== plId);
    this.save();
    App.renderLibraryContent();
  }
};
window.PlaylistPlugin = PlaylistPlugin;
App.hooks.onInit.push(() => PlaylistPlugin.init());

const AlbumPlugin = {
  editingId: null,
  artistId: "",
  selected: new Set(),
  coverUrl: "",
  coverFileName: "",
  busy: false,

  init() {
    document.getElementById("albumArtistId")?.addEventListener("change", e => {
      this.artistId = e.target.value;
      this.selected.clear();
      this.renderTracks();
    });
    document.getElementById("albumTrackChoices")?.addEventListener("change", e => {
      const id = e.target.dataset.albumTrack;
      if (!id) return;
      if (e.target.checked) this.selected.add(id); else this.selected.delete(id);
    });
    document.getElementById("albumCoverFile")?.addEventListener("change", e => {
      const file = e.target.files[0];
      const preview = document.getElementById("albumCoverPreview");
      if (!file || !preview) return;
      const reader = new FileReader();
      reader.onload = () => { preview.src = reader.result; preview.classList.remove("hidden"); };
      reader.readAsDataURL(file);
    });
    document.getElementById("albumForm")?.addEventListener("submit", e => { e.preventDefault(); this.save(); });
  },

  openCreate(artistId = "", name = "") {
    const artist = Store.state.artists.find(item => item.id === artistId && AuthzPlugin.canEditArtist(item)) || Store.state.artists.find(item => AuthzPlugin.canEditArtist(item));
    if (!artist) return Utils.toast("アルバムを作成できるのはアーティスト本人です。", { type: "error" });
    this.editingId = null;
    this.artistId = artist.id;
    const legacy = name ? Store.getAlbums(artist.id).find(album => !album.id && album.name === name) : null;
    this.selected = new Set(legacy ? Store.albumTrackList(legacy).map(track => track.id) : []);
    this.coverUrl = ""; this.coverFileName = "";
    this.renderForm(name);
    App.navigate("editAlbum");
  },

  openEdit(album) {
    if (!album?.id || !AuthzPlugin.canEditArtist(Store.getArtist(album.artistId))) return;
    this.editingId = album.id;
    this.artistId = album.artistId;
    this.selected = new Set(Store.albumTrackList(album).map(track => track.id));
    this.coverUrl = album.coverUrl || ""; this.coverFileName = album.coverFileName || "";
    this.renderForm(album.name, album);
    App.navigate("editAlbum");
  },

  renderForm(name = "", album = null) {
    const form = document.getElementById("albumForm");
    if (!form) return;
    form.reset();
    document.getElementById("albumFormTitle").textContent = this.editingId ? "アルバムを編集" : "アルバムを作成";
    document.getElementById("albumName").value = name;
    document.getElementById("albumDescription").value = album?.description || "";
    const artist = document.getElementById("albumArtistId");
    artist.innerHTML = Store.state.artists.filter(item => AuthzPlugin.canEditArtist(item)).map(item => `<option value="${Utils.esc(item.id)}">${Utils.esc(item.name)}</option>`).join("");
    artist.value = this.artistId;
    artist.disabled = Boolean(this.editingId);
    const preview = document.getElementById("albumCoverPreview");
    if (this.coverUrl) preview.src = this.coverUrl; else preview.removeAttribute("src");
    preview.classList.toggle("hidden", !this.coverUrl);
    document.getElementById("albumCoverStatus").textContent = this.coverFileName ? `保存済み: ${this.coverFileName}` : "画像は未選択です。";
    this.renderTracks();
  },

  renderTracks() {
    const box = document.getElementById("albumTrackChoices");
    if (!box) return;
    const tracks = Store.state.tracks.filter(track => track.artistId === this.artistId && track.ownerId === Store.state.currentUser?.uid);
    const album = Store.state.albums.find(item => item.id === this.editingId);
    box.innerHTML = tracks.length ? tracks.map(track => {
      const number = Store.albumTrackNumber(album, track);
      return `<label class="album-choice"><input type="checkbox" data-album-track="${Utils.esc(track.id)}" ${this.selected.has(track.id) ? "checked" : ""}><span><strong>${Utils.esc(track.title)}</strong><small>${Utils.esc(Store.isSingle(track) ? "Single配信中" : "アルバム収録のみ")}</small></span><input type="number" min="1" max="999" placeholder="順番" aria-label="${Utils.esc(track.title)}のトラック番号" data-album-number="${Utils.esc(track.id)}" value="${number || ""}"></label>`;
    }).join("") : `<p class="hint">このアーティストの楽曲はまだありません。投稿した楽曲をあとから追加できます。</p>`;
  },

  async save() {
    if (this.busy) return;
    const name = document.getElementById("albumName").value.trim();
    const artist = Store.state.artists.find(item => item.id === this.artistId && AuthzPlugin.canEditArtist(item));
    if (!artist) return Utils.toast("アルバムを作成できるアーティストを選択してください。", { type: "error" });
    if (!name) return Utils.toast("アルバム名を入力してください。", { type: "error" });
    if (name.length > 100) return Utils.toast("アルバム名は100文字以内で入力してください。", { type: "error" });
    if (name === "Single") return Utils.toast("「Single」は単独の曲に使われる名前です。別のアルバム名を入力してください。", { type: "error" });
    if (Store.state.albums.some(item => item.id !== this.editingId && item.artistId === artist.id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return Utils.toast("同じ名前のアルバムがすでにあります。", { type: "error" });
    const db = window.FirebaseSyncPlugin?.db;
    if (!db) return Utils.toast("アルバムの保存にはログインが必要です。", { type: "error" });
    const numbers = new Map();
    for (const input of document.querySelectorAll("[data-album-number]")) {
      const id = input.dataset.albumNumber;
      if (!this.selected.has(id)) continue;
      const value = input.value.trim();
      const number = value ? Number(value) : null;
      if (number !== null && (!Number.isInteger(number) || number < 1 || number > 999)) return Utils.toast("トラック番号は1〜999の整数で入力してください。", { type: "error" });
      numbers.set(id, number);
    }
    const file = document.getElementById("albumCoverFile").files[0];
    this.busy = true;
    const button = document.getElementById("albumSubmit");
    button.disabled = true;
    try {
      const coverUrl = file ? await Utils.prepareImage(file) : this.coverUrl;
      if (coverUrl.length >= ISMusicConfig.maxFirestoreCoverLen) throw new Error("ジャケット画像が大きすぎます。");
      const trackIds = [...this.selected].filter(id => Store.state.tracks.some(track => track.id === id && track.artistId === artist.id && track.ownerId === Store.state.currentUser.uid));
      const previous = Store.state.albums.find(item => item.id === this.editingId);
      const trackNumbers = Object.fromEntries(trackIds.map(id => [id, numbers.has(id) ? numbers.get(id) : Store.albumTrackNumber(previous, Store.state.tracks.find(track => track.id === id))]).filter(([, number]) => number !== null));
      const album = { id: this.editingId || Utils.uid("album"), artistId: artist.id, ownerId: Store.state.currentUser.uid, name,
        description: document.getElementById("albumDescription").value.trim(), coverUrl, coverFileName: file?.name || this.coverFileName, trackIds, trackNumbers, updatedAt: Date.now() };
      if (!this.editingId) album.createdAt = album.updatedAt;
      const batch = db.batch();
      batch.set(db.collection("albums").doc(album.id), album, { merge: true });
      await batch.commit();
      Store.state.albums = [...Store.state.albums.filter(item => item.id !== album.id), album];
      Store.save();
      App.renderAll();
      App.openAlbum(album.id, album.artistId, album.name);
      Utils.toast(this.editingId ? "アルバムを更新しました" : "アルバムを作成しました");
    } catch (err) {
      console.error("album save failed", err);
      Utils.toast(`アルバムを保存できません: ${err.message}`, { type: "error" });
    } finally { this.busy = false; button.disabled = false; }
  },

  async delete(album) {
    if (!album?.id || !AuthzPlugin.canEditArtist(Store.getArtist(album.artistId)) || this.busy) return;
    if (!Utils.confirmDanger(`「${album.name}」を削除しますか？`, "収録曲や音源は削除されません。ほかのアルバムにも残ります。")) return;
    const db = window.FirebaseSyncPlugin?.db;
    if (!db) return Utils.toast("アルバムの削除にはログインが必要です。", { type: "error" });
    this.busy = true;
    try {
      await db.collection("albums").doc(album.id).delete();
      Store.state.albums = Store.state.albums.filter(item => item.id !== album.id);
      Store.save(); App.renderAll(); App.openArtist(album.artistId);
      Utils.toast("アルバムを削除しました");
    } catch (err) { console.error("album delete failed", err); Utils.toast(`アルバムを削除できません: ${err.message}`, { type: "error" }); }
    finally { this.busy = false; }
  }
};
window.AlbumPlugin = AlbumPlugin;
App.hooks.onInit.push(() => AlbumPlugin.init());