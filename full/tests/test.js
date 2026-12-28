// Tests for full/scripts/spot-proto-ev3.js (built from full/src/proto.js). Run with: node full/tests/test.js
// A free-tier bootstrap/customize response is built here, the script runs through a minimal Loon shim and the
// $done() payload is decoded again.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
const SCRIPT = fs.readFileSync(path.join(ROOT, "scripts", "spot-proto-ev3.js"), "utf8");
const SNAPSHOT_NEW = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "config", "resolveconfiguration_9_1_76.json"), "utf8"));
const SNAPSHOT_LEGACY = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "config", "resolveconfiguration.json"), "utf8"));

// --- minimal protobuf encoder/decoder -------------------------------------------------------------
function varint(v) {
  const out = [];
  while (v >= 0x80) { out.push((v % 0x80) | 0x80); v = Math.floor(v / 0x80); }
  out.push(v);
  return out;
}
function ld(no, payload) { return Buffer.concat([Buffer.from(varint(no * 8 + 2)), Buffer.from(varint(payload.length)), Buffer.from(payload)]); }
function vi(no, value) { return Buffer.from(varint(no * 8).concat(varint(value))); }
function str(no, s) { return ld(no, Buffer.from(s, "utf8")); }
function msg(...parts) { return Buffer.concat(parts); }

function readVarint(b, p) {
  let v = 0, m = 1;
  for (;;) { const c = b[p++]; v += (c & 0x7f) * m; if (!(c & 0x80)) return [v, p]; m *= 128; }
}
function fields(b) {
  const out = []; let p = 0;
  while (p < b.length) {
    let [key, q] = readVarint(b, p); const no = Math.floor(key / 8), wire = key % 8;
    if (wire === 0) { const [v, r] = readVarint(b, q); out.push({ no, wire, value: v }); p = r; }
    else if (wire === 2) { const [len, r] = readVarint(b, q); out.push({ no, wire, payload: b.subarray(r, r + len) }); p = r + len; }
    else if (wire === 1) { out.push({ no, wire, payload: b.subarray(q, q + 8) }); p = q + 8; }
    else if (wire === 5) { out.push({ no, wire, payload: b.subarray(q, q + 4) }); p = q + 4; }
    else throw new Error("wire " + wire);
  }
  return out;
}
const one = (fs, no) => fs.find((f) => f.no === no);

// --- fixture ----------------------------------------------------------------------------------------
function assigned(scope, name, value) {
  const id = ld(1, msg(str(1, scope), str(2, name)));
  const meta = ld(2, msg(vi(1, 1234), str(2, "exp-planner"), vi(3, 99)));
  let val;
  if (typeof value === "boolean") val = ld(3, value ? vi(1, 1) : Buffer.alloc(0));
  else if (typeof value === "number") val = ld(4, vi(1, value));
  else val = ld(5, str(1, value));
  return ld(3, msg(id, meta, val));
}
function attribute(key, value) {
  let v;
  if (typeof value === "boolean") v = vi(2, value ? 1 : 0);
  else if (typeof value === "number") v = vi(3, value);
  else v = str(4, value);
  return ld(1, msg(str(1, key), ld(2, v)));
}
const configuration = msg(
  str(1, "server-assignment:1"),
  vi(2, 1762000000000),
  assigned("ios-feature-adsbase", "enable_minimal_preroll_management", true),
  assigned("ios-feature-marquee", "is_enabled", true),
  assigned("ios-campfire-properties-impl", "campfire_feature_enabled", true),
  assigned("ios-feature-sidedrawer-platform", "is_list_page_enabled", false),
  assigned("core-offline", "item_state_cache_size", 5000),
  assigned("ios-feature-remoteconfiguration", "button_color_dummy_property", "White"),
  vi(4, 777),
);
const attributes = msg(
  attribute("type", "free"),
  attribute("ads", true),
  attribute("catalogue", "free"),
  attribute("offline", false),
  attribute("audio-quality", "0"),
  attribute("shuffle", true),
  attribute("country", "IT"),
  attribute("max-offline-tracks", 3333),
  attribute("is-premium-eligible-v3", true),
);
const ucs = msg(
  ld(1, ld(1, configuration)),
  ld(3, attributes),
  vi(5, 1762000000001),
  ld(9, Buffer.from("unknown-ucs-field")),
);
const customize = msg(ld(1, ucs), ld(6, Buffer.from("unknown-customize-field")));
const bootstrap = msg(
  ld(2, ld(1, ld(1, customize))),
  ld(3, ld(1, vi(1, 1))),
  ld(7, Buffer.from("unknown-bootstrap-field")),
);

