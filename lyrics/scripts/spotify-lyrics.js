/**
 * Spotify Lyrics Translation via Google Translate (zero-dependency, no API key required).
 * Replaces Baidu Translate and removes bundled protobuf-ts / md5 / Env libraries.
 *
 * Supports both Protobuf (default) and JSON responses on:
 *   https://<region>-spclient.spotify.com/color-lyrics/v2/track/<id>
 *   https://<region>-spclient.wg.spotify.com/color-lyrics/v2/track/<id>
 *   https://spclient.wg.spotify.com/color-lyrics/v2/track/<id>
 *
 * Privacy: ONLY deduplicated lyric text lines are sent to translate.googleapis.com via chunked
 * cookieless GET requests. Spotify headers, cookies, Authorization tokens, and track IDs are never forwarded.
 *
 * ColorLyricsResponse wire schema:
 *   ColorLyricsResponse  1: LyricsResponse
 *   LyricsResponse       2: LyricsLine (repeated)  8: showTranslation (bool)
 *                        9: Alternative (repeated) 10: language (string)
 *   LyricsLine           2: words (string)
 *   Alternative          1: language (string)      2: lines (repeated string)
 *
 * Unknown and sibling fields are copied verbatim. Any error, non-200 status, same-language
 * lyrics, existing official translation, or unchanged output passes through via $done({}).
 */

const DEFAULT_LANG = "zh-TW";
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
const MAX_BATCH_CHARS = 800;
const MAX_BATCH_LINES = 30;
const MAX_ENCODED_Q = 1800;

// ---------------------------------------------------------------------------------------------------
// Minimal protobuf wire-format helpers (wire types 0, 1, 2, 5).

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

// ---------------------------------------------------------------------------------------------------
// Lyrics protobuf helpers.

function decodeAlternativeLang(payload) {
  const fields = parseFields(payload);
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].no === 1 && fields[i].wire === 2) return utf8Decode(fields[i].payload);
  }
  return "";
}

function encodeAlternative(language, lines) {
  const parts = [encodeLengthDelimited(1, utf8Encode(language))];
  for (let i = 0; i < lines.length; i++) {
    parts.push(encodeLengthDelimited(2, utf8Encode(lines[i])));
  }
  return concat(parts);
}

function readLyricsLineWords(payload) {
  const fields = parseFields(payload);
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].no === 2 && fields[i].wire === 2) return utf8Decode(fields[i].payload);
  }
  return "";
}

function readLyricsInfo(colorLyricsBytes) {
  const top = parseFields(colorLyricsBytes);
  let lyricsPayload = null;
  for (let i = 0; i < top.length; i++) {
    if (top[i].no === 1 && top[i].wire === 2) {
      lyricsPayload = top[i].payload;
      break;
    }
  }
  if (!lyricsPayload) return null;

  const fields = parseFields(lyricsPayload);
  let language = "";
  const lines = [];
  const altLanguages = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.no === 10 && f.wire === 2) language = utf8Decode(f.payload);
    else if (f.no === 2 && f.wire === 2) lines.push(readLyricsLineWords(f.payload));
    else if (f.no === 9 && f.wire === 2) altLanguages.push(decodeAlternativeLang(f.payload));
  }
  return { language, lines, altLanguages };
}

function injectAlternativeProto(colorLyricsBytes, altLang, translatedLines) {
  const showTranslationField = encodeVarintField(8, 1);
  const newAltField = encodeLengthDelimited(9, encodeAlternative(altLang, translatedLines));
  const result = mapField(colorLyricsBytes, 1, function (lyricsPayload) {
    const fields = parseFields(lyricsPayload);
    const out = [];
    let inserted = false;
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (f.no === 8 && f.wire === 0) continue;
      if (f.no === 9 && f.wire === 2) {
        if (!inserted) {
          out.push(showTranslationField);
          out.push(newAltField);
          inserted = true;
        }
        const existingLang = decodeAlternativeLang(f.payload);
        if (existingLang.toLowerCase() !== altLang.toLowerCase()) {
          out.push(f.raw);
        }
      } else {
        out.push(f.raw);
      }
    }
    if (!inserted) {
      out.push(showTranslationField);
      out.push(newAltField);
    }
    return concat(out);
  });
  return result.hit ? result.bytes : null;
}

// ---------------------------------------------------------------------------------------------------
// Argument, language, header, and format helpers.

function headerValue(headers, name) {
  if (!headers) return "";
  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) return String(headers[keys[i]]);
  }
  return "";
}

function buildResponseHeaders(origHeaders, isJson) {
  const headers = Object.assign({}, origHeaders || {});
  const drop = {
    "content-length": true,
    "content-encoding": true,
    "transfer-encoding": true,
    etag: true,
    "cache-control": true,
  };
  let hasContentType = false;
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    const lower = keys[i].toLowerCase();
    if (drop[lower]) delete headers[keys[i]];
    else if (lower === "content-type") hasContentType = true;
  }
  headers["Cache-Control"] = "private, no-store";
  if (!hasContentType) {
    headers["Content-Type"] = isJson ? "application/json; charset=utf-8" : "application/x-protobuf";
  }
  return headers;
}

