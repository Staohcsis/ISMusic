const StorageEngine = {
  DB_NAME: "ismusic_storage_v2",
  DB_VER: 3,
  db: null,
  opfsAvailable: false,
  savedIds: new Set(),
  syncingIds: new Set(),
  catalog: new Map(),

  async init() {
    this.opfsAvailable = Boolean(navigator.storage && typeof navigator.storage.getDirectory === "function");
    this.db = await this.openIdb();
    await this.refreshSavedIds();
    await this.updateStatsUI();
  },
  openIdb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.DB_NAME, this.DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "trackId" });
        if (!db.objectStoreNames.contains("audioBlobs")) db.createObjectStore("audioBlobs", { keyPath: "trackId" });
        if (!db.objectStoreNames.contains("coverBlobs")) db.createObjectStore("coverBlobs", { keyPath: "trackId" });
        if (!db.objectStoreNames.contains("catalog")) db.createObjectStore("catalog", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  idbPut(s, v) { return new Promise((res, rej) => { const tx = this.db.transaction(s, "readwrite"); tx.objectStore(s).put(v); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); },
  idbGet(s, k) { return new Promise((res, rej) => { const tx = this.db.transaction(s, "readonly"); const r = tx.objectStore(s).get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); }); },
  idbDelete(s, k) { return new Promise((res, rej) => { const tx = this.db.transaction(s, "readwrite"); tx.objectStore(s).delete(k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); },
  idbAll(s) { return new Promise((res, rej) => { const tx = this.db.transaction(s, "readonly"); const r = tx.objectStore(s).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); }); },

  async getCatalog() { return this.db ? this.idbGet("catalog", "library") : null; },
  async saveCatalog(catalog) { if (this.db) await this.idbPut("catalog", { id: "library", ...catalog }); },

  async getOpfsTracksDir(create = false) {
    if (!this.opfsAvailable) return null;
    try {
      const root = await navigator.storage.getDirectory();
      const appDir = await root.getDirectoryHandle("ismusic", { create });
      return await appDir.getDirectoryHandle("tracks", { create });
    } catch { return null; }
  },
  async writeAudioToOpfs(trackId, blob) {
    const dir = await this.getOpfsTracksDir(true);
    if (!dir) return false;
    try {
      const fh = await dir.getFileHandle(`${trackId}.bin`, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return true;
    } catch { return false; }
  },
  async readAudioFromOpfs(trackId) {
    const dir = await this.getOpfsTracksDir(false);
    if (!dir) return null;
    try { return await (await dir.getFileHandle(`${trackId}.bin`)).getFile(); } catch { return null; }
  },
  audioMimeFromName(name) {
    if (/\.(wav|wave)$/i.test(name || "")) return "audio/wav";
    if (/\.m4a$/i.test(name || "")) return "audio/mp4";
    if (/\.mp3$/i.test(name || "")) return "audio/mpeg";
    return "";
  },
  audioMimeFromType(type) {
    const mime = (type || "").split(";")[0].toLowerCase();
    if (["audio/wave", "audio/x-wav", "audio/vnd.wave"].includes(mime)) return "audio/wav";
    if (["audio/x-m4a", "audio/m4a"].includes(mime)) return "audio/mp4";
    if (["audio/mp3", "audio/x-mpeg", "audio/x-mp3"].includes(mime)) return "audio/mpeg";
    return /^audio\/[^;]+$/.test(mime) && mime !== "audio/unknown" ? mime : "";
  },
  async normalizeAudioBlob(track, blob, savedMime = "") {
    if (!blob) return null;
    let mime = this.audioMimeFromName(track?.audioFileName);
    const blobMime = (blob.type || "").split(";")[0].toLowerCase();
    const generic = !blobMime || blobMime === "application/octet-stream" || blobMime === "binary/octet-stream" || blobMime === "audio/unknown";
    if (!mime) mime = this.audioMimeFromType(blobMime);
    if (!mime && generic && typeof blob.slice === "function" && typeof blob.slice(0, 0).arrayBuffer === "function") {
      const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
      const text = (start, length) => String.fromCharCode(...bytes.slice(start, start + length));
      if (text(0, 4) === "RIFF" && text(8, 4) === "WAVE") mime = "audio/wav";
      else if (text(4, 4) === "ftyp") mime = "audio/mp4";
      else if (text(0, 3) === "ID3") mime = "audio/mpeg";
      else if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) mime = "audio/mpeg";
    }
    if (!mime && generic) mime = this.audioMimeFromType(savedMime);
    if (!mime || blob.type === mime || typeof blob.slice !== "function") return blob;
    return blob.slice(0, blob.size, mime);
  },
  async deleteAudioFromOpfs(trackId) {
    const dir = await this.getOpfsTracksDir(false);
    if (!dir) return;
    try { await dir.removeEntry(`${trackId}.bin`); } catch (err) { if (err.name !== "NotFoundError") throw err; }
  },

  resolveSourceUrl(track) {
    if (track?.driveFileId) {
      if (ISMusicConfig.driveAccess === "authenticated") return Utils.driveProxyUrl(track.driveFileId);
      if (typeof DRIVE_API_KEY !== "undefined" && DRIVE_API_KEY) {
        return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(track.driveFileId)}?alt=media&key=${encodeURIComponent(DRIVE_API_KEY)}`;
      }
      const proxy = Utils.driveProxyUrl(track.driveFileId);
      if (proxy) return proxy;
    }
    return ISMusicConfig.driveAccess === "authenticated" && track?.audioUrl && /^https?:\/\//i.test(track.audioUrl) && !Utils.isDriveProxyUrl(track.audioUrl) ? "" : track?.audioUrl || "";
  },

  resolveCoverUrl(track) {
    if (track?.coverUrl && (track.coverUrl.startsWith("data:") || track.coverUrl.startsWith("blob:"))) {
      return track.coverUrl;
    }
    if (ISMusicConfig.driveAccess === "public" && track?.coverUrl && /^https?:\/\//i.test(track.coverUrl)) return track.coverUrl;
    if (track?.coverFileId) {
      if (ISMusicConfig.driveAccess === "authenticated") return Utils.driveProxyUrl(track.coverFileId);
      if (typeof DRIVE_API_KEY !== "undefined" && DRIVE_API_KEY) {
        return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(track.coverFileId)}?alt=media&key=${encodeURIComponent(DRIVE_API_KEY)}`;
      }
      const proxy = Utils.driveProxyUrl(track.coverFileId);
      if (proxy) return proxy;
    }
    return "";
  },

  async fetchMedia(url) {
    const headers = {};
    if (ISMusicConfig.driveAccess === "authenticated") {
      if (!Utils.isDriveProxyUrl(url)) throw new Error("認証付き取得には設定済みのサーバー接続が必要です。");
      const user = window.FirebaseSyncPlugin?.auth?.currentUser;
      if (!user) throw new Error("音源・画像の取得にはログインが必要です。");
      headers.Authorization = `Bearer ${await user.getIdToken()}`;
    }
    return fetch(url, { mode: "cors", headers });
  },

  async saveCoverBlob(track, blob) {
    if (!track?.id || !blob) return;
    await this.idbPut("coverBlobs", { trackId: track.id, blob, mime: blob.type || "image/png", savedAt: Date.now() });
  },
  async getCoverBlob(trackId) {
    const rec = await this.idbGet("coverBlobs", trackId);
    return rec?.blob || null;
  },
  async fetchAndCacheCover(track) {
    if (!track?.id) return null;
    const existing = await this.getCoverBlob(track.id);
    if (existing) return existing;
    const coverUrl = this.resolveCoverUrl(track);
    if (!coverUrl || coverUrl.startsWith("blob:")) return null;

    let blob;
    if (/^data:image\/[^;,]+;base64,/i.test(coverUrl)) {
      const [header, data] = coverUrl.split(",");
      const mime = header.slice(5, header.indexOf(";"));
      const binary = atob(data);
      blob = new Blob([Uint8Array.from(binary, char => char.charCodeAt(0))], { type: mime });
    } else {
      const res = await this.fetchMedia(coverUrl);
      if (!res.ok) throw new Error(`Cover HTTP ${res.status}`);
      blob = await res.blob();
    }
    await this.saveCoverBlob(track, blob);
    return blob;
  },

  coverSource(track) {
    return track?.coverFileId || track?.coverUrl || "";
  },
  async saveTrackMetadata(track, details = {}) {
    const previous = await this.idbGet("meta", track.id);
    if (!previous && !details.backend && !details.hasAudio) return;
    const oldTrack = previous?.track;
    if (oldTrack && this.coverSource(oldTrack) && this.coverSource(track) &&
        (this.coverSource(oldTrack) !== this.coverSource(track) || (oldTrack.coverUrl && track.coverUrl && oldTrack.coverUrl !== track.coverUrl))) {
      await this.idbDelete("coverBlobs", track.id);
      this.coverFailures?.delete(track.id);
      if (App.coverObjectUrls?.[track.id]) {
        URL.revokeObjectURL(App.coverObjectUrls[track.id]);
        delete App.coverObjectUrls[track.id];
      }
    }
    const pick = (item, keys) => item ? Object.fromEntries(keys.filter(key => item[key] !== undefined).map(key => [key, item[key]])) : null;
    const artist = Store.getArtist(track.artistId);
    const albums = new Map((previous?.albums || []).map(album => [album.id, album]));
    (Store.state.albums || []).filter(album => Store.trackInAlbum(track, album)).forEach(album => {
      const snapshot = pick(album, ["id", "artistId", "ownerId", "name", "description", "coverUrl", "coverFileName", "trackIds", "trackNumbers", "createdAt", "updatedAt"]);
      albums.set(album.id, Store.mergeDownloadedItem(albums.get(album.id), snapshot));
    });
    const record = {
      ...previous, trackId: track.id, backend: details.backend || previous?.backend || "indexeddb",
      size: details.size ?? previous?.size ?? 0, mime: details.mime ?? previous?.mime ?? "", savedAt: previous?.savedAt || Date.now(),
      track: { ...previous?.track, ...pick(track, ["id", "title", "artistId", "ownerId", "album", "albumId", "genre", "bpm", "lyrics", "description", "coverUrl", "coverFileId", "coverFileName", "driveFileId", "audioUrl", "audioFileName", "lyricsFileId", "trackFolderId", "duration", "createdAt", "updatedAt", "trackNumber", "singleRelease", "playCount"]) },
      artist: artist?.id ? pick(artist, ["id", "name", "bio", "photoUrl", "ownerId", "updatedAt"]) : previous?.artist || null,
      albums: [...albums.values()]
    };
    await this.idbPut("meta", record);
    await this.refreshSavedIds();
    await this.updateStatsUI();
  },
  async saveAudioBlob(track, blob) {
    if (!blob) throw new Error("音源が空です。");
    blob = await this.normalizeAudioBlob(track, blob);
    const wroteOpfs = await this.writeAudioToOpfs(track.id, blob);
    const backend = wroteOpfs ? "opfs" : "indexeddb";
    if (wroteOpfs) await this.idbDelete("audioBlobs", track.id);
    else await this.idbPut("audioBlobs", { trackId: track.id, blob, mime: blob.type || "", savedAt: Date.now() });
    await this.saveTrackMetadata(track, { backend, size: blob.size || 0, mime: blob.type || "" });
  },
  restoreCatalog() {
    if (typeof Store !== "undefined" && typeof Store.mergeDownloadedCatalog === "function") Store.mergeDownloadedCatalog([...this.catalog.values()]);
  },
  async getAudioBlob(trackId) {
    const meta = await this.idbGet("meta", trackId);
    const track = Store.state.tracks.find(item => item.id === trackId) || meta?.track;
    let blob;
    if (meta?.backend === "opfs") {
      const f = await this.readAudioFromOpfs(trackId);
      if (f) blob = f;
    }
    if (!blob) {
      const rec = await this.idbGet("audioBlobs", trackId);
      blob = rec?.blob;
    }
    return this.normalizeAudioBlob(track, blob, meta?.mime);
  },
  async fetchAndCacheTrack(track, { waitForCover = false } = {}) {
    const existing = await this.getAudioBlob(track.id);
    if (existing) {
      await this.saveTrackMetadata(track, { hasAudio: true, size: existing.size || 0, mime: existing.type || "" });
      const cover = this.cacheCoverOptional(track, { retry: waitForCover });
      if (waitForCover) await cover;
      return existing;
    }
    const srcUrl = this.resolveSourceUrl(track);
    if (!srcUrl) throw new Error("ダウンロード元URLが未設定です。");
    if (this.pendingTracks?.has(track.id)) {
      const result = await this.pendingTracks.get(track.id);
      if (waitForCover) await this.cacheCoverOptional(track, { retry: true });
      return result;
    }
    if (!this.pendingTracks) this.pendingTracks = new Map();
    const pending = this.downloadTrack(track, srcUrl, waitForCover);
    this.pendingTracks.set(track.id, pending);
    try { return await pending; } finally { this.pendingTracks.delete(track.id); }
  },
  async downloadTrack(track, srcUrl, waitForCover = false) {
    this.syncingIds.add(track.id);
    Utils.startTask(`download:${track.id}`, `「${track.title || "楽曲"}」をダウンロード中...`);
    App.renderAll();
    try {
      const res = await this.fetchMedia(srcUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await this.normalizeAudioBlob(track, await res.blob());
      await this.saveAudioBlob(track, blob);
      const cover = this.cacheCoverOptional(track);
      if (waitForCover) await cover;
      Utils.finishTask(`download:${track.id}`, `ダウンロード完了: ${track.title}`);
      return blob;
    } catch (err) {
      Utils.finishTask(`download:${track.id}`, `ダウンロード失敗: ${err.message || err}`, true);
      throw err;
    } finally {
      this.syncingIds.delete(track.id);
      App.renderAll();
    }
  },
  cacheCoverOptional(track, { retry = false } = {}) {
    if (retry) this.coverFailures?.delete(track.id);
    if (this.coverFailures?.has(track.id)) return Promise.resolve(null);
    if (this.coverRequests?.has(track.id)) return this.coverRequests.get(track.id);
    if (!this.coverRequests) this.coverRequests = new Map();
    if (!this.coverFailures) this.coverFailures = new Set();
    const pending = this.fetchAndCacheCover(track).then(blob => {
      if (blob && App.coverObjectUrls) {
        if (App.coverObjectUrls[track.id]) URL.revokeObjectURL(App.coverObjectUrls[track.id]);
        App.coverObjectUrls[track.id] = URL.createObjectURL(blob);
        if (App.currentTrackId === track.id) App.syncPlayerCover(track);
        App.renderAll();
      }
      return blob;
    }).catch(err => {
      this.coverFailures.add(track.id);
      console.warn("[ISMusic:storage] cover fetch failed", err);
      return null;
    }).finally(() => this.coverRequests.delete(track.id));
    this.coverRequests.set(track.id, pending);
    return pending;
  },
  async removeTrackCache(trackId) {
    this.coverFailures?.delete(trackId);
    if (App.coverObjectUrls?.[trackId]) {
      URL.revokeObjectURL(App.coverObjectUrls[trackId]);
      delete App.coverObjectUrls[trackId];
    }
    await this.deleteAudioFromOpfs(trackId);
    await this.idbDelete("audioBlobs", trackId);
    await this.idbDelete("coverBlobs", trackId);
    await this.idbDelete("meta", trackId);
    this.catalog.delete(trackId);
    if (Store.state.objectUrls[trackId]) {
      URL.revokeObjectURL(Store.state.objectUrls[trackId]);
      delete Store.state.objectUrls[trackId];
    }
    await this.refreshSavedIds();
    await this.updateStatsUI();
    App.renderAll();
  },
  async clearAllCache() {
    Utils.startTask("clear-cache", "端末のダウンロードをすべて削除中...");
    try {
      const records = await Promise.all(["meta", "audioBlobs", "coverBlobs"].map(store => this.idbAll(store)));
      const ids = new Set(records.flat().map(record => record.trackId));
      let done = 0;
      for (const id of ids) {
        await this.removeTrackCache(id);
        Utils.updateTask("clear-cache", `端末のダウンロードを削除中... ${++done}/${ids.size}`);
      }
      Utils.finishTask("clear-cache", "ダウンロード済みデータをすべて削除しました");
    } catch (err) {
      Utils.finishTask("clear-cache", `削除に失敗しました: ${err.message || err}`, true);
      throw err;
    }
  },
  async refreshSavedIds() {
    const metas = await this.idbAll("meta");
    this.savedIds = new Set(metas.map(m => m.trackId));
    this.catalog = new Map(metas.map(m => [m.trackId, m]));
  },
  async updateStatsUI() {
    const el = document.getElementById("storageStats");
    if (!el) return;
    const metas = await this.idbAll("meta");
    const total = metas.reduce((acc, m) => acc + (m.size || 0), 0);
    el.textContent = `保存: ${metas.length}曲 (${Utils.fmtBytes(total)})`;
  }
};