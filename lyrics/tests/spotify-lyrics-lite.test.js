// Zero-dependency tests for lyrics/scripts/spotify-lyrics-lite.js and its 4 client manifests.
// Run with: node lyrics/tests/spotify-lyrics-lite.test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const LYRICS_DIR = path.join(__dirname, "..");
const SCRIPT_PATH = path.join(LYRICS_DIR, "scripts", "spotify-lyrics-lite.js");
const SCRIPT = fs.readFileSync(SCRIPT_PATH, "utf8");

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
  previewLines = [],
  alternatives = [],
  officialLanguages = [],
  extraLyrics = [],
  extraTop = [],
} = {}) {
  const lyricsParts = [vi(1, syncType), ...lines.map((l) => ld(2, l))];
  if (showTranslation !== undefined) lyricsParts.push(vi(8, showTranslation ? 1 : 0));
  lyricsParts.push(...alternatives.map((a) => ld(9, a)));
  if (language) lyricsParts.push(str(10, language));
  lyricsParts.push(...previewLines.map((l) => ld(17, l)));
  lyricsParts.push(...officialLanguages.map((lang) => str(19, lang)));
  lyricsParts.push(...extraLyrics);
  return msg(ld(1, msg(...lyricsParts)), ld(2, msg(vi(1, 111))), ...extraTop);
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
  const decodeLine = (payload) => {
    const lf = parseFields(payload);
    const w = lf.find((x) => x.no === 2);
    const syls = lf.filter((x) => x.no === 3);
    return {
      words: w ? Buffer.from(w.payload).toString("utf8") : "",
      syllableCount: syls.length,
    };
  };
  for (const f of lyricsFields) {
    if (f.no === 1 && f.wire === 0) syncType = readVarint(f.raw, readVarint(f.raw, 0).pos).value;
    else if (f.no === 2 && f.wire === 2) lines.push(decodeLine(f.payload));
    else if (f.no === 8 && f.wire === 0) showTranslation = readVarint(f.raw, readVarint(f.raw, 0).pos).value === 1;
    else if (f.no === 9 && f.wire === 2) {
      const af = parseFields(f.payload);
      const langField = af.find((x) => x.no === 1);
      const rtlField = af.find((x) => x.no === 3);
      alternatives.push({
        language: langField ? Buffer.from(langField.payload).toString("utf8") : "",
        lines: af.filter((x) => x.no === 2).map((x) => Buffer.from(x.payload).toString("utf8")),
        isRtl: Boolean(rtlField && readVarint(rtlField.raw, readVarint(rtlField.raw, 0).pos).value === 1),
      });
    } else if (f.no === 10 && f.wire === 2) language = Buffer.from(f.payload).toString("utf8");
    else if (f.no === 17 && f.wire === 2) previewLines.push(decodeLine(f.payload));
    else if (f.no === 19 && f.wire === 2) officialLanguages.push(Buffer.from(f.payload).toString("utf8"));
  }
  return { syncType, language, showTranslation, lines, previewLines, alternatives, officialLanguages, top, lyricsFields };
}

