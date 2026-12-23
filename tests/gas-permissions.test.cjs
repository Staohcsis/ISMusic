const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "コード.gs"), "utf8");
const uploadSource = fs.readFileSync(path.join(__dirname, "..", "js", "upload.js"), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  let now = 1700000000000;
  const calls = [], cache = new Map(), nodes = new Map(), documents = new Map();
  let next = 0;
  const iterator = values => {
    let i = 0;
    return { hasNext: () => i < values.length, next: () => values[i++] };
  };
  function folder(name, parent) {
    const node = {
      id: `folder-${++next}`, name, parents: parent ? [parent] : [], children: [], trashed: false,
      getId: () => node.id, getName: () => node.name, getUrl: () => `https://drive.test/${node.id}`,
      getParents: () => iterator(node.parents),
      getFoldersByName: value => iterator(node.children.filter(child => child.name === value && !child.file)),
      createFolder: value => folder(value, node),
      createFile: blob => {
        const file = { id: `file-${++next}`, name: blob.name, parents: [node], trashed: false, file: true,
          getId: () => file.id, getName: () => file.name, getParents: () => iterator(file.parents),
          isTrashed: () => file.trashed, setTrashed: value => { file.trashed = value; } };
        node.children.push(file);
        nodes.set(file.id, file);
        return file;
      },
      addEditor: () => {}, addViewer: () => {}, removeEditor: () => {},
      isTrashed: () => node.trashed, setTrashed: value => { node.trashed = value; }
    };
    if (parent) parent.children.push(node);
    nodes.set(node.id, node);
    return node;
  }
  const root = folder("ISMusic");
  function track(uid = "owner", trackId = "track_1", title = "Title") {
    const owner = folder(uid, root);
    const artist = folder("Artist", owner);
    const music = folder("Music", artist);
    const trackFolder = folder(trackId, music);
    const titleFolder = folder(title, trackFolder);
    return { owner, artist, music, trackFolder, titleFolder, file: titleFolder.createFile({ name: "Track.mp3" }) };
  }
  function token(uid, expires = 1700000300, overrides = {}) {
    const payload = { aud: "ismusic-f248a", iss: "https://securetoken.google.com/ismusic-f248a", sub: uid, exp: expires, ...overrides };
    return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
  }
  const response = (code, value = {}, headers = {}) => ({
    getResponseCode: () => code, getContentText: () => JSON.stringify(value), getAllHeaders: () => headers
  });
  const firestore = (url, options) => {
    calls.push(["firestore", url, options]);
    if (url.endsWith("documents:runQuery")) {
      const query = JSON.parse(options.payload);
      assert.equal(query.structuredQuery.where.fieldFilter.field.fieldPath, "ownerId");
      return response(200, documents.has(`artistOwner:${query.structuredQuery.where.fieldFilter.value.stringValue}`)
        ? [{ document: {} }] : []);
    }
    const [collection, id] = decodeURIComponent(url.split("/documents/")[1]).split("/");
    if (collection === "admins" || collection === "approvedPublishers" || collection === "artists") {
      if (id && documents.has(`${collection}/${id}`)) return response(200, documents.get(`${collection}/${id}`));
    }
    return response(404);
  };
  const context = vm.createContext({
    Date: { now: () => now },
    JSON, Number, String, Array, Set, encodeURIComponent, decodeURIComponent,
    console, DriveApp: {
      getFolderById: id => {
        if (id === "1t4xZfOuUOfg0l2OHQbXqcL7w5Jg-1TTh") return root;
        if (nodes.get(id) && !nodes.get(id).file) return nodes.get(id);
        throw new Error("missing folder");
      },
      getFileById: id => {
        if (nodes.get(id) && nodes.get(id).file) return nodes.get(id);
        throw new Error("missing file");
      }
    },
    Utilities: {
      computeDigest: (_, value) => [...crypto.createHash("sha256").update(value).digest()],
      base64DecodeWebSafe: value => Buffer.from(value, "base64url"),
      base64Decode: value => Buffer.from(value, "base64"),
      newBlob: (value, mime, name) => ({ value, mime, name, getDataAsString: () => Buffer.from(value).toString("utf8") })
    },
    CacheService: { getScriptCache: () => ({
      get: key => cache.get(key), put: (key, value, ttl) => { calls.push(["cache", ttl]); cache.set(key, value); }, remove: key => cache.delete(key)
    }) },
    UrlFetchApp: { fetch: (url, options) => {
      if (url.includes("identitytoolkit")) {
        calls.push(["auth"]);
        const idToken = JSON.parse(options.payload).idToken;
        const uid = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString()).sub;
        return response(200, { users: [{ localId: uid, email: `${uid}@example.test` }] });
      }
      if (url.includes("firestore.googleapis.com")) return firestore(url, options);
      if (url.includes("upload/drive")) {
        calls.push(["upload", url, options]);
        return response(200, {}, { Location: "https://drive.test/upload-session" });
      }
      throw new Error(`unexpected URL ${url}`);
    } },
    ScriptApp: { getOAuthToken: () => "owner-oauth" },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: value => ({
      setMimeType: () => ({ getContent: () => value })
    }) }
  });
  context.Utilities.DigestAlgorithm = { SHA_256: "sha256" };
  vm.runInContext(source, context);
  function post(action, data = {}, uid = "owner", idToken = token(uid)) {
    const result = context.doPost({ postData: { contents: JSON.stringify({
      action, origin: "https://staohcsis.github.io", idToken, ...data
    }) } });
    return JSON.parse(result.getContent());
  }
  return { post, calls, nodes, root, track, token, documents, setNow: value => { now = value; } };
}