function resolveTargetLang() {
  let raw = "";
  if (typeof $argument === "object" && $argument && typeof $argument.lang === "string") {
    raw = $argument.lang.trim();
  } else if (typeof $argument === "string") {
    const match = /(?:^|&)lang="?([^"&]+)"?(?:&|$)/.exec($argument);
    if (match) raw = match[1].trim();
  }
  if (LANG_RE.test(raw)) return raw;
  return DEFAULT_LANG;
}

function baseLanguage(lang) {
  const lower = String(lang || "").toLowerCase();
  if (!lower) return "";
  if (lower === "z1") return "zh";
  return lower.split("-")[0];
}

function alternativeLanguageCode(targetLang) {
  if (/^zh-(?:tw|hk|mo|hant)$/i.test(targetLang)) return "z1";
  if (/^zh(?:-|$)/i.test(targetLang)) return "zh";
  return targetLang.toLowerCase();
}

function toBytes(body) {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return null;
}

function isJsonResponse(headers, rawBody) {
  const contentType = headerValue(headers, "content-type").toLowerCase();
  if (contentType.includes("json")) return true;
  if (typeof rawBody === "string") return true;
  const bytes = toBytes(rawBody);
  if (bytes) {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
      return b === 0x7b;
    }
  }
  return false;
}

function hasTargetAlternative(altLanguages, targetLang) {
  const targetBase = baseLanguage(targetLang);
  for (let i = 0; i < altLanguages.length; i++) {
    if (baseLanguage(altLanguages[i]) === targetBase) return true;
  }
  return false;
}

