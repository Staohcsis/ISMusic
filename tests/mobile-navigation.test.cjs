const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const load = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  const elements = new Map(), bodyClasses = new Set(), timers = new Map();
  let timerId = 0;
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set(), attributes = new Map(), listeners = {};
      elements.set(id, { id, dataset: {}, textContent: "", classList: {
        add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name)
      }, setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key),
        removeAttribute: key => attributes.delete(key),
        querySelector: selector => element(`${id}:${selector}`), querySelectorAll: () => [],
        addEventListener: (type, callback) => { listeners[type] = callback; }, fire: type => listeners[type]?.(),
        focus() { this.focused = true; } });
    }
    return elements.get(id);
  }
  const nav = element("mobileNav"), buttons = ["home", "newReleases", "library", "search", "account"].map(view => {
    const button = element(view); button.dataset.view = view;
    button.querySelector("span").textContent = view;
    button.querySelector("use").setAttribute("href", `#icon-${view}`);
    return button;
  });
  nav.querySelectorAll = () => buttons;
  const context = vm.createContext({ document: { getElementById: element, querySelector: () => null, querySelectorAll: () => [], body: { classList: {
    add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name), contains: name => bodyClasses.has(name),
    toggle: (name, force) => force ? bodyClasses.add(name) : bodyClasses.delete(name)
  } } }, scrollTo() {}, setTimeout: callback => { timers.set(++timerId, callback); return timerId; }, clearTimeout: id => timers.delete(id), Utils: { fmtTime: value => String(value) } });
  context.window = context;
  vm.runInContext(load("js/app.js"), context);
  const app = vm.runInContext("App", context);
  app.mobileNavLayout = { matches: true };
  return { app, element, buttons, bodyClasses, timers, idle: () => { for (const callback of timers.values()) callback(); timers.clear(); } };
}

test("track cards and album rows open their menu on long press, not on movement or a short tap", () => {
  const a = setup(), opened = [];
  a.app.openTrackMenu = (event, card) => opened.push(card.dataset.trackId);
  const card = { dataset: { trackId: "track" }, closest: selector => selector === "[data-track-menu]" ? card : null };
  const event = { target: card, pointerId: 1, button: 0, clientX: 20, clientY: 30 };
  a.app.startTrackPress(event);
  a.app.endTrackPress(event);
  a.idle();
  assert.deepEqual(opened, []);
  a.app.startTrackPress(event);
  a.app.moveTrackPress({ ...event, clientX: 35 });
  a.idle();
  assert.deepEqual(opened, []);
  a.app.startTrackPress({ ...event, target: { closest: selector => selector === "button, input, select, textarea, a" ? {} : null } });
  a.idle();
  assert.deepEqual(opened, []);
  a.app.startTrackPress(event);
  a.idle();
  assert.deepEqual(opened, ["track"]);
  a.app.endTrackPress(event);
  assert.equal(a.app.suppressedTrackClick.card, card);
  a.app.cancelTrackPress();
});

test("mobile navigation collapses only after downward scroll and expands only at the top or by a tab", () => {
  const a = setup();
  a.app.currentTrackId = "track";
  a.app.syncMobileNav();
  assert.equal(a.bodyClasses.has("mobile-compact"), false);
  a.app.handleMobileScroll(60);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(70);
  a.app.handleMobileScroll(80);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(95);
  assert.equal(a.app.mobileCompact, true);
  assert.equal(a.element("mobileCurrentTab").inert, false);
  assert.equal(a.element("mobileSearchTab").inert, false);
  assert.equal(a.buttons.every(button => button.inert), true);
  assert.equal(a.element("miniNext").tabIndex, -1);
  a.app.handleMobileScroll(90);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(80);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(40);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(3);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(110);
  assert.equal(a.app.mobileCompact, true);
  a.app.setMobileCompact(false);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(115);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(130);
  assert.equal(a.app.mobileCompact, true);
  for (const top of [110, 125, 105, 120, 100, 115, 90, 110]) {
    a.app.handleMobileScroll(top);
    assert.equal(a.app.mobileCompact, true);
  }
  a.app.handleMobileScroll(10);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(2);
  assert.equal(a.app.mobileCompact, false);
  assert.equal(a.element("mobileCurrentTab").inert, true);
  assert.equal(a.buttons.every(button => !button.inert), true);
  assert.equal(a.element("miniNext").tabIndex, 0);
});

