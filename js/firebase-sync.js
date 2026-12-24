(() => {
  const AuthzPlugin = {
    isAdminUser: false,
    approvedUids: new Set(),
    requests: [],
    reqUnsub: null,

    isAdmin() { return this.isAdminUser; },
    getMyPrimaryArtist() {
      const u = Store.state.currentUser;
      if (!u) return null;
      return Store.state.artists.find(a => a.ownerId === u.uid) || null;
    },
    canPublish() {
      const u = Store.state.currentUser;
      if (!u) return false;
      return this.isAdmin() || this.approvedUids.has(u.uid) || Boolean(this.getMyPrimaryArtist());
    },
    canManageTrack(track) {
      return this.canDeleteTrack(track);
    },
    canEditTrack(track) {
      const u = Store.state.currentUser;
      return Boolean(u && track && track.ownerId === u.uid);
    },
    canDeleteTrack(track) {
      const u = Store.state.currentUser;
      return Boolean(u && track && (this.isAdmin() || track.ownerId === u.uid));
    },
    canEditArtist(artist) {
      const u = Store.state.currentUser;
      return Boolean(u && artist && artist.ownerId === u.uid);
    },
    syncApprovalNotifications() {
      const admin = Boolean(Store.state.currentUser && this.isAdmin());
      const count = admin ? this.requests.length : 0;
      const label = count ? `承認待ちの申請: ${count}件` : "承認待ちの申請はありません";
      document.getElementById("headerActions")?.classList.toggle("admin-actions", admin);
      ["navApprovals", "btnHeaderApprovals"].forEach(id => {
        const button = document.getElementById(id);
        if (!button) return;
        button.classList.toggle("hidden", !admin);
        button.dataset.pending = String(count > 0);
        button.setAttribute("aria-label", label);
        button.title = label;
        const badge = button.querySelector("[data-approval-count]");
        if (badge) badge.textContent = String(count);
      });
      const status = document.getElementById("approvalNotificationStatus");
      if (status) {
        status.classList.toggle("hidden", !admin);
        const text = admin ? label : "";
        if (status.textContent !== text) status.textContent = text;
      }
    },
    getPublishableArtists() {
      const u = Store.state.currentUser;
      if (!u) return [];
      const editing = window.EditAndStampPlugin?.editingTrackId && Store.state.tracks.find(t => t.id === EditAndStampPlugin.editingTrackId);
      return Store.state.artists.filter(a => a.ownerId === u.uid || (editing?.ownerId === u.uid && a.id === editing.artistId));
    },
    applyRoleUI() {
      const publishAllowed = this.canPublish();
      const role = document.getElementById("brandRole");
      if (role) {
        role.classList.toggle("hidden", !Store.state.currentUser);
        role.textContent = this.isAdmin() ? "ADMIN" : (publishAllowed ? "ARTIST" : "LISTENER");
      }
      document.getElementById("navUploadTrack")?.classList.toggle("hidden", !publishAllowed);
      document.getElementById("btnHeaderUpload")?.classList.toggle("hidden", !publishAllowed);
      this.syncApprovalNotifications();
      const navArtist = document.getElementById("navArtistManage");
      if (navArtist) {
        const label = navArtist.querySelector("span") || navArtist;
        label.textContent = this.getMyPrimaryArtist() ? "アーティスト編集" : "アーティスト申請";
      }
      const roleTab = document.getElementById("mobileRoleTab");
      if (roleTab) {
        const user = Store.state.currentUser;
        const admin = this.isAdmin();
        const creator = this.canPublish();
        roleTab.classList.toggle("hidden", !user);
        roleTab.dataset.view = creator ? "registerArtist" : "account";
        roleTab.querySelector("span").textContent = creator ? "アーティスト" : "アカウント";
        roleTab.querySelector("use").setAttribute("href", creator ? "#icon-artist" : "#icon-settings");
        document.getElementById("mobileNav")?.classList.toggle("admin-tabs", Boolean(user && admin));
        if (admin) roleTab.setAttribute("aria-label", this.getMyPrimaryArtist() ? "アーティスト編集" : "アーティスト登録");
        else roleTab.removeAttribute("aria-label");
      }
      App.renderArtistSelect();
      App.syncMobileNav?.();
    }
  };
  window.AuthzPlugin = AuthzPlugin;

  const FirebaseSyncPlugin = {
    auth: null,
    db: null,
    isReady: false,
    isSubmittingArtist: false,
    busyRequestIds: new Set(),
    catalogUnsubs: [],
    personalUnsubs: [],
    libraryReady: {},
    libraryFlushing: new Set(),
    authVersion: 0,
    catalogRequest: 0,

    init() {
      if (this.isReady) return;
      if (!window.firebase) {
        if (!App.offlineMode || typeof StorageEngine === "undefined" || !StorageEngine.savedIds?.size) this.showAuthError(new Error("ログインサービスを読み込めません。接続を確認して再読み込みしてください。"));
        return;
      }
      try {
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
        this.auth = firebase.auth(app);
        this.db = firebase.firestore(app);
        const persistence = firebase.auth.Auth?.Persistence?.LOCAL;
        if (persistence && typeof this.auth.setPersistence === "function") {
          Promise.resolve(this.auth.setPersistence(persistence)).catch(err => console.warn("auth persistence failed", err));
        }
      } catch (err) {
        this.showAuthError(err);
        return;
      }
      this.isReady = true;

      this.bindAuthButtons();
      this.bindArtistSubmit();
      this.bindDeleteAccount();
      if (window.location.protocol !== "file:") {
        Promise.resolve().then(() => this.auth.getRedirectResult?.()).then(result => {
          this.applyAuthResult(result);
        }).catch(err => {
          if (err?.code !== "auth/no-auth-event") this.showAuthError(err);
        });
      }
      this.auth.onAuthStateChanged(user => this.handleAuthState(user));
    },

    applyAuthResult(result) {
      const user = result?.user;
      if (user && (Store.state.currentUser?.uid !== user.uid || !document.getElementById("loginGate")?.classList.contains("hidden"))) {
        return this.handleAuthState(user);
      }
    },

    async handleAuthState(user) {
      if (!user && this.auth?.currentUser) user = this.auth.currentUser;
      const gate = document.getElementById("loginGate");
      if (user && Store.state.currentUser?.uid === user.uid && gate?.classList.contains("hidden")) return;
      const version = ++this.authVersion;
      if (!user) {
        Utils.finishTask("catalog-sync");
        this.catalogRequest++;
        App.setCatalogReady?.(false);
        this.unsubscribeCatalog();
        this.unsubscribePersonalPlays();
        Store.setUser(null);
        AuthzPlugin.isAdminUser = false;
        AuthzPlugin.approvedUids.clear();
        AuthzPlugin.requests = [];
        AuthzPlugin.applyRoleUI();
        this.updateAuthUI(null);
        if (App.networkOnline && !App.manualOffline) gate?.classList.remove("hidden");
        else if (typeof StorageEngine === "undefined" || !StorageEngine.savedIds?.size) gate?.classList.remove("hidden");
        if (AuthzPlugin.reqUnsub) { AuthzPlugin.reqUnsub(); AuthzPlugin.reqUnsub = null; }
        document.getElementById("navApprovals")?.classList.add("hidden");
        document.getElementById("btnMobileLogout")?.classList.add("hidden");
        App.renderAll();
        return;
      }
      if (Store.state.currentUser?.uid !== user.uid) {
        AuthzPlugin.isAdminUser = false;
        AuthzPlugin.requests = [];
      }
      Store.setUser({
        uid: user.uid,
        displayName: user.displayName || user.email,
        email: user.email,
        photoURL: user.photoURL || ""
      });
      AuthzPlugin.applyRoleUI();
      this.loadUserProfile(user.uid);
      this.updateAuthUI(Store.state.currentUser);
      gate?.classList.add("hidden");
      this.unsubscribeCatalog();
      this.unsubscribePersonalPlays();
      this.subscribePersonalLibrary(user.uid);
      this.subscribePersonalPlays(user.uid);
      this.subscribeCatalog();
      Promise.resolve().then(() => this.db.collection("admins").doc(user.uid).get()).then(doc => {
        if (version !== this.authVersion || Store.state.currentUser?.uid !== user.uid) return;
        AuthzPlugin.isAdminUser = Boolean(doc && doc.exists);
        AuthzPlugin.applyRoleUI();
        this.subscribeApprovalRequests();
      }).catch(err => { if (version === this.authVersion) console.warn("admin lookup failed", err); });
      await this.refreshCatalog(user.uid);
    },

    async refreshCatalog(uid = Store.state.currentUser?.uid) {
      if (!uid || !this.db) return;
      const request = ++this.catalogRequest;
      App.setCatalogReady?.(false);
      Utils.startTask("catalog-sync", "楽曲・アーティスト情報を同期中...");
      try {
        const synced = await this.pullFromFirestore();
        if (request !== this.catalogRequest || Store.state.currentUser?.uid !== uid) return;
        if (synced === false) {
          Utils.finishTask("catalog-sync");
          return;
        }
        App.setCatalogReady?.(true);
        Utils.finishTask("catalog-sync");
      } catch (err) {
        console.error("Firestore sync failed", err);
        if (request === this.catalogRequest && Store.state.currentUser?.uid === uid) Utils.finishTask("catalog-sync", `同期できません: ${err.message}`, true);
      }
    },

    async loadUserProfile(uid) {
      if (!window.Preferences) return;
      try {
        const doc = await this.db.collection("userProfiles").doc(uid).get();
        if (doc.exists) {
          const data = doc.data();
          Preferences.profilePhoto = data.photoUrl || "";
          Preferences.profilePhotoName = data.photoFileName || "";
          Preferences.write("profile_photo", Preferences.profilePhoto);
          Preferences.write("profile_photo_name", Preferences.profilePhotoName);
          Preferences.syncAvatarPreview();
          Preferences.syncHeader(Store.state.currentUser);
        }
      } catch (err) { console.warn("profile photo load failed", err); }
    },

    async ensureArtistDriveFolder(artistName, editorEmail = "", ownerUid = "") {
      if (!DRIVE_UPLOAD_WEBHOOK_URL || !artistName) return null;
      const idToken = await this.auth.currentUser.getIdToken();
      return Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action: "ensureArtistFolder", artistName, editorEmail, ownerUid, idToken, origin: window.location.origin })
        });
    },

    async getMyPendingRequest() {
      const user = this.auth?.currentUser;
      if (!user || !this.db) return null;
      const snap = await this.db.collection("artistRequests")
          .where("requesterUid", "==", user.uid)
          .where("status", "==", "pending")
          .limit(1)
          .get();
      if (snap.empty) return null;
      return { ...snap.docs[0].data(), id: snap.docs[0].id };
    },

    async syncAccountArtistStatus() {
      const status = document.getElementById("accountArtistStatus");
      const button = document.getElementById("btnAccountArtist");
      if (!status || !button) return;
      const user = this.auth?.currentUser;
      const artist = AuthzPlugin.getMyPrimaryArtist();
      if (!user) {
        status.textContent = "ログインするとアーティスト申請ができます。";
        button.textContent = "アーティスト申請する";
        button.disabled = true;
        return;
      }
      button.disabled = false;
      if (artist) {
        status.textContent = "登録済みです。";
        button.textContent = "アーティストを編集する";
        return;
      }
      if (AuthzPlugin.isAdmin()) {
        status.textContent = "アーティスト登録はまだありません。管理者は直接登録できます。";
        button.textContent = "アーティストを登録する";
        return;
      }
      status.textContent = "申請状況を確認中...";
      button.textContent = "アーティスト申請する";
      try {
        const pending = await this.getMyPendingRequest();
        if (this.auth?.currentUser?.uid !== user.uid) return;
        if (AuthzPlugin.getMyPrimaryArtist()) {
          status.textContent = "登録済みです。";
          button.textContent = "アーティストを編集する";
        } else if (pending) {
          status.textContent = "申請済みです。管理者の承認をお待ちください。";
          button.textContent = "申請状況を見る";
        } else {
          status.textContent = "アーティスト登録はまだありません。";
          button.textContent = AuthzPlugin.isAdmin() ? "アーティストを登録する" : "アーティスト申請する";
        }
      } catch (err) {
        if (this.auth?.currentUser?.uid !== user.uid) return;
        console.warn("artist request status failed", err);
        status.textContent = "申請状況を取得できませんでした。もう一度お試しください。";
        Utils.toast(`申請状況を取得できません: ${err.message}`, { type: "error" });
      }
    },

    async cancelMyRequest(reqId) {
      if (!Utils.confirmDanger("申請を取り消しますか？", "承認前の申請のみ取り消せます。")) return;
      try {
        await this.db.collection("artistRequests").doc(reqId).delete();
        Utils.toast("申請を取り消しました");
        this.syncAccountArtistStatus();
        window.EditAndStampPlugin?.openMyArtistOrRequest();
      } catch (err) {
        alert(`取り消しに失敗しました: ${err.message}`);
      }
    },

    bindDeleteAccount() {
      const btn = document.getElementById("btnDeleteAccount");
      btn?.addEventListener("click", async () => {
        const user = this.auth?.currentUser;
        if (!user) return;
        const ok = Utils.confirmDanger("本当にアカウントを削除しますか？", "アーティスト情報・投稿した楽曲・サーバー上のデータがすべて削除されます。");
        if (!ok) return;

        await Utils.withButtonLock(btn, "アカウントを削除中...", async () => {
          const uid = user.uid;
          try {
            await user.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());
            if (this.auth.currentUser?.uid !== uid) throw new Error("アカウントが変更されました。再度お試しください。");
            const [myTracks, myArtists, myReqs, myAlbums] = await Promise.all([
              this.db.collection("tracks").where("ownerId", "==", uid).get(),
              this.db.collection("artists").where("ownerId", "==", uid).get(),
              this.db.collection("artistRequests").where("requesterUid", "==", uid).get(),
              this.db.collection("albums").where("ownerId", "==", uid).get()
            ]);
            const refs = [...myTracks.docs, ...myArtists.docs, ...myReqs.docs, ...myAlbums.docs].map(d => d.ref);
            const myPlays = await this.db.collection("playStats").doc(uid).collection("tracks").get();
            refs.push(...myPlays.docs.map(d => d.ref), this.db.collection("playStats").doc(uid));
            const library = this.db.collection("userLibraries").doc(uid);
            const [libraryTracks, libraryAlbums, playlists] = await Promise.all([library.collection("tracks").get(), library.collection("albums").get(), library.collection("playlists").get()]);
            refs.push(...libraryTracks.docs.map(d => d.ref), ...libraryAlbums.docs.map(d => d.ref), ...playlists.docs.map(d => d.ref));
            refs.push(this.db.collection("approvedPublishers").doc(uid));
            refs.push(this.db.collection("userProfiles").doc(uid));
            if (DRIVE_UPLOAD_WEBHOOK_URL && (myTracks.docs.length || myArtists.docs.length || myAlbums.docs.length)) {
              try {
                const idToken = await user.getIdToken();
                await Utils.fetchJson(DRIVE_UPLOAD_WEBHOOK_URL, {
                  method: "POST",
                  headers: { "Content-Type": "text/plain;charset=utf-8" },
                  body: JSON.stringify({ action: "deleteUserDriveFolder", ownerUid: uid, idToken, origin: window.location.origin })
                });
              } catch (err) {
                throw new Error(`Driveのデータを削除できませんでした。アカウントは削除していません。${err.message}`);
              }
            }
            for (let i = 0; i < refs.length; i += 400) {
              const batch = this.db.batch();
              refs.slice(i, i + 400).forEach(ref => batch.delete(ref));
              await batch.commit();
            }
            await user.delete();
            Store.clearPersonal(uid);
            Store.state.artists = Store.state.artists.filter(a => a.ownerId !== uid);
            Store.state.tracks = Store.state.tracks.filter(t => t.ownerId !== uid);
            Store.state.albums = Store.state.albums.filter(a => a.ownerId !== uid);
            Store.save();
            if (this.auth.currentUser?.uid === uid) {
              try { await this.auth.signOut(); }
              catch (err) { console.warn("sign out after account deletion failed", err); Utils.toast("アカウントは削除しましたが、ログアウトできませんでした。再読み込みしてください。", { type: "error" }); }
            }
            alert("アカウントおよび関連データを削除しました。");
          } catch (err) {
            console.error("account delete failed", err);
            const messages = {
              "auth/requires-recent-login": "再認証が必要です。ログインし直してから、もう一度お試しください。",
              "auth/popup-blocked": "再認証画面を開けませんでした。ポップアップを許可して再度お試しください。",
              "auth/popup-closed-by-user": "再認証がキャンセルされました。アカウントは削除していません。",
              "permission-denied": "サーバーの削除権限がありません。管理者にFirestoreルールの反映状況を確認してもらってください。"
            };
            alert(`アカウント削除に失敗しました: ${messages[err.code] || err.message}`);
          }
        });
      });
    },

    bindAuthButtons() {
      const btns = [
        document.getElementById("btnGoogleLogin"),
        document.getElementById("btnGateGoogleLogin"),
        document.getElementById("btnGateRedirectLogin"),
        document.getElementById("btnMobileLogout")
      ].filter(Boolean);

      const loginAction = async (btn) => {
        if (this.auth.currentUser && (btn.id === "btnMobileLogout" || btn.id === "btnGoogleLogin")) {
          App.navigate("account");
          return;
        }
        if (btn.id === "btnGateRedirectLogin" && !ISMusicConfig.authRedirectEnabled) {
          this.showAuthHelp();
        }
        await Utils.withButtonLock(btn, "Googleログインを確認中...", async () => {
          if (this.auth.currentUser) {
            if (btn.id === "btnGateGoogleLogin" || btn.id === "btnGateRedirectLogin") {
              this.applyAuthResult({ user: this.auth.currentUser });
              return;
            }
            App.navigate("account");
          }
          else {
            try {
              const result = await this.signIn({ redirect: btn.id === "btnGateRedirectLogin" && ISMusicConfig.authRedirectEnabled });
              this.applyAuthResult(result);
            }
            catch (err) { this.showAuthError(err); }
          }
        });
      };
      btns.forEach(btn => btn.addEventListener("click", () => loginAction(btn)));
    },

    async signIn({ redirect = false } = {}) {
      const provider = new firebase.auth.GoogleAuthProvider();
      if (redirect) return this.auth.signInWithRedirect(provider);
      let timer;
      try {
        return await Promise.race([
          this.auth.signInWithPopup(provider),
          new Promise((resolve, reject) => { timer = setTimeout(() => reject({ code: "auth/popup-timeout" }), 90000); })
        ]);
      } catch (err) {
        if (ISMusicConfig.authRedirectEnabled && ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/web-storage-unsupported"].includes(err.code)) {
          return this.auth.signInWithRedirect(provider);
        }
        throw err;
      } finally { clearTimeout(timer); }
    },

    showAuthHelp() {
      const hint = document.getElementById("loginAuthHint");
      if (hint) hint.textContent = "ログイン画面が開かない場合は、ブラウザーのポップアップを許可してください。アプリ内で開いている場合は、SafariまたはChromeで開き直してください。";
    },

    authErrorMessage(err) {
      if (window.location.protocol === "file:" && err?.code === "auth/operation-not-supported-in-this-environment") {
        return `ローカルファイルではGoogleログインできません。公開サイト（${ISMusicConfig.publicAppUrl}）を開いてください。`;
      }
      const messages = {
        "auth/unauthorized-domain": "このサイトはFirebase認証で許可されていません。管理者に承認済みドメインを確認してもらってください。",
        "auth/operation-not-allowed": "Googleログインが無効です。管理者にFirebase AuthenticationのGoogleプロバイダ設定を確認してもらってください。",
        "auth/admin-restricted-operation": "このアカウントではログインが制限されています。管理者にFirebaseの設定を確認してもらってください。",
        "auth/popup-closed-by-user": "ログインがキャンセルされました。再度お試しください。",
        "auth/cancelled-popup-request": "別のログイン処理が進行中です。画面を確認して再度お試しください。",
        "auth/popup-blocked": "ログイン画面が開けませんでした。ブラウザーのポップアップを許可するか、アプリ内で開いている場合はSafariまたはChromeで開き直してください。",
        "auth/popup-timeout": "ログイン画面から戻れませんでした。ブラウザーのポップアップを許可するか、SafariまたはChromeで開き直して再度お試しください。",
        "auth/operation-not-supported-in-this-environment": "このブラウザではポップアップ認証を使えません。SafariまたはChromeで公開サイトを開き直してください。",
        "auth/web-storage-unsupported": "このブラウザではログイン情報を保存できません。Cookieやサイトデータを許可するか、SafariまたはChromeで開き直してください。",
        "auth/network-request-failed": "ネットワーク接続を確認して、再度ログインしてください。",
        "auth/access-denied": "Google側でアクセスが拒否されました。管理者にOAuth同意画面の公開状態とテストユーザー設定を確認してもらってください。",
        "auth/user-disabled": "このアカウントは無効です。管理者に確認してください。"
      };
      return messages[err?.code] || err?.message || "ログインに失敗しました。再度お試しください。";
    },

    showAuthError(err) {
      const message = this.authErrorMessage(err);
      const hint = document.getElementById("loginAuthHint");
      if (hint) hint.textContent = message;
      Utils.toast(message, { type: "error" });
    },

    bindArtistSubmit() {
      const form = document.getElementById("artistForm");
      const submitBtn = document.getElementById("artistSubmitBtn");

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (this.isSubmittingArtist) return;
        if (App.offlineMode) return alert("オフライン中はアーティスト情報を送信できません。");
        const user = this.auth.currentUser;
        if (!user) return alert("Googleログインしてください。");

        this.isSubmittingArtist = true;
        submitBtn.disabled = true;
        const origText = submitBtn.textContent;
        submitBtn.textContent = "送信中...";
        Utils.startTask("artist-submit", window.EditAndStampPlugin?.editingArtistId ? "アーティスト情報を保存中..." : "アーティスト申請を送信中...");

        try {
          const photoFile = document.getElementById("aPhotoFile").files[0];
          const photoUrl = photoFile ? await Utils.prepareImage(photoFile) : "";
          const name = document.getElementById("aName").value.trim();
          const bio = document.getElementById("aBio").value.trim();
          if (!name) throw new Error("アーティスト名を入力してください。");

          if (window.EditAndStampPlugin?.editingArtistId) {
            const target = Store.state.artists.find(a => a.id === EditAndStampPlugin.editingArtistId);
            if (!AuthzPlugin.canEditArtist(target)) throw new Error("アーティスト情報は製作者のみ変更できます。");
            if (target) {
              await this.db.collection("artists").doc(target.id).set({
                name, bio,
                ...(photoUrl ? { photoUrl, photoFileName: photoFile.name } : {}),
                updatedAt: Date.now()
              }, { merge: true });
              target.name = name;
              target.bio = bio;
              if (photoUrl) { target.photoUrl = photoUrl; target.photoFileName = photoFile.name; }
              document.getElementById("aPhotoFile").value = "";
              window.EditAndStampPlugin?.showArtistPhoto(target);
              Store.save();
              Utils.finishTask("artist-submit", "アーティスト情報を更新しました");
              App.renderAll();
              App.navigate("library");
            }
            return;
          }

          if (AuthzPlugin.getMyPrimaryArtist()) {
            alert("1アカウントにつき登録できるアーティストは1つまでです。");
            return;
          }
          const existingPending = await this.getMyPendingRequest();
          if (existingPending) {
            alert("このアカウントは申請済みです。");
            window.EditAndStampPlugin?.openMyArtistOrRequest();
            return;
          }

          if (AuthzPlugin.isAdmin()) {
            const artistId = Utils.uid("artist");
            const driveInfo = await this.ensureArtistDriveFolder(name, user.email || "", user.uid);
            if (DRIVE_UPLOAD_WEBHOOK_URL && !driveInfo) throw new Error("サーバー上の保存先を作成できませんでした。");
            const doc = {
              id: artistId, ownerId: user.uid,
              name, bio, photoUrl, photoFileName: photoFile?.name || "",
              uidFolderId: driveInfo?.uidFolderId || "",
              artistFolderId: driveInfo?.artistFolderId || "",
              driveFolderId: driveInfo?.folderId || "",
              driveFolder: driveInfo?.folderPath || `ISMusic/${user.uid}/${Utils.slugFolder(name)}/Music`,
              createdAt: Date.now(), updatedAt: Date.now()
            };
            await this.db.collection("artists").doc(artistId).set(doc);
            Store.state.artists.push(doc);
            AuthzPlugin.applyRoleUI();
            this.syncAccountArtistStatus();
            Store.save();
            form.reset();
            Utils.finishTask("artist-submit", "アーティストを登録しました");
            App.navigate("home");
            return;
          }

          await this.db.collection("artistRequests").add({
            requesterUid: user.uid,
            requesterEmail: user.email,
            requesterName: user.displayName || user.email,
            name, bio,
            message: document.getElementById("aRequestMsg")?.value.trim() || "",
            photoUrl, photoFileName: photoFile?.name || "",
            status: "pending",
            createdAt: Date.now()
          });
          form.reset();
          Utils.finishTask("artist-submit", "申請を送信しました");
          this.syncAccountArtistStatus();
          window.EditAndStampPlugin?.openMyArtistOrRequest();
        } catch (err) {
          Utils.finishTask("artist-submit", `送信に失敗しました: ${err.message || err}`, true);
          alert(`送信に失敗しました: ${err && err.message ? err.message : err}`);
        } finally {
          Utils.finishTask("artist-submit");
          this.isSubmittingArtist = false;
          submitBtn.disabled = false;
          submitBtn.textContent = origText;
        }
      });
    },

    updateAuthUI(user, statusText = "同期ON") {
      const sub = document.getElementById("userSub");
      const btn = document.getElementById("btnGoogleLogin");
      document.getElementById("btnMobileLogout")?.classList.toggle("hidden", !user);
      if (!user) {
        if (sub) sub.textContent = "ログイン必須";
        if (btn) btn.setAttribute("aria-label", "Googleでログイン");
        window.Preferences?.syncHeader(null);
        return;
      }
      const display = window.Preferences?.profileName || user.displayName || "ユーザー";
      const role = AuthzPlugin.isAdmin() ? "管理者" : (AuthzPlugin.canPublish() ? "承認済配信者" : "リスナー");
      if (sub) sub.textContent = `${role} · ${statusText}`;
      if (btn) btn.setAttribute("aria-label", `${display}のアカウント設定`);
      window.Preferences?.syncHeader(user);
    },

    async pullFromFirestore() {
      const [artistsSnap, tracksSnap, albumsSnap, approvedSnap] = await Promise.all([
        this.db.collection("artists").get({ source: "server" }),
        this.db.collection("tracks").get({ source: "server" }),
        this.db.collection("albums").get({ source: "server" }).catch(err => {
          console.error("album sync failed", err);
          Utils.toast(`アルバムを同期できません: ${err.message}`, { type: "error" });
          return { docs: [] };
        }),
        AuthzPlugin.isAdmin()
          ? this.db.collection("approvedPublishers").get().catch(() => ({ docs: [] }))
          : this.db.collection("approvedPublishers").doc(Store.state.currentUser.uid).get()
            .then(doc => ({ docs: doc.exists ? [doc] : [] })).catch(() => ({ docs: [] }))
      ]);
      Store.state.artists = artistsSnap.docs.map(d => ({ ...d.data(), id: d.id }));
      Store.replaceTracks(tracksSnap.docs.map(d => ({ ...d.data(), id: d.id })));
      Store.state.albums = albumsSnap.docs.map(d => ({ ...d.data(), id: d.id }));
      AuthzPlugin.approvedUids = new Set([
        ...approvedSnap.docs.map(d => d.id)
      ]);
      AuthzPlugin.applyRoleUI();
      this.updateAuthUI(Store.state.currentUser, `曲:${Store.state.tracks.length}/芸:${Store.state.artists.length}`);
      Store.save();
      App.renderAll();
      return ![artistsSnap, tracksSnap, albumsSnap].some(snap => snap.metadata?.fromCache);
    },

    unsubscribeCatalog() {
      this.catalogUnsubs.forEach(unsub => unsub());
      this.catalogUnsubs = [];
      if (AuthzPlugin.reqUnsub) { AuthzPlugin.reqUnsub(); AuthzPlugin.reqUnsub = null; }
      AuthzPlugin.requests = [];
      AuthzPlugin.syncApprovalNotifications();
    },

    unsubscribePersonalPlays() {
      this.personalUnsubs.forEach(unsub => unsub());
      this.personalUnsubs = [];
      this.libraryReady = {};
    },

    subscribePersonalLibrary(uid) {
      const library = this.db.collection("userLibraries").doc(uid);
      for (const kind of ["tracks", "albums", "playlists"]) {
        const key = `${uid}:${kind}`;
        const unsubscribe = library.collection(kind).onSnapshot(snap => {
          if (Store.state.currentUser?.uid !== uid || snap.metadata?.fromCache) return;
          const items = snap.docs.map(doc => ({ ...doc.data(), id: doc.id }));
          if (!localStorage.getItem(`ismusic_v3_library_migrated_${key}`)) {
            const existing = new Set(items.map(item => item.id));
            const local = kind === "tracks" ? Store.state.myLibraryIds.map(id => ({ id, addedAt: Store.state.myLibraryAddedAt[id] || Date.now() })) :
              kind === "albums" ? Store.state.myLibraryAlbumIds.map(id => ({ id, addedAt: Store.state.myLibraryAlbumAddedAt[id] || Date.now() })) :
              PlaylistPlugin.playlists.filter(item => item.id !== "pl_default" || item.trackIds.length);
            for (const item of local) {
              if (existing.has(item.id)) continue;
              const { id, ...value } = item;
              Store.queueLibraryChange(kind, id, value, uid);
            }
            localStorage.setItem(`ismusic_v3_library_migrated_${key}`, "1");
          }
          this.libraryReady[key] = true;
          Store.applyLibrarySnapshot(kind, items, uid);
          for (const id of Object.keys(Store.pendingLibrary(kind, uid))) Promise.resolve().then(() => this.flushLibraryChange(uid, kind, id));
        }, err => {
          console.error("library sync failed", err);
          Utils.toast(`ライブラリを同期できません: ${err.message}`, { type: "error" });
        });
        this.personalUnsubs.push(unsubscribe);
      }
    },

    async flushLibraryChange(uid, kind, id) {
      const key = `${uid}:${kind}:${id}`;
      if (!this.libraryReady[`${uid}:${kind}`] || this.libraryFlushing.has(key)) return;
      const change = Store.pendingLibrary(kind, uid)[id];
      if (!change) return;
      this.libraryFlushing.add(key);
      try {
        const ref = this.db.collection("userLibraries").doc(uid).collection(kind).doc(id);
        if (change.value === null) await ref.delete();
        else await ref.set(change.value);
        Store.clearLibraryChange(kind, id, change.token, uid);
      } catch (err) {
        console.error("library sync write failed", err);
        if (Store.state.currentUser?.uid === uid) Utils.toast(`ライブラリを同期できません: ${err.message}`, { type: "error" });
      } finally {
        this.libraryFlushing.delete(key);
        const latest = Store.pendingLibrary(kind, uid)[id];
        if (latest && latest.token !== change.token) this.flushLibraryChange(uid, kind, id);
      }
    },

    subscribePersonalPlays(uid) {
      const onError = err => { console.error("personal play sync failed", err); Utils.toast(`再生履歴を同期できません: ${err.message}`); };
      const stats = this.db.collection("playStats").doc(uid);
      this.personalUnsubs.push(stats.onSnapshot(doc => {
        if (doc.exists) Store.syncTotalPlays(doc.data().playCount || 0);
        App.renderAll();
      }, onError));
      this.personalUnsubs.push(stats.collection("tracks").onSnapshot(snap => {
        const counts = {};
        snap.docs.forEach(doc => { counts[doc.id] = doc.data().playCount || 0; });
        Store.syncPersonalPlays(counts);
        App.renderAll();
      }, onError));
    },

    subscribeCatalog() {
      if (this.catalogUnsubs.length) return;
      const onError = err => { console.error("Firestore subscription failed", err); Utils.toast(`同期できません: ${err.message}`); };
      this.catalogUnsubs.push(this.db.collection("artists").onSnapshot(snap => {
        Store.state.artists = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        AuthzPlugin.applyRoleUI();
        if (!snap.metadata?.fromCache) Store.save();
        App.renderAll();
      }, onError));
      this.catalogUnsubs.push(this.db.collection("albums").onSnapshot(snap => {
        Store.state.albums = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        if (!snap.metadata?.fromCache) Store.save();
        App.renderAll();
      }, onError));
      this.catalogUnsubs.push(this.db.collection("tracks").onSnapshot(snap => {
        Store.replaceTracks(snap.docs.map(d => ({ ...d.data(), id: d.id })));
        if (!snap.metadata?.fromCache) Store.save();
        App.renderAll();
        if (App.currentTrackId && !Store.state.tracks.some(t => t.id === App.currentTrackId)) App.resetPlayback();
      }, onError));
    },

    subscribeApprovalRequests() {
      if (AuthzPlugin.reqUnsub) { AuthzPlugin.reqUnsub(); AuthzPlugin.reqUnsub = null; }
      if (!Store.state.currentUser || !AuthzPlugin.isAdmin()) {
        AuthzPlugin.requests = [];
        AuthzPlugin.syncApprovalNotifications();
        return;
      }
      AuthzPlugin.syncApprovalNotifications();
      const uid = Store.state.currentUser.uid;
      AuthzPlugin.reqUnsub = this.db.collection("artistRequests").where("status", "==", "pending").onSnapshot((snap) => {
        if (Store.state.currentUser?.uid !== uid || !AuthzPlugin.isAdmin()) return;
        AuthzPlugin.requests = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        AuthzPlugin.syncApprovalNotifications();
        if (!document.getElementById("view-approvals")?.classList.contains("hidden")) this.renderRequests();
      }, err => { console.error("approval subscription failed", err); Utils.toast(`申請を同期できません: ${err.message}`); });
    },

    renderRequests() {
      const box = document.getElementById("approvalList");
      if (!box) return;
      if (!AuthzPlugin.requests.length) {
        box.innerHTML = `<div class="empty">承認待ちの申請はありません。</div>`;
        return;
      }
      box.innerHTML = AuthzPlugin.requests.map(r => {
        const busy = this.busyRequestIds.has(r.id);
        return `
          <div class="form-card" style="max-width:none;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
              <div style="flex:1;">
                <strong>${Utils.esc(r.name)}</strong>
                <div class="hint">申請者: ${Utils.esc(r.requesterName)} (${Utils.esc(r.requesterEmail)})</div>
                <div class="hint" style="margin-top:4px;">${Utils.esc(r.bio || "")}</div>
                <div class="hint" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.05);color:var(--text-main);">${Utils.esc(r.message || "（未入力）")}</div>
              </div>
              <div style="display:flex;gap:8px;flex-shrink:0;">
                <button type="button" class="btn btn-sm" ${busy ? "disabled" : ""} data-action="approve" data-request-id="${Utils.esc(r.id)}">${busy ? "処理中..." : "承認"}</button>
                <button type="button" class="btn btn-sm btn-ghost" ${busy ? "disabled" : ""} data-action="reject" data-request-id="${Utils.esc(r.id)}">却下</button>
              </div>
            </div>
          </div>
        `;
      }).join("");
    },

    async approveRequest(reqId) {
      if (App.offlineMode) return Utils.toast("オフライン中は承認できません。");
      if (this.busyRequestIds.has(reqId)) return;
      const req = AuthzPlugin.requests.find(r => r.id === reqId);
      if (!req) return;
      if (!Utils.confirmDanger(`「${req.name}」を承認しますか？`, "承認すると楽曲の投稿が可能になります。")) return;
      this.busyRequestIds.add(reqId);
      Utils.startTask(`request:${reqId}`, `「${req.name}」を承認中...`);
      this.renderRequests();
      try {
        const artistId = Utils.uid("artist");
        const driveInfo = await this.ensureArtistDriveFolder(req.name, req.requesterEmail || "", req.requesterUid);
        if (DRIVE_UPLOAD_WEBHOOK_URL && !driveInfo) throw new Error("サーバー上の保存先を作成できませんでした。");
        const artist = {
          id: artistId,
          ownerId: req.requesterUid,
          name: req.name,
          bio: req.bio || "",
          photoUrl: req.photoUrl || "",
          photoFileName: req.photoFileName || "",
          uidFolderId: driveInfo?.uidFolderId || "",
          artistFolderId: driveInfo?.artistFolderId || "",
          driveFolderId: driveInfo?.folderId || "",
          driveFolder: driveInfo?.folderPath || `ISMusic/${req.requesterUid}/${Utils.slugFolder(req.name)}/Music`,
          createdAt: Date.now(), updatedAt: Date.now()
        };
        const batch = this.db.batch();
        batch.set(this.db.collection("artists").doc(artistId), artist);
        batch.set(this.db.collection("approvedPublishers").doc(req.requesterUid), { uid: req.requesterUid, email: req.requesterEmail, approvedAt: Date.now() }, { merge: true });
        batch.update(this.db.collection("artistRequests").doc(reqId), { status: "approved", approvedArtistId: artistId, reviewedAt: Date.now() });
        await batch.commit();
        await this.pullFromFirestore();
        Utils.finishTask(`request:${reqId}`, `「${req.name}」を承認しました`);
      } catch (err) {
        Utils.finishTask(`request:${reqId}`, `承認に失敗しました: ${err.message}`, true);
        alert(`承認に失敗しました: ${err.message}`);
      } finally {
        this.busyRequestIds.delete(reqId);
        this.renderRequests();
      }
    },

    async rejectRequest(reqId) {
      if (App.offlineMode) return Utils.toast("オフライン中は却下できません。");
      if (this.busyRequestIds.has(reqId)) return;
      const req = AuthzPlugin.requests.find(r => r.id === reqId);
      if (!Utils.confirmDanger(`「${req?.name || "この申請"}」を却下しますか？`, "申請者は再申請できます。")) return;
      this.busyRequestIds.add(reqId);
      Utils.startTask(`request:${reqId}`, "申請を却下中...");
      this.renderRequests();
      try {
        await this.db.collection("artistRequests").doc(reqId).update({ status: "rejected", reviewedAt: Date.now() });
        Utils.finishTask(`request:${reqId}`, "申請を却下しました");
      } catch (err) {
        Utils.finishTask(`request:${reqId}`, `却下に失敗しました: ${err.message}`, true);
        alert(`却下に失敗しました: ${err.message}`);
      } finally {
        this.busyRequestIds.delete(reqId);
        this.renderRequests();
      }
    },

    recordPlay(trackId) {
      if (!this.isReady || !this.auth.currentUser) return;
      const uid = this.auth.currentUser.uid;
      const stats = this.db.collection("playStats").doc(uid);
      const track = this.db.collection("tracks").doc(trackId);
      const personal = stats.collection("tracks").doc(trackId);
      return this.db.runTransaction(async tx => {
        const [trackDoc, statsDoc, personalDoc] = await Promise.all([tx.get(track), tx.get(stats), tx.get(personal)]);
        if (!trackDoc.exists) throw new Error("再生する楽曲が見つかりません。");
        const count = doc => doc.exists ? (doc.data().playCount || 0) : 0;
        tx.set(track, { playCount: count(trackDoc) + 1 }, { merge: true });
        tx.set(stats, { playCount: count(statsDoc) + 1, lastTrackId: trackId }, { merge: true });
        tx.set(personal, { playCount: count(personalDoc) + 1, trackId }, { merge: true });
      }).catch(err => {
        console.warn("play count sync failed", err);
        Utils.toast(`再生数を同期できません: ${err.message}`);
      });
    }
  };

  window.FirebaseSyncPlugin = FirebaseSyncPlugin;
  App.hooks.onInit.push(() => {
    if (window.firebase) return FirebaseSyncPlugin.init();
    const sdk = document.getElementById("firebaseFirestoreSdk");
    if (sdk) {
      sdk.addEventListener("load", () => FirebaseSyncPlugin.init(), { once: true });
      sdk.addEventListener("error", () => FirebaseSyncPlugin.init(), { once: true });
    } else window.addEventListener?.("load", () => FirebaseSyncPlugin.init(), { once: true });
  });
  App.init();
})();