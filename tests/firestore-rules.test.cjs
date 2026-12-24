const assert = require("node:assert/strict");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const project = "demo-ismusic-security";
const host = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;

function token(uid, email = `${uid}@example.test`) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid, user_id: uid,
    email, iat: 1, exp: 4102444800, auth_time: 1,
    firebase: { sign_in_provider: "google.com", identities: { "google.com": [uid] } }
  })}.`;
}

function value(input) {
  if (typeof input === "number") return { integerValue: String(input) };
  if (typeof input === "boolean") return { booleanValue: input };
  if (input === null) return { nullValue: null };
  if (Array.isArray(input)) return { arrayValue: { values: input.map(value) } };
  if (typeof input === "object") return { mapValue: { fields: Object.fromEntries(Object.entries(input).map(([key, item]) => [key, value(item)])) } };
  return { stringValue: String(input) };
}

async function request(method, path, data, auth = "owner", mask = []) {
  const url = new URL(`${base}/${path}`);
  for (const field of mask) url.searchParams.append("updateMask.fieldPaths", field);
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth === "owner" ? auth : token(auth)}`;
  const res = await fetch(url, {
    method, headers, body: data ? JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([key, item]) => [key, value(item)])) }) : undefined
  });
  return { status: res.status, body: await res.json() };
}

async function seed(path, data) {
  const res = await request("PATCH", path, data);
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function create(path, data, auth) {
  const parts = path.split("/");
  const id = parts.pop();
  return request("POST", `${parts.join("/")}?documentId=${id}`, data, auth);
}

async function commit(writes, auth) {
  const res = await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents:commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token(auth)}` },
    body: JSON.stringify({ writes: writes.map(({ path, data }) => ({
      update: { name: `projects/${project}/databases/(default)/documents/${path}`, fields: Object.fromEntries(Object.entries(data).map(([key, item]) => [key, value(item)])) },
      updateMask: { fieldPaths: Object.keys(data) }
    })) })
  });
  return { status: res.status, body: await res.json() };
}

async function incrementCommit(trackId, uid) {
  const writes = [
    { path: `tracks/${trackId}`, data: {} },
    { path: `playStats/${uid}`, data: { lastTrackId: trackId } },
    { path: `playStats/${uid}/tracks/${trackId}`, data: { trackId } }
  ];
  const res = await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents:commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token(uid)}` },
    body: JSON.stringify({ writes: writes.map(({ path, data }) => ({
      update: { name: `projects/${project}/databases/(default)/documents/${path}`, fields: Object.fromEntries(Object.entries(data).map(([key, item]) => [key, value(item)])) },
      ...(Object.keys(data).length ? { updateMask: { fieldPaths: Object.keys(data) } } : {}),
      updateTransforms: [{ fieldPath: "playCount", increment: { integerValue: "1" } }]
    })) })
  });
  return { status: res.status, body: await res.json() };
}

function track(id, ownerId = "publisher") {
  return { id, ownerId, artistId: "artist-owner", title: "Track", playCount: 0 };
}

async function setup() {
  await seed("admins/admin", { enabled: true });
  await seed("artists/artist-owner", { id: "artist-owner", ownerId: "publisher", name: "Owner" });
  await seed("approvedPublishers/publisher", { uid: "publisher", email: "publisher@example.test" });
  await seed("tracks/public", track("public"));
  for (const path of ["tracks/owner-created", "tracks/stranger-created", "tracks/forged-owner", "artistRequests/request-owner", "artistRequests/spoof", "admins/stranger", "approvedPublishers/stranger", "playStats/listener/tracks/atomic", "playStats/listener", "playStats/transformer/tracks/transform", "playStats/transformer"]) await request("DELETE", path);
}

