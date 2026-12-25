/**
 * Spotify Lyrics Translation via Google Translate (zero-dependency, no API key required).
 * Replaces Baidu Translate and removes bundled protobuf-ts / md5 / Env libraries.
 *
 * Features:
 * - Default mode=bilingual embeds "original\ntranslated" directly in LyricsLine.words
 *   (downgrading SYLLABLE_SYNCED -> LINE_SYNCED and dropping syllables on rewritten lines)
 *   so Traditional Chinese works reliably on Spotify iOS 9.2.x even without an official
 *   translation button. Optional mode=native injects BCP-47 tags into alternatives (field 9)
 *   and translation_languages (field 19).
 * - Multi-endpoint Google Translate fallback chain (dict-chrome-ex -> android-at -> ios-it -> gtx)
 *   with parallel batching and a 4.5s hard time budget so slow responses always pass through
 *   untouched before Spotify iOS times out.
 * - Returns body-only via $done({ body }) / $done({ bodyBytes }) without mutating HTTP/2
 *   response headers (matching working Shadowrocket/Surge/Loon/Stash protobuf scripts).
 * - Supports both Protobuf (default) and JSON responses on:
 *     https://<region>-spclient.spotify.com/color-lyrics/v2/(download/)track/<id>
 *     https://<region>-spclient.wg.spotify.com/color-lyrics/v2/(download/)track/<id>
 *     https://spclient.wg.spotify.com/color-lyrics/v2/(download/)track/<id>
 *
 * Privacy: ONLY deduplicated lyric text lines are sent to Google Translate without cookies.
 * Spotify headers, cookies, Authorization tokens, and track IDs are never forwarded.
 *
 * ColorLyricsResponse wire schema:
 *   ColorLyricsResponse  1: LyricsResponse
 *   LyricsResponse       1: sync_type (enum)       2: LyricsLine (repeated)
 *                        8: showTranslation (bool) 9: Alternative (repeated)
 *                        10: language (string)     19: translation_languages (repeated string)
 *   LyricsLine           1: start_time_ms          2: words (string)
 *                        3: syllables (repeated)
 *   Alternative          1: language (string)      2: lines (repeated string)
 *                        3: is_rtl_language (bool)
 *
 * Unknown and sibling fields are copied verbatim. Any error, timeout, non-200 status,
 * same-language lyrics, existing exact target-language/script translation, or unchanged
 * output passes through via $done({}).
 */

const DEFAULT_LANG = "zh-TW";
const DEFAULT_MODE = "bilingual";
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4}){0,2}$/;
const MAX_BATCH_CHARS = 2400;
const MAX_BATCH_LINES = 50;
const MAX_ENCODED_Q = 4200;
const MAX_TOTAL_MS = 4500;
const MAX_REQ_MS = 2500;
const MIN_REMAINING_MS = 300;

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ANDROID_TRANSLATE_UA =
  "AndroidTranslate/5.3.0.RC02.130475354-53000263 5.1 phone TRANSLATE_OPM5_TEST_1";
