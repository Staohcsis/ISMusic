const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const source = fs.readFileSync(path.join(__dirname, "..", "js", "upload.js"), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function setup() {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        files: [], textContent: "",
        addEventListener: (type, fn) => listeners.set(type, fn),
        fire: type => listeners.get(type)?.({ target: elements.get(id) }),
        click() { this.clicked = true; }
      });
    }
    return elements.get(id);
  };
  const context = vm.createContext({
    document: { getElementById: get },
    Store: { state: { tracks: [] } },
    App: { hooks: { onInit: [] } },
    Utils: { fmtBytes: () => "100 MB" },
    ISMusicConfig: { maxAudioUploadBytes: 100 * 1024 * 1024, driveAccess: "public" },
    DRIVE_UPLOAD_WEBHOOK_URL: "https://example.test/upload"
  });
  context.window = context;
  vm.runInContext(source, context);
  return { plugin: context.EditAndStampPlugin, get };
}

test("audio picker exposes explicit extensions for iPhone instead of the media wildcard", () => {
  const input = html.match(/<input\b[^>]*\bid="tAudioFile"[^>]*>/)?.[0];
  assert.ok(input);
  assert.match(input, /type="file"/);
  assert.equal(input.match(/\baccept="([^"]+)"/)?.[1], ".wav,.m4a,.mp3");
  assert.match(input, /aria-describedby="[^"]*\baudioPickerHint\b/);
  assert.match(html, /id="audioPickerHint"[^>]*>[^<]*iPhone[^<]*ファイル[^<]*ブラウズ/);
  assert.match(html, /id="tCoverFile" accept="image\/\*"/);
});

test("WAV, M4A and MP3 remain selectable with empty or generic iPhone MIME types", () => {
  const { plugin } = setup();
  for (const [name, type, expected] of [
    ["track.WAV", "", "audio/wav"],
    ["track.m4a", "audio/x-m4a", "audio/mp4"],
    ["track.M4A", "application/octet-stream", "audio/mp4"],
    ["track.mp3", "audio/mpeg", "audio/mpeg"],
    ["track.MP3", "", "audio/mpeg"]
  ]) {
    const file = { name, type, size: 1 };
    assert.equal(plugin.validateAudioFile(file), "");
    assert.equal(plugin.audioMimeType(file), expected);
  }
});

test("the replacement button opens the same input and selection updates its status", () => {
  const { plugin, get } = setup();
  plugin.bindFilePreviews();
  get("btnChooseTrackAudio").fire("click");
  assert.equal(get("tAudioFile").clicked, true);
  get("tAudioFile").files = [{ name: "track.wav", type: "", size: 1 }];
  get("tAudioFile").fire("change");
  assert.match(get("tAudioSavedStatus").textContent, /track\.wav/);
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (err) { console.error(`FAIL ${name}`, err); process.exitCode = 1; }
  }
})();
