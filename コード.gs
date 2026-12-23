const ISMUSIC_ROOT_FOLDER_ID = "1t4xZfOuUOfg0l2OHQbXqcL7w5Jg-1TTh";
const ADMIN_EMAIL = "akn.6115is@gmail.com";
const FIREBASE_API_KEY = "AIzaSyDkkv0PSGHfsQpf07-BOFQVrDRoMIhqVxs"; // Firebase Web API Key
const FIREBASE_PROJECT_ID = "ismusic-f248a";
const ALLOWED_ORIGINS = [
  "https://staohcsis.github.io",
  "http://127.0.0.1:5500",
  "http://localhost:5500"
];

function sanitizeName_(name, fallback) {
  return String(name || fallback || "Untitled")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim() || fallback || "Untitled";
}

function assertSafeId_(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error("invalid_id");
  return value;
}

function getOrCreateChildFolder_(parent, name) {
  const safeName = sanitizeName_(name, "Untitled");
  const it = parent.getFoldersByName(safeName);
  return it.hasNext() ? it.next() : parent.createFolder(safeName);
}

function folderById_(id) {
  if (typeof id !== "string" || !id) throw new Error("invalid_folder");
  try { return DriveApp.getFolderById(id); } catch (err) { throw new Error("invalid_folder"); }
}

function directChild_(parent, child) {
  const parents = child.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === parent.getId()) return true;
  }
  return false;
}

function childFolder_(parent, id, name) {
  if (!id) return getOrCreateChildFolder_(parent, name);
  const folder = folderById_(id);
  if (!directChild_(parent, folder) || (name && folder.getName() !== name)) throw new Error("forbidden_folder");
  return folder;
}

function uidFolder_(root, uid, suppliedId) {
  return childFolder_(root, suppliedId, uid);
}

function musicFolder_(root, uid, data) {
  const uidFolder = uidFolder_(root, uid, data.uidFolderId);
  const artistName = sanitizeName_(data.artistName, "Artist");
  const artistFolder = data.artistFolderId
    ? childFolder_(uidFolder, data.artistFolderId, "")
    : getOrCreateChildFolder_(uidFolder, artistName);
  const musicFolder = childFolder_(artistFolder, data.folderId || data.musicFolderId, "Music");
  if (data.folderId && data.musicFolderId && data.folderId !== data.musicFolderId) throw new Error("forbidden_folder");
  return { uidFolder, artistFolder, musicFolder };
}

function trackFolders_(root, uid, data) {
  const folders = musicFolder_(root, uid, data);
  const trackId = assertSafeId_(data.trackId);
  const trackIdFolder = getOrCreateChildFolder_(folders.musicFolder, trackId);
  if (data.trackFolderId) {
    const existing = folderById_(data.trackFolderId);
    if (!directChild_(trackIdFolder, existing)) throw new Error("forbidden_folder");
  }
  const titleFolder = getOrCreateChildFolder_(trackIdFolder, data.title || "Untitled");
  return { uidFolder: folders.uidFolder, artistFolder: folders.artistFolder, musicFolder: folders.musicFolder, trackIdFolder, titleFolder };
}

function trackFolderPath_(root, uid, folder, trackId) {
  if (!folder) throw new Error("invalid_folder");
  const trackParents = folder.getParents();
  while (trackParents.hasNext()) {
    const track = trackParents.next();
    if (trackId && track.getName() !== trackId) continue;
    const musicParents = track.getParents();
    while (musicParents.hasNext()) {
      const music = musicParents.next();
      if (music.getName() !== "Music") continue;
      const artistParents = music.getParents();
      while (artistParents.hasNext()) {
        const artist = artistParents.next();
        const uidParents = artist.getParents();
        while (uidParents.hasNext()) {
          const owner = uidParents.next();
          if (owner.getName() === uid && directChild_(root, owner)) return true;
        }
      }
    }
  }
  return false;
}

function fileInTrack_(root, uid, file, trackId) {
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (trackFolderPath_(root, uid, parents.next(), trackId)) return true;
  }
  return false;
}