const IOS_TRANSLATE_UA = "GoogleTranslate/6.29.59279 (iPhone; iOS 15.4; en; iPhone14,2)";
const SAFARI_IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const PROVIDERS = [
  {
    name: "dict-chrome-ex",
    method: "GET",
    buildUrl: function (tl, batch) {
      return (
        "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=" +
        encodeURIComponent(tl) +
        batch
          .map(function (line) {
            return "&q=" + encodeURIComponent(line);
          })
          .join("")
      );
    },
    headers: {
      Accept: "application/json, text/plain, */*",
      "User-Agent": CHROME_UA,
    },
  },
  {
    name: "android-at",
    method: "POST",
    buildUrl: function (tl) {
      return (
        "https://translate.googleapis.com/translate_a/single?client=at&sl=auto&tl=" +
        encodeURIComponent(tl) +
        "&dt=t&dj=1&ie=UTF-8&oe=UTF-8"
      );
    },
    buildBody: function (batch) {
      return "q=" + encodeURIComponent(batch.join("\n"));
    },
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "User-Agent": ANDROID_TRANSLATE_UA,
    },
  },
  {
    name: "ios-it",
    method: "GET",
    buildUrl: function (tl, batch) {
      return (
        "https://translate.google.com/translate_a/single?client=it&sl=auto&tl=" +
        encodeURIComponent(tl) +
        "&dt=t&dj=1&ie=UTF-8&oe=UTF-8&q=" +
        encodeURIComponent(batch.join("\n"))
      );
    },
    headers: {
      Accept: "*/*",
      "User-Agent": IOS_TRANSLATE_UA,
    },
  },
  {
    name: "gtx",
    method: "GET",
    buildUrl: function (tl, batch) {
      return (
        "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" +
        encodeURIComponent(tl) +
        "&dt=t&ie=UTF-8&oe=UTF-8&q=" +
        encodeURIComponent(batch.join("\n"))
      );
    },
    headers: {
      Accept: "application/json, text/plain, */*",
      Referer: "https://translate.google.com",
      "User-Agent": SAFARI_IOS_UA,
    },
  },
];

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

function encodeAlternative(language, lines, isRtl) {
  const parts = [encodeLengthDelimited(1, utf8Encode(language))];
  for (let i = 0; i < lines.length; i++) {
    parts.push(encodeLengthDelimited(2, utf8Encode(lines[i])));
  }
  if (isRtl) parts.push(encodeVarintField(3, 1));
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
  const officialLanguages = [];
  const fieldNoSeen = new Set();
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    fieldNoSeen.add(f.no);
    if (f.no === 10 && f.wire === 2) language = utf8Decode(f.payload);
    else if (f.no === 2 && f.wire === 2) lines.push(readLyricsLineWords(f.payload));
    else if (f.no === 9 && f.wire === 2) altLanguages.push(decodeAlternativeLang(f.payload));
    else if (f.no === 19 && f.wire === 2) officialLanguages.push(utf8Decode(f.payload));
  }
  return {
    language,
    lines,
    altLanguages,
    officialLanguages,
    fieldNos: Array.from(fieldNoSeen),
  };
}

function injectAlternativeProto(colorLyricsBytes, spotifyLang, translatedLines) {
  const showTranslationField = encodeVarintField(8, 1);
  const newAltField = encodeLengthDelimited(
    9,
    encodeAlternative(spotifyLang, translatedLines, isRtlLanguage(spotifyLang)),
  );
  const newOfficialField = encodeLengthDelimited(19, utf8Encode(spotifyLang));
  const spotifyLangLower = spotifyLang.toLowerCase();
  const result = mapField(colorLyricsBytes, 1, function (lyricsPayload) {
    const fields = parseFields(lyricsPayload);
    const out = [];
    let insertedAlt = false;
    let insertedOfficial = false;
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (f.no === 8 && f.wire === 0) continue;
      if (f.no === 9 && f.wire === 2) {
        if (!insertedAlt) {
          out.push(showTranslationField);
          out.push(newAltField);
          insertedAlt = true;
        }
        const existingLang = decodeAlternativeLang(f.payload);
        if (existingLang.toLowerCase() !== spotifyLangLower) {
          out.push(f.raw);
        }
      } else if (f.no === 19 && f.wire === 2) {
        if (!insertedOfficial) {
          out.push(newOfficialField);
          insertedOfficial = true;
        }
        const existingOfficial = utf8Decode(f.payload);
        if (existingOfficial.toLowerCase() !== spotifyLangLower) {
          out.push(f.raw);
        }
      } else {
        out.push(f.raw);
      }
    }
    if (!insertedAlt) {
      out.push(showTranslationField);
      out.push(newAltField);
    }
    if (!insertedOfficial) {
      out.push(newOfficialField);
    }
    return concat(out);
  });
  return result.hit ? result.bytes : null;
}