// --- shim -------------------------------------------------------------------------------------------
function run(body, { url = "https://gue1-spclient.spotify.com/bootstrap/v1/bootstrap", method = "POST", status = 200, ua = "Spotify/9.1.98 iOS/26.1 (iPhone16,1)", store, onJsonParse } = {}) {
  let result;
  const logs = [];
  const sandbox = {
    $request: { url, method, headers: { "User-Agent": ua, Accept: "application/protobuf" } },
    $response: { status, headers: { "content-type": "application/protobuf" }, body: body ? new Uint8Array(body) : body },
    $done: (value) => { result = value; },
    console: { log: (line) => logs.push(line) },
    Uint8Array, ArrayBuffer, Date, Math, Number, String, Object, RegExp, Error,
  };
  if (onJsonParse) {
    sandbox.JSON = {
      parse: (text) => {
        onJsonParse(text);
        return JSON.parse(text);
      },
      stringify: JSON.stringify,
    };
  }
  if (store) {
    sandbox.$persistentStore = {
      read: (k) => (store[k] !== undefined ? store[k] : null),
      write: (v, k) => { store[k] = String(v); return true; },
    };
  }
  vm.runInNewContext(SCRIPT, sandbox, { filename: "spot-proto-ev3.js" });
  assert.ok(result !== undefined, "$done() must always be called");
  return { result, logs };
}
function decodeOutput(result) {
  assert.ok(result.body instanceof Uint8Array || (result.body && result.body.constructor && result.body.constructor.name === "Uint8Array"), "body must be a Uint8Array");
  return Buffer.from(result.body);
}
function readUcs(buf) {
  const resolve = one(fields(buf), 1), attrs = one(fields(buf), 3);
  const conf = fields(one(fields(resolve.payload), 1).payload);
  const values = conf.filter((f) => f.no === 3).map((f) => {
    const parts = fields(f.payload), id = fields(one(parts, 1).payload);
    const v = { scope: one(id, 1).payload.toString(), name: one(id, 2).payload.toString(), hasMetadata: !!one(parts, 2) };
    const b = one(parts, 3), i = one(parts, 4), e = one(parts, 5);
    if (b) v.bool = fields(b.payload).some((x) => x.no === 1 && x.value === 1);
    if (i) { const x = one(fields(i.payload), 1); v.int = x ? x.value : 0; }
    if (e) v.enum = one(fields(e.payload), 1).payload.toString();
    return v;
  });
  const attributes = {};
  for (const f of fields(attrs.payload)) {
    const kv = fields(f.payload), inner = fields(one(kv, 2).payload);
    const key = one(kv, 1).payload.toString();
    const b = one(inner, 2), l = one(inner, 3), s = one(inner, 4);
    attributes[key] = b ? b.value === 1 : l ? l.value : s.payload.toString();
  }
  return {
    assignmentId: one(conf, 1).payload.toString(),
    fetchTime: one(conf, 2).value,
    policy: one(conf, 4).value,
    values,
    attributes,
    ucsFields: fields(buf),
  };
}
const byKey = (values) => Object.fromEntries(values.map((v) => [v.scope + "." + v.name, v]));

let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok - " + name); }