test("a tap takes priority over ongoing inertia, while new downward scroll after idle collapses again", () => {
  const a = setup();
  a.app.handleMobileScroll(100);
  assert.equal(a.app.mobileCompact, true);
  a.app.setMobileCompact(false, true);
  assert.equal(a.app.mobileTapScrollHold, true);
  a.app.endMobileScroll(true);
  assert.equal(a.app.mobileTapScrollHold, true);
  for (const top of [110, 125, 115, 130, 140]) a.app.handleMobileScroll(top);
  assert.equal(a.app.mobileCompact, false);
  a.idle();
  assert.equal(a.app.mobileTapScrollHold, false);
  a.app.handleMobileScroll(145);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(160);
  assert.equal(a.app.mobileCompact, true);
});

test("navigation resets page position without resetting compact state or mistaking it for a manual return to top", () => {
  const a = setup();
  a.app.renderLibraryContent = () => {};
  a.app.renderHome = () => {};
  a.app.schedulePlaybackTitles = () => {};
  a.app.handleMobileScroll(100);
  a.element("mainView").scrollTop = 100;
  a.app.navigate("library");
  assert.equal(a.element("mainView").scrollTop, 0);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(0);
  assert.equal(a.app.mobileCompact, true);
  a.app.handleMobileScroll(20);
  a.app.handleMobileScroll(0);
  assert.equal(a.app.mobileCompact, false);
});

test("compact controls follow the selected tab and reset when moving to desktop", () => {
  const a = setup();
  a.app.mobileNavView = "library";
  a.app.setMobileCompact(true);
  assert.equal(a.element("mobileCurrentTab").getAttribute("aria-label"), "library・ナビゲーションを展開");
  assert.equal(a.element("mobileCurrentTab:use").getAttribute("href"), "#icon-library");
  a.app.mobileNavLayout.matches = false;
  a.app.syncMobileNav();
  assert.equal(a.bodyClasses.has("mobile-compact"), false);
  assert.equal(a.app.mobileCompact, false);
  a.app.handleMobileScroll(200);
  assert.equal(a.app.mobileCompact, false);
});

test("search leaves the preceding tab on the left without replacing it with another search icon", () => {
  const a = setup();
  a.app.mobileNavView = "library";
  a.app.mobileNavPreviousView = "library";
  a.app.mobileNavView = "search";
  a.app.setMobileCompact(true);
  assert.equal(a.app.compactNavTarget(), "library");
  assert.equal(a.element("mobileCurrentTab:use").getAttribute("href"), "#icon-library");
  assert.equal(a.element("mobileCurrentTab").getAttribute("aria-label"), "library・ナビゲーションを展開");
  a.app.mobileNavView = "newReleases";
  a.app.mobileNavPreviousView = "newReleases";
  a.app.syncMobileNav();
  assert.equal(a.app.compactNavTarget(), "newReleases");
  assert.equal(a.element("mobileCurrentTab:use").getAttribute("href"), "#icon-newReleases");
});

test("the mini player is visible without selection and playback controls are disabled until a track exists", () => {
  const a = setup(), html = load("index.html");
  assert.match(html, /<div class="mini-player" id="miniPlayer"/);
  assert.match(html, /id="miniPlay" aria-label="再生" disabled/);
  assert.match(html, /id="miniNext" aria-label="次の曲" disabled/);
  a.app.syncMiniPlayer();
  assert.equal(a.element("miniPlay").disabled, true);
  assert.equal(a.element("miniNext").disabled, true);
  assert.match(a.element("miniPlayer").getAttribute("aria-label"), /未選択/);
  a.app.currentTrackId = "track";
  a.app.syncMiniPlayer();
  assert.equal(a.element("miniPlay").disabled, false);
  assert.equal(a.element("miniNext").disabled, false);
  assert.equal(a.element("miniPlayer").getAttribute("aria-label"), "再生中の曲を展開");
  a.app.currentTrackId = null;
  a.app.syncMiniPlayer();
  assert.equal(a.element("miniPlay").disabled, true);
});

