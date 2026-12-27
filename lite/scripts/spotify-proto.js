/**
 * Author: app2smile (hardened zero-dependency wire-format rewrite)
 * Patches Spotify bootstrap and customize protobuf responses to set Premium account attributes
 * without bundling minified protobuf.js (eliminates eval/Function/XMLHttpRequest/fetch internals).
 *
 *   BootstrapResponse          2: ucsResponseV0 -> 1: success -> 1: customization (UcsResponseWrapper)
 *   UcsResponseWrapper         1: success (UcsResponse)   2: error
 *   UcsResponse                3: accountAttributesSuccess (AccountAttributesResponse)
 *   AccountAttributesResponse  1: map entry {1: key (string), 2: AccountAttribute {2: bool, 3: int64, 4: string}}
 *
 * Unknown and sibling fields are copied verbatim. Any unexpected status, method, URL,
 * missing target field, or parse error passes through unchanged via $done({}).
 *
 * Compatibility: targets Spotify iOS 9.2.x; verified against Spotify 9.2.10 (2026-12-27).
 * The injected account-attribute list is centralized in PREMIUM_ATTRIBUTES below so a Spotify
 * attribute rename can be updated in one place.
 */

// type: "bool" -> attrBool(value); "string" -> attrString(value); "date" -> attrString(endDateStr)
const PREMIUM_ATTRIBUTES = [
  ["smart-shuffle", "string", "AVAILABLE"],
  ["is-euterpe", "bool", true],
  ["has-audiobooks-subscription", "bool", true],
  ["type", "string", "premium"],
  ["payments-initial-campaign", "string", "prepaid"],
  ["subscription-enddate", "date", ""],
  ["social-session-free-tier", "bool", false],
  ["can_use_superbird", "bool", true],
  ["jam-social-session", "string", "EXPANDED"],
  ["offline", "bool", true],
  ["audio-quality", "string", "1"],
  ["shuffle-algorithm", "string", "RANDOM"],
  ["is-thalia", "bool", true],
  ["shuffle", "bool", false],
  ["is-pigeon", "bool", true],
  ["nft-disabled", "string", "1"],
  ["libspotify", "bool", true],
  ["high-bitrate", "bool", true],
  ["unrestricted", "bool", true],
  ["catalogue", "string", "premium"],
  ["your-library-tags", "bool", true],
  ["ads", "bool", false],
  ["on-demand", "bool", true],
  ["name", "string", "Spotify Premium"],
  ["loudness-levels", "string", "1:-5.0,0.0,3.0:-2.0"],
  ["product-expiry", "date", ""],
  ["social-session", "bool", true],
  ["pick-and-shuffle", "bool", false],
  ["offline-backup", "string", "UNRESTRICTED"],
  ["financial-product", "string", "pr:premium,tc:0"],
  ["streaming-rules", "string", ""],
  ["mixing-tools", "string", "EDIT"],
  ["mobile", "bool", true],
  ["player-license", "string", "premium"],
  ["com.spotify.madprops.use.ucs.product.state", "bool", true],
  ["com.spotify.madprops.delivered.by.ucs", "bool", true],
];

function readVarint(buf, pos) {
  let value = 0;
  let multiplier = 1;
  for (;;) {
    if (pos >= buf.length) throw new Error("truncated varint");
    const byte = buf[pos++];
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) return { value, pos };
    multiplier *= 128;
  }
}

function writeVarint(value) {
  const out = [];
  while (value >= 0x80) {
    out.push((value % 0x80) | 0x80);
    value = Math.floor(value / 0x80);
  }
  out.push(value);
  return out;
}

function concat(parts) {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

function parseFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const key = readVarint(buf, pos);
    const no = Math.floor(key.value / 8);
    const wire = key.value % 8;
    pos = key.pos;
    let payloadStart = -1;
    if (wire === 0) pos = readVarint(buf, pos).pos;
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else if (wire === 2) {
      const len = readVarint(buf, pos);
      payloadStart = len.pos;
      pos = len.pos + len.value;
    } else {
      throw new Error("unsupported wire type " + wire);
    }
    if (pos > buf.length) throw new Error("truncated field " + no);
    fields.push({
      no,
      wire,
      raw: buf.subarray(start, pos),
      payload: wire === 2 ? buf.subarray(payloadStart, pos) : null,
    });
  }
  return fields;
}

function encodeLengthDelimited(no, payload) {
  return concat([
    new Uint8Array(writeVarint(no * 8 + 2)),
    new Uint8Array(writeVarint(payload.length)),
    payload,
  ]);
}

function encodeVarintField(no, value) {
  return new Uint8Array(writeVarint(no * 8).concat(writeVarint(value)));
}

function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      c = 0x10000 + ((c - 0xd800) << 10) + (str.charCodeAt(++i) - 0xdc00);
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

function utf8Decode(buf) {
  let out = "";
  let i = 0;
  while (i < buf.length) {
    const c = buf[i++];
    if (c < 0x80) out += String.fromCharCode(c);
    else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (buf[i++] & 63));
    else if (c < 0xf0) out += String.fromCharCode(((c & 15) << 12) | ((buf[i++] & 63) << 6) | (buf[i++] & 63));
    else {
      let cp = ((c & 7) << 18) | ((buf[i++] & 63) << 12) | ((buf[i++] & 63) << 6) | (buf[i++] & 63);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    }
  }
  return out;
}

function mapField(buf, no, fn) {
  const fields = parseFields(buf);
  const out = [];
  let hit = false;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.no === no && f.wire === 2) {
      hit = true;
      const next = fn(f.payload);
      if (next !== null) out.push(encodeLengthDelimited(no, next));
    } else {
      out.push(f.raw);
    }
  }
  return { bytes: concat(out), hit };
}

