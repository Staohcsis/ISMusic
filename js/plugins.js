const TrackMenu = {
  el: document.getElementById("trackMenu"),
  open(e, trackId, anchor = e.currentTarget) {
    const track = Store.state.tracks.find(t => t.id === trackId);
    if (!track) return;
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
        if (act === "lib") Store.toggleLibrary(trackId);
        if (act === "save") await App.saveTrackOnly(trackId);
        if (act === "removeCache") await App.removeDownload(trackId);
        if (act === "pl") window.PlaylistPlugin?.addToPlaylistPrompt(trackId);
        if (act === "edit") window.EditAndStampPlugin?.openEditTrack(trackId);
        if (act === "delete") await window.EditAndStampPlugin?.deleteTrack(trackId);
      });
    });
    setTimeout(() => {
      const close = (ev) => { if (!this.el.contains(ev.target)) { this.el.classList.add("hidden"); document.removeEventListener("click", close); } };
      document.addEventListener("click", close);
    }, 0);
  }
};

const SearchPlugin = {
  filters: { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "" },
  init() {
    const sync = () => {
      this.filters.q = (document.getElementById("fQuery")?.value || "").trim().toLowerCase();
      this.filters.genre = document.getElementById("fGenre")?.value || "";
      this.filters.bpmMin = document.getElementById("fBpmMin")?.value || "";
      this.filters.bpmMax = document.getElementById("fBpmMax")?.value || "";
      this.filters.sort = document.getElementById("fSort")?.value || "newest";
      this.filters.artistId = "";
      this.filters.album = "";
      this.applyFilters();
    };
    ["fQuery", "fGenre", "fBpmMin", "fBpmMax", "fSort"].forEach(id => {
      document.getElementById(id)?.addEventListener("input", sync);
      document.getElementById(id)?.addEventListener("change", sync);
    });
    document.getElementById("fClear")?.addEventListener("click", () => {
      this.filters = { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "" };
      ["fQuery", "fBpmMin", "fBpmMax"].forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
      if (document.getElementById("fGenre")) document.getElementById("fGenre").value = "";
      if (document.getElementById("fSort")) document.getElementById("fSort").value = "newest";
      this.applyFilters();
    });
  },
  setFilter(values) {
    this.filters = { q: "", genre: "", bpmMin: "", bpmMax: "", sort: "newest", artistId: "", album: "", ...values };
    for (const [id, value] of Object.entries({ fQuery: this.filters.q, fGenre: this.filters.genre, fBpmMin: "", fBpmMax: "", fSort: "newest" })) {
      const el = document.getElementById(id); if (el) el.value = value;
    }
    App.navigate("search");
  },
  filterByArtist(artistId) { this.setFilter({ artistId }); },
  filterByGenre(genre) { this.setFilter({ genre }); },
  filterByAlbum(album) { this.setFilter({ album }); },
  filterByQuery(q) { this.setFilter({ q: q.toLowerCase() }); },
  applyFilters() {
    const grid = document.getElementById("searchGrid");
    if (!grid) return;
    const genreSel = document.getElementById("fGenre");
    if (genreSel) {
      const cur = this.filters.genre;
      const genres = [...new Set(Store.state.tracks.map(t => t.genre).filter(Boolean))];
      genreSel.innerHTML = `<option value="">全ジャンル</option>` + genres.map(g => `<option value="${Utils.esc(g)}">${Utils.esc(g)}</option>`).join("");
      genreSel.value = genres.includes(cur) ? cur : "";
    }
    const minB = this.filters.bpmMin === "" ? -Infinity : Number(this.filters.bpmMin);
    const maxB = this.filters.bpmMax === "" ? Infinity : Number(this.filters.bpmMax);
    const items = Store.state.tracks.map((track, origIndex) => ({ track, origIndex })).filter(({ track }) => {
      if (this.filters.artistId && track.artistId !== this.filters.artistId) return false;
      if (this.filters.genre && track.genre !== this.filters.genre) return false;
      if (this.filters.album && (track.album || "Single") !== this.filters.album) return false;
      const bpm = Number(track.bpm);
      if (minB > -Infinity && (!bpm || bpm < minB)) return false;
      if (maxB < Infinity && (!bpm || bpm > maxB)) return false;
      if (this.filters.q) {
        const hay = `${track.title} ${track.album || ""} ${track.genre || ""} ${track.description || ""} ${track.lyrics || ""} ${Store.getArtist(track.artistId).name}`.toLowerCase();
        if (!hay.includes(this.filters.q)) return false;
      }
      return true;
    });
    items.sort((a, b) => {
      if (this.filters.sort === "popular") return Store.getPlayCount(b.track) - Store.getPlayCount(a.track);
      if (this.filters.sort === "bpmAsc") return (a.track.bpm || 9999) - (b.track.bpm || 9999);
      if (this.filters.sort === "bpmDesc") return (b.track.bpm || -1) - (a.track.bpm || -1);
      if (this.filters.sort === "title") return a.track.title.localeCompare(b.track.title, "ja");
      return (b.track.createdAt || 0) - (a.track.createdAt || 0);
    });
    grid.innerHTML = items.length ? items.map(({ track, origIndex }) => App.trackCardHtml(track, origIndex)).join("") : Utils.emptyState("条件に合う楽曲がありません。", "キーワードやジャンルを変えて検索してみてください。", "search");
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
      this.playlists = raw ? JSON.parse(raw) : [{ id: "pl_default", name: "お気に入り", trackIds: [] }];
    } catch (err) { console.warn("playlist load failed", err); this.reset(); }
  },
  reset() { this.playlists = [{ id: "pl_default", name: "お気に入り", trackIds: [] }]; },
  save() {
    const key = Store.personalKey(this.PLAYLIST_KEY);
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(this.playlists)); } catch (err) { console.warn("playlist save failed", err); }
  },
  renderInto(box) {
    box.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:16px;">
        <input type="text" id="newPlName" placeholder="新しいプレイリスト名" style="max-width:260px;flex:1;" />
        <button type="button" class="btn" id="btnCreatePl">作成</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${this.playlists.map(pl => {
          const count = pl.trackIds.filter(id => Store.state.tracks.some(t => t.id === id)).length;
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
    const ids = pl.trackIds.filter(id => Store.state.tracks.some(t => t.id === id));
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