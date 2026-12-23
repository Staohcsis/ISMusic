const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup(data = {}, options = {}) {
  const actions = [], alerts = [];
  const btn = { addEventListener: (type, fn) => { btn[type] = fn; }, click: () => btn.clickHandler?.() };
  const user = { uid: "owner", reauthenticateWithPopup: async () => actions.push("reauth"), getIdToken: async () => { actions.push("token"); return "token"; },
    delete: async () => {
      actions.push("delete");
      if (options.deleteError) throw options.deleteError;
      if (options.clearAuth) auth.currentUser = null;
    } };
  const auth = { currentUser: user, signOut: async () => actions.push("signout") };
  const ref = (name, id) => ({ path: `${name}/${id}`, collection: nested => collection(`${name}/${id}/${nested}`) });
  const collection = name => ({
    where: () => ({ get: async () => ({ docs: (data[name] || []).map(item => ({ ref: ref(name, item.id), data: () => item })) }) }),
    doc: id => ref(name, id),
    get: async () => ({ docs: (data[name] || []).map(item => ({ ref: ref(name, item.id), data: () => item })) })
  });
  const db = { collection, batch: () => {
    const paths = [];
    return { delete: value => paths.push(value.path), commit: async () => actions.push(["commit", paths]) };
  } };
  const Store = { state: { currentUser: user, artists: [{ ownerId: "owner" }, { ownerId: "other" }], tracks: [{ ownerId: "owner" }], albums: [{ ownerId: "owner" }, { ownerId: "other" }] },
    clearPersonal: uid => actions.push(["clear", uid]), save: () => actions.push("save") };
  const Utils = { confirmDanger: () => true, withButtonLock: (button, text, fn) => fn(), toast: message => actions.push(["toast", message]),
    fetchJson: async (url, opts) => {
      actions.push(["drive", JSON.parse(opts.body).action]);
      if (options.driveError) throw options.driveError;
      return { ok: true };
    } };
  const context = vm.createContext({ document: { getElementById: () => btn }, location: { origin: "https://example.test", protocol: "https:" }, App: { hooks: { onInit: [] }, init() {} }, Store, Utils, alert: message => alerts.push(message), console: { error() {}, warn() {} } });
  context.window = context;
  vm.runInContext(load("config.js"), context);
  context.firebase = { apps: [], initializeApp: () => ({}), auth: () => auth, firestore: () => db };
  context.firebase.auth.GoogleAuthProvider = class {};
  vm.runInContext(load("firebase-sync.js"), context);
  const plugin = context.FirebaseSyncPlugin;
  plugin.auth = auth;
  plugin.db = db;
  plugin.bindDeleteAccount();
  return { actions, alerts, Store, auth, click: () => btn.click() };
}

test("listener deletion skips Drive and clears personal data using the explicit UID", async () => {
  const a = setup({}, { clearAuth: true });
  await a.click();
  assert.equal(a.actions.some(item => Array.isArray(item) && item[0] === "drive"), false);
  assert.deepEqual(a.actions.find(item => Array.isArray(item) && item[0] === "clear"), ["clear", "owner"]);
  assert.equal(a.actions.includes("delete"), true);
  assert.equal(a.actions.includes("signout"), false);
  assert.equal(a.Store.state.albums.length, 1);
  assert.match(a.alerts[0], /削除しました/);
});

test("creator deletion includes approved requests and calls Drive before Firestore and auth deletion", async () => {
  const a = setup({ artists: [{ id: "artist" }], artistRequests: [{ id: "approved", status: "approved" }], albums: [{ id: "album" }] });
  await a.click();
  const drive = a.actions.findIndex(item => Array.isArray(item) && item[0] === "drive");
  const commit = a.actions.findIndex(item => Array.isArray(item) && item[0] === "commit");
  assert.deepEqual(a.actions[drive], ["drive", "deleteUserDriveFolder"]);
  assert.equal(a.actions[commit][1].includes("artistRequests/approved"), true);
  assert.equal(a.actions[commit][1].includes("albums/album"), true);
  assert.equal(drive < commit && commit < a.actions.indexOf("delete"), true);
});

test("Drive failure prevents account deletion and reports the service error", async () => {
  const a = setup({ artists: [{ id: "artist" }] }, { driveError: new Error("Drive unavailable") });
  await a.click();
  assert.equal(a.actions.includes("delete"), false);
  assert.equal(a.actions.some(item => Array.isArray(item) && item[0] === "commit"), false);
  assert.match(a.alerts[0], /Driveのデータを削除できませんでした.*Drive unavailable/);
});

test("auth deletion failure keeps personal data and explains reauthentication", async () => {
  const a = setup({}, { deleteError: { code: "auth/requires-recent-login" } });
  await a.click();
  assert.equal(a.actions.some(item => Array.isArray(item) && item[0] === "clear"), false);
  assert.equal(a.actions.includes("signout"), false);
  assert.match(a.alerts[0], /再認証が必要です/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