function syncFolderPermissions_(folder, editorEmail, viewerEmails) {
  const ownerEmail = ADMIN_EMAIL.toLowerCase();
  const editor = (editorEmail || "").trim().toLowerCase();
  const viewers = new Set(
    (Array.isArray(viewerEmails) ? viewerEmails : [])
      .map(e => String(e || "").trim().toLowerCase())
      .filter(Boolean)
  );

  if (editor && editor !== ownerEmail) {
    try { folder.addEditor(editor); } catch (e) {}
    viewers.delete(editor);
  }
  viewers.delete(ownerEmail);

  viewers.forEach(email => {
    try { folder.removeEditor(email); } catch (e) {}
    try { folder.addViewer(email); } catch (e) {}
  });
}

function firestore_(idToken, path, method, payload) {
  const separator = path.startsWith(":") ? "" : "/";
  const res = UrlFetchApp.fetch(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents${separator}${path}`, {
    method: method || "get",
    headers: { Authorization: `Bearer ${idToken}` },
    ...(payload ? { contentType: "application/json", payload: JSON.stringify(payload) } : {}),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) throw new Error("firestore_unavailable");
  return JSON.parse(res.getContentText() || "{}");
}

function firestoreDocument_(idToken, collection, id) {
  return firestore_(idToken, `${collection}/${encodeURIComponent(assertSafeId_(id))}`);
}

function firestoreArtist_(idToken, uid) {
  const result = firestore_(idToken, ":runQuery", "post", {
    structuredQuery: {
      from: [{ collectionId: "artists" }],
      where: { fieldFilter: { field: { fieldPath: "ownerId" }, op: "EQUAL", value: { stringValue: uid } } },
      limit: 1
    }
  });
  return Array.isArray(result) && result.some(row => row.document);
}

function isAdminUser_(claims) {
  return Boolean(firestoreDocument_(claims.idToken, "admins", claims.uid));
}

function publisher_(claims, uid) {
  if (firestoreDocument_(claims.idToken, "approvedPublishers", uid)) return true;
  return firestoreArtist_(claims.idToken, uid);
}

function assertPublisher_(claims, uid, artistId, admin) {
  if (admin) return;
  if (artistId) {
    const artist = firestoreDocument_(claims.idToken, "artists", artistId);
    const owner = artist && artist.fields && artist.fields.ownerId;
    if (!owner || owner.stringValue !== uid) throw new Error("forbidden_artist");
  } else if (!publisher_(claims, uid)) {
    throw new Error("publisher_required");
  }
}

function targetUid_(claims, data, admin) {
  const uid = assertSafeId_(data.ownerUid || data.folderKey || claims.uid);
  if (uid !== claims.uid && !admin) throw new Error("forbidden_uid");
  return uid;
}

// Firebase ID トークンを検証して { uid, email } を返す
function verifyFirebaseIdToken_(idToken) {
  if (!idToken || typeof idToken !== "string") {
    throw new Error("auth_required");
  }
  const cache = CacheService.getScriptCache();
  const cacheKey = "idtok_" + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken)
    .map(b => (b < 0 ? b + 256 : b).toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 40);

  const cached = cache.get(cacheKey);
  if (cached) {
    const claims = JSON.parse(cached);
    if (claims.expiresAt > Date.now()) return { ...claims, idToken };
    cache.remove(cacheKey);
  }

  const res = UrlFetchApp.fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ idToken: idToken }),
      muteHttpExceptions: true
    }
  );

  if (res.getResponseCode() !== 200) {
    throw new Error("invalid_id_token");
  }

  const body = JSON.parse(res.getContentText() || "{}");
  const user = body.users && body.users[0];
  if (!user || !user.localId) {
    throw new Error("user_not_found");
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("invalid_id_token");
  let token;
  try { token = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[1])).getDataAsString()); }
  catch (err) { throw new Error("invalid_id_token"); }
  if (!token || token.aud !== FIREBASE_PROJECT_ID || token.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`
      || token.sub !== user.localId || !Number.isInteger(token.exp) || token.exp * 1000 <= Date.now()) {
    throw new Error("invalid_id_token");
  }

  const claims = {
    uid: String(user.localId),
    email: String(user.email || "").toLowerCase(),
    expiresAt: token.exp * 1000
  };
  const ttl = Math.min(300, Math.floor((claims.expiresAt - Date.now()) / 1000));
  if (ttl > 0) cache.put(cacheKey, JSON.stringify(claims), ttl);
  return { ...claims, idToken };
}

