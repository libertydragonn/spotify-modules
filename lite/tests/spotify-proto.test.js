// Zero-dependency tests for lite/scripts/spotify-proto.js, spotify-json.js, and spotify-qx-header.js.
// Run with: node lite/tests/spotify-proto.test.js
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const PROTO_SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spotify-proto.js"), "utf8");
const JSON_SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spotify-json.js"), "utf8");
const HEADER_SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spotify-qx-header.js"), "utf8");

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

function attrEntry(key, valueBytes) {
  return ld(1, msg(str(1, key), ld(2, valueBytes)));
}

function decodeAttributesMap(buf) {
  const map = {};
  for (const f of parseFields(buf)) {
    assert.strictEqual(f.no, 1);
    let key = null;
    let val = null;
    for (const kv of parseFields(f.payload)) {
      if (kv.no === 1) key = Buffer.from(kv.payload).toString("utf8");
      if (kv.no === 2) {
        const inner = parseFields(kv.payload);
        assert.strictEqual(inner.length, 1, "AccountAttribute oneof must have 1 explicit field for " + key);
        if (inner[0].no === 2) {
          const k = readVarint(inner[0].raw, 0);
          val = { boolValue: readVarint(inner[0].raw, k.pos).value !== 0 };
        } else if (inner[0].no === 3) {
          const k = readVarint(inner[0].raw, 0);
          val = { longValue: readVarint(inner[0].raw, k.pos).value };
        } else if (inner[0].no === 4) {
          val = { stringValue: Buffer.from(inner[0].payload).toString("utf8") };
        }
      }
    }
    map[key] = val;
  }
  return map;
}

const EXPECTED_STATIC = {
  "smart-shuffle": { stringValue: "AVAILABLE" },
  "is-euterpe": { boolValue: true },
  "has-audiobooks-subscription": { boolValue: true },
  "type": { stringValue: "premium" },
  "payments-initial-campaign": { stringValue: "prepaid" },
  "social-session-free-tier": { boolValue: false },
  "can_use_superbird": { boolValue: true },
  "jam-social-session": { stringValue: "EXPANDED" },
  "offline": { boolValue: true },
  "audio-quality": { stringValue: "1" },
  "shuffle-algorithm": { stringValue: "RANDOM" },
  "is-thalia": { boolValue: true },
  "shuffle": { boolValue: false },
  "is-pigeon": { boolValue: true },
  "nft-disabled": { stringValue: "1" },
  "libspotify": { boolValue: true },
  "high-bitrate": { boolValue: true },
  "unrestricted": { boolValue: true },
  "catalogue": { stringValue: "premium" },
  "your-library-tags": { boolValue: true },
  "ads": { boolValue: false },
  "on-demand": { boolValue: true },
  "name": { stringValue: "Spotify Premium" },
  "loudness-levels": { stringValue: "1:-5.0,0.0,3.0:-2.0" },
  "social-session": { boolValue: true },
  "pick-and-shuffle": { boolValue: false },
  "offline-backup": { stringValue: "UNRESTRICTED" },
  "financial-product": { stringValue: "pr:premium,tc:0" },
  "streaming-rules": { stringValue: "" },
  "mixing-tools": { stringValue: "EDIT" },
  "mobile": { boolValue: true },
  "player-license": { stringValue: "premium" },
  "com.spotify.madprops.use.ucs.product.state": { boolValue: true },
  "com.spotify.madprops.delivered.by.ucs": { boolValue: true },
};

function assertPatchedAttrs(attrs) {
  for (const [k, expected] of Object.entries(EXPECTED_STATIC)) {
    assert.deepStrictEqual(attrs[k], expected, "mismatch for attribute " + k);
  }
  const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  assert.match(attrs["subscription-enddate"].stringValue, isoRe);
  assert.match(attrs["product-expiry"].stringValue, isoRe);
  assert.strictEqual(attrs["subscription-enddate"].stringValue, attrs["product-expiry"].stringValue);
  assert.deepStrictEqual(attrs["lyrics-offline"], { boolValue: false }, "server lyrics-offline must be preserved");
  // Existing unrelated attributes are preserved untouched.
  assert.deepStrictEqual(attrs["custom-server-flag"], { longValue: 42 });
}