// AccountAttribute is a proto3 oneof: boolValue=2, longValue=3, stringValue=4.
// False booleans and empty strings must still emit their field tag explicitly.
function attrBool(value) {
  return encodeVarintField(2, value ? 1 : 0);
}

function attrString(value) {
  return encodeLengthDelimited(4, utf8Encode(value));
}

function decodeAttributes(payload) {
  const extra = [];
  const order = [];
  const byKey = Object.create(null);
  const fields = parseFields(payload);
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.no !== 1 || f.wire !== 2) {
      extra.push(f.raw);
      continue;
    }
    const kv = parseFields(f.payload);
    let key = null;
    let value = null;
    for (let j = 0; j < kv.length; j++) {
      if (kv[j].no === 1 && kv[j].wire === 2) key = utf8Decode(kv[j].payload);
      else if (kv[j].no === 2 && kv[j].wire === 2) value = kv[j].payload;
    }
    if (key === null) {
      extra.push(f.raw);
      continue;
    }
    if (byKey[key] === undefined) order.push(key);
    byKey[key] = value !== null ? value : new Uint8Array(0);
  }
  return { extra, order, byKey };
}

function attrStringValue(raw) {
  if (!raw || !raw.length) return null;
  const fields = parseFields(raw);
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].no === 4 && fields[i].wire === 2) return utf8Decode(fields[i].payload);
  }
  return null;
}

function isRealPremium(map) {
  const type = attrStringValue(map.byKey["type"]);
  const catalogue = attrStringValue(map.byKey["catalogue"]);
  return (
    type !== null &&
    catalogue !== null &&
    type.toLowerCase() === "premium" &&
    catalogue.toLowerCase() === "premium"
  );
}

function patchAttributes(payload) {
  const map = decodeAttributes(payload);
  if (isRealPremium(map)) return null;
  function set(key, rawValue) {
    if (map.byKey[key] === undefined) map.order.push(key);
    map.byKey[key] = rawValue;
  }

  const expireDate = new Date();
  expireDate.setMonth(expireDate.getMonth() + 1);
  const endDateStr = expireDate.toISOString().split(".")[0] + "Z";

  for (let i = 0; i < PREMIUM_ATTRIBUTES.length; i++) {
    const key = PREMIUM_ATTRIBUTES[i][0];
    const kind = PREMIUM_ATTRIBUTES[i][1];
    const rawValue =
      kind === "bool"
        ? attrBool(PREMIUM_ATTRIBUTES[i][2])
        : attrString(kind === "date" ? endDateStr : PREMIUM_ATTRIBUTES[i][2]);
    set(key, rawValue);
  }

  const out = map.extra.slice();
  for (let i = 0; i < map.order.length; i++) {
    const key = map.order[i];
    const entry = concat([
      encodeLengthDelimited(1, utf8Encode(key)),
      encodeLengthDelimited(2, map.byKey[key]),
    ]);
    out.push(encodeLengthDelimited(1, entry));
  }
  return concat(out);
}

function patchCustomize(payload) {
  let patched = false;
  let skippedRealPremium = false;
  const result = mapField(payload, 1, function (ucs) {
    const inner = mapField(ucs, 3, function (attributes) {
      const next = patchAttributes(attributes);
      if (next === null) {
        skippedRealPremium = true;
        return attributes;
      }
      patched = true;
      return next;
    });
    return inner.bytes;
  });
  return { bytes: result.bytes, patched, skippedRealPremium };
}

function patchBootstrap(payload) {
  let patched = false;
  let skippedRealPremium = false;
  const result = mapField(payload, 2, function (wrapper) {
    return mapField(wrapper, 1, function (success) {
      return mapField(success, 1, function (customize) {
        const inner = patchCustomize(customize);
        if (inner.skippedRealPremium) skippedRealPremium = true;
        if (inner.patched) patched = true;
        return inner.bytes;
      }).bytes;
    }).bytes;
  });
  return { bytes: result.bytes, patched, skippedRealPremium };
}

function toBytes(body) {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return null;
}

function main() {
  const resStatus = $response.status !== undefined ? $response.status : $response.statusCode;
  if (resStatus !== 200) {
    console.log("spotify-proto: status " + resStatus + ", pass-through");
    return $done({});
  }
  const url = String(($request && $request.url) || "");
  const method = String(($request && $request.method) || "").toUpperCase();
  const isQuanX = typeof $task !== "undefined";
  const binaryBody = toBytes(isQuanX ? $response.bodyBytes : $response.body);
  if (!binaryBody || !binaryBody.length) {
    console.log("spotify-proto: empty or non-binary body, pass-through");
    return $done({});
  }

  let result = null;
  let tag = "";
  if (method === "POST" && url.includes("bootstrap/v1/bootstrap")) {
    result = patchBootstrap(binaryBody);
    tag = "bootstrap";
  } else if (method === "POST" && url.includes("user-customization-service/v1/customize")) {
    result = patchCustomize(binaryBody);
    tag = "customize";
  } else {
    console.log("spotify-proto: unexpected request method/path, pass-through");
    return $done({});
  }

  if (result && result.skippedRealPremium) {
    console.log("spotify-proto: real premium account detected, pass-through");
    return $done({});
  }

  if (!result || !result.patched) {
    console.log("spotify-proto: " + tag + " missing accountAttributesSuccess, pass-through");
    return $done({});
  }

  console.log("spotify-proto: patched " + tag);
  const out = result.bytes;
  if (isQuanX) {
    $done({ bodyBytes: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) });
  } else {
    $done({ body: out });
  }
}

try {
  main();
} catch (e) {
  console.log("spotify-proto: error " + (e && e.message ? e.message : e) + ", pass-through");
  $done({});
}
