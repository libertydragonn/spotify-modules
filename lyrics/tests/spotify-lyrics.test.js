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

function makeLine(startTimeMs, words) {
  const parts = [vi(1, startTimeMs)];
  if (words !== undefined) parts.push(str(2, words));
  return msg(...parts);
}

function makeAlternative(language, lines) {
  return msg(str(1, language), ...lines.map((l) => str(2, l)));
}

function makeColorLyrics({
  language = "en",
  showTranslation,
  lines = [],
  alternatives = [],
  extraLyrics = [],
  extraTop = [],
} = {}) {
  const lyricsParts = [
    vi(1, 1), // sync_type
    ...lines.map((l) => ld(2, l)),
  ];
  if (showTranslation !== undefined) lyricsParts.push(vi(8, showTranslation ? 1 : 0));
  lyricsParts.push(...alternatives.map((a) => ld(9, a)));
  if (language) lyricsParts.push(str(10, language));
  lyricsParts.push(...extraLyrics);

  const colors = msg(vi(1, 111), vi(2, 222), vi(3, 333));
  return msg(ld(1, msg(...lyricsParts)), ld(2, colors), vi(3, 1), ...extraTop);
}

function decodeColorLyrics(buf) {
  const top = parseFields(buf);
  const lyricsFields = parseFields(top.find((f) => f.no === 1).payload);
  const lines = [];
  const alternatives = [];
  let language = "";
  let showTranslation = null;
  let showTranslationCount = 0;
  for (const f of lyricsFields) {
    if (f.no === 2) {
      const lf = parseFields(f.payload);
      const t = lf.find((x) => x.no === 1);
      const w = lf.find((x) => x.no === 2);
      lines.push({
        startTimeMs: t ? readVarint(t.raw, readVarint(t.raw, 0).pos).value : 0,
        words: w ? Buffer.from(w.payload).toString("utf8") : "",
      });
    } else if (f.no === 8 && f.wire === 0) {
      showTranslation = readVarint(f.raw, readVarint(f.raw, 0).pos).value;
      showTranslationCount++;
    } else if (f.no === 9) {
      const af = parseFields(f.payload);
      const langField = af.find((x) => x.no === 1);
      alternatives.push({
        language: langField ? Buffer.from(langField.payload).toString("utf8") : "",
        lines: af.filter((x) => x.no === 2).map((x) => Buffer.from(x.payload).toString("utf8")),
      });
    } else if (f.no === 10) {
      language = Buffer.from(f.payload).toString("utf8");
    }
  }
  return { top, lyricsFields, language, showTranslation, showTranslationCount, lines, alternatives };
}

function extractQuery(reqUrl) {
  const match = /[?&]q=([^&]*)/.exec(reqUrl);
  return match ? decodeURIComponent(match[1]) : "";
}