test("Google Firebase token is checked and cached only until its real expiration", () => {
  const a = setup();
  a.documents.set("approvedPublishers/owner", {});
  const short = a.token("owner", 1700000030);
  assert.equal(a.post("unknown", {}, "owner", short).error, "unknown_action");
  assert.deepEqual(a.calls.find(call => call[0] === "cache"), ["cache", 30]);
  a.setNow(1700000029500);
  assert.equal(a.post("unknown", {}, "owner", short).error, "unknown_action");
  assert.equal(a.calls.filter(call => call[0] === "auth").length, 1);
  a.setNow(1700000030000);
  assert.equal(a.post("unknown", {}, "owner", short).error, "invalid_id_token");
  assert.equal(a.calls.filter(call => call[0] === "auth").length, 2);
  assert.equal(a.post("unknown", {}, "owner", a.token("owner", 1700000300, { aud: "another-project" })).error, "invalid_id_token");
});

test("unapproved users cannot create an artist folder or get a direct upload session", () => {
  const a = setup();
  assert.equal(a.post("ensureArtistFolder", { ownerUid: "owner", artistName: "Artist" }).error, "publisher_required");
  assert.equal(a.post("startResumableUpload", { ownerUid: "owner", artistName: "Artist", trackId: "track_1" }).error, "publisher_required");
  assert.equal(a.post("uploadTrackBundle", { ownerUid: "owner", artistName: "Artist", trackId: "track_1" }).error, "publisher_required");
  assert.equal(a.calls.some(call => call[0] === "upload"), false);
  assert.equal(a.root.children.length, 0);
});

test("admin is checked from Firestore and can create an approved artist folder before approval is written", () => {
  const a = setup();
  a.documents.set("admins/admin", {});
  const result = a.post("ensureArtistFolder", { ownerUid: "creator", artistName: "Artist", editorEmail: "creator@example.test" }, "admin");
  assert.equal(result.ok, true);
  assert.equal(result.folderPath, "ISMusic/creator/Artist/Music");
  assert.equal(a.calls.some(call => call[0] === "firestore" && call[1].endsWith("/admins/admin")), true);
  const folder = a.root.children.find(child => child.name === "creator");
  assert.equal(folder.children[0].children[0].name, "Music");
});

test("approved and existing legacy artist owners can upload directly without passing audio through GAS", () => {
  const a = setup();
  a.documents.set("approvedPublishers/owner", {});
  const result = a.post("startResumableUpload", { ownerUid: "owner", artistName: "Artist", trackId: "track_1", audioFileName: "track.mp3", audioMimeType: "audio/mpeg", audioSize: 100 * 1024 * 1024 });
  assert.equal(result.ok, true);
  assert.equal(result.uploadUrl, "https://drive.test/upload-session");
  assert.equal(a.calls.find(call => call[0] === "upload")[2].headers["X-Upload-Content-Length"], String(100 * 1024 * 1024));
  assert.equal(a.calls.find(call => call[0] === "upload")[2].headers.Authorization, "Bearer owner-oauth");
  const b = setup();
  b.documents.set("artistOwner:owner", true);
  assert.equal(b.post("startResumableUpload", { artistName: "Artist", trackId: "track_1" }).ok, true);
  assert.equal(b.calls.some(call => call[0] === "firestore" && call[1].endsWith("documents:runQuery")), true);
});