function assertAllowedOrigin_(origin) {
  if (!origin) return;
  if (ALLOWED_ORIGINS.indexOf(origin) === -1) {
    throw new Error("origin_not_allowed");
  }
}

function doGet() {
  return ContentService.createTextOutput("OK");
}

function doPost(e) {
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    assertAllowedOrigin_(data.origin || "");

    // 全アクションで Firebase ID トークンを必須化
    const claims = verifyFirebaseIdToken_(data.idToken);
    const admin = isAdminUser_(claims);
    const root = DriveApp.getFolderById(ISMUSIC_ROOT_FOLDER_ID);

    // 1. アーティスト登録・承認時: ISMusic/<uid>/<artistName>/Music を作成
    if (data.action === "ensureArtistFolder") {
      const targetUid = targetUid_(claims, data, admin);
      if (!admin && !publisher_(claims, targetUid)) throw new Error("publisher_required");
      if (!admin && data.editorEmail && String(data.editorEmail).toLowerCase() !== claims.email) throw new Error("forbidden_editor");

      const uidFolder = getOrCreateChildFolder_(root, targetUid);
      const artistFolder = getOrCreateChildFolder_(uidFolder, data.artistName || "Artist");
      const musicFolder = getOrCreateChildFolder_(artistFolder, "Music");

      syncFolderPermissions_(uidFolder, data.editorEmail, admin ? data.viewerEmails : []);

      return json_({
        ok: true,
        uidFolderId: uidFolder.getId(),
        artistFolderId: artistFolder.getId(),
        folderId: musicFolder.getId(),
        folderUrl: artistFolder.getUrl(),
        folderPath: `ISMusic/${uidFolder.getName()}/${artistFolder.getName()}/Music`
      });
    }

    // 2. 楽曲投稿時: ISMusic/<uid>/<artistName>/Music/<trackId>/<title>/ に 3点セット格納
    if (data.action === "uploadTrackBundle") {
      const targetUid = targetUid_(claims, data, admin);
      assertPublisher_(claims, targetUid, data.artistId, admin);
      const { uidFolder, artistFolder, musicFolder, trackIdFolder, titleFolder } = trackFolders_(root, targetUid, data);

      const result = {
        ok: true,
        uidFolderId: uidFolder.getId(),
        artistFolderId: artistFolder.getId(),
        musicFolderId: musicFolder.getId(),
        trackFolderId: titleFolder.getId(),
        folderPath: `ISMusic/${uidFolder.getName()}/${artistFolder.getName()}/Music/${trackIdFolder.getName()}/${titleFolder.getName()}`,
        audioFileId: "",
        coverFileId: "",
        lyricsFileId: ""
      };

      if (data.audioBase64) {
        const ext = (data.audioFileName || "").split(".").pop() || "mp3";
        const blob = Utilities.newBlob(
          Utilities.base64Decode(data.audioBase64),
          data.audioMimeType || "application/octet-stream",
          `Track.${ext}`
        );
        result.audioFileId = titleFolder.createFile(blob).getId();
      }

      if (data.coverBase64) {
        const ext = (data.coverFileName || "").split(".").pop() || "png";
        const blob = Utilities.newBlob(
          Utilities.base64Decode(data.coverBase64),
          data.coverMimeType || "image/png",
          `Jacket.${ext}`
        );
        result.coverFileId = titleFolder.createFile(blob).getId();
      }

      if (typeof data.lyrics === "string" && data.lyrics.trim()) {
        const blob = Utilities.newBlob(data.lyrics, "text/plain; charset=utf-8", "Lyric.txt");
        result.lyricsFileId = titleFolder.createFile(blob).getId();
      }

      return json_(result);
    }

    // 2.5. 大容量音源向け: Resumable Upload セッション URL を発行
    if (data.action === "startResumableUpload") {
      const targetUid = targetUid_(claims, data, admin);
      assertPublisher_(claims, targetUid, data.artistId, admin);
      const { uidFolder, artistFolder, musicFolder, trackIdFolder, titleFolder } = trackFolders_(root, targetUid, data);

      const ext = (data.audioFileName || "wav").split(".").pop() || "wav";
      const fileName = `Track.${ext}`;
      const mimeType = data.audioMimeType || "application/octet-stream";

      const meta = {
        name: fileName,
        parents: [titleFolder.getId()]
      };

      const headers = {
        "Authorization": "Bearer " + ScriptApp.getOAuthToken(),
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType
      };
      if (data.audioSize) {
        headers["X-Upload-Content-Length"] = String(data.audioSize);
      }
      if (data.origin) {
        headers["Origin"] = data.origin;
      }

      const res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", {
        method: "post",
        headers: headers,
        payload: JSON.stringify(meta),
        muteHttpExceptions: true
      });

      const code = res.getResponseCode();
      const resHeaders = res.getAllHeaders();
      const location = resHeaders["Location"] || resHeaders["location"] || "";

      if (code !== 200 || !location) {
        return json_({
          ok: false,
          error: `Resumable session failed (${code}): ${res.getContentText()}`
        });
      }

      return json_({
        ok: true,
        uploadUrl: location,
        uidFolderId: uidFolder.getId(),
        artistFolderId: artistFolder.getId(),
        musicFolderId: musicFolder.getId(),
        trackFolderId: titleFolder.getId(),
        folderPath: `ISMusic/${uidFolder.getName()}/${artistFolder.getName()}/Music/${trackIdFolder.getName()}/${titleFolder.getName()}`
      });
    }

    // 2.8. 楽曲削除時: trackFolderId または各ファイルをゴミ箱へ移動
    if (data.action === "deleteTrackFolder") {
      const targetUid = targetUid_(claims, data, admin);
      const trackId = data.trackId ? assertSafeId_(data.trackId) : "";
      if (data.trackId && !data.trackFolderId && !data.driveFileId && !data.coverFileId && !data.lyricsFileId) throw new Error("invalid_target");

      let trashed = 0;
      const tryTrashFolder = (folderId) => {
        if (!folderId) return;
        const folder = folderById_(folderId);
        if (!trackFolderPath_(root, targetUid, folder, trackId)) throw new Error("forbidden_folder");
        if (folder.isTrashed()) { trashed++; return; }
        folder.setTrashed(true);
        trashed++;
      };
      const tryTrashFile = (fileId) => {
        if (!fileId) return;
        const file = DriveApp.getFileById(fileId);
        if (!fileInTrack_(root, targetUid, file, trackId)) throw new Error("forbidden_file");
        if (file.isTrashed()) { trashed++; return; }
        file.setTrashed(true);
        trashed++;
      };

      if (data.trackFolderId) {
        tryTrashFolder(data.trackFolderId);
      } else {
        const ids = [data.driveFileId, data.coverFileId, data.lyricsFileId].filter(Boolean);
        if (!ids.length) throw new Error("invalid_target");
        if (new Set(ids).size !== ids.length) throw new Error("invalid_target");
        tryTrashFile(data.driveFileId);
        tryTrashFile(data.coverFileId);
        tryTrashFile(data.lyricsFileId);
      }

      return json_({ ok: true, trashedCount: trashed });
    }

    // 3. アカウント削除時: ISMusic/<uid> フォルダ配下ごとゴミ箱へ移動
    if (data.action === "deleteUserDriveFolder") {
      if (!data.ownerUid) return json_({ ok: false, error: "ownerUid_required" });
      const targetUid = targetUid_(claims, data, admin);

      const it = root.getFoldersByName(targetUid);
      let trashedCount = 0;
      while (it.hasNext()) {
        const folder = it.next();
        if (!directChild_(root, folder)) throw new Error("forbidden_folder");
        if (!folder.isTrashed()) folder.setTrashed(true);
        trashedCount++;
      }
      return json_({ ok: true, ownerUid: targetUid, trashedCount });
    }

    return json_({ ok: false, error: "unknown_action" });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}