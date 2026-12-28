// Zero-dependency tests for lyrics/scripts/spotify-lyrics.js.
// Run with: node lyrics/tests/spotify-lyrics.test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "scripts", "spotify-lyrics.js"), "utf8");
const SCRIPT_VERSION = (SCRIPT.match(/const SCRIPT_VERSION = "([^"]+)"/) || [])[1] || "";

// Mirrors buildAiStateFingerprint in the script for tests that seed spotify_lyrics_ai_state_v1 directly.
function aiStateFingerprint(providers, { strict = false, explicit = false } = {}) {
  const parts = ["schema=2", "ver=" + SCRIPT_VERSION, strict ? "strict" : "auto", explicit ? "explicit" : "plain"];
  for (const name of providers) parts.push(name);
  return parts.join("|");
}

function varint(v) {
  const out = [];
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}
function ld(no, payload) {
  const buf = Buffer.from(payload);
  return Buffer.concat([Buffer.from(varint(no * 8 + 2)), Buffer.from(varint(buf.length)), buf]);
}
function vi(no, value) {
  return Buffer.from(varint(no * 8).concat(varint(value)));
}
function str(no, s) {
  return ld(no, Buffer.from(s, "utf8"));
}
function msg(...parts) {
  return Buffer.concat(parts);
}

function readVarint(buf, pos) {
  let value = 0;
  let mul = 1;
  for (;;) {
    const b = buf[pos++];
    value += (b & 0x7f) * mul;
    if ((b & 0x80) === 0) return { value, pos };
    mul *= 128;
  }
}

function parseFields(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const key = readVarint(buf, pos);
    const no = Math.floor(key.value / 8);
    const wire = key.value % 8;
    pos = key.pos;
    let payload = null;
    if (wire === 0) pos = readVarint(buf, pos).pos;
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else if (wire === 2) {
      const len = readVarint(buf, pos);
      payload = buf.subarray(len.pos, len.pos + len.value);
      pos = len.pos + len.value;
    } else throw new Error("bad wire " + wire);
    out.push({ no, wire, raw: buf.subarray(start, pos), payload });
  }
  return out;
}

function makeSyllable(startTimeMs, numChars) {
  return msg(vi(1, startTimeMs), vi(2, numChars));
}

function makeLine(startTimeMs, words, syllables = []) {
  const parts = [vi(1, startTimeMs)];
  if (words !== undefined) parts.push(str(2, words));
  for (const s of syllables) parts.push(ld(3, s));
  return msg(...parts);
}

function makeAlternative(language, lines) {
  return msg(str(1, language), ...lines.map((l) => str(2, l)));
}

function makeColorLyrics({
  syncType = 1,
  language = "en",
  showTranslation,
  lines = [],
  alternatives = [],
  officialLanguages = [],
  extraLyrics = [],
  extraTop = [],
} = {}) {
  const lyricsParts = [
    vi(1, syncType), // sync_type
    ...lines.map((l) => ld(2, l)),
  ];
  if (showTranslation !== undefined) lyricsParts.push(vi(8, showTranslation ? 1 : 0));
  lyricsParts.push(...alternatives.map((a) => ld(9, a)));
  if (language) lyricsParts.push(str(10, language));
  lyricsParts.push(...officialLanguages.map((lang) => str(19, lang)));
  lyricsParts.push(...extraLyrics);

  const colors = msg(vi(1, 111), vi(2, 222), vi(3, 333));
  return msg(ld(1, msg(...lyricsParts)), ld(2, colors), vi(3, 1), ...extraTop);
}

function decodeColorLyrics(buf) {
  const top = parseFields(buf);
  const lyricsFields = parseFields(top.find((f) => f.no === 1).payload);
  const lines = [];
  const previewLines = [];
  const alternatives = [];
  const officialLanguages = [];
  let syncType = 0;
  let language = "";
  let showTranslation = null;
  let showTranslationCount = 0;
  const decodeLine = (payload) => {
    const lf = parseFields(payload);
    const t = lf.find((x) => x.no === 1);
    const w = lf.find((x) => x.no === 2);
    const syls = lf.filter((x) => x.no === 3);
    const lineObj = {
      startTimeMs: t ? readVarint(t.raw, readVarint(t.raw, 0).pos).value : 0,
      words: w ? Buffer.from(w.payload).toString("utf8") : "",
    };
    if (syls.length > 0) lineObj.syllableCount = syls.length;
    return lineObj;
  };
  for (const f of lyricsFields) {
    if (f.no === 1 && f.wire === 0) {
      syncType = readVarint(f.raw, readVarint(f.raw, 0).pos).value;
    } else if (f.no === 2) {
      lines.push(decodeLine(f.payload));
    } else if (f.no === 17 && f.wire === 2) {
      try {
        const pf = parseFields(f.payload);
        if (pf.some((x) => x.no === 2 && x.wire === 2)) previewLines.push(decodeLine(f.payload));
      } catch (e) {}
    } else if (f.no === 8 && f.wire === 0) {
      showTranslation = readVarint(f.raw, readVarint(f.raw, 0).pos).value;
      showTranslationCount++;
    } else if (f.no === 9) {
      const af = parseFields(f.payload);
      const langField = af.find((x) => x.no === 1);
      const rtlField = af.find((x) => x.no === 3 && x.wire === 0);
      const alt = {
        language: langField ? Buffer.from(langField.payload).toString("utf8") : "",
        lines: af.filter((x) => x.no === 2).map((x) => Buffer.from(x.payload).toString("utf8")),
      };
      if (rtlField) alt.isRtlLanguage = readVarint(rtlField.raw, readVarint(rtlField.raw, 0).pos).value;
      alternatives.push(alt);
    } else if (f.no === 10) {
      language = Buffer.from(f.payload).toString("utf8");
    } else if (f.no === 19) {
      officialLanguages.push(Buffer.from(f.payload).toString("utf8"));
    }
  }
  return { top, lyricsFields, syncType, language, showTranslation, showTranslationCount, lines, previewLines, alternatives, officialLanguages };
}

function extractQueries(req) {
  if (req.body && /^q=/.test(req.body)) return [decodeURIComponent(req.body.replace(/^q=/, ""))];
  const out = [];
  const re = /[?&]q=([^&]*)/g;
  let match;
  while ((match = re.exec(req.url)) !== null) {
    out.push(decodeURIComponent(match[1]));
  }
  return out;
}

function extractQuery(req) {
  return extractQueries(req).join("\n");
}

function providerOf(url) {
  if (url.includes("generativelanguage.googleapis.com")) {
    const m = /\/models\/([^:]+):generateContent/.exec(url);
    return "gemini:" + (m ? decodeURIComponent(m[1]) : "unknown");
  }
  if (url.includes("ai-gateway.vercel.sh")) return "vercel";
  if (url.includes("api.deepseek.com")) return "deepseek";
  if (url.includes("api.grok.com") || url.includes("api.x.ai")) return "grok";
  if (url.includes("openrouter.ai")) return "openrouter";
  if (url.includes("api.cloudflare.com")) return "cloudflare";
  if (url.includes("clients5.google.com")) return "dict-chrome-ex";
  if (url.includes("client=at")) return "android-at";
  if (url.includes("client=it")) return "ios-it";
  if (url.includes("client=gtx")) return "gtx";
  return "unknown";
}

function defaultGoogleBody(provider, q, transform = (l) => "[T]" + l) {
  const lines = q.split("\n");
  const translated = lines.map(transform).join("\n");
  if (provider === "dict-chrome-ex") return JSON.stringify(lines.map((l) => [transform(l), "en"]));
  if (provider === "android-at" || provider === "ios-it") {
    return JSON.stringify({ sentences: [{ orig: q, trans: translated }] });
  }
  return JSON.stringify([[[translated, q]]]);
}

function grokResponse(text) {
  return {
    status: 200,
    body: JSON.stringify({
      id: "resp_test",
      object: "response",
      status: "completed",
      output: [
        {
          type: "reasoning",
          id: "rs_test",
          summary: [{ type: "summary_text", text: "internal reasoning must be ignored" }],
        },
        {
          type: "message",
          id: "msg_test",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text, annotations: [] }],
        },
      ],
    }),
  };
}