function injectBilingualProto(colorLyricsBytes, originalLines, translatedLines) {
  const result = mapField(colorLyricsBytes, 1, function (lyricsPayload) {
    const fields = parseFields(lyricsPayload);
    let isSyllableSynced = false;
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (f.no === 1 && f.wire === 0) {
        const key = readVarint(f.raw, 0);
        if (readVarint(f.raw, key.pos).value === 2) isSyllableSynced = true;
        break;
      }
    }

    const out = [];
    let lineIdx = 0;
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (f.no === 1 && f.wire === 0 && isSyllableSynced) {
        out.push(encodeVarintField(1, 1));
      } else if (f.no === 2 && f.wire === 2) {
        const orig = originalLines[lineIdx] || "";
        const trans = translatedLines[lineIdx] || "";
        lineIdx++;
        const trimmedOrig = orig.trim();
        const shouldAppend = Boolean(trimmedOrig && trimmedOrig !== "♪" && trans && trans !== orig);
        if (!shouldAppend && !isSyllableSynced) {
          out.push(f.raw);
        } else {
          const sub = parseFields(f.payload);
          const lineOut = [];
          for (let j = 0; j < sub.length; j++) {
            const sf = sub[j];
            if (sf.no === 3) continue;
            if (sf.no === 2 && sf.wire === 2 && shouldAppend) {
              lineOut.push(encodeLengthDelimited(2, utf8Encode(orig + "\n" + trans)));
            } else {
              lineOut.push(sf.raw);
            }
          }
          out.push(encodeLengthDelimited(2, concat(lineOut)));
        }
      } else {
        out.push(f.raw);
      }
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

function resolveMode() {
  let raw = "";
  if (typeof $argument === "object" && $argument && typeof $argument.mode === "string") {
    raw = $argument.mode.trim();
  } else if (typeof $argument === "string") {
    const match = /(?:^|&)mode="?([^"&]+)"?(?:&|$)/.exec($argument);
    if (match) raw = match[1].trim();
  }
  const lower = raw.toLowerCase();
  if (lower === "bilingual" || lower === "native") return lower;
  return DEFAULT_MODE;
}

function baseLanguage(lang) {
  const lower = String(lang || "").toLowerCase();
  if (!lower) return "";
  if (lower === "z1") return "zh";
  return lower.split("-")[0];
}

function canonicalLang(lang) {
  const lower = String(lang || "").toLowerCase().trim();
  if (!lower) return "";
  if (lower === "z1" || /^zh-(?:tw|hk|mo|hant)(?:-|$)/.test(lower)) return "zh-hant";
  if (/^zh(?:-|$)/.test(lower)) return "zh-hans";
  return lower.split("-")[0];
}

function spotifyLanguageCode(targetLang) {
  const raw = String(targetLang || "").trim();
  if (/^z1$/i.test(raw) || /^zh-(?:tw|hk|mo|hant)(?:-|$)/i.test(raw)) return "zh-Hant";
  if (/^zh(?:-|$)/i.test(raw)) return "zh-Hans";
  return raw
    .split("-")
    .map(function (part, idx) {
      if (idx === 0) return part.toLowerCase();
      if (part.length === 4) return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      if (part.length === 2) return part.toUpperCase();
      return part.toLowerCase();
    })
    .join("-");
}

function googleLanguageCode(targetLang) {
  const raw = String(targetLang || "").trim();
  if (/^z1$/i.test(raw) || /^zh-(?:tw|hk|mo|hant)(?:-|$)/i.test(raw)) return "zh-TW";
  if (/^zh(?:-|$)/i.test(raw)) return "zh-CN";
  return raw;
}

function isRtlLanguage(lang) {
  return /^(?:ar|he|iw|fa|ur)(?:-|$)/i.test(String(lang || "").trim());
}