function runProto({ url, method = "POST", status = 200, body, quanX = false }) {
  let result;
  let notified = false;
  const logs = [];
  const sandbox = {
    $request: { url, method },
    $response: quanX
      ? { statusCode: status, bodyBytes: body ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : undefined }
      : { status, body: body ? new Uint8Array(body) : undefined },
    $done: (val) => { result = val; },
    $notification: { post: () => { notified = true; } },
    console: { log: (...a) => logs.push(a.join(" ")) },
    Uint8Array,
    ArrayBuffer,
    Date,
    Object,
    String,
    Math,
  };
  if (quanX) sandbox.$task = {};
  vm.runInNewContext(PROTO_SCRIPT, sandbox);
  assert.ok(result !== undefined, "$done() must be called");
  assert.strictEqual(notified, false, "$notification.post must never be called");
  return { result, logs };
}

function makeAttrs() {
  return msg(
    attrEntry("type", str(4, "free")),
    attrEntry("ads", vi(2, 1)),
    attrEntry("lyrics-offline", vi(2, 0)),
    attrEntry("custom-server-flag", vi(3, 42))
  );
}

function makeCustomize() {
  const ucs = msg(ld(1, str(1, "resolve-sibling")), ld(3, makeAttrs()), vi(5, 123456), str(99, "unknown-ucs"));
  return msg(ld(1, ucs), str(98, "unknown-wrap"));
}

function makeBootstrap() {
  const trials = ld(3, str(1, "trials-sibling"));
  const inner = ld(1, ld(1, makeCustomize()));
  return msg(ld(2, inner), trials, str(97, "unknown-boot"));
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}

test("bootstrap response patches all 36 attributes and preserves sibling/unknown fields", () => {
  const input = makeBootstrap();
  const { result } = runProto({
    url: "https://spclient.wg.spotify.com/bootstrap/v1/bootstrap",
    body: input,
  });
  const out = Buffer.from(result.body);
  const top = parseFields(out);
  assert.deepStrictEqual(top.find((f) => f.no === 3).payload, Buffer.from(str(1, "trials-sibling")));
  assert.strictEqual(Buffer.from(top.find((f) => f.no === 97).payload).toString("utf8"), "unknown-boot");

  const wrap = parseFields(top.find((f) => f.no === 2).payload);
  const success = parseFields(wrap.find((f) => f.no === 1).payload);
  const customize = parseFields(success.find((f) => f.no === 1).payload);
  assert.strictEqual(Buffer.from(customize.find((f) => f.no === 98).payload).toString("utf8"), "unknown-wrap");
  const ucs = parseFields(customize.find((f) => f.no === 1).payload);
  assert.strictEqual(Buffer.from(ucs.find((f) => f.no === 99).payload).toString("utf8"), "unknown-ucs");
  const attrs = decodeAttributesMap(ucs.find((f) => f.no === 3).payload);
  assertPatchedAttrs(attrs);
});

test("customize response patches all 36 attributes for Surge/Loon and QuanX bodyBytes", () => {
  const input = makeCustomize();
  for (const quanX of [false, true]) {
    const { result } = runProto({
      url: "https://gew4-spclient.spotify.com:443/user-customization-service/v1/customize",
      body: input,
      quanX,
    });
    const outBytes = quanX ? new Uint8Array(result.bodyBytes) : result.body;
    assert.ok(quanX ? result.bodyBytes instanceof ArrayBuffer : result.body instanceof Uint8Array);
    const customize = parseFields(Buffer.from(outBytes));
    const ucs = parseFields(customize.find((f) => f.no === 1).payload);
    assertPatchedAttrs(decodeAttributesMap(ucs.find((f) => f.no === 3).payload));
  }
});