function runScript({
  body,
  headers = { "content-type": "application/protobuf" },
  status = 200,
  argument,
  store = {},
  isQuanX = false,
  isLoon = false,
  handler,
  onNotify,
} = {}) {
  const requests = [];
  const logs = [];
  const notifications = [];
  let donePayload;
  let resolveDone;
  const donePromise = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const makeHttpResp = (opts, method) => {
    requests.push({ method, ...opts });
    if (handler) return handler({ method, ...opts });
    if (opts.url.includes("client=at")) {
      const bodyStr = opts.body || "";
      const m = /(?:^|&)q=([^&]+)/.exec(bodyStr);
      const decoded = m ? decodeURIComponent(m[1]) : "";
      const qLines = decoded.split("\n");
      const sentences = qLines.map((l, idx) => ({
        orig: l + (idx < qLines.length - 1 ? "\n" : ""),
        trans: "譯:" + l + (idx < qLines.length - 1 ? "\n" : ""),
      }));
      return { status: 200, body: JSON.stringify({ sentences }) };
    }
    if (opts.url.includes("client=it")) {
      const u = new URL(opts.url);
      const qLines = u.searchParams.get("q").split("\n");
      const sentences = qLines.map((l, idx) => ({
        orig: l + (idx < qLines.length - 1 ? "\n" : ""),
        trans: "IT:" + l + (idx < qLines.length - 1 ? "\n" : ""),
      }));
      return { status: 200, body: JSON.stringify({ sentences }) };
    }
    if (opts.url.includes("client=dict-chrome-ex")) {
      const u = new URL(opts.url);
      const qLines = u.searchParams.getAll("q");
      return { status: 200, body: JSON.stringify(qLines.map((l) => "EX:" + l)) };
    }
    if (opts.url.includes("client=gtx")) {
      const u = new URL(opts.url);
      const qLines = u.searchParams.get("q").split("\n");
      return {
        status: 200,
        body: JSON.stringify([qLines.map((l, idx) => ["GTX:" + l + (idx < qLines.length - 1 ? "\n" : ""), l + "\n"])]),
      };
    }
    return { status: 404, body: "" };
  };

  const sandbox = {
    $request: { url: "https://spclient.wg.spotify.com/color-lyrics/v2/track/test123", headers: {} },
    $response: isQuanX
      ? {
          statusCode: status,
          headers,
          bodyBytes: body instanceof Buffer ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : body,
        }
      : {
          status,
          headers,
          body: body instanceof Buffer ? new Uint8Array(body) : body,
        },
    $done: (val) => {
      donePayload = val;
      resolveDone(val);
    },
    $notification: {
      post: (title, subtitle, message) => {
        notifications.push({ title, subtitle, message });
        if (onNotify) onNotify({ title, subtitle, message });
      },
    },
    console: { log: (line) => logs.push(line) },
    Uint8Array, ArrayBuffer, Date, Math, Number, String, Object, Array, RegExp, Error, JSON, Map, Set, Promise,
    encodeURIComponent, decodeURIComponent, URL,
    setTimeout, clearTimeout,
  };
  if (argument !== undefined) sandbox.$argument = argument;
  if (isLoon) sandbox.$loon = "Loon/3.5.1";
  if (isQuanX) {
    sandbox.$prefs = {
      valueForKey: (k) => (k in store ? store[k] : null),
      setValueForKey: (v, k) => { store[k] = String(v); return true; },
    };
    sandbox.$task = {
      fetch: async (req) => {
        const res = await makeHttpResp(req, req.method || "GET");
        return { statusCode: res.status, body: res.body };
      },
    };
  } else {
    sandbox.$persistentStore = {
      read: (k) => (k in store ? store[k] : null),
      write: (v, k) => { store[k] = String(v); return true; },
    };
    sandbox.$httpClient = {
      get: (opts, cb) => {
        Promise.resolve()
          .then(() => makeHttpResp(opts, "GET"))
          .then((res) => cb(null, { status: res.status }, res.body))
          .catch((err) => cb(err));
      },
      post: (opts, cb) => {
        Promise.resolve()
          .then(() => makeHttpResp(opts, "POST"))
          .then((res) => cb(null, { status: res.status }, res.body))
          .catch((err) => cb(err));
      },
    };
  }

  vm.runInNewContext(SCRIPT, sandbox, { filename: "spotify-lyrics-lite.js" });
  return donePromise.then(() => ({ result: donePayload, requests, logs, notifications, store }));
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("size and purity: lite script is under 75 KB (<55% of full) and contains zero AI provider code", () => {
  const bytes = Buffer.byteLength(SCRIPT, "utf8");
  const fullBytes = fs.statSync(path.join(LYRICS_DIR, "scripts", "spotify-lyrics.js")).size;
  assert.ok(bytes < 75 * 1024, "expected < 75 KB, got " + bytes);
  assert.ok(bytes < Math.floor(fullBytes * 0.55), "expected < 55% of full (" + fullBytes + "), got " + bytes);
  const forbidden = [
    "generativelanguage.googleapis.com",
    "api.deepseek.com",
    "api.grok.com",
    "ai-gateway.vercel.sh",
    "openrouter.ai",
    "api.cloudflare.com",
    "geminiKey",
    "deepseekKey",
    "grokKey",
    "vercelKey",
    "openrouterKey",
    "cfToken",
    "strictModel",
    "aiOrder",
  ];
  for (const needle of forbidden) {
    assert.ok(!SCRIPT.includes(needle), "lite script must not contain " + needle);
  }
});

test("protobuf bilingual: android-at POST, downgrades SYLLABLE_SYNCED, rewrites preview_lines, shows badge once, keeps unknown fields", async () => {
  const body = makeColorLyrics({
    syncType: 2,
    language: "en",
    lines: [
      makeLine(1000, "Hello world", [makeSyllable(1000, 5), makeSyllable(1500, 5)]),
      makeLine(2000, "Ooh ah ah"),
      makeLine(3000, "Hello world", [makeSyllable(3000, 5)]),
    ],
    previewLines: [makeLine(1000, "Hello world", [makeSyllable(1000, 5)])],
    extraLyrics: [str(25, "unknown-lyrics-field")],
    extraTop: [str(9, "unknown-top-field")],
  });
  const res = await runScript({
    body,
    argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false",
  });
  assert.strictEqual(res.requests.length, 1);
  assert.strictEqual(res.requests[0].method, "POST");
  assert.strictEqual(res.requests[0].headers["auto-cookie"], undefined);
  assert.strictEqual(res.requests[0]["auto-cookie"], false);
  assert.ok(res.requests[0].url.includes("client=at"));
  assert.ok(res.requests[0].url.includes("sl=en&tl=zh-TW"));

  const decoded = decodeColorLyrics(Buffer.from(res.result.body));
  assert.strictEqual(decoded.syncType, 1, "SYLLABLE_SYNCED downgraded to LINE_SYNCED");
  assert.strictEqual(decoded.lines[0].words, "Hello world\n譯:Hello world  〔Google 翻譯〕");
  assert.strictEqual(decoded.lines[0].syllableCount, 0);
  assert.strictEqual(decoded.lines[1].words, "Ooh ah ah", "vocalization skipped");
  assert.strictEqual(decoded.lines[2].words, "Hello world\n譯:Hello world", "badge only on first line");
  assert.strictEqual(decoded.previewLines[0].words, "Hello world\n譯:Hello world");
  assert.strictEqual(decoded.previewLines[0].syllableCount, 0);
  assert.ok(decoded.top.some((f) => f.no === 9 && Buffer.from(f.payload).toString() === "unknown-top-field"));
  assert.ok(decoded.lyricsFields.some((f) => f.no === 25 && Buffer.from(f.payload).toString() === "unknown-lyrics-field"));
});

test("protobuf native: writes field 8, 9, 19, RTL flag for Arabic, and skips existing official target", async () => {
  const body = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Good morning"), makeLine(2000, "Good night")],
  });
  const res = await runScript({
    body,
    argument: { lang: "ar", mode: "native", showModel: false, cache: true },
    isLoon: true,
  });
  const decoded = decodeColorLyrics(Buffer.from(res.result.body));
  assert.strictEqual(decoded.showTranslation, true);
  assert.strictEqual(decoded.alternatives[0].language, "ar");
  assert.strictEqual(decoded.alternatives[0].isRtl, true);
  assert.deepStrictEqual(decoded.alternatives[0].lines, ["譯:Good morning", "譯:Good night"]);
  assert.strictEqual(decoded.officialLanguages[0], "ar");

  const already = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Good morning")],
    alternatives: [makeAlternative("zh-Hant", ["早安"])],
  });
  const skipped = await runScript({ body: already, argument: "lang=zh-TW&mode=native" });
  assert.deepStrictEqual(Object.keys(skipped.result), []);
  assert.strictEqual(skipped.requests.length, 0);
});

