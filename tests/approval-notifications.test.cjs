const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  const elements = new Map(), calls = [];
  const get = id => {
    if (!elements.has(id)) {
      const classes = new Set(), attributes = new Map();
      elements.set(id, {
        id, textContent: "", dataset: {}, title: "",
        classList: {
          add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
          toggle: (name, force) => force ? classes.add(name) : classes.delete(name)
        },
        setAttribute: (name, value) => attributes.set(name, value),
        getAttribute: name => attributes.get(name),
        removeAttribute: name => attributes.delete(name),
        querySelector: selector => {
          if (selector === "[data-approval-count]") return get(`${id}-count`);
          if (selector === "[data-approval-label]") return get(`${id}-label`);
          return get(`${id}-${selector}`);
        }
      });
    }
    return elements.get(id);
  };
  ["navApprovals", "btnHeaderApprovals", "approvalNotificationStatus", "view-approvals"].forEach(id => get(id).classList.add("hidden"));
  const Store = { state: { currentUser: null, artists: [] } };
  const App = { hooks: { onInit: [] }, init() {}, renderArtistSelect() {} };
  const context = vm.createContext({
    document: { getElementById: get }, Store, App, console,
    Utils: { toast: message => calls.push(message), esc: value => String(value ?? "") }
  });
  context.window = context;
  vm.runInContext(source("js/firebase-sync.js"), context);
  const authz = context.AuthzPlugin, plugin = context.FirebaseSyncPlugin;
  let listener, unsubscribe = 0;
  plugin.db = { collection: name => {
    calls.push(name);
    return { where: (field, op, value) => {
      calls.push([field, op, value]);
      return { onSnapshot: callback => {
        listener = callback;
        return () => { unsubscribe++; };
      } };
    } };
  } };
  return { authz, plugin, Store, get, calls, emit: docs => listener({ docs: docs.map(id => ({ id, data: () => ({ name: id }) })) }), unsubscribed: () => unsubscribe };
}

function assertCount(a, count, visible = true) {
  for (const id of ["navApprovals", "btnHeaderApprovals"]) {
    const button = a.get(id);
    assert.equal(button.classList.contains("hidden"), !visible);
    assert.equal(button.querySelector("[data-approval-count]").textContent, String(count));
    assert.equal(button.getAttribute("aria-label"), count ? `承認待ちの申請: ${count}件` : "承認待ちの申請はありません");
    assert.equal(button.title, button.getAttribute("aria-label"));
    assert.equal(button.dataset.pending, String(count > 0));
  }
  assert.equal(a.get("headerActions").classList.contains("admin-actions"), visible);
  assert.equal(a.get("approvalNotificationStatus").classList.contains("hidden"), !visible);
  assert.equal(a.get("approvalNotificationStatus").textContent, visible ? (count ? `承認待ちの申請: ${count}件` : "承認待ちの申請はありません") : "");
}

test("approval notifications are hidden for signed-out users and non-admins", () => {
  const a = setup();
  a.authz.applyRoleUI();
  assertCount(a, 0, false);
  a.Store.state.currentUser = { uid: "listener" };
  a.authz.requests = [{ id: "stale" }];
  a.authz.applyRoleUI();
  assertCount(a, 0, false);
  a.plugin.subscribeApprovalRequests();
  assert.deepEqual(a.calls, []);
  assert.equal(a.authz.requests.length, 0);
});

test("admin notifications show zero and update live in both layouts", () => {
  const a = setup();
  a.Store.state.currentUser = { uid: "admin" };
  a.authz.isAdminUser = true;
  a.authz.applyRoleUI();
  assertCount(a, 0);
  a.plugin.subscribeApprovalRequests();
  assert.deepEqual(a.calls, ["artistRequests", ["status", "==", "pending"]]);
  a.emit(["first", "second"]);
  assertCount(a, 2);
  a.emit(["first"]);
  assertCount(a, 1);
  a.emit([]);
  assertCount(a, 0);
  a.plugin.unsubscribeCatalog();
  assert.equal(a.unsubscribed(), 1);
  assert.equal(a.authz.requests.length, 0);
  assertCount(a, 0);
});

test("old snapshots and subscriptions cannot show requests after role or account changes", () => {
  const a = setup();
  a.Store.state.currentUser = { uid: "first" };
  a.authz.isAdminUser = true;
  a.plugin.subscribeApprovalRequests();
  a.emit(["first"]);
  assertCount(a, 1);
  a.Store.state.currentUser = { uid: "second" };
  a.emit(["stale"]);
  assertCount(a, 1);
  a.authz.isAdminUser = false;
  a.authz.applyRoleUI();
  assertCount(a, 0, false);
  a.plugin.subscribeApprovalRequests();
  assert.equal(a.unsubscribed(), 1);
  assert.equal(a.authz.requests.length, 0);
  assertCount(a, 0, false);
});

test("approval notification controls are below account on desktop and in the mobile header", () => {
  const html = source("index.html"), css = source("css/app.css");
  assert.ok(html.indexOf('data-view="account"') < html.indexOf('id="navApprovals"'));
  assert.match(html, /id="headerActions"[\s\S]*?id="btnHeaderApprovals"[\s\S]*?id="btnMobileLogout"/);
  assert.match(html, /id="approvalNotificationStatus" role="status" aria-live="polite"/);
  assert.match(css, /\.header-approvals-label \{ display: block; \}/);
  assert.match(css, /\.header-actions\.admin-actions \.header-account > span:first-child \{ display: none; \}/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
