const Preferences = {
  theme: "black",
  repeat: "off",
  volume: 0.8,
  profileName: "",
  profilePhoto: "",
  profilePhotoName: "",
  avatarPreviewUrl: null,
  removeAvatar: false,
  savingAccount: false,
  coverColor: null,
  uid: null,
  init() {
    this.volume = this.readVolume();
    this.loadUser(null);
    this.bindAccount();
  },
  key(name, uid = this.uid) { return uid ? `ismusic_${name}_${uid}` : `ismusic_${name}`; },
  read(name, fallback = "") {
    try { return localStorage.getItem(this.key(name)) || fallback; } catch { return fallback; }
  },
  write(name, value) {
    try {
      localStorage.setItem(this.key(name), value);
      if (name === "theme") localStorage.setItem("ismusic_theme", value);
    } catch (err) { console.warn("preferences save failed", err); }
  },
  readVolume() {
    try {
      const saved = localStorage.getItem("ismusic_volume");
      if (saved === null || saved.trim() === "") return 0.8;
      const volume = Number(saved);
      return Number.isFinite(volume) && volume >= 0 && volume <= 1 ? volume : 0.8;
    } catch (err) { console.warn("volume preference load failed", err); return 0.8; }
  },
  saveVolume(volume) {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1 || volume === this.volume) return;
    this.volume = volume;
    try { localStorage.setItem("ismusic_volume", String(volume)); }
    catch (err) { console.warn("volume preference save failed", err); }
  },
  lyricsKey(mobile) { return mobile ? "ismusic_lyrics_visible_mobile" : "ismusic_lyrics_visible_desktop"; },
  readLyricsVisible(mobile, fallback) {
    try {
      const saved = localStorage.getItem(this.lyricsKey(mobile));
      return saved === "true" ? true : saved === "false" ? false : fallback;
    } catch (err) { console.warn("lyrics preference load failed", err); return fallback; }
  },
  saveLyricsVisible(mobile, open) {
    try { localStorage.setItem(this.lyricsKey(mobile), String(open)); }
    catch (err) { console.warn("lyrics preference save failed", err); }
  },
  loadUser(uid) {
    this.uid = uid || null;
    let fallback = "black";
    if (!uid) { try { fallback = localStorage.getItem("ismusic_theme") || fallback; } catch {} }
    this.theme = this.read("theme", fallback);
    if (!["white", "black", "aqua"].includes(this.theme)) this.theme = "black";
    this.repeat = this.read("repeat", "off");
    if (!["off", "all", "one", "single"].includes(this.repeat)) this.repeat = "off";
    this.profileName = this.read("profile_name");
    this.profilePhoto = this.read("profile_photo");
    this.profilePhotoName = this.read("profile_photo_name");
    this.removeAvatar = false;
    this.applyTheme();
    this.syncControls();
    this.syncAvatarPreview();
  },
  applyTheme() {
    document.documentElement.dataset.theme = this.theme;
    document.documentElement.style.colorScheme = this.theme === "black" ? "dark" : "light";
    const favicon = document.getElementById("appFavicon");
    if (favicon) favicon.href = this.theme === "black" ? "./assets/app-icon-dark.png" : "./assets/app-icon-light.png";
    document.querySelectorAll("[data-theme-icon]").forEach(img => {
      img.src = this.theme === "black" ? "./assets/app-icon-dark.png" : "./assets/app-icon-light.png";
    });
    this.applyCoverColor();
    this.syncControls();
  },
  setTheme(theme) {
    if (!["white", "black", "aqua"].includes(theme)) return;
    this.theme = theme;
    this.write("theme", theme);
    this.applyTheme();
    if (theme === "aqua") {
      const track = Store.state.tracks.find(t => t.id === App.currentTrackId);
      if (track) this.updateCover(track);
    }
  },
  setRepeat(mode) {
    if (!["off", "all", "one", "single"].includes(mode)) return;
    this.repeat = mode;
    this.write("repeat", mode);
    this.syncControls();
  },
  cycleRepeat() {
    const modes = ["off", "all", "one", "single"];
    this.setRepeat(modes[(modes.indexOf(this.repeat) + 1) % modes.length]);
  },
  repeatLabel() {
    return { off: "1回再生", all: "全曲ループ", one: "1曲ループ", single: "1曲だけ" }[this.repeat];
  },
  syncControls() {
    document.querySelectorAll("[data-theme-choice]").forEach(btn => {
      const active = btn.dataset.themeChoice === this.theme;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-repeat-choice]").forEach(btn => {
      const active = btn.dataset.repeatChoice === this.repeat;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    ["btnRepeat", "nowRepeat", "miniRepeat"].forEach(id => {
      const repeat = document.getElementById(id);
      if (!repeat) return;
      repeat.setAttribute("aria-label", this.repeatLabel());
      repeat.title = this.repeatLabel();
      repeat.dataset.mode = this.repeat;
      repeat.classList.toggle("active", this.repeat !== "off");
      repeat.setAttribute("aria-pressed", String(this.repeat !== "off"));
      repeat.querySelector("use")?.setAttribute("href", this.repeat === "one" ? "#icon-repeat-one" : "#icon-repeat");
      const label = repeat.querySelector("span");
      if (label) label.textContent = this.repeatLabel();
    });
    const name = document.getElementById("accountName");
    if (name && document.activeElement !== name) name.value = this.profileName || Store.state.currentUser?.displayName || "";
    this.syncHeader(Store.state.currentUser);
  },
  syncHeader(user = Store.state.currentUser) {
    const button = document.getElementById("btnMobileLogout");
    if (button) button.classList.toggle("hidden", !user);
    const name = this.profileName || user?.displayName || "アカウント";
    const label = document.getElementById("headerUserName");
    if (label) label.textContent = name;
    if (button) button.setAttribute("aria-label", `${name}のアカウント設定`);
    const image = document.getElementById("headerAvatarImage");
    const initial = document.getElementById("headerAvatarInitial");
    const src = this.profilePhoto || user?.photoURL || "";
    if (image) {
      image.classList.toggle("hidden", !src);
      if (src) image.src = src; else image.removeAttribute("src");
    }
    if (initial) { initial.textContent = name.slice(0, 1).toUpperCase(); initial.classList.toggle("hidden", Boolean(src)); }
    const sidebarName = document.getElementById("sidebarUserName");
    if (sidebarName) sidebarName.textContent = user ? name : "Googleでログイン";
    const sidebarImage = document.getElementById("sidebarAvatarImage");
    const sidebarInitial = document.getElementById("sidebarAvatarInitial");
    if (sidebarImage) {
      sidebarImage.classList.toggle("hidden", !src);
      if (src) sidebarImage.src = src; else sidebarImage.removeAttribute("src");
    }
    if (sidebarInitial) { sidebarInitial.textContent = user ? name.slice(0, 1).toUpperCase() : "G"; sidebarInitial.classList.toggle("hidden", Boolean(src)); }
  },
  syncAvatarPreview() {
    const preview = document.getElementById("accountPhotoPreview");
    const status = document.getElementById("accountPhotoStatus");
    const src = this.avatarPreviewUrl || this.profilePhoto || Store.state.currentUser?.photoURL || "";
    if (preview) {
      preview.classList.toggle("hidden", !src);
      if (src) preview.src = src; else preview.removeAttribute("src");
    }
    if (status) status.textContent = this.removeAvatar ? "保存するとカスタム画像を削除します。" : (this.profilePhoto ? `保存済み: ${this.profilePhotoName || "アカウントアイコン"}` : "画像を選択すると、右上のアイコンに反映されます。");
  },
  setAvatar(photoUrl, photoFileName = "") {
    this.profilePhoto = photoUrl;
    this.profilePhotoName = photoFileName;
    this.write("profile_photo", photoUrl);
    this.write("profile_photo_name", photoFileName);
    this.removeAvatar = false;
    this.syncHeader();
    this.syncAvatarPreview();
  },
  clearProfile(uid = this.uid) {
    for (const name of ["profile_name", "profile_photo", "profile_photo_name", "theme", "repeat"]) {
      try { localStorage.removeItem(this.key(name, uid)); } catch {}
    }
    if (this.avatarPreviewUrl) URL.revokeObjectURL(this.avatarPreviewUrl);
    this.avatarPreviewUrl = null;
    this.profileName = ""; this.profilePhoto = ""; this.profilePhotoName = ""; this.removeAvatar = false;
    this.syncHeader();
    this.syncAvatarPreview();
  },
  async updateCover(track) {
    if (!track || this.theme !== "aqua") return;
    const src = App.getCoverSrc(track);
    if (!src) { this.coverColor = null; this.applyCoverColor(); return; }
    const id = track.id;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      if (App.currentTrackId !== id) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24; canvas.height = 24;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let best = null;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const rgb = [data[i], data[i + 1], data[i + 2]];
          const max = Math.max(...rgb), min = Math.min(...rgb);
          const score = (max - min) * (max > 45 && min < 225 ? 1 : 0.2);
          if (!best || score > best.score) best = { rgb, score };
        }
        if (best?.score > 25) {
          const max = Math.max(...best.rgb);
          const scale = max < 120 ? 120 / max : 1;
          this.coverColor = best.rgb.map(value => Math.min(255, Math.round(value * scale))).join(",");
        }
        else this.coverColor = null;
        this.applyCoverColor();
      } catch { this.coverColor = null; this.applyCoverColor(); }
    };
    image.onerror = () => { if (App.currentTrackId === id) { this.coverColor = null; this.applyCoverColor(); } };
    image.src = src;
  },
  applyCoverColor() {
    const style = document.documentElement.style;
    if (this.theme === "aqua" && this.coverColor) {
      style.setProperty("--cover-rgb", this.coverColor);
      style.setProperty("--cover-accent", `rgb(${this.coverColor})`);
    } else {
      style.removeProperty("--cover-rgb");
      style.removeProperty("--cover-accent");
    }
  },
  bindAccount() {
    document.querySelectorAll("[data-theme-choice]").forEach(btn => btn.addEventListener("click", () => this.setTheme(btn.dataset.themeChoice)));
    document.querySelectorAll("[data-repeat-choice]").forEach(btn => btn.addEventListener("click", () => this.setRepeat(btn.dataset.repeatChoice)));
    document.getElementById("btnAccountArtist")?.addEventListener("click", async () => {
      try { await window.EditAndStampPlugin?.openMyArtistOrRequest(); }
      catch (err) { Utils.toast(`アーティスト申請を開けません: ${err.message}`, { type: "error" }); }
    });
    document.getElementById("btnRepeat")?.addEventListener("click", () => this.cycleRepeat());
    document.getElementById("nowRepeat")?.addEventListener("click", () => this.cycleRepeat());
    document.getElementById("miniRepeat")?.addEventListener("click", e => { e.stopPropagation(); this.cycleRepeat(); });
    document.getElementById("accountPhotoFile")?.addEventListener("change", e => {
      const file = e.target.files[0];
      if (this.avatarPreviewUrl) URL.revokeObjectURL(this.avatarPreviewUrl);
      this.avatarPreviewUrl = file ? URL.createObjectURL(file) : null;
      this.removeAvatar = false;
      this.syncAvatarPreview();
      if (file) document.getElementById("accountPhotoStatus").textContent = `選択中: ${file.name}（保存すると反映されます）`;
    });
    document.getElementById("btnRemoveAvatar")?.addEventListener("click", () => {
      if (!Utils.confirmDanger("カスタムアカウント画像を削除しますか？", "保存するとカスタム画像が削除され、標準画像に戻ります。")) return;
      if (this.avatarPreviewUrl) URL.revokeObjectURL(this.avatarPreviewUrl);
      this.avatarPreviewUrl = null;
      this.removeAvatar = true;
      document.getElementById("accountPhotoFile").value = "";
      const preview = document.getElementById("accountPhotoPreview");
      preview?.classList.add("hidden");
      document.getElementById("accountPhotoStatus").textContent = "保存するとカスタム画像を削除します。";
    });
    document.getElementById("accountForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      if (this.savingAccount) return;
      const name = document.getElementById("accountName").value.trim();
      if (!name) return Utils.toast("アカウント名を入力してください。");
      this.savingAccount = true;
      const submit = e.currentTarget.querySelector("button[type='submit']");
      if (submit) submit.disabled = true;
      try {
        let syncWarning = false;
        const user = window.FirebaseSyncPlugin?.auth?.currentUser;
        Utils.startTask("account-save", "アカウント設定を保存中...");
        if (user) await user.updateProfile({ displayName: name });
        const photoFile = document.getElementById("accountPhotoFile").files[0];
        if (photoFile || this.removeAvatar) {
          let imageFile = photoFile;
          if (photoFile) {
            const mime = photoFile.type || ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[photoFile.name.split(".").pop().toLowerCase()]);
            if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) throw new Error("PNG・JPEG・WebP・GIF の画像を選択してください。");
            if (photoFile.type !== mime) imageFile = new File([photoFile], photoFile.name, { type: mime });
          }
          const photoUrl = imageFile ? await Utils.prepareImage(imageFile, 300000) : "";
          const photoFileName = photoFile?.name || "";
          if (window.FirebaseSyncPlugin?.db && user) {
            Utils.updateTask("account-save", "アカウント画像をサーバーへ保存中...");
            try { await window.FirebaseSyncPlugin.db.collection("userProfiles").doc(user.uid).set({ photoUrl, photoFileName, updatedAt: Date.now() }, { merge: true }); }
            catch (err) { syncWarning = true; console.warn("profile photo sync failed", err); }
          }
          this.setAvatar(photoUrl, photoFileName);
          if (this.avatarPreviewUrl) URL.revokeObjectURL(this.avatarPreviewUrl);
          this.avatarPreviewUrl = null;
          document.getElementById("accountPhotoFile").value = "";
          this.syncAvatarPreview();
        }
        this.profileName = name;
        this.write("profile_name", name);
        if (Store.state.currentUser) Store.state.currentUser.displayName = name;
        window.FirebaseSyncPlugin?.updateAuthUI(Store.state.currentUser);
        this.syncHeader(Store.state.currentUser);
        Utils.finishTask("account-save", syncWarning ? "画像は端末に保存しました。サーバー同期は失敗しました。" : "アカウント設定を保存しました。", syncWarning);
      } catch (err) { Utils.finishTask("account-save", `保存できません: ${err.message}`, true); }
      finally { this.savingAccount = false; if (submit) submit.disabled = false; }
    });
    document.getElementById("btnAccountLogout")?.addEventListener("click", async () => {
      if (!Utils.confirmDanger("ログアウトしますか？", "ログアウトすると再度ログインが必要です。")) return;
      try { await window.FirebaseSyncPlugin?.auth?.signOut(); } catch (err) { Utils.toast(`ログアウトできません: ${err.message}`); }
    });
  }
};
window.Preferences = Preferences;