test("bootstrap of a 9.1.98 app gets the 9.1.76 snapshot, premium attributes and keeps unknown fields", () => {
  const { result, logs } = run(bootstrap);
  const out = decodeOutput(result);
  const top = fields(out);
  assert.ok(!one(top, 3), "trials facade response must be removed");
  assert.strictEqual(one(top, 7).payload.toString(), "unknown-bootstrap-field", "unknown bootstrap field kept");
  const customizeOut = one(fields(one(fields(one(top, 2).payload), 1).payload), 1).payload;
  assert.strictEqual(one(fields(customizeOut), 6).payload.toString(), "unknown-customize-field", "unknown customize field kept");
  const ucsOut = readUcs(one(fields(customizeOut), 1).payload);
  assert.strictEqual(one(ucsOut.ucsFields, 9).payload.toString(), "unknown-ucs-field", "unknown ucs field kept");
  assert.strictEqual(one(ucsOut.ucsFields, 5).value, 1762000000001, "fetch time kept");
  assert.strictEqual(ucsOut.assignmentId, SNAPSHOT_NEW.configurationAssignmentId);
  assert.strictEqual(String(ucsOut.fetchTime), SNAPSHOT_NEW.fetchTimeMillis);
  assert.strictEqual(String(ucsOut.policy), SNAPSHOT_NEW.policySnapshotId);
  const k = byKey(ucsOut.values);
  assert.strictEqual(k["ios-campfire-properties-impl.campfire_feature_enabled"].bool, true, "live messaging value of the account kept");
  assert.strictEqual(k["ios-feature-sidedrawer-platform.is_list_page_enabled"].bool, false, "live messaging value of the account kept");
  assert.ok(!k["ios-feature-marquee.is_enabled"], "server-only ad scope not carried over");
  assert.ok(!Object.keys(k).some((key) => key.startsWith("ios-feature-adonappopen.")), "ad on app open scope removed");
  assert.ok(!Object.keys(k).some((key) => key.startsWith("ios-feature-instreamads.")), "in-stream ads scope removed");
  assert.strictEqual(k["ios-feature-settings.crossfade_enabled"].bool, true, "forceBool appends or flips");
  assert.strictEqual(k["ios-feature-shuffletoggleupsell.is_enabled_pt2"].bool, false);
  for (const v of ucsOut.values) {
    if (v.bool === true) assert.ok(!/(^|[^a-z0-9])(ad|ads|upsell|sponsored|marquee)([^a-z0-9]|$)/.test(v.scope + "." + v.name) || /^disable_|dismissible|skip_button/.test(v.name), "cohort ad flag left on: " + v.scope + "." + v.name);
  }
  const snapshotKeys = new Set(SNAPSHOT_NEW.assignedValues.map((v) => v.scope + "." + v.name));
  const kept = ucsOut.values.filter((v) => snapshotKeys.has(v.scope + "." + v.name)).length;
  assert.ok(kept > 1000, "most snapshot values present, got " + kept);
  assert.ok(ucsOut.values.every((v) => v.scope && v.name), "every value has an identifier");
  const a = ucsOut.attributes;
  assert.strictEqual(a.type, "premium");
  assert.strictEqual(a.ads, false);
  assert.strictEqual(a.catalogue, "premium");
  assert.strictEqual(a["player-license"], "premium");
  assert.strictEqual(a["high-bitrate"], true);
  assert.strictEqual(a.country, "IT", "untouched attribute kept");
  assert.strictEqual(a.offline, false, "server authoritative attribute restored");
  assert.strictEqual(a["audio-quality"], "0", "server authoritative attribute restored");
  assert.strictEqual(a["max-offline-tracks"], 3333, "server authoritative int64 attribute restored");
  assert.ok(!("shuffle" in a) && !("is-premium-eligible-v3" in a), "stripped attributes gone");
  assert.ok(!("social-session" in a), "missing authoritative attribute is not synthesized");
  assert.match(a["product-expiry"], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(logs.some((l) => /bootstrap app=9\.1\.98 snapshot=9\.1\.76 values=6->\d+ \(live 2/.test(l)), logs.join("\n"));
});

test("an app older than 9.1.76 gets the legacy snapshot", () => {
  const { result, logs } = run(bootstrap, { ua: "Spotify/9.0.48 iOS/18.5 (iPhone14,5)" });
  const out = decodeOutput(result);
  const customizeOut = one(fields(one(fields(one(fields(out), 2).payload), 1).payload), 1).payload;
  const ucsOut = readUcs(one(fields(customizeOut), 1).payload);
  assert.strictEqual(ucsOut.assignmentId, SNAPSHOT_LEGACY.configurationAssignmentId);
  assert.ok(logs.some((l) => /app=9\.0\.48 snapshot=legacy/.test(l)), logs.join("\n"));
});

test("unknown app version defaults to the 9.1.76 snapshot", () => {
  const { result, logs } = run(bootstrap, { ua: "" });
  decodeOutput(result);
  assert.ok(logs.some((l) => /app=unknown snapshot=9\.1\.76/.test(l)), logs.join("\n"));
});

test("customize response is patched the same way", () => {
  const { result, logs } = run(customize, { url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", ua: "Spotify/9.1.98.620 iOS/26.1" });
  const out = decodeOutput(result);
  assert.strictEqual(one(fields(out), 6).payload.toString(), "unknown-customize-field");
  const ucsOut = readUcs(one(fields(out), 1).payload);
  assert.strictEqual(ucsOut.attributes.type, "premium");
  assert.strictEqual(ucsOut.assignmentId, SNAPSHOT_NEW.configurationAssignmentId);
  assert.ok(logs.some((l) => /customize app=9\.1\.98 snapshot=9\.1\.76/.test(l)), logs.join("\n"));
});

test("remote-config-resolver configuration (app 9.1.98) is replaced by the snapshot", () => {
  const { result, logs } = run(ld(1, configuration), { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration" });
  const out = decodeOutput(result);
  const top = fields(out);
  assert.strictEqual(top.length, 1, "ResolveResponse wrapper kept");
  const conf = fields(top[0].payload);
  const bare = decodeOutput(run(configuration, { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration" }).result);
  assert.strictEqual(fields(bare).length, conf.length, "a bare configuration is patched the same way");
  assert.strictEqual(one(conf, 1).payload.toString(), SNAPSHOT_NEW.configurationAssignmentId);
  const values = conf.filter((f) => f.no === 3);
  assert.ok(values.length > 1000, "snapshot values present");
  assert.ok(logs.some((l) => /configuration app=9\.1\.98 snapshot=9\.1\.76 values=6->\d+ \(live 2/.test(l)), logs.join("\n"));
});

test("nebula account attributes (app 9.1.98) are patched, also on GET", () => {
  const { result, logs } = run(attributes, { url: "https://gew4-spclient.spotify.com:443/nebula/v1/configuration/attributes", method: "GET" });
  const out = decodeOutput(result);
  const a = {};
  for (const f of fields(out)) {
    const kv = fields(f.payload), inner = fields(one(kv, 2).payload);
    const b = one(inner, 2), l = one(inner, 3), st = one(inner, 4);
    a[one(kv, 1).payload.toString()] = b ? b.value === 1 : l ? l.value : st.payload.toString();
  }
  assert.strictEqual(a.type, "premium");
  assert.strictEqual(a.ads, false);
  assert.strictEqual(a.offline, false);
  assert.strictEqual(a.country, "IT");
  assert.ok(logs.some((l) => /attributes app=9\.1\.98 .*attributes=\d+ type=free/.test(l)), logs.join("\n"));
});

test("unknown layouts of the new endpoints pass through with a diagnostic line", () => {
  const r1 = run(bootstrap, { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration" });
  assert.deepStrictEqual(Object.keys(r1.result), []);
  assert.ok(r1.logs.some((l) => /configuration has an unknown layout \[2:2:\d+ 3:2:\d+ 7:2:\d+\]/.test(l)), r1.logs.join("\n"));
  const r2 = run(configuration, { url: "https://gew4-spclient.spotify.com:443/nebula/v1/configuration/attributes", method: "GET" });
  assert.deepStrictEqual(Object.keys(r2.result), []);
  assert.ok(r2.logs.some((l) => /attributes have an unknown layout/.test(l)), r2.logs.join("\n"));
});

test("the output is deterministic on free input and passes through when patched premium is fed back in", () => {
  const first = decodeOutput(run(bootstrap).result);
  const again = decodeOutput(run(bootstrap).result);
  assert.strictEqual(first.length, again.length, "deterministic output size");
  const fedBack = run(first);
  assert.deepStrictEqual(Object.keys(fedBack.result), [], "real premium output passes through untouched");
  assert.ok(fedBack.logs.some((l) => /real premium account detected/.test(l)), fedBack.logs.join("\n"));
});

test("real premium account passes through bootstrap, customize, attributes, and subsequent configuration", () => {
  const store = {};
  const premAttrs = msg(
    attribute("type", "premium"),
    attribute("catalogue", "premium"),
    attribute("ads", false),
    attribute("offline", true),
  );
  const premUcs = msg(ld(1, ld(1, configuration)), ld(3, premAttrs), vi(5, 1762000000001));
  const premCust = ld(1, premUcs);
  const premBoot = ld(2, ld(1, ld(1, premCust)));

  // Real premium bootstrap sets flag and passes through
  const rBoot = run(premBoot, { store });
  assert.deepStrictEqual(Object.keys(rBoot.result), []);
  assert.strictEqual(store.spotify_proto_real_premium, "1");

  // Subsequent remote-config-resolver configuration skips patching for real premium
  const rConf = run(ld(1, configuration), { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration", store });
  assert.deepStrictEqual(Object.keys(rConf.result), []);
  assert.ok(rConf.logs.some((l) => /skipped for real premium account/.test(l)), rConf.logs.join("\n"));

  // Real premium customize and nebula attributes also pass through
  const rCust = run(premCust, { url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize", store });
  assert.deepStrictEqual(Object.keys(rCust.result), []);
  const rAttr = run(premAttrs, { url: "https://gew4-spclient.spotify.com:443/nebula/v1/configuration/attributes", method: "GET", store });
  assert.deepStrictEqual(Object.keys(rAttr.result), []);

  // Free-tier bootstrap resets the flag and resumes patching configuration
  const rFreeBoot = run(bootstrap, { store });
  assert.strictEqual(store.spotify_proto_real_premium, "0");
  assert.strictEqual(readUcs(one(fields(one(fields(one(fields(one(fields(decodeOutput(rFreeBoot.result)), 2).payload), 1).payload), 1).payload), 1).payload).attributes.type, "premium");
  const rFreeConf = run(ld(1, configuration), { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration", store });
  assert.ok(fields(one(fields(decodeOutput(rFreeConf.result)), 1).payload).filter((f) => f.no === 3).length > 1000);
});

test("live Spotify 9.2.x lyrics and translation flags are preserved on free accounts while RULES still apply", () => {
  const liveConf = msg(
    configuration,
    assigned("ios-feature-lyrics", "enable_lyrics_translation", true),
    assigned("ios-lyrics-translation", "provider", "musixmatch"),
    assigned("ios-feature-lyrics", "enable_lyrics_share", false),
  );
  const liveUcs = msg(ld(1, ld(1, liveConf)), ld(3, attributes));
  const liveBoot = ld(2, ld(1, ld(1, ld(1, liveUcs))));
  const out = decodeOutput(run(liveBoot, { ua: "Spotify/9.2.10 iOS/27.3.1" }).result);
  const customizeOut = one(fields(one(fields(one(fields(out), 2).payload), 1).payload), 1).payload;
  const k = byKey(readUcs(one(fields(customizeOut), 1).payload).values);
  assert.strictEqual(k["ios-feature-lyrics.enable_lyrics_translation"].bool, true, "live lyrics flag kept");
  assert.strictEqual(k["ios-lyrics-translation.provider"].enum, "musixmatch", "live translation scope kept");
  assert.strictEqual(k["ios-feature-lyrics.enable_lyrics_share"].bool, true, "explicit RULES still apply");
  assert.strictEqual(k["ios-feature-lyrics.lyrics_offline_enabled"], undefined, "lyrics_offline_enabled must not be spoofed from snapshot when omitted");

  const withOfflineConf = msg(
    liveConf,
    assigned("ios-feature-lyrics", "lyrics_offline_enabled", false),
  );
  const withOfflineBoot = ld(2, ld(1, ld(1, ld(1, msg(ld(1, ld(1, withOfflineConf)), ld(3, attributes))))));
  const offOut = decodeOutput(run(withOfflineBoot, { ua: "Spotify/9.2.10 iOS/27.3.1" }).result);
  const offCust = one(fields(one(fields(one(fields(offOut), 2).payload), 1).payload), 1).payload;
  const offK = byKey(readUcs(one(fields(offCust), 1).payload).values);
  assert.strictEqual(offK["ios-feature-lyrics.lyrics_offline_enabled"].bool, false, "server lyrics_offline_enabled value must be kept");
});

test("non-200, empty and unexpected responses pass through", () => {
  assert.deepStrictEqual(Object.keys(run(bootstrap, { status: 304 }).result), []);
  assert.deepStrictEqual(Object.keys(run(new Uint8Array(0)).result), []);
  assert.deepStrictEqual(Object.keys(run(bootstrap, { url: "https://spclient.wg.spotify.com/other/v1/thing" }).result), []);
  assert.deepStrictEqual(Object.keys(run(Buffer.from([0x0a, 0xff, 0xff])).result), [], "truncated protobuf passes through");
  assert.deepStrictEqual(Object.keys(run(ld(2, ld(2, str(1, "error")))).result), [], "bootstrap error wrapper passes through");
});

test("Wrapped assignments use live server values, or keep the snapshot ones when the server omits them", () => {
  const route = "ios-system-campaigns.wrapped_routing_destination";
  const media = "ios-betamax-sdkintegration.kub_on_wrapped_enabled";
  const isWrapped = (f) => {
    if (f.no !== 3) return false;
    const id = fields(one(fields(f.payload), 1).payload);
    const key = one(id, 1).payload.toString() + "." + one(id, 2).payload.toString();
    return key === route || key === media;
  };
  const liveRoute = assigned("ios-system-campaigns", "wrapped_routing_destination", "fixture-live-route");
  const liveMedia = assigned("ios-betamax-sdkintegration", "kub_on_wrapped_enabled", false);
  const live = msg(configuration, liveRoute, liveMedia);
  const wrapUcs = (conf) => msg(ld(1, ld(1, conf)), ld(3, attributes));
  const wrapCustomize = (conf) => ld(1, wrapUcs(conf));
  const wrapBootstrap = (conf) => ld(2, ld(1, ld(1, wrapCustomize(conf))));
  const payload = (b, no) => one(fields(b), no).payload;
  const cases = [
    ["bootstrap/v1/bootstrap", wrapBootstrap, (b) => payload(payload(payload(payload(payload(payload(b, 2), 1), 1), 1), 1), 1)],
    ["user-customization-service/v1/customize", wrapCustomize, (b) => payload(payload(payload(b, 1), 1), 1)],
    ["remote-config-resolver/v3/configuration", (c) => ld(1, c), (b) => payload(b, 1)],
    ["remote-config-resolver/v3/configuration", (c) => c, (b) => b],
  ];
  for (const ua of ["Spotify/9.0.48 iOS/18.5", "Spotify/9.2.6 iOS/26.2"]) {
    for (const [endpoint, wrap, unwrap] of cases) {
      const options = { url: "https://spclient.wg.spotify.com/" + endpoint, ua };
      const withLive = fields(unwrap(decodeOutput(run(wrap(live), options).result)));
      const withoutLive = fields(unwrap(decodeOutput(run(wrap(configuration), options).result)));
      const actual = withLive.filter(isWrapped).map((f) => f.payload);
      assert.deepStrictEqual(actual, [one(fields(liveRoute), 3).payload, one(fields(liveMedia), 3).payload],
        "server Wrapped values and metadata must be preserved");
      const snapshot = ua.startsWith("Spotify/9.0.") ? SNAPSHOT_LEGACY : SNAPSHOT_NEW;
      const expected = snapshot.assignedValues
        .filter((v) => [route, media].includes(v.scope + "." + v.name))
        .map((v) => v.scope + "." + v.name + "=" + (v.enumValue !== undefined ? v.enumValue : v.boolValue));
      const kept = withoutLive.filter(isWrapped).map((f) => {
        const d = fields(f.payload);
        const id = fields(one(d, 1).payload);
        const key = one(id, 1).payload.toString() + "." + one(id, 2).payload.toString();
        const e = one(d, 5), b = one(d, 3);
        const value = e ? one(fields(e.payload), 1).payload.toString() : (b && fields(b.payload).length ? one(fields(b.payload), 1).value === 1 : false);
        return key + "=" + value;
      });
      assert.ok(expected.length === 2, "both snapshots must carry the Wrapped assignments");
      assert.deepStrictEqual(kept.sort(), expected.sort(),
        "without server Wrapped values the snapshot ones must stay, or Wrapped does not open");
      assert.deepStrictEqual(withLive.filter((f) => !isWrapped(f)), withoutLive.filter((f) => !isWrapped(f)),
        "unrelated configuration fields must not change");
    }
  }
});

test("spot-NoScrollAd.js fast-exits on real Premium accounts and still hides field 30 on free accounts", () => {
  const scrollScript = fs.readFileSync(path.join(ROOT, "scripts", "spot-NoScrollAd.js"), "utf8");
  const scrollBody = msg(ld(30, Buffer.from("ad-block-payload")), str(1, "keep"));
  const runScroll = (store) => {
    let result;
    const logs = [];
    const sandbox = {
      $response: { body: new Uint8Array(scrollBody) },
      $done: (v) => { result = v; },
      console: { log: (l) => logs.push(l) },
      Uint8Array, Math, Error,
    };
    if (store) {
      sandbox.$persistentStore = { read: (k) => (store[k] !== undefined ? store[k] : null) };
    }
    vm.runInNewContext(scrollScript, sandbox, { filename: "spot-NoScrollAd.js" });
    return { result, logs };
  };

  const prem = runScroll({ spotify_proto_real_premium: "1" });
  assert.deepStrictEqual(Object.keys(prem.result), []);
  assert.strictEqual(prem.logs.length, 0, "should skip decoding and logging for real Premium");

  const free = runScroll({ spotify_proto_real_premium: "0" });
  const outFields = fields(Buffer.from(free.result.body));
  assert.ok(outFields.some((f) => f.no === 1000), "field 30 should be renamed to 1000");
  assert.ok(!outFields.some((f) => f.no === 30));
});

test("spot-gabo.js returns empty 200 without alt-svc header or console log", () => {
  const gaboScript = fs.readFileSync(path.join(ROOT, "scripts", "spot-gabo.js"), "utf8");
  let result;
  const logs = [];
  vm.runInNewContext(gaboScript, {
    $done: (v) => { result = v; },
    console: { log: (l) => logs.push(l) },
    Date,
  }, { filename: "spot-gabo.js" });
  assert.strictEqual(result.response.status, 200);
  assert.strictEqual(result.response.body, "");
  const headerKeys = Object.keys(result.response.headers).map((k) => k.toLowerCase());
  assert.ok(!headerKeys.includes("alt-svc"), "alt-svc must not be returned");
  assert.strictEqual(logs.length, 0);
});

test("SNAPSHOT_BUNDLE keeps spot-proto-ev3.js compact and reconstructs both snapshots losslessly with exact metadata", () => {
  assert.ok(SCRIPT.length < 180000, "spot-proto-ev3.js regressed in size: " + SCRIPT.length + " bytes");

  const readSignedInt32 = (raw) => {
    let p = 0;
    while (raw[p++] & 0x80) {} // skip field tag
    let lo = 0, i = 0;
    for (;;) {
      const c = raw[p++];
      if (i < 5) lo |= (c & 0x7f) << (7 * i);
      i++;
      if ((c & 0x80) === 0) break;
    }
    return i > 5 ? lo | 0 : lo >>> 0;
  };

  const fieldsWithRaw = (b) => {
    const out = []; let p = 0;
    while (p < b.length) {
      const start = p;
      let [key, q] = readVarint(b, p); const no = Math.floor(key / 8), wire = key % 8;
      if (wire === 0) { const [v, r] = readVarint(b, q); out.push({ no, wire, value: v, raw: b.subarray(start, r) }); p = r; }
      else if (wire === 2) { const [len, r] = readVarint(b, q); out.push({ no, wire, payload: b.subarray(r, r + len), raw: b.subarray(start, r + len) }); p = r + len; }
      else if (wire === 1) { out.push({ no, wire, payload: b.subarray(q, q + 8), raw: b.subarray(start, q + 8) }); p = q + 8; }
      else if (wire === 5) { out.push({ no, wire, payload: b.subarray(q, q + 4), raw: b.subarray(start, q + 4) }); p = q + 4; }
      else throw new Error("wire " + wire);
    }
    return out;
  };

  const decodeConfMap = (buf) => {
    const out = new Map();
    for (const f of fields(buf)) {
      if (f.no !== 3) continue;
      const parts = fields(f.payload);
      const id = fields(one(parts, 1).payload);
      const scope = one(id, 1).payload.toString();
      const name = one(id, 2).payload.toString();
      const b = one(parts, 3), i = one(parts, 4), e = one(parts, 5), meta = one(parts, 2);
      let kind = null, value = null;
      if (b) { kind = "bool"; value = fields(b.payload).some((x) => x.no === 1 && x.value === 1); }
      else if (i) { kind = "int"; const x = one(fieldsWithRaw(i.payload), 1); value = x ? readSignedInt32(x.raw) : 0; }
      else if (e) { kind = "enum"; value = one(fields(e.payload), 1).payload.toString(); }
      let decodedMeta = null;
      if (meta) {
        const mf = fields(meta.payload);
        const mp = one(mf, 1), mr = one(mf, 2), mid = one(mf, 3);
        decodedMeta = {
          policyId: mp ? mp.value : 0,
          externalRealm: mr ? mr.payload.toString() : "",
          externalRealmId: mid ? mid.value : 0,
        };
      }
      out.set(scope + "\0" + name, { kind, value, metadata: decodedMeta });
    }
    return out;
  };

  const minimalConf = msg(str(1, "s:1"), vi(2, 1), vi(4, 1));
  const minimalAttrs = msg(attribute("type", "free"), attribute("catalogue", "free"));
  const minimalBoot = ld(2, ld(1, ld(1, ld(1, msg(ld(1, ld(1, minimalConf)), ld(3, minimalAttrs))))));

  const cases = [
    ["Spotify/9.0.48 iOS/18.5", SNAPSHOT_LEGACY, 800],
    ["Spotify/9.1.98 iOS/26.1", SNAPSHOT_NEW, 1000],
  ];
  for (const [ua, snap, minExact] of cases) {
    const out = decodeOutput(run(minimalBoot, { ua }).result);
    const customizeOut = one(fields(one(fields(one(fields(out), 2).payload), 1).payload), 1).payload;
    const confBuf = one(fields(one(fields(one(fields(customizeOut), 1).payload), 1).payload), 1).payload;
    const actualMap = decodeConfMap(confBuf);
    let exactMatches = 0, metaChecked = 0, intChecked = 0, enumChecked = 0;
    for (const v of snap.assignedValues) {
      const key = v.scope + "\0" + v.name;
      const actual = actualMap.get(key);
      if (!actual) continue;
      if (v.metadata) {
        assert.deepStrictEqual(
          actual.metadata,
          {
            policyId: Number(v.metadata.policyId || 0),
            externalRealm: v.metadata.externalRealm || "",
            externalRealmId: Number(v.metadata.externalRealmId || 0),
          },
          ua + " metadata mismatch for " + v.scope + "." + v.name,
        );
        metaChecked++;
      }
      if (typeof v.intValue === "number") {
        assert.strictEqual(actual.kind, "int", ua + " kind mismatch for " + v.scope + "." + v.name);
        assert.strictEqual(actual.value, v.intValue, ua + " int mismatch for " + v.scope + "." + v.name);
        intChecked++;
        exactMatches++;
      } else if (typeof v.enumValue === "string") {
        assert.strictEqual(actual.kind, "enum", ua + " kind mismatch for " + v.scope + "." + v.name);
        if (v.name !== "playback_timeout_action") {
          assert.strictEqual(actual.value, v.enumValue, ua + " enum mismatch for " + v.scope + "." + v.name);
          exactMatches++;
        }
        enumChecked++;
      } else if (typeof v.boolValue === "boolean") {
        if (actual.kind === "bool" && actual.value === v.boolValue) exactMatches++;
      }
    }
    assert.ok(exactMatches >= minExact, ua + " exactMatches=" + exactMatches + " < " + minExact);
    assert.ok(metaChecked >= minExact, ua + " metaChecked=" + metaChecked + " < " + minExact);
    assert.ok(intChecked > 100 && enumChecked > 30, ua + " int/enum counts too low");
  }
});

test("lazy snapshot parsing skips JSON.parse for attributes, real premium, and unknown layouts", () => {
  const realPremiumAttrs = msg(attribute("type", "premium"), attribute("catalogue", "premium"));
  const realPremiumUcs = msg(ld(1, ld(1, configuration)), ld(3, realPremiumAttrs), vi(5, 1762000000001));
  const realPremiumCustomize = msg(ld(1, realPremiumUcs));
  const realPremiumBootstrap = msg(ld(2, ld(1, ld(1, realPremiumCustomize))));

  const cases = [
    ["attributes", attributes, { url: "https://gew4-spclient.spotify.com:443/nebula/v1/configuration/attributes", method: "GET" }],
    ["real premium bootstrap", realPremiumBootstrap, {}],
    ["real premium customize", realPremiumCustomize, { url: "https://spclient.wg.spotify.com/user-customization-service/v1/customize" }],
    ["real premium configuration", ld(1, configuration), { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration", store: { spotify_proto_real_premium: "1" } }],
    ["unknown configuration layout", bootstrap, { url: "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration" }],
  ];
  for (const [label, body, opts] of cases) {
    let parseCount = 0;
    run(body, { ...opts, onJsonParse: () => { parseCount++; } });
    assert.strictEqual(parseCount, 0, label + " must not call JSON.parse");
  }
});

test("lazy snapshot parsing loads only common + active version snapshot", () => {
  const parsedNew = [];
  run(bootstrap, {
    ua: "Spotify/9.1.98 iOS/26.1",
    onJsonParse: (text) => parsedNew.push(text),
  });
  assert.strictEqual(parsedNew.length, 2, "9.1.98 should parse exactly v9_1_76 + common");
  assert.ok(parsedNew.some((t) => t.includes(SNAPSHOT_NEW.configurationAssignmentId)), "v9_1_76 parsed");
  assert.ok(parsedNew.some((t) => t.includes('"scopes":')), "common parsed");
  assert.ok(!parsedNew.some((t) => t.includes(SNAPSHOT_LEGACY.configurationAssignmentId)), "legacy must not be parsed");

  const parsedLegacy = [];
  run(bootstrap, {
    ua: "Spotify/9.0.48 iOS/18.5",
    onJsonParse: (text) => parsedLegacy.push(text),
  });
  assert.strictEqual(parsedLegacy.length, 2, "9.0.48 should parse exactly legacy + common");
  assert.ok(parsedLegacy.some((t) => t.includes(SNAPSHOT_LEGACY.configurationAssignmentId)), "legacy parsed");
  assert.ok(parsedLegacy.some((t) => t.includes('"scopes":')), "common parsed");
  assert.ok(!parsedLegacy.some((t) => t.includes(SNAPSHOT_NEW.configurationAssignmentId)), "v9_1_76 must not be parsed");
});

test("full manifests reference spot-proto-ev3.js once with merged regex covering all 4 endpoints", () => {
  const moduleText = fs.readFileSync(path.join(ROOT, "spotify-vip.module"), "utf8");
  const lpxText = fs.readFileSync(path.join(ROOT, "spotify-vip.lpx"), "utf8");

  const moduleMatches = moduleText.match(/spot-proto-ev3\.js/g) || [];
  const lpxMatches = lpxText.match(/spot-proto-ev3\.js/g) || [];
  assert.strictEqual(moduleMatches.length, 1, "spotify-vip.module should reference spot-proto-ev3.js once");
  assert.strictEqual(lpxMatches.length, 1, "spotify-vip.lpx should reference spot-proto-ev3.js once");

  const modReMatch = moduleText.match(/pattern=(\^[^\s,]+spot-proto-ev3\.js|[^\s,]+),\s*script-path=.*spot-proto-ev3\.js/);
  const lpxReMatch = lpxText.match(/^http-response\s+(\^[^\s]+)\s+script-path=.*spot-proto-ev3\.js/m);
  assert.ok(modReMatch && lpxReMatch, "merged regex must be present in both manifests");
  assert.strictEqual(modReMatch[1], lpxReMatch[1], "module and lpx regex should match");

  const re = new RegExp(modReMatch[1]);
  const shouldMatch = [
    "https://spclient.wg.spotify.com/bootstrap/v1/bootstrap",
    "https://gue1-spclient.spotify.com:443/bootstrap/v1/bootstrap?foo=1",
    "https://spclient.wg.spotify.com/user-customization-service/v1/customize",
    "https://gew4-spclient.spotify.com:443/remote-config-resolver/v3/configuration",
    "https://gew4-spclient.spotify.com/remote-config-resolver/v10/configuration?a=b",
    "https://gew4-spclient.spotify.com:443/nebula/v1/configuration/attributes",
    "https://spclient.wg.spotify.com/nebula/v2/configuration/attributes?x=1",
  ];
  const shouldNotMatch = [
    "https://evil.example.com/bootstrap/v1/bootstrap",
    "https://api.spotify.com/bootstrap/v1/bootstrap",
    "https://spclient.wg.spotify.com/color-lyrics/v2/track/abc",
    "https://spclient.wg.spotify.com/nebula/v1/configuration/attributes/extra",
  ];
  for (const url of shouldMatch) assert.ok(re.test(url), "expected match: " + url);
  for (const url of shouldNotMatch) assert.ok(!re.test(url), "expected non-match: " + url);
});

console.log(passed + " tests passed");
