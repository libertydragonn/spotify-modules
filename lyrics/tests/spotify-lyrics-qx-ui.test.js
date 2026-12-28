// Zero-dependency tests for lyrics/scripts/spotify-lyrics-qx-ui.js and lyrics/spotify-lyrics.boxjs.json.
// Run with: node lyrics/tests/spotify-lyrics-qx-ui.test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const UI_SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spotify-lyrics-qx-ui.js"), "utf8");
const LYRICS_SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spotify-lyrics.js"), "utf8");
const BOXJS = JSON.parse(fs.readFileSync(path.join(ROOT, "spotify-lyrics.boxjs.json"), "utf8"));

function runUi({
  url = "http://127.0.0.1:9999/spotify-lyrics/",
  pathOverride,
  method = "GET",
  headers = { Host: "127.0.0.1:9999" },
  body = "",
  store = {},
  nowMs = 1_700_000_000_000,
  crypto,
} = {}) {
  let result;
  const req = { url, method, headers, body };
  if (pathOverride !== undefined) req.path = pathOverride;
  const sandbox = {
    $request: req,
    $prefs: {
      valueForKey: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : undefined),
      setValueForKey: (v, k) => {
        store[k] = String(v);
        return true;
      },
    },
    $done: (resp) => {
      result = resp;
    },
    console: { log: () => {} },
    Date: Object.assign(function () { return new Date(nowMs); }, { now: () => nowMs }),
    Math,
    JSON,
    String,
    Number,
    Object,
    Array,
    Uint8Array,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
  };
  if (crypto !== undefined) sandbox.crypto = crypto;
  vm.runInNewContext(UI_SCRIPT, sandbox, { filename: "spotify-lyrics-qx-ui.js" });
  assert.ok(result, "$done must be called");
  return result;
}

function extractCsrf(html) {
  const m = /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(m, "CSRF hidden field must be present");
  return m[1];
}

function formEncode(obj) {
  return Object.entries(obj)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}

test("GET /spotify-lyrics/ renders secure HTML with status counts and masked secrets only", () => {
  const now = 1_700_000_000_000;
  const store = {
    spotify_lyrics_gemini_key: "AIzaSUPERSECRETKEY12345",
    spotify_lyrics_vercel_key: "vck_SHORT",
    spotify_lyrics_cache_v1: JSON.stringify({ a: {}, b: {} }),
    spotify_lyrics_ai_state_v1: JSON.stringify({
      cooldowns: { "gemini:gemini-helium": now + 45000, "expired:model": now - 1000 },
    }),
    spotify_lyrics_ai_latency_v1: JSON.stringify({
      schema: 1,
      providers: { "grok:grok-4.3": { samples: [4000] } },
    }),
  };
  const r = runUi({ store, nowMs: now });
  assert.strictEqual(r.status, "HTTP/1.1 200 OK");
  assert.strictEqual(r.headers["Cache-Control"], "no-store");
  assert.strictEqual(r.headers["X-Frame-Options"], "DENY");
  assert.strictEqual(r.headers["X-Content-Type-Options"], "nosniff");
  assert.ok(r.headers["Content-Security-Policy"].includes("default-src 'none'"));
  assert.ok(!r.body.includes("<script"), "UI must not contain inline scripts");
  assert.ok(!r.body.includes("AIzaSUPERSECRETKEY12345"), "raw Gemini key must never be echoed");
  assert.ok(!r.body.includes("vck_SHORT"), "raw Vercel key must never be echoed");
  assert.ok(r.body.includes("AIza…2345"), "long key should show masked prefix/suffix");
  assert.ok(r.body.includes("已設定（9 字元）"), "short key should show length only");
  assert.ok(r.body.includes("翻譯快取：<strong>2</strong>"), "should count cache entries");
  assert.ok(r.body.includes("冷卻中供應商：<strong>1</strong>"), "should count active cooldowns only");
  assert.ok(r.body.includes("gemini:gemini-helium（45s）"));
  assert.ok(!r.body.includes("expired:model"));
  assert.ok(r.body.includes("延遲歷史紀錄：<strong>1</strong>"));
  assert.strictEqual(store.spotify_lyrics_qx_ui_token.length, 64);
});