test("JSON response: bilingual and native work for both string and binary bodies", async () => {
  const jsonObj = {
    lyrics: {
      syncType: "SYLLABLE_SYNCED",
      language: "en",
      lines: [
        { startTimeMs: "100", words: "Stars shine", syllables: [{ startTimeMs: "100", numChars: 5 }] },
      ],
      previewLines: [{ startTimeMs: "100", words: "Stars shine", syllables: [{ startTimeMs: "100", numChars: 5 }] }],
      alternatives: [],
      translationLanguages: [],
    },
  };
  const bilingualRes = await runScript({
    body: JSON.stringify(jsonObj),
    headers: { "content-type": "application/json" },
    argument: "lang=zh-TW&mode=bilingual&showModel=true",
  });
  const parsedBi = JSON.parse(bilingualRes.result.body);
  assert.strictEqual(parsedBi.lyrics.syncType, "LINE_SYNCED");
  assert.strictEqual(parsedBi.lyrics.lines[0].words, "Stars shine\n譯:Stars shine  〔Google 翻譯〕");
  assert.deepStrictEqual(parsedBi.lyrics.lines[0].syllables, []);
  assert.strictEqual(parsedBi.lyrics.previewLines[0].words, "Stars shine\n譯:Stars shine");

  const nativeRes = await runScript({
    body: Buffer.from(JSON.stringify(jsonObj), "utf8"),
    headers: { "content-type": "application/json" },
    argument: '{"lang":"zh-TW","mode":"native","showModel":false,"cache":true,"clearCache":false}',
  });
  const parsedNat = JSON.parse(Buffer.from(nativeRes.result.body).toString("utf8"));
  assert.strictEqual(parsedNat.lyrics.showTranslation, true);
  assert.strictEqual(parsedNat.lyrics.alternatives[0].language, "zh-Hant");
  assert.deepStrictEqual(parsedNat.lyrics.alternatives[0].lines, ["譯:Stars shine"]);
  assert.strictEqual(parsedNat.lyrics.translationLanguages[0], "zh-Hant");
});