test("non-200, GET, unknown URL, error response, and empty body pass through safely", () => {
  const input = makeCustomize();
  assert.deepStrictEqual({ ...runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", status: 304, body: input }).result }, {});
  assert.deepStrictEqual({ ...runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", method: "GET", body: input }).result }, {});
  assert.deepStrictEqual({ ...runProto({ url: "https://example.com/unknown", body: input }).result }, {});
  assert.deepStrictEqual({ ...runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", body: ld(2, msg(vi(1, 500), str(2, "err"))) }).result }, {});
  assert.deepStrictEqual({ ...runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", body: Buffer.alloc(0) }).result }, {});
  assert.deepStrictEqual({ ...runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", body: undefined }).result }, {});
});

test("real premium account (type=premium & catalogue=premium) passes through untouched", () => {
  const premAttrs = msg(
    attrEntry("type", str(4, "premium")),
    attrEntry("catalogue", str(4, "premium")),
    attrEntry("ads", vi(2, 0))
  );
  const premCustomize = msg(ld(1, msg(ld(3, premAttrs))), str(98, "keep"));
  const premBootstrap = msg(ld(2, ld(1, ld(1, premCustomize))));

  const rBoot = runProto({ url: "https://spclient.wg.spotify.com/bootstrap/v1/bootstrap", body: premBootstrap });
  assert.deepStrictEqual({ ...rBoot.result }, {});
  assert.ok(rBoot.logs.some((l) => /real premium account detected/.test(l)), rBoot.logs.join("\n"));

  const rCust = runProto({ url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", body: premCustomize });
  assert.deepStrictEqual({ ...rCust.result }, {});
  assert.ok(rCust.logs.some((l) => /real premium account detected/.test(l)), rCust.logs.join("\n"));
});

test("truncated or malformed protobuf bodies pass through unchanged without throwing", () => {
  const url = "https://spclient.wg.spotify.com/bootstrap/v1/bootstrap";
  const malformed = [
    Buffer.from([0x0f, 0x7f]), // unsupported wire type 7
    Buffer.from([0x0a, 0x05, 0x41]), // length-delimited field shorter than declared
    Buffer.from([0x08]), // truncated varint
    Buffer.from(makeBootstrap()).subarray(0, 12), // truncated valid message
  ];
  for (const body of malformed) {
    const { result, logs } = runProto({ url, body });
    assert.deepStrictEqual({ ...result }, {});
    assert.ok(
      logs.some((l) => /pass-through/.test(l)),
      "expected safe pass-through log, got: " + logs.join("\n"),
    );
  }
});

test("spotify-json.js anchors :443 stripping and platform query param replacement", () => {
  function runJson(url) {
    let result;
    vm.runInNewContext(JSON_SCRIPT, { $request: url === undefined ? undefined : { url }, $done: (v) => { result = v; } });
    return result;
  }
  assert.strictEqual(
    runJson("https://gew4-spclient.spotify.com:443/artistview/v1/artist/123?platform=iphone&locale=zh").url,
    "https://gew4-spclient.spotify.com/artistview/v1/artist/123?platform=ipad&locale=zh"
  );
  assert.strictEqual(
    runJson("https://example.com:443/x?redirect=example.com:443&note=myplatform=iphone2").url,
    "https://example.com:443/x?redirect=example.com:443&note=myplatform=iphone2"
  );
  assert.deepStrictEqual({ ...runJson(undefined) }, {});
});

test("spotify-qx-header.js clones headers and strips If-None-Match case-insensitively", () => {
  const inputHeaders = { "If-None-Match": '"abc"', "if-none-match": '"def"', "Authorization": "Bearer tok" };
  let result;
  vm.runInNewContext(HEADER_SCRIPT, { $request: { headers: inputHeaders }, $done: (v) => { result = v; } });
  assert.deepStrictEqual({ ...result.headers }, { Authorization: "Bearer tok" });
  assert.strictEqual(inputHeaders["If-None-Match"], '"abc"');
});

console.log(passed + " tests passed");