test("the mobile layout supplies two compact controls, keeps a single mini player and animates only mobile UI", () => {
  const html = load("index.html"), css = load("css/app.css");
  assert.equal((html.match(/id="miniPlayer"/g) || []).length, 1);
  assert.equal((html.match(/id="miniNext"/g) || []).length, 1);
  assert.match(html, /id="mobileCurrentTab"[^>]+aria-label="ホーム・ナビゲーションを展開"/);
  assert.match(html, /id="mobileSearchTab"[^>]+aria-label="検索・ナビゲーションを展開"/);
  assert.match(css, /body\.mobile-compact \.mini-player:not\(\.hidden\) \{[^}]*left: 74px; right: 74px/);
  assert.match(css, /body\.mobile-compact \.mini-player #miniNext \{[^}]*width: 0; min-width: 0; min-height: 0; flex-basis: 0;[^}]*visibility: hidden/);
  assert.match(css, /body\.mobile-compact \.mini-player \.play-btn \{[^}]*margin-left: auto/);
  assert.match(css, /\.mini-player \.play-btn \{ width: 42px; height: 42px;/);
  assert.match(css, /\.mini-player \.play-btn \.icon \{ width: 28px; height: 28px; \}/);
  assert.match(css, /\.mini-player \.play-btn \{ background: transparent; color: var\(--text-main\); \}/);
  assert.match(css, /\.mini-player \.play-btn:hover:not\(:disabled\) \{ color: var\(--accent\); \}/);
  assert.match(css, /\.play-btn \.icon use\[href="#icon-play"\] \{ transform: translateX\(2px\); \}/);
  assert.match(css, /:root body\.mobile-compact \.mobile-nav \{[^}]*background: transparent/);
  assert.match(css, /:root \.track-card\[data-action\], :root \.artist-card\[data-action\] \{[^}]*border: 0; box-shadow: none; backdrop-filter: none;[^}]*padding: 0/);
  assert.match(css, /--floating-bg: rgba\(17, 17, 23, 0\.58\)/);
  assert.match(css, /--floating-bg: rgba\(255,255,255,0\.58\)/);
  assert.match(css, /--floating-bg: rgba\(255,255,255,0\.42\)/);
  assert.match(css, /--back-bg: rgba\(35,35,45,0\.4\)/);
  assert.match(css, /\.mini-player \{ transition: left 0\.3s ease, right 0\.3s ease, bottom 0\.3s ease/);
  assert.match(css, /body\.mobile-compact \.compact-nav-btn \{[^}]*transform: scale\(1\)/);
  assert.match(css, /body\.mobile-compact \.mobile-nav \.nav-btn \{[^}]*visibility: hidden;[^}]*visibility 0s 0\.12s/);
  assert.doesNotMatch(css.match(/body\.mobile-compact \.mobile-nav \.nav-btn \{[^}]+\}/)?.[0] || "", /position: absolute/);
  assert.match(css, /\.mobile-nav \{[^}]*grid-auto-flow: column; grid-auto-columns: 1fr/);
  assert.match(css, /body\.mobile-compact \.compact-nav-btn \{[^}]*opacity 0\.18s ease 0\.14s/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("desktop uses the same mini player at the bottom center of the content area and a full height sidebar", () => {
  const css = load("css/app.css");
  const desktop = css.match(/@media \(min-width: 1100\.01px\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(desktop, /\.sidebar \{ min-height: 0; overflow-y: auto; \}/);
  assert.match(desktop, /\.player-bar \{ display: none; \}/);
  assert.match(desktop, /\.mini-player:not\(\.hidden\) \{[^}]*left: calc\(var\(--sidebar-w\) \+ \(100% - var\(--sidebar-w\)\) \/ 2\); transform: translateX\(-50%\)/);
  assert.match(desktop, /width: min\(720px, calc\(100% - var\(--sidebar-w\) - 48px\)\)/);
  assert.match(desktop, /grid-template-columns: minmax\(0, 1fr\) 34px 42px 34px minmax\(0, 1fr\)/);
  assert.match(desktop, /\.mini-player \.mini-progress \{[^}]*pointer-events: none/);
  assert.match(desktop, /\.mini-player #miniRepeat \{[^}]*grid-column: 5;[^}]*border: 0; background: transparent/);
  assert.match(load("index.html"), /id="miniRepeat" aria-label="1回再生"/);
  assert.match(load("js/preferences.js"), /\["btnRepeat", "nowRepeat", "miniRepeat"\]/);
});

test("desktop progress is display-only, clamps values and resets without a duration", () => {
  const a = setup(), progress = a.element("miniProgress"), fill = a.element("miniProgressFill");
  fill.style = {};
  a.app.syncMiniProgress(25, 100);
  assert.equal(fill.style.width, "25%");
  assert.equal(progress.getAttribute("aria-valuenow"), "25");
  a.app.syncMiniProgress(200, 100);
  assert.equal(fill.style.width, "100%");
  a.app.syncMiniProgress(-10, 100);
  assert.equal(fill.style.width, "0%");
  a.app.syncMiniProgress(0, 0);
  assert.equal(progress.getAttribute("aria-valuetext"), "再生位置なし");
  const html = load("index.html");
  assert.match(html, /id="miniProgress" role="progressbar"[^>]+aria-valuemin="0" aria-valuemax="100"/);
  assert.match(html, /id="miniPrev" aria-label="前の曲"/);
  assert.match(html, /id="miniVol" min="0" max="1"/);
});

test("now playing volume places distinct low and high icons symmetrically around its range", () => {
  const html = load("index.html"), css = load("css/app.css");
  assert.match(html, /<symbol id="icon-volume-low"/);
  assert.match(html, /<div class="now-volume"><svg class="icon" aria-hidden="true"><use href="#icon-volume-low"><\/use><\/svg><input type="range" id="nowVol"[^>]+aria-label="音量"><svg class="icon" aria-hidden="true"><use href="#icon-volume"><\/use><\/svg><\/div>/);
  assert.match(css, /\.now-volume \{ display: grid; grid-template-columns: 18px minmax\(0, 1fr\) 18px; align-items: center; gap: 10px; \}/);
  assert.match(css, /\.now-volume input \{ width: 100%; min-width: 0; \}/);
});

test("only playback titles scroll when overflowing and restart when their text changes", () => {
  const a = setup(), mini = a.element("miniTitle"), miniWrap = a.element("miniTitleMarquee");
  const now = a.element("nowTitle"), nowWrap = a.element("nowTitleMarquee");
  const styles = new Map();
  mini.style = { setProperty: (key, value) => styles.set(key, value) };
  now.style = { setProperty() {} };
  miniWrap.clientWidth = 100; mini.scrollWidth = 200; mini.textContent = "A long title";
  nowWrap.clientWidth = 200; now.scrollWidth = 120; now.textContent = "Short title";
  a.app.syncPlaybackTitles();
  assert.equal(miniWrap.classList.contains("is-marquee"), true);
  assert.equal(styles.get("--marquee-distance"), "-108px");
  assert.equal(nowWrap.classList.contains("is-marquee"), false);
  mini.textContent = "Another long title";
  a.app.syncPlaybackTitles();
  assert.equal(miniWrap.classList.contains("is-marquee"), true);
  assert.equal(miniWrap.dataset.marqueeText, "Another long title");
  mini.scrollWidth = 95;
  a.app.syncPlaybackTitles();
  assert.equal(miniWrap.classList.contains("is-marquee"), false);
  mini.scrollWidth = 200; mini.textContent = "未選択";
  a.app.syncPlaybackTitles();
  assert.equal(miniWrap.classList.contains("is-marquee"), false);
  const html = load("index.html"), css = load("css/app.css");
  assert.match(html, /id="miniTitleMarquee"><strong id="miniTitle">/);
  assert.match(html, /id="nowTitleMarquee"><h2 id="nowTitle">/);
  assert.match(css, /\.title-marquee\.is-marquee > \* \{ animation: playback-title-scroll/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