function runScript({
  status = 200,
  headers = {},
  body,
  argument,
  quanX = false,
  loon = false,
  store = {},
  translateHandler,
  nowFn,
  requestHeaders = { Authorization: "Bearer secret-spotify-token", Cookie: "sp_dc=secret" },
  url = "https://gew4-spclient.spotify.com/color-lyrics/v2/track/TRACK123SECRET",
} = {}) {
  return new Promise((resolve, reject) => {
    const requests = [];
    const logs = [];
    const notifications = [];
    let settled = false;
    let harnessTimer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (harnessTimer) clearTimeout(harnessTimer);
      resolve({ result, requests, logs, store, notifications });
    };
    const sandbox = {
      $request: { url, method: "GET", headers: requestHeaders },
      $response: quanX
        ? {
            statusCode: status,
            headers,
            bodyBytes:
              body instanceof Buffer
                ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
                : body,
          }
        : {
            status,
            headers,
            body: body instanceof Buffer ? new Uint8Array(body) : body,
          },
      $argument: argument,
      $done: finish,
      $notification: { post: (...a) => notifications.push(a.map((x) => String(x)).join(" | ")) },
      console: { log: (...a) => logs.push(a.join(" ")) },
      setTimeout,
      clearTimeout,
      Uint8Array,
      ArrayBuffer,
      Date: nowFn ? { now: nowFn } : Date,
      Object,
      Array,
      Map,
      Set,
      String,
      Math,
      JSON,
      Promise,
      RegExp,
      Error,
      encodeURIComponent,
      decodeURIComponent,
    };
    if (quanX) {
      sandbox.$prefs = {
        valueForKey: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setValueForKey: (v, k) => {
          store[k] = String(v);
          return true;
        },
      };
    } else {
      sandbox.$persistentStore = {
        read: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        write: (v, k) => {
          store[k] = String(v);
          return true;
        },
      };
    }
    if (loon) sandbox.$loon = {};

    const handle = (method, req) => {
      const p = providerOf(req.url);
      requests.push({ method, provider: p, ...req });
      const q = extractQuery(req);
      if (translateHandler) return translateHandler({ method, provider: p, ...req }, q);
      return { status: 200, statusCode: 200, body: defaultGoogleBody(p, q) };
    };

    if (quanX) {
      sandbox.$task = {
        fetch: (req) => {
          const out = handle(req.method || "GET", req);
          if (out && out.hang) return new Promise(() => {});
          if (out && typeof out.then === "function") {
            return out.then((v) => ({ statusCode: v.statusCode ?? v.status ?? 200, body: v.body }));
          }
          if (out instanceof Error) return Promise.reject(out);
          return Promise.resolve({ statusCode: out.statusCode ?? out.status ?? 200, body: out.body });
        },
      };
    } else {
      const dispatch = (method, req, cb) => {
        const out = handle(method, req);
        if (out && out.hang) return;
        if (out && typeof out.then === "function") {
          out.then(
            (v) => cb(null, { status: v.status ?? 200 }, v.body),
            (err) => cb(err, null, null),
          );
          return;
        }
        if (out instanceof Error) cb(out, null, null);
        else cb(null, { status: out.status ?? 200 }, out.body);
      };
      sandbox.$httpClient = {
        get: (req, cb) => dispatch("GET", req, cb),
        post: (req, cb) => dispatch("POST", req, cb),
      };
    }

    try {
      vm.runInNewContext(SCRIPT, sandbox);
    } catch (e) {
      if (harnessTimer) clearTimeout(harnessTimer);
      reject(e);
      return;
    }
    harnessTimer = setTimeout(() => {
      if (!settled) reject(new Error("$done() was not called"));
    }, 7000);
  });
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log("ok - " + name);
  }

  await test("default bilingual protobuf mode appends translations (lines + previewLines), downgrades syncType, strips syllables, returns body-only, leaks no tokens", async () => {
    const input = makeColorLyrics({
      syncType: 2,
      language: "en",
      showTranslation: false,
      lines: [
        makeLine(100, "Hello world", [makeSyllable(100, 5), makeSyllable(500, 6)]),
        makeLine(200, "♪", [makeSyllable(200, 1)]),
        makeLine(300, ""),
        makeLine(400, "Hello world", [makeSyllable(400, 11)]),
        makeLine(500, "Good night", [makeSyllable(500, 10)]),
      ],
      alternatives: [
        makeAlternative("ja", ["こんにちは世界", "♪", "", "こんにちは世界", "おやすみ"]),
      ],
      officialLanguages: ["fr"],
      extraLyrics: [
        ld(17, makeLine(100, "Hello world", [makeSyllable(100, 5)])),
        ld(17, makeLine(200, "♪", [makeSyllable(200, 1)])),
        ld(17, makeLine(500, "Good night")),
        str(99, "unknown-lyrics-field"),
      ],
      extraTop: [str(98, "unknown-top-field")],
    });

    const { result, requests, logs } = await runScript({
      headers: {
        ETag: '"abc123"',
        "Content-Length": "999",
        "Content-Encoding": "gzip",
        "Transfer-Encoding": "chunked",
        "Cache-Control": "max-age=3600",
        "X-Custom": "keep-me",
      },
      body: input,
      translateHandler: (req, q) => ({
        status: 200,
        body: defaultGoogleBody(req.provider, q, (l) => (l === "Hello world" ? "你好世界" : "晚安")),
      }),
    });

    assert.strictEqual(requests.length, 1);
    const req = requests[0];
    assert.strictEqual(req.provider, "android-at");
    assert.strictEqual(req.method, "POST");
    assert.strictEqual(req["auto-cookie"], false);
    assert.ok(req.url.includes("sl=en"), req.url);
    assert.ok(req.url.includes("tl=zh-TW"), req.url);
    assert.ok(!req.url.includes("TRACK123SECRET"));
    assert.strictEqual(req.headers.Authorization, undefined);
    assert.strictEqual(req.headers.Cookie, undefined);
    assert.strictEqual(req.headers.Referer, undefined);
    assert.strictEqual(req.headers.Origin, undefined);
    assert.strictEqual(extractQuery(req), "Hello world\nGood night");
    assert.deepStrictEqual(extractQueries(req), ["Hello world\nGood night"]);

    assert.strictEqual(result.status, undefined);
    assert.strictEqual(result.headers, undefined);

    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.strictEqual(decoded.syncType, 1);
    assert.strictEqual(decoded.language, "en");
    assert.strictEqual(decoded.showTranslation, 0);
    assert.deepStrictEqual(decoded.lines, [
      { startTimeMs: 100, words: "Hello world\n你好世界" },
      { startTimeMs: 200, words: "♪" },
      { startTimeMs: 300, words: "" },
      { startTimeMs: 400, words: "Hello world\n你好世界" },
      { startTimeMs: 500, words: "Good night\n晚安" },
    ]);
    assert.deepStrictEqual(decoded.previewLines, [
      { startTimeMs: 100, words: "Hello world\n你好世界" },
      { startTimeMs: 200, words: "♪" },
      { startTimeMs: 500, words: "Good night\n晚安" },
    ]);
    assert.strictEqual(decoded.alternatives.length, 1);
    assert.strictEqual(decoded.alternatives[0].language, "ja");
    assert.deepStrictEqual(decoded.officialLanguages, ["fr"]);
    assert.strictEqual(Buffer.from(decoded.top.find((f) => f.no === 98).payload).toString("utf8"), "unknown-top-field");
    assert.strictEqual(Buffer.from(decoded.lyricsFields.find((f) => f.no === 99).payload).toString("utf8"), "unknown-lyrics-field");
    assert.ok(logs.some((l) => /format=proto mode=bilingual lang=en lines=5 alts=\[ja\] official=\[fr\]/.test(l)));
    assert.ok(logs.some((l) => /target=zh-TW \(zh-Hant\/zh-TW\)/.test(l)));
    assert.ok(logs.some((l) => /translated proto lyrics \(bilingual\) via android-at \(1 batch\(es\), en -> zh-Hant, \d+ms\)/.test(l)));
    assert.ok(logs.every((l) => !l.includes("TRACK123SECRET") && !l.includes("secret-spotify-token")));
  });

  await test("default bilingual JSON mode downgrades SYLLABLE_SYNCED, rewrites previewLines, clears syllables, returns body-only", async () => {
    const payload = {
      lyrics: {
        syncType: "SYLLABLE_SYNCED",
        language: "ja",
        lines: [
          { words: "おはよう", syllables: [{ startTimeMs: 0, numChars: 4 }] },
          { words: "♪", syllables: [{ startTimeMs: 100, numChars: 1 }] },
          { words: "おやすみ", syllables: [{ startTimeMs: 200, numChars: 4 }] },
        ],
        previewLines: [
          { words: "おはよう", syllables: [{ startTimeMs: 0, numChars: 4 }] },
          { words: "♪", syllables: [{ startTimeMs: 100, numChars: 1 }] },
        ],
        alternatives: [{ language: "ko", lines: ["k1", "♪", "k2"] }],
      },
      colors: { background: 1 },
    };
    const strRes = await runScript({
      headers: { "Content-Type": "application/json; charset=utf-8", ETag: '"j1"' },
      body: JSON.stringify(payload),
    });
    assert.strictEqual(strRes.requests[0].provider, "android-at");
    assert.ok(strRes.requests[0].url.includes("sl=ja"), strRes.requests[0].url);
    assert.ok(strRes.requests[0].url.includes("tl=zh-TW"), strRes.requests[0].url);
    assert.strictEqual(strRes.result.status, undefined);
    assert.strictEqual(strRes.result.headers, undefined);
    const parsedStr = JSON.parse(strRes.result.body);
    assert.strictEqual(parsedStr.lyrics.syncType, "LINE_SYNCED");
    assert.deepStrictEqual(parsedStr.lyrics.lines, [
      { words: "おはよう\n[T]おはよう", syllables: [] },
      { words: "♪", syllables: [] },
      { words: "おやすみ\n[T]おやすみ", syllables: [] },
    ]);
    assert.deepStrictEqual(parsedStr.lyrics.previewLines, [
      { words: "おはよう\n[T]おはよう", syllables: [] },
      { words: "♪", syllables: [] },
    ]);
    assert.strictEqual(parsedStr.lyrics.alternatives.length, 1);
    assert.strictEqual(parsedStr.lyrics.alternatives[0].language, "ko");
    assert.deepStrictEqual(parsedStr.colors, { background: 1 });
    assert.ok(strRes.logs.some((l) => /format=json mode=bilingual/.test(l)));
    assert.ok(strRes.logs.some((l) => /translated json lyrics \(bilingual\) via android-at \(1 batch\(es\), ja -> zh-Hant, \d+ms\)/.test(l)));

    const binRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify(payload), "utf8"),
    });
    assert.strictEqual(binRes.result.status, undefined);
    assert.strictEqual(binRes.result.headers, undefined);
    assert.ok(binRes.result.body instanceof Uint8Array);
    const parsedBin = JSON.parse(Buffer.from(binRes.result.body).toString("utf8"));
    assert.strictEqual(parsedBin.lyrics.syncType, "LINE_SYNCED");
    assert.strictEqual(parsedBin.lyrics.lines[0].words, "おはよう\n[T]おはよう");
    assert.deepStrictEqual(parsedBin.lyrics.lines[0].syllables, []);
    assert.strictEqual(parsedBin.lyrics.previewLines[0].words, "おはよう\n[T]おはよう");
    assert.deepStrictEqual(parsedBin.lyrics.previewLines[0].syllables, []);
  });

  await test("protobuf native mode sets field 8=1, field 9, field 19, returns body-only, preserves unknown fields", async () => {
    const input = makeColorLyrics({
      language: "en",
      showTranslation: false,
      lines: [
        makeLine(100, "Hello world"),
        makeLine(200, "♪"),
        makeLine(300, ""),
        makeLine(400, "Hello world"),
        makeLine(500, "Good night"),
      ],
      alternatives: [
        makeAlternative("ja", ["こんにちは世界", "♪", "", "こんにちは世界", "おやすみ"]),
      ],
      extraLyrics: [str(99, "unknown-lyrics-field")],
      extraTop: [str(98, "unknown-top-field")],
    });

    const { result, requests, logs } = await runScript({
      headers: {
        ETag: '"abc123"',
        "Content-Length": "999",
        "Content-Encoding": "gzip",
        "X-Custom": "keep-me",
      },
      body: input,
      argument: { mode: "native" },
      translateHandler: (req, q) => ({
        status: 200,
        body: defaultGoogleBody(req.provider, q, (l) => (l === "Hello world" ? "你好世界" : "晚安")),
      }),
    });

    assert.strictEqual(requests.length, 1);
    assert.strictEqual(result.status, undefined);
    assert.strictEqual(result.headers, undefined);

    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.strictEqual(decoded.language, "en");
    assert.strictEqual(decoded.showTranslation, 1);
    assert.strictEqual(decoded.showTranslationCount, 1);
    assert.deepStrictEqual(decoded.lines, [
      { startTimeMs: 100, words: "Hello world" },
      { startTimeMs: 200, words: "♪" },
      { startTimeMs: 300, words: "" },
      { startTimeMs: 400, words: "Hello world" },
      { startTimeMs: 500, words: "Good night" },
    ]);
    assert.strictEqual(decoded.alternatives.length, 2);
    assert.deepStrictEqual(decoded.alternatives[0], {
      language: "zh-Hant",
      lines: ["你好世界", "♪", "", "你好世界", "晚安"],
    });
    assert.strictEqual(decoded.alternatives[1].language, "ja");
    assert.deepStrictEqual(decoded.officialLanguages, ["zh-Hant"]);
    assert.strictEqual(Buffer.from(decoded.top.find((f) => f.no === 98).payload).toString("utf8"), "unknown-top-field");
    assert.strictEqual(Buffer.from(decoded.lyricsFields.find((f) => f.no === 99).payload).toString("utf8"), "unknown-lyrics-field");
    assert.ok(logs.some((l) => /format=proto mode=native lang=en lines=5 alts=\[ja\] official=\[\]/.test(l)));
    assert.ok(logs.some((l) => /translated proto lyrics \(native\) via android-at \(1 batch\(es\), en -> zh-Hant, \d+ms\)/.test(l)));
  });

  await test("falls back across all 4 Google providers (android-at 429 -> ios-it HTML CAPTCHA -> dict-chrome-ex -> gtx) with single-shot android-at POST", async () => {
    // 35 lines -> 1 POST on android-at (max 120), 2 parallel GET batches on ios-it (max 30) and dict-chrome-ex (max 30)
    const lines = Array.from({ length: 35 }, (_, i) => makeLine(i * 100, "Line " + i));
    const input = makeColorLyrics({ language: "en", lines });

    // android-at: 429, ios-it: HTML CAPTCHA, dict-chrome-ex: 200
    const r1 = await runScript({
      body: input,
      translateHandler: (req, q) => {
        if (req.provider === "android-at") {
          assert.strictEqual(req.method, "POST");
          assert.strictEqual(req.headers.Referer, undefined);
          assert.strictEqual(req.headers.Origin, undefined);
          return { status: 429, body: "rate limit" };
        }
        if (req.provider === "ios-it") {
          return { status: 200, body: "<html><title>Sorry...</title></html>" };
        }
        return { status: 200, body: defaultGoogleBody(req.provider, q) };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      ["android-at", "ios-it", "ios-it", "dict-chrome-ex", "dict-chrome-ex"],
    );
    assert.strictEqual(r1.result.headers, undefined);
    assert.strictEqual(r1.result.status, undefined);
    const dec1 = decodeColorLyrics(Buffer.from(r1.result.body));
    assert.strictEqual(dec1.lines.length, 35);
    assert.strictEqual(dec1.lines[0].words, "Line 0\n[T]Line 0");
    assert.strictEqual(dec1.lines[34].words, "Line 34\n[T]Line 34");

    // 60 Japanese lines -> android-at POST handles the ENTIRE song in 1 single request
    const jpSixty = Array.from({ length: 60 }, (_, i) => makeLine(i * 100, "あ".repeat(10) + i));
    const rAt = await runScript({
      body: makeColorLyrics({ language: "ja", lines: jpSixty }),
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q) }),
    });
    assert.strictEqual(rAt.requests.length, 1);
    assert.strictEqual(rAt.requests[0].provider, "android-at");
    assert.strictEqual(rAt.requests[0].method, "POST");
    assert.ok(rAt.requests[0].url.includes("sl=ja"));
    const atDec = decodeColorLyrics(Buffer.from(rAt.result.body));
    assert.strictEqual(atDec.lines.length, 60);
    assert.strictEqual(atDec.lines[59].words, "あ".repeat(10) + "59\n[T]" + "あ".repeat(10) + "59");

    // Confirm gtx works as final fallback
    const rGtx = await runScript({
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Beta")] }),
      translateHandler: (req, q) => {
        if (req.provider !== "gtx") return { status: 429, body: "limited" };
        return { status: 200, body: defaultGoogleBody("gtx", q) };
      },
    });
    assert.deepStrictEqual(
      rGtx.requests.map((r) => r.provider),
      ["android-at", "ios-it", "dict-chrome-ex", "gtx"],
    );
    assert.strictEqual(decodeColorLyrics(Buffer.from(rGtx.result.body)).lines[0].words, "Beta\n[T]Beta");
  });

  await test("logs all provider errors and passes through when every provider fails", async () => {
    const input = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });
    const { result, requests, logs } = await runScript({
      body: input,
      translateHandler: () => ({ status: 429, body: "rate limited" }),
    });
    assert.strictEqual(requests.length, 4);
    assert.deepStrictEqual({ ...result }, {});
    const errLog = logs.find((l) => /all providers failed/.test(l)) || "";
    assert.ok(errLog.includes("android-at: HTTP 429"), errLog);
    assert.ok(errLog.includes("ios-it: HTTP 429"), errLog);
    assert.ok(errLog.includes("dict-chrome-ex: HTTP 429"), errLog);
    assert.ok(errLog.includes("gtx: HTTP 429"), errLog);
  });

  await test("recognizes Spotify 9.2.x official translation_languages (field 19) in native mode without blocking bilingual mode", async () => {
    // Exact match skips Google Translate in native mode
    const withZhHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      officialLanguages: ["zh-Hant", "ja"],
    });
    const r1 = await runScript({ body: withZhHant, argument: { lang: "zh-TW", mode: "native" } });
    assert.strictEqual(r1.requests.length, 0);
    assert.deepStrictEqual({ ...r1.result }, {});

    const withZhHans = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      officialLanguages: ["zh-Hans", "fr"],
    });
    const r2 = await runScript({ body: withZhHans, argument: { lang: "zh-CN", mode: "native" } });
    assert.strictEqual(r2.requests.length, 0);
    assert.deepStrictEqual({ ...r2.result }, {});

    // Non-exact script: only zh-Hans available, user wants zh-TW -> still translates (native mode prepends zh-Hant to field 19)
    const r3 = await runScript({ body: withZhHans, argument: { lang: "zh-TW", mode: "native" } });
    assert.strictEqual(r3.requests.length, 1);
    assert.strictEqual(r3.result.headers, undefined);
    const decoded = decodeColorLyrics(Buffer.from(r3.result.body));
    assert.deepStrictEqual(decoded.officialLanguages, ["zh-Hant", "zh-Hans", "fr"]);
    assert.strictEqual(decoded.alternatives[0].language, "zh-Hant");

    // Non-exact script also translates in default bilingual mode
    const r3Bi = await runScript({ body: withZhHans, argument: { lang: "zh-TW" } });
    assert.strictEqual(r3Bi.requests.length, 1);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r3Bi.result.body)).lines[0].words, "Hello\n[T]Hello");

    // JSON translationLanguages exact match skips in native mode, translates in bilingual mode
    const jsonExact = JSON.stringify({
      lyrics: { language: "en", lines: [{ words: "Hello" }], translationLanguages: ["ja", "fr"] },
    });
    const r4 = await runScript({
      headers: { "Content-Type": "application/json" },
      body: jsonExact,
      argument: { lang: "ja", mode: "native" },
    });
    assert.strictEqual(r4.requests.length, 0);
    assert.deepStrictEqual({ ...r4.result }, {});

    const r4Bi = await runScript({
      headers: { "Content-Type": "application/json" },
      body: jsonExact,
      argument: { lang: "ja" },
    });
    assert.strictEqual(r4Bi.requests.length, 1);
    assert.strictEqual(JSON.parse(r4Bi.result.body).lyrics.lines[0].words, "Hello\n[T]Hello");
  });

  await test("Father Figure scenario: field-19-only official target still translates in bilingual mode while native skips", async () => {
    const fatherFigureProto = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "I can protect the family"), makeLine(100, "Because my empire is bigger")],
      officialLanguages: ["zh-Hant", "ja"],
    });

    const biRes = await runScript({ body: fatherFigureProto, argument: { lang: "zh-TW" } });
    assert.strictEqual(biRes.requests.length, 1);
    assert.ok(biRes.requests[0].url.includes("sl=en"));
    assert.ok(biRes.requests[0].url.includes("tl=zh-TW"));
    const biDec = decodeColorLyrics(Buffer.from(biRes.result.body));
    assert.deepStrictEqual(biDec.officialLanguages, ["zh-Hant", "ja"]);
    assert.deepStrictEqual(
      biDec.lines.map((l) => l.words),
      [
        "I can protect the family\n[T]I can protect the family",
        "Because my empire is bigger\n[T]Because my empire is bigger",
      ],
    );

    const natRes = await runScript({ body: fatherFigureProto, argument: { lang: "zh-TW", mode: "native" } });
    assert.strictEqual(natRes.requests.length, 0);
    assert.deepStrictEqual({ ...natRes.result }, {});

    const fatherFigureJson = JSON.stringify({
      lyrics: {
        language: "en",
        lines: [{ words: "I can protect the family" }],
        translationLanguages: ["zh-Hant"],
      },
    });
    const biJsonRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: fatherFigureJson,
      argument: { lang: "zh-TW" },
    });
    assert.strictEqual(biJsonRes.requests.length, 1);
    assert.strictEqual(
      JSON.parse(biJsonRes.result.body).lyrics.lines[0].words,
      "I can protect the family\n[T]I can protect the family",
    );
  });

  await test("Spotify 9.2.10 scenario (native mode): converts official zh-Hans alternative to zh-TW without blocking", async () => {
    const protoInput = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Drop dead")],
      alternatives: [makeAlternative("zh-Hans", ["去死吧"])],
      officialLanguages: ["zh-Hans", "tr", "fr"],
    });
    const protoRes = await runScript({ body: protoInput, argument: "lang=zh-TW&mode=native" });
    assert.strictEqual(protoRes.requests.length, 1);
    assert.strictEqual(protoRes.result.headers, undefined);
    assert.strictEqual(protoRes.result.status, undefined);
    assert.ok(protoRes.requests[0].url.includes("sl=zh-CN"), protoRes.requests[0].url);
    assert.ok(protoRes.requests[0].url.includes("tl=zh-TW"), protoRes.requests[0].url);
    assert.strictEqual(extractQuery(protoRes.requests[0]), "去死吧");
    assert.ok(protoRes.logs.some((l) => /from official zh-Hans/.test(l)));
    const decoded = decodeColorLyrics(Buffer.from(protoRes.result.body));
    assert.deepStrictEqual(
      decoded.alternatives.map((a) => a.language),
      ["zh-Hant", "zh-Hans"],
    );
    assert.deepStrictEqual(decoded.officialLanguages, ["zh-Hant", "zh-Hans", "tr", "fr"]);

    // JSON camelCase translationLanguages
    const jsonCamel = JSON.stringify({
      lyrics: {
        language: "en",
        lines: [{ words: "Drop dead" }],
        alternatives: [{ language: "zh-Hans", lines: ["去死吧"] }],
        translationLanguages: ["zh-Hans", "tr", "fr"],
      },
    });
    const jsonRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: jsonCamel,
      argument: "lang=zh-TW&mode=native",
    });
    assert.strictEqual(jsonRes.requests.length, 1);
    assert.ok(jsonRes.requests[0].url.includes("sl=zh-CN"));
    assert.strictEqual(extractQuery(jsonRes.requests[0]), "去死吧");
    assert.strictEqual(jsonRes.result.headers, undefined);
    const parsedCamel = JSON.parse(jsonRes.result.body);
    assert.deepStrictEqual(
      parsedCamel.lyrics.alternatives.map((a) => a.language),
      ["zh-Hant", "zh-Hans"],
    );
    assert.deepStrictEqual(parsedCamel.lyrics.translationLanguages, ["zh-Hant", "zh-Hans", "tr", "fr"]);

    // JSON snake_case translation_languages
    const jsonSnake = JSON.stringify({
      lyrics: {
        language: "en",
        lines: [{ words: "Drop dead" }],
        alternatives: [{ language: "zh", lines: ["去死吧"] }],
        translation_languages: ["zh-Hans", "fr"],
      },
    });
    const snakeRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: jsonSnake,
      argument: "lang=zh-TW&mode=native",
    });
    assert.strictEqual(snakeRes.requests.length, 1);
    assert.ok(snakeRes.requests[0].url.includes("sl=zh-CN"));
    assert.strictEqual(snakeRes.result.headers, undefined);
    const parsedSnake = JSON.parse(snakeRes.result.body);
    assert.deepStrictEqual(
      parsedSnake.lyrics.alternatives.map((a) => a.language),
      ["zh-Hant", "zh"],
    );
    assert.deepStrictEqual(parsedSnake.lyrics.translation_languages, ["zh-Hant", "zh-Hans", "fr"]);
    assert.strictEqual(parsedSnake.lyrics.translationLanguages, undefined);
  });

  await test("bilingual mode reuses official zh-Hant directly, converts official zh-Hans->zh-TW (proto+JSON), handles duplicates, and falls back on error", async () => {
    // 1. Official zh-Hant in field 9 is embedded directly with 0 Google calls (preserving per-line translations for repeated originals)
    const protoHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Run"), makeLine(100, "Run")],
      alternatives: [makeAlternative("zh-Hant", ["奔跑", "逃走"])],
      extraLyrics: [ld(17, makeLine(0, "Run"))],
    });
    const rHant = await runScript({ body: protoHant, argument: { lang: "zh-TW" } });
    assert.strictEqual(rHant.requests.length, 0);
    const decHant = decodeColorLyrics(Buffer.from(rHant.result.body));
    assert.deepStrictEqual(decHant.lines.map((l) => l.words), ["Run\n奔跑", "Run\n逃走"]);
    assert.deepStrictEqual(decHant.previewLines.map((l) => l.words), ["Run\n奔跑"]);
    assert.ok(rHant.logs.some((l) => /via official-alt \(0 batch\(es\)/.test(l)));

    // 2. Official zh-Hans in field 9 is converted via sl=zh-CN&tl=zh-TW in both proto and JSON
    const protoHans = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "My kingdom"), makeLine(100, "My kingdom")],
      alternatives: [makeAlternative("zh-Hans", ["我的王国", "我的帝国"])],
    });
    const rHans = await runScript({
      body: protoHans,
      argument: { lang: "zh-TW" },
      translateHandler: (req, q) => ({
        status: 200,
        body: defaultGoogleBody(req.provider, q, (l) => (l === "我的王国" ? "我的王國" : "我的帝國")),
      }),
    });
    assert.strictEqual(rHans.requests.length, 1);
    assert.ok(rHans.requests[0].url.includes("sl=zh-CN"));
    assert.ok(rHans.requests[0].url.includes("tl=zh-TW"));
    assert.strictEqual(extractQuery(rHans.requests[0]), "我的王国\n我的帝国");
    const decHans = decodeColorLyrics(Buffer.from(rHans.result.body));
    assert.deepStrictEqual(decHans.lines.map((l) => l.words), ["My kingdom\n我的王國", "My kingdom\n我的帝國"]);
    assert.ok(rHans.logs.some((l) => /from official zh-Hans/.test(l)));

    const jsonHans = JSON.stringify({
      lyrics: {
        language: "en",
        lines: [{ words: "My kingdom" }],
        alternatives: [{ language: "zh-Hans", lines: ["我的王国"] }],
      },
    });
    const rJsonHans = await runScript({
      headers: { "Content-Type": "application/json" },
      body: jsonHans,
      argument: { lang: "zh-TW" },
      translateHandler: (req, q) => ({
        status: 200,
        body: defaultGoogleBody(req.provider, q, () => "我的王國"),
      }),
    });
    assert.strictEqual(rJsonHans.requests.length, 1);
    assert.ok(rJsonHans.requests[0].url.includes("sl=zh-CN"));
    assert.strictEqual(JSON.parse(rJsonHans.result.body).lyrics.lines[0].words, "My kingdom\n我的王國");

    // 3. When official zh-Hans conversion fails, falls back cleanly to translating original English lyrics (sl=en)
    let phase = 0;
    const rFallback = await runScript({
      body: protoHans,
      argument: { lang: "zh-TW" },
      translateHandler: (req, q) => {
        if (req.url.includes("sl=zh-CN")) {
          phase++;
          return { status: 429, body: "rate limit" };
        }
        assert.ok(req.url.includes("sl=en"), req.url);
        return {
          status: 200,
          body: defaultGoogleBody(req.provider, q, () => "我的王國（直譯）"),
        };
      },
    });
    assert.ok(phase === 4, "expected all providers tried for zh-CN before fallback, got " + phase);
    assert.ok(rFallback.logs.some((l) => /official zh-Hans conversion failed/.test(l)));
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rFallback.result.body)).lines.map((l) => l.words),
      ["My kingdom\n我的王國（直譯）", "My kingdom\n我的王國（直譯）"],
    );
  });

  await test("normalizes Chinese/BCP-47 tags and sets is_rtl_language for RTL targets in native mode", async () => {
    const enBody = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hello")] });

    for (const tag of ["zh-Hant", "zh-HK", "zh-Hant-TW"]) {
      const r = await runScript({ body: enBody, argument: { lang: tag, mode: "native" } });
      assert.strictEqual(r.result.headers, undefined, tag);
      assert.ok(r.requests[0].url.includes("tl=zh-TW"), tag);
      const dec = decodeColorLyrics(Buffer.from(r.result.body));
      assert.strictEqual(dec.alternatives[0].language, "zh-Hant", tag);
      assert.deepStrictEqual(dec.officialLanguages, ["zh-Hant"], tag);
    }

    for (const tag of ["zh-Hans", "zh-CN", "zh"]) {
      const r = await runScript({ body: enBody, argument: { lang: tag, mode: "native" } });
      assert.strictEqual(r.result.headers, undefined, tag);
      assert.ok(r.requests[0].url.includes("tl=zh-CN"), tag);
      const dec = decodeColorLyrics(Buffer.from(r.result.body));
      assert.strictEqual(dec.alternatives[0].language, "zh-Hans", tag);
      assert.deepStrictEqual(dec.officialLanguages, ["zh-Hans"], tag);
    }

    const ptRes = await runScript({ body: enBody, argument: { lang: "pt-br", mode: "native" } });
    assert.ok(ptRes.requests[0].url.includes("tl=pt-br"));
    const ptDec = decodeColorLyrics(Buffer.from(ptRes.result.body));
    assert.strictEqual(ptDec.alternatives[0].language, "pt-BR");
    assert.deepStrictEqual(ptDec.officialLanguages, ["pt-BR"]);

    const arProto = await runScript({ body: enBody, argument: { lang: "ar", mode: "native" } });
    const arDec = decodeColorLyrics(Buffer.from(arProto.result.body));
    assert.strictEqual(arDec.alternatives[0].language, "ar");
    assert.strictEqual(arDec.alternatives[0].isRtlLanguage, 1);

    const arJson = await runScript({
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lyrics: { language: "en", lines: [{ words: "Hello" }] } }),
      argument: { lang: "ar", mode: "native" },
    });
    assert.strictEqual(arJson.result.headers, undefined);
    const arParsed = JSON.parse(arJson.result.body);
    assert.strictEqual(arParsed.lyrics.alternatives[0].language, "ar");
    assert.strictEqual(arParsed.lyrics.alternatives[0].isRtlLanguage, true);
  });

  await test("dict-chrome-ex sends repeated q params and falls back to gtx when any translation item is empty", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "First"), makeLine(100, "Second")],
    });
    const res = await runScript({
      body: input,
      translateHandler: (req, q) => {
        if (req.provider === "android-at" || req.provider === "ios-it") {
          return { status: 429, body: "limited" };
        }
        if (req.provider === "dict-chrome-ex") {
          assert.deepStrictEqual(extractQueries(req), ["First", "Second"]);
          return { status: 200, body: JSON.stringify([["第一", "en"], ["", "en"]]) };
        }
        return { status: 200, body: defaultGoogleBody(req.provider, q, (l) => (l === "First" ? "第一" : "第二")) };
      },
    });
    assert.deepStrictEqual(
      res.requests.map((r) => r.provider),
      ["android-at", "ios-it", "dict-chrome-ex", "gtx"],
    );
    assert.strictEqual(res.result.headers, undefined);
    assert.strictEqual(res.result.status, undefined);
    const decoded = decodeColorLyrics(Buffer.from(res.result.body));
    assert.deepStrictEqual(
      decoded.lines.map((l) => l.words),
      ["First\n第一", "Second\n第二"],
    );
  });

  await test("Quantumult X uses $task.fetch (POST on android-at) and returns bodyBytes without headers or status", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(10, "Sing along")],
    });
    const biRes = await runScript({
      headers: { ETag: '"q1"' },
      body: input,
      quanX: true,
    });
    assert.strictEqual(biRes.requests.length, 1);
    assert.strictEqual(biRes.requests[0].provider, "android-at");
    assert.strictEqual(biRes.requests[0].method, "POST");
    assert.strictEqual(biRes.requests[0].body, "q=Sing%20along");
    assert.strictEqual(biRes.result.status, undefined);
    assert.strictEqual(biRes.result.headers, undefined);
    assert.ok(biRes.result.bodyBytes instanceof ArrayBuffer);
    const biDecoded = decodeColorLyrics(Buffer.from(biRes.result.bodyBytes));
    assert.strictEqual(biDecoded.lines[0].words, "Sing along\n[T]Sing along");

    const natRes = await runScript({
      headers: { ETag: '"q2"' },
      body: input,
      quanX: true,
      argument: { mode: "native" },
    });
    assert.strictEqual(natRes.result.status, undefined);
    assert.strictEqual(natRes.result.headers, undefined);
    assert.ok(natRes.result.bodyBytes instanceof ArrayBuffer);
    const natDecoded = decodeColorLyrics(Buffer.from(natRes.result.bodyBytes));
    assert.strictEqual(natDecoded.showTranslation, 1);
    assert.deepStrictEqual(natDecoded.alternatives[0], {
      language: "zh-Hant",
      lines: ["[T]Sing along"],
    });
    assert.deepStrictEqual(natDecoded.officialLanguages, ["zh-Hant"]);
  });

  await test("JSON ColorLyricsResponse native mode sets showTranslation=true and returns body-only", async () => {
    const payload = {
      lyrics: {
        language: "en",
        lines: [{ words: "First line" }, { words: "♪" }, { words: "Second line" }],
        alternatives: [{ language: "ko", lines: ["k1", "♪", "k2"] }],
      },
      colors: { background: 1 },
    };
    const strRes = await runScript({
      headers: { "Content-Type": "application/json; charset=utf-8", ETag: '"j1"' },
      body: JSON.stringify(payload),
      argument: { mode: "native" },
    });
    assert.strictEqual(strRes.result.status, undefined);
    assert.strictEqual(strRes.result.headers, undefined);
    const parsedStr = JSON.parse(strRes.result.body);
    assert.strictEqual(parsedStr.lyrics.showTranslation, true);
    assert.deepStrictEqual(parsedStr.lyrics.alternatives[0], {
      language: "zh-Hant",
      lines: ["[T]First line", "♪", "[T]Second line"],
    });
    assert.strictEqual(parsedStr.lyrics.alternatives.length, 2);
    assert.strictEqual(parsedStr.lyrics.alternatives[1].language, "ko");
    assert.deepStrictEqual(parsedStr.lyrics.translationLanguages, ["zh-Hant"]);
    assert.deepStrictEqual(parsedStr.colors, { background: 1 });

    const binRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify(payload), "utf8"),
      argument: { mode: "native" },
    });
    assert.strictEqual(binRes.result.status, undefined);
    assert.strictEqual(binRes.result.headers, undefined);
    assert.ok(binRes.result.body instanceof Uint8Array);
    const parsedBin = JSON.parse(Buffer.from(binRes.result.body).toString("utf8"));
    assert.strictEqual(parsedBin.lyrics.showTranslation, true);
    assert.deepStrictEqual(parsedBin.lyrics.alternatives[0].lines, ["[T]First line", "♪", "[T]Second line"]);
    assert.deepStrictEqual(parsedBin.lyrics.translationLanguages, ["zh-Hant"]);
  });

  await test("explicit sl= handles empty language, Japanese CJK lines, and pure-Latin J-Pop batches", async () => {
    const emptyLang = makeColorLyrics({
      language: "",
      lines: [makeLine(0, "Mystery language line")],
    });
    const rEmpty = await runScript({ body: emptyLang, argument: { mode: "native" } });
    assert.strictEqual(rEmpty.requests.length, 1);
    assert.strictEqual(rEmpty.result.headers, undefined);
    assert.ok(rEmpty.requests[0].url.includes("sl=auto"), rEmpty.requests[0].url);
    const decoded = decodeColorLyrics(Buffer.from(rEmpty.result.body));
    assert.strictEqual(decoded.showTranslation, 1);
    assert.deepStrictEqual(decoded.alternatives[0], {
      language: "zh-Hant",
      lines: ["[T]Mystery language line"],
    });
    assert.deepStrictEqual(decoded.officialLanguages, ["zh-Hant"]);

    const jaCjk = makeColorLyrics({
      language: "ja",
      lines: [makeLine(0, "手紙"), makeLine(100, "大丈夫")],
    });
    const rJa = await runScript({ body: jaCjk });
    assert.ok(rJa.requests[0].url.includes("sl=ja"), rJa.requests[0].url);

    const jaLatinOnly = makeColorLyrics({
      language: "ja",
      lines: [makeLine(0, "Never give up"), makeLine(100, "Into the night")],
    });
    const rJaLatin = await runScript({ body: jaLatinOnly });
    assert.ok(rJaLatin.requests[0].url.includes("sl=auto"), rJaLatin.requests[0].url);
  });

  await test("preserves existing official target-language alternative (skips in native, embeds in bilingual without Google)", async () => {
    const protoWithZ1 = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("z1", ["嗨"])],
    });
    const r1Nat = await runScript({ body: protoWithZ1, argument: { lang: "zh-TW", mode: "native" } });
    assert.strictEqual(r1Nat.requests.length, 0);
    assert.deepStrictEqual({ ...r1Nat.result }, {});

    const r1Bi = await runScript({ body: protoWithZ1, argument: { lang: "zh-TW" } });
    assert.strictEqual(r1Bi.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r1Bi.result.body)).lines[0].words, "Hi\n嗨");

    const protoWithZhHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("zh-Hant", ["嗨"])],
    });
    const rHantNat = await runScript({ body: protoWithZhHant, argument: { lang: "zh-TW", mode: "native" } });
    assert.strictEqual(rHantNat.requests.length, 0);
    assert.deepStrictEqual({ ...rHantNat.result }, {});

    const rHantBi = await runScript({ body: protoWithZhHant, argument: { lang: "zh-TW" } });
    assert.strictEqual(rHantBi.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(rHantBi.result.body)).lines[0].words, "Hi\n嗨");

    const protoWithZh = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("zh", ["嗨"])],
    });
    const r2Nat = await runScript({ body: protoWithZh, argument: { lang: "zh-CN", mode: "native" } });
    assert.strictEqual(r2Nat.requests.length, 0);
    assert.deepStrictEqual({ ...r2Nat.result }, {});

    const r2Bi = await runScript({ body: protoWithZh, argument: { lang: "zh-CN" } });
    assert.strictEqual(r2Bi.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r2Bi.result.body)).lines[0].words, "Hi\n嗨");
  });

  await test("skips injection when Google translation output equals original lines", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Radio"), makeLine(100, "Tempo")],
    });
    const { result, requests } = await runScript({
      body: input,
      translateHandler: (req, q) => ({
        status: 200,
        body: defaultGoogleBody(req.provider, q, (l) => l),
      }),
    });
    assert.strictEqual(requests.length, 1);
    assert.deepStrictEqual({ ...result }, {});
  });

  await test("filters vocalizations and cleans stray newlines, spurious outer quotes, and punctuation-only duplicates", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [
        makeLine(0, "Ooh"),
        makeLine(10, "La la la"),
        makeLine(20, "Na na na"),
        makeLine(30, "Hold me close"),
        makeLine(40, 'He said "stay"'),
        makeLine(50, "Baby!"),
        makeLine(60, "Keep dancing"),
      ],
    });
    const { result, requests } = await runScript({
      body: input,
      translateHandler: (req, q) => {
        assert.strictEqual(
          q,
          'Hold me close\nHe said "stay"\nBaby!\nKeep dancing',
        );
        return {
          status: 200,
          body: JSON.stringify({
            sentences: [
              { orig: "Hold me close\n", trans: '"抱緊我"\n' },
              { orig: 'He said "stay"\n', trans: '「他說『留下』」\n' },
              { orig: "Baby!\n", trans: "baby\n" },
              { orig: "Keep dancing", trans: "繼續\n跳舞" },
            ],
          }),
        };
      },
    });
    assert.strictEqual(requests.length, 1);
    const dec = decodeColorLyrics(Buffer.from(result.body));
    assert.deepStrictEqual(
      dec.lines.map((l) => l.words),
      [
        "Ooh",
        "La la la",
        "Na na na",
        "Hold me close\n抱緊我",
        'He said "stay"\n他說『留下』',
        "Baby!",
        "Keep dancing\n繼續 跳舞",
      ],
    );

    // Explicitly verify quoted orig keeps outer quotes while unquoted orig strips them,
    // and stray embedded \n is collapsed on dict-chrome-ex flat output.
    const cleanInput = makeColorLyrics({
      language: "en",
      lines: [
        makeLine(0, '"Stay"'),
        makeLine(10, "Run away"),
        makeLine(20, "Darling!"),
      ],
    });
    const rClean = await runScript({
      store: { spotify_lyrics_provider_v1: JSON.stringify({ preferred: "dict-chrome-ex", cooldowns: {} }) },
      body: cleanInput,
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify([['"留下"', "en"], ["快點\n逃走", "en"], ["darling", "en"]]),
      }),
    });
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rClean.result.body)).lines.map((l) => l.words),
      ['"Stay"\n"留下"', "Run away\n快點 逃走", "Darling!"],
    );
  });

  await test("vocalization filter skips English and CJK repeated hums/la-la lines without dropping normal lyrics", async () => {
    const skipped = [
      "♪",
      "Oh oh oh",
      "La la la",
      "Lala",
      "Lalala",
      "Doo doo",
      "啊啊啊",
      "啊啊",
      "啦啦啦",
      "哈哈",
      "哈哈哈",
      "嗯嗯",
      "喔喔喔",
      "嘿哟嘿哟",
      "ララララ",
      "あーあー",
      "ららら",
      "나나나",
      "라라라",
      "아아아",
      "음음",
      "オーオー",
      "ラーラー",
      "랄라랄라",
    ];
    const kept = [
      "啊，我懂了",
      "啊呀",
      "ラブレター",
      "ラ",
      "ーーー",
      "いい",
      "ふわふわ",
      "ひらひら",
      "ゆらゆら",
      "はらはら",
      "ほらほら",
      "うろうろ",
      "ほろほろ",
      "いえいえ",
      "われわれ",
      "ふれふれ",
      "ありあり",
      "나는 너를",
      "나",
      "하나하나",
      "하나 하나",
      "바바",
      "와와",
      "아이 아이",
      "Yeah baby",
      "La",
      "Banana",
      "Mama",
      "Ooh yeah",
    ];
    const input = makeColorLyrics({
      language: "en",
      lines: skipped.concat(kept).map((text, i) => makeLine(i * 10, text)),
    });
    let captured = "";
    const r = await runScript({
      body: input,
      translateHandler: (req, q) => {
        assert.strictEqual(req.provider, "android-at");
        captured = q;
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "譯") };
      },
    });
    assert.strictEqual(captured, kept.join("\n"));
    const dec = decodeColorLyrics(Buffer.from(r.result.body));
    // Only kept lines receive translations; skipped lines stay byte-for-byte untouched.
    for (let i = 0; i < skipped.length; i++) {
      assert.strictEqual(dec.lines[i].words, skipped[i], "should stay untranslated: " + skipped[i]);
    }
    for (let i = 0; i < kept.length; i++) {
      assert.ok(dec.lines[skipped.length + i].words.endsWith("\n譯"), "should be translated: " + kept[i]);
    }
  });

  await test("reconstructs multi-sentence dj=1 line boundaries and falls back on <70% coverage without cooldown", async () => {
    // 1. Multi-sentence line split across sentences with an extra newline inside trans
    const multiInput = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Wait. Stop!"), makeLine(10, "Go home"), makeLine(20, "Stay here")],
    });
    const rMulti = await runScript({
      body: multiInput,
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({
          sentences: [
            { orig: "Wait. ", trans: "等等。\n" },
            { orig: "Stop!\n", trans: "停！\n" },
            { orig: "Go home\n", trans: "回家\n" },
            { orig: "Stay here", trans: "留下來" },
          ],
        }),
      }),
    });
    assert.strictEqual(rMulti.requests.length, 1);
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rMulti.result.body)).lines.map((l) => l.words),
      ["Wait. Stop!\n等等。 停！", "Go home\n回家", "Stay here\n留下來"],
    );

    // 2. Low coverage (2/4 = 50% < 70%) on android-at falls back without putting android-at in cooldown
    const store = {};
    const covInput = makeColorLyrics({
      language: "en",
      lines: [
        makeLine(0, "Line A"),
        makeLine(10, "Line B"),
        makeLine(20, "Line C"),
        makeLine(30, "Line D"),
      ],
    });
    const rCov = await runScript({
      store,
      body: covInput,
      translateHandler: (req, q) => {
        if (req.provider === "android-at") {
          return {
            status: 200,
            body: JSON.stringify({
              sentences: [
                { orig: "Line A\n", trans: "甲行\n" },
                { orig: "Line B\n", trans: "乙行\n" },
                { orig: "Garbled\nX\nY", trans: "亂序\n一\n二" },
              ],
            }),
          };
        }
        return {
          status: 200,
          body: defaultGoogleBody(req.provider, q, (l) => "譯:" + l),
        };
      },
    });
    assert.deepStrictEqual(rCov.requests.map((r) => r.provider), ["android-at", "ios-it"]);
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rCov.result.body)).lines.map((l) => l.words),
      ["Line A\n譯:Line A", "Line B\n譯:Line B", "Line C\n譯:Line C", "Line D\n譯:Line D"],
    );
    const saved = JSON.parse(store.spotify_lyrics_provider_v1);
    assert.strictEqual(saved.cooldowns["android-at"], undefined);
  });

  await test("batch splitting limits lines (30), raw chars (1200), and CJK URL-encoded length <= 1800 on GET, and runs batches in parallel", async () => {
    const jpChars = ["あ", "い", "う"];
    // Each 99-char Japanese line encodes to 891 chars: 2 lines fit (1785 <= 1800), 3 lines split into 2 batches (2 + 1) on GET.
    // End each line with a non-vocal kana so the multilingual vocalization filter does not skip these synthetic lines.
    const jpEnds = ["か", "き", "く"];
    const jpThree = jpChars.map((ch, idx) => makeLine(idx, ch.repeat(98) + jpEnds[idx]));
    const resJp = await runScript({
      store: { spotify_lyrics_provider_v1: JSON.stringify({ preferred: "ios-it", cooldowns: {} }) },
      body: makeColorLyrics({ language: "ja", lines: jpThree }),
    });
    assert.strictEqual(resJp.requests.length, 2);
    assert.strictEqual(extractQueries(resJp.requests[0]).length, 1);
    assert.strictEqual(extractQueries(resJp.requests[0])[0].split("\n").length, 2);
    assert.strictEqual(extractQueries(resJp.requests[1])[0].split("\n").length, 1);
    for (const r of resJp.requests) {
      const encodedQ = r.url.slice(r.url.indexOf("&q=") + 3);
      assert.ok(encodedQ.length <= 1800, "encoded q exceeded 1800: " + encodedQ.length);
    }

    // 6 unique 99-char Japanese lines -> 3 batches (2, 2, 2); verify all 3 run concurrently in 1 RTT on dict-chrome-ex GET
    const jpSix = Array.from({ length: 6 }, (_, idx) => makeLine(idx, jpChars[idx % jpChars.length].repeat(98) + idx));
    let inFlight = 0;
    let maxParallel = 0;
    const resPar = await runScript({
      store: { spotify_lyrics_provider_v1: JSON.stringify({ preferred: "dict-chrome-ex", cooldowns: {} }) },
      body: makeColorLyrics({ language: "ja", lines: jpSix }),
      translateHandler: (req, q) => {
        inFlight++;
        if (inFlight > maxParallel) maxParallel = inFlight;
        return new Promise((resolve) => {
          setTimeout(() => {
            inFlight--;
            resolve({ status: 200, body: defaultGoogleBody(req.provider, q) });
          }, 25);
        });
      },
    });
    assert.strictEqual(resPar.requests.length, 3);
    assert.strictEqual(maxParallel, 3);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resPar.result.body)).lines[5].words,
      jpChars[5 % 3].repeat(98) + "5\n[T]" + jpChars[5 % 3].repeat(98) + "5",
    );

    const tooLong = makeColorLyrics({ language: "en", lines: [makeLine(0, "x".repeat(4300))] });
    const resTooLong = await runScript({ body: tooLong });
    assert.strictEqual(resTooLong.requests.length, 0);
    assert.deepStrictEqual({ ...resTooLong.result }, {});
  });

  await test("remembers preferred provider and cools down failed provider across songs", async () => {
    const store = {};
    const r1 = await runScript({
      store,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Line A")] }),
      translateHandler: (req, q) => {
        if (req.provider === "android-at") return { status: 429, body: "limited" };
        return { status: 200, body: defaultGoogleBody(req.provider, q) };
      },
    });
    assert.deepStrictEqual(r1.requests.map((r) => r.provider), ["android-at", "ios-it"]);
    const saved = JSON.parse(store.spotify_lyrics_provider_v1);
    assert.strictEqual(saved.preferred, "ios-it");
    assert.ok(saved.cooldowns["android-at"] > Date.now());

    const r2 = await runScript({
      store,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Line B")] }),
    });
    assert.deepStrictEqual(r2.requests.map((r) => r.provider), ["ios-it"]);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r2.result.body)).lines[0].words, "Line B\n[T]Line B");
  });

  await test("cold-start staggered hedge races different host (ios-it) after 450ms and cancels stalled android-at without cooldown", async () => {
    const store = {};
    const started = Date.now();
    const res = await runScript({
      store,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Hedge me")] }),
      translateHandler: (req, q) => {
        if (req.provider === "android-at") return { hang: true };
        return new Promise((resolve) => {
          setTimeout(() => resolve({ status: 200, body: defaultGoogleBody(req.provider, q) }), 20);
        });
      },
    });
    const elapsed = Date.now() - started;
    assert.deepStrictEqual(res.requests.map((r) => r.provider), ["android-at", "ios-it"]);
    assert.ok(elapsed >= 400 && elapsed < 1200, "expected hedge win in 400-1200ms, got " + elapsed + "ms");
    assert.strictEqual(decodeColorLyrics(Buffer.from(res.result.body)).lines[0].words, "Hedge me\n[T]Hedge me");
    const saved = JSON.parse(store.spotify_lyrics_provider_v1);
    assert.strictEqual(saved.preferred, "ios-it");
    assert.strictEqual(saved.cooldowns["android-at"], undefined);
  });

  await test("local content-hashed translation cache avoids duplicate Google calls without storing track IDs or tokens", async () => {
    const store = {};
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hello cache")] });

    const r1 = await runScript({ store, body: song });
    assert.strictEqual(r1.requests.length, 1);
    assert.ok(store.spotify_lyrics_cache_v1);
    assert.ok(!store.spotify_lyrics_cache_v1.includes("TRACK123SECRET"));
    assert.ok(!store.spotify_lyrics_cache_v1.includes("secret-spotify-token"));

    const r2 = await runScript({ store, body: song });
    assert.strictEqual(r2.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r2.result.body)).lines[0].words, "Hello cache\n[T]Hello cache");
    assert.ok(r2.logs.some((l) => /via cache \(0 batch\(es\)/.test(l)), r2.logs.join("\n"));

    const r3 = await runScript({ store, body: song, argument: { lang: "ja" } });
    assert.strictEqual(r3.requests.length, 1);
    assert.ok(r3.requests[0].url.includes("tl=ja"));

    // Different source language produces a distinct cache key
    const songFr = makeColorLyrics({ language: "fr", lines: [makeLine(0, "Hello cache")] });
    const r4 = await runScript({ store, body: songFr });
    assert.strictEqual(r4.requests.length, 1);
    assert.ok(r4.requests[0].url.includes("sl=fr"));
  });

  await test("falls back to segment source matching when newline split count differs on gtx and skips empty-orig trailing segments", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "One"), makeLine(1, "Two")],
    });
    const { result } = await runScript({
      body: input,
      argument: { mode: "native" },
      translateHandler: (req) => {
        if (req.provider !== "gtx") return { status: 429, body: "limited" };
        return {
          status: 200,
          body: JSON.stringify([
            [
              ["一", "One\n"],
              ["二", "Two"],
              ["多餘", ""],
            ],
          ]),
        };
      },
    });
    assert.strictEqual(result.headers, undefined);
    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.deepStrictEqual(decoded.alternatives[0].lines, ["一", "二"]);
  });

  await test("$argument parsing maps zh-TW->zh-Hant, zh-CN->zh-Hans, ja->ja, and falls back on invalid/placeholder", async () => {
    const input = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });

    const objJa = await runScript({ body: input, argument: { lang: "ja", mode: "native" } });
    assert.ok(objJa.requests[0].url.includes("tl=ja"));
    assert.strictEqual(decodeColorLyrics(Buffer.from(objJa.result.body)).alternatives[0].language, "ja");

    const strZhCn = await runScript({ body: input, argument: "lang=zh-CN&mode=native" });
    assert.ok(strZhCn.requests[0].url.includes("tl=zh-CN"));
    const zhCnDec = decodeColorLyrics(Buffer.from(strZhCn.result.body));
    assert.strictEqual(zhCnDec.alternatives[0].language, "zh-Hans");
    assert.deepStrictEqual(zhCnDec.officialLanguages, ["zh-Hans"]);

    const strZhTw = await runScript({ body: input, argument: "lang=zh-TW&mode=native" });
    assert.ok(strZhTw.requests[0].url.includes("tl=zh-TW"));
    const zhTwDec = decodeColorLyrics(Buffer.from(strZhTw.result.body));
    assert.strictEqual(zhTwDec.alternatives[0].language, "zh-Hant");
    assert.deepStrictEqual(zhTwDec.officialLanguages, ["zh-Hant"]);

    const placeholder = await runScript({ body: input, argument: "lang={{{lang}}}&mode=native" });
    assert.ok(placeholder.requests[0].url.includes("tl=zh-TW"));

    const invalid = await runScript({ body: input, argument: "lang=../../evil&mode=native" });
    assert.ok(invalid.requests[0].url.includes("tl=zh-TW"));
  });

  await test("$argument mode parsing defaults to bilingual and accepts native/bilingual", async () => {
    const input = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });

    for (const arg of [undefined, "mode=bilingual", "mode={{{mode}}}", "mode=invalid"]) {
      const r = await runScript({ body: input, argument: arg });
      const dec = decodeColorLyrics(Buffer.from(r.result.body));
      assert.strictEqual(dec.lines[0].words, "Hi\n[T]Hi", String(arg));
      assert.strictEqual(dec.alternatives.length, 0, String(arg));
      assert.strictEqual(r.result.headers, undefined, String(arg));
    }

    for (const arg of ["mode=native", { mode: "NATIVE" }]) {
      const r = await runScript({ body: input, argument: arg });
      const dec = decodeColorLyrics(Buffer.from(r.result.body));
      assert.strictEqual(dec.lines[0].words, "Hi", JSON.stringify(arg));
      assert.strictEqual(dec.alternatives[0].language, "zh-Hant", JSON.stringify(arg));
      assert.strictEqual(r.result.headers, undefined, JSON.stringify(arg));
    }
  });

  await test("sets timeout units for Shadowrocket vs Loon and passes through within 3.2s hard budget when Google stalls", async () => {
    const input = makeColorLyrics({ language: "en", lines: [makeLine(0, "Slow")] });

    const sr = await runScript({ body: input, loon: false });
    assert.strictEqual(typeof sr.requests[0].timeout, "number");
    assert.ok(sr.requests[0].timeout >= 1 && sr.requests[0].timeout <= 2, "expected seconds timeout <= 2, got " + sr.requests[0].timeout);

    const ln = await runScript({ body: input, loon: true });
    assert.strictEqual(typeof ln.requests[0].timeout, "number");
    assert.ok(ln.requests[0].timeout >= 250 && ln.requests[0].timeout <= 1800, "expected ms timeout <= 1800, got " + ln.requests[0].timeout);

    const started = Date.now();
    const stalled = await runScript({
      body: input,
      translateHandler: () => ({ hang: true }),
    });
    const elapsed = Date.now() - started;
    assert.deepStrictEqual({ ...stalled.result }, {});
    assert.ok(elapsed >= 2700 && elapsed <= 4200, "expected ~3.2s budget exit, got " + elapsed + "ms");
    const errLog = stalled.logs.find((l) => /all providers failed/.test(l)) || "";
    assert.ok(errLog.includes("request timeout"), errLog);
    assert.ok(errLog.includes("budget exceeded"), errLog);
    assert.ok(/\(\d+ms\)/.test(errLog), errLog);
  });

  await test("skips same-language lyrics, non-200, empty body, and network/JSON failures safely", async () => {
    const enBody = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });

    const z1 = await runScript({ body: makeColorLyrics({ language: "z1", lines: [makeLine(0, "你好")] }) });
    assert.strictEqual(z1.requests.length, 0);
    assert.deepStrictEqual({ ...z1.result }, {});

    const non200 = await runScript({ status: 404, body: enBody });
    assert.strictEqual(non200.requests.length, 0);
    assert.deepStrictEqual({ ...non200.result }, {});

    const empty = await runScript({ body: Buffer.alloc(0) });
    assert.strictEqual(empty.requests.length, 0);
    assert.deepStrictEqual({ ...empty.result }, {});

    const netErr = await runScript({ body: enBody, translateHandler: () => new Error("network down") });
    assert.strictEqual(netErr.requests.length, 4);
    assert.deepStrictEqual({ ...netErr.result }, {});

    const badJson = await runScript({ body: enBody, translateHandler: () => ({ status: 200, body: "{bad json" }) });
    assert.strictEqual(badJson.requests.length, 4);
    assert.deepStrictEqual({ ...badJson.result }, {});
  });

  await test("Gemini primary (gemini-helium) uses header key, MINIMAL thinking, skips thought parts, isolates AI cache from MT cache", async () => {
    const store = {};
    const geminiKey = "AIzaTESTSECRETKEY12345";
    const song = makeColorLyrics({
      language: "en",
      lines: [
        makeLine(0, "I'll be your father figure"),
        makeLine(100, "I protect the family"),
      ],
    });

    // Seed Google Translate (mt) cache first and verify adding geminiKey bypasses it
    const mtFirst = await runScript({ store, body: song });
    assert.strictEqual(mtFirst.requests.length, 1);
    assert.strictEqual(mtFirst.requests[0].provider, "android-at");

    const aiRes = await runScript({
      store,
      body: song,
      argument: { geminiKey },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        assert.strictEqual(req.method, "POST");
        assert.strictEqual(req["auto-cookie"], false);
        assert.ok(!req.url.includes(geminiKey), "API key must never be in URL");
        assert.strictEqual(req.headers["x-goog-api-key"], geminiKey);
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.generationConfig.responseMimeType, "application/json");
        assert.ok(bodyObj.generationConfig.responseSchema);
        assert.strictEqual(bodyObj.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
        assert.strictEqual(bodyObj.generationConfig.thinkingBudget, undefined);
        assert.strictEqual(bodyObj.generationConfig.temperature, undefined);
        assert.strictEqual(bodyObj.generationConfig.topP, undefined);
        assert.strictEqual(bodyObj.generationConfig.topK, undefined);
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [
              {
                finishReason: "STOP",
                content: {
                  parts: [
                    { thought: true, text: '{"t":["ignored thought"]}' },
                    { text: JSON.stringify({ t: ["我會當你的靠山", "我罩著整個家族"] }) },
                  ],
                },
              },
            ],
          }),
        };
      },
    });
    assert.strictEqual(aiRes.requests.length, 1);
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(aiRes.result.body)).lines.map((l) => l.words),
      ["I'll be your father figure\n我會當你的靠山", "I protect the family\n我罩著整個家族"],
    );
    assert.ok(aiRes.logs.some((l) => /via gemini:gemini-helium \(1 batch\(es\)/.test(l)), aiRes.logs.join("\n"));
    assert.ok(aiRes.logs.every((l) => !l.includes(geminiKey)));
    assert.ok(!JSON.stringify(store).includes(geminiKey));

    // Second AI run hits AI cache with 0 HTTP requests
    const aiCached = await runScript({ store, body: song, argument: { geminiKey } });
    assert.strictEqual(aiCached.requests.length, 0);
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(aiCached.result.body)).lines.map((l) => l.words),
      ["I'll be your father figure\n我會當你的靠山", "I protect the family\n我罩著整個家族"],
    );
    assert.ok(aiCached.logs.some((l) => /via cache\(ai\) \(0 batch\(es\)/.test(l)), aiCached.logs.join("\n"));
  });

  await test("AI fallback chain obeys strict order (helium -> 4-hydrogen -> 3.5-flash-lite -> 3.1-flash-lite -> openrouter -> cloudflare) and persists cooldowns", async () => {
    const store = {};
    const geminiKey = "AIzaCHAINKEY999";
    const openrouterKey = "sk-or-v1-TESTORKEY888";
    const cfAccountId = "0123456789abcdef0123456789abcdef";
    const cfToken = "cfut_TESTTOKEN777";
    const arg = { geminiKey, openrouterKey, cfAccountId, cfToken };
    const song1 = makeColorLyrics({ language: "en", lines: [makeLine(0, "Step into my office")] });

    const r1 = await runScript({
      store,
      body: song1,
      argument: arg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-4-hydrogen") {
          const bodyObj = JSON.parse(req.body);
          assert.strictEqual(bodyObj.generationConfig.thinkingConfig.thinkingLevel, "LOW");
          assert.strictEqual(bodyObj.generationConfig.thinkingBudget, undefined);
          return { status: 429, body: JSON.stringify({ error: { message: "quota" } }) };
        }
        if (
          req.provider === "gemini:gemini-helium" ||
          req.provider === "gemini:gemini-3.5-flash-lite" ||
          req.provider === "gemini:gemini-3.1-flash-lite"
        ) {
          const bodyObj = JSON.parse(req.body);
          assert.strictEqual(bodyObj.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
          return { status: 429, body: JSON.stringify({ error: { message: "quota" } }) };
        }
        if (req.provider === "openrouter") {
          assert.strictEqual(req.headers.Authorization, "Bearer " + openrouterKey);
          const bodyObj = JSON.parse(req.body);
          assert.strictEqual(bodyObj.model, "google/gemma-4-26b-a4b-it:free");
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        assert.strictEqual(req.provider, "cloudflare");
        assert.ok(req.url.includes("/accounts/" + cfAccountId + "/ai/v1/chat/completions"));
        assert.strictEqual(req.headers.Authorization, "Bearer " + cfToken);
        const cfBody = JSON.parse(req.body);
        assert.strictEqual(cfBody.model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
        assert.deepStrictEqual(cfBody.options, { rejectIfBusy: true });
        return {
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: '{"t":["進我辦公室談"]}' } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      [
        "gemini:gemini-helium",
        "gemini:gemini-4-hydrogen",
        "gemini:gemini-3.5-flash-lite",
        "gemini:gemini-3.1-flash-lite",
        "openrouter",
        "cloudflare",
      ],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines[0].words,
      "Step into my office\n進我辦公室談",
    );
    const savedState = JSON.parse(store.spotify_lyrics_ai_state_v1);
    assert.ok(savedState.cooldowns["gemini:gemini-helium"] > Date.now());
    assert.ok(savedState.cooldowns["gemini:gemini-4-hydrogen"] > Date.now());
    assert.ok(savedState.cooldowns["gemini:gemini-3.5-flash-lite"] > Date.now());
    assert.ok(savedState.cooldowns["gemini:gemini-3.1-flash-lite"] > Date.now());
    assert.ok(savedState.cooldowns["openrouter:google/gemma-4-26b-a4b-it:free"] > Date.now());
    assert.strictEqual(savedState.cooldowns["cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast"], undefined);

    // Second song skips cooled-down Gemini & OpenRouter straight to Cloudflare
    const song2 = makeColorLyrics({ language: "en", lines: [makeLine(0, "Pure profit")] });
    const r2 = await runScript({
      store,
      body: song2,
      argument: arg,
      translateHandler: (req) => ({
        status: 200,
        body: JSON.stringify({ choices: [{ message: { content: '{"t":["純粹生意"]}' } }] }),
      }),
    });
    assert.deepStrictEqual(r2.requests.map((r) => r.provider), ["cloudflare"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r2.result.body)).lines[0].words,
      "Pure profit\n純粹生意",
    );
  });

  await test("falls back seamlessly to free Google Translate when all AI providers fail without poisoning AI cache", async () => {
    const store = {};
    const arg = {
      geminiKey: "AIzaFAIL1",
      openrouterKey: "sk-or-FAIL2",
      cfAccountId: "abcdef0123456789abcdef0123456789",
      cfToken: "cf_FAIL3",
    };
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Fallback line")] });
    const res = await runScript({
      store,
      body: song,
      argument: arg,
      translateHandler: (req, q) => {
        if (req.provider === "android-at") {
          return { status: 200, body: defaultGoogleBody(req.provider, q, () => "備援翻譯") };
        }
        return { status: 500, body: JSON.stringify({ error: { message: "down" } }) };
      },
    });
    assert.deepStrictEqual(
      res.requests.map((r) => r.provider),
      [
        "gemini:gemini-helium",
        "gemini:gemini-4-hydrogen",
        "gemini:gemini-3.5-flash-lite",
        "gemini:gemini-3.1-flash-lite",
        "openrouter",
        "cloudflare",
        "android-at",
      ],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(res.result.body)).lines[0].words,
      "Fallback line\n備援翻譯",
    );
    assert.ok(res.logs.some((l) => /AI fallback to Google Translate/.test(l)));

    // Only Google (mt) cache should exist; AI cache must NOT be poisoned with Google's translation
    const cacheObj = JSON.parse(store.spotify_lyrics_cache_v1);
    assert.strictEqual(Object.keys(cacheObj).length, 1);
  });

  await test("parses <think> and fenced JSON from OpenRouter, and handles Gemini RECITATION/mismatch without cooldown", async () => {
    const store = {};
    const arg = { geminiKey: "AIzaREC1", openrouterKey: "sk-or-THINK2" };
    const song = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Line one"), makeLine(10, "Line two")],
    });

    const r1 = await runScript({
      store,
      body: song,
      argument: arg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return {
            status: 200,
            body: JSON.stringify({
              candidates: [{ finishReason: "RECITATION", content: { parts: [{ text: '{"t":["a","b"]}' }] } }],
            }),
          };
        }
        if (req.provider === "gemini:gemini-4-hydrogen") {
          return {
            status: 200,
            body: JSON.stringify({
              candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
            }),
          };
        }
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          return {
            status: 200,
            body: JSON.stringify({
              candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"t":["only one"]}' }] } }],
            }),
          };
        }
        if (req.provider === "gemini:gemini-3.1-flash-lite") {
          return {
            status: 200,
            body: JSON.stringify({
              candidates: [{ finishReason: "STOP", content: { parts: [{ text: "not valid json" }] } }],
            }),
          };
        }
        return {
          status: 200,
          body: JSON.stringify({
            choices: [
              {
                message: {
                  content: '<think>reasoning trace</think>\n```json\n{"t":["第一句","第二句"]}\n```',
                },
              },
            ],
          }),
        };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      [
        "gemini:gemini-helium",
        "gemini:gemini-4-hydrogen",
        "gemini:gemini-3.5-flash-lite",
        "gemini:gemini-3.1-flash-lite",
        "openrouter",
      ],
    );
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines.map((l) => l.words),
      ["Line one\n第一句", "Line two\n第二句"],
    );
    const saved = store.spotify_lyrics_ai_state_v1
      ? JSON.parse(store.spotify_lyrics_ai_state_v1)
      : { cooldowns: {} };
    assert.strictEqual(saved.cooldowns["gemini:gemini-helium"], undefined);
    assert.strictEqual(saved.cooldowns["gemini:gemini-4-hydrogen"], undefined);
    assert.strictEqual(saved.cooldowns["gemini:gemini-3.5-flash-lite"], undefined);
    assert.strictEqual(saved.cooldowns["gemini:gemini-3.1-flash-lite"], undefined);
  });

  await test("ignores placeholders/incomplete CF config, reads QuanX $prefs, honors model overrides, and redacts secrets in logs", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Check secrets")] });

    // Placeholders, incomplete CF (missing token), invalid non-hex accountId -> pure Google Translate
    const rIgnored = await runScript({
      body: song,
      argument: "lang=zh-TW&mode=bilingual&geminiKey={{{geminiKey}}}&openrouterKey=&cfAccountId=not-hex-id&cfToken=tok",
    });
    assert.deepStrictEqual(rIgnored.requests.map((r) => rIgnored.requests.length ? r.provider : ""), ["android-at"]);

    // Incomplete CF (valid hex id without token) -> skipped
    const rCfPartial = await runScript({
      body: song,
      argument: { cfAccountId: "0123456789abcdef0123456789abcdef", cfToken: "" },
    });
    assert.deepStrictEqual(rCfPartial.requests.map((r) => r.provider), ["android-at"]);

    // QuanX $prefs lookup + custom model override + secret redaction when error echoes key
    const secretKey = "AIzaTOPSECRET_QX_KEY_42";
    const orSecret = "sk-or-TOPSECRET_QX_OR_42";
    const cfId = "fedcba9876543210fedcba9876543210";
    const cfSecret = "cfut_TOPSECRET_QX_42";
    const qxStore = {
      spotify_lyrics_gemini_key: secretKey,
      spotify_lyrics_gemini_model: "gemini-3.5-flash-lite",
      spotify_lyrics_openrouter_key: orSecret,
      spotify_lyrics_openrouter_model: "meta-llama/llama-4-scout:free",
      spotify_lyrics_cf_account_id: cfId,
      spotify_lyrics_cf_token: cfSecret,
      spotify_lyrics_cf_model: "@cf/zai-org/glm-4.7-flash",
    };
    const rQx = await runScript({
      quanX: true,
      store: qxStore,
      body: song,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          return new Error("upstream echoed " + secretKey);
        }
        if (req.provider === "gemini:gemini-4-hydrogen") {
          assert.strictEqual(JSON.parse(req.body).generationConfig.thinkingConfig.thinkingLevel, "LOW");
          return new Error("hydrogen fail");
        }
        if (req.provider === "openrouter") {
          assert.strictEqual(JSON.parse(req.body).model, "meta-llama/llama-4-scout:free");
          return new Error("bad key " + orSecret);
        }
        if (req.provider === "cloudflare") {
          assert.strictEqual(JSON.parse(req.body).model, "@cf/zai-org/glm-4.7-flash");
          return new Error("cf fail " + cfId + " " + cfSecret);
        }
        return { status: 200, body: defaultGoogleBody(req.provider, "Check secrets", () => "已保護") };
      },
    });
    assert.deepStrictEqual(
      rQx.requests.map((r) => r.provider),
      ["gemini:gemini-3.5-flash-lite", "openrouter", "cloudflare"],
    );
    // Explicit models were selected, so after all of them fail the original lyrics pass through (no Google Translate fallback).
    assert.deepStrictEqual({ ...rQx.result }, {});
    const allLogs = rQx.logs.join("\n");
    assert.ok(allLogs.includes("[redacted]"), allLogs);
    assert.ok(!allLogs.includes(secretKey), allLogs);
    assert.ok(!allLogs.includes(orSecret), allLogs);
    assert.ok(!allLogs.includes(cfId), allLogs);
    assert.ok(!allLogs.includes(cfSecret), allLogs);
  });

  await test("official zh-Hant and zh-Hans alternatives bypass AI quota", async () => {
    const aiArg = {
      geminiKey: "AIzaUNUSED",
      openrouterKey: "sk-or-UNUSED",
    };
    const withHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      alternatives: [makeAlternative("zh-Hant", ["你好"])],
    });
    const rHant = await runScript({ body: withHant, argument: aiArg });
    assert.strictEqual(rHant.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(rHant.result.body)).lines[0].words, "Hello\n你好");

    const withHans = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      alternatives: [makeAlternative("zh-Hans", ["你好"])],
    });
    const rHans = await runScript({
      body: withHans,
      argument: aiArg,
      translateHandler: (req, q) => {
        assert.strictEqual(req.provider, "android-at");
        assert.ok(req.url.includes("sl=zh-CN"));
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "你好") };
      },
    });
    assert.deepStrictEqual(rHans.requests.map((r) => r.provider), ["android-at"]);
    assert.strictEqual(decodeColorLyrics(Buffer.from(rHans.result.body)).lines[0].words, "Hello\n你好");
  });

  await test("parses quoted $argument, none/off/- sentinels, spaces, case-insensitive keys, and JSON-string $argument", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hello world")] });
    const geminiKey = "AIzaQUOTED123";
    const rQuoted = await runScript({
      body: song,
      argument: '"lang=zh-TW&mode=bilingual&geminiKey=' + geminiKey + '&openrouterKey=none&cfAccountId=none&cfToken=none"',
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        assert.strictEqual(req.headers["x-goog-api-key"], geminiKey);
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["哈囉世界"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(rQuoted.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.ok(
      rQuoted.logs.some((l) =>
        l.includes("ai=[gemini:gemini-helium,gemini:gemini-4-hydrogen,gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite]"),
      ),
      rQuoted.logs.join("\n"),
    );
    assert.ok(rQuoted.logs.every((l) => !l.includes(geminiKey)), rQuoted.logs.join("\n"));

    const rSentinels = await runScript({
      body: song,
      argument: " lang = zh-TW & mode = bilingual & GEMINIKEY = off & openrouterkey = - ",
    });
    assert.deepStrictEqual(rSentinels.requests.map((r) => rSentinels.requests.length ? r.provider : ""), ["android-at"]);
    assert.ok(rSentinels.logs.some((l) => l.includes("ai=none")), rSentinels.logs.join("\n"));

    const jsonKey = "AIzaJSONKEY9";
    const rJsonArg = await runScript({
      body: song,
      argument: JSON.stringify({ geminiKey: jsonKey }),
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        assert.strictEqual(req.headers["x-goog-api-key"], jsonKey);
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["哈囉世界"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(rJsonArg.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.ok(rJsonArg.logs.every((l) => !l.includes(jsonKey)), rJsonArg.logs.join("\n"));
  });

  await test("emits safe config warnings for wrapped braces, invalid cfAccountId, and incomplete Cloudflare config without leaking secrets", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Warn me")] });
    const wrappedSecret = "AIzaWRAPPED_SECRET";
    const cfSecret = "cf_SECRET";
    const res = await runScript({
      body: song,
      argument:
        '"lang=zh-TW&mode=bilingual&geminiKey={{{' +
        wrappedSecret +
        '}}}&cfAccountId=nothex&cfToken=' +
        cfSecret +
        '"',
    });
    assert.deepStrictEqual(res.requests.map((r) => r.provider), ["android-at"]);
    assert.ok(res.logs.some((l) => l.includes("ai=none")), res.logs.join("\n"));
    const warnLog = res.logs.find((l) => l.includes("config warning:")) || "";
    assert.ok(warnLog.includes("geminiKey wrapped in {{{...}}}"), warnLog);
    assert.ok(warnLog.includes("invalid cfAccountId format"), warnLog);
    assert.ok(warnLog.includes("cloudflare requires both cfAccountId and cfToken"), warnLog);
    const allLogs = res.logs.join("\n");
    assert.ok(!allLogs.includes(wrappedSecret), allLogs);
    assert.ok(!allLogs.includes(cfSecret), allLogs);
  });

  await test("extracts sanitized non-200 AI HTTP error details, redacts secrets, persists cooldowns, and falls back to Google Translate", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Test error")] });
    const geminiKey = "AIzaERRKEY";
    const cfAccountId = "0123456789abcdef0123456789abcdef";
    const cfToken = "cf_ERRTOK";
    const store = {};
    const res = await runScript({
      store,
      body: song,
      argument: { geminiKey, cfAccountId, cfToken },
      translateHandler: (req, q) => {
        if (req.provider === "gemini:gemini-helium") {
          return {
            status: 400,
            body: JSON.stringify({
              error: { message: "Model payload rejected for " + geminiKey },
            }),
          };
        }
        if (req.provider === "gemini:gemini-4-hydrogen") {
          return {
            status: 503,
            body: JSON.stringify({ error: { message: "service overloaded" } }),
          };
        }
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          return {
            status: 404,
            body: JSON.stringify({ error: { message: "model temporarily unavailable" } }),
          };
        }
        if (req.provider === "gemini:gemini-3.1-flash-lite") {
          return {
            status: 429,
            body: JSON.stringify({ error: { message: "rate limit exceeded" } }),
          };
        }
        if (req.provider === "cloudflare") {
          return {
            status: 429,
            body: JSON.stringify({ errors: [{ message: "daily neurons limit reached" }] }),
          };
        }
        assert.strictEqual(req.provider, "android-at");
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "測試錯誤") };
      },
    });
    assert.deepStrictEqual(
      res.requests.map((r) => r.provider),
      [
        "gemini:gemini-helium",
        "gemini:gemini-4-hydrogen",
        "gemini:gemini-3.5-flash-lite",
        "gemini:gemini-3.1-flash-lite",
        "cloudflare",
        "android-at",
      ],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(res.result.body)).lines[0].words,
      "Test error\n測試錯誤",
    );
    const fbLog = res.logs.find((l) => l.includes("AI fallback to Google Translate")) || "";
    assert.ok(fbLog.includes("HTTP 400: Model payload rejected"), fbLog);
    assert.ok(fbLog.includes("[redacted]"), fbLog);
    assert.ok(!fbLog.includes(geminiKey), fbLog);
    assert.ok(fbLog.includes("HTTP 503: service overloaded"), fbLog);
    assert.ok(fbLog.includes("HTTP 404: model temporarily unavailable"), fbLog);
    assert.ok(fbLog.includes("HTTP 429: daily neurons limit reached"), fbLog);
    const saved = JSON.parse(store.spotify_lyrics_ai_state_v1);
    assert.ok(saved.cooldowns["gemini:gemini-helium"] > Date.now());
    assert.ok(saved.cooldowns["gemini:gemini-4-hydrogen"] > Date.now());
    assert.ok(saved.cooldowns["gemini:gemini-3.5-flash-lite"] > Date.now());
    assert.ok(saved.cooldowns["gemini:gemini-3.1-flash-lite"] > Date.now());
    assert.ok(saved.cooldowns["cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast"] > Date.now());
  });

  await test("Gemini region/auth error (400 location/key or 401/403) fast-fails Gemini group straight to OpenRouter -> Cloudflare", async () => {
    const store = {};
    const geminiKey = "AIzaGEO_SECRET";
    const openrouterKey = "sk-or-GEO";
    const cfAccountId = "0123456789abcdef0123456789abcdef";
    const cfToken = "cf_GEO";
    const arg = { showModel: "true", geminiKey, openrouterKey, cfAccountId, cfToken };
    const song1 = makeColorLyrics({ language: "en", lines: [makeLine(0, "Geo blocked")] });
    const r1 = await runScript({
      store,
      body: song1,
      argument: arg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return {
            status: 400,
            body: JSON.stringify({
              error: { message: "User location is not supported for API key " + geminiKey },
            }),
          };
        }
        if (req.provider === "openrouter") {
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        assert.strictEqual(req.provider, "cloudflare");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["地區受限改走CF"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines[0].words,
      "Geo blocked\n地區受限改走CF  〔Cloudflare Llama 3.3〕",
    );
    assert.ok(r1.logs.every((l) => !l.includes(geminiKey)), r1.logs.join("\n"));
    const saved = JSON.parse(store.spotify_lyrics_ai_state_v1);
    const minCd = Date.now() + 5 * 60 * 1000;
    assert.ok(saved.cooldowns["gemini:gemini-helium"] > minCd);
    assert.ok(saved.cooldowns["gemini:gemini-4-hydrogen"] > minCd);
    assert.ok(saved.cooldowns["gemini:gemini-3.5-flash-lite"] > minCd);
    assert.ok(saved.cooldowns["gemini:gemini-3.1-flash-lite"] > minCd);

    const song2 = makeColorLyrics({ language: "en", lines: [makeLine(0, "Next geo song")] });
    const r2 = await runScript({
      store,
      body: song2,
      argument: arg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "cloudflare");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["第二首走CF"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(r2.requests.map((r) => r.provider), ["cloudflare"]);

    const rAuth = await runScript({
      store: {},
      body: song1,
      argument: { showModel: "true", geminiKey: "AIzaBADKEY", openrouterKey },
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return { status: 403, body: JSON.stringify({ error: { message: "API key invalid" } }) };
        }
        assert.strictEqual(req.provider, "openrouter");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["改走OpenRouter"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rAuth.requests.map((r) => r.provider), ["gemini:gemini-helium", "openrouter"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rAuth.result.body)).lines[0].words,
      "Geo blocked\n改走OpenRouter  〔OpenRouter Gemma 4 26B〕",
    );
  });

  await test("Tier-reserved AI budget prevents stalling Gemini from starving flash-lite, OpenRouter, and Cloudflare", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Budget cascade")] });

    // Case A: heavy Gemini timeout immediately skips remaining heavy models, persists cooldown mid-flight,
    // and recovers via fast gemini-3.5-flash-lite
    const storeA = {};
    let nowA = 1_700_000_000_000;
    const resA = await runScript({
      loon: true,
      store: storeA,
      body: song,
      nowFn: () => nowA,
      argument: {
        showModel: "true",
        geminiKey: "AIzaSLOW",
        openrouterKey: "sk-or-SLOW",
        cfAccountId: "0123456789abcdef0123456789abcdef",
        cfToken: "cf_FAST",
      },
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          assert.strictEqual(req.timeout, 4000);
          nowA += 4000;
          return new Error("request timeout");
        }
        assert.strictEqual(req.provider, "gemini:gemini-3.5-flash-lite");
        assert.strictEqual(req.timeout, 3500);
        // Verify cooldown was already persisted BEFORE returning from the loop
        const midState = JSON.parse(storeA.spotify_lyrics_ai_state_v1);
        assert.ok(midState.cooldowns["gemini:gemini-helium"] > nowA);
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["極速切回Lite"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(
      resA.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "gemini:gemini-3.5-flash-lite"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resA.result.body)).lines[0].words,
      "Budget cascade\n極速切回Lite  〔Gemini 3.5 Flash-Lite〕",
    );
    assert.ok(resA.logs.some((l) => l.includes("AI recovered via gemini:gemini-3.5-flash-lite")), resA.logs.join("\n"));
    const savedA = JSON.parse(storeA.spotify_lyrics_ai_state_v1);
    assert.strictEqual(savedA.cooldowns["gemini:gemini-4-hydrogen"], undefined);

    // Case B: both helium and 3.5-flash-lite time out -> still reserves 2500ms each for OpenRouter -> Cloudflare
    const storeB = {};
    let nowB = 1_700_000_000_000;
    const resB = await runScript({
      loon: true,
      store: storeB,
      body: song,
      nowFn: () => nowB,
      argument: {
        showModel: "true",
        geminiKey: "AIzaSLOW",
        openrouterKey: "sk-or-SLOW",
        cfAccountId: "0123456789abcdef0123456789abcdef",
        cfToken: "cf_FAST",
      },
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          assert.strictEqual(req.timeout, 4000);
          nowB += 4000;
          return new Error("request timeout");
        }
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          assert.strictEqual(req.timeout, 3500);
          nowB += 3500;
          return new Error("request timeout");
        }
        if (req.provider === "openrouter") {
          assert.strictEqual(req.timeout, 2500);
          nowB += 2500;
          return new Error("request timeout");
        }
        assert.strictEqual(req.provider, "cloudflare");
        assert.strictEqual(req.timeout, 2500);
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["保底預算成功"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(
      resB.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "gemini:gemini-3.5-flash-lite", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resB.result.body)).lines[0].words,
      "Budget cascade\n保底預算成功  〔Cloudflare Llama 3.3〕",
    );
    const savedB = JSON.parse(storeB.spotify_lyrics_ai_state_v1);
    assert.ok(savedB.cooldowns["gemini:gemini-helium"] > nowB);
    assert.ok(savedB.cooldowns["gemini:gemini-3.5-flash-lite"] > nowB);
    assert.ok(savedB.cooldowns["openrouter:google/gemma-4-26b-a4b-it:free"] > nowB);
    assert.strictEqual(savedB.cooldowns["gemini:gemini-4-hydrogen"], undefined);
    assert.strictEqual(savedB.cooldowns["gemini:gemini-3.1-flash-lite"], undefined);
    assert.strictEqual(savedB.cooldowns["cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast"], undefined);
  });

  await test("cache=false disables AI and Google Translate caching and automatically clears existing spotify_lyrics_cache_v1", async () => {
    const store = {};
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "No cache please")] });

    // Seed Google Translate cache with default cache=true
    const mt1 = await runScript({ store, body: song });
    assert.strictEqual(mt1.requests.length, 1);
    assert.ok(store.spotify_lyrics_cache_v1 && store.spotify_lyrics_cache_v1.length > 0);
    assert.ok(mt1.logs.some((l) => l.includes("cache=on")), mt1.logs.join("\n"));

    // Second run hits cache
    const mtCached = await runScript({ store, body: song });
    assert.strictEqual(mtCached.requests.length, 0);

    // cache=false bypasses cache, clears existing store entry, and does not write back
    const mtOff = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&cache=false",
    });
    assert.strictEqual(mtOff.requests.length, 1);
    assert.strictEqual(store.spotify_lyrics_cache_v1, "");
    assert.ok(mtOff.logs.some((l) => l.includes("cache=off")), mtOff.logs.join("\n"));

    // AI calls with cache=false hit Gemini on both runs and keep cache empty
    const geminiHandler = () => ({
      status: 200,
      body: JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["不快取測試"] }) }] } }],
      }),
    });
    const ai1 = await runScript({
      store,
      body: song,
      argument: { geminiKey: "AIzaNOCACHE", cache: "false" },
      translateHandler: geminiHandler,
    });
    assert.deepStrictEqual(ai1.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.strictEqual(store.spotify_lyrics_cache_v1, "");

    const ai2 = await runScript({
      store,
      body: song,
      argument: { geminiKey: "AIzaNOCACHE", cache: "false" },
      translateHandler: geminiHandler,
    });
    assert.deepStrictEqual(ai2.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.strictEqual(store.spotify_lyrics_cache_v1, "");

    // Quantumult X $prefs key spotify_lyrics_cache=false also disables and clears cache
    const qxStore = {
      spotify_lyrics_cache_v1: '{"stale":{"at":1,"lines":["old"],"by":"android-at"}}',
      spotify_lyrics_cache: "false",
    };
    const qxRes = await runScript({ quanX: true, store: qxStore, body: song });
    assert.strictEqual(qxRes.requests.length, 1);
    assert.strictEqual(qxStore.spotify_lyrics_cache_v1, "");
    assert.ok(qxRes.logs.some((l) => l.includes("cache=off")), qxRes.logs.join("\n"));
  });

  await test("clearCache one-shot clears translated cache while keeping cache on, re-arms after toggle-off or new token, works in Loon and QuanX, and preserves AI/provider state", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Fresh start")] });
    const store = {};
    const first = await runScript({
      store,
      body: song,
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "第一次翻譯") }),
    });
    assert.strictEqual(first.requests.length, 1);
    assert.ok(store.spotify_lyrics_cache_v1.includes("第一次翻譯"));
    assert.strictEqual(first.notifications.length, 0);

    const preservedAiState = JSON.stringify({
      cooldowns: { "gemini:gemini-helium": 9999999999999 },
      ver: SCRIPT_VERSION,
      cfg: aiStateFingerprint([]),
    });
    store.spotify_lyrics_ai_state_v1 = preservedAiState;
    const providerStateBefore = store.spotify_lyrics_provider_v1;
    const hit = await runScript({ store, body: song });
    assert.strictEqual(hit.requests.length, 0);

    // clearCache=true with cache=true: old cache is dropped before lookup, the same request re-translates,
    // fresh result is cached again, and the user gets one notification.
    const cleared = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true",
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "清除後重譯") }),
    });
    assert.strictEqual(cleared.requests.length, 1);
    assert.ok(cleared.logs.some((l) => l.includes("cache=on")), cleared.logs.join("\n"));
    assert.ok(
      cleared.logs.some((l) => l.includes("clearCache one-shot cleared 1 cached translation(s)")),
      cleared.logs.join("\n"),
    );
    assert.strictEqual(cleared.notifications.length, 1);
    assert.ok(cleared.notifications[0].includes("已清除 1 筆翻譯快取"), cleared.notifications[0]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(cleared.result.body)).lines[0].words,
      "Fresh start\n清除後重譯  〔Google 翻譯〕",
    );
    assert.ok(store.spotify_lyrics_cache_v1.includes("清除後重譯"));
    assert.ok(!store.spotify_lyrics_cache_v1.includes("第一次翻譯"));
    assert.strictEqual(store.spotify_lyrics_clear_cache_state_v1, "true");
    assert.strictEqual(store.spotify_lyrics_ai_state_v1, preservedAiState);
    assert.strictEqual(store.spotify_lyrics_provider_v1, providerStateBefore);

    // Leaving clearCache=true does not keep wiping cache: the next request is a cache hit and sends no notification.
    const stillOn = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true",
    });
    assert.strictEqual(stillOn.requests.length, 0);
    assert.strictEqual(stillOn.notifications.length, 0);
    assert.ok(!stillOn.logs.some((l) => l.includes("clearCache one-shot cleared")));
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(stillOn.result.body)).lines[0].words,
      "Fresh start\n清除後重譯  〔Google 翻譯·快取〕",
    );

    // Turning the toggle/param off only re-arms it; it does not clear cached translations by itself.
    const toggledOff = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false",
    });
    assert.strictEqual(toggledOff.requests.length, 0);
    assert.strictEqual(store.spotify_lyrics_clear_cache_state_v1, "");

    // Turning it on again clears once more, even though the token is the same "true" as before.
    const clearedAgain = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true",
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "再清一次") }),
    });
    assert.strictEqual(clearedAgain.requests.length, 1);
    assert.strictEqual(clearedAgain.notifications.length, 1);
    assert.ok(store.spotify_lyrics_cache_v1.includes("再清一次"));

    // A fresh nonce triggers another clear without first toggling off (handy for Surge/Shadowrocket text params).
    const nonce = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=clear2",
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "新令牌重譯") }),
    });
    assert.strictEqual(nonce.requests.length, 1);
    assert.strictEqual(nonce.notifications.length, 1);
    assert.ok(store.spotify_lyrics_cache_v1.includes("新令牌重譯"));
    assert.strictEqual(store.spotify_lyrics_clear_cache_state_v1, "clear2");

    // Unresolved {{{clearCache}}} placeholder is ignored and never wipes the cache.
    const placeholder = await runScript({
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache={{{clearCache}}}",
    });
    assert.strictEqual(placeholder.requests.length, 0);
    assert.strictEqual(placeholder.notifications.length, 0);
    assert.ok(store.spotify_lyrics_cache_v1.includes("新令牌重譯"));

    // Clearing an already-empty cache still re-translates normally and reports zero cleared entries.
    const emptyStore = {};
    const emptyClear = await runScript({
      store: emptyStore,
      body: song,
      argument: "clearCache=true",
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "空快取重譯") }),
    });
    assert.strictEqual(emptyClear.requests.length, 1);
    assert.ok(
      emptyClear.logs.some((l) => l.includes("clearCache one-shot cleared 0 cached translation(s)")),
      emptyClear.logs.join("\n"),
    );
    assert.strictEqual(emptyClear.notifications.length, 1);
    assert.ok(emptyClear.notifications[0].includes("翻譯快取已是空的"), emptyClear.notifications[0]);

    // Loon native boolean switches: on clears once, staying on hits cache, off re-arms, on clears again.
    const loonStore = {};
    const translateAs = (label) => (req, q) => ({
      status: 200,
      body: defaultGoogleBody(req.provider, q, () => label),
    });
    const loonOn = await runScript({
      loon: true,
      store: loonStore,
      body: song,
      argument: { showModel: "true", cache: true, clearCache: true },
      translateHandler: translateAs("Loon第一次"),
    });
    assert.strictEqual(loonOn.requests.length, 1);
    assert.ok(loonStore.spotify_lyrics_cache_v1.includes("Loon第一次"));
    const loonStillOn = await runScript({
      loon: true,
      store: loonStore,
      body: song,
      argument: { showModel: "true", cache: true, clearCache: true },
    });
    assert.strictEqual(loonStillOn.requests.length, 0);
    assert.strictEqual(loonStillOn.notifications.length, 0);
    const loonOff = await runScript({
      loon: true,
      store: loonStore,
      body: song,
      argument: { showModel: "true", cache: true, clearCache: false },
    });
    assert.strictEqual(loonOff.requests.length, 0);
    assert.strictEqual(loonStore.spotify_lyrics_clear_cache_state_v1, "");
    const loonAgain = await runScript({
      loon: true,
      store: loonStore,
      body: song,
      argument: { showModel: "true", cache: true, clearCache: true },
      translateHandler: translateAs("Loon第二次"),
    });
    assert.strictEqual(loonAgain.requests.length, 1);
    assert.strictEqual(loonAgain.notifications.length, 1);
    assert.ok(loonStore.spotify_lyrics_cache_v1.includes("Loon第二次"));

    // Quantumult X $prefs: spotify_lyrics_clear_cache=true clears once; false re-arms.
    const qxStore = {};
    await runScript({ quanX: true, store: qxStore, body: song });
    assert.ok(qxStore.spotify_lyrics_cache_v1);
    qxStore.spotify_lyrics_clear_cache = "true";
    const qxClear = await runScript({
      quanX: true,
      store: qxStore,
      body: song,
      translateHandler: translateAs("QX清除重譯"),
    });
    assert.strictEqual(qxClear.requests.length, 1);
    assert.strictEqual(qxClear.notifications.length, 1);
    assert.ok(qxStore.spotify_lyrics_cache_v1.includes("QX清除重譯"));
    assert.strictEqual(qxStore.spotify_lyrics_clear_cache_state_v1, "true");
    const qxHit = await runScript({ quanX: true, store: qxStore, body: song });
    assert.strictEqual(qxHit.requests.length, 0);
    qxStore.spotify_lyrics_clear_cache = "false";
    const qxOff = await runScript({ quanX: true, store: qxStore, body: song });
    assert.strictEqual(qxOff.requests.length, 0);
    assert.strictEqual(qxStore.spotify_lyrics_clear_cache_state_v1, "");
    qxStore.spotify_lyrics_clear_cache = "true";
    const qxAgain = await runScript({
      quanX: true,
      store: qxStore,
      body: song,
      translateHandler: translateAs("QX再次清除"),
    });
    assert.strictEqual(qxAgain.requests.length, 1);
    assert.ok(qxStore.spotify_lyrics_cache_v1.includes("QX再次清除"));
  });

  await test("AI cooldown state persists last error reason and resetAi one-shot clears cooldowns without requiring a reinstall", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Cooldown reason")] });
    const store = {};
    const grokSecret = "xai-COOLDOWN_SECRET";
    const baseArg = { showModel: "true", cache: "false", grokKey: grokSecret, grokModel: "grok-4.7" };
    let grokCalls = 0;
    const handler = (req, q) => {
      if (req.provider === "grok") {
        grokCalls++;
        if (grokCalls === 1) {
          return {
            status: 401,
            body: JSON.stringify({ error: { message: "Invalid API key " + grokSecret } }),
          };
        }
        return grokResponse('{"t":["重置後Grok成功"]}');
      }
      return { status: 200, body: defaultGoogleBody(req.provider, q, () => "第一次降級") };
    };

    const first = await runScript({ store, body: song, argument: baseArg, translateHandler: handler });
    assert.deepStrictEqual(first.requests.map((r) => r.provider), ["grok"]);
    // Explicit grokModel disables the Google Translate fallback: failure keeps original lyrics and shows the reason as a notification.
    assert.deepStrictEqual({ ...first.result }, {});
    assert.strictEqual(first.notifications.length, 1);
    assert.ok(first.notifications[0].includes("AI 翻譯失敗"), first.notifications[0]);
    assert.ok(first.notifications[0].includes("HTTP 401"), first.notifications[0]);
    assert.ok(first.notifications[0].includes("[redacted]"), first.notifications[0]);
    assert.ok(!first.notifications[0].includes(grokSecret), first.notifications[0]);
    const saved1 = JSON.parse(store.spotify_lyrics_ai_state_v1);
    assert.ok(saved1.cooldowns["grok:grok-4.7"] > Date.now() + 5 * 60 * 1000);
    assert.ok(saved1.errors["grok:grok-4.7"].includes("HTTP 401"), saved1.errors["grok:grok-4.7"]);
    assert.ok(saved1.errors["grok:grok-4.7"].includes("[redacted]"), saved1.errors["grok:grok-4.7"]);
    assert.ok(!saved1.errors["grok:grok-4.7"].includes(grokSecret));
    assert.ok(!JSON.stringify(store).includes(grokSecret));

    // Next song skips the cooled-down provider but now reports WHY it is cooling down.
    const second = await runScript({ store, body: song, argument: baseArg, translateHandler: handler });
    assert.strictEqual(grokCalls, 1);
    assert.strictEqual(second.requests.length, 0);
    assert.deepStrictEqual({ ...second.result }, {});
    assert.ok(
      second.logs.some((l) => l.includes("grok:grok-4.7: cooldown (last error:") && l.includes("HTTP 401")),
      second.logs.join("\n"),
    );
    assert.ok(!second.logs.join("\n").includes(grokSecret));

    // resetAi=true clears the cooldown state before this request, so Grok is attempted again immediately.
    const third = await runScript({
      store,
      body: song,
      argument: Object.assign({}, baseArg, { resetAi: "true" }),
      translateHandler: handler,
    });
    assert.strictEqual(grokCalls, 2);
    assert.deepStrictEqual(third.requests.map((r) => r.provider), ["grok"]);
    assert.ok(third.logs.some((l) => l.includes("resetAi one-shot cleared AI cooldown state")));
    assert.strictEqual(third.notifications.length, 1);
    assert.ok(third.notifications[0].includes("已重置 AI 冷卻狀態"));
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(third.result.body)).lines[0].words,
      "Cooldown reason\n重置後Grok成功  〔Grok grok-4.7〕",
    );
    assert.strictEqual(store.spotify_lyrics_ai_state_v1, "");
    assert.strictEqual(store.spotify_lyrics_reset_ai_state_v1, "true");

    // Auto mode: single-provider Cloudflare is bounded by the 12.5s AI deadline (min of 15s cap and 12.5s remaining).
    const cfSong = makeColorLyrics({ language: "en", lines: [makeLine(0, "Cloudflare slow")] });
    let cfTimeout = null;
    const cfRes = await runScript({
      loon: true,
      store: {},
      body: cfSong,
      argument: { cfAccountId: "0123456789abcdef0123456789abcdef", cfToken: "cf_TIMEOUT" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "cloudflare");
        cfTimeout = req.timeout;
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["CF慢但成功"]}' } }] }),
        };
      },
    });
    assert.ok(cfTimeout >= 12400 && cfTimeout <= 12500, "expected ~12500ms, got " + cfTimeout);
    assert.deepStrictEqual(cfRes.requests.map((r) => r.provider), ["cloudflare"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(cfRes.result.body)).lines[0].words,
      "Cloudflare slow\nCF慢但成功",
    );

    // Auto mode: single-provider OpenRouter is bounded by the 12.5s AI deadline (min of 15s cap and 12.5s remaining).
    let orTimeout = null;
    const orRes = await runScript({
      loon: true,
      store: {},
      body: cfSong,
      argument: { openrouterKey: "sk-or-AUTO-TIMEOUT" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        assert.strictEqual(JSON.parse(req.body).model, "google/gemma-4-26b-a4b-it:free");
        orTimeout = req.timeout;
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["OR慢但成功"]}' } }] }),
        };
      },
    });
    assert.ok(orTimeout >= 12400 && orTimeout <= 12500, "expected ~12500ms, got " + orTimeout);
    assert.deepStrictEqual(orRes.requests.map((r) => r.provider), ["openrouter"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(orRes.result.body)).lines[0].words,
      "Cloudflare slow\nOR慢但成功",
    );
  });

  await test("stale AI cooldowns are invalidated after script upgrade or config change, OpenRouter upstream 429 cools down 60s, and daily free-tier 429 cools down 60m", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Cooldown invalidation")] });
    const grokArg = { showModel: "true", cache: "false", grokKey: "xai-COOLDOWN-VERSION", grokModel: "grok-4.7" };

    // Legacy state from an older script (no ver/cfg) must not block the first request after upgrading.
    const store = {};
    store.spotify_lyrics_ai_state_v1 = JSON.stringify({
      cooldowns: { "grok:grok-4.7": 9999999999999 },
      errors: { "grok:grok-4.7": "HTTP 429: old failure" },
    });
    const first = await runScript({
      loon: true,
      store,
      body: song,
      argument: grokArg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["升級後立即重試"]}');
      },
    });
    assert.deepStrictEqual(first.requests.map((r) => r.provider), ["grok"]);
    assert.ok(
      first.logs.some((l) =>
        l.includes("ignoring AI cooldowns from previous script/config (legacy -> " + SCRIPT_VERSION + ")"),
      ),
      first.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(first.result.body)).lines[0].words,
      "Cooldown invalidation\n升級後立即重試  〔Grok grok-4.7〕",
    );
    const upgraded = JSON.parse(store.spotify_lyrics_ai_state_v1);
    assert.strictEqual(upgraded.ver, SCRIPT_VERSION);
    assert.strictEqual(upgraded.cfg, aiStateFingerprint(["grok:grok-4.7"], { explicit: true }));
    assert.deepStrictEqual(upgraded.cooldowns, {});

    // Same script version + same config: a stored cooldown still skips the provider on later songs.
    const failStore = {};
    let now = 1_700_000_000_000;
    const failed = await runScript({
      loon: true,
      store: failStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
      },
    });
    assert.deepStrictEqual(failed.requests.map((r) => r.provider), ["grok"]);
    const savedGrok = JSON.parse(failStore.spotify_lyrics_ai_state_v1);
    assert.ok(savedGrok.cooldowns["grok:grok-4.7"] >= now + 5 * 60 * 1000);
    assert.strictEqual(savedGrok.ver, SCRIPT_VERSION);
    const skipped = await runScript({
      loon: true,
      store: failStore,
      body: song,
      nowFn: () => now + 1000,
      argument: grokArg,
      translateHandler: () => {
        throw new Error("should not call grok while cooled down");
      },
    });
    assert.strictEqual(skipped.requests.length, 0);
    assert.ok(
      skipped.logs.some((l) => l.includes("cooldown (last error: HTTP 429: rate limited)")),
      skipped.logs.join("\n"),
    );

    // Changing the active provider/model list changes the fingerprint, so the old cooldown is ignored.
    const afterConfigChange = await runScript({
      loon: true,
      store: failStore,
      body: song,
      nowFn: () => now + 2000,
      argument: Object.assign({}, grokArg, { vercelKey: "vck_FRESH" }),
      translateHandler: (req) => {
        if (req.provider === "grok") return grokResponse('{"t":["改設定後重試"]}');
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(afterConfigChange.requests.map((r) => r.provider), ["grok"]);
    assert.ok(
      afterConfigChange.logs.some((l) => l.includes("ignoring AI cooldowns from previous script/config (config changed)")),
      afterConfigChange.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(afterConfigChange.result.body)).lines[0].words,
      "Cooldown invalidation\n改設定後重試  〔Grok grok-4.7〕",
    );

    // OpenRouter upstream 429 (transient provider limit): 60s cooldown instead of 5 minutes.
    const orArg = {
      showModel: "true",
      cache: "false",
      strictModel: "true",
      useGrok: false,
      grokKey: "xai-OLD",
      grokModel: "grok-4.7",
      openrouterKey: "sk-or-CD",
    };
    const orNow = 1_700_000_000_000;
    const orStore = {};
    const upstream429 = await runScript({
      loon: true,
      store: orStore,
      body: song,
      nowFn: () => orNow,
      argument: orArg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        return {
          status: 429,
          body: JSON.stringify({
            error: {
              code: 429,
              message: "Provider returned error",
              metadata: { provider_name: "Google AI Studio", error_type: "rate_limit_exceeded" },
            },
          }),
        };
      },
    });
    assert.deepStrictEqual(upstream429.requests.map((r) => r.provider), ["openrouter"]);
    const savedUpstream = JSON.parse(orStore.spotify_lyrics_ai_state_v1);
    const upstreamKey = "openrouter:google/gemma-4-26b-a4b-it:free";
    const upstreamExp = savedUpstream.cooldowns[upstreamKey];
    assert.ok(
      upstreamExp >= orNow + 55000 && upstreamExp <= orNow + 65000,
      "expected ~60s cooldown, got " + (upstreamExp - orNow),
    );
    assert.ok(savedUpstream.errors[upstreamKey].includes("Google AI Studio"));

    // OpenRouter daily free-tier quota: keep the long 60m cooldown so we do not hammer it every minute.
    const dailyNow = 1_700_000_000_000;
    const dailyStore = {};
    await runScript({
      loon: true,
      store: dailyStore,
      body: song,
      nowFn: () => dailyNow,
      argument: orArg,
      translateHandler: () => ({
        status: 429,
        body: JSON.stringify({
          error: {
            code: 429,
            message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
          },
        }),
      }),
    });
    const savedDaily = JSON.parse(dailyStore.spotify_lyrics_ai_state_v1);
    const dailyExp = savedDaily.cooldowns[upstreamKey];
    assert.ok(dailyExp >= dailyNow + 59 * 60 * 1000, "expected ~60m cooldown, got " + (dailyExp - dailyNow));
  });

  await test("showModel badge marks first translated line only, tracks cache provenance, and works in JSON mode", async () => {
    const store = {};
    const songProto = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello"), makeLine(1000, "Hello")],
      extraLyrics: [ld(17, makeLine(0, "Hello"))],
    });
    const rLive = await runScript({
      store,
      body: songProto,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&geminiKey=AIzaBADGE1",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["你好"] }) }] } }],
          }),
        };
      },
    });
    const decodedLive = decodeColorLyrics(Buffer.from(rLive.result.body));
    assert.deepStrictEqual(
      decodedLive.lines.map((l) => l.words),
      ["Hello\n你好  〔Gemini Helium〕", "Hello\n你好"],
    );
    assert.deepStrictEqual(decodedLive.previewLines.map((l) => l.words), ["Hello\n你好"]);

    // Cache hit retains provenance with ·快取
    const rCached = await runScript({
      store,
      body: songProto,
      argument: "lang=zh-TW&mode=bilingual&showModel=true&geminiKey=AIzaBADGE1",
    });
    assert.strictEqual(rCached.requests.length, 0);
    const decodedCached = decodeColorLyrics(Buffer.from(rCached.result.body));
    assert.deepStrictEqual(
      decodedCached.lines.map((l) => l.words),
      ["Hello\n你好  〔Gemini Helium·快取〕", "Hello\n你好"],
    );

    // showModel=false omits badge cleanly
    const rHidden = await runScript({
      store,
      body: songProto,
      argument: "lang=zh-TW&mode=bilingual&showModel=false&geminiKey=AIzaBADGE1",
    });
    assert.strictEqual(rHidden.requests.length, 0);
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rHidden.result.body)).lines.map((l) => l.words),
      ["Hello\n你好", "Hello\n你好"],
    );

    // JSON bilingual with Cloudflare badge on first line only
    const jsonSong = JSON.stringify({
      lyrics: {
        syncType: "LINE_SYNCED",
        language: "en",
        lines: [{ words: "First line" }, { words: "First line" }],
        previewLines: [{ words: "First line" }],
      },
    });
    const rJson = await runScript({
      headers: { "content-type": "application/json" },
      body: jsonSong,
      argument: {
        showModel: "true",
        cfAccountId: "0123456789abcdef0123456789abcdef",
        cfToken: "cf_BADGE",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "cloudflare");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["第一句"]}' } }] }),
        };
      },
    });
    const outJson = JSON.parse(rJson.result.body);
    assert.strictEqual(outJson.lyrics.lines[0].words, "First line\n第一句  〔Cloudflare Llama 3.3〕");
    assert.strictEqual(outJson.lyrics.lines[1].words, "First line\n第一句");
    assert.strictEqual(outJson.lyrics.previewLines[0].words, "First line\n第一句");
  });

  await test("gemini-4-hydrogen uses LOW thinkingLevel (never MINIMAL) and renders 〔Gemini 4 Hydrogen〕 badge", async () => {
    const store = {};
    const arg = { showModel: "true", geminiKey: "AIzaHYDROGEN1" };
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hydrogen test")] });
    const r1 = await runScript({
      store,
      body: song,
      argument: arg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          const bodyObj = JSON.parse(req.body);
          assert.strictEqual(bodyObj.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
          return {
            status: 429,
            body: JSON.stringify({
              error: { message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier" },
            }),
          };
        }
        assert.strictEqual(req.provider, "gemini:gemini-4-hydrogen");
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.generationConfig.thinkingConfig.thinkingLevel, "LOW");
        assert.strictEqual(bodyObj.generationConfig.thinkingBudget, undefined);
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["氫氣測試"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "gemini:gemini-4-hydrogen"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines[0].words,
      "Hydrogen test\n氫氣測試  〔Gemini 4 Hydrogen〕",
    );

    const rCached = await runScript({ store, body: song, argument: arg });
    assert.strictEqual(rCached.requests.length, 0);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rCached.result.body)).lines[0].words,
      "Hydrogen test\n氫氣測試  〔Gemini 4 Hydrogen·快取〕",
    );
  });

  await test("daily-quota 429 triggers 60m cooldown and yields through helium -> 4-hydrogen -> 3.5-flash-lite -> 3.1-flash-lite", async () => {
    const store = {};
    const arg = { showModel: "true", geminiKey: "AIzaDAILY1" };
    const song1 = makeColorLyrics({ language: "en", lines: [makeLine(0, "One more song")] });
    const r1 = await runScript({
      store,
      body: song1,
      argument: arg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return {
            status: 429,
            body: JSON.stringify({
              error: { message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier" },
            }),
          };
        }
        if (req.provider === "gemini:gemini-4-hydrogen") {
          assert.strictEqual(JSON.parse(req.body).generationConfig.thinkingConfig.thinkingLevel, "LOW");
          return {
            status: 429,
            body: JSON.stringify({
              error: { message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier" },
            }),
          };
        }
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          return {
            status: 429,
            body: JSON.stringify({ error: { message: "daily limit reached" } }),
          };
        }
        assert.strictEqual(req.provider, "gemini:gemini-3.1-flash-lite");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["再來一首歌"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      [
        "gemini:gemini-helium",
        "gemini:gemini-4-hydrogen",
        "gemini:gemini-3.5-flash-lite",
        "gemini:gemini-3.1-flash-lite",
      ],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines[0].words,
      "One more song\n再來一首歌  〔Gemini 3.1 Flash-Lite〕",
    );
    const saved = JSON.parse(store.spotify_lyrics_ai_state_v1);
    const minExpected = Date.now() + 30 * 60 * 1000;
    assert.ok(saved.cooldowns["gemini:gemini-helium"] > minExpected);
    assert.ok(saved.cooldowns["gemini:gemini-4-hydrogen"] > minExpected);
    assert.ok(saved.cooldowns["gemini:gemini-3.5-flash-lite"] > minExpected);
    assert.strictEqual(saved.cooldowns["gemini:gemini-3.1-flash-lite"], undefined);

    const song2 = makeColorLyrics({ language: "en", lines: [makeLine(0, "Next track")] });
    const r2 = await runScript({
      store,
      body: song2,
      argument: arg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-3.1-flash-lite");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["下一首歌"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(r2.requests.map((r) => r.provider), ["gemini:gemini-3.1-flash-lite"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r2.result.body)).lines[0].words,
      "Next track\n下一首歌  〔Gemini 3.1 Flash-Lite〕",
    );
  });

  await test("Vercel AI Gateway quality-first affordable chain, reasoning_effort, badges, intra-group fallback, group-fatal errors, warning, and secret redaction", async () => {
    const secret = "vck_SUPER_SECRET_VERCEL_TOKEN_987";
    const store = {};
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Vercel song")] });

    const r1 = await runScript({
      store,
      body: song,
      argument: { showModel: "true", vercelKey: secret },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(req.url, "https://ai-gateway.vercel.sh/v1/chat/completions");
        assert.strictEqual(req.headers.Authorization, "Bearer " + secret);
        assert.strictEqual(req["auto-cookie"], false);
        assert.ok(!req.url.includes(secret));
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "deepseek/deepseek-v4.1-flash-1214");
        assert.strictEqual(bodyObj.reasoning_effort, "none");
        assert.strictEqual(bodyObj.max_tokens, 4096);
        assert.strictEqual(bodyObj.messages[0].role, "system");
        assert.strictEqual(bodyObj.messages[1].role, "user");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Vercel 譯文"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(r1.requests.map((r) => r.provider), ["vercel"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r1.result.body)).lines[0].words,
      "Vercel song\nVercel 譯文  〔Vercel DeepSeek V4.1 Flash〕",
    );
    assert.ok(!JSON.stringify(store).includes(secret));
    assert.ok(!r1.logs.join("\n").includes(secret));

    const rCached = await runScript({
      store,
      body: song,
      argument: { showModel: "true", vercelKey: secret },
    });
    assert.strictEqual(rCached.requests.length, 0);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rCached.result.body)).lines[0].words,
      "Vercel song\nVercel 譯文  〔Vercel DeepSeek V4.1 Flash·快取〕",
    );

    // Custom non-reasoning model openai/gpt-4.1-nano omits reasoning_effort and uses 〔Vercel GPT-4.1 Nano〕
    const r41Nano = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "openai/gpt-4.1-nano" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "openai/gpt-4.1-nano");
        assert.strictEqual(bodyObj.reasoning_effort, undefined);
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Nano41 譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r41Nano.result.body)).lines[0].words,
      "Vercel song\nNano41 譯文  〔Vercel GPT-4.1 Nano〕",
    );

    // Arbitrary custom non-reasoning model omits reasoning_effort and uses 〔Vercel <model>〕 badge
    const rCustom = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "alibaba/qwen-3-14b" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "alibaba/qwen-3-14b");
        assert.strictEqual(bodyObj.reasoning_effort, undefined);
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Qwen 譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rCustom.result.body)).lines[0].words,
      "Vercel song\nQwen 譯文  〔Vercel alibaba/qwen-3-14b〕",
    );

    // openai/gpt-5-nano uses reasoning_effort: "minimal" and 〔Vercel GPT-5 Nano〕
    const r5Nano = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "openai/gpt-5-nano" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "openai/gpt-5-nano");
        assert.strictEqual(bodyObj.reasoning_effort, "minimal");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Nano5 譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r5Nano.result.body)).lines[0].words,
      "Vercel song\nNano5 譯文  〔Vercel GPT-5 Nano〕",
    );

    // openai/gpt-5.4-nano uses reasoning_effort: "none" (not "minimal") and 〔Vercel GPT-5.4 Nano〕
    const r54Nano = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "openai/gpt-5.4-nano" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "openai/gpt-5.4-nano");
        assert.strictEqual(bodyObj.reasoning_effort, "none");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Nano54 譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r54Nano.result.body)).lines[0].words,
      "Vercel song\nNano54 譯文  〔Vercel GPT-5.4 Nano〕",
    );

    // google/gemini-4-* uses reasoning_effort: "low" (and emits high-cost warning)
    const rG4 = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "google/gemini-4-hydrogen" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "google/gemini-4-hydrogen");
        assert.strictEqual(bodyObj.reasoning_effort, "low");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["氫四譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rG4.result.body)).lines[0].words,
      "Vercel song\n氫四譯文  〔Vercel google/gemini-4-hydrogen〕",
    );
    assert.ok(rG4.logs.some((l) => l.includes("config warning:") && l.includes("high-cost")), rG4.logs.join("\n"));

    // deepseek/deepseek-v4* uses reasoning_effort: "none"
    const rDS = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "deepseek/deepseek-v4.1-flash" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "deepseek/deepseek-v4.1-flash");
        assert.strictEqual(bodyObj.reasoning_effort, "none");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["DS 譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rDS.result.body)).lines[0].words,
      "Vercel song\nDS 譯文  〔Vercel deepseek/deepseek-v4.1-flash〕",
    );

    // vercelModel="openai/gpt-4o" emits high-cost warning without leaking secret
    const rWarn = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "openai/gpt-4o" },
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({ choices: [{ message: { content: '{"t":["4o 譯文"]}' } }] }),
      }),
    });
    assert.ok(
      rWarn.logs.some((l) => l.includes("config warning:") && l.includes("openai/gpt-4o") && l.includes("high-cost")),
      rWarn.logs.join("\n"),
    );
    assert.ok(!rWarn.logs.join("\n").includes(secret));

    // vercelModel="auto" (no slash) resolves cleanly to quality-first default chain (deepseek/deepseek-v4.1-flash-1214)
    const rAuto = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "auto" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "deepseek/deepseek-v4.1-flash-1214");
        assert.strictEqual(bodyObj.reasoning_effort, "none");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["自動平價"]}' } }] }),
        };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rAuto.result.body)).lines[0].words,
      "Vercel song\n自動平價  〔Vercel DeepSeek V4.1 Flash〕",
    );

    // A pinned legacy vercelModel is single-model: 403 cools down only that model and keeps original lyrics (no other Vercel model, no Google Translate fallback)
    const storeLegacy = {};
    const legacyModels = [];
    const rLegacy = await runScript({
      store: storeLegacy,
      body: song,
      argument: { showModel: "true", vercelKey: secret, vercelModel: "google/gemini-3.5-flash-lite" },
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          const m = JSON.parse(req.body).model;
          legacyModels.push(m);
          return {
            status: 403,
            body: JSON.stringify({ error: { message: "RestrictedModelsError for " + secret } }),
          };
        }
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(legacyModels, ["google/gemini-3.5-flash-lite"]);
    assert.deepStrictEqual(rLegacy.requests.map((r) => r.provider), ["vercel"]);
    assert.deepStrictEqual({ ...rLegacy.result }, {});
    assert.ok(!rLegacy.logs.join("\n").includes(secret));
    const savedLegacy = JSON.parse(storeLegacy.spotify_lyrics_ai_state_v1);
    assert.ok(savedLegacy.cooldowns["vercel:google/gemini-3.5-flash-lite"] > Date.now() + 5 * 60 * 1000);
    assert.strictEqual(savedLegacy.cooldowns["vercel:deepseek/deepseek-v4.1-flash-1214"], undefined);

    // Per-model 429 cascades through all default Vercel models: deepseek -> 2.5-flash-lite -> gpt-5-nano -> gpt-4.1-nano
    const store429 = {};
    const tried429 = [];
    const r429 = await runScript({
      store: store429,
      body: song,
      argument: { showModel: "true", vercelKey: secret },
      translateHandler: (req) => {
        const m = JSON.parse(req.body).model;
        tried429.push(m);
        if (
          m === "deepseek/deepseek-v4.1-flash-1214" ||
          m === "google/gemini-2.5-flash-lite" ||
          m === "openai/gpt-5-nano"
        ) {
          return { status: 429, body: JSON.stringify({ error: { message: "rate limit" } }) };
        }
        assert.strictEqual(m, "openai/gpt-4.1-nano");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["4.1Nano保底"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(tried429, [
      "deepseek/deepseek-v4.1-flash-1214",
      "google/gemini-2.5-flash-lite",
      "openai/gpt-5-nano",
      "openai/gpt-4.1-nano",
    ]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r429.result.body)).lines[0].words,
      "Vercel song\n4.1Nano保底  〔Vercel GPT-4.1 Nano〕",
    );

    // All 4 default Vercel models returning 403 RestrictedModelsError cool down all 4 and fall back to OpenRouter
    const storeErr = {};
    const errModels = [];
    const rErr = await runScript({
      store: storeErr,
      body: song,
      argument: { showModel: "true", vercelKey: secret, openrouterKey: "sk-or-FB" },
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          errModels.push(JSON.parse(req.body).model);
          return {
            status: 403,
            body: JSON.stringify({
              error: { message: "RestrictedModelsError for key " + secret },
            }),
          };
        }
        assert.strictEqual(req.provider, "openrouter");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["改走OR"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(errModels, [
      "deepseek/deepseek-v4.1-flash-1214",
      "google/gemini-2.5-flash-lite",
      "openai/gpt-5-nano",
      "openai/gpt-4.1-nano",
    ]);
    assert.deepStrictEqual(rErr.requests.map((r) => r.provider), ["vercel", "vercel", "vercel", "vercel", "openrouter"]);
    assert.ok(!rErr.logs.join("\n").includes(secret));
    assert.ok(rErr.logs.join("\n").includes("[redacted]"), rErr.logs.join("\n"));
    const savedErr = JSON.parse(storeErr.spotify_lyrics_ai_state_v1);
    assert.ok(savedErr.cooldowns["vercel:deepseek/deepseek-v4.1-flash-1214"] > Date.now() + 5 * 60 * 1000);
    assert.ok(savedErr.cooldowns["vercel:google/gemini-2.5-flash-lite"] > Date.now() + 5 * 60 * 1000);
    assert.ok(savedErr.cooldowns["vercel:openai/gpt-5-nano"] > Date.now() + 5 * 60 * 1000);
    assert.ok(savedErr.cooldowns["vercel:openai/gpt-4.1-nano"] > Date.now() + 5 * 60 * 1000);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rErr.result.body)).lines[0].words,
      "Vercel song\n改走OR  〔OpenRouter Gemma 4 26B〕",
    );

    // Group-fatal HTTP 402 skips remaining Vercel models immediately (only 1 Vercel request), cools down all 4, and falls back to Google Translate
    const store402 = {};
    const r402 = await runScript({
      store: store402,
      body: song,
      argument: { showModel: "true", vercelKey: secret },
      translateHandler: (req, q) => {
        if (req.provider === "vercel") {
          return { status: 402, body: JSON.stringify({ error: { message: "Insufficient credits " + secret } }) };
        }
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "Google保底") };
      },
    });
    assert.strictEqual(r402.requests.filter((r) => r.provider === "vercel").length, 1);
    assert.ok(!r402.logs.join("\n").includes(secret));
    const cd402 = JSON.parse(store402.spotify_lyrics_ai_state_v1).cooldowns;
    assert.ok(cd402["vercel:deepseek/deepseek-v4.1-flash-1214"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cd402["vercel:google/gemini-2.5-flash-lite"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cd402["vercel:openai/gpt-5-nano"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cd402["vercel:openai/gpt-4.1-nano"] > Date.now() + 5 * 60 * 1000);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r402.result.body)).lines[0].words,
      "Vercel song\nGoogle保底  〔Google 翻譯〕",
    );

    // Group-fatal HTTP 403 customer_verification_required skips remaining Vercel models immediately
    const storeVerify = {};
    const rVerify = await runScript({
      store: storeVerify,
      body: song,
      argument: { showModel: "true", vercelKey: secret, openrouterKey: "sk-or-FB" },
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          return {
            status: 403,
            body: JSON.stringify({ error: { message: "customer_verification_required: add payment method" } }),
          };
        }
        assert.strictEqual(req.provider, "openrouter");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["驗證轉OR"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rVerify.requests.map((r) => r.provider), ["vercel", "openrouter"]);
    const cdVerify = JSON.parse(storeVerify.spotify_lyrics_ai_state_v1).cooldowns;
    assert.ok(cdVerify["vercel:deepseek/deepseek-v4.1-flash-1214"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cdVerify["vercel:google/gemini-2.5-flash-lite"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cdVerify["vercel:openai/gpt-5-nano"] > Date.now() + 5 * 60 * 1000);
    assert.ok(cdVerify["vercel:openai/gpt-4.1-nano"] > Date.now() + 5 * 60 * 1000);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rVerify.result.body)).lines[0].words,
      "Vercel song\n驗證轉OR  〔OpenRouter Gemma 4 26B〕",
    );
  });

  await test("official DeepSeek and Grok APIs: priority, request formats, badges, model overrides, error redaction, and group fallbacks", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Official providers")] });
    const deepseekSecret = "sk-ds-SUPER_SECRET_123";
    const grokSecret = "xai-SUPER_SECRET_456";

    // DeepSeek official is tried before Grok official and before Vercel when its key is present.
    const store = {};
    const rDS = await runScript({
      store,
      body: song,
      argument: {
        showModel: "true",
        geminiKey: "",
        deepseekKey: deepseekSecret,
        grokKey: grokSecret,
        vercelKey: "vck_SHOULD_NOT_RUN",
        openrouterKey: "sk-or-SHOULD_NOT_RUN",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "deepseek");
        assert.strictEqual(req.url, "https://api.deepseek.com/chat/completions");
        assert.strictEqual(req.headers.Authorization, "Bearer " + deepseekSecret);
        assert.strictEqual(req["auto-cookie"], false);
        assert.ok(!req.url.includes(deepseekSecret));
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "deepseek-flash");
        assert.deepStrictEqual(bodyObj.thinking, { type: "disabled" });
        assert.deepStrictEqual(bodyObj.response_format, { type: "json_object" });
        assert.strictEqual(bodyObj.max_tokens, 4096);
        assert.strictEqual(bodyObj.messages[0].role, "system");
        assert.strictEqual(bodyObj.messages[1].role, "user");
        assert.ok(bodyObj.messages[1].content.includes("Official providers"));
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["官方DeepSeek譯文"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rDS.requests.map((r) => r.provider), ["deepseek"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rDS.result.body)).lines[0].words,
      "Official providers\n官方DeepSeek譯文  〔DeepSeek V4.1 Flash〕",
    );
    assert.ok(rDS.logs.some((l) => l.includes("ai=[deepseek:deepseek-flash,grok:grok-4.3,")), rDS.logs.join("\n"));
    assert.ok(!JSON.stringify(store).includes(deepseekSecret));
    assert.ok(!JSON.stringify(store).includes(grokSecret));
    assert.ok(!rDS.logs.join("\n").includes(deepseekSecret));
    assert.ok(!rDS.logs.join("\n").includes(grokSecret));

    const rDSCached = await runScript({
      store,
      body: song,
      argument: { showModel: "true", deepseekKey: deepseekSecret, grokKey: grokSecret },
    });
    assert.strictEqual(rDSCached.requests.length, 0);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rDSCached.result.body)).lines[0].words,
      "Official providers\n官方DeepSeek譯文  〔DeepSeek V4.1 Flash·快取〕",
    );

    // Grok official uses the Responses API, ignores reasoning items, and sets reasoning.effort=none on grok-4.3.
    const rGrok = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", grokKey: grokSecret, vercelKey: "vck_SHOULD_NOT_RUN" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        assert.strictEqual(req.url, "https://api.grok.com/v1/responses");
        assert.strictEqual(req.headers.Authorization, "Bearer " + grokSecret);
        assert.ok(!req.url.includes(grokSecret));
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "grok-4.3");
        assert.strictEqual(bodyObj.store, false);
        assert.strictEqual(bodyObj.max_output_tokens, 4096);
        assert.deepStrictEqual(bodyObj.reasoning, { effort: "none" });
        assert.deepStrictEqual(bodyObj.text, {
          format: {
            type: "json_schema",
            name: "lyrics_translation",
            schema: {
              type: "object",
              properties: { t: { type: "array", items: { type: "string" } } },
              required: ["t"],
              additionalProperties: false,
            },
          },
        });
        assert.strictEqual(bodyObj.input[0].role, "system");
        assert.strictEqual(bodyObj.input[1].role, "user");
        assert.strictEqual(bodyObj.messages, undefined);
        return grokResponse('{"t":["Grok官方譯文"]}');
      },
    });
    assert.deepStrictEqual(rGrok.requests.map((r) => r.provider), ["grok"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rGrok.result.body)).lines[0].words,
      "Official providers\nGrok官方譯文  〔Grok 4.3〕",
    );
    assert.ok(!JSON.stringify(rGrok.store).includes(grokSecret));
    assert.ok(!rGrok.logs.join("\n").includes(grokSecret));

    // DeepSeek model override is single-model: only deepseek-v4-pro is used and the badge shows that exact model.
    const triedDS = [];
    const rDSCustom = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", deepseekKey: deepseekSecret, deepseekModel: "deepseek-v4-pro" },
      translateHandler: (req) => {
        const model = JSON.parse(req.body).model;
        triedDS.push(model);
        assert.strictEqual(model, "deepseek-v4-pro");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["DS自選"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(triedDS, ["deepseek-v4-pro"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rDSCustom.result.body)).lines[0].words,
      "Official providers\nDS自選  〔DeepSeek deepseek-v4-pro〕",
    );

    // Grok model override: only grok-4.7 is used, with reasoning effort "low", and the badge shows that exact model.
    const triedGrok = [];
    const rGrokCustom = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", grokKey: grokSecret, grokModel: "grok-4.7" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        triedGrok.push(bodyObj.model);
        assert.strictEqual(bodyObj.model, "grok-4.7");
        assert.deepStrictEqual(bodyObj.reasoning, { effort: "low" });
        return grokResponse('{"t":["Grok自選"]}');
      },
    });
    assert.deepStrictEqual(triedGrok, ["grok-4.7"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rGrokCustom.result.body)).lines[0].words,
      "Official providers\nGrok自選  〔Grok grok-4.7〕",
    );

    // Non-reasoning Grok models omit the reasoning field altogether.
    const rGrok420 = await runScript({
      store: {},
      body: song,
      argument: { grokKey: grokSecret, grokModel: "grok-4.20-0309-non-reasoning" },
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "grok-4.20-0309-non-reasoning");
        assert.strictEqual(bodyObj.reasoning, undefined);
        return grokResponse('{"t":["Grok420"]}');
      },
    });
    assert.deepStrictEqual(rGrok420.requests.map((r) => r.provider), ["grok"]);

    // DeepSeek group-fatal 401 cools down the selected custom model and falls through to Grok (default chain remains intact for providers without an explicit model).
    const triedGroup = [];
    const rDSFatal = await runScript({
      store: {},
      body: song,
      argument: {
        showModel: "true",
        deepseekKey: deepseekSecret,
        deepseekModel: "deepseek-v4-pro",
        grokKey: grokSecret,
      },
      translateHandler: (req) => {
        triedGroup.push(req.provider + ":" + JSON.parse(req.body).model);
        if (req.provider === "deepseek") {
          return {
            status: 401,
            body: JSON.stringify({ error: { message: "Authentication Fails " + deepseekSecret } }),
          };
        }
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["DS失效改Grok"]}');
      },
    });
    assert.deepStrictEqual(triedGroup, ["deepseek:deepseek-v4-pro", "grok:grok-4.3"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rDSFatal.result.body)).lines[0].words,
      "Official providers\nDS失效改Grok  〔Grok 4.3〕",
    );
    const savedDSFatal = JSON.parse(rDSFatal.store.spotify_lyrics_ai_state_v1);
    assert.ok(savedDSFatal.cooldowns["deepseek:deepseek-v4-pro"] > Date.now() + 5 * 60 * 1000);
    assert.strictEqual(savedDSFatal.cooldowns["deepseek:deepseek-flash"], undefined);
    assert.ok(!rDSFatal.logs.join("\n").includes(deepseekSecret));
    assert.ok(rDSFatal.logs.join("\n").includes("[redacted]"), rDSFatal.logs.join("\n"));

    // Grok group-fatal 403 cools down the group and falls through to OpenRouter without leaking the key.
    const rGrokFatal = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", grokKey: grokSecret, openrouterKey: "sk-or-FB" },
      translateHandler: (req) => {
        if (req.provider === "grok") {
          return {
            status: 403,
            body: JSON.stringify({ error: { message: "Access denied for key " + grokSecret } }),
          };
        }
        assert.strictEqual(req.provider, "openrouter");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["Grok失效改OR"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rGrokFatal.requests.map((r) => r.provider), ["grok", "openrouter"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rGrokFatal.result.body)).lines[0].words,
      "Official providers\nGrok失效改OR  〔OpenRouter Gemma 4 26B〕",
    );
    assert.ok(!rGrokFatal.logs.join("\n").includes(grokSecret));
    assert.ok(rGrokFatal.logs.join("\n").includes("[redacted]"), rGrokFatal.logs.join("\n"));
  });

  await test("explicit model overrides are single-model: Vercel/Gemini/DeepSeek/Grok never fall back to weaker same-provider models and AI cache from other models is ignored", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "No downgrade")] });

    // Vercel deepseek/deepseek-v4.1-flash-1214 failing must NOT try Vercel's gemini-2.5-flash-lite / gpt nano defaults.
    const rV = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: "true",
        vercelKey: "vck_SINGLE",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      },
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          // Vercel DeepSeek now gets the full 15s cap instead of the old 7s limit.
          assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
          assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(rV.requests.map((r) => r.provider), ["vercel"]);
    assert.deepStrictEqual({ ...rV.result }, {});
    assert.ok(rV.notifications.some((n) => n.includes("AI 翻譯失敗") && n.includes("429")), rV.notifications.join("\n"));
    assert.ok(rV.logs.some((l) => l.includes("ai=[vercel:deepseek/deepseek-v4.1-flash-1214]")), rV.logs.join("\n"));
    assert.ok(!rV.logs.join("\n").includes("vercel:google/gemini-2.5-flash-lite"));

    // Gemini explicit geminiModel=gemini-helium failing must NOT try 4-hydrogen / 3.5-flash-lite / 3.1-flash-lite.
    const rG = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", geminiKey: "AIzaSINGLE", geminiModel: "gemini-helium" },
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return { status: 429, body: JSON.stringify({ error: { message: "quota" } }) };
        }
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(rG.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.deepStrictEqual({ ...rG.result }, {});
    assert.ok(rG.logs.some((l) => l.includes("ai=[gemini:gemini-helium]")), rG.logs.join("\n"));

    // DeepSeek explicit deepseek-v4-pro failing must NOT try deepseek-flash.
    const rD = await runScript({
      store: {},
      body: song,
      argument: { showModel: "true", deepseekKey: "sk-ds-SINGLE", deepseekModel: "deepseek-v4-pro" },
      translateHandler: (req) => {
        if (req.provider === "deepseek") {
          assert.strictEqual(JSON.parse(req.body).model, "deepseek-v4-pro");
          return { status: 429, body: JSON.stringify({ error: { message: "busy" } }) };
        }
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(rD.requests.map((r) => r.provider), ["deepseek"]);
    assert.deepStrictEqual({ ...rD.result }, {});
    assert.ok(rD.logs.some((l) => l.includes("ai=[deepseek:deepseek-v4-pro]")), rD.logs.join("\n"));

    // Grok explicit grok-4.7 failing must NOT try grok-4.3.
    const rK = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: { showModel: "true", grokKey: "xai-SINGLE", grokModel: "grok-4.7" },
      translateHandler: (req) => {
        if (req.provider === "grok") {
          assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
          assert.strictEqual(JSON.parse(req.body).model, "grok-4.7");
          return { status: 429, body: JSON.stringify({ error: { message: "busy" } }) };
        }
        throw new Error("unexpected provider " + req.provider);
      },
    });
    assert.deepStrictEqual(rK.requests.map((r) => r.provider), ["grok"]);
    assert.deepStrictEqual({ ...rK.result }, {});
    assert.ok(rK.logs.some((l) => l.includes("ai=[grok:grok-4.7]")), rK.logs.join("\n"));

    // Cache from a previously auto-selected model must not be served once an explicit model is chosen.
    const cacheStore = {};
    const seed = await runScript({
      store: cacheStore,
      body: song,
      argument: { showModel: "true", geminiKey: "AIzaCACHEOLD" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["舊Gemini快取"] }) }] } }],
          }),
        };
      },
    });
    assert.strictEqual(seed.requests.length, 1);

    // Even without an explicit model, AI cache from a provider no longer in the current chain is ignored.
    const autoStore = {};
    await runScript({
      store: autoStore,
      body: song,
      argument: { showModel: "true", geminiKey: "AIzaCACHEOLD2" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["舊Gemini快取二"] }) }] } }],
          }),
        };
      },
    });
    const autoFresh = await runScript({
      store: autoStore,
      body: song,
      argument: { showModel: "true", vercelKey: "vck_AUTO" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["自動模式新譯文"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(autoFresh.requests.map((r) => r.provider), ["vercel"]);
    assert.ok(
      autoFresh.logs.some((l) => l.includes("ignoring cached AI translation by gemini:gemini-helium")),
      autoFresh.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(autoFresh.result.body)).lines[0].words,
      "No downgrade\n自動模式新譯文  〔Vercel DeepSeek V4.1 Flash〕",
    );

    const fresh = await runScript({
      store: cacheStore,
      body: song,
      argument: {
        showModel: "true",
        vercelKey: "vck_SINGLE",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["新指定模型譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(fresh.requests.length, 1);
    assert.ok(
      fresh.logs.some((l) => l.includes("ignoring cached AI translation by gemini:gemini-helium")),
      fresh.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(fresh.result.body)).lines[0].words,
      "No downgrade\n新指定模型譯文  〔Vercel DeepSeek V4.1 Flash〕",
    );

    // The same explicit model can reuse its own cache.
    const hit = await runScript({
      store: cacheStore,
      body: song,
      argument: {
        showModel: "true",
        vercelKey: "vck_SINGLE",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      },
    });
    assert.strictEqual(hit.requests.length, 0);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(hit.result.body)).lines[0].words,
      "No downgrade\n新指定模型譯文  〔Vercel DeepSeek V4.1 Flash·快取〕",
    );

    // Switching to a different explicit model ignores the DeepSeek cache and calls the newly selected model.
    const switched = await runScript({
      store: cacheStore,
      body: song,
      argument: { showModel: "true", vercelKey: "vck_SINGLE", vercelModel: "openai/gpt-5-nano" },
      translateHandler: (req) => {
        assert.strictEqual(JSON.parse(req.body).model, "openai/gpt-5-nano");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["切換模型譯文"]}' } }] }),
        };
      },
    });
    assert.strictEqual(switched.requests.length, 1);
    assert.ok(
      switched.logs.some((l) => l.includes("ignoring cached AI translation by vercel:deepseek/deepseek-v4.1-flash-1214")),
      switched.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(switched.result.body)).lines[0].words,
      "No downgrade\n切換模型譯文  〔Vercel GPT-5 Nano〕",
    );
  });

  await test("strictModel=true allows only explicitly selected multi-model providers, keeps single-model OpenRouter/Cloudflare available, skips other providers/Google/official zh-Hans conversion, passes through on failure, and warns when no model is selected", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Strict only")] });

    // Among multi-model providers only Vercel has an explicit model; single-model providers are disabled for this check.
    const rAll = await runScript({
      store: {},
      body: song,
      argument: {
        showModel: "true",
        strictModel: "true",
        geminiKey: "AIzaSTRICT",
        grokKey: "xai-STRICT",
        vercelKey: "vck_STRICT",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
        openrouterKey: "sk-or-STRICT",
        useOpenrouter: false,
        cfAccountId: "0123456789abcdef0123456789abcdef",
        cfToken: "cf_STRICT",
        useCloudflare: false,
      },
      translateHandler: () => {
        return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
      },
    });
    assert.deepStrictEqual(rAll.requests.map((r) => r.provider), ["vercel"]);
    assert.deepStrictEqual({ ...rAll.result }, {});
    assert.ok(rAll.logs.some((l) => l.includes("ai=[vercel:deepseek/deepseek-v4.1-flash-1214]")), rAll.logs.join("\n"));
    assert.ok(rAll.logs.some((l) => l.includes("strictModel=on and AI failed; keeping original lyrics")), rAll.logs.join("\n"));

    // Single-model providers (Cloudflare/OpenRouter) stay usable under strictModel without an explicit cfModel/openrouterModel.
    const rCfStrict = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: "true",
        strictModel: "true",
        useGrok: false,
        grokKey: "xai-OLD",
        grokModel: "grok-4.7",
        cfAccountId: "0123456789abcdef0123456789abcdef",
        cfToken: "cf_STRICT",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "cloudflare");
        assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
        assert.strictEqual(JSON.parse(req.body).model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["嚴格模式Cloudflare"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rCfStrict.requests.map((r) => r.provider), ["cloudflare"]);
    assert.ok(
      rCfStrict.logs.some((l) => l.includes("ai=[cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast]")),
      rCfStrict.logs.join("\n"),
    );
    const cfDecoded = decodeColorLyrics(Buffer.from(rCfStrict.result.body));
    assert.deepStrictEqual(cfDecoded.lines.map((l) => l.words), ["Strict only\n嚴格模式Cloudflare  〔Cloudflare Llama 3.3〕"]);

    const rOrStrict = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: "true",
        strictModel: "true",
        useGrok: false,
        grokKey: "xai-OLD",
        grokModel: "grok-4.7",
        openrouterKey: "sk-or-STRICT",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        assert.strictEqual(JSON.parse(req.body).model, "google/gemma-4-26b-a4b-it:free");
        // Explicit model / strictModel mode gives OpenRouter the full 15s request cap (no Google fallback).
        assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["嚴格模式OR"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rOrStrict.requests.map((r) => r.provider), ["openrouter"]);
    assert.ok(
      rOrStrict.logs.some((l) => l.includes("ai=[openrouter:google/gemma-4-26b-a4b-it:free]")),
      rOrStrict.logs.join("\n"),
    );
    const orDecoded = decodeColorLyrics(Buffer.from(rOrStrict.result.body));
    assert.deepStrictEqual(orDecoded.lines.map((l) => l.words), ["Strict only\n嚴格模式OR  〔OpenRouter Gemma 4 26B〕"]);

    // Explicit openrouterModel overrides the default and stays single-model (openrouter/free router remains selectable).
    const rOrExplicit = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: "true",
        strictModel: "true",
        useGrok: false,
        grokKey: "xai-OLD",
        openrouterKey: "sk-or-STRICT2",
        openrouterModel: "openrouter/free",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        assert.strictEqual(JSON.parse(req.body).model, "openrouter/free");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["自選OR路由"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rOrExplicit.requests.map((r) => r.provider), ["openrouter"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rOrExplicit.result.body)).lines[0].words,
      "Strict only\n自選OR路由  〔OpenRouter〕",
    );

    // Two explicit models: helium fails fast, then the explicitly selected Vercel DeepSeek succeeds; no default Gemini models.
    const rTwo = await runScript({
      store: {},
      body: song,
      argument: {
        showModel: "true",
        strictModel: "true",
        geminiKey: "AIzaSTRICT2",
        geminiModel: "gemini-helium",
        vercelKey: "vck_STRICT2",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      },
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return { status: 429, body: JSON.stringify({ error: { message: "quota" } }) };
        }
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["嚴格模式Vercel"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(rTwo.requests.map((r) => r.provider), ["gemini:gemini-helium", "vercel"]);
    assert.ok(
      rTwo.logs.some((l) => l.includes("ai=[gemini:gemini-helium,vercel:deepseek/deepseek-v4.1-flash-1214]")),
      rTwo.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rTwo.result.body)).lines[0].words,
      "Strict only\n嚴格模式Vercel  〔Vercel DeepSeek V4.1 Flash〕",
    );

    // Official zh-Hans alternative conversion normally uses Google Translate; strictModel skips it and calls the selected model.
    const withHans = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      alternatives: [makeAlternative("zh-Hans", ["你好"])],
    });
    const rHans = await runScript({
      body: withHans,
      argument: { showModel: "true", strictModel: "true", geminiKey: "AIzaSTRICT3", geminiModel: "gemini-helium" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["嚴格模型譯文"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(rHans.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.ok(rHans.logs.some((l) => l.includes("skipping Google conversion of official zh-Hans alternative")), rHans.logs.join("\n"));
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rHans.result.body)).lines[0].words,
      "Hello\n嚴格模型譯文  〔Gemini Helium〕",
    );

    // strictModel without any explicit model is ignored with a warning; normal default chain still runs.
    const rIgnored = await runScript({
      body: song,
      argument: { showModel: "true", strictModel: "true", geminiKey: "AIzaSTRICT4" },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["忽略嚴格模式"] }) }] } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(rIgnored.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
    assert.ok(
      rIgnored.logs.some((l) => l.includes("config warning:") && l.includes("strictModel=true ignored")),
      rIgnored.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rIgnored.result.body)).lines[0].words,
      "Strict only\n忽略嚴格模式  〔Gemini Helium〕",
    );

    // Explicit model configured but its key is missing: strict mode must pass through, not call Google Translate or other providers.
    const rNoKey = await runScript({
      body: song,
      argument: {
        strictModel: "true",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
        geminiKey: "AIzaUNUSED",
      },
    });
    assert.strictEqual(rNoKey.requests.length, 0);
    assert.deepStrictEqual({ ...rNoKey.result }, {});
    assert.ok(
      rNoKey.logs.some((l) => l.includes("no allowed AI provider is available; keeping original lyrics")),
      rNoKey.logs.join("\n"),
    );
  });

  await test("OpenRouter default uses a free-only models[] fallback chain with reasoning disabled, tracks the served model in badge/cache/logs, and surfaces upstream 429 details", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Fallback please")] });
    const expectedChain = [
      "google/gemma-4-26b-a4b-it:free",
      "nvidia/nemotron-3.5-lightning:free",
      "google/gemma-4-31b-it:free",
    ];
    const baseArg = {
      showModel: "true",
      strictModel: "true",
      useGrok: false,
      grokKey: "xai-OLD",
      grokModel: "grok-4.7",
      openrouterKey: "sk-or-FREE-CHAIN",
    };

    // Default (openrouterModel blank): primary + free fallbacks are sent, reasoning disabled, full 15s cap.
    const store = {};
    const r = await runScript({
      loon: true,
      store,
      body: song,
      argument: baseArg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, expectedChain[0]);
        assert.deepStrictEqual(bodyObj.models, expectedChain);
        // OpenRouter rejects a "models" array longer than 3 items with HTTP 400.
        assert.ok(bodyObj.models.length <= 3);
        assert.ok(bodyObj.models.every((m) => m.endsWith(":free")));
        assert.deepStrictEqual(bodyObj.reasoning, { enabled: false });
        // OpenRouter reports the model that actually answered after its own fallback.
        return {
          status: 200,
          body: JSON.stringify({
            model: "nvidia/nemotron-3.5-lightning:free",
            choices: [{ message: { content: '{"t":["免費接替成功"]}' } }],
          }),
        };
      },
    });
    assert.deepStrictEqual(r.requests.map((x) => x.provider), ["openrouter"]);
    assert.ok(
      r.logs.some((l) => l.includes("OpenRouter free fallback served by nvidia/nemotron-3.5-lightning:free")),
      r.logs.join("\n"),
    );
    assert.ok(
      r.logs.some((l) => l.includes("via openrouter:nvidia/nemotron-3.5-lightning:free")),
      r.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r.result.body)).lines[0].words,
      "Fallback please\n免費接替成功  〔OpenRouter Nemotron Lightning〕",
    );

    // The cache entry is stored under the model that actually answered and is accepted for the free chain.
    const rCached = await runScript({ loon: true, store, body: song, argument: baseArg });
    assert.strictEqual(rCached.requests.length, 0);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rCached.result.body)).lines[0].words,
      "Fallback please\n免費接替成功  〔OpenRouter Nemotron Lightning·快取〕",
    );

    // Explicitly pinning the default primary keeps the free failover chain (so upgrading users are not stuck on 429).
    const rPinned = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: Object.assign({}, baseArg, { openrouterModel: expectedChain[0] }),
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, expectedChain[0]);
        assert.deepStrictEqual(bodyObj.models, expectedChain);
        assert.deepStrictEqual(bodyObj.reasoning, { enabled: false });
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["釘選Gemma也用免費鏈"]}' } }] }) };
      },
    });
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rPinned.result.body)).lines[0].words,
      "Fallback please\n釘選Gemma也用免費鏈  〔OpenRouter Gemma 4 26B〕",
    );

    // Any other explicit openrouterModel stays strictly single-model: no models[] fallback and no reasoning override.
    const rExplicit = await runScript({
      loon: true,
      store,
      body: song,
      argument: Object.assign({}, baseArg, { openrouterModel: "openrouter/free" }),
      translateHandler: (req) => {
        const bodyObj = JSON.parse(req.body);
        assert.strictEqual(bodyObj.model, "openrouter/free");
        assert.strictEqual(bodyObj.models, undefined);
        assert.strictEqual(bodyObj.reasoning, undefined);
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["自選模型成功"]}' } }] }) };
      },
    });
    assert.strictEqual(rExplicit.requests.length, 1);
    assert.ok(
      rExplicit.logs.some((l) => l.includes("ignoring cached AI translation by openrouter:nvidia/nemotron-3.5-lightning:free")),
      rExplicit.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rExplicit.result.body)).lines[0].words,
      "Fallback please\n自選模型成功  〔OpenRouter〕",
    );

    // Upstream 429: OpenRouter's generic message is enriched with the failing provider and typed reason.
    const rErr = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: baseArg,
      translateHandler: () => ({
        status: 429,
        body: JSON.stringify({
          error: {
            code: 429,
            message: "Provider returned error",
            metadata: {
              provider_name: "Google AI Studio",
              error_type: "rate_limit_exceeded",
              provider_code: "RESOURCE_EXHAUSTED",
            },
          },
        }),
      }),
    });
    assert.deepStrictEqual(rErr.requests.map((x) => x.provider), ["openrouter"]);
    assert.deepStrictEqual({ ...rErr.result }, {});
    const expectedDetail = "HTTP 429: Provider returned error [Google AI Studio, rate_limit_exceeded, code RESOURCE_EXHAUSTED]";
    assert.ok(
      rErr.logs.some((l) => l.includes("strictModel=on and AI failed") && l.includes(expectedDetail)),
      rErr.logs.join("\n"),
    );
    assert.strictEqual(rErr.notifications.length, 1);
    assert.ok(rErr.notifications[0].includes("AI 翻譯失敗"), rErr.notifications[0]);
    assert.ok(rErr.notifications[0].includes(expectedDetail), rErr.notifications[0]);
  });

  await test("aiOrder sets an exact provider priority and lets strictModel fall back from Vercel DeepSeek to Grok", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Vercel to Grok")] });
    const grokSecret = "xai-ORDER";
    const baseArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      aiOrder: "vercel,grok",
      vercelKey: "vck_ORDER",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      grokKey: grokSecret,
      geminiKey: "AIzaORDER_SHOULD_NOT_RUN",
      geminiModel: "gemini-helium",
      openrouterKey: "sk-or-ORDER_SHOULD_NOT_RUN",
    };

    // aiOrder is an exact allowlist: Gemini/OpenRouter keys are configured but never called.
    // Vercel fails fast (402) -> Grok default grok-4.3 answers (aiOrder names Grok, so strictModel allows its default).
    const r = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: baseArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
          // Explicit mode uses the full 17s AI budget minus the 7s Grok fallback reserve = ~10s for Vercel.
          assert.ok(req.timeout >= 9900 && req.timeout <= 10000, "expected ~10000ms, got " + req.timeout);
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        assert.strictEqual(req.provider, "grok");
        assert.strictEqual(req.url, "https://api.grok.com/v1/responses");
        assert.strictEqual(JSON.parse(req.body).model, "grok-4.3");
        // Vercel failed immediately, so Grok still has almost the full 15s cap.
        assert.ok(req.timeout >= 14900 && req.timeout <= 15000, "expected ~15000ms, got " + req.timeout);
        return grokResponse('{"t":["Vercel失敗轉Grok"]}');
      },
    });
    assert.deepStrictEqual(r.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.ok(
      r.logs.some((l) => l.includes("ai=[vercel:deepseek/deepseek-v4.1-flash-1214,grok:grok-4.3]")),
      r.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r.result.body)).lines[0].words,
      "Vercel to Grok\nVercel失敗轉Grok  〔Grok 4.3〕",
    );
    assert.ok(!r.logs.join("\n").includes(grokSecret));

    // Slow Vercel timeout: the 7s Grok reserve gives Grok a real attempt; Vercel cools down, Grok succeeds.
    let now = 1_700_000_000_000;
    const timeoutStore = {};
    const slow = await runScript({
      loon: true,
      store: timeoutStore,
      body: song,
      nowFn: () => now,
      argument: baseArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(req.timeout >= 9900 && req.timeout <= 10000, "expected ~10000ms, got " + req.timeout);
          now += 10000;
          return new Error("request timeout");
        }
        assert.strictEqual(req.provider, "grok");
        assert.ok(req.timeout >= 6900 && req.timeout <= 7000, "expected ~7000ms, got " + req.timeout);
        return grokResponse('{"t":["Vercel逾時後Grok接手"]}');
      },
    });
    assert.deepStrictEqual(slow.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(slow.result.body)).lines[0].words,
      "Vercel to Grok\nVercel逾時後Grok接手  〔Grok 4.3〕",
    );
    const saved = JSON.parse(timeoutStore.spotify_lyrics_ai_state_v1);
    assert.ok(saved.cooldowns["vercel:deepseek/deepseek-v4.1-flash-1214"] > now);
    assert.strictEqual(saved.cooldowns["grok:grok-4.3"], undefined);

    // aiOrder=vercel,grok keeps Grok as fallback even with an explicit grokModel=grok-4.7; the fallback uses grok-4.7.
    const r47 = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: Object.assign({}, baseArg, { grokModel: "grok-4.7" }),
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        assert.strictEqual(req.provider, "grok");
        assert.strictEqual(JSON.parse(req.body).model, "grok-4.7");
        assert.deepStrictEqual(JSON.parse(req.body).reasoning, { effort: "low" });
        return grokResponse('{"t":["Vercel限流轉Grok47"]}');
      },
    });
    assert.deepStrictEqual(r47.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r47.result.body)).lines[0].words,
      "Vercel to Grok\nVercel限流轉Grok47  〔Grok grok-4.7〕",
    );

    // When Vercel succeeds, Grok is never called (Grok is a fallback, not the primary).
    const rV = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: Object.assign({}, baseArg, { grokModel: "grok-4.7" }),
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["Vercel成功"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rV.requests.map((x) => x.provider), ["vercel"]);
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rV.result.body)).lines[0].words,
      "Vercel to Grok\nVercel成功  〔Vercel DeepSeek V4.1 Flash〕",
    );

    // Unknown provider names produce a config warning and are ignored, while valid entries still restrict the order.
    const rWarn = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: { showModel: "true", aiOrder: "vercel,bogus", vercelKey: "vck_ORDER", grokKey: grokSecret },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["未知供應商已忽略"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rWarn.requests.map((x) => x.provider), ["vercel"]);
    assert.ok(
      rWarn.logs.some((l) => l.includes("config warning:") && l.includes("aiOrder has unknown provider(s): bogus")),
      rWarn.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rWarn.result.body)).lines[0].words,
      "Vercel to Grok\n未知供應商已忽略  〔Vercel DeepSeek V4.1 Flash〕",
    );
  });

  await test("per-provider toggles disable providers without deleting keys across string, Loon boolean, QuanX prefs, and placeholders", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Toggle check")] });
    const allKeysQuery =
      "lang=zh-TW&mode=bilingual&showModel=true&cache=false&geminiKey=AIzaKEEP&vercelKey=vck_KEEP&openrouterKey=sk-or-KEEP&cfAccountId=0123456789abcdef0123456789abcdef&cfToken=cf_KEEP";

    // Disable Gemini only -> hits Vercel
    const rNoGemini = await runScript({
      store: {},
      body: song,
      argument: allKeysQuery + "&useGemini=false",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["走Vercel"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rNoGemini.requests.map((r) => r.provider), ["vercel"]);

    // Disable Gemini + Vercel -> hits OpenRouter
    const rNoGV = await runScript({
      store: {},
      body: song,
      argument: allKeysQuery + "&useGemini=false&useVercel=false",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "openrouter");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["走OR"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rNoGV.requests.map((r) => r.provider), ["openrouter"]);

    // Disable Gemini + Vercel + OpenRouter -> hits Cloudflare
    const rOnlyCF = await runScript({
      store: {},
      body: song,
      argument: allKeysQuery + "&useGemini=false&useVercel=false&useOpenrouter=false",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "cloudflare");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["走CF"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rOnlyCF.requests.map((r) => r.provider), ["cloudflare"]);

    // Disable all 4 -> goes straight to Google Translate with 3.2s pure-MT budget
    const rAllOff = await runScript({
      store: {},
      body: song,
      argument: allKeysQuery + "&useGemini=false&useVercel=false&useOpenrouter=false&useCloudflare=false",
      translateHandler: (req, q) => {
        assert.ok(req.timeout <= 1800, "expected pure-MT timeout <= 1800, got " + req.timeout);
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "純Google") };
      },
    });
    assert.ok(rAllOff.requests.every((r) => ["android-at", "ios-it", "dict-chrome-ex", "gtx"].includes(r.provider)));
    assert.ok(rAllOff.logs.some((l) => l.includes("ai=none")), rAllOff.logs.join("\n"));

    // Loon native boolean switch object skips Gemini and emits NO warning for disabled bad Cloudflare config
    const rLoon = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: true,
        cache: false,
        useGemini: false,
        geminiKey: "AIzaKEEP",
        useVercel: true,
        vercelKey: "vck_KEEP",
        useCloudflare: false,
        cfAccountId: "bad-hex",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["Loon開關"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rLoon.requests.map((r) => r.provider), ["vercel"]);
    assert.ok(!rLoon.logs.some((l) => l.includes("config warning:")), rLoon.logs.join("\n"));

    // Quantumult X $prefs switch disables Gemini and routes to Vercel
    const rQx = await runScript({
      quanX: true,
      store: {
        spotify_lyrics_use_gemini: "false",
        spotify_lyrics_gemini_key: "AIzaKEEP",
        spotify_lyrics_vercel_key: "vck_KEEP",
        spotify_lyrics_show_model: "true",
      },
      body: song,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["QX開關"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rQx.requests.map((r) => r.provider), ["vercel"]);

    // Unsubstituted placeholder falls back to store (if set) or defaults to enabled
    const rPlaceholderStore = await runScript({
      store: { spotify_lyrics_use_gemini: "false" },
      body: song,
      argument: allKeysQuery + "&useGemini={{{useGemini}}}",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["佔位符回退"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rPlaceholderStore.requests.map((r) => r.provider), ["vercel"]);

    const rPlaceholderDefault = await runScript({
      store: {},
      body: song,
      argument: allKeysQuery + "&useGemini={{{useGemini}}}",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "gemini:gemini-helium");
        return {
          status: 200,
          body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["預設開啟"] }) }] } }] }),
        };
      },
    });
    assert.deepStrictEqual(rPlaceholderDefault.requests.map((r) => r.provider), ["gemini:gemini-helium"]);
  });

  await test("official DeepSeek and Grok toggles, Loon booleans, QuanX prefs, and placeholders work without deleting keys", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Toggle official")] });
    const baseQuery =
      "lang=zh-TW&mode=bilingual&showModel=true&cache=false&deepseekKey=sk-ds-KEEP&grokKey=xai-KEEP&vercelKey=vck_KEEP";

    // Disable DeepSeek only -> Grok official runs before Vercel.
    const rNoDS = await runScript({
      store: {},
      body: song,
      argument: baseQuery + "&useDeepseek=false",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["走Grok"]}');
      },
    });
    assert.deepStrictEqual(rNoDS.requests.map((r) => r.provider), ["grok"]);

    // Disable both official providers -> Vercel runs even though both keys are still present.
    const rNoOfficial = await runScript({
      store: {},
      body: song,
      argument: baseQuery + "&useDeepseek=false&useGrok=false",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["走Vercel"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rNoOfficial.requests.map((r) => r.provider), ["vercel"]);

    // Loon native boolean switches: DeepSeek on, Grok off -> DeepSeek official is used.
    const rLoon = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: {
        showModel: true,
        cache: false,
        useDeepseek: true,
        deepseekKey: "sk-ds-KEEP",
        useGrok: false,
        grokKey: "xai-BAD KEY",
        useVercel: true,
        vercelKey: "vck_KEEP",
      },
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "deepseek");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["Loon走DS"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(rLoon.requests.map((r) => r.provider), ["deepseek"]);
    assert.ok(!rLoon.logs.some((l) => l.includes("config warning:")), rLoon.logs.join("\n"));

    // Quantumult X $prefs keys: DeepSeek first, then disable it to fall through to Grok.
    const qxStore = {
      spotify_lyrics_cache: "false",
      spotify_lyrics_gemini_key: "AIzaKEEP",
      spotify_lyrics_use_gemini: "false",
      spotify_lyrics_deepseek_key: "sk-ds-KEEP",
      spotify_lyrics_use_deepseek: "true",
      spotify_lyrics_grok_key: "xai-KEEP",
      spotify_lyrics_use_grok: "true",
      spotify_lyrics_vercel_key: "vck_KEEP",
      spotify_lyrics_use_vercel: "true",
    };
    const qxDS = await runScript({
      quanX: true,
      store: qxStore,
      body: song,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "deepseek");
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["QX走DS"]}' } }] }) };
      },
    });
    assert.deepStrictEqual(qxDS.requests.map((r) => r.provider), ["deepseek"]);
    qxStore.spotify_lyrics_use_deepseek = "false";
    const qxGrok = await runScript({
      quanX: true,
      store: qxStore,
      body: song,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["QX走Grok"]}');
      },
    });
    assert.deepStrictEqual(qxGrok.requests.map((r) => r.provider), ["grok"]);

    // Unsubstituted placeholder falls back to the saved store switch (false) and skips DeepSeek.
    const rPlaceholder = await runScript({
      store: { spotify_lyrics_use_deepseek: "false" },
      body: song,
      argument:
        "lang=zh-TW&mode=bilingual&cache=false&deepseekKey=sk-ds-KEEP&grokKey=xai-KEEP&useDeepseek={{{useDeepseek}}}&useGrok=true",
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["佔位符走Grok"]}');
      },
    });
    assert.deepStrictEqual(rPlaceholder.requests.map((r) => r.provider), ["grok"]);
  });

  await test("emits safe config warnings for wrapped/whitespace official DeepSeek and Grok keys without leaking secrets", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Warn official")] });
    const dsSecret = "sk-ds-WRAPPED_SECRET";
    const grokSecret = "xai-BAD_SECRET";
    const res = await runScript({
      body: song,
      argument:
        '"lang=zh-TW&mode=bilingual&deepseekKey={{{' +
        dsSecret +
        "}}}&grokKey=xai BAD " +
        grokSecret +
        "&vercelModel=deepseek-v4.1-flash-1214&geminiModel=../../evil&useVercel=false&useOpenrouter=false&useCloudflare=false\"",
      translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, () => "僅Google") }),
    });
    const warnLog = res.logs.find((l) => l.includes("config warning:")) || "";
    assert.ok(warnLog.includes("deepseekKey wrapped in {{{...}}}"), warnLog);
    assert.ok(warnLog.includes("grokKey contains whitespace"), warnLog);
    assert.ok(warnLog.includes("vercelModel has invalid model format"), warnLog);
    assert.ok(warnLog.includes("geminiModel has invalid model format"), warnLog);
    const allLogs = res.logs.join("\n");
    assert.ok(!allLogs.includes(dsSecret), allLogs);
    assert.ok(!allLogs.includes(grokSecret), allLogs);
    assert.ok(res.logs.some((l) => l.includes("ai=none")), res.logs.join("\n"));
  });

  await test("4-tier AI cascading reserves 2000ms per downstream tier within 14.5s and fast-fails cleanly", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Four tier cascade")] });
    const fourTierArg = {
      showModel: "true",
      geminiKey: "AIzaFOUR",
      vercelKey: "vck_FOUR",
      openrouterKey: "sk-or-FOUR",
      cfAccountId: "0123456789abcdef0123456789abcdef",
      cfToken: "cf_FOUR",
    };

    // Case A: worst-case sequential timeouts across all 4 tiers stay strictly within 12.5s AI budget (2s Google reserve)
    const startA = 1_700_000_000_000;
    let nowA = startA;
    const resA = await runScript({
      loon: true,
      store: {},
      body: song,
      nowFn: () => nowA,
      argument: fourTierArg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          assert.strictEqual(req.timeout, 4000);
          nowA += 4000;
          return new Error("request timeout");
        }
        if (req.provider === "gemini:gemini-3.5-flash-lite") {
          assert.strictEqual(req.timeout, 2500);
          nowA += 2500;
          return new Error("request timeout");
        }
        if (req.provider === "vercel") {
          assert.strictEqual(req.timeout, 2000);
          nowA += 2000;
          return new Error("request timeout");
        }
        if (req.provider === "openrouter") {
          assert.strictEqual(req.timeout, 2000);
          nowA += 2000;
          return new Error("request timeout");
        }
        assert.strictEqual(req.provider, "cloudflare");
        assert.strictEqual(req.timeout, 2000);
        nowA += 2000;
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["四層保底成功"]}' } }] }),
        };
      },
    });
    assert.strictEqual(nowA - startA, 12500);
    assert.deepStrictEqual(
      resA.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "gemini:gemini-3.5-flash-lite", "vercel", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resA.result.body)).lines[0].words,
      "Four tier cascade\n四層保底成功  〔Cloudflare Llama 3.3〕",
    );

    // Case B: fast Gemini 403 jumps straight to Vercel with full 7000ms timeout for the DeepSeek primary, then 402 -> OR 429 -> CF
    const startB = 1_700_000_000_000;
    const resB = await runScript({
      loon: true,
      store: {},
      body: song,
      nowFn: () => startB,
      argument: fourTierArg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return { status: 403, body: JSON.stringify({ error: { message: "API key invalid" } }) };
        }
        if (req.provider === "vercel") {
          // Auto 4-tier: 12.5s AI deadline minus 2 downstream tiers * 2000ms reserve = ~8500ms.
          assert.ok(req.timeout >= 8400 && req.timeout <= 8500, "expected ~8500ms, got " + req.timeout);
          assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        if (req.provider === "openrouter") {
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        assert.strictEqual(req.provider, "cloudflare");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["快速串聯CF"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(
      resB.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "vercel", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resB.result.body)).lines[0].words,
      "Four tier cascade\n快速串聯CF  〔Cloudflare Llama 3.3〕",
    );
  });

  await test("6-tier AI cascading (with official DeepSeek and Grok) reserves 1600ms per downstream tier within 14.5s and fast-fails cleanly", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Six tier cascade")] });
    const sixTierArg = {
      showModel: "true",
      geminiKey: "AIzaSIX",
      deepseekKey: "sk-ds-SIX",
      grokKey: "xai-SIX",
      vercelKey: "vck_SIX",
      openrouterKey: "sk-or-SIX",
      cfAccountId: "0123456789abcdef0123456789abcdef",
      cfToken: "cf_SIX",
    };

    // Case A: helium times out after 4s; the remaining five tiers each get 1.6s within the 12.5s AI budget.
    const startA = 1_700_000_000_000;
    let nowA = startA;
    const resA = await runScript({
      loon: true,
      store: {},
      body: song,
      nowFn: () => nowA,
      argument: sixTierArg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          assert.strictEqual(req.timeout, 4000);
          nowA += 4000;
          return new Error("request timeout");
        }
        if (req.provider === "deepseek") {
          assert.strictEqual(JSON.parse(req.body).model, "deepseek-flash");
          assert.strictEqual(req.timeout, 2100);
          nowA += 2100;
          return new Error("request timeout");
        }
        if (req.provider === "grok") {
          assert.strictEqual(JSON.parse(req.body).model, "grok-4.3");
          assert.strictEqual(req.timeout, 1600);
          nowA += 1600;
          return new Error("request timeout");
        }
        if (req.provider === "vercel") {
          assert.strictEqual(req.timeout, 1600);
          nowA += 1600;
          return new Error("request timeout");
        }
        if (req.provider === "openrouter") {
          assert.strictEqual(req.timeout, 1600);
          nowA += 1600;
          return new Error("request timeout");
        }
        assert.strictEqual(req.provider, "cloudflare");
        assert.strictEqual(req.timeout, 1600);
        nowA += 1600;
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["六層保底成功"]}' } }] }),
        };
      },
    });
    assert.strictEqual(nowA - startA, 12500);
    assert.deepStrictEqual(
      resA.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "deepseek", "grok", "vercel", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resA.result.body)).lines[0].words,
      "Six tier cascade\n六層保底成功  〔Cloudflare Llama 3.3〕",
    );

    // Case B: fast group-fatal failures skip Gemini/DeepSeek/Grok/Vercel, then OpenRouter 429 -> Cloudflare.
    const startB = 1_700_000_000_000;
    const storeB = {};
    const resB = await runScript({
      loon: true,
      store: storeB,
      body: song,
      nowFn: () => startB,
      argument: sixTierArg,
      translateHandler: (req) => {
        if (req.provider === "gemini:gemini-helium") {
          return { status: 403, body: JSON.stringify({ error: { message: "API key invalid" } }) };
        }
        if (req.provider === "deepseek") {
          assert.strictEqual(req.timeout, 6100);
          assert.strictEqual(JSON.parse(req.body).model, "deepseek-flash");
          return { status: 401, body: JSON.stringify({ error: { message: "Authentication Fails" } }) };
        }
        if (req.provider === "grok") {
          assert.strictEqual(req.timeout, 7700);
          assert.strictEqual(JSON.parse(req.body).model, "grok-4.3");
          return { status: 403, body: JSON.stringify({ error: { message: "Access denied" } }) };
        }
        if (req.provider === "vercel") {
          // Auto 6-tier: 12.5s AI deadline minus 2 downstream tiers * 1600ms reserve = ~9300ms.
          assert.ok(req.timeout >= 9200 && req.timeout <= 9300, "expected ~9300ms, got " + req.timeout);
          assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        if (req.provider === "openrouter") {
          return { status: 429, body: JSON.stringify({ error: { message: "rate limited" } }) };
        }
        assert.strictEqual(req.provider, "cloudflare");
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: '{"t":["六層快速串聯CF"]}' } }] }),
        };
      },
    });
    assert.deepStrictEqual(
      resB.requests.map((r) => r.provider),
      ["gemini:gemini-helium", "deepseek", "grok", "vercel", "openrouter", "cloudflare"],
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(resB.result.body)).lines[0].words,
      "Six tier cascade\n六層快速串聯CF  〔Cloudflare Llama 3.3〕",
    );
    const savedB = JSON.parse(storeB.spotify_lyrics_ai_state_v1).cooldowns;
    assert.ok(savedB["gemini:gemini-helium"] > startB + 5 * 60 * 1000);
    assert.ok(savedB["deepseek:deepseek-flash"] > startB + 5 * 60 * 1000);
    assert.ok(savedB["grok:grok-4.3"] > startB + 5 * 60 * 1000);
    assert.ok(savedB["vercel:deepseek/deepseek-v4.1-flash-1214"] > startB + 5 * 60 * 1000);
  });

  await test("edge cases: malformed protobuf/JSON pass through, exhausted strict AI budgets notify with retry times, and strictModel still reuses exact official zh-Hant", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Edge case")] });

    // Malformed protobuf bodies (invalid wire type, truncated field/varint, truncated valid message) must pass through safely.
    const malformedBodies = [
      Buffer.from([0x0f, 0x7f]),
      Buffer.from([0x0a, 0x05, 0x41]),
      Buffer.from([0x08]),
      Buffer.from(song).subarray(0, 10),
    ];
    for (const badBody of malformedBodies) {
      const rBad = await runScript({ body: badBody });
      assert.strictEqual(rBad.requests.length, 0);
      assert.deepStrictEqual({ ...rBad.result }, {});
      assert.ok(
        rBad.logs.some((l) => l.includes("pass-through")),
        "malformed body should log pass-through: " + rBad.logs.join("\n"),
      );
    }

    // Malformed JSON must also pass through (main() catch logs error, pass-through) without any request.
    const rBadJson = await runScript({
      headers: { "content-type": "application/json" },
      body: '{"lyrics":{"lines":[{"words":"Hi"}' + "\n",
    });
    assert.strictEqual(rBadJson.requests.length, 0);
    assert.deepStrictEqual({ ...rBadJson.result }, {});
    assert.ok(
      rBadJson.logs.some((l) => l.includes("pass-through")),
      rBadJson.logs.join("\n"),
    );

    // strictModel with Vercel + Grok: when every AI provider times out, keep original lyrics, notify once,
    // do not fall back to Google, and record both cooldowns with their last errors.
    const timeoutArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      aiOrder: "vercel,grok",
      vercelKey: "vck_EDGE_TIMEOUT",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      grokKey: "xai-EDGE_TIMEOUT",
      grokModel: "grok-4.7",
    };
    const timeoutStore = {};
    const rTimeout = await runScript({
      loon: true,
      store: timeoutStore,
      body: song,
      argument: timeoutArg,
      translateHandler: (req) => {
        assert.ok(req.provider === "vercel" || req.provider === "grok");
        return new Error("request timeout");
      },
    });
    assert.deepStrictEqual(rTimeout.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.deepStrictEqual({ ...rTimeout.result }, {});
    assert.strictEqual(rTimeout.notifications.length, 1);
    assert.ok(rTimeout.notifications[0].includes("AI 翻譯失敗"), rTimeout.notifications[0]);
    assert.ok(rTimeout.notifications[0].includes("request timeout"), rTimeout.notifications[0]);
    assert.ok(!rTimeout.logs.some((l) => l.includes("AI fallback to Google")), rTimeout.logs.join("\n"));
    assert.ok(
      rTimeout.logs.some(
        (l) => l.includes("AI request vercel:deepseek/deepseek-v4.1-flash-1214 timeout=") && l.includes("remaining="),
      ),
      rTimeout.logs.join("\n"),
    );
    const savedTimeout = JSON.parse(timeoutStore.spotify_lyrics_ai_state_v1);
    assert.ok(savedTimeout.cooldowns["vercel:deepseek/deepseek-v4.1-flash-1214"] > Date.now());
    assert.ok(savedTimeout.cooldowns["grok:grok-4.7"] > Date.now());
    assert.ok(
      rTimeout.logs.some((l) => l.includes("strictModel=on and AI failed") && l.includes("vercel:deepseek/deepseek-v4.1-flash-1214: request timeout")),
      rTimeout.logs.join("\n"),
    );

    // Next request with the same config skips both cooled providers and reports retry seconds, with zero requests.
    const rCooldownAgain = await runScript({
      loon: true,
      store: timeoutStore,
      body: song,
      argument: timeoutArg,
      translateHandler: () => {
        throw new Error("providers must not be called while cooled down");
      },
    });
    assert.strictEqual(rCooldownAgain.requests.length, 0);
    assert.deepStrictEqual({ ...rCooldownAgain.result }, {});
    assert.ok(
      rCooldownAgain.logs.some((l) => /cooldown \(last error: request timeout\) \[retry in \d+s\]/.test(l)),
      rCooldownAgain.logs.join("\n"),
    );

    // strictModel still reuses an exact official zh-Hant alternative without calling AI or Google.
    const officialSong = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      alternatives: [makeAlternative("zh-Hant", ["官方繁體"])],
    });
    const rOfficial = await runScript({
      body: officialSong,
      argument: { strictModel: "true", cache: "false", geminiKey: "AIzaEDGE_OFFICIAL", geminiModel: "gemini-helium" },
      translateHandler: () => {
        throw new Error("AI must not be called when exact official zh-Hant is available");
      },
    });
    assert.strictEqual(rOfficial.requests.length, 0);
    assert.strictEqual(decodeColorLyrics(Buffer.from(rOfficial.result.body)).lines[0].words, "Hello\n官方繁體");

    // Malformed AI output is reported with a sanitized, length-limited response prefix for diagnosis.
    const rParse = await runScript({
      body: song,
      argument: { strictModel: "true", cache: "false", geminiKey: "AIzaEDGE_PARSE", geminiModel: "gemini-helium" },
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ text: "plain text not JSON, echo AIzaEDGE_PARSE" }] } }],
        }),
      }),
    });
    assert.deepStrictEqual({ ...rParse.result }, {});
    assert.ok(
      rParse.logs.some(
        (l) =>
          l.includes("AI response parse failed via gemini:gemini-helium") &&
          l.includes("invalid AI JSON") &&
          l.includes("response prefix:"),
      ),
      rParse.logs.join("\n"),
    );
    assert.ok(rParse.logs.every((l) => !l.includes("AIzaEDGE_PARSE")), rParse.logs.join("\n"));
  });

  await test("OpenAI-compatible finish reasons, refusals and reasoning-only replies are no-cooldown diagnostics; array parsing trims only edge blanks and rejects real misalignment", async () => {
    const song = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Line one"), makeLine(10, "Line two")],
    });
    const baseArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      vercelKey: "vck_PARSE",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
    };

    const noCooldownCases = [
      {
        name: "length",
        body: { choices: [{ finish_reason: "length", message: { content: '{"t":["partial' } }] },
        expect: "finishReason:length (no usable text)",
      },
      {
        name: "content_filter",
        body: { choices: [{ finish_reason: "content_filter", message: { content: "" } }] },
        expect: "finishReason:content_filter (no usable text)",
      },
      {
        name: "refusal",
        body: { choices: [{ finish_reason: "stop", message: { content: "", refusal: "I can't translate that" } }] },
        expect: "AI refusal: I can't translate that",
      },
      {
        name: "reasoning only",
        body: { choices: [{ finish_reason: "stop", message: { content: "", reasoning_content: "hidden thinking" } }] },
        expect: "empty vercel content (reasoning only)",
      },
    ];
    for (const c of noCooldownCases) {
      const store = {};
      const r = await runScript({
        loon: true,
        store,
        body: song,
        argument: baseArg,
        translateHandler: () => ({ status: 200, body: JSON.stringify(c.body) }),
      });
      assert.deepStrictEqual({ ...r.result }, {}, c.name);
      assert.strictEqual(r.notifications.length, 1, c.name);
      assert.ok(r.notifications[0].includes(c.expect), c.name + ": " + r.notifications[0]);
      assert.strictEqual(
        store.spotify_lyrics_ai_state_v1,
        undefined,
        c.name + " must not cool down the provider",
      );
    }

    // Leading/trailing blank entries are harmless wrapping noise: trim them and keep alignment.
    const rTrim = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: baseArg,
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: JSON.stringify({ t: ["", "譯文一", "譯文二", ""] }) },
            },
          ],
        }),
      }),
    });
    assert.deepStrictEqual(rTrim.requests.map((x) => x.provider), ["vercel"]);
    const decTrim = decodeColorLyrics(Buffer.from(rTrim.result.body));
    assert.deepStrictEqual(decTrim.lines.map((l) => l.words), [
      "Line one\n譯文一  〔Vercel DeepSeek V4.1 Flash〕",
      "Line two\n譯文二",
    ]);
    assert.ok(
      rTrim.logs.some((l) => l.includes("ignored 2 leading/trailing blank AI entries")),
      rTrim.logs.join("\n"),
    );

    // Extra real text (middle, or unblank edges) is NEVER guessed at; the batch fails without cooldown and logs a preview.
    for (const t of [
      ["譯文一", "多出來的一句", "譯文二"],
      ["前綴說明", "譯文一", "譯文二"],
    ]) {
      const store = {};
      const rMismatch = await runScript({
        loon: true,
        store,
        body: song,
        argument: baseArg,
        translateHandler: () => ({
          status: 200,
          body: JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ t: t }) } }] }),
        }),
      });
      assert.deepStrictEqual({ ...rMismatch.result }, {});
      assert.strictEqual(rMismatch.notifications.length, 1);
      assert.ok(rMismatch.notifications[0].includes("AI line count mismatch (3/2)"), rMismatch.notifications[0]);
      assert.ok(
        rMismatch.logs.some(
          (l) =>
            l.includes("AI response parse failed via vercel:deepseek/deepseek-v4.1-flash-1214") &&
            l.includes("AI line count mismatch (3/2)") &&
            l.includes("response prefix:"),
        ),
        rMismatch.logs.join("\n"),
      );
      assert.strictEqual(store.spotify_lyrics_ai_state_v1, undefined, "mismatch must not cool down the provider");
    }
  });

  await test("malformed braced JSON, Grok refusal/reasoning-only are no-cooldown; official DeepSeek uses 15s cap", async () => {
    const song = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Line one"), makeLine(10, "Line two")],
    });
    const vercelArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      vercelKey: "vck_BRACED",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
    };

    // Malformed JSON containing braces must NOT throw bare SyntaxError or cool down the provider.
    for (const bad of ['{"t":["bad",}', "prefix {broken} suffix"]) {
      const store = {};
      const rBad = await runScript({
        loon: true,
        store,
        body: song,
        argument: vercelArg,
        translateHandler: () => ({
          status: 200,
          body: JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: bad } }] }),
        }),
      });
      assert.deepStrictEqual({ ...rBad.result }, {}, bad);
      assert.strictEqual(rBad.notifications.length, 1, bad);
      assert.ok(rBad.notifications[0].includes("invalid AI JSON"), rBad.notifications[0]);
      assert.strictEqual(store.spotify_lyrics_ai_state_v1, undefined, bad + " must not cool down provider");
    }

    // Prose with non-JSON braces before a valid JSON array falls through and parses cleanly.
    const rFallthrough = await runScript({
      loon: true,
      store: {},
      body: song,
      argument: vercelArg,
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: 'note {ignored} ["譯文一", "譯文二"]' } }],
        }),
      }),
    });
    assert.deepStrictEqual(
      decodeColorLyrics(Buffer.from(rFallthrough.result.body)).lines.map((l) => l.words),
      ["Line one\n譯文一  〔Vercel DeepSeek V4.1 Flash〕", "Line two\n譯文二"],
    );

    // Grok Responses API refusal and reasoning-only replies are no-cooldown control errors.
    const grokArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      grokKey: "xai-PARSE",
      grokModel: "grok-4.3",
    };
    const grokCases = [
      {
        name: "grok refusal",
        body: {
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "refusal", refusal: "Cannot translate explicit content" }],
            },
          ],
        },
        expect: "AI refusal: Cannot translate explicit content",
      },
      {
        name: "grok reasoning only",
        body: { output: [{ type: "reasoning", summary: [] }] },
        expect: "empty grok content (reasoning only)",
      },
    ];
    for (const c of grokCases) {
      const store = {};
      const rG = await runScript({
        loon: true,
        store,
        body: song,
        argument: grokArg,
        translateHandler: () => ({ status: 200, body: JSON.stringify(c.body) }),
      });
      assert.deepStrictEqual({ ...rG.result }, {}, c.name);
      assert.strictEqual(rG.notifications.length, 1, c.name);
      assert.ok(rG.notifications[0].includes(c.expect), c.name + ": " + rG.notifications[0]);
      assert.strictEqual(store.spotify_lyrics_ai_state_v1, undefined, c.name + " must not cool down Grok");
    }

    // Official DeepSeek uses 15s cap in explicit/strict mode and is bounded by 12.5s in auto mode.
    let explicitTimeout = 0;
    await runScript({
      loon: true,
      store: {},
      body: song,
      argument: { strictModel: "true", cache: "false", deepseekKey: "sk-ds-TMO", deepseekModel: "deepseek-flash" },
      translateHandler: (req) => {
        explicitTimeout = req.timeout;
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["一","二"]}' } }] }) };
      },
    });
    assert.ok(explicitTimeout >= 14900 && explicitTimeout <= 15000, "expected ~15000ms, got " + explicitTimeout);

    let autoTimeout = 0;
    await runScript({
      loon: true,
      store: {},
      body: song,
      argument: { cache: "false", deepseekKey: "sk-ds-TMO" },
      translateHandler: (req) => {
        autoTimeout = req.timeout;
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"t":["一","二"]}' } }] }) };
      },
    });
    assert.ok(autoTimeout >= 12400 && autoTimeout <= 12500, "expected ~12500ms, got " + autoTimeout);
  });

  await test("latency history lowers downstream reserve conservatively (max x1.2, 0.6x floor, TTL, timeout clear, resetAi, write-skip, dedup, bounds)", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Dynamic budget")] });
    let now = 1_700_000_000_000;
    const store = {};
    const grokArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      aiOrder: "grok",
      grokKey: "xai-LAT",
      grokModel: "grok-4.3",
    };
    // Three successful 4s Grok attempts populate the latency history (250ms bucketed + updatedAt).
    for (let i = 0; i < 3; i++) {
      const r = await runScript({
        loon: true,
        store,
        body: song,
        nowFn: () => now,
        argument: grokArg,
        translateHandler: (req) => {
          assert.strictEqual(req.provider, "grok");
          now += 4000;
          return grokResponse('{"t":["快速Grok"]}');
        },
      });
      assert.deepStrictEqual(r.requests.map((x) => x.provider), ["grok"]);
    }
    const latency = JSON.parse(store.spotify_lyrics_ai_latency_v1);
    assert.strictEqual(latency.schema, 1);
    assert.deepStrictEqual(latency.providers["grok:grok-4.3"].samples, [4000, 4000, 4000]);
    assert.strictEqual(latency.providers["grok:grok-4.3"].updatedAt, now);

    const vercelGrokArg = {
      showModel: "true",
      strictModel: "true",
      cache: "false",
      aiOrder: "vercel,grok",
      vercelKey: "vck_LAT",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      grokKey: "xai-LAT",
      grokModel: "grok-4.3",
    };
    // Optimistic observed Grok latency (max 4s * 1.2 = 4800ms) lowers the special 7000ms reserve to 4800ms,
    // giving Vercel 17s - 4800ms = ~12.2s instead of ~10s.
    const r = await runScript({
      loon: true,
      store,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(
            req.timeout >= 12150 && req.timeout <= 12200,
            "expected ~12200ms with dynamic Grok reserve, got " + req.timeout,
          );
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        assert.strictEqual(req.provider, "grok");
        now += 4000;
        return grokResponse('{"t":["動態預留後Grok"]}');
      },
    });
    assert.deepStrictEqual(r.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.ok(
      r.logs.some((l) =>
        l.includes(
          "dynamic tier reserve: grok:grok-4.3=4800ms (base 7000ms, max 4000ms x1.2, samples 3)",
        ),
      ),
      r.logs.join("\n"),
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(r.result.body)).lines[0].words,
      "Dynamic budget\n動態預留後Grok  〔Grok 4.3〕",
    );

    // 0.6x floor: [1000, 1000, 1000] clamps Grok reserve at 7000 * 0.6 = 4200ms (~12800ms for Vercel).
    const floorStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [1000, 1000, 1000], updatedAt: now } },
      }),
    };
    const rFloor = await runScript({
      loon: true,
      store: floorStore,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(
            req.timeout >= 12750 && req.timeout <= 12800,
            "expected ~12800ms with 0.6x floor reserve, got " + req.timeout,
          );
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 1000;
        return grokResponse('{"t":["下限Grok"]}');
      },
    });
    assert.ok(
      rFloor.logs.some((l) => l.includes("grok:grok-4.3=4200ms (base 7000ms, max 1000ms x1.2, samples 3)")),
      rFloor.logs.join("\n"),
    );

    // Fewer than 3 samples: keep the static 7000ms Grok reserve (~10s for Vercel).
    const fewStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [4000, 4000], updatedAt: now } },
      }),
    };
    const rFew = await runScript({
      loon: true,
      store: fewStore,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(
            req.timeout >= 9900 && req.timeout <= 10000,
            "expected ~10000ms with static reserve, got " + req.timeout,
          );
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 4000;
        return grokResponse('{"t":["樣本不足用靜態"]}');
      },
    });
    assert.deepStrictEqual(rFew.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.ok(!rFew.logs.some((l) => l.includes("dynamic tier reserve")), rFew.logs.join("\n"));

    // Slow observed Grok latency never increases the reserve above the static 7000ms base.
    const slowStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [12000, 12000, 12000], updatedAt: now } },
      }),
    };
    const rSlow = await runScript({
      loon: true,
      store: slowStore,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(
            req.timeout >= 9900 && req.timeout <= 10000,
            "expected ~10000ms (static base cap), got " + req.timeout,
          );
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 12000;
        return grokResponse('{"t":["慢Grok不加大預留"]}');
      },
    });
    assert.deepStrictEqual(rSlow.requests.map((x) => x.provider), ["vercel", "grok"]);
    assert.ok(!rSlow.logs.some((l) => l.includes("dynamic tier reserve")), rSlow.logs.join("\n"));

    // Timeout starvation recovery: timing out clears optimistic latency history so next attempt uses static 7000ms.
    const tmoStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [3000, 3000, 3000], updatedAt: now } },
      }),
    };
    const rTmo = await runScript({
      loon: true,
      store: tmoStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => new Error("request timeout"),
    });
    assert.ok(
      rTmo.logs.some((l) =>
        l.includes("cleared latency history for grok:grok-4.3 after timeout (reverted to static reserve)"),
      ),
      rTmo.logs.join("\n"),
    );
    assert.strictEqual(tmoStore.spotify_lyrics_ai_latency_v1, "");

    // 48h TTL expiry: stale samples are ignored and fall back to the static 7000ms reserve.
    const expiredStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: {
          "grok:grok-4.3": { samples: [3000, 3000, 3000], updatedAt: now - 49 * 60 * 60 * 1000 },
        },
      }),
    };
    const rExpired = await runScript({
      loon: true,
      store: expiredStore,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(req.timeout >= 9900 && req.timeout <= 10000, "expired TTL must use static 7000ms reserve");
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 4000;
        return grokResponse('{"t":["過期樣本退回靜態"]}');
      },
    });
    assert.ok(!rExpired.logs.some((l) => l.includes("dynamic tier reserve")), rExpired.logs.join("\n"));

    // resetAi=true clears BOTH spotify_lyrics_ai_state_v1 and spotify_lyrics_ai_latency_v1.
    const resetStore = {
      spotify_lyrics_ai_state_v1: JSON.stringify({ cooldowns: { "grok:grok-4.3": now + 60000 }, ver: SCRIPT_VERSION, cfg: "" }),
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [3000, 3000, 3000], updatedAt: now } },
      }),
    };
    const rReset = await runScript({
      loon: true,
      store: resetStore,
      body: song,
      nowFn: () => now,
      argument: Object.assign({}, vercelGrokArg, { resetAi: "clear-both" }),
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(req.timeout >= 9900 && req.timeout <= 10000, "resetAi must clear latency history");
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 4000;
        return grokResponse('{"t":["重置成功"]}');
      },
    });
    const resetState = JSON.parse(resetStore.spotify_lyrics_ai_state_v1);
    assert.strictEqual(resetState.cooldowns["grok:grok-4.3"], undefined, "resetAi must clear old Grok cooldown");
    assert.ok(resetState.cooldowns["vercel:deepseek/deepseek-v4.1-flash-1214"] > now, "new Vercel 402 is recorded");
    assert.deepStrictEqual(
      JSON.parse(resetStore.spotify_lyrics_ai_latency_v1).providers["grok:grok-4.3"].samples,
      [4000],
      "resetAi must clear old [3000,3000,3000] samples before recording the new 4000ms run",
    );
    assert.ok(rReset.logs.some((l) => l.includes("resetAi one-shot cleared AI cooldown state and latency history")));

    // Stable 5-sample window skips redundant writes when quantized bucket matches within 6h.
    const stableWrites = [];
    const stableRaw = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [4000, 4000, 4000, 4000, 4000], updatedAt: now } },
      }),
    };
    const stableStore = new Proxy(stableRaw, {
      set(target, prop, value) {
        stableWrites.push(String(prop));
        target[prop] = String(value);
        return true;
      },
    });
    await runScript({
      loon: true,
      store: stableStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => {
        now += 4050; // rounds to 4000ms bucket
        return grokResponse('{"t":["穩定不寫入"]}');
      },
    });
    assert.strictEqual(
      stableWrites.includes("spotify_lyrics_ai_latency_v1"),
      false,
      "same-bucket 5-sample window within 6h must skip store write",
    );

    // Unchanged output (1-2 lines echoed verbatim) must NOT record latency.
    const unchangedStore = {};
    await runScript({
      loon: true,
      store: unchangedStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => {
        now += 3500;
        return grokResponse('{"t":["Dynamic budget"]}');
      },
    });
    assert.strictEqual(unchangedStore.spotify_lyrics_ai_latency_v1, undefined, "unchanged output must not record latency");

    // Multi-model primary tier logs "dynamic tier reserve" once instead of once per model retry.
    const dedupStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [4000, 4000, 4000], updatedAt: now } },
      }),
    };
    const rDedup = await runScript({
      loon: true,
      store: dedupStore,
      body: song,
      nowFn: () => now,
      argument: {
        strictModel: "true",
        cache: "false",
        aiOrder: "vercel,grok",
        vercelKey: "vck_DEDUP",
        grokKey: "xai-DEDUP",
        grokModel: "grok-4.3",
      },
      translateHandler: (req) => {
        if (req.provider === "vercel") return { status: 403, body: JSON.stringify({ error: { message: "forbidden" } }) };
        now += 4000;
        return grokResponse('{"t":["去重日誌"]}');
      },
    });
    const dynLogs = rDedup.logs.filter((l) => l.includes("dynamic tier reserve:"));
    assert.strictEqual(dynLogs.length, 1, "expected 1 dynamic tier reserve log, got:\n" + rDedup.logs.join("\n"));

    // Tier budget reserved diagnostic includes plan: <type>=<ms>ms.
    let planNow = 1_700_000_000_000;
    const rPlan = await runScript({
      loon: true,
      store: {},
      body: song,
      nowFn: () => planNow,
      argument: {
        strictModel: "true",
        cache: "false",
        aiOrder: "deepseek,vercel,grok",
        deepseekKey: "sk-ds-PLAN",
        vercelKey: "vck_PLAN",
        vercelModel: "deepseek/deepseek-v4.1-flash-1214",
        grokKey: "xai-PLAN",
        grokModel: "grok-4.3",
      },
      translateHandler: (req) => {
        if (req.provider === "deepseek") {
          planNow += 9500;
          return { status: 402, body: JSON.stringify({ error: { message: "insufficient balance" } }) };
        }
        assert.strictEqual(req.provider, "grok");
        return grokResponse('{"t":["預算保留測試"]}');
      },
    });
    assert.ok(
      rPlan.logs.some((l) => l.includes("tier budget reserved (need ") && l.includes("plan: grok=7000ms)")),
      rPlan.logs.join("\n"),
    );

    // Corrupt JSON, wrong schema, sub-1ms sample sanitization, >5 window trim, and >24 LRU eviction.
    const corruptStore = { spotify_lyrics_ai_latency_v1: "{not valid json" };
    await runScript({
      loon: true,
      store: corruptStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => {
        now += 2000;
        return grokResponse('{"t":["重建統計"]}');
      },
    });
    assert.deepStrictEqual(JSON.parse(corruptStore.spotify_lyrics_ai_latency_v1).providers["grok:grok-4.3"].samples, [2000]);

    const manyProviders = {};
    for (let i = 0; i < 24; i++) {
      manyProviders["old:model-" + i] = { samples: [i === 0 ? 0.2 : 2500, 2500, 2500, 2500, 2500, 3000], updatedAt: now };
    }
    const lruStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({ schema: 1, providers: manyProviders }),
    };
    await runScript({
      loon: true,
      store: lruStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => {
        now += 2250;
        return grokResponse('{"t":["LRU測試"]}');
      },
    });
    const lruSaved = JSON.parse(lruStore.spotify_lyrics_ai_latency_v1);
    const lruKeys = Object.keys(lruSaved.providers);
    assert.strictEqual(lruKeys.length, 24);
    assert.strictEqual(lruSaved.providers["old:model-0"], undefined, "oldest LRU entry should be evicted");
    assert.strictEqual(lruSaved.providers["old:model-1"].samples.length, 5, "sample window must trim to 5");
    assert.ok(lruSaved.providers["old:model-1"].samples.every((s) => s >= 1), "samples must stay >= 1");
    assert.deepStrictEqual(lruSaved.providers["grok:grok-4.3"].samples, [2250]);

    // Wrong schema is ignored cleanly.
    const wrongSchemaStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 99,
        providers: { "grok:grok-4.3": { samples: [3000, 3000, 3000], updatedAt: now } },
      }),
    };
    const rWrongSchema = await runScript({
      loon: true,
      store: wrongSchemaStore,
      body: song,
      nowFn: () => now,
      argument: vercelGrokArg,
      translateHandler: (req) => {
        if (req.provider === "vercel") {
          assert.ok(req.timeout >= 9900 && req.timeout <= 10000, "wrong schema must fall back to static reserve");
          return { status: 402, body: JSON.stringify({ error: { message: "credits exhausted" } }) };
        }
        now += 3000;
        return grokResponse('{"t":["錯schema忽略"]}');
      },
    });
    assert.ok(!rWrongSchema.logs.some((l) => l.includes("dynamic tier reserve")), rWrongSchema.logs.join("\n"));

    // Sub-1ms sample sanitization preserves >=1ms when loaded from storage.
    const subMsStore = {
      spotify_lyrics_ai_latency_v1: JSON.stringify({
        schema: 1,
        providers: { "grok:grok-4.3": { samples: [0.2, 2500], updatedAt: now } },
      }),
    };
    await runScript({
      loon: true,
      store: subMsStore,
      body: song,
      nowFn: () => now,
      argument: grokArg,
      translateHandler: () => {
        now += 2500;
        return grokResponse('{"t":["小數消毒"]}');
      },
    });
    assert.deepStrictEqual(JSON.parse(subMsStore.spotify_lyrics_ai_latency_v1).providers["grok:grok-4.3"].samples, [1, 2500, 2500]);
  });

  await test("skips redundant persistentStore writes on unchanged state and retains 20 songs under 48-entry / 7-day cache", async () => {
    const baseNow = 1_700_000_000_000;
    const futureCd = baseNow + 10 * 60 * 1000;
    const rawStore = {
      spotify_lyrics_provider_v1: JSON.stringify({ preferred: "android-at", cooldowns: {} }),
      spotify_lyrics_ai_state_v1: JSON.stringify({
        cooldowns: {
          "gemini:gemini-helium": futureCd,
          "gemini:gemini-4-hydrogen": futureCd,
          "gemini:gemini-3.5-flash-lite": futureCd,
          "gemini:gemini-3.1-flash-lite": futureCd,
        },
        ver: SCRIPT_VERSION,
        cfg: aiStateFingerprint([
          "gemini:gemini-helium",
          "gemini:gemini-4-hydrogen",
          "gemini:gemini-3.5-flash-lite",
          "gemini:gemini-3.1-flash-lite",
        ]),
      }),
    };
    const writes = [];
    const trackedStore = new Proxy(rawStore, {
      set(target, prop, value) {
        writes.push(String(prop));
        target[prop] = String(value);
        return true;
      },
    });

    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "No redundant write")] });
    const rCooldown = await runScript({
      store: trackedStore,
      body: song,
      nowFn: () => baseNow,
      argument: "lang=zh-TW&mode=bilingual&cache=false&geminiKey=AIzaCD",
      translateHandler: (req, q) => {
        assert.strictEqual(req.provider, "android-at");
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "無重複寫入") };
      },
    });
    assert.strictEqual(decodeColorLyrics(Buffer.from(rCooldown.result.body)).lines[0].words, "No redundant write\n無重複寫入");
    assert.strictEqual(writes.includes("spotify_lyrics_ai_state_v1"), false, "unchanged AI state must not rewrite store");
    assert.strictEqual(writes.includes("spotify_lyrics_provider_v1"), false, "unchanged provider state must not rewrite store");

    // Empty initial AI state is not persisted when primary succeeds cleanly
    const cleanWrites = [];
    const cleanStore = new Proxy({}, {
      set(target, prop, value) {
        cleanWrites.push(String(prop));
        target[prop] = String(value);
        return true;
      },
    });
    await runScript({
      store: cleanStore,
      body: song,
      nowFn: () => baseNow,
      argument: "lang=zh-TW&mode=bilingual&cache=false&geminiKey=AIzaOK",
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: ["乾淨成功"] }) }] } }] }),
      }),
    });
    assert.strictEqual(cleanWrites.includes("spotify_lyrics_ai_state_v1"), false, "empty AI state must not write store");

    // Cache retains 20 distinct songs (above old 16 cap) and remains valid 2 days later (< 7-day TTL)
    const cacheStore = {};
    for (let i = 0; i < 20; i++) {
      const track = makeColorLyrics({ language: "en", lines: [makeLine(0, "Track line number " + i)] });
      const res = await runScript({
        store: cacheStore,
        body: track,
        nowFn: () => baseNow,
        translateHandler: (req, q) => ({ status: 200, body: defaultGoogleBody(req.provider, q, (l) => "譯:" + l) }),
      });
      assert.strictEqual(res.requests.length, 1);
    }
    const cacheObj = JSON.parse(cacheStore.spotify_lyrics_cache_v1);
    assert.strictEqual(Object.keys(cacheObj).length, 20);

    const twoDaysLater = baseNow + 2 * 24 * 60 * 60 * 1000;
    const replayFirst = await runScript({
      store: cacheStore,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Track line number 0")] }),
      nowFn: () => twoDaysLater,
    });
    assert.strictEqual(replayFirst.requests.length, 0, "song 0 must still hit cache after 20 songs and 2 days");
    const replayLast = await runScript({
      store: cacheStore,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Track line number 19")] }),
      nowFn: () => twoDaysLater,
    });
    assert.strictEqual(replayLast.requests.length, 0, "song 19 must still hit cache after 2 days");
  });

  await test("Quantumult X $prefs configures lang and mode when $argument is absent, while $argument takes precedence", async () => {
    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hello world")] });
    const store = {
      spotify_lyrics_lang: "ja",
      spotify_lyrics_mode: "native",
      spotify_lyrics_cache: "false",
    };
    let capturedTl = "";
    const rPrefs = await runScript({
      quanX: true,
      store,
      body: song,
      translateHandler: (req, q) => {
        const m = /[?&]tl=([^&]+)/.exec(req.url);
        capturedTl = m ? decodeURIComponent(m[1]) : "";
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "こんにちは世界") };
      },
    });
    assert.strictEqual(capturedTl, "ja");
    const decPrefs = decodeColorLyrics(Buffer.from(rPrefs.result.bodyBytes));
    assert.strictEqual(decPrefs.showTranslation, 1, "native mode from $prefs should set showTranslation=1");
    assert.strictEqual(decPrefs.alternatives.length, 1);
    assert.strictEqual(decPrefs.alternatives[0].language, "ja");
    assert.deepStrictEqual(decPrefs.alternatives[0].lines, ["こんにちは世界"]);

    let overrideTl = "";
    const rOverride = await runScript({
      quanX: true,
      store,
      body: song,
      argument: "lang=zh-TW&mode=bilingual&cache=false",
      translateHandler: (req, q) => {
        const m = /[?&]tl=([^&]+)/.exec(req.url);
        overrideTl = m ? decodeURIComponent(m[1]) : "";
        return { status: 200, body: defaultGoogleBody(req.provider, q, () => "哈囉世界") };
      },
    });
    assert.strictEqual(overrideTl, "zh-TW");
    const decOverride = decodeColorLyrics(Buffer.from(rOverride.result.bodyBytes));
    assert.strictEqual(decOverride.lines[0].words, "Hello world\n哈囉世界");
  });

  await test("Stash 5.0+ override declares all 27 native parameters with |json encoding and falls back cleanly when unexpanded", async () => {
    const stoverride = fs.readFileSync(path.join(__dirname, "..", "spotify-lyrics.stoverride"), "utf8");
    assert.ok(/^arguments-version:\s*1\s*$/m.test(stoverride), "arguments-version must be 1");
    assert.ok(
      /header-rewrite:[\s\S]*?request-del If-None-Match/.test(stoverride),
      "header-rewrite must strip If-None-Match",
    );

    const argsBlockMatch = /^arguments:\r?\n([\s\S]*?)\r?\nhttp:/m.exec(stoverride);
    assert.ok(argsBlockMatch, "arguments block must exist before http:");
    const declaredKeys = [];
    const declaredTypes = Object.create(null);
    const lines = argsBlockMatch[1].split(/\r?\n/);
    let currentKey = "";
    for (const line of lines) {
      const keyMatch = /^  ([A-Za-z0-9_]+):\s*$/.exec(line);
      if (keyMatch) {
        currentKey = keyMatch[1];
        assert.ok(/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(currentKey), "invalid Stash parameter name: " + currentKey);
        declaredKeys.push(currentKey);
        continue;
      }
      const typeMatch = /^    type:\s*(input|select|switch)\s*$/.exec(line);
      if (typeMatch && currentKey) declaredTypes[currentKey] = typeMatch[1];
    }

    const expectedKeys = [
      "lang",
      "mode",
      "showModel",
      "cache",
      "clearCache",
      "resetAi",
      "strictModel",
      "aiOrder",
      "useGemini",
      "geminiKey",
      "geminiModel",
      "useDeepseek",
      "deepseekKey",
      "deepseekModel",
      "useGrok",
      "grokKey",
      "grokModel",
      "useVercel",
      "vercelKey",
      "vercelModel",
      "useOpenrouter",
      "openrouterKey",
      "openrouterModel",
      "useCloudflare",
      "cfAccountId",
      "cfToken",
      "cfModel",
    ];
    assert.deepStrictEqual(declaredKeys, expectedKeys, "declared Stash parameters must match expected list");
    for (const key of expectedKeys) {
      assert.ok(declaredTypes[key], "missing type for Stash parameter: " + key);
    }

    const argLineMatch = /^\s*argument:\s*'([\s\S]*?)'\s*$/m.exec(stoverride);
    assert.ok(argLineMatch, "script argument template must exist as single-quoted string");
    const argTemplate = argLineMatch[1];
    const placeholderKeys = [];
    const phRe = /\$\{args\.([A-Za-z0-9_]+)\|json\}/g;
    let phMatch;
    while ((phMatch = phRe.exec(argTemplate)) !== null) {
      placeholderKeys.push(phMatch[1]);
    }
    assert.deepStrictEqual(
      placeholderKeys,
      declaredKeys,
      "argument ${args.*|json} placeholders must match declared parameters 1-to-1",
    );

    // Simulate Stash 5.0+ |json template expansion.
    const values = {
      lang: "zh-TW",
      mode: "bilingual",
      showModel: true,
      cache: false,
      clearCache: false,
      resetAi: false,
      strictModel: true,
      aiOrder: "vercel,grok",
      useGemini: false,
      geminiKey: "AIzaIGNORED",
      geminiModel: "",
      useDeepseek: true,
      deepseekKey: "",
      deepseekModel: "",
      useGrok: true,
      grokKey: "xai-STASH_GROK_1",
      grokModel: "",
      useVercel: true,
      vercelKey: "vck_STASH_TEST_1",
      vercelModel: "deepseek/deepseek-v4.1-flash-1214",
      useOpenrouter: true,
      openrouterKey: "",
      openrouterModel: "",
      useCloudflare: true,
      cfAccountId: "",
      cfToken: "",
      cfModel: "",
    };
    const expandedArg = argTemplate.replace(/\$\{args\.([A-Za-z0-9_]+)\|json\}/g, (_, k) => JSON.stringify(values[k]));
    assert.doesNotThrow(() => JSON.parse(expandedArg), "expanded Stash argument must be valid JSON");

    const song = makeColorLyrics({ language: "en", lines: [makeLine(0, "Stash test line")] });
    const rExpanded = await runScript({
      store: {},
      body: song,
      argument: expandedArg,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
        assert.strictEqual(req.headers.Authorization, "Bearer vck_STASH_TEST_1");
        return {
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ t: ["Stash 測試歌詞"] }) } }],
          }),
        };
      },
    });
    assert.strictEqual(
      rExpanded.logs.some((l) => l.includes("config warning:")),
      false,
      "expanded Stash argument must emit zero config warnings",
    );
    assert.strictEqual(rExpanded.requests.map((r) => r.provider).join(","), "vercel");
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rExpanded.result.body)).lines[0].words,
      "Stash test line\nStash 測試歌詞  〔Vercel DeepSeek V4.1 Flash〕",
    );

    // Simulate Stash < 5.0 passing the unexpanded literal template string.
    const rFallback = await runScript({
      store: {
        spotify_lyrics_vercel_key: "vck_BOXJS_FALLBACK",
        spotify_lyrics_show_model: "true",
        spotify_lyrics_cache: "false",
      },
      body: song,
      argument: argTemplate,
      translateHandler: (req) => {
        assert.strictEqual(req.provider, "vercel");
        assert.strictEqual(JSON.parse(req.body).model, "deepseek/deepseek-v4.1-flash-1214");
        assert.strictEqual(req.headers.Authorization, "Bearer vck_BOXJS_FALLBACK");
        return {
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ t: ["BoxJs 備援歌詞"] }) } }],
          }),
        };
      },
    });
    assert.strictEqual(
      rFallback.logs.some((l) => l.includes("config warning:")),
      false,
      "unexpanded Stash template must emit zero config warnings",
    );
    assert.strictEqual(
      decodeColorLyrics(Buffer.from(rFallback.result.body)).lines[0].words,
      "Stash test line\nBoxJs 備援歌詞  〔Vercel DeepSeek V4.1 Flash〕",
    );
  });

  console.log(passed + " tests passed");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