function hasExactTargetLanguage(languages, targetLang) {
  const targetCanonical = canonicalLang(targetLang);
  if (!targetCanonical) return false;
  for (let i = 0; i < languages.length; i++) {
    if (canonicalLang(languages[i]) === targetCanonical) return true;
  }
  return false;
}

function prependUniqueLang(list, code) {
  const codeLower = code.toLowerCase();
  const kept = list.filter(function (item) {
    return String(item).toLowerCase() !== codeLower;
  });
  return [code].concat(kept);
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

function mapJoinedOrPairs(joined, pairs, batch, transMap) {
  let added = 0;
  const split = joined.split(/\r?\n/);
  if (split.length === batch.length) {
    for (let i = 0; i < batch.length; i++) {
      const translated = split[i].trim();
      transMap.set(batch[i], translated || batch[i]);
      added++;
    }
    return added;
  }
  for (let i = 0; i < pairs.length; i++) {
    const src = pairs[i][0].trim();
    const dst = pairs[i][1].trim();
    if (src && dst) {
      transMap.set(src, dst);
      added++;
    }
  }
  return added;
}

function parseGooglePayload(bodyText, batch, transMap) {
  if (/^\s*</.test(bodyText)) {
    throw new Error("HTML response");
  }
  const data = JSON.parse(bodyText);
  if (data && !Array.isArray(data) && Array.isArray(data.sentences)) {
    let joined = "";
    const pairs = [];
    for (let i = 0; i < data.sentences.length; i++) {
      const s = data.sentences[i];
      if (!s) continue;
      if (typeof s.trans === "string") joined += s.trans;
      if (typeof s.orig === "string" && typeof s.trans === "string") {
        pairs.push([s.orig, s.trans]);
      }
    }
    const added = mapJoinedOrPairs(joined, pairs, batch, transMap);
    if (added === 0) throw new Error("no translated lines matched");
    return;
  }

  if (Array.isArray(data) && data.length > 0) {
    // dict-chrome-ex: ["text", ...] or [["text", "lang"], ...]
    const isFlatList = data.every(function (item) {
      return typeof item === "string" || (Array.isArray(item) && typeof item[0] === "string");
    });
    if (isFlatList && data.length === batch.length) {
      for (let i = 0; i < batch.length; i++) {
        const item = data[i];
        const itemText = String(typeof item === "string" ? item : item[0]).trim();
        if (!itemText) throw new Error("empty translation item");
        transMap.set(batch[i], itemText);
      }
      return;
    }
    if (typeof data[0] === "string") {
      const joined = data
        .filter(function (x) {
          return typeof x === "string";
        })
        .join("\n");
      const added = mapJoinedOrPairs(joined, [], batch, transMap);
      if (added === 0) throw new Error("no translated lines matched");
      return;
    }
    if (Array.isArray(data[0]) && typeof data[0][0] === "string") {
      const joined =
        data.length === 1
          ? data[0][0]
          : data
              .map(function (item) {
                return Array.isArray(item) && typeof item[0] === "string" ? item[0] : "";
              })
              .join("\n");
      const added = mapJoinedOrPairs(joined, [], batch, transMap);
      if (added === 0) throw new Error("no translated lines matched");
      return;
    }
    // gtx nested segments: [[[translated, orig, ...], ...], ...]
    if (Array.isArray(data[0]) && (data[0].length === 0 || Array.isArray(data[0][0]))) {
      let joined = "";
      const pairs = [];
      for (let i = 0; i < data[0].length; i++) {
        const seg = data[0][i];
        if (!Array.isArray(seg)) continue;
        if (typeof seg[0] === "string") joined += seg[0];
        if (typeof seg[1] === "string" && typeof seg[0] === "string") {
          pairs.push([seg[1], seg[0]]);
        }
      }
      const added = mapJoinedOrPairs(joined, pairs, batch, transMap);
      if (added === 0) throw new Error("no translated lines matched");
      return;
    }
  }

  throw new Error("unexpected Google Translate payload");
}

function withTimeout(promise, ms, label) {
  if (typeof setTimeout !== "function") return promise;
  return new Promise(function (resolve, reject) {
    let settled = false;
    const timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      reject(new Error(label));
    }, Math.max(1, ms));
    promise.then(
      function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function sendHttpRequest(method, url, headers, body, timeoutMs) {
  if (typeof $task !== "undefined" && typeof $task.fetch === "function") {
    const req = { url, method, headers };
    if (body !== undefined) req.body = body;
    return withTimeout(
      $task.fetch(req).then(function (resp) {
        const status = resp && resp.statusCode !== undefined ? resp.statusCode : resp && resp.status;
        return { status, body: resp ? resp.body : "" };
      }),
      timeoutMs,
      "request timeout",
    );
  }
  if (typeof $httpClient !== "undefined") {
    const isLoon = typeof $loon !== "undefined";
    const opts = {
      url,
      headers,
      "auto-cookie": false,
      timeout: isLoon ? timeoutMs : Math.max(1, Math.ceil(timeoutMs / 1000)),
    };
    if (method === "POST" && typeof $httpClient.post === "function") {
      opts.body = body;
      return withTimeout(
        new Promise(function (resolve, reject) {
          $httpClient.post(opts, function (err, resp, data) {
            if (err) return reject(err);
            const status = resp && resp.status !== undefined ? resp.status : resp && resp.statusCode;
            resolve({ status, body: data });
          });
        }),
        timeoutMs,
        "request timeout",
      );
    }
    if (method === "GET" && typeof $httpClient.get === "function") {
      return withTimeout(
        new Promise(function (resolve, reject) {
          $httpClient.get(opts, function (err, resp, data) {
            if (err) return reject(err);
            const status = resp && resp.status !== undefined ? resp.status : resp && resp.statusCode;
            resolve({ status, body: data });
          });
        }),
        timeoutMs,
        "request timeout",
      );
    }
  }
  return Promise.reject(new Error("no supported HTTP client available"));
}

async function translateBatch(batch, startIndex, googleLang, deadline) {
  const failures = [];
  for (let offset = 0; offset < PROVIDERS.length; offset++) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_REMAINING_MS) {
      failures.push("budget exceeded");
      break;
    }
    const idx = (startIndex + offset) % PROVIDERS.length;
    const provider = PROVIDERS[idx];
    const reqTimeoutMs = Math.min(MAX_REQ_MS, remaining);
    const url = provider.buildUrl(googleLang, batch);
    const body = provider.buildBody ? provider.buildBody(batch) : undefined;
    try {
      const resp = await sendHttpRequest(provider.method, url, provider.headers, body, reqTimeoutMs);
      if (resp.status !== 200) {
        failures.push(provider.name + ": HTTP " + resp.status);
        continue;
      }
      const batchMap = new Map();
      parseGooglePayload(String(resp.body || ""), batch, batchMap);
      return { batchMap, providerIdx: idx, providerName: provider.name };
    } catch (e) {
      failures.push(provider.name + ": " + (e && e.message ? e.message : e));
    }
  }
  throw new Error("all providers failed: " + failures.join("; "));
}

async function translateLines(uniqueLines, googleLang, deadline) {
  const batches = buildBatches(uniqueLines);
  const transMap = new Map();

  const first = await translateBatch(batches[0], 0, googleLang, deadline);
  first.batchMap.forEach(function (v, k) {
    transMap.set(k, v);
  });
  let lastProvider = first.providerName;

  if (batches.length > 1) {
    const rest = await Promise.all(
      batches.slice(1).map(function (batch) {
        return translateBatch(batch, first.providerIdx, googleLang, deadline);
      }),
    );
    for (let i = 0; i < rest.length; i++) {
      rest[i].batchMap.forEach(function (v, k) {
        transMap.set(k, v);
      });
      lastProvider = rest[i].providerName;
    }
  }

  return { transMap, providerName: lastProvider, batchCount: batches.length };
}

function finishBinary(bytes, isQuanX) {
  if (isQuanX) {
    $done({
      bodyBytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  } else {
    $done({ body: bytes });
  }
}

function formatSummary(format, lang, lineCount, alts, official, fieldNos, targetLang, spotifyLang, googleLang, mode) {
  let msg =
    "spotify-lyrics: format=" +
    format +
    " mode=" +
    mode +
    " lang=" +
    (lang || "none") +
    " lines=" +
    lineCount +
    " alts=[" +
    alts.join(",") +
    "] official=[" +
    official.join(",") +
    "]";
  if (fieldNos) msg += " fields=[" + fieldNos.join(",") + "]";
  return msg + " target=" + targetLang + " (" + spotifyLang + "/" + googleLang + ")";
}

async function main() {
  const deadline = Date.now() + MAX_TOTAL_MS;
  const status = $response.status !== undefined ? $response.status : $response.statusCode;
  if (status !== 200) {
    console.log("spotify-lyrics: status " + status + ", pass-through");
    return $done({});
  }

  const isQuanX = typeof $task !== "undefined";
  const rawBody = isQuanX ? $response.bodyBytes : $response.body;
  const targetLang = resolveTargetLang();
  const mode = resolveMode();
  const spotifyLang = spotifyLanguageCode(targetLang);
  const googleLang = googleLanguageCode(targetLang);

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

    const existing = Array.isArray(lyrics.alternatives) ? lyrics.alternatives : [];
    const existingLangs = existing.map(function (alt) {
      return alt && alt.language ? String(alt.language) : "";
    });
    const officialLangsRaw = Array.isArray(lyrics.translationLanguages)
      ? lyrics.translationLanguages
      : Array.isArray(lyrics.translation_languages)
        ? lyrics.translation_languages
        : [];
    const officialLangs = officialLangsRaw.map(String);

    console.log(
      formatSummary(
        "json",
        lyrics.language,
        lyrics.lines.length,
        existingLangs,
        officialLangs,
        null,
        targetLang,
        spotifyLang,
        googleLang,
        mode,
      ),
    );

    if (lyrics.language && baseLanguage(lyrics.language) === baseLanguage(targetLang)) {
      console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
      return $done({});
    }
    if (hasExactTargetLanguage(existingLangs, targetLang)) {
      console.log("spotify-lyrics: official target alternative already present, pass-through");
      return $done({});
    }
    if (hasExactTargetLanguage(officialLangs, targetLang)) {
      console.log("spotify-lyrics: official translation for " + spotifyLang + " already available in Spotify menu, pass-through");
      return $done({});
    }

    const originalLines = lyrics.lines.map(function (line) {
      return line && typeof line.words === "string" ? line.words : "";
    });
    const unique = collectUniqueLines(originalLines);
    if (unique.length === 0 || buildBatches(unique).length === 0) return $done({});

    const translated = await translateLines(unique, googleLang, deadline);
    const translatedLines = originalLines.map(function (w) {
      const key = w.trim();
      return translated.transMap.has(key) ? translated.transMap.get(key) : w;
    });
    const changed = translatedLines.some(function (t, i) {
      return t !== originalLines[i];
    });
    if (!changed) {
      console.log("spotify-lyrics: translation unchanged, pass-through");
      return $done({});
    }

    if (mode === "bilingual") {
      const wasSyllableSynced = lyrics.syncType === "SYLLABLE_SYNCED";
      if (wasSyllableSynced) lyrics.syncType = "LINE_SYNCED";
      for (let i = 0; i < lyrics.lines.length; i++) {
        const lineObj = lyrics.lines[i];
        if (!lineObj) continue;
        const orig = originalLines[i];
        const trans = translatedLines[i];
        const trimmedOrig = orig.trim();
        const shouldAppend = Boolean(trimmedOrig && trimmedOrig !== "♪" && trans && trans !== orig);
        if (shouldAppend) lineObj.words = orig + "\n" + trans;
        if ((shouldAppend || wasSyllableSynced) && Array.isArray(lineObj.syllables)) {
          lineObj.syllables = [];
        }
      }
    } else {
      const kept = existing.filter(function (alt) {
        return !alt || String(alt.language || "").toLowerCase() !== spotifyLang.toLowerCase();
      });
      const newAlt = { language: spotifyLang, lines: translatedLines };
      if (isRtlLanguage(spotifyLang)) newAlt.isRtlLanguage = true;
      lyrics.alternatives = [newAlt].concat(kept);
      if (Array.isArray(lyrics.translation_languages) && !Array.isArray(lyrics.translationLanguages)) {
        lyrics.translation_languages = prependUniqueLang(lyrics.translation_languages, spotifyLang);
      } else {
        lyrics.translationLanguages = prependUniqueLang(
          Array.isArray(lyrics.translationLanguages) ? lyrics.translationLanguages : [],
          spotifyLang,
        );
      }
      lyrics.showTranslation = true;
    }

    console.log(
      "spotify-lyrics: translated json lyrics (" +
        mode +
        ") via " +
        translated.providerName +
        " (" +
        translated.batchCount +
        " batch(es), " +
        (lyrics.language || "auto") +
        " -> " +
        spotifyLang +
        ")",
    );
    const outText = JSON.stringify(obj);
    if (bodyIsString) return $done({ body: outText });
    return finishBinary(utf8Encode(outText), isQuanX);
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

  console.log(
    formatSummary(
      "proto",
      info.language,
      info.lines.length,
      info.altLanguages,
      info.officialLanguages,
      info.fieldNos,
      targetLang,
      spotifyLang,
      googleLang,
      mode,
    ),
  );

  if (info.language && baseLanguage(info.language) === baseLanguage(targetLang)) {
    console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
    return $done({});
  }
  if (hasExactTargetLanguage(info.altLanguages, targetLang)) {
    console.log("spotify-lyrics: official target alternative already present, pass-through");
    return $done({});
  }
  if (hasExactTargetLanguage(info.officialLanguages, targetLang)) {
    console.log("spotify-lyrics: official translation for " + spotifyLang + " already available in Spotify menu, pass-through");
    return $done({});
  }

  const unique = collectUniqueLines(info.lines);
  if (unique.length === 0 || buildBatches(unique).length === 0) return $done({});

  const translated = await translateLines(unique, googleLang, deadline);
  const translatedLines = info.lines.map(function (w) {
    const key = w.trim();
    return translated.transMap.has(key) ? translated.transMap.get(key) : w;
  });
  const changed = translatedLines.some(function (t, i) {
    return t !== info.lines[i];
  });
  if (!changed) {
    console.log("spotify-lyrics: translation unchanged, pass-through");
    return $done({});
  }

  const outBytes =
    mode === "bilingual"
      ? injectBilingualProto(binaryBody, info.lines, translatedLines)
      : injectAlternativeProto(binaryBody, spotifyLang, translatedLines);
  if (!outBytes) {
    console.log("spotify-lyrics: failed to locate lyrics field, pass-through");
    return $done({});
  }
  console.log(
    "spotify-lyrics: translated proto lyrics (" +
      mode +
      ") via " +
      translated.providerName +
      " (" +
      translated.batchCount +
      " batch(es), " +
      (info.language || "auto") +
      " -> " +
      spotifyLang +
      ")",
  );
  finishBinary(outBytes, isQuanX);
}

main().catch(function (e) {
  console.log("spotify-lyrics: error " + (e && e.message ? e.message : e) + ", pass-through");
  $done({});
});
