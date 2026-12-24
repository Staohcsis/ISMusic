const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "firebase-sync.js"), "utf8");
const config = fs.readFileSync(path.join(__dirname, "..", "js", "config.js"), "utf8");
const user = { uid: "google-user", displayName: "Google User", email: "user@example.test" };
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup({ mobile = true, protocol = "https:", popup, redirectResult } = {}) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = {};
      elements.set(id, {
        id, textContent: "", listeners, dataset: {},
        classList: {
          add: value => classes.add(value), remove: value => classes.delete(value),
          contains: value => classes.has(value), toggle: (value, force) => force ? classes.add(value) : classes.delete(value)
        },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        click: () => listeners.click?.(),
        querySelector: selector => get(`${id}-${selector}`),
        setAttribute() {},
        removeAttribute() {}
      });
    }
    return elements.get(id);
  };
  const calls = [], persistence = [];
  const auth = {
    currentUser: null,
    setPersistence: async value => { persistence.push(value); },
    signInWithPopup: async () => {
      calls.push("popup");
      return popup ? popup() : { user };
    },
    signInWithRedirect: async () => { calls.push("redirect"); },
    getRedirectResult: () => redirectResult ? redirectResult() : Promise.resolve({ user: null }),
    onAuthStateChanged: callback => { auth.observer = callback; }
  };
  const Store = { state: { currentUser: null, artists: [], tracks: [] }, setUser: value => { Store.state.currentUser = value; } };
  const App = { hooks: { onInit: [] }, init() {}, renderAll() {}, renderArtistSelect() {}, navigate: view => calls.push(view), setCatalogReady: ready => calls.push(["catalog-ready", ready]) };
  const Utils = { toast: message => calls.push(message), startTask() {}, finishTask() {}, withButtonLock: (btn, text, fn) => fn() };
  const window = { location: { protocol }, matchMedia: () => ({ matches: mobile }) };
  const firebase = {
    apps: [], initializeApp: () => ({}), app: () => ({}), auth: () => auth,
    firestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) })
  };
  firebase.auth.GoogleAuthProvider = class {};
  firebase.auth.Auth = { Persistence: { LOCAL: "local" } };
  window.firebase = firebase;
  const context = vm.createContext({ window, document: { getElementById: get }, Store, App, Utils, firebase, setTimeout, clearTimeout, console: { error() {}, warn() {} } });
  vm.runInContext(config, context);
  vm.runInContext(source, context);
  const plugin = window.FirebaseSyncPlugin;
  plugin.bindArtistSubmit = () => {};
  plugin.bindDeleteAccount = () => {};
  plugin.pullFromFirestore = async () => { calls.push("catalog"); };
  plugin.subscribeApprovalRequests = () => {};
  plugin.subscribeCatalog = () => {};
  plugin.subscribePersonalPlays = () => {};
  plugin.subscribePersonalLibrary = () => {};
  plugin.init();
  return { plugin, auth, Store, calls, persistence, get, config: vm.runInContext("ISMusicConfig", context) };
}

test("Google login uses popup by default on mobile and desktop without redirecting", async () => {
  for (const mobile of [true, false]) {
    const { plugin, calls, persistence, config } = setup({ mobile });
    assert.equal(config.authRedirectEnabled, false);
    assert.deepEqual(persistence, ["local"]);
    assert.equal((await plugin.signIn()).user, user);
    assert.deepEqual(calls, ["popup"]);
  }
});

test("catalog sync starts without waiting for admin lookup and failed sync stays restricted", async () => {
  const a = setup();
  let resolveAdmin;
  a.plugin.db = { collection: () => ({ doc: () => ({ get: () => new Promise(resolve => { resolveAdmin = resolve; }) }) }) };
  const pending = a.plugin.handleAuthState(user);
  await flush();
  assert.ok(a.calls.some(call => call === "catalog"));
  assert.ok(a.calls.some(call => Array.isArray(call) && call[0] === "catalog-ready" && call[1] === true));
  resolveAdmin({ exists: false });
  await pending;
  a.calls.length = 0;
  a.plugin.pullFromFirestore = async () => { throw new Error("offline"); };
  await a.plugin.refreshCatalog(user.uid);
  assert.deepEqual(a.calls.filter(call => Array.isArray(call) && call[0] === "catalog-ready"), [["catalog-ready", false]]);
});

test("blocked popup explains how to open the login without starting a redirect loop", async () => {
  const { plugin, calls, get } = setup({ popup: () => { throw { code: "auth/popup-blocked" }; } });
  await get("btnGateGoogleLogin").click();
  assert.deepEqual(calls, ["popup", plugin.authErrorMessage({ code: "auth/popup-blocked" })]);
  assert.match(get("loginAuthHint").textContent, /Safari.*Chrome/);
  assert.equal(get("loginGate").classList.contains("hidden"), false);
  calls.length = 0;
  await get("btnGateRedirectLogin").click();
  assert.deepEqual(calls, ["popup", plugin.authErrorMessage({ code: "auth/popup-blocked" })]);
});

test("popup login result opens the gate and a later auth event does not repeat sync", async () => {
  const { auth, Store, calls, get } = setup();
  await auth.observer(null);
  assert.equal(get("loginGate").classList.contains("hidden"), false);
  await get("btnGateGoogleLogin").click();
  await auth.observer(user);
  assert.equal(Store.state.currentUser.uid, user.uid);
  assert.equal(get("loginGate").classList.contains("hidden"), true);
  assert.equal(calls.filter(call => call === "catalog").length, 1);
  await auth.observer(null);
  assert.equal(get("loginGate").classList.contains("hidden"), false);
});

test("a redirect result arriving after signed-out state still opens the gate once", async () => {
  let resolve;
  const { auth, Store, calls, get } = setup({ redirectResult: () => new Promise(done => { resolve = done; }) });
  await auth.observer(null);
  await flush();
  resolve({ user });
  await flush();
  assert.equal(Store.state.currentUser.uid, user.uid);
  assert.equal(get("loginGate").classList.contains("hidden"), true);
  await auth.observer(user);
  assert.equal(calls.filter(call => call === "catalog").length, 1);
});

test("an initial null event cannot reopen the gate when Firebase already has a current user", async () => {
  const { auth, Store, get } = setup();
  auth.currentUser = user;
  await auth.observer(null);
  assert.equal(Store.state.currentUser.uid, user.uid);
  assert.equal(get("loginGate").classList.contains("hidden"), true);
  auth.currentUser = null;
  await auth.observer(null);
  assert.equal(get("loginGate").classList.contains("hidden"), false);
});

test("empty redirect results do not clear an authenticated state and redirect errors are visible", async () => {
  const first = setup({ redirectResult: () => Promise.resolve({ user: null }) });
  await first.auth.observer(user);
  await flush();
  assert.equal(first.get("loginGate").classList.contains("hidden"), true);
  const second = setup({ redirectResult: () => Promise.reject({ code: "auth/unauthorized-domain" }) });
  await second.auth.observer(null);
  await flush();
  assert.match(second.get("loginAuthHint").textContent, /許可されていません/);
  assert.equal(second.get("loginGate").classList.contains("hidden"), false);
});

test("redirect remains available only when explicitly configured for a supported origin", async () => {
  const { plugin, calls, config, get } = setup({ popup: () => { throw { code: "auth/popup-blocked" }; } });
  config.authRedirectEnabled = true;
  await plugin.signIn();
  await get("btnGateRedirectLogin").click();
  assert.deepEqual(calls, ["popup", "redirect", "redirect"]);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