test("multi-endpoint fallback remembers preferred provider and cools down failed endpoint", async () => {
  const store = {};
  const body = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Moonlight"), makeLine(2000, "River")],
  });
  const res = await runScript({
    body,
    store,
    argument: "lang=zh-TW&mode=bilingual&showModel=false&cache=false",
    handler: ({ method, url }) => {
      if (url.includes("client=at")) return { status: 429, body: "rate limited" };
      if (url.includes("client=it")) return { status: 500, body: "server error" };
      if (url.includes("client=dict-chrome-ex")) {
        const u = new URL(url);
        return { status: 200, body: JSON.stringify(u.searchParams.getAll("q").map((l) => "EX:" + l)) };
      }
      assert.strictEqual(method, "GET");
      return { status: 404, body: "" };
    },
  });
  const decoded = decodeColorLyrics(Buffer.from(res.result.body));
  assert.strictEqual(decoded.lines[0].words, "Moonlight\nEX:Moonlight");
  const providerState = JSON.parse(store.spotify_lyrics_provider_v1);
  assert.strictEqual(providerState.preferred, "dict-chrome-ex");
  assert.ok(providerState.cooldowns["android-at"] > Date.now());
  assert.ok(providerState.cooldowns["ios-it"] > Date.now());
});

test("official alternatives reuse: direct zh-Hant and zh-Hans conversion", async () => {
  const exactBody = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Hello"), makeLine(2000, "Goodbye")],
    alternatives: [makeAlternative("zh-Hant", ["你好", "再見"])],
  });
  const exactRes = await runScript({ body: exactBody, argument: "lang=zh-TW&mode=bilingual&showModel=true" });
  assert.strictEqual(exactRes.requests.length, 0);
  const exactDec = decodeColorLyrics(Buffer.from(exactRes.result.body));
  assert.strictEqual(exactDec.lines[0].words, "Hello\n你好  〔Spotify 官方繁中〕");
  assert.strictEqual(exactDec.lines[1].words, "Goodbye\n再見");

  const simpBody = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Hello")],
    alternatives: [makeAlternative("zh-Hans", ["你好简体"])],
  });
  const simpRes = await runScript({ body: simpBody, argument: "lang=zh-TW&mode=bilingual&showModel=true" });
  assert.strictEqual(simpRes.requests.length, 1);
  assert.ok(simpRes.requests[0].url.includes("sl=zh-CN&tl=zh-TW"));
  const simpDec = decodeColorLyrics(Buffer.from(simpRes.result.body));
  assert.strictEqual(simpDec.lines[0].words, "Hello\n譯:你好简体  〔Spotify 官方簡轉繁〕");
});

test("cache hit, cache=false clears cache, and clearCache one-shot clears once and re-arms", async () => {
  const store = {};
  const body = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Ocean waves")],
  });

  const first = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false" });
  assert.strictEqual(first.requests.length, 1);
  assert.ok(store.spotify_lyrics_cache_v1 && store.spotify_lyrics_cache_v1.length > 10);

  const second = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false" });
  assert.strictEqual(second.requests.length, 0, "cache hit makes zero HTTP calls");
  const secondDec = decodeColorLyrics(Buffer.from(second.result.body));
  assert.strictEqual(secondDec.lines[0].words, "Ocean waves\n譯:Ocean waves  〔Google 翻譯·快取〕");

  const cleared = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true" });
  assert.strictEqual(cleared.requests.length, 1, "clearCache wipes cache and retranslates");
  assert.strictEqual(cleared.notifications.length, 1);
  assert.ok(cleared.notifications[0].subtitle.includes("已清除 1 筆"));

  const stayOn = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true" });
  assert.strictEqual(stayOn.requests.length, 0, "leaving clearCache=true does not wipe every song");
  assert.strictEqual(stayOn.notifications.length, 0);

  // Re-arm by turning off
  await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false" });
  const clearedAgain = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=true" });
  assert.strictEqual(clearedAgain.requests.length, 1, "re-armed clearCache fires again");

  // cache=false disables and clears cache
  const disabled = await runScript({ body, store, argument: "lang=zh-TW&mode=bilingual&showModel=false&cache=false" });
  assert.strictEqual(disabled.requests.length, 1);
  assert.strictEqual(store.spotify_lyrics_cache_v1, "");
});

