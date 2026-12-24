const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function storage() {
  const values = new Map(), writes = [];
  return {
    values, writes,
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => { values.set(key, value); writes.push([key, value]); },
    removeItem: key => values.delete(key)
  };
}

function setup(localStorage = storage()) {
  const elements = new Map(), listeners = new Map();
  function get(id) {
    if (!elements.has(id)) {
      const classes = new Set(), events = new Map();
      elements.set(id, {
        id, value: ["volBar", "nowVol", "miniVol"].includes(id) ? "0.8" : "", dataset: {}, style: {},
        classList: {
          add: name => classes.add(name), remove: name => classes.delete(name),
          contains: name => classes.has(name),
          toggle: (name, force) => force === undefined ? (classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true)) : (force ? (classes.add(name), true) : (classes.delete(name), false))
        },
        setAttribute() {}, removeAttribute() {}, querySelector: selector => get(`${id}-${selector}`),
        addEventListener: (name, fn) => events.set(name, fn),
        fire: (name, event = {}) => events.get(name)?.({ target: elements.get(id), ...event })
      });
    }
    return elements.get(id);
  }
  let audioVolume = 1;
  get("audioEl").volume = 1;
  Object.defineProperty(get("audioEl"), "volume", {
    get: () => audioVolume,
    set: value => { if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(); audioVolume = value; }
  });
  const Store = { state: { currentUser: null, tracks: [] }, load() {} };
  const Utils = { fmtBytes: () => "100 MB" };
  const StorageEngine = { init: async () => {} };
  const warnings = [];
  const context = vm.createContext({
    document: {
      getElementById: get, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: (name, fn) => listeners.set(name, fn),
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } }
    },
    localStorage, Store, Utils, StorageEngine, navigator: {},
    ISMusicConfig: { mobileLayoutQuery: "", appVersion: "1" },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    console: { warn: (...args) => warnings.push(args) }
  });
  context.window = context;
  vm.runInContext(load("app.js"), context);
  vm.runInContext(load("preferences.js"), context);
  const app = vm.runInContext("App", context);
  app.renderAll = () => {};
  return { app, prefs: context.Preferences, get, localStorage, warnings };
}

test("default volume is 80% and restored in both controls on startup", async () => {
  const localStorage = storage();
  let a = setup(localStorage);
  await a.app.init();
  assert.equal(a.get("audioEl").volume, 0.8);
  assert.equal(a.get("volBar").value, 0.8);
  assert.equal(a.get("nowVol").value, 0.8);
  assert.equal(a.get("miniVol").value, 0.8);
  a.get("volBar").value = "0.37";
  a.get("volBar").fire("input");
  assert.equal(a.get("nowVol").value, 0.37);
  assert.equal(a.get("miniVol").value, 0.37);
  assert.equal(localStorage.getItem("ismusic_volume"), "0.37");
  a = setup(localStorage);
  await a.app.init();
  assert.equal(a.get("audioEl").volume, 0.37);
  assert.equal(a.get("volBar").value, 0.37);
  assert.equal(a.get("nowVol").value, 0.37);
});

test("mobile volume saves zero immediately and survives reloads and account changes", async () => {
  const localStorage = storage();
  let a = setup(localStorage);
  await a.app.init();
  a.prefs.loadUser("first");
  a.get("nowVol").value = "0";
  a.get("nowVol").fire("input");
  assert.equal(a.get("audioEl").volume, 0);
  assert.equal(a.get("volBar").value, 0);
  assert.equal(localStorage.getItem("ismusic_volume"), "0");
  assert.equal(localStorage.getItem("ismusic_volume_first"), null);
  a.prefs.loadUser("second");
  assert.equal(a.prefs.volume, 0);
  a.prefs.clearProfile("second");
  assert.equal(localStorage.getItem("ismusic_volume"), "0");
  a = setup(localStorage);
  await a.app.init();
  assert.equal(a.get("audioEl").volume, 0);
  assert.equal(a.get("volBar").value, 0);
  assert.equal(a.get("nowVol").value, 0);
});

test("native volume changes sync controls and persist, without repeated writes", async () => {
  const a = setup();
  await a.app.init();
  a.get("audioEl").volume = 1;
  a.get("audioEl").fire("volumechange");
  a.get("audioEl").fire("volumechange");
  assert.equal(a.get("volBar").value, 1);
  assert.equal(a.get("nowVol").value, 1);
  assert.deepEqual(a.localStorage.writes, [["ismusic_volume", "1"]]);
  a.get("volBar").value = "0.25";
  a.get("volBar").fire("input");
  a.get("audioEl").fire("volumechange");
  assert.deepEqual(a.localStorage.writes, [["ismusic_volume", "1"], ["ismusic_volume", "0.25"]]);
  for (const value of [-1, 2, NaN]) a.app.setVolume(value);
  assert.equal(a.get("audioEl").volume, 0.25);
  assert.equal(a.localStorage.writes.length, 2);
});

test("desktop mini volume updates the shared audio and other volume controls", async () => {
  const a = setup();
  await a.app.init();
  a.get("miniVol").value = "0.42";
  a.get("miniVol").fire("input");
  assert.equal(a.get("audioEl").volume, 0.42);
  assert.equal(a.get("volBar").value, 0.42);
  assert.equal(a.get("nowVol").value, 0.42);
  assert.equal(a.localStorage.getItem("ismusic_volume"), "0.42");
});

test("invalid stored volumes fall back to 80% and storage failures do not block playback controls", async () => {
  for (const value of ["", "invalid", "-0.1", "1.1", "Infinity"]) {
    const localStorage = storage();
    localStorage.setItem("ismusic_volume", value);
    const a = setup(localStorage);
    await a.app.init();
    assert.equal(a.get("audioEl").volume, 0.8);
  }
  const a = setup({ getItem() { throw new Error("read blocked"); }, setItem() { throw new Error("write blocked"); } });
  await a.app.init();
  a.app.setVolume(0.5);
  assert.equal(a.get("audioEl").volume, 0.5);
  assert.equal(a.get("nowVol").value, 0.5);
  assert.equal(a.warnings.filter(([message]) => message === "volume preference load failed" || message === "volume preference save failed").length, 2);
  assert.equal(a.warnings.filter(([message]) => message === "lyrics preference load failed").length, 1);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
