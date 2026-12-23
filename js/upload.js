const EditAndStampPlugin = {
  editingTrackId: null,
  editingArtistId: null,
  isSubmittingTrack: false,
  cursorIndex: 0,
  lines: [],
  previewUrl: null,
  previewTrackId: null,
  imagePreviews: {},

  init() {
    this.mountStampTool();
    this.bindTrackForm();
    this.bindFilePreviews();
  },

  setPreview(id, src) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("hidden", !src);
    if (src) el.src = src;
    else el.removeAttribute("src");
    el.onerror = () => el.classList.add("hidden");
  },

  clearImagePreview(id) {
    if (this.imagePreviews[id]) URL.revokeObjectURL(this.imagePreviews[id]);
    delete this.imagePreviews[id];
  },

  previewSelectedImage(inputId, previewId, statusId) {
    const file = document.getElementById(inputId).files[0];
    if (!file) return;
    this.clearImagePreview(previewId);
    const url = URL.createObjectURL(file);
    this.imagePreviews[previewId] = url;
    this.setPreview(previewId, url);
    document.getElementById(statusId).textContent = `新しい画像を選択中: ${file.name}（保存すると反映されます）`;
  },

  bindFilePreviews() {
    document.getElementById("btnChooseTrackAudio")?.addEventListener("click", () => document.getElementById("tAudioFile").click());
    document.getElementById("btnFetchTrackAudio")?.addEventListener("click", async e => {
      const track = Store.state.tracks.find(t => t.id === this.editingTrackId);
      if (!track) return;
      await Utils.withButtonLock(e.currentTarget, "サーバーから音源を取得中...", async () => {
        try {
          const blob = await this.getExistingAudio(track);
          if (!blob) throw new Error("音源の取得元が未設定です。");
          if (this.editingTrackId !== track.id) return;
          document.getElementById("tAudioSavedStatus").textContent = `取得済み・選択済み: ${track.audioFileName || "音源ファイル"}（再選択不要）`;
          Utils.toast("サーバーの音源を取得しました。");
        } catch (err) { console.warn("[ISMusic:upload] audio fetch failed", err); alert(`音源を取得できません: ${err.message}`); }
      });
    });
    document.getElementById("tAudioFile").addEventListener("change", e => {
      const file = e.target.files[0];
      const track = Store.state.tracks.find(t => t.id === this.editingTrackId);
      if (file) document.getElementById("tAudioSavedStatus").textContent = `新しい音源を選択中: ${file.name}（保存すると差し替えます）`;
      else this.showTrackAudio(track);
    });
    document.getElementById("tCoverFile").addEventListener("change", e => {
      if (e.target.files[0]) this.previewSelectedImage("tCoverFile", "tCoverPreview", "tCoverSavedStatus");
      else this.showTrackCover(Store.state.tracks.find(t => t.id === this.editingTrackId));
    });
    document.getElementById("aPhotoFile").addEventListener("change", e => {
      if (e.target.files[0]) this.previewSelectedImage("aPhotoFile", "aPhotoPreview", "aPhotoSavedStatus");
      else this.showArtistPhoto(Store.state.artists.find(a => a.id === this.editingArtistId));
    });
  },

  showArtistPhoto(artist) {
    this.clearImagePreview("aPhotoPreview");
    const photo = artist?.photoUrl || "";
    this.setPreview("aPhotoPreview", photo);
    document.getElementById("aPhotoSavedStatus").textContent = photo
      ? `保存済み: ${artist.photoFileName || "アーティスト写真"}（再選択しなければ維持されます）`
      : "写真は未選択です。";
  },

  showTrackAudio(track) {
    const audio = track?.driveFileId || track?.audioUrl;
    const audioStatus = document.getElementById("tAudioSavedStatus");
    const input = document.getElementById("tAudioFile");
    const choose = document.getElementById("btnChooseTrackAudio");
    const fetch = document.getElementById("btnFetchTrackAudio");
    if (input) input.classList.toggle("hidden", Boolean(audio));
    choose?.classList.toggle("hidden", !audio);
    fetch?.classList.toggle("hidden", !audio);
    if (audioStatus) audioStatus.textContent = audio
      ? `サーバーの音源を選択済み: ${track.audioFileName || "音源ファイル"}（再選択不要）`
      : "新規投稿では音源ファイルを選択してください。";
  },

  showTrackCover(track) {
    this.clearImagePreview("tCoverPreview");
    const cover = track?.coverUrl || track?.coverFileId;
    const coverStatus = document.getElementById("tCoverSavedStatus");
    if (coverStatus) coverStatus.textContent = cover
      ? `保存済み: ${track.coverFileName || "ジャケット画像"}（再選択しなければ維持されます）`
      : "ジャケットは未選択です。";
    const src = track ? App.getCoverSrc(track) : "";
    this.setPreview("tCoverPreview", src);
    if (!src && track?.coverFileId) {
      StorageEngine.fetchAndCacheCover(track).then(blob => {
        if (this.editingTrackId !== track.id || !blob) return;
        this.clearImagePreview("tCoverPreview");
        const url = URL.createObjectURL(blob);
        this.imagePreviews.tCoverPreview = url;
        this.setPreview("tCoverPreview", url);
      }).catch(err => {
        console.warn("[ISMusic:upload] saved cover preview failed", err);
        if (this.editingTrackId === track.id && coverStatus) coverStatus.textContent = "保存済みのジャケットを表示できません。再選択しなければ維持されます。";
      });
    }
  },

  showTrackFiles(track) {
    this.showTrackAudio(track);
    this.showTrackCover(track);
  },

  resetTrackForm() {
    if (this.isSubmittingTrack) return;
    this.editingTrackId = null;
    document.getElementById("trackForm").reset();
    document.getElementById("trackSubmitBtn").textContent = "投稿する";
    this.showTrackFiles(null);
    this.lines = [];
    this.cursorIndex = 0;
    this.renderStampList();
    this.clearStampPreview();
    App.renderArtistSelect();
  },

  clearStampPreview() {
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = null;
    this.previewTrackId = null;
    if (App.preview) App.resetPlayback();
    this.syncStampSeek();
  },

  async getExistingAudio(track) {
    if (!track) return null;
    let cached;
    try { cached = await StorageEngine.getAudioBlob(track.id); }
    catch (err) { console.warn("[ISMusic:upload] cache read failed", err); }
    if (cached) return cached;
    const source = StorageEngine.resolveSourceUrl(track);
    if (typeof source !== "string" || !/^(https?:|blob:|data:)/i.test(source)) return null;
    return StorageEngine.fetchAndCacheTrack(track);
  },

  async prepareStampPreview() {
    const file = document.getElementById("tAudioFile").files[0];
    if (file) {
      if (this.previewUrl && this.previewTrackId === null) return this.previewUrl;
      this.clearStampPreview();
      this.previewUrl = URL.createObjectURL(file);
      return this.previewUrl;
    }
    const trackId = this.editingTrackId;
    if (!trackId) return null;
    if (this.previewUrl && this.previewTrackId === trackId) return this.previewUrl;
    const track = Store.state.tracks.find(t => t.id === trackId);
    const blob = await this.getExistingAudio(track);
    if (!blob || this.editingTrackId !== trackId) return null;
    this.clearStampPreview();
    this.previewUrl = URL.createObjectURL(blob);
    this.previewTrackId = trackId;
    return this.previewUrl;
  },

  syncStampSeek() {
    const seek = document.getElementById("stampSeek"), time = document.getElementById("stampNowTime"), duration = document.getElementById("stampDuration");
    if (!seek) return;
    const ready = App.preview && Number.isFinite(App.audio.duration) && App.audio.duration > 0;
    seek.disabled = !ready;
    seek.max = ready ? App.audio.duration : 100;
    seek.value = App.preview ? (App.audio.currentTime || 0) : 0;
    if (time) time.textContent = `${Number(App.preview ? App.audio.currentTime || 0 : 0).toFixed(1)}s`;
    if (duration) duration.textContent = ready ? Utils.fmtTime(App.audio.duration) : "0:00";
  },

  async playStampPreview(time = null) {
    const url = await this.prepareStampPreview();
    if (!url) throw new Error(this.editingTrackId ? "音源の取得元が未設定です。音源ファイルを選択してください。" : "先に音源ファイルを選択してください。");
    if (App.audio.src !== url) {
      App.resetPlayback();
      App.preview = true;
      App.audio.src = url;
      App.audio.load();
    }
    if (time !== null && App.audio.readyState < 1) {
      await new Promise((resolve, reject) => {
        const audio = App.audio;
        const done = (err) => { clearTimeout(timer); audio.removeEventListener("loadedmetadata", loaded); audio.removeEventListener("error", failed); if (err) reject(err); else resolve(); };
        const loaded = () => done();
        const failed = () => done(new Error("音源を読み込めません。"));
        const timer = setTimeout(() => done(new Error("音源の読み込みがタイムアウトしました。")), 8000);
        audio.addEventListener("loadedmetadata", loaded, { once: true });
        audio.addEventListener("error", failed, { once: true });
      });
    }
    if (time !== null) App.audio.currentTime = Math.max(0, Math.min(time, Number.isFinite(App.audio.duration) ? App.audio.duration : time));
    await App.audio.play();
    this.syncStampSeek();
  },

  selectStampLine(index) {
    if (!this.lines[index]) return;
    this.cursorIndex = index;
    this.renderStampList();
    const time = this.lines[index].time;
    if (time === null) return;
    this.playStampPreview(time).catch(err => { console.warn("[ISMusic:stamp] seek failed", err); alert(`試聴できません: ${err.message}`); });
  },

  async getFirebaseIdToken() {
    const user = window.firebase?.auth?.().currentUser;
    if (!user) throw new Error("ログインが必要です。");
    return await user.getIdToken();
  },

  async openMyArtistOrRequest() {
    const myArtist = window.AuthzPlugin?.getMyPrimaryArtist();
    const pendingCard = document.getElementById("pendingRequestCard");
    const form = document.getElementById("artistForm");
    const title = document.getElementById("artistPageTitle");
    const sub = document.getElementById("artistPageSub");

    if (myArtist) {
      this.editingArtistId = myArtist.id;
      pendingCard?.classList.add("hidden");
      form?.classList.remove("hidden");
      document.getElementById("aName").value = myArtist.name || "";
      document.getElementById("aBio").value = myArtist.bio || "";
      document.getElementById("aPhotoFile").value = "";
      this.showArtistPhoto(myArtist);
      title.textContent = "アーティスト編集";
      sub.textContent = "承認済みのアーティスト情報は編集できます（単体削除はできません）";
      document.getElementById("artistSubmitBtn").textContent = "変更を保存";
      document.getElementById("requestMsgField")?.classList.add("hidden");
      if (document.getElementById("aRequestMsg")) document.getElementById("aRequestMsg").required = false;
      App.navigate("registerArtist");
      return;
    }

    const myPending = await window.FirebaseSyncPlugin?.getMyPendingRequest();
    if (myPending) {
      this.editingArtistId = null;
      this.showArtistPhoto(null);
      pendingCard?.classList.remove("hidden");
      form?.classList.add("hidden");
      title.textContent = "アーティスト登録申請";
      sub.textContent = "1アカウントにつき1アーティストまで申請できます";
      document.getElementById("pendingRequestDetail").textContent =
        `申請アーティスト名: 「${myPending.name}」 / 承認される前であれば、下のボタンから申請を取り消せます。`;
      const cancelBtn = document.getElementById("btnCancelMyRequest");
      cancelBtn.onclick = () => Utils.withButtonLock(cancelBtn, "取り消し中...", () => window.FirebaseSyncPlugin?.cancelMyRequest(myPending.id));
      App.navigate("registerArtist");
      return;
    }

    this.editingArtistId = null;
    pendingCard?.classList.add("hidden");
    form?.classList.remove("hidden");
    form.reset();
    this.showArtistPhoto(null);
    const isAdmin = Boolean(window.AuthzPlugin?.isAdmin());
    title.textContent = isAdmin ? "アーティスト登録" : "アーティスト登録申請";
    sub.textContent = isAdmin ? "管理者は直接登録できます" : "1アカウントにつき1アーティストまで申請できます";
    document.getElementById("artistSubmitBtn").textContent = isAdmin ? "直接登録する" : "管理者へ申請する";
    document.getElementById("requestMsgField")?.classList.toggle("hidden", isAdmin);
    if (document.getElementById("aRequestMsg")) document.getElementById("aRequestMsg").required = !isAdmin;
    App.navigate("registerArtist");
  },

  mountStampTool() {
    const lyricsEl = document.getElementById("tLyrics");
    if (!lyricsEl || document.getElementById("stampToolBox")) return;
    const box = document.createElement("div");
    box.id = "stampToolBox";
    box.className = "stamp-tool";
    box.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;">
        <strong style="font-size:0.88rem;">打刻ツール</strong>
        <button type="button" class="btn btn-sm" id="btnStampPlay" style="background:var(--ok);">▶ 試聴再生</button>
        <span id="stampNowTime" class="badge">00.0s</span>
        <button type="button" class="btn btn-sm" id="btnStampNow">現在行に打刻</button>
        <button type="button" class="btn btn-sm btn-ghost" id="btnStampReload">歌詞から読込</button>
      </div>
      <div class="stamp-seek"><span id="stampDuration" class="hint">0:00</span><input type="range" id="stampSeek" min="0" max="100" step="0.1" value="0" aria-label="試聴の再生位置" disabled></div>
      <div id="stampLineList" style="max-height:200px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;"></div>
    `;
    lyricsEl.parentElement.appendChild(box);
    const load = () => {
      this.lines = lyricsEl.value.split("\n").map(raw => Utils.parseLyricLine(raw));
      this.cursorIndex = Math.min(this.cursorIndex, Math.max(0, this.lines.length - 1));
      this.renderStampList();
    };
    this.loadFromTextarea = load;
    document.getElementById("tAudioFile")?.addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (f) {
        this.clearStampPreview();
        this.previewUrl = URL.createObjectURL(f);
        App.preview = true;
        App.audio.src = this.previewUrl;
        App.audio.load();
      } else this.clearStampPreview();
    });
    document.getElementById("btnStampPlay").addEventListener("click", async e => {
      await Utils.withButtonLock(e.currentTarget, "試聴音源を準備中...", async () => {
        try {
          if (App.preview && this.previewUrl && App.audio.src === this.previewUrl && !App.audio.paused) App.audio.pause();
          else await this.playStampPreview();
        } catch (err) {
          console.warn("[ISMusic:stamp] preview failed", err);
          alert(`試聴できません: ${err.message}`);
        }
      });
    });
    document.getElementById("stampSeek").addEventListener("input", e => {
      if (App.preview && Number.isFinite(App.audio.duration)) App.audio.currentTime = Number(e.target.value);
    });
    App.audio.addEventListener("loadedmetadata", () => this.syncStampSeek());
    App.audio.addEventListener("durationchange", () => this.syncStampSeek());
    document.getElementById("btnStampNow").addEventListener("click", () => {
      if (!this.lines.length) load();
      const target = this.lines[this.cursorIndex];
      if (!target) return;
      target.time = Math.max(0, Math.round((App.audio.currentTime || 0) * 10) / 10);
      lyricsEl.value = this.lines.map(item => item.time === null ? item.text : `${item.time.toFixed(1)}|${item.text}`).join("\n");
      if (this.cursorIndex < this.lines.length - 1) this.cursorIndex++;
      this.renderStampList();
    });
    document.getElementById("btnStampReload").addEventListener("click", load);
    App.audio.addEventListener("timeupdate", () => this.syncStampSeek());
  },

  renderStampList() {
    const list = document.getElementById("stampLineList");
    if (!list) return;
    list.innerHTML = this.lines.map((item, i) => `
      <div class="stamp-line ${i === this.cursorIndex ? "active" : ""}" data-action="stamp-line" data-index="${i}" role="button" tabindex="0">
        <span class="stamp-line-time">${item.time === null ? "--.-" : item.time.toFixed(1)}|</span>
        <span>${Utils.esc(item.text || "(空行)")}</span>
      </div>
    `).join("");
  },

  buildDriveFileUrl(fileId) {
    if (!fileId) return "";
    if (ISMusicConfig.driveAccess === "authenticated") return Utils.driveProxyUrl(fileId);
    if (typeof DRIVE_API_KEY !== "undefined" && DRIVE_API_KEY) {
      return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(DRIVE_API_KEY)}`;
    }
    const proxy = Utils.driveProxyUrl(fileId);
    if (proxy) return proxy;
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  },

  audioMimeType(file) {
    if (/\.wav$/i.test(file.name)) return "audio/wav";
    if (/\.m4a$/i.test(file.name)) return "audio/mp4";
    if (/\.mp3$/i.test(file.name)) return "audio/mpeg";
    return file.type || "application/octet-stream";
  },

  validateAudioFile(audioFile, existingTrack) {
    if (!audioFile && !existingTrack?.driveFileId && !existingTrack?.audioUrl) return "音源ファイルを選択してください。";
    if (audioFile && (!audioFile.size || audioFile.size > ISMusicConfig.maxAudioUploadBytes)) return `音源は1バイト以上、${Utils.fmtBytes(ISMusicConfig.maxAudioUploadBytes)}以下にしてください。`;
    if (audioFile && !audioFile.type.startsWith("audio/") && !/\.(wav|m4a|mp3)$/i.test(audioFile.name)) return "WAV / M4A / MP3 の音源を選択してください。";
    if (audioFile && !DRIVE_UPLOAD_WEBHOOK_URL) return "音源のアップロード先が未設定です。";
    if (audioFile && ISMusicConfig.driveAccess === "authenticated" && !Utils.driveProxyUrl("test")) return "認証付き取得用のサーバー接続を設定してください。";
    return "";
  },

  async uploadAudioResumableToDrive({ artist, trackId, title, audioFile }) {
    const idToken = await this.getFirebaseIdToken();
    const mimeType = this.audioMimeType(audioFile);

    // 1. GAS にセッション URL を発行してもらう
    const initJson = await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "startResumableUpload",
        idToken,
        ownerUid: artist.ownerId || Store.state.currentUser?.uid || "",
        uidFolderId: artist.uidFolderId || "",
        artistFolderId: artist.artistFolderId || "",
        folderId: artist.driveFolderId || "",
        artistName: artist.name,
        trackId,
        title,
        audioFileName: audioFile.name,
        audioMimeType: mimeType,
        audioSize: audioFile.size,
        origin: window.location.origin
      })
    });
    if (!initJson.uploadUrl) {
      throw new Error(initJson.error || "サーバーのアップロード準備に失敗しました。");
    }

    const uploadUrl = initJson.uploadUrl;
    const total = audioFile.size;
    const chunkSize = 8 * 1024 * 1024; // 8MB (256KBの倍数)
    let offset = 0;
    let fileId = "";

    console.log("[ISMusic:upload] resumable:start", { total, chunkSize });

    // 2. ブラウザからサーバーへ直接チャンク PUT
    while (offset < total) {
      const end = Math.min(offset + chunkSize, total);
      const chunk = audioFile.slice(offset, end);

      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": mimeType,
          "Content-Range": `bytes ${offset}-${end - 1}/${total}`
        },
        body: chunk
      });

      if (putRes.status === 308) {
        const pct = Math.round((end / total) * 100);
        if (Utils.tasks.has("track-submit")) Utils.updateTask("track-submit", `音源をサーバーへアップロード中... ${pct}%`);
        else Utils.toast(`音源アップロード中... ${pct}%`);
        console.log("[ISMusic:upload] resumable:progress", `${pct}% (${end}/${total})`);
        offset = end;
        if (offset === total) throw new Error("サーバーが音源の完了応答を返しませんでした。");
        continue;
      }

      if (putRes.ok) {
        const doneJson = await putRes.json();
        fileId = doneJson.id || "";
        if (!fileId) throw new Error("サーバーが音源IDを返しませんでした。");
        console.log("[ISMusic:upload] resumable:done", { fileId });
        break;
      }

      const errText = await putRes.text().catch(() => "");
      throw new Error(`サーバーへの送信に失敗しました (${putRes.status}): ${errText}`);
    }
    if (!fileId) throw new Error("サーバーが音源IDを返しませんでした。");

    return {
      audioFileId: fileId,
      uidFolderId: initJson.uidFolderId,
      artistFolderId: initJson.artistFolderId,
      musicFolderId: initJson.musicFolderId,
      trackFolderId: initJson.trackFolderId,
      folderPath: initJson.folderPath
    };
  },

  async uploadTrackBundleToDrive({ artist, trackId, title, audioFile, coverFile, lyrics, trackFolderId = "" }) {
    if (!DRIVE_UPLOAD_WEBHOOK_URL) return null;

    let result = {
      audioFileId: "",
      coverFileId: "",
      lyricsFileId: "",
      trackFolderId,
      folderPath: artist.driveFolder || ""
    };

    // A. 音源がある場合は常に Resumable Upload で無劣化・直接アップロード
    if (audioFile) {
      const audioRes = await this.uploadAudioResumableToDrive({ artist, trackId, title, audioFile });
      result.audioFileId = audioRes.audioFileId || "";
      result.trackFolderId = audioRes.trackFolderId || "";
      result.folderPath = audioRes.folderPath || result.folderPath;
      result.uidFolderId = audioRes.uidFolderId || "";
      result.artistFolderId = audioRes.artistFolderId || "";
      result.musicFolderId = audioRes.musicFolderId || "";
    }

    // B. ジャケット・歌詞は軽量 POST（音源は空にして重複送信しない）
    if (coverFile || (lyrics && lyrics.trim())) {
      const idToken = await this.getFirebaseIdToken();
      const payload = {
        action: "uploadTrackBundle",
        idToken,
        ownerUid: artist.ownerId || Store.state.currentUser?.uid || "",
        uidFolderId: result.uidFolderId || artist.uidFolderId || "",
        artistFolderId: result.artistFolderId || artist.artistFolderId || "",
        trackFolderId: result.trackFolderId || "",
        musicFolderId: result.musicFolderId || "",
        folderId: artist.driveFolderId || "",
        artistName: artist.name,
        trackId,
        title,
        lyrics: lyrics || "",
        audioFileName: "",
        audioMimeType: "",
        audioBase64: "",
        coverFileName: coverFile ? coverFile.name : "",
        coverMimeType: coverFile ? (coverFile.type || "image/png") : "",
        coverBase64: coverFile ? await Utils.fileToBase64(coverFile) : "",
        origin: window.location.origin
      };
      const json = await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
      if (coverFile && !json.coverFileId) throw new Error("サーバーがジャケットのIDを返しませんでした。");
      if (json?.coverFileId) result.coverFileId = json.coverFileId;
      if (json?.lyricsFileId) result.lyricsFileId = json.lyricsFileId;
      if (json?.trackFolderId) result.trackFolderId = json.trackFolderId;
      if (json?.folderPath) result.folderPath = json.folderPath;
    }

    return result;
  },

  async trashReplacedFiles(track, files) {
    const ids = Object.fromEntries(Object.entries(files).filter(([, id]) => Boolean(id)));
    if (!DRIVE_UPLOAD_WEBHOOK_URL || !Object.keys(ids).length) return;
    const idToken = await this.getFirebaseIdToken();
    const result = await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "deleteTrackFolder", idToken, ownerUid: track.ownerId || Store.state.currentUser?.uid || "", ...ids, origin: window.location.origin })
    });
    if (typeof result.trashedCount !== "number" || result.trashedCount < Object.keys(ids).length) {
      throw new Error("サーバーで古いファイルをすべて削除できませんでした。");
    }
  },

  bindTrackForm() {
    const form = document.getElementById("trackForm");
    const submitBtn = document.getElementById("trackSubmitBtn");
    const cancelBtn = document.getElementById("btnCancelTrack");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (this.isSubmittingTrack) return;
      if (!AuthzPlugin.canPublish()) return alert("承認済みアーティストのみ配信できます。");

      const artistId = document.getElementById("tArtistId").value;
      if (!artistId) return alert("アーティストを選択してください。");
      const artist = Store.getArtist(artistId);
      const audioFile = document.getElementById("tAudioFile").files[0];
      const existingTrack = this.editingTrackId ? Store.state.tracks.find(t => t.id === this.editingTrackId) : null;
      if (this.editingTrackId && (!existingTrack || !AuthzPlugin.canEditTrack(existingTrack))) return alert("この楽曲を編集できるのは製作者のみです。");
      if (artist.ownerId !== Store.state.currentUser?.uid && !(existingTrack?.ownerId === Store.state.currentUser?.uid && artistId === existingTrack.artistId)) return alert("このアーティストへの投稿権限がありません。");
      const audioError = this.validateAudioFile(audioFile, existingTrack);
      if (audioError) return alert(audioError);
      if (!window.FirebaseSyncPlugin?.isReady || !firebase.auth().currentUser) return alert("投稿するにはログインして同期を有効にしてください。");

      this.isSubmittingTrack = true;
      submitBtn.disabled = true;
      if (cancelBtn) cancelBtn.disabled = true;
      submitBtn.textContent = "投稿中...";
      Utils.startTask("track-submit", this.editingTrackId ? "楽曲の変更を保存中..." : "楽曲を投稿中...");

      try {
        const coverFile = document.getElementById("tCoverFile").files[0];
        const title = document.getElementById("tTitle").value.trim();
        if (!title) throw new Error("タイトルを入力してください。");
        const albumName = document.getElementById("tAlbum").value.trim() || "Single";
        const album = Store.state.albums.find(item => item.artistId === artistId && item.name === albumName);
        const albumId = album?.id || (existingTrack?.album === albumName ? existingTrack.albumId : null) || null;
        const trackNumberText = document.getElementById("tTrackNumber").value.trim();
        const trackNumber = trackNumberText ? Number(trackNumberText) : null;
        if (trackNumber !== null && (!Number.isInteger(trackNumber) || trackNumber < 1 || trackNumber > 999)) throw new Error("トラック番号は1〜999の整数で入力してください。");
        const duration = audioFile ? await Utils.audioDuration(audioFile) : (existingTrack?.duration || null);
        const lyricsText = document.getElementById("tLyrics").value;
        const trackId = this.editingTrackId || Utils.uid("track");

        console.log("[ISMusic:upload] 1:readFiles", { trackId, hasAudio: !!audioFile, audioSize: audioFile?.size || 0, hasCover: !!coverFile });
        const newCoverUrl = coverFile ? await Utils.prepareImage(coverFile) : "";

        let driveFileId = existingTrack?.driveFileId || document.getElementById("tDriveFileId").value.trim() || "";
        let coverFileId = existingTrack?.coverFileId || "";
        let lyricsFileId = existingTrack?.lyricsFileId || "";
        let finalDriveFolder = artist.driveFolder || existingTrack?.driveFolder || "";
        let trackFolderId = existingTrack?.trackFolderId || "";
        let uploaded;

        const lyricsChanged = lyricsText !== (existingTrack?.lyrics || "");
        if ((audioFile || coverFile || (lyricsChanged && lyricsText.trim())) && DRIVE_UPLOAD_WEBHOOK_URL) {
          Utils.updateTask("track-submit", audioFile ? "音源をサーバーへアップロード中..." : "ジャケット・歌詞をサーバーへ保存中...");
          let info;
          try {
            info = await this.uploadTrackBundleToDrive({ artist, trackId, title, audioFile, coverFile, lyrics: lyricsChanged ? lyricsText : "", trackFolderId });
          } catch (err) {
            if (audioFile || coverFile) throw err;
            console.warn("[ISMusic:upload] lyrics mirror failed", err);
            Utils.toast(`歌詞は保存しますが、サーバー側の歌詞ファイル同期に失敗しました: ${err.message}`);
          }
          uploaded = info;
          if (info?.audioFileId) driveFileId = info.audioFileId;
          if (info?.coverFileId) coverFileId = info.coverFileId;
          if (info?.lyricsFileId) lyricsFileId = info.lyricsFileId;
          if (info?.trackFolderId) trackFolderId = info.trackFolderId;
          if (info?.folderPath) finalDriveFolder = info.folderPath;
        }
        if (audioFile && !uploaded?.audioFileId) throw new Error("サーバーが新しい音源IDを返しませんでした。以前の音源は維持されています。");

        const audioUrl = driveFileId ? this.buildDriveFileUrl(driveFileId) : (existingTrack?.audioUrl || "");
        const safeCoverForCloud = (newCoverUrl && newCoverUrl.length < ISMusicConfig.maxFirestoreCoverLen) ? newCoverUrl : "";
        if (coverFile && !safeCoverForCloud && !coverFileId) throw new Error("ジャケットをサーバーに保存できません。画像サイズを小さくしてください。");
        let trackObj = existingTrack ? { ...existingTrack } : null;

        if (trackObj) {
          Object.assign(trackObj, {
            artistId,
            title,
            album: albumName,
            albumId,
            genre: document.getElementById("tGenre").value.trim() || "Other",
            bpm: Number(document.getElementById("tBpm").value) || null,
            trackNumber,
            duration,
            driveFolder: finalDriveFolder,
            driveFileId,
            coverFileId,
            lyricsFileId,
            trackFolderId,
            audioUrl,
            description: document.getElementById("tDesc").value.trim(),
            lyrics: lyricsText
          });
          if (audioFile) trackObj.audioFileName = audioFile.name;
          if (coverFile) trackObj.coverFileName = coverFile.name;
          if (coverFile) trackObj.coverUrl = safeCoverForCloud;
        } else {
          trackObj = {
            id: trackId,
            ownerId: Store.state.currentUser?.uid || "",
            artistId,
            title,
            album: albumName,
            ...(albumId ? { albumId } : {}),
            genre: document.getElementById("tGenre").value.trim() || "Other",
            bpm: Number(document.getElementById("tBpm").value) || null,
            trackNumber,
            duration,
            driveFolder: finalDriveFolder,
            driveFileId,
            coverFileId,
            lyricsFileId,
            trackFolderId,
            description: document.getElementById("tDesc").value.trim(),
            coverUrl: safeCoverForCloud,
            audioFileName: audioFile?.name || "",
            coverFileName: coverFile?.name || "",
            audioUrl,
            lyrics: lyricsText,
            playCount: 0,
            createdAt: Date.now()
          };
        }

        const cloudItem = { ...trackObj, audioUrl: (trackObj.audioUrl && trackObj.audioUrl.startsWith("blob:")) ? "" : (trackObj.audioUrl || ""), updatedAt: Date.now() };
        if (typeof cloudItem.coverUrl === "string" && cloudItem.coverUrl.length > ISMusicConfig.maxFirestoreCoverLen) cloudItem.coverUrl = "";
        if (existingTrack) delete cloudItem.playCount;
        if (existingTrack && albumId === (existingTrack.albumId ?? null)) delete cloudItem.albumId;
        if (existingTrack && trackNumber === (existingTrack.trackNumber ?? null)) delete cloudItem.trackNumber;
        if (existingTrack && !audioFile && duration === (existingTrack.duration ?? null)) delete cloudItem.duration;
        if (cloudItem.trackNumber === null && !(existingTrack && existingTrack.trackNumber != null)) delete cloudItem.trackNumber;
        if (cloudItem.duration === null && !(existingTrack && existingTrack.duration != null && audioFile)) delete cloudItem.duration;
        Utils.updateTask("track-submit", "楽曲情報をサーバーへ保存中...");
        await firebase.firestore().collection("tracks").doc(String(trackObj.id)).set(cloudItem, { merge: true });
        Store.upsertTrack(trackObj);
        Store.save();
        if (existingTrack) {
          const obsolete = {};
          if (audioFile && existingTrack.driveFileId && existingTrack.driveFileId !== driveFileId) obsolete.driveFileId = existingTrack.driveFileId;
          if (coverFile && existingTrack.coverFileId && existingTrack.coverFileId !== coverFileId) obsolete.coverFileId = existingTrack.coverFileId;
          if (lyricsChanged && existingTrack.lyricsFileId && existingTrack.lyricsFileId !== lyricsFileId) obsolete.lyricsFileId = existingTrack.lyricsFileId;
          if (Object.keys(obsolete).length) {
            Utils.startTask(`replace-cleanup:${trackId}`, "差し替え前のファイルをサーバーから削除中...");
            try {
              await this.trashReplacedFiles(existingTrack, obsolete);
              Utils.finishTask(`replace-cleanup:${trackId}`);
            } catch (err) {
              console.warn("[ISMusic:upload] old file cleanup failed", err);
              Utils.finishTask(`replace-cleanup:${trackId}`, `新しいファイルは保存済みですが、古いファイルの削除に失敗しました: ${err.message}`, true);
            }
          }
        }
        if (audioFile && Store.state.objectUrls[trackId]) {
          URL.revokeObjectURL(Store.state.objectUrls[trackId]);
          delete Store.state.objectUrls[trackId];
        }
        if (audioFile && App.currentTrackId === trackId) App.resetPlayback();
        if (coverFile && App.coverObjectUrls[trackObj.id]) {
          URL.revokeObjectURL(App.coverObjectUrls[trackObj.id]);
          delete App.coverObjectUrls[trackObj.id];
        }
        try {
          if (audioFile || coverFile) Utils.updateTask("track-submit", "端末に保存中...");
          if (audioFile) await StorageEngine.saveAudioBlob(trackObj, audioFile.type.startsWith("audio/") ? audioFile : new Blob([audioFile], { type: this.audioMimeType(audioFile) }));
          if (coverFile) {
            await StorageEngine.saveCoverBlob(trackObj, coverFile);
          }
        } catch (err) {
          console.warn("[ISMusic:upload] local cache failed", err);
          Utils.toast("投稿は完了しましたが、端末への保存に失敗しました。");
        }
        this.isSubmittingTrack = false;
        this.resetTrackForm();
        Utils.finishTask("track-submit", "楽曲を投稿しました");
        App.renderAll();
        App.navigate("home");
      } catch (err) {
        console.error("[ISMusic:upload] failed", err);
        Utils.finishTask("track-submit", `楽曲の投稿に失敗しました: ${err.message || err}`, true);
        alert(`楽曲の投稿に失敗しました: ${err && err.message ? err.message : err}`);
      } finally {
        this.isSubmittingTrack = false;
        submitBtn.disabled = false;
        if (cancelBtn) cancelBtn.disabled = false;
        submitBtn.textContent = this.editingTrackId ? "変更を保存" : "投稿する";
      }
    });
  },

  async deleteTrack(trackId) {
    const track = Store.state.tracks.find(x => x.id === trackId);
    if (!track) return;

    const isAdmin = Boolean(window.AuthzPlugin?.isAdmin());
    const myUid = window.firebase?.auth?.().currentUser?.uid || Store.state.currentUser?.uid || "";
    const isOwner = Boolean(myUid && track.ownerId && track.ownerId === myUid);

    if (!isAdmin && !isOwner) {
      return alert("この楽曲を削除する権限がありません。");
    }

    if (!Utils.confirmDanger(`「${track.title}」を完全に削除しますか？`, "サーバー・端末キャッシュから削除されます。")) {
      return;
    }

    Utils.startTask(`delete:${trackId}`, `「${track.title}」を削除中...`);
    try {
      // 1. サーバー側のファイルをゴミ箱へ
      if (DRIVE_UPLOAD_WEBHOOK_URL && (track.trackFolderId || track.driveFileId || track.coverFileId)) {
          const idToken = await this.getFirebaseIdToken();
          await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
              action: "deleteTrackFolder",
              idToken,
              ownerUid: track.ownerId || myUid,
              trackFolderId: track.trackFolderId || "",
              driveFileId: track.driveFileId || "",
              coverFileId: track.coverFileId || "",
              lyricsFileId: track.lyricsFileId || "",
              origin: window.location.origin
            })
          });
      }

      // 2. Firestore からドキュメント削除
      if (!window.FirebaseSyncPlugin?.isReady || !firebase.auth().currentUser) throw new Error("削除するにはログインしてください。");
      await firebase.firestore().collection("tracks").doc(String(track.id)).delete();

      // 3. 再生中なら停止してソースをクリア
      const currentTrack = Store.state.tracks[Store.state.currentTrackIndex];
      if (currentTrack && currentTrack.id === track.id) {
        App.resetPlayback();
      }

      // 4. 端末キャッシュ（OPFS / IndexedDB / ObjectURL）を削除
      if (App.coverObjectUrls && App.coverObjectUrls[track.id]) {
        URL.revokeObjectURL(App.coverObjectUrls[track.id]);
        delete App.coverObjectUrls[track.id];
      }
      await StorageEngine.removeTrackCache(track.id);

      // 5. ローカル state から除外して再描画
      Store.state.tracks = Store.state.tracks.filter(x => x.id !== track.id);
      if (Store.state.myLibraryAddedAt) delete Store.state.myLibraryAddedAt[track.id];
      Store.state.myLibraryIds = Store.state.myLibraryIds.filter(id => id !== track.id);
      Store.saveLibrary();
      Store.save();
      App.syncCurrentIndex();

      Utils.finishTask(`delete:${trackId}`, `「${track.title}」を削除しました`);
      App.renderAll();
      App.navigate("home");
    } catch (err) {
      console.error("[ISMusic:delete] failed", err);
      Utils.finishTask(`delete:${trackId}`, `削除に失敗しました: ${err.message || err}`, true);
      alert(`楽曲の削除に失敗しました: ${err && err.message ? err.message : err}`);
    }
  },

  openEditTrack(trackId) {
    const t = Store.state.tracks.find(x => x.id === trackId);
    if (!t || !AuthzPlugin.canEditTrack(t)) return;
    this.resetTrackForm();
    this.editingTrackId = t.id;
    App.renderArtistSelect();
    document.getElementById("tTitle").value = t.title || "";
    document.getElementById("tArtistId").value = t.artistId || "";
    document.getElementById("tAlbum").value = t.album || "Single";
    document.getElementById("tGenre").value = t.genre || "";
    document.getElementById("tBpm").value = t.bpm || "";
    document.getElementById("tTrackNumber").value = t.trackNumber || "";
    document.getElementById("tDriveFileId").value = t.driveFileId || "";
    document.getElementById("tDesc").value = t.description || "";
    document.getElementById("tLyrics").value = t.lyrics || "";
    this.showTrackFiles(t);
    document.getElementById("trackSubmitBtn").textContent = "変更を保存";
    if (this.loadFromTextarea) this.loadFromTextarea();
    App.navigate("uploadTrack");
  }
};
window.EditAndStampPlugin = EditAndStampPlugin;
App.hooks.onInit.push(() => EditAndStampPlugin.init());