test("client runtime compatibility: Stash < 5.0 unexpanded placeholder fallback & Quantumult X bodyBytes/$task/$prefs", async () => {
  const body = makeColorLyrics({
    language: "en",
    lines: [makeLine(1000, "Skyline")],
  });
  const stashStore = {
    spotify_lyrics_lang: "ja",
    spotify_lyrics_mode: "native",
    spotify_lyrics_show_model: "false",
    spotify_lyrics_cache: "true",
  };
  const stashFallback = await runScript({
    body,
    store: stashStore,
    argument: '{"lang":${args.lang|json},"mode":${args.mode|json},"showModel":${args.showModel|json},"cache":${args.cache|json},"clearCache":${args.clearCache|json}}',
  });
  const stashDec = decodeColorLyrics(Buffer.from(stashFallback.result.body));
  assert.strictEqual(stashDec.alternatives[0].language, "ja");

  const qxStore = { spotify_lyrics_lang: "zh-TW", spotify_lyrics_mode: "bilingual", spotify_lyrics_show_model: "true" };
  const qxRes = await runScript({ body, store: qxStore, isQuanX: true });
  assert.ok(qxRes.result.bodyBytes instanceof ArrayBuffer, "QX returns ArrayBuffer bodyBytes");
  const qxDec = decodeColorLyrics(Buffer.from(qxRes.result.bodyBytes));
  assert.strictEqual(qxDec.lines[0].words, "Skyline\n譯:Skyline  〔Google 翻譯〕");
});

test("pass-through on non-200, empty body, same language, vocalization-only, and all-provider failure", async () => {
  const body = makeColorLyrics({ language: "en", lines: [makeLine(1000, "Hello")] });

  const non200 = await runScript({ body, status: 404 });
  assert.deepStrictEqual(Object.keys(non200.result), []);

  const empty = await runScript({ body: new Uint8Array(0) });
  assert.deepStrictEqual(Object.keys(empty.result), []);

  const sameLang = await runScript({
    body: makeColorLyrics({ language: "zh-TW", lines: [makeLine(1000, "早安")] }),
    argument: "lang=zh-TW",
  });
  assert.deepStrictEqual(Object.keys(sameLang.result), []);

  const vocalOnly = await runScript({
    body: makeColorLyrics({ language: "en", lines: [makeLine(1000, "Ooh ah ah"), makeLine(2000, "La la la")] }),
    argument: "lang=zh-TW",
  });
  assert.deepStrictEqual(Object.keys(vocalOnly.result), []);

  const allFail = await runScript({
    body,
    argument: "lang=zh-TW&cache=false",
    handler: () => ({ status: 500, body: "boom" }),
  });
  assert.deepStrictEqual(Object.keys(allFail.result), []);
  assert.ok(allFail.logs.some((l) => l.includes("spotify-lyrics-lite: error all providers failed")));
});

test("all 4 lyrics-lite manifests pin script URL to a 40-char commit SHA and match spotify hostnames", () => {
  const pinnedRe =
    /https:\/\/raw\.githubusercontent\.com\/libertydragonn\/spotify-modules\/([0-9a-f]{40})\/lyrics\/scripts\/spotify-lyrics-lite\.js(?![\w.-])/;
  const files = [
    "spotify-lyrics-lite.module",
    "spotify-lyrics-lite.lpx",
    "spotify-lyrics-lite.conf",
    "spotify-lyrics-lite.stoverride",
  ];
  const shas = new Set();
  for (const name of files) {
    const content = fs.readFileSync(path.join(LYRICS_DIR, name), "utf8");
    const match = pinnedRe.exec(content);
    assert.ok(match, name + " must pin spotify-lyrics-lite.js to a 40-char commit SHA");
    shas.add(match[1]);
    assert.ok(!content.includes("geminiKey") && !content.includes("openai/gpt"), name + " must omit AI keys/models");
    assert.ok(content.includes("spclient.wg.spotify.com"), name + " must scope MITM to spclient");
    assert.ok(content.includes("16.1"), name + " must document iOS 16.1+ floor");
  }
  assert.strictEqual(shas.size, 1, "all 4 lyrics-lite manifests must share the same pinned SHA");
});

(async () => {
  let passed = 0;
  for (const t of tests) {
    await t.fn();
    passed++;
    console.log("ok - " + t.name);
  }
  console.log(passed + " tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