test("catalog requires authentication and owner data cannot be changed by strangers", async () => {
  assert.equal((await request("GET", "tracks/public", null, null)).status, 403);
  assert.equal((await request("GET", "tracks/public", null, "listener")).status, 200);
  assert.equal((await request("PATCH", "tracks/public", { title: "Hacked" }, "listener", ["title"])).status, 403);
  assert.equal((await request("PATCH", "tracks/public", { ownerId: "listener" }, "publisher", ["ownerId"])).status, 403);
  assert.equal((await request("PATCH", "tracks/public", { title: "Owner edit" }, "publisher", ["title"])).status, 200);
  assert.equal((await request("PATCH", "tracks/public", { audioFileName: "song.wav", coverFileName: "cover.png" }, "publisher", ["audioFileName", "coverFileName"])).status, 200);
  assert.equal((await request("PATCH", "tracks/public", { trackNumber: 2, duration: 125 }, "publisher", ["trackNumber", "duration"])).status, 200);
  assert.equal((await request("PATCH", "tracks/public", { trackNumber: 0 }, "publisher", ["trackNumber"])).status, 403);
  assert.equal((await request("PATCH", "tracks/public", { title: "Admin edit" }, "admin", ["title"])).status, 403);
  assert.equal((await request("PATCH", "artists/artist-owner", { name: "Hacked" }, "listener", ["name"])).status, 403);
  assert.equal((await request("PATCH", "artists/artist-owner", { name: "Owner edit" }, "publisher", ["name"])).status, 200);
  assert.equal((await request("PATCH", "artists/artist-owner", { photoFileName: "artist.png" }, "publisher", ["photoFileName"])).status, 200);
  assert.equal((await request("PATCH", "artists/artist-owner", { name: "Admin edit" }, "admin", ["name"])).status, 403);
  assert.equal((await request("PATCH", "artists/artist-owner", { ownerId: "stranger" }, "publisher", ["ownerId"])).status, 403);
});

test("admins can delete another creator's track but not edit it", async () => {
  await seed("tracks/admin-delete", track("admin-delete"));
  assert.equal((await request("PATCH", "tracks/admin-delete", { title: "Admin edit" }, "admin", ["title"])).status, 403);
  assert.equal((await request("DELETE", "tracks/admin-delete", null, "admin")).status, 200);
});

test("track creation requires an owned artist and publishing role", async () => {
  assert.equal((await create("tracks/owner-created", track("owner-created"), "publisher")).status, 200);
  assert.equal((await create("tracks/stranger-created", track("stranger-created", "stranger"), "stranger")).status, 403);
  assert.equal((await create("tracks/forged-owner", track("forged-owner", "publisher"), "stranger")).status, 403);
});

test("listeners cannot modify global play counts alone", async () => {
  await seed("tracks/count", track("count"));
  assert.equal((await request("PATCH", "tracks/count", { playCount: 1 }, "listener", ["playCount"])).status, 403);
  assert.equal((await request("PATCH", "tracks/count", { playCount: 20 }, "listener", ["playCount"])).status, 403);
  assert.equal((await request("PATCH", "tracks/count", { playCount: 2, title: "Hacked" }, "listener", ["playCount", "title"])).status, 403);
});

test("play counts update globally and per account atomically", async () => {
  await seed("tracks/atomic", track("atomic"));
  const global = { path: "tracks/atomic", data: { playCount: 1 } };
  const personal = { path: "playStats/listener/tracks/atomic", data: { trackId: "atomic", playCount: 1 } };
  const total = { path: "playStats/listener", data: { lastTrackId: "atomic", playCount: 1 } };
  assert.equal((await commit([global, personal], "listener")).status, 403);
  assert.equal((await commit([global, total], "listener")).status, 403);
  assert.equal((await commit([global, personal, total], "listener")).status, 200);
  assert.equal((await request("GET", "playStats/listener", null, "listener")).status, 200);
  assert.equal((await request("GET", "playStats/listener/tracks/atomic", null, "listener")).status, 200);
  assert.equal((await request("GET", "playStats/listener/tracks/atomic", null, "stranger")).status, 403);
  assert.equal((await request("GET", "playStats/listener", null, "stranger")).status, 403);
  assert.equal((await request("GET", "tracks/atomic", null, "listener")).body.fields.playCount.integerValue, "1");
});