test("rejects non-localhost Host, cross-origin Origin, and invalid or missing CSRF tokens", () => {
  const store = { spotify_lyrics_vercel_key: "vck_KEEPME" };
  const badHost = runUi({ store, headers: { Host: "evil.example.com" } });
  assert.strictEqual(badHost.status, "HTTP/1.1 403 Forbidden");

  const getOk = runUi({ store, headers: { Host: "quantumult-x:9999" } });
  assert.strictEqual(getOk.status, "HTTP/1.1 200 OK");
  const csrf = extractCsrf(getOk.body);

  const badOrigin = runUi({
    store,
    method: "POST",
    url: "http://127.0.0.1:9999/spotify-lyrics/save",
    headers: { Host: "127.0.0.1:9999", Origin: "https://attacker.example" },
    body: formEncode({ csrf, lang: "en", mode: "native", vercelKey: "vck_EVIL" }),
  });
  assert.strictEqual(badOrigin.status, "HTTP/1.1 403 Forbidden");
  assert.strictEqual(store.spotify_lyrics_vercel_key, "vck_KEEPME");

  const badCsrf = runUi({
    store,
    method: "POST",
    url: "http://127.0.0.1:9999/spotify-lyrics/save",
    headers: { Host: "127.0.0.1:9999", Origin: "http://127.0.0.1:9999" },
    body: formEncode({ csrf: "wrong-token", lang: "en", mode: "native", vercelKey: "vck_EVIL" }),
  });
  assert.strictEqual(badCsrf.status, "HTTP/1.1 403 Forbidden");
  assert.strictEqual(store.spotify_lyrics_vercel_key, "vck_KEEPME");

  const missingCsrf = runUi({
    store,
    method: "POST",
    url: "http://127.0.0.1:9999/spotify-lyrics/clear-cache",
    headers: { Host: "127.0.0.1:9999" },
    body: "",
  });
  assert.strictEqual(missingCsrf.status, "HTTP/1.1 403 Forbidden");
});

test("POST /save updates settings, preserves blank keys, clears checked keys, and clears cache when disabled", () => {
  const store = {
    spotify_lyrics_gemini_key: "AIzaOLDKEY123456",
    spotify_lyrics_grok_key: "xai-OLDKEY123456",
    spotify_lyrics_cache_v1: JSON.stringify({ k1: {}, k2: {} }),
  };
  const csrf = extractCsrf(runUi({ store }).body);

  const saveRes = runUi({
    store,
    method: "POST",
    url: "http://127.0.0.1:9999/spotify-lyrics/save",
    pathOverride: "/spotify-lyrics/save",
    headers: { Host: "127.0.0.1:9999", Origin: "http://127.0.0.1:9999" },
    body: formEncode({
      csrf,
      lang: "ja",
      mode: "native",
      showModel: "1",
      // cache omitted -> false (clears spotify_lyrics_cache_v1)
      strictModel: "1",
      aiOrder: "vercel,grok",
      useGemini: "1",
      geminiKey: "", // blank keeps existing key
      useGrok: "1",
      clear_grokKey: "1", // checked clears key
      grokKey: "xai-IGNORED_WHEN_CLEARED",
      useVercel: "1",
      vercelKey: "vck_NEWKEY987654",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      // useOpenrouter omitted -> false
    }),
  });
  assert.strictEqual(saveRes.status, "HTTP/1.1 200 OK");
  assert.ok(saveRes.body.includes("已儲存設定"));
  assert.ok(!saveRes.body.includes("vck_NEWKEY987654"));
  assert.strictEqual(store.spotify_lyrics_lang, "ja");
  assert.strictEqual(store.spotify_lyrics_mode, "native");
  assert.strictEqual(store.spotify_lyrics_show_model, "true");
  assert.strictEqual(store.spotify_lyrics_cache, "false");
  assert.strictEqual(store.spotify_lyrics_cache_v1, "");
  assert.strictEqual(store.spotify_lyrics_strict_model, "true");
  assert.strictEqual(store.spotify_lyrics_ai_order, "vercel,grok");
  assert.strictEqual(store.spotify_lyrics_gemini_key, "AIzaOLDKEY123456");
  assert.strictEqual(store.spotify_lyrics_grok_key, "");
  assert.strictEqual(store.spotify_lyrics_vercel_key, "vck_NEWKEY987654");
  assert.strictEqual(store.spotify_lyrics_vercel_model, "deepseek/deepseek-v4.1-flash-1214");
  assert.strictEqual(store.spotify_lyrics_use_openrouter, "false");
});