test("artist ID is checked against its Firestore owner and a renamed artist keeps its Drive folder", () => {
  const a = setup();
  const t = a.track();
  a.documents.set("artists/artist-1", { fields: { ownerId: { stringValue: "owner" } } });
  assert.equal(a.post("uploadTrackBundle", {
    ownerUid: "owner", artistId: "artist-1", artistFolderId: t.artist.id, artistName: "New name",
    folderId: t.music.id, trackId: "track_1", title: "Title", lyrics: "words"
  }).ok, true);
  a.documents.set("artists/other-artist", { fields: { ownerId: { stringValue: "other" } } });
  assert.equal(a.post("uploadTrackBundle", {
    ownerUid: "owner", artistId: "other-artist", artistFolderId: t.artist.id, trackId: "track_1"
  }).error, "forbidden_artist");
});

test("supplied folder IDs cannot escape the target UID or artist", () => {
  const a = setup();
  a.documents.set("approvedPublishers/owner", {});
  const own = a.track();
  const other = a.track("other");
  const base = { ownerUid: "owner", artistName: "Artist", trackId: "track_1" };
  assert.equal(a.post("uploadTrackBundle", { ...base, uidFolderId: other.owner.id }).error, "forbidden_folder");
  assert.equal(a.post("uploadTrackBundle", { ...base, artistFolderId: other.artist.id }).error, "forbidden_folder");
  assert.equal(a.post("uploadTrackBundle", { ...base, artistFolderId: own.artist.id, folderId: other.music.id }).error, "forbidden_folder");
  assert.equal(a.post("uploadTrackBundle", { ...base, artistFolderId: own.artist.id, trackFolderId: other.titleFolder.id }).error, "forbidden_folder");
  assert.equal(a.post("uploadTrackBundle", { ...base, artistFolderId: own.artist.id, folderId: own.music.id, musicFolderId: other.music.id }).error, "forbidden_folder");
  assert.equal(a.post("startResumableUpload", { ...base, uidFolderId: other.owner.id }).error, "forbidden_folder");
  assert.equal(a.calls.some(call => call[0] === "upload"), false);
});

test("users cannot delete another UID folder, track folder or file even when ownerUid is their own", () => {
  const a = setup();
  const own = a.track();
  const other = a.track("other");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "other", trackFolderId: other.titleFolder.id }).error, "forbidden_uid");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "owner", trackFolderId: other.titleFolder.id }).error, "forbidden_folder");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "owner", trackFolderId: other.owner.id }).error, "forbidden_folder");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "owner", driveFileId: other.file.id }).error, "forbidden_file");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "owner", trackId: "track_1", driveFileId: own.file.id }).trashedCount, 1);
  assert.equal(other.titleFolder.trashed, false);
  assert.equal(other.owner.trashed, false);
  assert.equal(other.file.trashed, false);
});

test("individual replacements are limited to the matching track and failures are explicit", () => {
  const a = setup();
  const t = a.track();
  const other = a.track("owner", "track_2");
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", driveFileId: other.file.id }).error, "forbidden_file");
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", driveFileId: "missing" }).ok, false);
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", driveFileId: t.file.id }).trashedCount, 1);
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", driveFileId: t.file.id }).trashedCount, 1);
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", trackFolderId: t.titleFolder.id }).trashedCount, 1);
  assert.equal(a.post("deleteTrackFolder", { trackId: "track_1", trackFolderId: t.titleFolder.id }).trashedCount, 1);
});

test("admin can delete another owner's track but not a folder outside the track structure", () => {
  const a = setup();
  a.documents.set("admins/admin", {});
  const other = a.track("other");
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "other", trackFolderId: other.titleFolder.id }, "admin").trashedCount, 1);
  assert.equal(a.post("deleteTrackFolder", { ownerUid: "other", trackFolderId: other.owner.id }, "admin").error, "forbidden_folder");
});

test("account deletion remains allowed for self and admin only and only for an own UID folder", () => {
  const a = setup();
  const own = a.track();
  const other = a.track("other");
  assert.equal(a.post("deleteUserDriveFolder", { ownerUid: "other" }).error, "forbidden_uid");
  assert.equal(a.post("deleteUserDriveFolder", { ownerUid: "owner" }).trashedCount, 1);
  assert.equal(own.owner.trashed, true);
  assert.equal(other.owner.trashed, false);
});

test("client sends artist and track identifiers for server-side checks", () => {
  assert.match(uploadSource, /artistId: artist\.id \|\| ""/);
  assert.match(uploadSource, /trackId: track\.id/);
  assert.equal((uploadSource.match(/artistId: artist\.id \|\| ""/g) || []).length, 2);
  assert.equal((uploadSource.match(/trackId: track\.id/g) || []).length, 2);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