test("standalone increment transforms cannot bypass the counter rules", async () => {
  await seed("tracks/transform", track("transform"));
  assert.equal((await incrementCommit("transform", "transformer")).status, 403);
});

test("admin and approval documents cannot be forged", async () => {
  assert.equal((await request("GET", "admins/admin", null, "admin")).status, 200);
  assert.equal((await create("admins/stranger", { enabled: true }, "stranger")).status, 403);
  assert.equal((await request("GET", "approvedPublishers/publisher", null, "publisher")).status, 200);
  assert.equal((await request("GET", "approvedPublishers/publisher", null, "stranger")).status, 403);
  assert.equal((await request("GET", "approvedPublishers", null, "publisher")).status, 403);
  assert.equal((await create("approvedPublishers/stranger", { uid: "stranger" }, "stranger")).status, 403);
});

test("profile avatars are private and writable only by their owner", async () => {
  const path = "userProfiles/avatar-user";
  await request("DELETE", path);
  const profile = { photoUrl: "data:image/png;base64,avatar", photoFileName: "avatar.png", updatedAt: 1 };
  assert.equal((await create(path, profile, "avatar-user")).status, 200);
  assert.equal((await request("GET", path, null, "avatar-user")).status, 200);
  assert.equal((await request("GET", path, null, "stranger")).status, 403);
  assert.equal((await request("PATCH", path, { photoFileName: "other.png" }, "stranger", ["photoFileName"])).status, 403);
  assert.equal((await request("PATCH", path, { photoUrl: "https://public.invalid/avatar" }, "avatar-user", ["photoUrl"])).status, 403);
});

test("library tracks, albums and playlists are private and writable only by their owner", async () => {
  const trackPath = "userLibraries/library-user/tracks/song";
  const albumPath = "userLibraries/library-user/albums/album";
  const playlistPath = "userLibraries/library-user/playlists/list";
  await request("DELETE", trackPath);
  await request("DELETE", playlistPath);
  assert.equal((await create(trackPath, { addedAt: 123 }, "library-user")).status, 200);
  assert.equal((await request("GET", trackPath, null, "library-user")).status, 200);
  assert.equal((await create(albumPath, { addedAt: 123 }, "library-user")).status, 200);
  assert.equal((await request("GET", albumPath, null, "library-user")).status, 200);
  assert.equal((await request("GET", albumPath, null, "stranger")).status, 403);
  assert.equal((await request("PATCH", albumPath, { addedAt: "invalid" }, "library-user", ["addedAt"])).status, 403);
  assert.equal((await request("GET", trackPath, null, "stranger")).status, 403);
  assert.equal((await request("PATCH", trackPath, { addedAt: 456 }, "stranger", ["addedAt"])).status, 403);
  assert.equal((await create(playlistPath, { name: "Road", trackIds: ["song"], updatedAt: 1 }, "library-user")).status, 200);
  assert.equal((await request("GET", playlistPath, null, "library-user")).status, 200);
  assert.equal((await request("GET", playlistPath, null, "stranger")).status, 403);
  assert.equal((await request("DELETE", playlistPath, null, "stranger")).status, 403);
  assert.equal((await request("PATCH", playlistPath, { name: "" }, "library-user", ["name"])).status, 403);
});