test("POST /clear-cache, POST /reset-ai, and unknown route behave correctly", () => {
  const store = {
    spotify_lyrics_cache_v1: JSON.stringify({ s1: {}, s2: {}, s3: {} }),
    spotify_lyrics_ai_state_v1: JSON.stringify({ cooldowns: { "grok:grok-4.3": 9999999999999 } }),
    spotify_lyrics_ai_latency_v1: JSON.stringify({ schema: 1, providers: { "grok:grok-4.3": { samples: [3000] } } }),
  };
  const csrf = extractCsrf(runUi({ store }).body);

  const clr = runUi({
    store,
    method: "POST",
    url: "http://localhost:9999/spotify-lyrics/clear-cache",
    headers: { Host: "localhost:9999" },
    body: formEncode({ csrf }),
  });
  assert.strictEqual(clr.status, "HTTP/1.1 200 OK");
  assert.ok(clr.body.includes("已清除 3 筆歌詞快取"));
  assert.strictEqual(store.spotify_lyrics_cache_v1, "");
  assert.ok(store.spotify_lyrics_ai_state_v1, "clear-cache must preserve AI state");

  const rst = runUi({
    store,
    method: "POST",
    url: "http://localhost:9999/spotify-lyrics/reset-ai",
    headers: { Host: "localhost:9999" },
    body: formEncode({ csrf }),
  });
  assert.strictEqual(rst.status, "HTTP/1.1 200 OK");
  assert.ok(rst.body.includes("已重置 AI 冷卻狀態與延遲歷史"));
  assert.strictEqual(store.spotify_lyrics_ai_state_v1, "");
  assert.strictEqual(store.spotify_lyrics_ai_latency_v1, "");

  const notFound = runUi({
    store,
    url: "http://127.0.0.1:9999/spotify-lyrics/unknown",
    headers: { Host: "127.0.0.1:9999" },
  });
  assert.strictEqual(notFound.status, "HTTP/1.1 404 Not Found");
});

test("spotify-lyrics.boxjs.json is valid, self-hosted, and matches spotify-lyrics.js keys", () => {
  assert.strictEqual(BOXJS.repo, "https://github.com/libertydragonn/spotify-modules");
  assert.match(
    BOXJS.icon,
    /^https:\/\/raw\.githubusercontent\.com\/libertydragonn\/spotify-modules\/[0-9a-f]{40}\/icons\/spotify\.png$/,
  );
  assert.ok(Array.isArray(BOXJS.apps) && BOXJS.apps.length === 1);
  const app = BOXJS.apps[0];
  assert.strictEqual(app.id, "spotify_lyrics");
  assert.ok(Array.isArray(app.keys) && Array.isArray(app.settings));
  assert.strictEqual(app.keys.length, app.settings.length);

  for (const s of app.settings) {
    assert.ok(app.keys.includes(s.id), "setting id missing from app.keys: " + s.id);
    assert.ok(
      LYRICS_SCRIPT.includes('"' + s.id + '"') ||
        (s.id === "spotify_lyrics_clear_cache" && LYRICS_SCRIPT.includes("CLEAR_CACHE_STORE_KEY")) ||
        (s.id === "spotify_lyrics_reset_ai" && LYRICS_SCRIPT.includes("RESET_AI_STORE_KEY")),
      "BoxJs key not found in spotify-lyrics.js: " + s.id,
    );
  }
});

test("generates 256-bit CSRF token via crypto.getRandomValues when available, upgrades short legacy tokens, and falls back without crypto", () => {
  let calls = 0;
  const mockCrypto = {
    getRandomValues(arr) {
      calls++;
      for (let i = 0; i < arr.length; i++) arr[i] = i;
      return arr;
    },
  };
  const expectedHex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

  const store = {};
  const r1 = runUi({ store, crypto: mockCrypto });
  assert.strictEqual(r1.status, "HTTP/1.1 200 OK");
  assert.strictEqual(calls, 1, "getRandomValues must be called once when generating a token");
  assert.strictEqual(store.spotify_lyrics_qx_ui_token, expectedHex);
  assert.strictEqual(extractCsrf(r1.body), expectedHex);

  // Reuses existing 64-char token without calling getRandomValues again.
  const r2 = runUi({ store, crypto: mockCrypto });
  assert.strictEqual(calls, 1, "existing 64-char token must be reused");
  assert.strictEqual(extractCsrf(r2.body), expectedHex);

  // Upgrades short legacy token (e.g. 24 chars) to 64 hex chars.
  const legacyStore = { spotify_lyrics_qx_ui_token: "a".repeat(24) };
  const rLegacy = runUi({ store: legacyStore, crypto: mockCrypto });
  assert.strictEqual(calls, 2, "short legacy token must trigger upgrade");
  assert.strictEqual(legacyStore.spotify_lyrics_qx_ui_token, expectedHex);
  assert.strictEqual(extractCsrf(rLegacy.body), expectedHex);

  // Fallback without Web Crypto still produces a 64-char lowercase hex string.
  const fallbackStore = {};
  const rFallback = runUi({ store: fallbackStore });
  assert.strictEqual(rFallback.status, "HTTP/1.1 200 OK");
  assert.match(fallbackStore.spotify_lyrics_qx_ui_token, /^[0-9a-f]{64}$/);
  assert.strictEqual(extractCsrf(rFallback.body), fallbackStore.spotify_lyrics_qx_ui_token);
});

console.log(passed + " tests passed");
