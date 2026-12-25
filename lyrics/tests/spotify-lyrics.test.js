// Zero-dependency tests for lyrics/scripts/spotify-lyrics.js.
// Run with: node lyrics/tests/spotify-lyrics.test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "scripts", "spotify-lyrics.js"), "utf8");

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

function runScript({
  status = 200,
  headers = {},
  body,
  argument,
  quanX = false,
  loon = false,
  store = {},
  translateHandler,
  requestHeaders = { Authorization: "Bearer secret-spotify-token", Cookie: "sp_dc=secret" },
  url = "https://gew4-spclient.spotify.com/color-lyrics/v2/track/TRACK123SECRET",
} = {}) {
  return new Promise((resolve, reject) => {
    const requests = [];
    const logs = [];
    let settled = false;
    let harnessTimer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (harnessTimer) clearTimeout(harnessTimer);
      resolve({ result, requests, logs, store });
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
      console: { log: (...a) => logs.push(a.join(" ")) },
      setTimeout,
      clearTimeout,
      Uint8Array,
      ArrayBuffer,
      Date,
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
    assert.strictEqual(req.provider, "dict-chrome-ex");
    assert.strictEqual(req.method, "GET");
    assert.strictEqual(req["auto-cookie"], false);
    assert.ok(!req.url.includes("TRACK123SECRET"));
    assert.strictEqual(req.headers.Authorization, undefined);
    assert.strictEqual(req.headers.Cookie, undefined);
    assert.strictEqual(extractQuery(req), "Hello world\nGood night");
    assert.deepStrictEqual(extractQueries(req), ["Hello world", "Good night"]);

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
    assert.ok(logs.some((l) => /translated proto lyrics \(bilingual\) via dict-chrome-ex \(1 batch\(es\), en -> zh-Hant, \d+ms\)/.test(l)));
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
    assert.ok(strRes.logs.some((l) => /translated json lyrics \(bilingual\) via dict-chrome-ex \(1 batch\(es\), ja -> zh-Hant, \d+ms\)/.test(l)));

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
    assert.ok(logs.some((l) => /translated proto lyrics \(native\) via dict-chrome-ex \(1 batch\(es\), en -> zh-Hant, \d+ms\)/.test(l)));
  });

  await test("falls back across all 4 Google providers (429 -> HTML CAPTCHA -> ios-it -> gtx) with single-shot android-at POST", async () => {
    // 35 lines -> 2 parallel GET batches on dict-chrome-ex (max 30) and ios-it (max 30), 1 POST on android-at (max 120)
    const lines = Array.from({ length: 35 }, (_, i) => makeLine(i * 100, "Line " + i));
    const input = makeColorLyrics({ language: "en", lines });

    // dict-chrome-ex: 429, android-at: HTML CAPTCHA (also confirm no Referer/Origin!), ios-it: 200
    const r1 = await runScript({
      body: input,
      translateHandler: (req, q) => {
        if (req.provider === "dict-chrome-ex") return { status: 429, body: "rate limit" };
        if (req.provider === "android-at") {
          assert.strictEqual(req.method, "POST");
          assert.strictEqual(req.headers.Referer, undefined);
          assert.strictEqual(req.headers.Origin, undefined);
          return { status: 200, body: "<html><title>Sorry...</title></html>" };
        }
        return { status: 200, body: defaultGoogleBody(req.provider, q) };
      },
    });
    assert.deepStrictEqual(
      r1.requests.map((r) => r.provider),
      ["dict-chrome-ex", "dict-chrome-ex", "android-at", "ios-it", "ios-it"]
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
      translateHandler: (req, q) => {
        if (req.provider === "dict-chrome-ex") return { status: 403, body: "forbidden" };
        return { status: 200, body: defaultGoogleBody(req.provider, q) };
      },
    });
    const atReqs = rAt.requests.filter((r) => r.provider === "android-at");
    assert.strictEqual(atReqs.length, 1);
    assert.strictEqual(atReqs[0].method, "POST");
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
      ["dict-chrome-ex", "android-at", "ios-it", "gtx"]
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
    assert.ok(errLog.includes("dict-chrome-ex: HTTP 429"), errLog);
    assert.ok(errLog.includes("android-at: HTTP 429"), errLog);
    assert.ok(errLog.includes("ios-it: HTTP 429"), errLog);
    assert.ok(errLog.includes("gtx: HTTP 429"), errLog);
  });

  await test("recognizes Spotify 9.2.x official translation_languages (field 19) and JSON translationLanguages", async () => {
    // Exact match skips Google Translate
    const withZhHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      officialLanguages: ["zh-Hant", "ja"],
    });
    const r1 = await runScript({ body: withZhHant, argument: { lang: "zh-TW" } });
    assert.strictEqual(r1.requests.length, 0);
    assert.deepStrictEqual({ ...r1.result }, {});

    const withZhHans = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hello")],
      officialLanguages: ["zh-Hans", "fr"],
    });
    const r2 = await runScript({ body: withZhHans, argument: { lang: "zh-CN" } });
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

    // JSON translationLanguages exact match skips Google Translate
    const jsonExact = JSON.stringify({
      lyrics: { language: "en", lines: [{ words: "Hello" }], translationLanguages: ["ja", "fr"] },
    });
    const r4 = await runScript({ headers: { "Content-Type": "application/json" }, body: jsonExact, argument: { lang: "ja" } });
    assert.strictEqual(r4.requests.length, 0);
    assert.deepStrictEqual({ ...r4.result }, {});
  });

  await test("Spotify 9.2.10 scenario (native mode): zh-Hans alternative and official list do not block zh-TW translation", async () => {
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
    assert.ok(protoRes.requests[0].url.includes("tl=zh-TW"));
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
    assert.strictEqual(snakeRes.result.headers, undefined);
    const parsedSnake = JSON.parse(snakeRes.result.body);
    assert.deepStrictEqual(
      parsedSnake.lyrics.alternatives.map((a) => a.language),
      ["zh-Hant", "zh"],
    );
    assert.deepStrictEqual(parsedSnake.lyrics.translation_languages, ["zh-Hant", "zh-Hans", "fr"]);
    assert.strictEqual(parsedSnake.lyrics.translationLanguages, undefined);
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

  await test("dict-chrome-ex sends repeated q params and falls back when any translation item is empty", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "First"), makeLine(100, "Second")],
    });
    const res = await runScript({
      body: input,
      translateHandler: (req, q) => {
        if (req.provider === "dict-chrome-ex") {
          assert.deepStrictEqual(extractQueries(req), ["First", "Second"]);
          return { status: 200, body: JSON.stringify([["第一", "en"], ["", "en"]]) };
        }
        return { status: 200, body: defaultGoogleBody(req.provider, q, (l) => (l === "First" ? "第一" : "第二")) };
      },
    });
    assert.deepStrictEqual(
      res.requests.map((r) => r.provider),
      ["dict-chrome-ex", "android-at"],
    );
    assert.strictEqual(res.result.headers, undefined);
    assert.strictEqual(res.result.status, undefined);
    const decoded = decodeColorLyrics(Buffer.from(res.result.body));
    assert.deepStrictEqual(
      decoded.lines.map((l) => l.words),
      ["First\n第一", "Second\n第二"],
    );
  });

  await test("Quantumult X uses $task.fetch and returns bodyBytes without headers or status", async () => {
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
    assert.strictEqual(biRes.requests[0].method, "GET");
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

  await test("empty lyrics.language still translates via sl=auto", async () => {
    const input = makeColorLyrics({
      language: "",
      lines: [makeLine(0, "Mystery language line")],
    });
    const { result, requests } = await runScript({ body: input, argument: { mode: "native" } });
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(result.headers, undefined);
    assert.ok(requests[0].url.includes("sl=auto"));
    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.strictEqual(decoded.showTranslation, 1);
    assert.deepStrictEqual(decoded.alternatives[0], {
      language: "zh-Hant",
      lines: ["[T]Mystery language line"],
    });
    assert.deepStrictEqual(decoded.officialLanguages, ["zh-Hant"]);
  });

  await test("preserves existing official target-language alternative without calling Google", async () => {
    const protoWithZ1 = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("z1", ["嗨"])],
    });
    const r1 = await runScript({ body: protoWithZ1, argument: { lang: "zh-TW" } });
    assert.strictEqual(r1.requests.length, 0);
    assert.deepStrictEqual({ ...r1.result }, {});

    const protoWithZhHant = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("zh-Hant", ["嗨"])],
    });
    const rHant = await runScript({ body: protoWithZhHant, argument: { lang: "zh-TW" } });
    assert.strictEqual(rHant.requests.length, 0);
    assert.deepStrictEqual({ ...rHant.result }, {});

    const protoWithZh = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("zh", ["嗨"])],
    });
    const r2 = await runScript({ body: protoWithZh, argument: { lang: "zh-CN" } });
    assert.strictEqual(r2.requests.length, 0);
    assert.deepStrictEqual({ ...r2.result }, {});
  });

  await test("skips injection when Google translation output equals original lines", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Oh yeah"), makeLine(100, "Na na")],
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

  await test("batch splitting limits lines (30), raw chars (1200), and CJK URL-encoded length <= 1800 on GET, and runs batches in parallel", async () => {
    const jpChars = ["あ", "い", "う"];
    // Each 99-char Japanese line encodes to 891 chars: 2 lines fit (1785 <= 1800), 3 lines split into 2 batches (2 + 1).
    const jpThree = jpChars.map((ch, idx) => makeLine(idx, ch.repeat(99)));
    const resJp = await runScript({ body: makeColorLyrics({ language: "ja", lines: jpThree }) });
    assert.strictEqual(resJp.requests.length, 2);
    assert.strictEqual(extractQueries(resJp.requests[0]).length, 2);
    assert.strictEqual(extractQueries(resJp.requests[1]).length, 1);
    for (const r of resJp.requests) {
      const encodedQ = r.url.slice(r.url.indexOf("&q=") + 3);
      assert.ok(encodedQ.length <= 1800, "encoded q exceeded 1800: " + encodedQ.length);
    }

    // 6 unique 99-char Japanese lines -> 3 batches (2, 2, 2); verify all 3 run concurrently in 1 RTT
    const jpSix = Array.from({ length: 6 }, (_, idx) => makeLine(idx, jpChars[idx % jpChars.length].repeat(98) + idx));
    let inFlight = 0;
    let maxParallel = 0;
    const resPar = await runScript({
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
        if (req.provider === "dict-chrome-ex") return { status: 429, body: "limited" };
        return { status: 200, body: defaultGoogleBody(req.provider, q) };
      },
    });
    assert.deepStrictEqual(r1.requests.map((r) => r.provider), ["dict-chrome-ex", "android-at"]);
    const saved = JSON.parse(store.spotify_lyrics_provider_v1);
    assert.strictEqual(saved.preferred, "android-at");
    assert.ok(saved.cooldowns["dict-chrome-ex"] > Date.now());

    const r2 = await runScript({
      store,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Line B")] }),
    });
    assert.deepStrictEqual(r2.requests.map((r) => r.provider), ["android-at"]);
    assert.strictEqual(decodeColorLyrics(Buffer.from(r2.result.body)).lines[0].words, "Line B\n[T]Line B");
  });

  await test("cold-start staggered hedge races different host after 450ms and cancels stalled primary without cooldown", async () => {
    const store = {};
    const started = Date.now();
    const res = await runScript({
      store,
      body: makeColorLyrics({ language: "en", lines: [makeLine(0, "Hedge me")] }),
      translateHandler: (req, q) => {
        if (req.provider === "dict-chrome-ex") return { hang: true };
        return new Promise((resolve) => {
          setTimeout(() => resolve({ status: 200, body: defaultGoogleBody(req.provider, q) }), 20);
        });
      },
    });
    const elapsed = Date.now() - started;
    assert.deepStrictEqual(res.requests.map((r) => r.provider), ["dict-chrome-ex", "android-at"]);
    assert.ok(elapsed >= 400 && elapsed < 1200, "expected hedge win in 400-1200ms, got " + elapsed + "ms");
    assert.strictEqual(decodeColorLyrics(Buffer.from(res.result.body)).lines[0].words, "Hedge me\n[T]Hedge me");
    const saved = JSON.parse(store.spotify_lyrics_provider_v1);
    assert.strictEqual(saved.preferred, "android-at");
    assert.strictEqual(saved.cooldowns["dict-chrome-ex"], undefined);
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
  });

  await test("falls back to segment source matching when newline split count differs on gtx", async () => {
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

  await test("sets timeout units for Shadowrocket vs Loon and passes through within 2.8s hard budget when Google stalls", async () => {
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
    assert.ok(elapsed >= 2400 && elapsed <= 3800, "expected ~2.8s budget exit, got " + elapsed + "ms");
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

  console.log(passed + " tests passed");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