test("albums are public to signed-in users but only their creator can manage them", async () => {
  const path = "albums/creator-album";
  await request("DELETE", path);
  const album = { id: "creator-album", ownerId: "publisher", artistId: "artist-owner", name: "Debut", createdAt: 1, updatedAt: 1 };
  assert.equal((await create(path, album, "stranger")).status, 403);
  assert.equal((await create(path, album, "publisher")).status, 200);
  assert.equal((await request("GET", path, null, "listener")).status, 200);
  assert.equal((await request("GET", path, null, null)).status, 403);
  assert.equal((await request("PATCH", path, { name: "Edited" }, "stranger", ["name"])).status, 403);
  assert.equal((await request("PATCH", path, { name: "Edited" }, "publisher", ["name"])).status, 200);
  assert.equal((await request("DELETE", path, null, "stranger")).status, 403);
  assert.equal((await request("DELETE", path, null, "publisher")).status, 200);
});

test("album references belong to the album document and do not modify tracks", async () => {
  const albumPath = "albums/linked-album";
  const trackPath = "tracks/album-track";
  await request("DELETE", albumPath);
  await seed(trackPath, track("album-track"));
  const album = { id: "linked-album", ownerId: "publisher", artistId: "artist-owner", name: "Linked", createdAt: 1, updatedAt: 1 };
  await seed(albumPath, album);
  assert.equal((await request("PATCH", albumPath, { trackIds: ["album-track"], trackNumbers: { "album-track": 2 } }, "publisher", ["trackIds", "trackNumbers"])).status, 200);
  assert.equal((await request("PATCH", trackPath, { albumId: "linked-album", album: "Linked" }, "publisher", ["albumId", "album"])).status, 403);
  assert.equal((await request("PATCH", trackPath, { singleRelease: true }, "publisher", ["singleRelease"])).status, 200);
  assert.equal((await request("PATCH", trackPath, { singleRelease: "yes" }, "publisher", ["singleRelease"])).status, 403);
});

test("album and track data can be created independently by the creator", async () => {
  const albumPath = "albums/batch-album";
  const trackPath = "tracks/batch-album-track";
  await request("DELETE", albumPath);
  await seed(trackPath, track("batch-album-track"));
  const album = { id: "batch-album", ownerId: "publisher", artistId: "artist-owner", name: "Batch", trackIds: ["batch-album-track"], createdAt: 1, updatedAt: 1 };
  const result = await commit([{ path: albumPath, data: album }, { path: trackPath, data: { singleRelease: false } }], "publisher");
  assert.equal(result.status, 200);
});

test("artist requests are private and only admins can approve them", async () => {
  const requestData = { requesterUid: "publisher", requesterEmail: "publisher@example.test", name: "Artist", status: "pending" };
  assert.equal((await create("artistRequests/request-owner", requestData, "publisher")).status, 200);
  assert.equal((await request("GET", "artistRequests/request-owner", null, "stranger")).status, 403);
  assert.equal((await request("GET", "artistRequests/request-owner", null, "admin")).status, 200);
  assert.equal((await create("artistRequests/spoof", { ...requestData, requesterEmail: "other@example.test" }, "publisher")).status, 403);
  assert.equal((await request("PATCH", "artistRequests/request-owner", { status: "approved" }, "publisher", ["status"])).status, 403);
  assert.equal((await request("PATCH", "artistRequests/request-owner", { status: "approved" }, "admin", ["status"])).status, 200);
});

test("account owners can delete their own approved and rejected artist requests", async () => {
  for (const status of ["approved", "rejected"]) {
    const path = `artistRequests/delete-${status}`;
    await seed(path, { requesterUid: "publisher", requesterEmail: "publisher@example.test", name: "Artist", status });
    assert.equal((await request("DELETE", path, null, "stranger")).status, 403);
    assert.equal((await request("DELETE", path, null, "publisher")).status, 200);
  }
});

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await setup();
    for (const { name, fn } of tests) {
      try { await fn(); console.log(`PASS ${name}`); }
      catch (err) { console.error(`FAIL ${name}: ${err.stack || err}`); process.exitCode = 1; }
    }
  } catch (err) {
    console.error(err.stack || err);
    process.exitCode = 1;
  } finally { clearInterval(keepAlive); }
}

main();
