const Utils = {
  tasks: new Map(),
  notices: [],
  uid: (prefix = "id") => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  esc: (s = "") => String(s).replace(/[&<>"']/g, m => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m])),
  emptyState(title, text = "", icon = "music") {
    return `<div class="empty empty-state"><span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-${icon}"></use></svg></span><strong>${this.esc(title)}</strong>${text ? `<span>${this.esc(text)}</span>` : ""}</div>`;
  },
  confirmDanger(message, detail = "この操作は取り消せません。") {
    return confirm(message) && confirm(`最終確認: ${message}\n${detail}`);
  },
  slugFolder: (name = "Artist") => String(name).trim().replace(/[\\/:*?"<>|]+/g, "_") || "Artist",
  secureServiceUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
    } catch { return false; }
  },
  driveProxyUrl(fileId) {
    const base = ISMusicConfig.driveFetchProxyUrl || DRIVE_FETCH_PROXY_URL;
    return base && this.secureServiceUrl(base) ? `${base}${encodeURIComponent(fileId)}` : "";
  },
  isDriveProxyUrl(url) {
    const base = ISMusicConfig.driveFetchProxyUrl || DRIVE_FETCH_PROXY_URL;
    return Boolean(base && typeof url === "string" && url.startsWith(base));
  },
  parseLyricLine(line) {
    const idx = line.indexOf("|");
    if (idx === -1) return { time: null, text: line.trim() };
    const raw = line.slice(0, idx).trim();
    let time = null;
    if (/^\d+:\d+(?:\.\d+)?$/.test(raw)) {
      const [minutes, seconds] = raw.split(":").map(Number);
      if (seconds < 60) time = minutes * 60 + seconds;
    } else if (/^\d+(?:\.\d+)?$/.test(raw)) time = Number(raw);
    return { time: Number.isFinite(time) ? time : null, text: (time === null ? line : line.slice(idx + 1)).trim() };
  },
  fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
  },
  releaseDate(value) {
    if (value && typeof value.getTime === "function") return Number.isNaN(value.getTime()) || value.getTime() === 0 ? null : value;
    if (value && typeof value.toMillis === "function") value = value.toMillis();
    else if (value && typeof value.seconds === "number") value = value.seconds * 1000;
    else if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
    if (typeof value !== "number" && (typeof value !== "string" || !value)) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) || date.getTime() === 0 ? null : date;
  },
  releaseDateParts(value) {
    const date = this.releaseDate(value);
    if (!date) return null;
    const parts = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    return Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  },
  releaseDateHtml(value, yearOnly = false) {
    const parts = this.releaseDateParts(value);
    if (!parts) return "";
    const label = yearOnly ? parts.year : `${parts.year}年${Number(parts.month)}月${Number(parts.day)}日`;
    return `<time datetime="${parts.year}-${parts.month}-${parts.day}">${label}</time>`;
  },
  fmtBytes(bytes = 0) {
    if (!bytes) return "0 B";
    const u = ["B", "KB", "MB", "GB"];
    const i = Math.min(u.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
  },
  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },
  parseLyrics(raw = "") {
    const lines = String(raw || "").split("\n").map(line => this.parseLyricLine(line));
    if (lines.some(line => Number.isFinite(line.time) && line.text.trim())) {
      return lines.filter(line => line.text.trim() || Number.isFinite(line.time));
    }
    const plain = lines.filter(line => line.time === null);
    let start = 0, end = plain.length;
    while (start < end && !plain[start].text.trim()) start++;
    while (end > start && !plain[end - 1].text.trim()) end--;
    return plain.slice(start, end);
  },
  async fetchJson(url, options = {}) {
    if (!this.secureServiceUrl(url)) throw new Error("サービスURLはHTTPSで指定してください。");
    if (typeof DRIVE_UPLOAD_WEBHOOK_URL !== "undefined" && url === DRIVE_UPLOAD_WEBHOOK_URL && window.location.protocol === "file:") {
      throw new Error(`ローカルファイルからはアップロードできません。公開サイト（${ISMusicConfig.publicAppUrl}）を開いてください。`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ISMusicConfig.driveTimeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json?.error === "origin_not_allowed") {
        throw new Error(`サーバーが送信元「${window.location.origin}」を許可していません。GASの許可オリジンを確認して再デプロイしてください。`);
      }
      if (!json || json.ok !== true) throw new Error(json?.error || "サーバーが成功応答を返しませんでした。");
      return json;
    } finally { clearTimeout(timer); }
  },
  fileToDataUrl: (file) => new Promise((res, rej) => {
    if (!file) return res("");
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  }),
  audioDuration(source) {
    if (!source) return Promise.resolve(null);
    return new Promise(resolve => {
      const audio = new Audio();
      const objectUrl = typeof source === "string" ? "" : URL.createObjectURL(source);
      const url = objectUrl || source;
      const done = value => {
        clearTimeout(timer);
        audio.onloadedmetadata = null; audio.onerror = null;
        audio.removeAttribute("src"); audio.load();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        resolve(value);
      };
      const timer = setTimeout(() => done(null), 8000);
      audio.preload = "metadata";
      audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
      audio.onerror = () => done(null);
      audio.src = url;
    });
  },
  async prepareImage(file, maxLength = ISMusicConfig.maxFirestoreCoverLen) {
    if (!file?.size || (file.type && !file.type.startsWith("image/")) || (!file.type && !/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name || ""))) {
      throw new Error("画像ファイルを選択してください。");
    }
    const original = await this.fileToDataUrl(file);
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("画像を読み込めません。別の画像を選択してください。"));
      img.src = original;
    });
    if (original.length < maxLength) return original;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx || !image.width || !image.height) throw new Error("画像を処理できません。別の画像を選択してください。");
    for (const maxSide of [1200, 900, 600, 400, 250]) {
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      for (const quality of [0.85, 0.7, 0.55]) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        let result = canvas.toDataURL("image/webp", quality);
        if (!result.startsWith("data:image/webp")) {
          ctx.globalCompositeOperation = "destination-over";
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.globalCompositeOperation = "source-over";
          result = canvas.toDataURL("image/jpeg", quality);
        }
        if (result.startsWith("data:image/") && result.length < maxLength) return result;
      }
    }
    throw new Error("画像を保存できるサイズに縮小できません。別の画像を選択してください。");
  },
  fileToBase64: (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result || "").split(",")[1] || "");
    r.onerror = rej;
    r.readAsDataURL(file);
  }),
  renderNotifications() {
    const el = document.getElementById("toastEl");
    if (!el) return;
    if (!el.dataset.bound) {
      el.dataset.bound = "1";
      el.addEventListener("click", e => {
        const btn = e.target.closest("[data-dismiss-notice]");
        if (btn) this.dismissNotice(btn.dataset.dismissNotice);
      });
    }
    el.classList.toggle("hidden", !this.tasks.size && !this.notices.length);
    el.innerHTML = [
      ...[...this.tasks.values()].map(task => `<div class="notice-item pending"><span class="notice-spinner" aria-hidden="true"></span><span>${this.esc(task.label)}</span></div>`),
      ...this.notices.map(notice => `<div class="notice-item ${notice.type}"><span class="notice-mark" aria-hidden="true">${notice.type === "error" ? "!" : "✓"}</span><span>${this.esc(notice.message)}</span><button type="button" data-dismiss-notice="${notice.id}" aria-label="通知を閉じる">×</button></div>`)
    ].join("");
  },
  startTask(id, label) {
    this.tasks.set(id, { id, label });
    this.renderNotifications();
  },
  updateTask(id, label) {
    if (this.tasks.has(id)) { this.tasks.get(id).label = label; this.renderNotifications(); }
  },
  finishTask(id, message = "", error = false) {
    this.tasks.delete(id);
    if (message) this.toast(message, { type: error ? "error" : "success" });
    else this.renderNotifications();
  },
  dismissNotice(id) {
    const notice = this.notices.find(item => item.id === id);
    if (notice) clearTimeout(notice.timer);
    this.notices = this.notices.filter(item => item.id !== id);
    this.renderNotifications();
  },
  toast(msg, options = {}) {
    const message = String(msg);
    const type = options.type || (/失敗|できません|エラー|未設定/.test(message) ? "error" : "success");
    const existing = this.notices.find(item => item.message === message);
    if (existing) { clearTimeout(existing.timer); this.notices = this.notices.filter(item => item !== existing); }
    const notice = { id: existing?.id || this.uid("notice"), message, type };
    this.notices.push(notice);
    if (this.notices.length > 3) this.dismissNotice(this.notices[0].id);
    notice.timer = setTimeout(() => this.dismissNotice(notice.id), options.duration || (type === "error" ? 12000 : 7000));
    this.renderNotifications();
  },
  async withButtonLock(btn, busyText, fn) {
    if (!btn) return await fn();
    if (btn.dataset.locked === "1") return;
    const origText = btn.textContent;
    const origHtml = btn.innerHTML;
    const origTitle = btn.getAttribute("title");
    const hasChildren = btn.children.length > 0;
    btn.dataset.locked = "1";
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    const taskId = btn.id ? `button:${btn.id}` : "";
    if (taskId && busyText) this.startTask(taskId, busyText);
    if (busyText && !hasChildren) btn.textContent = busyText;
    if (busyText && hasChildren) btn.title = busyText;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      if (hasChildren) btn.innerHTML = origHtml;
      else btn.textContent = origText;
      if (origTitle === null) btn.removeAttribute("title"); else btn.title = origTitle;
      btn.removeAttribute("aria-busy");
      delete btn.dataset.locked;
      if (taskId && busyText) this.finishTask(taskId);
    }
  }
};