function runScript({
  status = 200,
  headers = {},
  body,
  argument,
  quanX = false,
  translateHandler,
  requestHeaders = { Authorization: "Bearer secret-spotify-token", Cookie: "sp_dc=secret" },
  url = "https://gew4-spclient.spotify.com/color-lyrics/v2/track/TRACK123SECRET",
} = {}) {
  return new Promise((resolve, reject) => {
    const requests = [];
    const logs = [];
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({ result, requests, logs });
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
      sandbox.$task = {
        fetch: (req) => {
          requests.push(req);
          const q = extractQuery(req.url);
          const out = translateHandler
            ? translateHandler(req, q)
            : { statusCode: 200, body: JSON.stringify([[[q.split("\n").map((l) => "[T]" + l).join("\n"), q]]]) };
          if (out instanceof Error) return Promise.reject(out);
          return Promise.resolve(out);
        },
      };
    } else {
      sandbox.$httpClient = {
        get: (req, cb) => {
          requests.push(req);
          const q = extractQuery(req.url);
          const out = translateHandler
            ? translateHandler(req, q)
            : { status: 200, body: JSON.stringify([[[q.split("\n").map((l) => "[T]" + l).join("\n"), q]]]) };
          if (out instanceof Error) cb(out, null, null);
          else cb(null, { status: out.status ?? 200 }, out.body);
        },
      };
    }

    try {
      vm.runInNewContext(SCRIPT, sandbox);
    } catch (e) {
      reject(e);
    }
    setTimeout(() => {
      if (!settled) reject(new Error("$done() was not called"));
    }, 1000);
  });
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log("ok - " + name);
  }

  await test("protobuf lyrics translates via cookieless Google GET, sets field 8=1, sanitizes headers, leaks no tokens", async () => {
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

    const { result, requests } = await runScript({
      headers: {
        ETag: '"abc123"',
        "Content-Length": "999",
        "Content-Encoding": "gzip",
        "Transfer-Encoding": "chunked",
        "Cache-Control": "max-age=3600",
        "X-Custom": "keep-me",
      },
      body: input,
      translateHandler: (_req, q) => {
        const translated = q.split("\n").map((l) => (l === "Hello world" ? "你好世界" : "晚安")).join("\n");
        return { status: 200, body: JSON.stringify([[[translated, q]]]) };
      },
    });

    assert.strictEqual(requests.length, 1);
    const req = requests[0];
    assert.ok(req.url.startsWith("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-TW&dt=t"));
    assert.strictEqual(req["auto-cookie"], false);
    assert.ok(!req.url.includes("TRACK123SECRET"));
    assert.strictEqual(req.headers.Authorization, undefined);
    assert.strictEqual(req.headers.Cookie, undefined);
    assert.strictEqual(extractQuery(req.url), "Hello world\nGood night");

    // status omitted so all proxy clients keep 200 uniformly
    assert.strictEqual(result.status, undefined);
    assert.strictEqual(result.headers.ETag, undefined);
    assert.strictEqual(result.headers["Content-Length"], undefined);
    assert.strictEqual(result.headers["Content-Encoding"], undefined);
    assert.strictEqual(result.headers["Transfer-Encoding"], undefined);
    assert.strictEqual(result.headers["Cache-Control"], "private, no-store");
    assert.strictEqual(result.headers["Content-Type"], "application/x-protobuf");
    assert.strictEqual(result.headers["X-Custom"], "keep-me");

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
      language: "z1",
      lines: ["你好世界", "♪", "", "你好世界", "晚安"],
    });
    assert.strictEqual(decoded.alternatives[1].language, "ja");
    assert.strictEqual(Buffer.from(decoded.top.find((f) => f.no === 98).payload).toString("utf8"), "unknown-top-field");
    assert.strictEqual(Buffer.from(decoded.lyricsFields.find((f) => f.no === 99).payload).toString("utf8"), "unknown-lyrics-field");
    assert.ok(decoded.top.find((f) => f.no === 2));
    assert.ok(decoded.top.find((f) => f.no === 3));
  });

  await test("Quantumult X uses $task.fetch GET and returns headers + bodyBytes without status", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(10, "Sing along")],
    });
    const { result, requests } = await runScript({
      headers: { ETag: '"q1"' },
      body: input,
      quanX: true,
    });
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(requests[0].method, "GET");
    assert.strictEqual(result.status, undefined);
    assert.strictEqual(result.headers.ETag, undefined);
    assert.strictEqual(result.headers["Cache-Control"], "private, no-store");
    assert.ok(result.bodyBytes instanceof ArrayBuffer);
    const decoded = decodeColorLyrics(Buffer.from(result.bodyBytes));
    assert.strictEqual(decoded.showTranslation, 1);
    assert.deepStrictEqual(decoded.alternatives[0], {
      language: "z1",
      lines: ["[T]Sing along"],
    });
  });

  await test("JSON ColorLyricsResponse sets showTranslation=true and preserves headers/fields", async () => {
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
    });
    assert.strictEqual(strRes.result.headers.ETag, undefined);
    assert.strictEqual(strRes.result.headers["Cache-Control"], "private, no-store");
    assert.strictEqual(strRes.result.headers["Content-Type"], "application/json; charset=utf-8");
    const parsedStr = JSON.parse(strRes.result.body);
    assert.strictEqual(parsedStr.lyrics.showTranslation, true);
    assert.deepStrictEqual(parsedStr.lyrics.alternatives[0], {
      language: "z1",
      lines: ["[T]First line", "♪", "[T]Second line"],
    });
    assert.strictEqual(parsedStr.lyrics.alternatives.length, 2);
    assert.strictEqual(parsedStr.lyrics.alternatives[1].language, "ko");
    assert.deepStrictEqual(parsedStr.colors, { background: 1 });

    const binRes = await runScript({
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify(payload), "utf8"),
    });
    assert.ok(binRes.result.body instanceof Uint8Array);
    const parsedBin = JSON.parse(Buffer.from(binRes.result.body).toString("utf8"));
    assert.strictEqual(parsedBin.lyrics.showTranslation, true);
    assert.deepStrictEqual(parsedBin.lyrics.alternatives[0].lines, ["[T]First line", "♪", "[T]Second line"]);
  });

  await test("empty lyrics.language still translates via sl=auto", async () => {
    const input = makeColorLyrics({
      language: "",
      lines: [makeLine(0, "Mystery language line")],
    });
    const { result, requests } = await runScript({ body: input });
    assert.strictEqual(requests.length, 1);
    assert.ok(requests[0].url.includes("sl=auto"));
    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.strictEqual(decoded.showTranslation, 1);
    assert.deepStrictEqual(decoded.alternatives[0], {
      language: "z1",
      lines: ["[T]Mystery language line"],
    });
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

    const protoWithZh = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Hi")],
      alternatives: [makeAlternative("zh", ["嗨"])],
    });
    const r2 = await runScript({ body: protoWithZh, argument: { lang: "zh-CN" } });
    assert.strictEqual(r2.requests.length, 0);
    assert.deepStrictEqual({ ...r2.result }, {});

    const jsonWithZ1 = JSON.stringify({
      lyrics: { language: "en", lines: [{ words: "Hi" }], alternatives: [{ language: "z1", lines: ["嗨"] }] },
    });
    const r3 = await runScript({ headers: { "Content-Type": "application/json" }, body: jsonWithZ1 });
    assert.strictEqual(r3.requests.length, 0);
    assert.deepStrictEqual({ ...r3.result }, {});
  });

  await test("skips injection when Google translation output equals original lines", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "Oh yeah"), makeLine(100, "Na na")],
    });
    const { result, requests } = await runScript({
      body: input,
      translateHandler: (_req, q) => ({
        status: 200,
        body: JSON.stringify([[[q, q]]]),
      }),
    });
    assert.strictEqual(requests.length, 1);
    assert.deepStrictEqual({ ...result }, {});
  });

  await test("batch splitting limits lines, raw chars, and CJK URL-encoded length <= 1800", async () => {
    const linesMany = Array.from({ length: 35 }, (_, i) => makeLine(i * 100, "Line " + i));
    const resMany = await runScript({ body: makeColorLyrics({ language: "en", lines: linesMany }) });
    assert.strictEqual(resMany.requests.length, 2);
    const decodedMany = decodeColorLyrics(Buffer.from(resMany.result.body));
    assert.strictEqual(decodedMany.alternatives[0].lines.length, 35);
    assert.strictEqual(decodedMany.alternatives[0].lines[0], "[T]Line 0");
    assert.strictEqual(decodedMany.alternatives[0].lines[34], "[T]Line 34");

    // 100 Japanese chars -> 900 percent-encoded chars per line -> 2 lines per batch max (2*900+3 = 1803 > 1800)
    const jpLines = [
      makeLine(0, "あ".repeat(100)),
      makeLine(1, "い".repeat(100)),
      makeLine(2, "う".repeat(100)),
    ];
    const resJp = await runScript({ body: makeColorLyrics({ language: "ja", lines: jpLines }) });
    assert.strictEqual(resJp.requests.length, 3);
    for (const r of resJp.requests) {
      const encodedQ = r.url.slice(r.url.indexOf("&q=") + 3);
      assert.ok(encodedQ.length <= 1800, "encoded q exceeded 1800: " + encodedQ.length);
    }

    // Oversized single line is skipped safely without sending an oversized GET
    const tooLong = makeColorLyrics({ language: "en", lines: [makeLine(0, "x".repeat(1900))] });
    const resTooLong = await runScript({ body: tooLong });
    assert.strictEqual(resTooLong.requests.length, 0);
    assert.deepStrictEqual({ ...resTooLong.result }, {});
  });

  await test("falls back to segment source matching when newline split count differs", async () => {
    const input = makeColorLyrics({
      language: "en",
      lines: [makeLine(0, "One"), makeLine(1, "Two")],
    });
    const { result } = await runScript({
      body: input,
      translateHandler: () => ({
        status: 200,
        body: JSON.stringify([
          [
            ["一", "One\n"],
            ["二", "Two"],
            ["多餘", ""],
          ],
        ]),
      }),
    });
    const decoded = decodeColorLyrics(Buffer.from(result.body));
    assert.deepStrictEqual(decoded.alternatives[0].lines, ["一", "二"]);
  });

  await test("$argument parsing maps zh-TW->z1, zh-CN->zh, ja->ja, and falls back on invalid/placeholder", async () => {
    const input = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });

    const objJa = await runScript({ body: input, argument: { lang: "ja" } });
    assert.ok(objJa.requests[0].url.includes("tl=ja"));
    assert.strictEqual(decodeColorLyrics(Buffer.from(objJa.result.body)).alternatives[0].language, "ja");

    const strZhCn = await runScript({ body: input, argument: "lang=zh-CN" });
    assert.ok(strZhCn.requests[0].url.includes("tl=zh-CN"));
    assert.strictEqual(decodeColorLyrics(Buffer.from(strZhCn.result.body)).alternatives[0].language, "zh");

    const strZhTw = await runScript({ body: input, argument: "lang=zh-TW" });
    assert.ok(strZhTw.requests[0].url.includes("tl=zh-TW"));
    assert.strictEqual(decodeColorLyrics(Buffer.from(strZhTw.result.body)).alternatives[0].language, "z1");

    const placeholder = await runScript({ body: input, argument: "lang={{{lang}}}" });
    assert.ok(placeholder.requests[0].url.includes("tl=zh-TW"));

    const invalid = await runScript({ body: input, argument: "lang=../../evil" });
    assert.ok(invalid.requests[0].url.includes("tl=zh-TW"));
  });

  await test("skips same-language lyrics, non-200, empty body, and Google errors safely", async () => {
    const enBody = makeColorLyrics({ language: "en", lines: [makeLine(0, "Hi")] });

    const z1 = await runScript({ body: makeColorLyrics({ language: "z1", lines: [makeLine(0, "你好")] }) });
    assert.strictEqual(z1.requests.length, 0);
    assert.deepStrictEqual({ ...z1.result }, {});

    const zhHans = await runScript({ body: makeColorLyrics({ language: "zh-Hans", lines: [makeLine(0, "你好")] }) });
    assert.strictEqual(zhHans.requests.length, 0);
    assert.deepStrictEqual({ ...zhHans.result }, {});

    const non200 = await runScript({ status: 404, body: enBody });
    assert.strictEqual(non200.requests.length, 0);
    assert.deepStrictEqual({ ...non200.result }, {});

    const empty = await runScript({ body: Buffer.alloc(0) });
    assert.strictEqual(empty.requests.length, 0);
    assert.deepStrictEqual({ ...empty.result }, {});

    const err429 = await runScript({ body: enBody, translateHandler: () => ({ status: 429, body: "rate limited" }) });
    assert.deepStrictEqual({ ...err429.result }, {});

    const err500 = await runScript({ body: enBody, translateHandler: () => ({ status: 500, body: "error" }) });
    assert.deepStrictEqual({ ...err500.result }, {});

    const netErr = await runScript({ body: enBody, translateHandler: () => new Error("network down") });
    assert.deepStrictEqual({ ...netErr.result }, {});

    const badJson = await runScript({ body: enBody, translateHandler: () => ({ status: 200, body: "{bad json" }) });
    assert.deepStrictEqual({ ...badJson.result }, {});
  });

  console.log(passed + " tests passed");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
