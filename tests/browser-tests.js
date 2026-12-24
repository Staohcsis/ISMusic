window.runISMusicTests = async () => {
  const results = [];
  const state = Store.state;
  const original = {
    tracks: state.tracks, artists: state.artists, user: state.currentUser,
    library: state.myLibraryIds, added: state.myLibraryAddedAt,
    plays: state.playCounts, genres: state.genreCounts, index: state.currentTrackIndex,
    lyrics: state.parsedLyrics, filters: SearchPlugin.filters, playlists: PlaylistPlugin.playlists,
    queue: App.queue, current: App.currentTrackId, request: App.playRequest,
    preview: App.preview, counted: App.playCounted, category: App.activeLibCat,
    render: App.renderAll, navigate: App.navigate, toast: Utils.toast,
    getAudio: StorageEngine.getAudioBlob, getCover: StorageEngine.getCoverBlob,
    resolve: StorageEngine.resolveSourceUrl, saveAudio: StorageEngine.saveAudioBlob,
    fetchCover: StorageEngine.fetchAndCacheCover, fetch: window.fetch,
    play: App.audio.play, src: App.audio.getAttribute("src"),
    stamp: EditAndStampPlugin.lines, stampIndex: EditAndStampPlugin.cursorIndex,
    stampText: document.getElementById("tLyrics").value,
    alert: window.alert, confirm: window.confirm, save: Store.save,
    record: Store.recordPlay, clearPersonal: Store.clearPersonal,
    fetchJson: Utils.fetchJson, syncAuth: window.FirebaseSyncPlugin?.auth,
    syncDb: window.FirebaseSyncPlugin?.db, syncPlay: window.FirebaseSyncPlugin?.recordPlay,
    catalogUnsubs: window.FirebaseSyncPlugin?.catalogUnsubs,
    personalUnsubs: window.FirebaseSyncPlugin?.personalUnsubs,
    total: state.totalPlayCount,
    idToken: EditAndStampPlugin.getFirebaseIdToken,
    preferenceUid: Preferences.uid, theme: Preferences.theme, repeat: Preferences.repeat, profile: Preferences.profileName, coverColor: Preferences.coverColor, preferenceWrite: Preferences.write,
    profilePhoto: Preferences.profilePhoto, profilePhotoName: Preferences.profilePhotoName, avatarPreview: Preferences.avatarPreviewUrl, removeAvatar: Preferences.removeAvatar,
    lyricsOpen: App.lyricsOpen, offlineMode: App.offlineMode, catalogReady: App.catalogReady, manualOffline: App.manualOffline, detailTrackId: App.detailTrackId, detailPrevView: App.detailPrevView, roleHidden: document.getElementById("mobileRoleTab")?.classList.contains("hidden"),
    view: document.querySelector("#mainView > section:not(.hidden):not(#view-nowPlaying)")?.id.replace("view-", "") || "home"
  };
  const lyricsKeys = [Preferences.lyricsKey(true), Preferences.lyricsKey(false)];
  const savedLyrics = lyricsKeys.map(key => [key, localStorage.getItem(key)]);
  const legacy = localStorage.getItem(Store.LEGACY_OWNER_KEY);
  const testUsers = ["ismusic_test_a", "ismusic_test_b"];
  const personalKeys = testUsers.flatMap(uid => [Store.LIB_KEY, Store.PLAY_KEY, PlaylistPlugin.PLAYLIST_KEY].map(key => Store.personalKey(key, uid)));
  const savedPersonal = personalKeys.map(key => [key, localStorage.getItem(key)]);
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const test = async (name, fn) => {
    try { await fn(); results.push({ name, ok: true }); }
    catch (err) { results.push({ name, ok: false, error: String(err) }); }
  };
  const a = { id: "audit-a", title: "First", artistId: "audit-artist", genre: "Rock", album: "A" };
  const b = { id: "audit-b", title: "Second", artistId: "audit-artist", genre: "Jazz", album: "B" };
  try {
    App.offlineMode = false; App.catalogReady = true; App.manualOffline = false;
    state.tracks = [a, b];
    state.artists = [{ id: "audit-artist", name: "Artist" }];
    state.currentTrackIndex = -1;
    state.parsedLyrics = [];
    App.renderAll = () => {};
    App.navigate = () => {};
    Utils.toast = () => {};
    App.audio.play = () => Promise.resolve();
    StorageEngine.getCoverBlob = async () => null;
    StorageEngine.resolveSourceUrl = () => "";

    await test("genre and album values are not executable", () => {
      const genre = "Rock');window.__auditInjection=1;//";
      const album = "A');window.__auditInjection=2;//";
      const library = state.myLibraryIds, libraryGenre = App.libraryGenre;
      state.tracks = [{ ...a, genre, album }];
      state.myLibraryIds = [a.id];
      App.activeLibCat = "genres";
      App.renderLibraryContent();
      document.querySelector("#libContent button").click();
      assert(window.__auditInjection === undefined, "genre executed");
      assert(App.libraryGenre === genre, "library genre not preserved");
      assert(document.querySelector("#libContent .track-card").dataset.trackId === a.id, "library genre track not shown");
      App.activeLibCat = "albums";
      App.renderLibraryContent();
      document.querySelector("#libContent .track-card").click();
      assert(window.__auditInjection === undefined, "album executed");
      assert(SearchPlugin.filters.album === album, "album not preserved");
      state.tracks = [a, b];
      state.myLibraryIds = library; App.libraryGenre = libraryGenre;
    });

    await test("album filter only matches exact album", () => {
      SearchPlugin.filterByAlbum("A");
      SearchPlugin.applyFilters();
      const grid = document.getElementById("searchGrid");
      assert(grid.textContent.includes("First") && !grid.textContent.includes("Second"), "wrong album results");
    });

    await test("stamp and playback use the same lyric timestamps", () => {
      document.getElementById("tLyrics").value = "01:12.0|minute\n04.5|seconds";
      document.getElementById("btnStampReload").click();
      assert(EditAndStampPlugin.lines[0].time === 72, "stamp minute parsing");
      assert(Utils.parseLyrics("01:12.0|minute")[0].time === 72, "playback minute parsing");
      assert(EditAndStampPlugin.lines[1].time === 4.5, "decimal parsing");
      const mixed = Utils.parseLyrics("intro\n04.5|seconds\n01:12.0|minute");
      assert(mixed[0].text === "intro" && mixed[1].time === 4.5, "untimed lyric order changed");
      assert(Utils.parseLyrics(" \n01:12.0| \nintro\n04.5| \n04.8|  \n05.0|next").map(line => line.text).join(",") === ",intro,,,next", "timed interludes were lost");
    });

    await test("new selection wins async playback race", async () => {
      StorageEngine.getAudioBlob = async id => {
        if (id === "audit-a") await new Promise(resolve => setTimeout(resolve, 70));
        return new Blob(["audio"], { type: "audio/mpeg" });
      };
      const first = App.playTrack(0);
      const second = App.playTrack(1);
      await Promise.all([first, second]);
      assert(App.currentTrackId === "audit-b", "selection changed");
      assert(App.audio.src === state.objectUrls["audit-b"], "older audio won");
      assert(!document.getElementById("miniPlayer").classList.contains("hidden"), "mini player not shown");
    });

    await test("cover failure does not prevent audio download", async () => {
      StorageEngine.getAudioBlob = async () => null;
      StorageEngine.resolveSourceUrl = () => "audit://audio";
      StorageEngine.saveAudioBlob = async () => {};
      StorageEngine.fetchAndCacheCover = async () => { throw new Error("cover failed"); };
      window.fetch = async () => ({ ok: true, blob: async () => new Blob(["audio"]) });
      const blob = await StorageEngine.fetchAndCacheTrack(a);
      assert(blob instanceof Blob, "audio download failed");
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    await test("playback failure surfaces a useful message", async () => {
      const messages = [];
      Utils.toast = message => messages.push(message);
      StorageEngine.getAudioBlob = async () => null;
      StorageEngine.resolveSourceUrl = () => "audit://audio";
      window.fetch = async () => ({ ok: false, status: 403 });
      await App.playTrack(0);
      assert(messages.some(message => message.includes("403")), "HTTP failure hidden");
    });

    await test("playlist navigation stays in its own queue", async () => {
      const selected = [];
      const play = App.playTrack;
      const library = state.myLibraryIds;
      App.playTrack = (index, options) => selected.push([index, options?.keepQueue]);
      state.tracks = [a, b, { id: "audit-c", title: "Third" }];
      state.myLibraryIds = [a.id, b.id];
      PlaylistPlugin.playlists = [{ id: "audit-pl", name: "Audit", trackIds: ["audit-b", "audit-a"] }];
      PlaylistPlugin.play("audit-pl");
      App.currentTrackId = "audit-b";
      App.stepTrack(1);
      App.currentTrackId = "audit-a";
      App.stepTrack(1);
      App.playTrack = play;
      assert(JSON.stringify(selected) === JSON.stringify([[1, true], [0, true], [1, true]]), "wrong queue order");
      state.tracks = [a, b];
      state.myLibraryIds = library;
    });

    await test("personal libraries and playlists do not cross accounts", () => {
      Store.setUser({ uid: testUsers[0] });
      state.myLibraryIds = ["audit-a"];
      Store.saveLibrary();
      PlaylistPlugin.playlists = [{ id: "audit-personal", name: "Personal", trackIds: [] }];
      PlaylistPlugin.save();
      Store.setUser({ uid: testUsers[1] });
      assert(!state.myLibraryIds.includes("audit-a"), "library leaked");
      assert(!PlaylistPlugin.playlists.some(pl => pl.id === "audit-personal"), "playlist leaked");
      Store.setUser({ uid: testUsers[0] });
      assert(state.myLibraryIds.includes("audit-a"), "first library lost");
      assert(PlaylistPlugin.playlists.some(pl => pl.id === "audit-personal"), "first playlist lost");
    });

    await test("play count is recorded once after playback actually starts", () => {
      const counts = [];
      Store.recordPlay = track => counts.push(track.id);
      if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.recordPlay = id => counts.push(`cloud:${id}`);
      App.currentTrackId = "audit-a";
      App.preview = false;
      App.playCounted = false;
      App.audio.dispatchEvent(new Event("playing"));
      App.audio.dispatchEvent(new Event("playing"));
      assert(counts.filter(id => id === "audit-a").length === 1, "local count duplicated");
      if (window.FirebaseSyncPlugin) assert(counts.filter(id => id === "cloud:audit-a").length === 1, "cloud count duplicated");
      App.preview = true;
      App.playCounted = false;
      App.audio.dispatchEvent(new Event("playing"));
      assert(counts.length === (window.FirebaseSyncPlugin ? 2 : 1), "preview counted");
    });

    await test("cloud playback updates global, account, and per-track counters atomically", async () => {
      if (!window.FirebaseSyncPlugin) return;
      const plugin = window.FirebaseSyncPlugin;
      const originalRecord = plugin.recordPlay;
      const auth = plugin.auth;
      const db = plugin.db;
      const writes = [];
      try {
        plugin.recordPlay = original.syncPlay;
        plugin.auth = { currentUser: { uid: "stats-user" } };
        plugin.db = {
          collection: name => ({
            doc: id => ({
              path: `${name}/${id}`,
              collection: nested => ({ doc: nestedId => ({ path: `${name}/${id}/${nested}/${nestedId}` }) })
            })
          }),
          runTransaction: async fn => fn({
            get: async ref => ({ exists: ref.path.startsWith("tracks/"), data: () => ({ playCount: 3 }) }),
            set: (ref, data) => writes.push({ path: ref.path, data })
          })
        };
        await plugin.recordPlay("audit-track");
        assert(writes.map(item => item.path).join(",") === "tracks/audit-track,playStats/stats-user,playStats/stats-user/tracks/audit-track", "counter paths incorrect");
        assert(writes[1].data.lastTrackId === "audit-track" && writes[2].data.trackId === "audit-track", "track reference missing");
        assert(writes.map(item => item.data.playCount).join(",") === "4,1,1", "counter increments incorrect");
      } finally {
        plugin.recordPlay = originalRecord;
        plugin.auth = auth;
        plugin.db = db;
      }
    });

    await test("new track without audio is rejected", async () => {
      const alerts = [];
      window.alert = message => alerts.push(message);
      state.currentUser = { uid: "ismusic_test_a" };
      state.artists = [{ id: "audit-artist", name: "Artist", ownerId: "ismusic_test_a" }];
      document.getElementById("tTitle").value = "Audit";
      document.getElementById("tArtistId").innerHTML = '<option value="audit-artist">Artist</option>';
      document.getElementById("trackForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      assert(alerts.some(message => message.includes("音源ファイル")), "missing audio accepted");
      document.getElementById("trackForm").reset();
    });

    await test("WAV uploads accept 60 MB and enforce the configured maximum", () => {
      const size = 60 * 1024 * 1024;
      const wav = { name: "track.wav", type: "", size };
      assert(EditAndStampPlugin.validateAudioFile(wav) === "", "60 MB WAV rejected");
      assert(EditAndStampPlugin.validateAudioFile({ ...wav, size: ISMusicConfig.maxAudioUploadBytes }) === "", "configured maximum rejected");
      assert(EditAndStampPlugin.validateAudioFile({ ...wav, size: ISMusicConfig.maxAudioUploadBytes + 1 }).includes(Utils.fmtBytes(ISMusicConfig.maxAudioUploadBytes)), "oversized WAV accepted");
      assert(EditAndStampPlugin.audioMimeType(wav) === "audio/wav", "WAV MIME incorrect");
    });

    await test("60 MB WAV is sent in ordered resumable chunks", async () => {
      const size = 60 * 1024 * 1024;
      const ranges = [];
      const types = [];
      const sizes = [];
      const token = EditAndStampPlugin.getFirebaseIdToken;
      const fetchJson = Utils.fetchJson;
      const fetch = window.fetch;
      try {
        EditAndStampPlugin.getFirebaseIdToken = async () => "token";
        Utils.fetchJson = async (url, options) => {
          const payload = JSON.parse(options.body);
          assert(payload.audioSize === size && payload.audioMimeType === "audio/wav", "wrong upload metadata");
          return { ok: true, uploadUrl: "audit://resumable" };
        };
        window.fetch = async (url, options) => {
          ranges.push(options.headers["Content-Range"]);
          types.push(options.headers["Content-Type"]);
          sizes.push(options.body.size);
          return ranges.length === 8 ? { ok: true, json: async () => ({ id: "audit-drive-id" }) } : { status: 308 };
        };
        const file = { name: "track.wav", type: "", size, slice: (start, end) => ({ size: end - start }) };
        const result = await EditAndStampPlugin.uploadAudioResumableToDrive({ artist: {}, trackId: "audit", title: "Audit", audioFile: file });
        assert(result.audioFileId === "audit-drive-id", "completed ID missing");
        assert(ranges.length === 8 && ranges[0] === `bytes 0-8388607/${size}` && ranges[7] === `bytes 58720256-62914559/${size}`, "wrong chunk boundaries");
        assert(types.every(type => type === "audio/wav"), "wrong chunk MIME");
        assert(sizes.every((value, index) => value === (index === 7 ? 4 * 1024 * 1024 : 8 * 1024 * 1024)), "wrong chunk sizes");
      } finally {
        EditAndStampPlugin.getFirebaseIdToken = token;
        Utils.fetchJson = fetchJson;
        window.fetch = fetch;
      }
    });

    await test("Drive errors without a message are not accepted", async () => {
      window.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
      let failed = false;
      try { await Utils.fetchJson("https://audit.invalid/drive"); } catch { failed = true; }
      assert(failed, "failure response accepted");
    });

    await test("upload origin errors explain local files and GAS allowlists", async () => {
      const fetch = window.fetch;
      try {
        if (window.location.protocol === "file:") {
          let called = false;
          window.fetch = async () => { called = true; return {}; };
          let message = "";
          try { await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, { method: "POST", body: "{}" }); } catch (err) { message = err.message; }
          assert(!called && message.includes(ISMusicConfig.publicAppUrl), "local file upload was not explained");
        }
        window.fetch = async () => ({ ok: true, json: async () => ({ ok: false, error: "origin_not_allowed" }) });
        let message = "";
        try { await Utils.fetchJson("https://audit.invalid/drive"); } catch (err) { message = err.message; }
        assert(message.includes("GAS") && message.includes(window.location.origin), "server origin rejection was not explained");
      } finally { window.fetch = fetch; }
    });

    await test("private Drive mode never falls back to a public URL or leaks tokens", async () => {
      const mode = ISMusicConfig.driveAccess;
      const proxy = ISMusicConfig.driveFetchProxyUrl;
      const auth = window.FirebaseSyncPlugin?.auth;
      const fetch = window.fetch;
      const resolve = StorageEngine.resolveSourceUrl;
      try {
        StorageEngine.resolveSourceUrl = original.resolve;
        ISMusicConfig.driveAccess = "authenticated";
        ISMusicConfig.driveFetchProxyUrl = "";
        assert(StorageEngine.resolveSourceUrl({ driveFileId: "private", audioUrl: "https://public.invalid/file" }) === "", "public audio fallback");
        assert(StorageEngine.resolveCoverUrl({ coverFileId: "private", coverUrl: "https://public.invalid/cover" }) === "", "public cover fallback");
        assert(App.getCoverSrc({ id: "private", coverUrl: "https://public.invalid/cover" }) === "", "public image fallback");
        ISMusicConfig.driveFetchProxyUrl = "https://proxy.invalid/?fileId=";
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.auth = { currentUser: { getIdToken: async () => "test-token" } };
        let options;
        window.fetch = async (url, opts) => { options = opts; return {}; };
        await StorageEngine.fetchMedia(StorageEngine.resolveSourceUrl({ driveFileId: "private" }));
        assert(options.headers.Authorization === "Bearer test-token", "private token missing");
        let leaked = false;
        try { await StorageEngine.fetchMedia("https://public.invalid/file"); leaked = true; } catch {}
        assert(!leaked, "token could leak to another origin");
        ISMusicConfig.driveFetchProxyUrl = "http://public.invalid/?fileId=";
        assert(Utils.driveProxyUrl("private") === "", "insecure proxy accepted");
      } finally {
        ISMusicConfig.driveAccess = mode;
        ISMusicConfig.driveFetchProxyUrl = proxy;
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.auth = auth;
        window.fetch = fetch;
        StorageEngine.resolveSourceUrl = resolve;
      }
    });

    await test("account deletion deletes auth and reports failures", async () => {
      if (!window.FirebaseSyncPlugin || !window.firebase) return;
      const plugin = window.FirebaseSyncPlugin;
      const actions = [];
      const alerts = [];
      const user = {
        uid: "ismusic_delete_test",
        reauthenticateWithPopup: async () => actions.push("reauth"),
        getIdToken: async () => "token",
        delete: async () => actions.push("delete")
      };
      plugin.auth = { currentUser: user, signOut: async () => actions.push("signout") };
      plugin.db = {
        collection: name => ({
          where: () => ({ get: async () => ({ docs: [] }) }),
          doc: id => ({ name, id, collection: () => ({ get: async () => ({ docs: [] }) }) })
        }),
        batch: () => ({ delete: () => {}, commit: async () => actions.push("commit") })
      };
      Utils.fetchJson = async () => ({ ok: true });
      Store.clearPersonal = () => {};
      Store.save = () => {};
      window.confirm = () => true;
      window.alert = message => alerts.push(message);
      document.getElementById("btnDeleteAccount").click();
      await new Promise(resolve => setTimeout(resolve, 20));
      assert(actions.includes("delete") && actions.includes("signout"), "auth not deleted");
      assert(actions.indexOf("delete") > actions.indexOf("commit"), "auth deleted before cleanup");
      actions.length = 0;
      user.delete = async () => { throw new Error("auth failed"); };
      document.getElementById("btnDeleteAccount").click();
      await new Promise(resolve => setTimeout(resolve, 20));
      assert(!actions.includes("signout"), "signed out after failed deletion");
      assert(alerts.some(message => message.includes("auth failed")), "deletion failure hidden");
    });

    await test("Google login uses popup on mobile and only redirects when supported", async () => {
      if (!window.FirebaseSyncPlugin || !window.firebase?.auth?.GoogleAuthProvider) return;
      const plugin = window.FirebaseSyncPlugin, auth = plugin.auth;
      const redirectEnabled = ISMusicConfig.authRedirectEnabled;
      try {
        const calls = [];
        ISMusicConfig.authRedirectEnabled = false;
        plugin.auth = {
          signInWithPopup: async () => { calls.push("popup"); return "ok"; },
          signInWithRedirect: async () => { calls.push("redirect"); return "redirect"; }
        };
        assert(await plugin.signIn() === "ok" && calls.includes("popup"), "default popup login missing");
        calls.length = 0;
        plugin.auth.signInWithPopup = async () => { throw { code: "auth/popup-blocked" }; };
        let blocked = false;
        try { await plugin.signIn(); } catch (err) { blocked = err.code === "auth/popup-blocked"; }
        assert(blocked && calls.length === 0, "blocked popup redirected on an unsupported origin");
        assert(plugin.authErrorMessage({ code: "auth/popup-blocked" }).includes("Safari"), "popup help missing");
        ISMusicConfig.authRedirectEnabled = true;
        assert(await plugin.signIn() === "redirect" && calls.includes("redirect"), "configured blocked popup did not fall back");
        calls.length = 0;
        await plugin.signIn({ redirect: true });
        assert(calls.join(",") === "redirect", "explicit redirect did not bypass popup");
        assert(plugin.authErrorMessage({ code: "auth/access-denied" }).includes("OAuth"), "OAuth consent error not explained");
        assert(document.getElementById("btnGateRedirectLogin"), "redirect fallback button missing");
      } finally { plugin.auth = auth; ISMusicConfig.authRedirectEnabled = redirectEnabled; }
    });

    await test("catalog updates arrive live and preserve selected track", () => {
      if (!window.FirebaseSyncPlugin) return;
      const plugin = window.FirebaseSyncPlugin;
      const callbacks = {};
      plugin.db = { collection: name => ({ onSnapshot: callback => { callbacks[name] = callback; return () => {}; } }) };
      plugin.catalogUnsubs = [];
      plugin.subscribeCatalog();
      App.currentTrackId = "audit-a";
      callbacks.tracks({ docs: [
        { id: "audit-b", data: () => ({ title: "B" }) },
        { id: "audit-a", data: () => ({ id: "wrong", title: "A" }) }
      ] });
      assert(state.tracks[1].id === "audit-a", "document id overridden");
      assert(state.currentTrackIndex === 1, "selected index not preserved");
      callbacks.artists({ docs: [{ id: "audit-artist", data: () => ({ name: "Live" }) }] });
      assert(state.artists[0].name === "Live", "artist update missing");
    });

    await test("cloud and local posting never duplicate the same track", () => {
      const track = { id: "same-track", title: "Posted", createdAt: 1, playCount: 0 };
      state.tracks = [];
      Store.replaceTracks([track, { ...track, title: "Duplicate" }]);
      assert(state.tracks.length === 1, "duplicate cloud documents displayed");
      Store.upsertTrack({ ...track, title: "Local" });
      assert(state.tracks.length === 1 && state.tracks[0].title === "Local", "local post duplicated cloud track");
      Store.replaceTracks([{ ...track, playCount: 3 }]);
      Store.upsertTrack(track);
      assert(state.tracks.length === 1 && state.tracks[0].playCount === 3, "cloud play count lost");
      state.tracks = [a, b];
    });

    await test("edit forms show saved audio and image metadata without reselecting", () => {
      const image = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
      const track = { id: "saved-track", driveFileId: "drive-audio", audioFileName: "song.wav", coverUrl: image, coverFileName: "cover.png" };
      EditAndStampPlugin.showTrackFiles(track);
      assert(document.getElementById("tAudioSavedStatus").textContent.includes("song.wav"), "saved audio filename hidden");
      assert(document.getElementById("tCoverSavedStatus").textContent.includes("cover.png"), "saved cover filename hidden");
      assert(document.getElementById("tCoverPreview").getAttribute("src") === image, "saved cover preview hidden");
      EditAndStampPlugin.showArtistPhoto({ photoUrl: image, photoFileName: "artist.png" });
      assert(document.getElementById("aPhotoSavedStatus").textContent.includes("artist.png"), "saved artist filename hidden");
      assert(document.getElementById("aPhotoPreview").getAttribute("src") === image, "saved artist preview hidden");
      EditAndStampPlugin.showTrackFiles(null);
      EditAndStampPlugin.showArtistPhoto(null);
    });

    await test("large artist photos are compressed instead of silently dropped", async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 512; canvas.height = 512;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ff3366"; ctx.fillRect(0, 0, 512, 512);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      const file = new File([blob], "artist.png", { type: "image/png" });
      const original = await Utils.fileToDataUrl(file);
      const result = await Utils.prepareImage(file, original.length - 1);
      assert(result.startsWith("data:image/") && result.length < original.length, "image was not compressed");
    });

    await test("home recommendations and popular tracks do not show duplicates", () => {
      state.tracks = [a];
      App.renderHome();
      assert(document.querySelectorAll("#homeRecGrid .track-card, #homePopularGrid .track-card").length === 1, "single track duplicated on home");
      state.tracks = [a, b];
      App.renderHome();
      const ids = [...document.querySelectorAll("#homeRecGrid .track-card, #homePopularGrid .track-card")].map(card => card.dataset.trackId);
      assert(ids.length === 2 && new Set(ids).size === 2, "home sections overlap");
      state.tracks = [a, b];
    });

    await test("navigation and accessible player controls stay connected", () => {
      const navigate = App.navigate;
      const views = [];
      App.navigate = view => views.push(view);
      document.querySelector("#mobileNav [data-view='newReleases']").click();
      assert(views.includes("newReleases"), "navigation action disconnected");
      App.navigate = original.navigate;
      App.navigate("search");
      assert(document.querySelector("#mobileNav [data-view='search']").classList.contains("active"), "mobile navigation inactive");
      assert(document.querySelector("#sidebarNav [data-view='search']").classList.contains("active"), "sidebar navigation inactive");
      App.navigate("home");
      App.navigate = navigate;
      App.setPlayButton(true);
      assert(document.getElementById("btnPlay").getAttribute("aria-label") === "一時停止", "play button label missing");
      assert(document.querySelector("#btnPlay use").getAttribute("href") === "#icon-pause", "pause icon missing");
      App.setPlayButton(false);
      assert(document.getElementById("loginGate").getAttribute("aria-labelledby") === "loginTitle", "login dialog label missing");
      assert(!App.trackCardHtml(a, 0).includes("card-play"), "track card still plays directly");
    });

    await test("scrolling keeps only the back button floating and leaves detail headings behind", () => {
      const section = document.getElementById("view-trackDetail");
      const main = document.getElementById("mainView");
      const button = document.getElementById("btnCloseTrackDetail");
      const heading = section.querySelector(".page-header");
      const eyebrow = heading.querySelector(".eyebrow");
      const spacer = document.createElement("div");
      const oldScroll = main.scrollTop;
      const oldHidden = section.classList.contains("hidden");
      const previous = [...main.children].filter(child => child !== section && !child.classList.contains("hidden"));
      try {
        previous.forEach(child => child.classList.add("hidden"));
        section.classList.remove("hidden");
        spacer.style.height = `${main.clientHeight * 2}px`;
        section.append(spacer);
        main.scrollTop = 0;
        const start = heading.getBoundingClientRect().top;
        const buttonStart = button.getBoundingClientRect().top;
        assert(Math.abs(buttonStart - start) < 2, "back button is not aligned with its heading");
        main.scrollTop = 150;
        const scrolled = heading.getBoundingClientRect().top;
        const buttonEnd = button.getBoundingClientRect().top;
        assert(scrolled <= start - 140, "detail heading did not scroll with the content");
        assert(Math.abs(buttonEnd - buttonStart) < 45, "back button did not stay near the top");
        assert(getComputedStyle(heading).position !== "sticky", "detail heading is sticky");
        assert(getComputedStyle(heading).backgroundColor === "rgba(0, 0, 0, 0)", "detail heading has a floating background");
        assert(getComputedStyle(button.parentElement).position === "sticky", "back button wrapper is not sticky");
        assert(button.parentElement !== eyebrow.parentElement, "back button and heading share the sticky element");
      } finally {
        spacer.remove();
        main.scrollTop = oldScroll;
        previous.forEach(child => child.classList.remove("hidden"));
        section.classList.toggle("hidden", oldHidden);
      }
    });

    await test("themes, repeat modes, and account settings are interactive", () => {
      const oldTheme = Preferences.theme;
      const oldRepeat = Preferences.repeat;
      Preferences.write = () => {};
      Preferences.setTheme("white");
      assert(document.documentElement.dataset.theme === "white", "white theme not applied");
      assert(document.getElementById("appFavicon").getAttribute("href").includes("light"), "light favicon not applied");
      Preferences.setTheme("aqua");
      assert(document.documentElement.dataset.theme === "aqua", "aqua theme not applied");
      assert(getComputedStyle(document.body).backgroundColor === "rgb(246, 249, 252)", "aqua base is not white");
      assert(document.documentElement.style.colorScheme === "light", "aqua uses dark controls");
      Preferences.setTheme(oldTheme);
      Preferences.setRepeat("one");
      assert(document.getElementById("btnRepeat").dataset.mode === "one", "repeat mode not applied");
      Preferences.setRepeat(oldRepeat);
      Preferences.write = original.preferenceWrite;
      assert(document.getElementById("view-account"), "account page missing");
      assert(document.getElementById("btnAccountLogout"), "account logout missing");
    });

    await test("mobile fifth tab follows admin, creator, and listener roles", () => {
      const user = state.currentUser;
      const admin = AuthzPlugin.isAdminUser;
      const artists = state.artists;
      const tab = document.getElementById("mobileRoleTab");
      const openArtist = EditAndStampPlugin.openMyArtistOrRequest;
      try {
        state.currentUser = { uid: "role-user" };
        state.artists = [];
        AuthzPlugin.isAdminUser = false;
        AuthzPlugin.applyRoleUI();
        assert(tab.dataset.view === "account", "listener account tab missing");
        state.artists = [{ id: "role-artist", ownerId: "role-user", name: "Artist" }];
        AuthzPlugin.applyRoleUI();
        assert(tab.dataset.view === "registerArtist", "creator tab missing");
        AuthzPlugin.isAdminUser = true;
        AuthzPlugin.applyRoleUI();
        assert(tab.dataset.view === "registerArtist", "admin artist tab missing");
        assert(tab.getAttribute("aria-label") === "アーティスト編集", "admin artist edit label missing");
        assert(!document.getElementById("btnHeaderApprovals").classList.contains("hidden"), "admin header action missing");
        assert(document.getElementById("navApprovals").querySelector("[data-approval-count]").textContent === String(AuthzPlugin.requests.length), "sidebar approval count missing");
        assert(document.getElementById("btnHeaderApprovals").querySelector("[data-approval-count]").textContent === String(AuthzPlugin.requests.length), "header approval count missing");
        assert(document.getElementById("headerActions").classList.contains("admin-actions"), "admin header layout missing");
        if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) {
          const label = tab.querySelector("span");
          assert(label.scrollWidth <= label.clientWidth, "admin artist tab label is clipped");
          assert(getComputedStyle(document.querySelector(".header-approvals-label")).display !== "none", "mobile approval label hidden");
          assert(getComputedStyle(document.querySelector("#btnHeaderApprovals .approval-count")).display !== "none", "mobile approval count hidden");
          assert(document.querySelector(".sidebar-brand").getBoundingClientRect().right <= document.getElementById("headerActions").getBoundingClientRect().left, "mobile approval controls overlap the brand");
        }
        let opened = false;
        EditAndStampPlugin.openMyArtistOrRequest = async () => { opened = true; };
        tab.click();
        assert(opened, "admin artist tab does not open artist editing");
        const navigate = App.navigate, render = window.FirebaseSyncPlugin?.renderRequests;
        let destination = "";
        App.navigate = view => { destination = view; };
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.renderRequests = () => {};
        const mobile = matchMedia(ISMusicConfig.mobileLayoutQuery).matches;
        assert(getComputedStyle(document.querySelector(".header-actions")).display === (mobile ? "flex" : "none"), "header controls use the wrong layout");
        if (mobile) document.getElementById("btnHeaderApprovals").click();
        else {
          assert(!document.getElementById("navApprovals").classList.contains("hidden"), "desktop approvals tab hidden");
          document.getElementById("navApprovals").click();
        }
        assert(destination === "approvals", "admin navigation does not open approvals");
        App.navigate = navigate;
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.renderRequests = render;
        assert(document.getElementById("brandRole").textContent === "ADMIN", "brand role missing");
      } finally {
        state.currentUser = user; AuthzPlugin.isAdminUser = admin; state.artists = artists;
        EditAndStampPlugin.openMyArtistOrRequest = openArtist;
        AuthzPlugin.applyRoleUI();
      }
    });

    await test("track forms fit narrow screens without clipping BPM or file controls", () => {
      const section = document.getElementById("view-uploadTrack");
      const hidden = section.classList.contains("hidden");
      section.classList.remove("hidden");
      try {
        const form = document.getElementById("trackForm").getBoundingClientRect();
        for (const id of ["tBpm", "tAudioFile", "tCoverFile"]) {
          const input = document.getElementById(id).getBoundingClientRect();
          assert(input.left >= form.left + 10 && input.right <= form.right - 10, `${id} overflows its form`);
        }
        assert(document.getElementById("trackForm").scrollWidth <= document.getElementById("trackForm").clientWidth + 1, "track form scrolls horizontally");
      } finally { section.classList.toggle("hidden", hidden); }
    });

    await test("track cards are borderless and expose only title and artist", () => {
      const wrapper = document.createElement("div");
      wrapper.style.width = "180px";
      wrapper.innerHTML = App.trackCardHtml(a, 0);
      document.body.appendChild(wrapper);
      try {
        const card = wrapper.querySelector(".track-card");
        assert(card.dataset.trackMenu !== undefined && card.querySelector(".card-title") && card.querySelector(".card-meta"), "track card information missing");
        assert(!card.querySelector(".card-play, .more-btn, .badge"), "track card still exposes playback or extra metadata");
        assert(getComputedStyle(card).borderTopWidth === "0px" && getComputedStyle(card).backgroundColor === "rgba(0, 0, 0, 0)", "track card is not borderless");
        const shape = document.querySelector("#icon-play path").getBBox();
        assert(Math.abs(shape.x + shape.width / 2 - 12) < 0.1, "play triangle shape is off-center");
      } finally { wrapper.remove(); }
    });

    await test("stamp preview uses a downloaded editing track without selecting a file", async () => {
      const editing = EditAndStampPlugin.editingTrackId, preview = EditAndStampPlugin.previewUrl, previewTrack = EditAndStampPlugin.previewTrackId;
      const getAudio = StorageEngine.getAudioBlob, alert = window.alert, wasPreview = App.preview;
      try {
        EditAndStampPlugin.clearStampPreview();
        EditAndStampPlugin.editingTrackId = a.id;
        const calls = [];
        StorageEngine.getAudioBlob = async id => { calls.push(id); return new Blob(["audio"], { type: "audio/mpeg" }); };
        document.getElementById("btnStampPlay").click();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert(calls.includes(a.id) && App.preview && EditAndStampPlugin.previewTrackId === a.id, "cached editing audio not used");
        EditAndStampPlugin.clearStampPreview();
        StorageEngine.getAudioBlob = async () => null;
        let message = "";
        window.alert = value => { message = value; };
        document.getElementById("btnStampPlay").click();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert(message.includes("音源"), "missing cached audio gives no guidance");
      } finally {
        EditAndStampPlugin.clearStampPreview();
        EditAndStampPlugin.editingTrackId = editing; EditAndStampPlugin.previewUrl = preview; EditAndStampPlugin.previewTrackId = previewTrack;
        StorageEngine.getAudioBlob = getAudio; window.alert = alert; App.preview = wasPreview;
      }
    });

    await test("navigation resets scrolling and zoom stays disabled", () => {
      const navigate = App.navigate;
      const main = document.getElementById("mainView");
      const filler = document.createElement("div");
      filler.style.height = "2000px";
      main.appendChild(filler);
      try {
        App.navigate = original.navigate;
        main.scrollTop = 200;
        App.navigate("search");
        assert(main.scrollTop === 0, "navigation retained scroll position");
        const viewport = document.querySelector('meta[name="viewport"]').content;
        assert(viewport.includes("maximum-scale=1.0") && viewport.includes("user-scalable=no"), "zoom is not disabled");
      } finally { filler.remove(); App.navigate = navigate; }
    });

    await test("stamp seek and timed lyric taps use the preview audio", async () => {
      const editing = EditAndStampPlugin.editingTrackId, lines = EditAndStampPlugin.lines, cursor = EditAndStampPlugin.cursorIndex;
      const prepare = EditAndStampPlugin.prepareStampPreview, audio = App.audio, preview = App.preview;
      try {
        EditAndStampPlugin.editingTrackId = a.id;
        EditAndStampPlugin.lines = [{ time: 12, text: "timed" }, { time: null, text: "untimed" }];
        EditAndStampPlugin.prepareStampPreview = async () => "blob:stamp-test";
        App.audio = { src: "blob:stamp-test", readyState: 1, duration: 100, currentTime: 0, play: async () => {} };
        App.preview = true;
        const seek = document.getElementById("stampSeek");
        assert(seek && seek.type === "range", "stamp seek bar missing");
        EditAndStampPlugin.selectStampLine(1);
        assert(EditAndStampPlugin.cursorIndex === 1, "untimed lyric did not select");
        await EditAndStampPlugin.playStampPreview(12);
        assert(App.audio.currentTime === 12, "timed lyric did not seek");
        assert(Number(seek.value) === 12, "stamp seek bar did not follow playback");
      } finally {
        EditAndStampPlugin.editingTrackId = editing; EditAndStampPlugin.lines = lines; EditAndStampPlugin.cursorIndex = cursor;
        EditAndStampPlugin.prepareStampPreview = prepare; App.audio = audio; App.preview = preview;
      }
    });

    await test("editing can fetch an existing server audio without selecting a replacement", async () => {
      const tracks = state.tracks, getAudio = StorageEngine.getAudioBlob, fetch = StorageEngine.fetchAndCacheTrack, resolve = StorageEngine.resolveSourceUrl;
      try {
        const track = { ...a, driveFileId: "existing-audio", audioFileName: "existing.wav" };
        state.tracks = [track];
        StorageEngine.getAudioBlob = async () => null;
        StorageEngine.resolveSourceUrl = () => "https://example.test/audio";
        let fetched = "";
        StorageEngine.fetchAndCacheTrack = async item => { fetched = item.id; return new Blob(["audio"]); };
        const blob = await EditAndStampPlugin.getExistingAudio(track);
        assert(blob && fetched === track.id, "server audio was not fetched");
        EditAndStampPlugin.showTrackAudio(track);
        assert(document.getElementById("tAudioSavedStatus").textContent.includes("選択済み"), "existing audio not marked selected");
        assert(document.getElementById("tAudioFile").classList.contains("hidden"), "native unselected file label remains visible");
        assert(!document.getElementById("btnFetchTrackAudio").classList.contains("hidden"), "server fetch button hidden");
      } finally {
        state.tracks = tracks; StorageEngine.getAudioBlob = getAudio; StorageEngine.fetchAndCacheTrack = fetch; StorageEngine.resolveSourceUrl = resolve;
        EditAndStampPlugin.showTrackAudio(null);
      }
    });

    await test("account includes app information and version", () => {
      assert(document.getElementById("view-account").textContent.includes("このアプリについて"), "app information missing");
      assert(document.getElementById("appVersion").textContent === ISMusicConfig.appVersion, "app version missing");
    });

    await test("editing metadata keeps existing audio and does not require a new upload", async () => {
      if (!window.firebase) return;
      const tracks = state.tracks, artists = state.artists, user = state.currentUser, editing = EditAndStampPlugin.editingTrackId;
      const auth = firebase.auth, firestore = firebase.firestore, ready = window.FirebaseSyncPlugin?.isReady;
      const upload = EditAndStampPlugin.uploadTrackBundleToDrive, save = Store.save, upsert = Store.upsertTrack;
      try {
        state.currentUser = { uid: "edit-owner" };
        state.artists = [{ id: "edit-artist", ownerId: "edit-owner", name: "Artist" }];
        state.tracks = [{ id: "edit-track", ownerId: "edit-owner", artistId: "edit-artist", title: "Old", lyrics: "same", driveFileId: "server-audio" }];
        EditAndStampPlugin.editingTrackId = "edit-track";
        document.getElementById("tArtistId").innerHTML = '<option value="edit-artist">Artist</option>';
        document.getElementById("tTitle").value = "New";
        document.getElementById("tLyrics").value = "same";
        document.getElementById("tTrackNumber").value = "";
        document.getElementById("tAudioFile").value = "";
        document.getElementById("tCoverFile").value = "";
        let saved, called = false;
        firebase.auth = () => ({ currentUser: { uid: "edit-owner" } });
        firebase.firestore = () => ({ collection: () => ({ doc: () => ({ set: async data => { saved = data; } }) }) });
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.isReady = true;
        EditAndStampPlugin.uploadTrackBundleToDrive = async () => { called = true; };
        Store.save = () => {}; Store.upsertTrack = () => {};
        document.getElementById("trackForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 30));
        assert(saved?.title === "New" && saved.driveFileId === "server-audio", "existing audio was not preserved");
        assert(!called && !("trackNumber" in saved) && !("duration" in saved), "metadata edit unnecessarily uploaded or sent optional fields");
      } finally {
        state.tracks = tracks; state.artists = artists; state.currentUser = user; EditAndStampPlugin.editingTrackId = editing;
        firebase.auth = auth; firebase.firestore = firestore; if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.isReady = ready;
        EditAndStampPlugin.uploadTrackBundleToDrive = upload; Store.save = save; Store.upsertTrack = upsert;
      }
    });

    await test("replacing audio rejects a missing new ID instead of keeping the old ID", async () => {
      if (!window.firebase) return;
      const tracks = state.tracks, artists = state.artists, user = state.currentUser, editing = EditAndStampPlugin.editingTrackId;
      const auth = firebase.auth, firestore = firebase.firestore, ready = window.FirebaseSyncPlugin?.isReady;
      const upload = EditAndStampPlugin.uploadTrackBundleToDrive, duration = Utils.audioDuration, alert = window.alert;
      const input = document.getElementById("tAudioFile"), descriptor = Object.getOwnPropertyDescriptor(input, "files");
      try {
        state.currentUser = { uid: "replace-owner" };
        state.artists = [{ id: "replace-artist", ownerId: "replace-owner", name: "Artist" }];
        state.tracks = [{ id: "replace-track", ownerId: "replace-owner", artistId: "replace-artist", title: "Old", lyrics: "same", driveFileId: "old-audio" }];
        EditAndStampPlugin.editingTrackId = "replace-track";
        document.getElementById("tArtistId").innerHTML = '<option value="replace-artist">Artist</option>';
        document.getElementById("tTitle").value = "New";
        document.getElementById("tLyrics").value = "same";
        document.getElementById("tTrackNumber").value = "";
        Object.defineProperty(input, "files", { configurable: true, value: [new File(["audio"], "new.wav", { type: "audio/wav" })] });
        let saved, message = "", lyrics;
        firebase.auth = () => ({ currentUser: { uid: "replace-owner" } });
        firebase.firestore = () => ({ collection: () => ({ doc: () => ({ set: async data => { saved = data; } }) }) });
        if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.isReady = true;
        EditAndStampPlugin.uploadTrackBundleToDrive = async options => { lyrics = options.lyrics; return {}; };
        Utils.audioDuration = async () => 1;
        window.alert = value => { message = value; };
        document.getElementById("trackForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 30));
        assert(!saved && message.includes("新しい音源ID"), "old audio ID was accepted for replacement");
        assert(lyrics === "", "unchanged lyrics were sent and could create a duplicate");
      } finally {
        state.tracks = tracks; state.artists = artists; state.currentUser = user; EditAndStampPlugin.editingTrackId = editing;
        firebase.auth = auth; firebase.firestore = firestore; if (window.FirebaseSyncPlugin) window.FirebaseSyncPlugin.isReady = ready;
        EditAndStampPlugin.uploadTrackBundleToDrive = upload; Utils.audioDuration = duration; window.alert = alert;
        if (descriptor) Object.defineProperty(input, "files", descriptor); else delete input.files;
      }
    });

    await test("replacement cleanup trashes only old file IDs and verifies the count", async () => {
      const fetch = Utils.fetchJson, token = EditAndStampPlugin.getFirebaseIdToken;
      try {
        EditAndStampPlugin.getFirebaseIdToken = async () => "token";
        let payload;
        Utils.fetchJson = async (url, options) => { payload = JSON.parse(options.body); return { ok: true, trashedCount: 2 }; };
        await EditAndStampPlugin.trashReplacedFiles({ ownerId: "owner" }, { driveFileId: "old-audio", coverFileId: "old-cover", lyricsFileId: "" });
        assert(payload.action === "deleteTrackFolder" && !("trackFolderId" in payload), "cleanup could trash the track folder");
        assert(payload.ownerUid === "owner" && payload.driveFileId === "old-audio" && payload.coverFileId === "old-cover" && !("lyricsFileId" in payload), "cleanup did not send only old files");
        Utils.fetchJson = async () => ({ ok: true, trashedCount: 0 });
        let failed = false;
        try { await EditAndStampPlugin.trashReplacedFiles({ ownerId: "owner" }, { driveFileId: "old-audio" }); } catch { failed = true; }
        assert(failed, "partial cleanup was reported as success");
      } finally { Utils.fetchJson = fetch; EditAndStampPlugin.getFirebaseIdToken = token; }
    });

    await test("all themes use glass and white pickup actions remain readable", () => {
      const theme = Preferences.theme;
      try {
        for (const value of ["black", "white", "aqua"]) {
          Preferences.setTheme(value);
          assert(getComputedStyle(document.querySelector(".header-account")).backdropFilter.includes("blur"), `${value} lacks glass surfaces`);
        }
        Preferences.setTheme("white");
        const button = document.getElementById("newPickupShuffle");
        assert(getComputedStyle(button).color === "rgb(255, 255, 255)", "white theme search button is invisible");
        assert(getComputedStyle(button).backgroundColor !== "rgba(0, 0, 0, 0)", "white theme search button has no surface");
      } finally { Preferences.setTheme(theme); }
    });

    await test("track detail loads missing playback duration and leaves mobile safe space", async () => {
      const tracks = state.tracks, detail = App.detailTrackId, getAudio = StorageEngine.getAudioBlob, resolve = StorageEngine.resolveSourceUrl, duration = Utils.audioDuration, save = Store.save;
      const track = { id: "audit-duration", title: "Duration", artistId: "audit-artist", album: "Single", driveFileId: "duration-file" };
      try {
        state.tracks = [track]; App.detailTrackId = track.id;
        StorageEngine.getAudioBlob = async () => null;
        StorageEngine.resolveSourceUrl = () => "https://example.test/audio";
        Utils.audioDuration = async () => 180;
        Store.save = () => {};
        App.durationRequests.delete(track.id);
        App.hydrateTrackDurations(track);
        await App.durationRequests.get(track.id);
        assert(track.duration === 180 && document.querySelector("#detailTracks .album-track-duration").textContent === "3:00", "missing duration not loaded into track row");
        if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) {
          document.body.classList.add("track-detail-view", "has-track");
          assert(parseFloat(getComputedStyle(document.getElementById("mainView")).paddingBottom) >= 210, "detail content can overlap mobile player");
        }
      } finally {
        state.tracks = tracks; App.detailTrackId = detail; StorageEngine.getAudioBlob = getAudio; StorageEngine.resolveSourceUrl = resolve; Utils.audioDuration = duration; Store.save = save;
        App.durationRequests.delete(track.id); document.body.classList.remove("track-detail-view");
      }
    });

    await test("account controls use the sidebar on desktop and stay right-aligned on mobile", async () => {
      const header = document.getElementById("btnMobileLogout");
      const hidden = header.classList.contains("hidden");
      header.classList.remove("hidden");
      const rect = header.getBoundingClientRect();
      if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) assert(Math.abs(innerWidth - rect.right - 12) < 2, "account header not aligned right");
      else {
        assert(getComputedStyle(document.querySelector(".header-actions")).display === "none", "desktop header controls remain visible");
        assert(getComputedStyle(document.querySelector("#sidebarNav [data-view='account']")).display !== "none", "desktop account tab hidden");
      }
      assert(document.querySelector("#view-account #storageStats"), "storage stats not in account page");
      assert(!document.querySelector("#authBox #storageStats"), "storage stats still in sidebar");
      const button = document.createElement("button");
      button.innerHTML = "<span>name</span><img alt=''>";
      await Utils.withButtonLock(button, "busy", async () => {
        assert(button.querySelector("img"), "icon removed while busy");
      });
      assert(button.querySelector("img"), "icon removed after busy");
      header.classList.toggle("hidden", hidden);
    });

    await test("desktop sidebar extends to the viewport and the mini player is centered in the remaining area", () => {
      if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) return;
      const bar = document.querySelector(".mini-player").getBoundingClientRect();
      const shell = document.querySelector(".app-shell").getBoundingClientRect();
      const sidebar = document.querySelector(".sidebar").getBoundingClientRect();
      assert(Math.abs(shell.bottom - innerHeight) < 1 && Math.abs(sidebar.bottom - innerHeight) < 1, "sidebar does not reach the viewport bottom");
      assert(Math.abs((bar.left + bar.right) / 2 - (sidebar.right + innerWidth) / 2) < 1, "mini player is not centered in the content area");
      assert(bar.left > sidebar.right && bar.bottom < innerHeight, "mini player overlaps the sidebar or viewport edge");
      assert(getComputedStyle(document.querySelector(".mini-player")).position === "fixed", "mini player can move behind browser chrome");
    });

    await test("widths up to 1100 use mobile navigation and wider screens keep desktop controls", () => {
      const mobile = matchMedia(ISMusicConfig.mobileLayoutQuery).matches;
      assert(mobile === (innerWidth <= 1100), "mobile breakpoint is not 1100px");
      assert(getComputedStyle(document.getElementById("mobileNav")).display === (mobile ? "grid" : "none"), "navigation does not follow the tablet breakpoint");
      assert(getComputedStyle(document.querySelector(".player-bar")).display === "none", "legacy playback bar is still visible");
      assert(getComputedStyle(document.getElementById("miniPlayer")).display === "flex", "mini player is hidden");
      assert(App.defaultLyricsVisible() === !mobile, "lyrics default does not follow the tablet breakpoint");
    });

    await test("account cards are spaced and aqua cards do not blur while scrolling", () => {
      const theme = document.documentElement.dataset.theme;
      original.navigate.call(App, "account");
      const cards = document.querySelectorAll("#view-account > .form-card");
      assert(cards[1].getBoundingClientRect().top - cards[0].getBoundingClientRect().bottom >= 17, "account cards touch");
      document.documentElement.dataset.theme = "aqua";
      original.navigate.call(App, "home");
      App.renderHome();
      const card = document.querySelector(".track-card");
      assert(getComputedStyle(card).backdropFilter === "none", "scrolling card still blurs");
      assert(!card.querySelector(".card-actions"), "old bottom controls remain");
      assert(!card.querySelector(".cover-wrap .card-play"), "track artwork still plays directly");
      const menu = document.getElementById("trackMenu");
      assert(getComputedStyle(menu).backdropFilter.includes("blur"), "menu lacks glass effect");
      assert(getComputedStyle(menu).backgroundColor.startsWith("rgba") && Number(getComputedStyle(menu).backgroundColor.split(",")[3].replace(")", "")) >= 0.85, "menu is too transparent");
      document.documentElement.dataset.theme = theme;
    });

    await test("text buttons retain horizontal padding outside icon-only controls", () => {
      const buttons = [...document.querySelectorAll(".btn")].filter(button => !button.classList.contains("detail-icon-btn") && !button.closest(".now-options"));
      assert(buttons.length > 0, "buttons missing");
      assert(buttons.every(button => {
        const style = getComputedStyle(button);
        return parseFloat(style.paddingLeft) >= 10 && parseFloat(style.paddingRight) >= 10;
      }), "text button padding missing");
    });

    await test("pending notifications stay visible alongside completion notices", async () => {
      const toast = Utils.toast;
      Utils.toast = original.toast;
      Utils.startTask("audit-task", "処理中...");
      Utils.toast("保存完了");
      const el = document.getElementById("toastEl");
      assert(!el.classList.contains("hidden") && el.textContent.includes("処理中") && el.textContent.includes("保存完了"), "pending task overwritten");
      await new Promise(resolve => setTimeout(resolve, 3100));
      assert(!el.classList.contains("hidden") && el.textContent.includes("処理中"), "pending task disappeared");
      Utils.finishTask("audit-task");
      assert(!el.textContent.includes("処理中"), "completed task remains pending");
      const notice = Utils.notices.find(item => item.message === "保存完了");
      if (notice) Utils.dismissNotice(notice.id);
      Utils.toast = toast;
    });

    await test("device manager supports selection and bulk actions", async () => {
      const all = StorageEngine.idbAll, remove = StorageEngine.removeTrackCache, save = Store.saveLibrary;
      const selection = App.deviceSelection, tracks = App.deviceTracks, library = state.myLibraryIds, confirm = window.confirm;
      try {
        StorageEngine.idbAll = async () => [{ trackId: "audit-a", size: 100 }, { trackId: "audit-b", size: 200 }];
        StorageEngine.removeTrackCache = async () => {};
        Store.saveLibrary = () => {};
        window.confirm = () => true;
        state.myLibraryIds = [];
        App.deviceSelection = new Set();
        await App.renderDeviceManager();
        assert(document.querySelectorAll("[data-device-track]").length === 2, "cached tracks missing");
        App.deviceSelection.add("audit-a"); App.deviceSelection.add("audit-b");
        await App.manageDevice("library-add");
        assert(state.myLibraryIds.includes("audit-a") && state.myLibraryIds.includes("audit-b"), "bulk library add failed");
        await App.manageDevice("delete");
        assert(App.deviceSelection.size === 0, "selection not cleared after bulk delete");
      } finally {
        StorageEngine.idbAll = all; StorageEngine.removeTrackCache = remove; Store.saveLibrary = save;
        App.deviceSelection = selection; App.deviceTracks = tracks; state.myLibraryIds = library; window.confirm = confirm;
      }
    });

    await test("stamp tool and user-facing server labels follow the theme", () => {
      const theme = document.documentElement.dataset.theme;
      document.documentElement.dataset.theme = "white";
      const stamp = getComputedStyle(document.getElementById("stampToolBox"));
      assert(stamp.backgroundColor !== "rgb(20, 20, 25)", "stamp tool remains dark");
      assert(document.getElementById("audioUploadHint").textContent.includes("サーバー"), "server label missing");
      assert(!document.getElementById("deleteAccountZone").textContent.includes("Google Drive"), "Google Drive exposed to user");
      document.documentElement.dataset.theme = theme;
    });

    await test("account display name is saved to Firebase and local preferences", async () => {
      if (!window.FirebaseSyncPlugin) return;
      const plugin = window.FirebaseSyncPlugin;
      const auth = plugin.auth;
      const update = plugin.updateAuthUI;
      const write = Preferences.write;
      const name = Preferences.profileName;
      const user = state.currentUser;
      let saved = "";
      try {
        plugin.auth = { currentUser: { updateProfile: async data => { saved = data.displayName; } } };
        plugin.updateAuthUI = () => {};
        Preferences.write = () => {};
        state.currentUser = { uid: "account-test", displayName: "Old" };
        document.getElementById("accountName").value = "New Name";
        document.getElementById("accountForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert(saved === "New Name" && Preferences.profileName === "New Name", "account name not saved");
      } finally {
        plugin.auth = auth; plugin.updateAuthUI = update; Preferences.write = write; Preferences.profileName = name; state.currentUser = user;
      }
    });

    await test("account avatar uploads persist and update the header", async () => {
      if (!window.FirebaseSyncPlugin) return;
      const plugin = window.FirebaseSyncPlugin;
      const auth = plugin.auth, db = plugin.db, update = plugin.updateAuthUI;
      const prepare = Utils.prepareImage, write = Preferences.write, user = state.currentUser;
      const input = document.getElementById("accountPhotoFile");
      const descriptor = Object.getOwnPropertyDescriptor(input, "files");
      let saved;
      try {
        plugin.auth = { currentUser: { uid: "avatar-user", updateProfile: async () => {} } };
        plugin.db = { collection: name => ({ doc: id => ({ set: async data => { saved = { name, id, data }; } }) }) };
        plugin.updateAuthUI = () => {};
        Utils.prepareImage = async () => "data:image/png;base64,avatar";
        Preferences.write = () => {};
        state.currentUser = { uid: "avatar-user", displayName: "Avatar" };
        document.getElementById("accountName").value = "Avatar";
        Object.defineProperty(input, "files", { configurable: true, value: [{ name: "avatar.png", type: "image/png" }] });
        document.getElementById("accountForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert(saved?.name === "userProfiles" && saved.id === "avatar-user", "avatar not saved to profile");
        assert(document.getElementById("headerAvatarImage").getAttribute("src") === "data:image/png;base64,avatar", "header avatar not updated");
      } finally {
        plugin.auth = auth; plugin.db = db; plugin.updateAuthUI = update; Utils.prepareImage = prepare; Preferences.write = write; state.currentUser = user;
        if (descriptor) Object.defineProperty(input, "files", descriptor); else delete input.files;
      }
    });

    await test("lyrics can be toggled without hiding desktop artwork", () => {
      const lyrics = state.parsedLyrics, open = App.lyricsOpen;
      try {
        App.setLyricsVisible(false);
        assert(document.getElementById("lyricsContainer").classList.contains("hidden"), "explicitly closed lyrics remain visible");
        App.setLyricsVisible(true);
        assert(!document.getElementById("lyricsContainer").classList.contains("hidden"), "lyrics button did not reveal lyrics");
        if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) assert(getComputedStyle(document.getElementById("nowCover")).display === "none", "mobile art not replaced by lyrics");
        else assert(getComputedStyle(document.getElementById("nowCover")).display !== "none", "desktop art hidden when lyrics opened");
        state.parsedLyrics = Utils.parseLyrics("01:12.0|歌詞の本文\n次の行");
        App.renderLyrics();
        const lines = document.querySelectorAll("#lyricsContainer .lyric-line");
        assert(lines.length === 2 && lines[0].textContent.trim() === "歌詞の本文" && !lines[0].querySelector(".lyric-time"), "lyric timestamps are visible");
        assert(lines[0].dataset.index === "0" && state.parsedLyrics[0].time === 72, "lyric seeking data lost");
      } finally {
        state.parsedLyrics = lyrics;
        App.renderLyrics();
        App.setLyricsVisible(open);
      }
    });

    await test("track cards open details and mobile player opens as a sheet", async () => {
      const navigate = App.navigate;
      const open = App.lyricsOpen;
      state.tracks = [a, b];
      App.navigate = original.navigate;
      original.navigate.call(App, "home");
      App.openTrackDetail(a.id);
      assert(!document.getElementById("view-trackDetail").classList.contains("hidden"), "track details not opened");
      assert(document.getElementById("detailTitle").textContent === a.title, "wrong detail track");
      App.navigate("nowPlaying");
      assert(App.lyricsOpen === open, "player did not preserve the lyrics state");
      await new Promise(resolve => setTimeout(resolve, 100));
      assert(document.body.classList.contains("player-expanded"), "player sheet not opened");
      assert(!document.getElementById("view-trackDetail").classList.contains("hidden"), "underlying detail hidden");
      App.closeNowPlaying();
      await new Promise(resolve => setTimeout(resolve, 400));
      assert(document.getElementById("view-nowPlaying").classList.contains("hidden"), "player sheet not closed");
      App.navigate = navigate;
    });

    await test("back controls are circular glass icon buttons with accessible labels", () => {
      const section = document.getElementById("view-trackDetail"), hidden = section.classList.contains("hidden");
      const theme = Preferences.theme;
      section.classList.remove("hidden");
      try {
        const button = document.getElementById("btnCloseTrackDetail");
        assert(getComputedStyle(button.parentElement).position === "sticky", "back button does not stay visible while scrolling");
        for (const value of ["black", "white", "aqua"]) {
          Preferences.theme = value; Preferences.applyTheme();
          const style = getComputedStyle(button), icon = button.querySelector("use");
          assert(style.width === "44px" && style.height === "44px" && style.borderRadius === "50%", `${value} back button is not circular`);
          assert(style.backdropFilter.includes("blur") && style.boxShadow !== "none", `${value} back button lacks glass and shadow`);
          assert(button.textContent.trim() === "" && icon.getAttribute("href") === "#icon-back", "back button is not icon-only");
          assert(button.getAttribute("aria-label") === "戻る" && button.title === "戻る", "back button lacks an accessible name");
        }
      } finally {
        Preferences.theme = theme; Preferences.applyTheme();
        section.classList.toggle("hidden", hidden);
      }
    });

    await test("mobile tabs and mini player use matching pill shapes", () => {
      if (!matchMedia(ISMusicConfig.mobileLayoutQuery).matches) return;
      assert(getComputedStyle(document.getElementById("mobileNav")).borderRadius === "999px", "tab shape not pill");
      assert(getComputedStyle(document.getElementById("miniPlayer")).borderRadius === "999px", "mini player shape not pill");
      const hidden = document.getElementById("miniPlayer").classList.contains("hidden");
      document.getElementById("miniPlayer").classList.remove("hidden");
      const mini = document.getElementById("miniPlayer").getBoundingClientRect();
      const nav = document.getElementById("mobileNav").getBoundingClientRect();
      assert(nav.top - mini.bottom >= 9, "mini player and tabs touch");
      assert(document.getElementById("miniNext").previousElementSibling.id === "miniPlay", "mini next button is not to the right of play");
      document.getElementById("miniPlayer").classList.toggle("hidden", hidden);
    });

    await test("track cards keep library and download in the long-press menu", () => {
      const library = state.myLibraryIds;
      state.myLibraryIds = [];
      const html = App.trackCardHtml(a, 0);
      assert(html.includes("data-track-menu") && !html.includes('data-action="card-play"'), "track card still plays directly");
      const button = document.createElement("button");
      document.body.appendChild(button);
      TrackMenu.open({ currentTarget: button }, a.id, button);
      assert(TrackMenu.el.querySelector('[data-act="lib"]') && TrackMenu.el.querySelector('[data-act="save"]'), "menu actions missing");
      StorageEngine.savedIds.add(a.id);
      TrackMenu.open({ currentTarget: button }, a.id, button);
      assert(TrackMenu.el.querySelector('[data-act="removeCache"]'), "download delete action missing");
      button.remove();
      TrackMenu.el.classList.add("hidden");
      StorageEngine.savedIds.delete(a.id);
      state.myLibraryIds = library;
    });

    await test("now playing keeps only title and artist metadata and equal icon controls", () => {
      assert(!document.getElementById("nowBadges") && !document.getElementById("nowDesc"), "detail metadata remains in player");
      const lyrics = document.getElementById("btnNowLyrics"), repeat = document.getElementById("nowRepeat");
      assert(lyrics.querySelector("span").classList.contains("sr-only"), "lyrics label is visible");
      const a = getComputedStyle(lyrics), b = getComputedStyle(repeat);
      assert(a.width === b.width && a.height === b.height && a.padding === b.padding, "lyrics and repeat controls differ");
      const panel = getComputedStyle(document.getElementById("lyricsPanel"));
      assert(panel.borderTopWidth === "0px" && panel.paddingTop === "10px" && panel.backgroundColor === "rgba(0, 0, 0, 0)", "lyrics panel is not borderless and blended");
    });

    await test("mobile lyrics fill the sheet and keep the title and controls anchored below", async () => {
      if (!matchMedia(ISMusicConfig.mobileLayoutQuery).matches) return;
      const navigate = App.navigate, open = App.lyricsOpen;
      const scroll = document.getElementById("lyricsContainer"), html = scroll.innerHTML;
      try {
        App.navigate = original.navigate;
        App.setLyricsVisible(false);
        App.navigate("nowPlaying");
        assert(!App.lyricsOpen, "closed mobile lyrics reopened");
        App.setLyricsVisible(true);
        scroll.innerHTML = Array.from({ length: 30 }, (_, i) => `<div class="lyric-line">歌詞 ${i + 1}</div>`).join("");
        await new Promise(resolve => setTimeout(resolve, 350));
        const sheet = document.getElementById("view-nowPlaying").getBoundingClientRect();
        const panel = document.getElementById("lyricsPanel").getBoundingClientRect();
        const title = document.getElementById("nowTitle").getBoundingClientRect();
        const options = document.querySelector(".now-options").getBoundingClientRect();
        assert(panel.left - sheet.left <= 12 && sheet.right - panel.right <= 12, "lyrics do not reach the sheet edges");
        assert(panel.height > sheet.height * 0.5, "lyrics do not use remaining vertical space");
        assert(title.top >= panel.bottom && sheet.bottom - options.bottom <= 18, "title and controls are not anchored at the bottom");
        assert(scroll.scrollHeight > scroll.clientHeight && scroll.clientHeight > panel.height - 65, "lyrics do not scroll within their expanded area");
        App.setLyricsVisible(false);
        const art = document.getElementById("nowCover").getBoundingClientRect();
        const artTitle = document.getElementById("nowTitle").getBoundingClientRect();
        assert(art.width > 0 && Math.abs(art.width - art.height) < 1, "artwork lost its square shape");
        assert(Math.abs(artTitle.top - title.top) < 1, "title moves when switching between lyrics and artwork");
      } finally {
        scroll.innerHTML = html;
        App.setLyricsVisible(open);
        App.closeNowPlaying();
        await new Promise(resolve => setTimeout(resolve, 350));
        App.navigate = navigate;
      }
    });

    await test("desktop player fills the screen with artwork and controls left and lyrics right", async () => {
      if (matchMedia(ISMusicConfig.mobileLayoutQuery).matches) return;
      const navigate = App.navigate, open = App.lyricsOpen;
      try {
        App.navigate = original.navigate;
        App.setLyricsVisible(true);
        App.navigate("nowPlaying");
        assert(App.lyricsOpen, "open desktop lyrics closed");
        await new Promise(resolve => setTimeout(resolve, 350));
        const rect = id => document.getElementById(id).getBoundingClientRect();
        const sheet = rect("view-nowPlaying"), art = rect("nowCover"), panel = rect("lyricsPanel"), title = rect("nowTitle");
        const controls = document.querySelector(".now-controls").getBoundingClientRect();
        assert(sheet.left === 0 && sheet.top === 0 && sheet.width >= innerWidth - 1 && sheet.height >= innerHeight - 1, "desktop player is not full screen");
        assert(art.width > 0 && Math.abs(art.width - art.height) < 1 && art.right < panel.left, "desktop art is not square and to the left of lyrics");
        assert(title.right <= panel.left && controls.right <= panel.left && panel.height > sheet.height * 0.6, "desktop controls are not left of the expanded lyrics");
        assert(getComputedStyle(document.getElementById("lyricsContainer")).display !== "none", "desktop lyrics did not open");
      } finally {
        App.setLyricsVisible(open);
        App.closeNowPlaying();
        await new Promise(resolve => setTimeout(resolve, 350));
        App.navigate = navigate;
      }
    });

    await test("active lyrics wrap without creating a horizontal scrollbar", () => {
      const lyrics = state.parsedLyrics, open = App.lyricsOpen;
      const box = document.getElementById("lyricsContainer");
      const sheet = document.getElementById("view-nowPlaying"), hidden = sheet.classList.contains("hidden");
      try {
        sheet.classList.remove("hidden");
        state.parsedLyrics = [{ time: 0, text: "長い歌詞".repeat(80) }];
        App.renderLyrics();
        App.setLyricsVisible(true);
        const line = box.querySelector(".lyric-line");
        line.classList.add("active");
        assert(box.clientWidth > 0, "lyrics layout was not measured");
        assert(getComputedStyle(box).overflowX === "hidden", "lyrics allow horizontal scrolling");
        assert(getComputedStyle(line).overflowWrap === "anywhere", "long lyrics cannot wrap");
        assert(getComputedStyle(line).transform === "none", "active lyric scales outside its container");
        assert(box.scrollWidth <= box.clientWidth + 1, "active lyric creates horizontal overflow");
      } finally {
        state.parsedLyrics = lyrics;
        App.renderLyrics();
        App.setLyricsVisible(open);
        sheet.classList.toggle("hidden", hidden);
      }
    });

    await test("focused lyrics align at the top and earlier lines scroll out of view", async () => {
      const lyrics = state.parsedLyrics, open = App.lyricsOpen;
      const box = document.getElementById("lyricsContainer");
      const sheet = document.getElementById("view-nowPlaying"), hidden = sheet.classList.contains("hidden");
      const match = window.matchMedia, behavior = box.style.scrollBehavior;
      try {
        window.matchMedia = query => query === "(prefers-reduced-motion: reduce)" ? { matches: true } : match.call(window, query);
        box.style.scrollBehavior = "auto";
        sheet.classList.remove("hidden");
        App.setLyricsVisible(true);
        state.parsedLyrics = Array.from({ length: 8 }, (_, i) => ({ time: i, text: `歌詞 ${i + 1}` }));
        App.renderLyrics();
        const lines = box.querySelectorAll(".lyric-line");
        App.scrollLyricIntoFocus(lines[3]);
        await new Promise(resolve => setTimeout(resolve, 400));
        const padding = parseFloat(getComputedStyle(box).paddingTop) || 0;
        assert(Math.abs(lines[3].getBoundingClientRect().top - box.getBoundingClientRect().top - padding) < 2, "focused lyric is not at the top");
        assert(lines[0].getBoundingClientRect().bottom < box.getBoundingClientRect().top, "earlier lyric did not scroll out");
        App.scrollLyricIntoFocus(lines[7]);
        await new Promise(resolve => setTimeout(resolve, 400));
        assert(Math.abs(lines[7].getBoundingClientRect().top - box.getBoundingClientRect().top - padding) < 2, "last lyric cannot reach the top");
      } finally {
        state.parsedLyrics = lyrics;
        App.renderLyrics();
        App.setLyricsVisible(open);
        sheet.classList.toggle("hidden", hidden);
        window.matchMedia = match; box.style.scrollBehavior = behavior;
      }
    });

    await test("album tracks sort by number then Japanese title and detail shows duration and menu", () => {
      const tracks = state.tracks;
      try {
        state.tracks = [
          { ...a, title: "か", trackNumber: null },
          { ...b, title: "あ", album: "A", duration: 125 },
          { id: "audit-c", title: "さ", artistId: a.artistId, album: "A", trackNumber: 2 },
          { id: "audit-d", title: "別", artistId: "other", album: "A", trackNumber: 1 }
        ];
        assert(Store.albumTracks(state.tracks[0]).map(t => t.id).join(",") === "audit-c,audit-b,audit-a", "album order incorrect");
        App.detailTrackId = a.id; App.renderTrackDetail();
        const rows = [...document.querySelectorAll("#detailTracks .album-track")];
        assert(rows.length === 3 && rows[1].textContent.includes("2:05") && rows[1].hasAttribute("data-track-menu"), "track row missing duration or long-press menu");
        assert(document.getElementById("detailLibrary").querySelector("svg") && document.getElementById("detailDownload").querySelector("svg"), "detail actions are not icon-only");
        assert(getComputedStyle(document.getElementById("detailLibrary")).color === getComputedStyle(document.getElementById("detailDownload")).color, "detail action colors differ");
        assert(document.getElementById("tTrackNumber").min === "1" && document.getElementById("tTrackNumber").max === "999", "track number input missing");
        assert(Store.albumTracks({ ...a, album: "Single" }).length === 1, "singles were grouped");
      } finally { state.tracks = tracks; }
    });

    await test("media session exposes title, artist, artwork and transport actions", () => {
      if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
      const artists = state.artists;
      const step = App.stepTrack, navigate = App.navigate;
      try {
        state.artists = [{ id: "audit-artist", name: "Artist" }];
        const track = { ...a, coverUrl: "https://example.test/cover.jpg" };
        App.updateMediaSession(track);
        const meta = navigator.mediaSession.metadata;
        assert(meta.title === track.title && meta.artist === "Artist" && meta.artwork[0].src === track.coverUrl, "media metadata missing");
        assert(typeof navigator.mediaSession.setActionHandler === "function", "media actions unavailable");
        const calls = [];
        App.stepTrack = delta => calls.push(delta);
        App.navigate = () => calls.push("open");
        document.getElementById("miniNext").click();
        assert(calls.join(",") === "1", "mini next did not advance without opening player");
      } finally { state.artists = artists; App.stepTrack = step; App.navigate = navigate; }
    });

    await test("uploaded audio metadata provides track duration", async () => {
      const data = new Uint8Array(8044);
      const view = new DataView(data.buffer);
      const text = (offset, value) => [...value].forEach((char, index) => data[offset + index] = char.charCodeAt(0));
      text(0, "RIFF"); view.setUint32(4, 8036, true); text(8, "WAVE"); text(12, "fmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
      text(36, "data"); view.setUint32(40, 8000, true); data.fill(128, 44);
      const duration = await Utils.audioDuration(new Blob([data], { type: "audio/wav" }));
      assert(duration === 1, "audio duration was not read");
    });

    await test("dangerous actions require two confirmations", () => {
      const confirm = window.confirm;
      const calls = [];
      window.confirm = message => { calls.push(message); return calls.length < 2 ? true : false; };
      assert(!Utils.confirmDanger("Delete"), "second confirmation bypassed");
      assert(calls.length === 2, "two-step confirmation missing");
      window.confirm = confirm;
    });

    await test("repeat modes stop or loop at the end correctly", () => {
      const originalStep = App.stepTrack;
      const originalMode = Preferences.repeat;
      const originalPlay = App.playTrack;
      const originalCurrent = App.currentTrackId;
      const tracks = state.tracks;
      const calls = [];
      App.stepTrack = (delta, options) => calls.push([delta, options?.automatic]);
      Preferences.repeat = "single";
      App.onTrackEnded();
      assert(calls.length === 0, "single mode advanced");
      Preferences.repeat = "off";
      App.onTrackEnded();
      assert(calls.length === 1 && calls[0][1], "one-pass mode did not stop at queue boundary");
      App.stepTrack = originalStep;
      state.tracks = [a, b]; App.currentTrackId = b.id; App.queue = null;
      App.playTrack = index => calls.push(index);
      calls.length = 0;
      App.stepTrack(1, { automatic: true });
      assert(calls.length === 0, "one-pass mode wrapped");
      Preferences.repeat = "all";
      App.stepTrack(1, { automatic: true });
      assert(calls.includes(0), "all mode did not wrap");
      App.playTrack = originalPlay;
      App.currentTrackId = originalCurrent;
      state.tracks = tracks;
      Preferences.repeat = originalMode;
    });

    await test("admins can delete other creators' tracks but cannot edit them", () => {
      const user = state.currentUser;
      const admin = AuthzPlugin.isAdminUser;
      const tracks = state.tracks;
      const menu = TrackMenu.el.innerHTML;
      const hidden = TrackMenu.el.classList.contains("hidden");
      const editing = EditAndStampPlugin.editingTrackId;
      try {
        state.currentUser = { uid: "admin" };
        AuthzPlugin.isAdminUser = true;
        state.tracks = [{ id: "other-track", ownerId: "creator", title: "Other" }];
        const track = state.tracks[0];
        assert(AuthzPlugin.canDeleteTrack(track) && !AuthzPlugin.canEditTrack(track), "admin edit permission incorrect");
        const button = document.createElement("button");
        document.body.appendChild(button);
        TrackMenu.open({ currentTarget: button }, track.id, button);
        button.remove();
        assert(TrackMenu.el.textContent.includes("削除") && !TrackMenu.el.textContent.includes("編集"), "admin menu exposes edit");
        EditAndStampPlugin.openEditTrack(track.id);
        assert(EditAndStampPlugin.editingTrackId === editing, "admin opened edit form");
        state.currentUser = { uid: "creator" };
        AuthzPlugin.isAdminUser = false;
        assert(AuthzPlugin.canEditTrack(track) && AuthzPlugin.canDeleteTrack(track), "creator permission missing");
      } finally {
        state.currentUser = user;
        AuthzPlugin.isAdminUser = admin;
        state.tracks = tracks;
        TrackMenu.el.innerHTML = menu;
        TrackMenu.el.classList.toggle("hidden", hidden);
        EditAndStampPlugin.editingTrackId = editing;
      }
    });

    await test("mobile logout and player controls remain visible", async () => {
      if (window.setISMusicTestViewport) await window.setISMusicTestViewport(420);
      if (!matchMedia(ISMusicConfig.mobileLayoutQuery).matches) return;
      const logout = document.getElementById("btnMobileLogout");
      logout.classList.remove("hidden");
      assert(getComputedStyle(logout).display !== "none", "mobile logout hidden");
      assert(getComputedStyle(document.querySelector(".player-right")).display !== "none", "mobile player controls hidden");
      assert(getComputedStyle(document.getElementById("mobileNav")).display !== "none", "mobile navigation hidden");
      assert(parseFloat(getComputedStyle(document.getElementById("mobileNav")).borderRadius) > 0, "mobile navigation is not floating");
      logout.classList.add("hidden");
    });
  } finally {
    state.tracks = original.tracks; state.artists = original.artists; state.currentUser = original.user;
    state.myLibraryIds = original.library; state.myLibraryAddedAt = original.added;
    state.playCounts = original.plays; state.genreCounts = original.genres; state.currentTrackIndex = original.index;
    state.totalPlayCount = original.total;
    state.parsedLyrics = original.lyrics; SearchPlugin.filters = original.filters; PlaylistPlugin.playlists = original.playlists;
    App.queue = original.queue; App.currentTrackId = original.current; App.playRequest = original.request;
    App.preview = original.preview; App.playCounted = original.counted; App.activeLibCat = original.category;
    App.setLyricsVisible(original.lyricsOpen, { persist: false });
    App.offlineMode = original.offlineMode; App.catalogReady = original.catalogReady; App.manualOffline = original.manualOffline; App.syncOfflineUI();
    App.detailTrackId = original.detailTrackId; App.detailPrevView = original.detailPrevView;
    Preferences.uid = original.preferenceUid; Preferences.theme = original.theme; Preferences.repeat = original.repeat; Preferences.profileName = original.profile; Preferences.coverColor = original.coverColor; Preferences.write = original.preferenceWrite; Preferences.applyTheme();
    Preferences.profilePhoto = original.profilePhoto; Preferences.profilePhotoName = original.profilePhotoName; Preferences.avatarPreviewUrl = original.avatarPreview; Preferences.removeAvatar = original.removeAvatar; Preferences.syncHeader(state.currentUser); Preferences.syncAvatarPreview();
    document.getElementById("mobileRoleTab")?.classList.toggle("hidden", original.roleHidden);
    App.renderAll = original.render; App.navigate = original.navigate; Utils.toast = original.toast;
    Utils.renderNotifications();
    window.alert = original.alert; window.confirm = original.confirm; Store.save = original.save;
    Store.recordPlay = original.record; Store.clearPersonal = original.clearPersonal; Utils.fetchJson = original.fetchJson;
    EditAndStampPlugin.getFirebaseIdToken = original.idToken;
    if (window.FirebaseSyncPlugin) {
      window.FirebaseSyncPlugin.auth = original.syncAuth;
      window.FirebaseSyncPlugin.db = original.syncDb;
      window.FirebaseSyncPlugin.recordPlay = original.syncPlay;
      window.FirebaseSyncPlugin.catalogUnsubs = original.catalogUnsubs;
      window.FirebaseSyncPlugin.personalUnsubs = original.personalUnsubs;
    }
    StorageEngine.getAudioBlob = original.getAudio; StorageEngine.getCoverBlob = original.getCover;
    StorageEngine.resolveSourceUrl = original.resolve; StorageEngine.saveAudioBlob = original.saveAudio;
    StorageEngine.fetchAndCacheCover = original.fetchCover; window.fetch = original.fetch; App.audio.play = original.play;
    if (original.src === null) App.audio.removeAttribute("src"); else App.audio.setAttribute("src", original.src);
    for (const id of ["audit-a", "audit-b", "audit-c"]) if (state.objectUrls[id]) { URL.revokeObjectURL(state.objectUrls[id]); delete state.objectUrls[id]; }
    EditAndStampPlugin.lines = original.stamp; EditAndStampPlugin.cursorIndex = original.stampIndex;
    document.getElementById("tLyrics").value = original.stampText;
    for (const [key, value] of savedPersonal) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    for (const [key, value] of savedLyrics) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    if (legacy === null) localStorage.removeItem(Store.LEGACY_OWNER_KEY); else localStorage.setItem(Store.LEGACY_OWNER_KEY, legacy);
    App.renderAll();
    original.navigate.call(App, original.view);
  }
  return results;
};