function collectUniqueLines(lines) {
  const seen = new Set();
  const unique = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = String(lines[i] || "").trim();
    if (!trimmed || trimmed === "♪" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

function buildBatches(lines) {
  const batches = [];
  let current = [];
  let chars = 0;
  let encodedChars = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineEncoded = encodeURIComponent(line).length;
    if (lineEncoded > MAX_ENCODED_Q) continue;
    const addedRaw = line.length + (current.length > 0 ? 1 : 0);
    const addedEncoded = lineEncoded + (current.length > 0 ? 3 : 0);
    if (
      current.length > 0 &&
      (current.length >= MAX_BATCH_LINES || chars + addedRaw > MAX_BATCH_CHARS || encodedChars + addedEncoded > MAX_ENCODED_Q)
    ) {
      batches.push(current);
      current = [];
      chars = 0;
      encodedChars = 0;
    }
    current.push(line);
    chars += current.length === 1 ? line.length : line.length + 1;
    encodedChars += current.length === 1 ? lineEncoded : lineEncoded + 3;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function parseGoogleResponse(bodyText, batch, transMap) {
  const data = JSON.parse(bodyText);
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error("unexpected Google Translate payload");
  }
  let joined = "";
  for (let i = 0; i < data[0].length; i++) {
    const seg = data[0][i];
    if (Array.isArray(seg) && typeof seg[0] === "string") joined += seg[0];
  }
  const split = joined.split(/\r?\n/);
  if (split.length === batch.length) {
    for (let i = 0; i < batch.length; i++) {
      const translated = split[i].trim();
      transMap.set(batch[i], translated || batch[i]);
    }
    return;
  }
  for (let i = 0; i < data[0].length; i++) {
    const seg = data[0][i];
    if (Array.isArray(seg) && typeof seg[0] === "string" && typeof seg[1] === "string") {
      const src = seg[1].trim();
      const dst = seg[0].trim();
      if (src && dst) transMap.set(src, dst);
    }
  }
}

function getGoogleTranslate(url) {
  const headers = {
    Accept: "application/json, text/plain, */*",
    Referer: "https://translate.google.com",
  };
  if (typeof $task !== "undefined" && typeof $task.fetch === "function") {
    return $task.fetch({ url, method: "GET", headers }).then(function (resp) {
      const status = resp && resp.statusCode !== undefined ? resp.statusCode : resp && resp.status;
      return { status, body: resp ? resp.body : "" };
    });
  }
  if (typeof $httpClient !== "undefined" && typeof $httpClient.get === "function") {
    return new Promise(function (resolve, reject) {
      $httpClient.get({ url, headers, "auto-cookie": false }, function (err, resp, data) {
        if (err) return reject(err);
        const status = resp && resp.status !== undefined ? resp.status : resp && resp.statusCode;
        resolve({ status, body: data });
      });
    });
  }
  return Promise.reject(new Error("no supported HTTP client available"));
}

async function translateLines(uniqueLines, targetLang) {
  const baseUrl =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" +
    encodeURIComponent(targetLang) +
    "&dt=t&ie=UTF-8&oe=UTF-8&q=";
  const batches = buildBatches(uniqueLines);
  const transMap = new Map();
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const url = baseUrl + encodeURIComponent(batch.join("\n"));
    const resp = await getGoogleTranslate(url);
    if (resp.status !== 200) {
      throw new Error("Google Translate HTTP " + resp.status);
    }
    parseGoogleResponse(String(resp.body || ""), batch, transMap);
  }
  return transMap;
}

function finishBinary(headers, bytes, isQuanX) {
  if (isQuanX) {
    $done({
      headers,
      bodyBytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  } else {
    $done({ headers, body: bytes });
  }
}

async function main() {
  const status = $response.status !== undefined ? $response.status : $response.statusCode;
  if (status !== 200) {
    console.log("spotify-lyrics: status " + status + ", pass-through");
    return $done({});
  }

  const isQuanX = typeof $task !== "undefined";
  const rawBody = isQuanX ? $response.bodyBytes : $response.body;
  const targetLang = resolveTargetLang();
  const altLang = alternativeLanguageCode(targetLang);

  if (isJsonResponse($response.headers, rawBody)) {
    let text = "";
    const bodyIsString = typeof rawBody === "string";
    if (bodyIsString) text = rawBody;
    else {
      const rawBytes = toBytes(rawBody);
      if (!rawBytes || !rawBytes.length) return $done({});
      text = utf8Decode(rawBytes);
    }
    if (!text) return $done({});

    const obj = JSON.parse(text);
    const lyrics = obj && obj.lyrics;
    if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) {
      console.log("spotify-lyrics: missing lyrics lines, pass-through");
      return $done({});
    }
    if (lyrics.language && baseLanguage(lyrics.language) === baseLanguage(targetLang)) {
      console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
      return $done({});
    }
    const existing = Array.isArray(lyrics.alternatives) ? lyrics.alternatives : [];
    const existingLangs = existing.map(function (alt) {
      return alt && alt.language ? String(alt.language) : "";
    });
    if (hasTargetAlternative(existingLangs, targetLang)) {
      console.log("spotify-lyrics: official target translation already present, pass-through");
      return $done({});
    }

    const originalLines = lyrics.lines.map(function (line) {
      return line && typeof line.words === "string" ? line.words : "";
    });
    const unique = collectUniqueLines(originalLines);
    if (unique.length === 0 || buildBatches(unique).length === 0) return $done({});

    const transMap = await translateLines(unique, targetLang);
    const translatedLines = originalLines.map(function (w) {
      const key = w.trim();
      return transMap.has(key) ? transMap.get(key) : w;
    });
    const changed = translatedLines.some(function (t, i) {
      return t !== originalLines[i];
    });
    if (!changed) {
      console.log("spotify-lyrics: translation unchanged, pass-through");
      return $done({});
    }

    const kept = existing.filter(function (alt) {
      return !alt || String(alt.language || "").toLowerCase() !== altLang.toLowerCase();
    });
    lyrics.alternatives = [{ language: altLang, lines: translatedLines }].concat(kept);
    lyrics.showTranslation = true;

    const outHeaders = buildResponseHeaders($response.headers, true);
    console.log("spotify-lyrics: translated JSON lyrics (" + (lyrics.language || "auto") + " -> " + targetLang + ")");
    const outText = JSON.stringify(obj);
    if (bodyIsString) return $done({ headers: outHeaders, body: outText });
    return finishBinary(outHeaders, utf8Encode(outText), isQuanX);
  }

  const binaryBody = toBytes(rawBody);
  if (!binaryBody || !binaryBody.length) {
    console.log("spotify-lyrics: empty body, pass-through");
    return $done({});
  }

  const info = readLyricsInfo(binaryBody);
  if (!info || info.lines.length === 0) {
    console.log("spotify-lyrics: missing lyrics lines, pass-through");
    return $done({});
  }
  if (info.language && baseLanguage(info.language) === baseLanguage(targetLang)) {
    console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
    return $done({});
  }
  if (hasTargetAlternative(info.altLanguages, targetLang)) {
    console.log("spotify-lyrics: official target translation already present, pass-through");
    return $done({});
  }

  const unique = collectUniqueLines(info.lines);
  if (unique.length === 0 || buildBatches(unique).length === 0) return $done({});

  const transMap = await translateLines(unique, targetLang);
  const translatedLines = info.lines.map(function (w) {
    const key = w.trim();
    return transMap.has(key) ? transMap.get(key) : w;
  });
  const changed = translatedLines.some(function (t, i) {
    return t !== info.lines[i];
  });
  if (!changed) {
    console.log("spotify-lyrics: translation unchanged, pass-through");
    return $done({});
  }

  const outBytes = injectAlternativeProto(binaryBody, altLang, translatedLines);
  if (!outBytes) {
    console.log("spotify-lyrics: failed to locate lyrics field, pass-through");
    return $done({});
  }
  const outHeaders = buildResponseHeaders($response.headers, false);
  console.log("spotify-lyrics: translated protobuf lyrics (" + (info.language || "auto") + " -> " + targetLang + ")");
  finishBinary(outHeaders, outBytes, isQuanX);
}

main().catch(function (e) {
  console.log("spotify-lyrics: error " + (e && e.message ? e.message : e) + ", pass-through");
  $done({});
});
