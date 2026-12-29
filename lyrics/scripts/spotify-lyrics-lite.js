/**
 * Auto-generated from lyrics/src/{core,entry-lite}.js by node lyrics/tools/build-lyrics.mjs
 * (unminified JS for auditability). Do not edit directly. Source SHA-256: bd7696ddd653fcbdab5f75a2c3622b7a2231800400d754cfd7a9577496fce85b
 *
 * Spotify Lyrics Translation Lite — Google Translate only (zero-dependency, unminified).
 * Lightweight variant of spotify-lyrics.js for older devices (3GB/4GB RAM) or users who do not need
 * AI API providers: omits all AI provider code, cooldown tracking, and latency telemetry while
 * sharing the exact same protobuf/JSON rewriting, official alternative reuse, 4-endpoint Google
 * Translate fallback, vocalization filtering, line-boundary reconstruction, and 7-day caching.
 *
 * Shares the same $argument names (lang, mode, showModel, cache, clearCache), $prefs keys
 * (spotify_lyrics_*), and local cache keys (spotify_lyrics_cache_v1 / spotify_lyrics_provider_v1)
 * with spotify-lyrics.js. Enable ONLY one of lyrics or lyrics-lite.
 *
 * Privacy: ONLY deduplicated lyric text lines are sent to Google Translate without cookies.
 * Spotify headers, cookies, Authorization tokens, and track IDs are never forwarded or cached.
 */

// Shared zero-dependency core for spotify-lyrics.js and spotify-lyrics-lite.js.
// Edit lyrics/src/*, then run "npm run build" from the repository root to regenerate both scripts.

const DEFAULT_LANG = "zh-TW";
const DEFAULT_MODE = "bilingual";
const DEFAULT_SHOW_MODEL = false;
const DEFAULT_CACHE = true;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4}){0,2}$/;
// Google Translate budget (shared by lyrics-lite and full lyrics when no AI provider is active).
// Raised from 3.2s/1.8s: on slow proxy paths (e.g. XHTTP+mux) and older iPads a cold Google request
// could exceed 1.8s or the total 3.2s, causing occasional pass-through. 7s/3.5s still leaves margin
// under the lyrics-lite module timeout of 10s (and full lyrics timeout 18s), while the 450ms hedge
// keeps the healthy path fast and cache hits unaffected.
const MAX_TOTAL_MS = 7000;
const MAX_REQ_MS = 3500;
const HEDGE_DELAY_MS = 450;
const MIN_REMAINING_MS = 250;
const MAX_PARALLEL_BATCHES = 4;
const PROVIDER_STORE_KEY = "spotify_lyrics_provider_v1";
const PROVIDER_COOLDOWN_MS = 5 * 60 * 1000;
// Bump SCRIPT_VERSION on every behavior change: stored AI cooldowns from an older script (or from a
// different provider/model configuration) are ignored automatically, so updating the module never
// leaves the user stuck on a stale cooldown unless they explicitly want to keep it.
const SCRIPT_VERSION = "2026-12-29.1";
const CACHE_STORE_KEY = "spotify_lyrics_cache_v1";
const CLEAR_CACHE_STORE_KEY = "spotify_lyrics_clear_cache";
const CLEAR_CACHE_STATE_KEY = "spotify_lyrics_clear_cache_state_v1";
const CACHE_MAX_ENTRIES = 48;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_BATCH_LIMITS = { maxBatchChars: 1200, maxBatchLines: 30, maxEncodedQ: 1800 };

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ANDROID_TRANSLATE_UA =
  "AndroidTranslate/5.3.0.RC02.130475354-53000263 5.1 phone TRANSLATE_OPM5_TEST_1";
const IOS_TRANSLATE_UA = "GoogleTranslate/6.29.59279 (iPhone; iOS 15.4; en; iPhone14,2)";
const SAFARI_IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const PROVIDERS = [
  {
    name: "android-at",
    host: "translate.googleapis.com",
    method: "POST",
    maxBatchChars: 4000,
    maxBatchLines: 120,
    maxEncodedQ: 20000,
    buildUrl: function (sl, tl) {
      return (
        "https://translate.googleapis.com/translate_a/single?client=at&sl=" +
        encodeURIComponent(sl) +
        "&tl=" +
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
    host: "translate.google.com",
    method: "GET",
    maxBatchChars: 1200,
    maxBatchLines: 30,
    maxEncodedQ: 1800,
    buildUrl: function (sl, tl, batch) {
      return (
        "https://translate.google.com/translate_a/single?client=it&sl=" +
        encodeURIComponent(sl) +
        "&tl=" +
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
    name: "dict-chrome-ex",
    host: "clients5.google.com",
    method: "GET",
    maxBatchChars: 1200,
    maxBatchLines: 30,
    maxEncodedQ: 1800,
    buildUrl: function (sl, tl, batch) {
      return (
        "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=" +
        encodeURIComponent(sl) +
        "&tl=" +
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
    name: "gtx",
    host: "translate.googleapis.com",
    method: "GET",
    maxBatchChars: 1200,
    maxBatchLines: 30,
    maxEncodedQ: 1800,
    buildUrl: function (sl, tl, batch) {
      return (
        "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
        encodeURIComponent(sl) +
        "&tl=" +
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

function decodeAlternative(payload) {
  const fields = parseFields(payload);
  let language = "";
  const lines = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.no === 1 && f.wire === 2) language = utf8Decode(f.payload);
    else if (f.no === 2 && f.wire === 2) lines.push(utf8Decode(f.payload));
  }
  return { language, lines };
}

function decodeAlternativeLang(payload) {
  return decodeAlternative(payload).language;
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
  const alternatives = [];
  const altLanguages = [];
  const officialLanguages = [];
  const fieldNoSeen = new Set();
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    fieldNoSeen.add(f.no);
    if (f.no === 10 && f.wire === 2) language = utf8Decode(f.payload);
    else if (f.no === 2 && f.wire === 2) lines.push(readLyricsLineWords(f.payload));
    else if (f.no === 9 && f.wire === 2) {
      const alt = decodeAlternative(f.payload);
      alternatives.push(alt);
      altLanguages.push(alt.language);
    } else if (f.no === 19 && f.wire === 2) officialLanguages.push(utf8Decode(f.payload));
  }
  return {
    language,
    lines,
    alternatives,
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

function tryParseFields(buf) {
  try {
    return parseFields(buf);
  } catch (e) {
    return null;
  }
}

function rewriteLyricsLine(fieldNo, payload, orig, trans, isSyllableSynced) {
  const sub = tryParseFields(payload);
  if (!sub) return null;
  let hasWords = false;
  for (let j = 0; j < sub.length; j++) {
    if (sub[j].no === 2 && sub[j].wire === 2) {
      hasWords = true;
      break;
    }
  }
  if (!hasWords) return null;
  const trimmedOrig = String(orig || "").trim();
  const shouldAppend = Boolean(trimmedOrig && trimmedOrig !== "♪" && trans && trans !== orig);
  if (!shouldAppend && !isSyllableSynced) return null;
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
  return encodeLengthDelimited(fieldNo, concat(lineOut));
}

function injectBilingualProto(colorLyricsBytes, originalLines, translatedLines, transMap) {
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
        const rewritten = rewriteLyricsLine(2, f.payload, orig, trans, isSyllableSynced);
        out.push(rewritten || f.raw);
      } else if (f.no === 17 && f.wire === 2) {
        const pSub = tryParseFields(f.payload);
        let pOrig = null;
        if (pSub) {
          for (let j = 0; j < pSub.length; j++) {
            if (pSub[j].no === 2 && pSub[j].wire === 2) {
              pOrig = utf8Decode(pSub[j].payload);
              break;
            }
          }
        }
        if (pOrig === null) {
          out.push(f.raw);
        } else {
          const pKey = pOrig.trim();
          const pTrans = transMap && transMap.has(pKey) ? transMap.get(pKey) : pOrig;
          const rewrittenPreview = rewriteLyricsLine(17, f.payload, pOrig, pTrans, isSyllableSynced);
          out.push(rewrittenPreview || f.raw);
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

function stripOuterQuotes(str) {
  let val = String(str || "").trim();
  if (val.length >= 2) {
    const first = val.charAt(0);
    const last = val.charAt(val.length - 1);
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      val = val.slice(1, -1).trim();
    }
  }
  return val;
}

function lookupObjectKeyCaseInsensitive(obj, name) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, name) && obj[name] !== undefined && obj[name] !== null) {
    return obj[name];
  }
  const target = name.toLowerCase();
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target && obj[keys[i]] !== undefined && obj[keys[i]] !== null) {
      return obj[keys[i]];
    }
  }
  return undefined;
}

function readRawArgument(name) {
  if (typeof $argument === "object" && $argument) {
    const val = lookupObjectKeyCaseInsensitive($argument, name);
    return val !== undefined ? String(val).trim() : "";
  }
  if (typeof $argument === "string") {
    const raw = stripOuterQuotes($argument);
    if (raw.charAt(0) === "{" && raw.charAt(raw.length - 1) === "}") {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const val = lookupObjectKeyCaseInsensitive(parsed, name);
          return val !== undefined ? String(val).trim() : "";
        }
      } catch (e) {}
    }
    const target = name.toLowerCase();
    const parts = raw.split("&");
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const eq = part.indexOf("=");
      if (eq === -1) continue;
      const key = part.slice(0, eq).trim().toLowerCase();
      if (key === target) {
        return stripOuterQuotes(part.slice(eq + 1));
      }
    }
  }
  return "";
}

function cleanOptionalValue(raw) {
  const val = stripOuterQuotes(String(raw || ""));
  if (!val) return "";
  if (/^\{\{\{.*\}\}\}$/.test(val) || /^\$\{.*\}$/.test(val) || /^<.*>$/.test(val)) return "";
  if (/^(?:null|undefined|none|off|-)$/i.test(val)) return "";
  if (/[\s\r\n]/.test(val)) return "";
  return val;
}

function resolveTargetLang() {
  const fromArg = readRawArgument("lang");
  if (LANG_RE.test(fromArg)) return fromArg;
  const fromStore = cleanOptionalValue(readStore("spotify_lyrics_lang"));
  if (LANG_RE.test(fromStore)) return fromStore;
  return DEFAULT_LANG;
}

function resolveMode() {
  const fromArg = readRawArgument("mode").toLowerCase();
  if (fromArg === "bilingual" || fromArg === "native") return fromArg;
  const fromStore = cleanOptionalValue(readStore("spotify_lyrics_mode")).toLowerCase();
  if (fromStore === "bilingual" || fromStore === "native") return fromStore;
  return DEFAULT_MODE;
}

function parseBoolValue(raw) {
  const lower = stripOuterQuotes(String(raw || "")).toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes" || lower === "on") return true;
  if (lower === "false" || lower === "0" || lower === "no" || lower === "off" || lower === "none") return false;
  return null;
}

function resolveBoolSetting(argName, storeKey, defaultVal) {
  const fromArg = parseBoolValue(readRawArgument(argName));
  if (fromArg !== null) return fromArg;
  const fromStore = parseBoolValue(readStore(storeKey));
  if (fromStore !== null) return fromStore;
  return defaultVal;
}

function resolveShowModel() {
  return resolveBoolSetting("showModel", "spotify_lyrics_show_model", DEFAULT_SHOW_MODEL);
}

function resolveCacheEnabled() {
  return resolveBoolSetting("cache", "spotify_lyrics_cache", DEFAULT_CACHE);
}

function resolveOneShotToken(argName, storeKey) {
  const fromArg = readRawArgument(argName);
  const raw = fromArg !== "" ? fromArg : readStore(storeKey) || "";
  const val = stripOuterQuotes(String(raw || "")).trim();
  if (!val) return "";
  if (/^\{\{\{.*\}\}\}$/.test(val) || /^\$\{.*\}$/.test(val) || /^<.*>$/.test(val)) return "";
  const boolVal = parseBoolValue(val);
  if (boolVal === false) return "";
  if (boolVal === true) return "true";
  return val.length > 64 ? val.slice(0, 64) : val;
}

function resolveClearCacheToken() {
  return resolveOneShotToken("clearCache", CLEAR_CACHE_STORE_KEY);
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

function googleSourceLang(lang) {
  const raw = String(lang || "").trim();
  if (!raw) return "auto";
  if (/^z1$/i.test(raw) || /^zh-(?:tw|hk|mo|hant)(?:-|$)/i.test(raw)) return "zh-TW";
  if (/^zh(?:-|$)/i.test(raw)) return "zh-CN";
  if (!LANG_RE.test(raw)) return "auto";
  return raw.toLowerCase();
}

function effectiveBatchSourceLang(sourceLang, batch) {
  const sl = googleSourceLang(sourceLang);
  if (sl === "ja" || sl === "ko") {
    const hasCjkOrKanaOrHangul = batch.some(function (line) {
      return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(line);
    });
    if (!hasCjkOrKanaOrHangul) return "auto";
  }
  return sl;
}

function findUsableAlternative(alternatives, targetCanonical, originalLines) {
  if (!Array.isArray(alternatives) || !targetCanonical) return null;
  for (let i = 0; i < alternatives.length; i++) {
    const alt = alternatives[i];
    if (!alt || canonicalLang(alt.language) !== targetCanonical) continue;
    if (!Array.isArray(alt.lines) || alt.lines.length !== originalLines.length) continue;
    let hasDiff = false;
    for (let j = 0; j < originalLines.length; j++) {
      const orig = String(originalLines[j] || "").trim();
      const cand = String(alt.lines[j] || "").trim();
      if (orig && orig !== "♪" && cand && cand !== orig) {
        hasDiff = true;
        break;
      }
    }
    if (hasDiff) return alt;
  }
  return null;
}

function oppositeChineseSpec(targetCanonical) {
  if (targetCanonical === "zh-hant") {
    return { canonical: "zh-hans", googleSource: "zh-CN", label: "zh-Hans" };
  }
  if (targetCanonical === "zh-hans") {
    return { canonical: "zh-hant", googleSource: "zh-TW", label: "zh-Hant" };
  }
  return null;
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

const VOCAL_FILLER_RE = /^(?:o+h+|a+h+|u+h+|e+h+|m+h*|h+m+|w+h?o+a+h*|w+o+o+(?:h+o+o+)?|y+a+h+|a+y+e+)$/i;
const VOCAL_CHANT_RE = /^(?:la|na|da|ba|ha|tra|sha|doo)$/i;
// Repeated single chant unit inside one token: lala/lalala/nanana/dada/haha/doodoo...
// Deliberately does NOT match mixed-unit words such as "banana" (ba+na+na).
const VOCAL_REPEAT_RE = /^(la|na|da|ba|ha|tra|sha|doo)\1+$/i;
const VOCAL_TOKEN_SPLIT_RE = /[\s()[\]'".,!?~♪\-–—。，！？、；：（）【】「」『』・…〜～]+/;
// CJK interjection/vocal patterns for conservative whole-line hum/chant detection.
const VOCAL_ZH_CHARS_RE = /^[啊呀哦喔噢呃嗯哼嘿啦呐哇哟唷咿哈呵嘻嚕囉咯啰耶呦吼呜嗚]+$/;
const VOCAL_JA_UNIT_RE = /^[あおうえらるなはんアオウエラルナハン]$/;
const VOCAL_JA_PROLONGED_RE = /^(?:[あおうえらるなはアオウエラルナハ]ー){2,}$/;
const VOCAL_KO_HUM_RE = /^[아어오우으음흠하허호후히흐라]$/;
const VOCAL_KO_CHANT_RE = /^[나바다야와]$/;
const VOCAL_KO_LALA_RE = /^(?:랄라){2,}$/;

function isAllSameChar(chars) {
  if (chars.length < 2) return false;
  for (let i = 1; i < chars.length; i++) {
    if (chars[i] !== chars[0]) return false;
  }
  return true;
}

function isPeriodicVocalization(chars) {
  if (chars.length < 2) return false;
  if (isAllSameChar(chars)) return true;
  if (chars.length >= 4 && chars.length % 2 === 0) {
    let pair = true;
    for (let i = 2; i < chars.length; i++) {
      if (chars[i] !== chars[i % 2]) {
        pair = false;
        break;
      }
    }
    if (pair) return true;
  }
  return false;
}

function isVocalizationOnly(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed || trimmed === "♪") return true;
  const tokens = trimmed.split(VOCAL_TOKEN_SPLIT_RE).filter(Boolean);
  if (tokens.length === 0) return true;
  let allFiller = true;
  let allChant = true;
  for (let i = 0; i < tokens.length; i++) {
    if (!VOCAL_FILLER_RE.test(tokens[i]) && !VOCAL_REPEAT_RE.test(tokens[i])) allFiller = false;
    if (!VOCAL_CHANT_RE.test(tokens[i])) allChant = false;
  }
  if (allFiller) return true;
  if (allChant && tokens.length >= 2) return true;
  // CJK: conservatively skip only genuine whole-line hums/chants (e.g. 啊啊啊, 啦啦啦, 嘿哟嘿哟,
  // ララララ, あーあー, オーオー, 나나나, 라라라, 음음, 랄라랄라). Normal words, mimetic adverbs
  // (ふわふわ, ひらひら, いい, 하나하나) and single syllables (La / 啊 / ラ / 나) still go to translation.
  const compact = tokens.join("");
  const chars = Array.from(compact);
  if (isPeriodicVocalization(chars) && VOCAL_ZH_CHARS_RE.test(compact)) return true;
  if (chars.length >= 3 && isAllSameChar(chars) && VOCAL_JA_UNIT_RE.test(chars[0])) return true;
  if (VOCAL_JA_PROLONGED_RE.test(compact)) return true;
  if (isAllSameChar(chars) && (VOCAL_KO_HUM_RE.test(chars[0]) || (chars.length >= 3 && VOCAL_KO_CHANT_RE.test(chars[0])))) {
    return true;
  }
  if (VOCAL_KO_LALA_RE.test(compact)) return true;
  return false;
}

function normalizeComparable(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\s'"“”‘’「」『』.,!?;:()[\]\-–—~♪。，！？；：（）【】、…]+/g, "");
}

const QUOTE_PAIRS = [
  ['"', '"'],
  ["“", "”"],
  ["「", "」"],
  ["『", "』"],
];

function cleanTranslatedLine(orig, trans) {
  const origStr = String(orig || "");
  let cleaned = String(trans || "").replace(/\r?\n/g, " ").replace(/\s{2,}/g, " ").trim();
  if (!cleaned) return origStr;
  const origTrim = origStr.trim();
  const origHasOuterQuote = QUOTE_PAIRS.some(function (pair) {
    return origTrim.length >= 2 && origTrim.charAt(0) === pair[0] && origTrim.charAt(origTrim.length - 1) === pair[1];
  });
  if (!origHasOuterQuote) {
    for (let i = 0; i < QUOTE_PAIRS.length; i++) {
      const pair = QUOTE_PAIRS[i];
      if (cleaned.length >= 2 && cleaned.charAt(0) === pair[0] && cleaned.charAt(cleaned.length - 1) === pair[1]) {
        cleaned = cleaned.slice(1, -1).trim();
        break;
      }
    }
  }
  if (!cleaned) return origStr;
  if (normalizeComparable(cleaned) === normalizeComparable(origStr)) return origStr;
  return cleaned;
}

function collectUniqueLines(lines) {
  const seen = new Set();
  const unique = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = String(lines[i] || "").trim();
    if (!trimmed || trimmed === "♪" || isVocalizationOnly(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

function buildBatches(lines, limits) {
  const lim = limits || DEFAULT_BATCH_LIMITS;
  const batches = [];
  let current = [];
  let chars = 0;
  let encodedChars = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineEncoded = encodeURIComponent(line).length;
    if (line.length > lim.maxBatchChars || lineEncoded > lim.maxEncodedQ) continue;
    const addedRaw = line.length + (current.length > 0 ? 1 : 0);
    const addedEncoded = lineEncoded + (current.length > 0 ? 3 : 0);
    if (
      current.length > 0 &&
      (current.length >= lim.maxBatchLines || chars + addedRaw > lim.maxBatchChars || encodedChars + addedEncoded > lim.maxEncodedQ)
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

function canTranslateAny(lines) {
  for (let i = 0; i < PROVIDERS.length; i++) {
    if (buildBatches(lines, PROVIDERS[i]).length > 0) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------
// Persistent store helpers (provider preference/cooldown + content-hashed translation cache).

function readStore(key) {
  try {
    if (typeof $persistentStore !== "undefined" && typeof $persistentStore.read === "function") {
      return $persistentStore.read(key);
    }
    if (typeof $prefs !== "undefined" && typeof $prefs.valueForKey === "function") {
      return $prefs.valueForKey(key);
    }
  } catch (e) {}
  return null;
}

function writeStore(key, value) {
  try {
    if (typeof $persistentStore !== "undefined" && typeof $persistentStore.write === "function") {
      $persistentStore.write(value, key);
    } else if (typeof $prefs !== "undefined" && typeof $prefs.setValueForKey === "function") {
      $prefs.setValueForKey(value, key);
    }
  } catch (e) {}
}

function loadProviderState(now) {
  const state = { preferred: null, cooldowns: {} };
  const raw = readStore(PROVIDER_STORE_KEY);
  if (!raw) return state;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (typeof parsed.preferred === "string" && parsed.preferred) state.preferred = parsed.preferred;
      if (parsed.cooldowns && typeof parsed.cooldowns === "object") {
        const keys = Object.keys(parsed.cooldowns);
        for (let i = 0; i < keys.length; i++) {
          const exp = parsed.cooldowns[keys[i]];
          if (typeof exp === "number" && exp > now) state.cooldowns[keys[i]] = exp;
        }
      }
    }
  } catch (e) {}
  return state;
}

function saveProviderState(state) {
  const next = JSON.stringify({ preferred: state.preferred || "", cooldowns: state.cooldowns || {} });
  if (readStore(PROVIDER_STORE_KEY) === next) return;
  writeStore(PROVIDER_STORE_KEY, next);
}

function buildProviderOrder(state, now) {
  const healthy = [];
  const cooled = [];
  const healthySet = new Set();
  for (let i = 0; i < PROVIDERS.length; i++) {
    const exp = state.cooldowns[PROVIDERS[i].name];
    if (typeof exp === "number" && exp > now) {
      cooled.push(i);
    } else {
      healthy.push(i);
      healthySet.add(i);
    }
  }
  let hasPreferred = false;
  if (state.preferred) {
    for (let i = 0; i < healthy.length; i++) {
      if (PROVIDERS[healthy[i]].name === state.preferred) {
        const prefIdx = healthy.splice(i, 1)[0];
        healthy.unshift(prefIdx);
        hasPreferred = true;
        break;
      }
    }
  }
  return { order: healthy.concat(cooled), hasPreferred, healthySet };
}

function hex32(val) {
  return ("00000000" + (val >>> 0).toString(16)).slice(-8);
}

function hashCacheKey(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return hex32(h1) + hex32(h2);
}

function readLyricsCache(cacheKey, uniqueLines, now) {
  const raw = readStore(CACHE_STORE_KEY);
  if (!raw) return null;
  try {
    const all = JSON.parse(raw);
    if (!all || typeof all !== "object") return null;
    const entry = all[cacheKey];
    if (!entry || typeof entry.at !== "number" || now - entry.at >= CACHE_TTL_MS) return null;
    if (!Array.isArray(entry.lines) || entry.lines.length !== uniqueLines.length) return null;
    const map = new Map();
    for (let i = 0; i < uniqueLines.length; i++) {
      if (typeof entry.lines[i] !== "string") return null;
      map.set(uniqueLines[i], entry.lines[i]);
    }
    return { transMap: map, by: typeof entry.by === "string" ? entry.by : "" };
  } catch (e) {
    return null;
  }
}

function writeLyricsCache(cacheKey, uniqueLines, transMap, now, providerName) {
  let all = {};
  const raw = readStore(CACHE_STORE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) all = parsed;
    } catch (e) {}
  }
  const keys = Object.keys(all);
  for (let i = 0; i < keys.length; i++) {
    const e = all[keys[i]];
    if (!e || typeof e.at !== "number" || now - e.at >= CACHE_TTL_MS || !Array.isArray(e.lines)) {
      delete all[keys[i]];
    }
  }
  const translated = [];
  for (let i = 0; i < uniqueLines.length; i++) {
    translated.push(transMap.get(uniqueLines[i]));
  }
  all[cacheKey] = {
    at: now,
    lines: translated,
    by: typeof providerName === "string" ? providerName : "",
  };
  const kept = Object.keys(all);
  if (kept.length > CACHE_MAX_ENTRIES) {
    kept.sort(function (a, b) {
      return all[a].at - all[b].at;
    });
    const drop = kept.length - CACHE_MAX_ENTRIES;
    for (let i = 0; i < drop; i++) delete all[kept[i]];
  }
  writeStore(CACHE_STORE_KEY, JSON.stringify(all));
}

function clearLyricsCacheIfPresent() {
  const existing = readStore(CACHE_STORE_KEY);
  if (!existing) return 0;
  let count = 0;
  try {
    const parsed = JSON.parse(existing);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) count = Object.keys(parsed).length;
  } catch (e) {
    count = 1;
  }
  writeStore(CACHE_STORE_KEY, "");
  return count;
}

function notifyLyricsCacheCleared(count, title) {
  try {
    if (typeof $notification !== "undefined" && $notification && typeof $notification.post === "function") {
      $notification.post(
        title || "Spotify 歌詞翻譯",
        count > 0 ? "已清除 " + count + " 筆翻譯快取" : "翻譯快取已是空的",
        "腳本快取已清；若舊歌仍顯示舊譯文，請播一首沒聽過的外語歌，或到 Spotify 設定 → 儲存空間 → 清除快取。",
      );
    }
  } catch (e) {}
}

function mapJoinedOrPairs(joined, pairs, batch, transMap) {
  const split = joined.split(/\r?\n/);
  if (split.length === batch.length) {
    for (let i = 0; i < batch.length; i++) {
      transMap.set(batch[i], cleanTranslatedLine(batch[i], split[i]));
    }
    return batch.length;
  }

  const batchSet = new Set(batch);
  let origBuf = "";
  let transBuf = "";
  for (let i = 0; i < pairs.length; i++) {
    const pOrig = String(pairs[i][0] || "");
    const pTrans = String(pairs[i][1] || "");
    if (pOrig) {
      origBuf += pOrig;
      transBuf += pTrans;
    }
    if ((origBuf && /\r?\n$/.test(origBuf)) || i === pairs.length - 1) {
      if (origBuf) {
        const oClean = origBuf.replace(/\r?\n$/, "");
        const tClean = transBuf.replace(/\r?\n$/, "");
        const oLines = oClean.split(/\r?\n/);
        const tLines = tClean.split(/\r?\n/);
        if (oLines.length === tLines.length) {
          for (let k = 0; k < oLines.length; k++) {
            const key = oLines[k].trim();
            if (key && batchSet.has(key)) {
              transMap.set(key, cleanTranslatedLine(key, tLines[k]));
            }
          }
        } else if (oLines.length === 1) {
          const key = oLines[0].trim();
          if (key && batchSet.has(key)) {
            transMap.set(key, cleanTranslatedLine(key, tLines.join(" ")));
          }
        }
        origBuf = "";
        transBuf = "";
      }
    }
  }

  let matched = 0;
  for (let i = 0; i < batch.length; i++) {
    if (transMap.has(batch[i])) matched++;
  }
  if (matched === 0) return 0;
  if (batch.length >= 3 && matched < Math.ceil(batch.length * 0.7)) {
    throw makeControlError("low line alignment coverage (" + matched + "/" + batch.length + ")", true);
  }
  return matched;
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
        const rawText = String(typeof item === "string" ? item : item[0]).trim();
        if (!rawText) throw new Error("empty translation item");
        transMap.set(batch[i], cleanTranslatedLine(batch[i], rawText));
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

function makeControlError(message, noCooldown) {
  const err = new Error(message);
  if (noCooldown) err.noCooldown = true;
  return err;
}

function createCancelToken() {
  const token = {
    cancelled: false,
    listeners: [],
    onCancel: function (fn) {
      if (token.cancelled) fn();
      else token.listeners.push(fn);
    },
    cancel: function () {
      if (token.cancelled) return;
      token.cancelled = true;
      const list = token.listeners;
      token.listeners = [];
      for (let i = 0; i < list.length; i++) {
        list[i]();
      }
    },
  };
  return token;
}

function withTimeout(promise, ms, label, cancelToken) {
  if (cancelToken && cancelToken.cancelled) {
    return Promise.reject(makeControlError("cancelled", true));
  }
  if (typeof setTimeout !== "function") return promise;
  return new Promise(function (resolve, reject) {
    let settled = false;
    const timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      reject(new Error(label));
    }, Math.max(1, ms));
    if (cancelToken) {
      cancelToken.onCancel(function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(makeControlError("cancelled", true));
      });
    }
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

function sendHttpRequest(method, url, headers, body, timeoutMs, cancelToken) {
  if (cancelToken && cancelToken.cancelled) {
    return Promise.reject(makeControlError("cancelled", true));
  }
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
      cancelToken,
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
        cancelToken,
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
        cancelToken,
      );
    }
  }
  return Promise.reject(new Error("no supported HTTP client available"));
}

async function runSingleBatch(provider, batch, sourceLang, googleLang, deadline, cancelToken) {
  if (cancelToken && cancelToken.cancelled) throw makeControlError("cancelled", true);
  const remaining = deadline - Date.now();
  if (remaining < MIN_REMAINING_MS) throw makeControlError("budget exceeded", true);
  const reqTimeoutMs = Math.min(MAX_REQ_MS, remaining);
  const sl = effectiveBatchSourceLang(sourceLang, batch);
  const url = provider.buildUrl(sl, googleLang, batch);
  const body = provider.buildBody ? provider.buildBody(batch) : undefined;
  const resp = await sendHttpRequest(provider.method, url, provider.headers, body, reqTimeoutMs, cancelToken);
  if (resp.status !== 200) throw new Error("HTTP " + resp.status);
  const batchMap = new Map();
  parseGooglePayload(String(resp.body || ""), batch, batchMap);
  return batchMap;
}

async function translateWithProvider(providerIdx, lines, sourceLang, googleLang, deadline, targetMap, cancelToken) {
  const provider = PROVIDERS[providerIdx];
  const batches = buildBatches(lines, provider);
  if (batches.length === 0) throw makeControlError("no translatable batches", true);

  for (let start = 0; start < batches.length; start += MAX_PARALLEL_BATCHES) {
    if (cancelToken && cancelToken.cancelled) throw makeControlError("cancelled", true);
    const chunk = batches.slice(start, start + MAX_PARALLEL_BATCHES);
    const results = await Promise.all(
      chunk.map(function (batch) {
        return runSingleBatch(provider, batch, sourceLang, googleLang, deadline, cancelToken).then(
          function (batchMap) {
            return { ok: true, batchMap };
          },
          function (err) {
            return { ok: false, err };
          },
        );
      }),
    );
    let firstErr = null;
    for (let i = 0; i < results.length; i++) {
      if (results[i].ok) {
        results[i].batchMap.forEach(function (v, k) {
          targetMap.set(k, v);
        });
      } else if (!firstErr) {
        firstErr = results[i].err;
      }
    }
    if (firstErr) throw firstErr;
  }

  return { providerIdx, providerName: provider.name, batchCount: batches.length };
}

function mergeMap(src, dst) {
  src.forEach(function (v, k) {
    dst.set(k, v);
  });
}

async function translateLines(uniqueLines, sourceLang, googleLang, deadline, cacheEnabled) {
  const now = Date.now();
  const useCache = cacheEnabled !== false;
  const cacheKey = hashCacheKey("mt\0" + googleSourceLang(sourceLang) + "\0" + googleLang + "\0" + uniqueLines.join("\n"));
  const cached = useCache ? readLyricsCache(cacheKey, uniqueLines, now) : null;
  if (cached) {
    return { transMap: cached.transMap, providerName: "cache", cachedBy: cached.by, batchCount: 0 };
  }

  const state = loadProviderState(now);
  const ordering = buildProviderOrder(state, now);
  const order = ordering.order;
  const transMap = new Map();
  const failures = [];
  const tried = new Set();

  function recordFailure(providerName, err) {
    const msg = err && err.message ? err.message : String(err);
    if (msg !== "cancelled") failures.push(providerName + ": " + msg);
    if (!err || !err.noCooldown) {
      state.cooldowns[providerName] = Date.now() + PROVIDER_COOLDOWN_MS;
    }
  }

  function finishSuccess(providerName, batchCount) {
    state.preferred = providerName;
    delete state.cooldowns[providerName];
    saveProviderState(state);
    let complete = true;
    let changed = false;
    for (let i = 0; i < uniqueLines.length; i++) {
      if (!transMap.has(uniqueLines[i])) {
        complete = false;
        break;
      }
      if (transMap.get(uniqueLines[i]) !== uniqueLines[i]) changed = true;
    }
    if (useCache && complete && changed) {
      writeLyricsCache(cacheKey, uniqueLines, transMap, Date.now(), providerName);
    }
    return { transMap, providerName, cachedBy: "", batchCount };
  }

  // Cold-start staggered hedge: only when no healthy preferred provider is remembered.
  if (!ordering.hasPreferred && order.length >= 2 && typeof setTimeout === "function") {
    const primaryIdx = order[0];
    let hedgeIdx = -1;
    for (let i = 1; i < order.length; i++) {
      const candidate = order[i];
      if (
        PROVIDERS[candidate].host !== PROVIDERS[primaryIdx].host &&
        ordering.healthySet.has(candidate)
      ) {
        hedgeIdx = candidate;
        break;
      }
    }
    if (
      hedgeIdx !== -1 &&
      deadline - Date.now() > HEDGE_DELAY_MS + MIN_REMAINING_MS &&
      buildBatches(uniqueLines, PROVIDERS[primaryIdx]).length > 0 &&
      buildBatches(uniqueLines, PROVIDERS[hedgeIdx]).length > 0
    ) {
      const primaryCancel = createCancelToken();
      const hedgeCancel = createCancelToken();
      const primaryMap = new Map();
      const hedgeMap = new Map();
      let hedgeLaunched = false;
      let hedgeDone = false;
      let primaryDone = false;
      let primaryErr = null;
      let hedgeErr = null;
      let winner = null;

      const raceResult = await new Promise(function (resolve) {
        const hedgeTimer = setTimeout(function () {
          if (winner || primaryDone) return;
          hedgeLaunched = true;
          translateWithProvider(hedgeIdx, uniqueLines, sourceLang, googleLang, deadline, hedgeMap, hedgeCancel).then(
            function (res) {
              hedgeDone = true;
              if (!winner) {
                winner = { idx: hedgeIdx, name: res.providerName, map: hedgeMap, batchCount: res.batchCount };
                primaryCancel.cancel();
                resolve({ winner });
              }
            },
            function (err) {
              hedgeDone = true;
              hedgeErr = err;
              if (!winner && primaryDone) resolve({ winner: null });
            },
          );
        }, HEDGE_DELAY_MS);

        translateWithProvider(primaryIdx, uniqueLines, sourceLang, googleLang, deadline, primaryMap, primaryCancel).then(
          function (res) {
            primaryDone = true;
            clearTimeout(hedgeTimer);
            if (!winner) {
              winner = { idx: primaryIdx, name: res.providerName, map: primaryMap, batchCount: res.batchCount };
              hedgeCancel.cancel();
              resolve({ winner });
            }
          },
          function (err) {
            primaryDone = true;
            primaryErr = err;
            clearTimeout(hedgeTimer);
            if (!winner && (!hedgeLaunched || hedgeDone)) resolve({ winner: null });
          },
        );
      });

      tried.add(primaryIdx);
      if (hedgeLaunched) tried.add(hedgeIdx);
      if (primaryErr && (!raceResult.winner || raceResult.winner.idx !== primaryIdx)) {
        recordFailure(PROVIDERS[primaryIdx].name, primaryErr);
      }
      if (hedgeLaunched && hedgeErr && (!raceResult.winner || raceResult.winner.idx !== hedgeIdx)) {
        recordFailure(PROVIDERS[hedgeIdx].name, hedgeErr);
      }
      if (raceResult.winner) {
        mergeMap(raceResult.winner.map, transMap);
        return finishSuccess(raceResult.winner.name, raceResult.winner.batchCount);
      }
      mergeMap(primaryMap, transMap);
      mergeMap(hedgeMap, transMap);
    }
  }

  for (let i = 0; i < order.length; i++) {
    const idx = order[i];
    if (tried.has(idx)) continue;
    const remainingLines = uniqueLines.filter(function (l) {
      return !transMap.has(l);
    });
    if (remainingLines.length === 0) break;
    if (deadline - Date.now() < MIN_REMAINING_MS) {
      failures.push("budget exceeded");
      break;
    }
    const provider = PROVIDERS[idx];
    const token = createCancelToken();
    try {
      const res = await translateWithProvider(idx, remainingLines, sourceLang, googleLang, deadline, transMap, token);
      return finishSuccess(res.providerName, res.batchCount);
    } catch (e) {
      recordFailure(provider.name, e);
    }
  }

  saveProviderState(state);
  throw new Error("all providers failed: " + failures.join("; "));
}

function buildFirstOccurrenceMap(originalLines, translatedLines) {
  const map = new Map();
  for (let i = 0; i < originalLines.length; i++) {
    const key = String(originalLines[i] || "").trim();
    if (key && !map.has(key)) map.set(key, translatedLines[i]);
  }
  return map;
}

function hasLineChanges(originalLines, translatedLines) {
  for (let i = 0; i < originalLines.length; i++) {
    if (translatedLines[i] !== originalLines[i]) return true;
  }
  return false;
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

function attachModelBadgeToLines(originalLines, translatedLines, badge) {
  if (!badge) return translatedLines;
  const out = translatedLines.slice();
  for (let i = 0; i < out.length; i++) {
    const orig = String(originalLines[i] || "").trim();
    if (orig && orig !== "♪" && out[i] && out[i] !== originalLines[i]) {
      out[i] = out[i] + "  〔" + badge + "〕";
      break;
    }
  }
  return out;
}

function applyJsonBilingualLines(lineObjs, transMap, wasSyllableSynced, translatedLines) {
  if (!Array.isArray(lineObjs)) return;
  for (let i = 0; i < lineObjs.length; i++) {
    const lineObj = lineObjs[i];
    if (!lineObj) continue;
    const orig = typeof lineObj.words === "string" ? lineObj.words : "";
    const trimmedOrig = orig.trim();
    const trans =
      Array.isArray(translatedLines) && i < translatedLines.length
        ? translatedLines[i]
        : transMap.has(trimmedOrig)
          ? transMap.get(trimmedOrig)
          : orig;
    const shouldAppend = Boolean(trimmedOrig && trimmedOrig !== "♪" && trans && trans !== orig);
    if (shouldAppend) lineObj.words = orig + "\n" + trans;
    if ((shouldAppend || wasSyllableSynced) && Array.isArray(lineObj.syllables)) {
      lineObj.syllables = [];
    }
  }
}

async function resolveTranslatedLines(
  sourceLang,
  originalLines,
  alternatives,
  officialLanguages,
  targetLang,
  spotifyLang,
  googleLang,
  mode,
  deadline,
  cacheEnabled,
) {
  const targetCanonical = canonicalLang(targetLang);
  const altLanguages = (Array.isArray(alternatives) ? alternatives : []).map(function (alt) {
    return alt && alt.language ? String(alt.language) : "";
  });

  if (mode === "native") {
    if (hasExactTargetLanguage(altLanguages, targetLang)) {
      return { skip: true, reason: "official target alternative already present" };
    }
    if (hasExactTargetLanguage(officialLanguages, targetLang)) {
      return {
        skip: true,
        reason: "official translation for " + spotifyLang + " already available in Spotify menu",
      };
    }
  } else {
    const exactAlt = findUsableAlternative(alternatives, targetCanonical, originalLines);
    if (exactAlt) {
      const exactLines = originalLines.map(function (orig, i) {
        return cleanTranslatedLine(orig, exactAlt.lines[i]);
      });
      if (hasLineChanges(originalLines, exactLines)) {
        return {
          translatedLines: exactLines,
          transMap: buildFirstOccurrenceMap(originalLines, exactLines),
          providerName: "official-alt",
          cachedBy: "",
          batchCount: 0,
          sourceNote: "",
        };
      }
    }
  }

  const opp = oppositeChineseSpec(targetCanonical);
  const oppAlt = opp ? findUsableAlternative(alternatives, opp.canonical, originalLines) : null;
  if (oppAlt) {
    const oppUnique = collectUniqueLines(oppAlt.lines);
    if (oppUnique.length > 0 && canTranslateAny(oppUnique)) {
      try {
        const conv = await translateLines(oppUnique, opp.googleSource, googleLang, deadline, cacheEnabled);
        const convLines = originalLines.map(function (orig, i) {
          const srcLine = String(oppAlt.lines[i] || "");
          const srcKey = srcLine.trim();
          const cand = srcKey && conv.transMap.has(srcKey) ? conv.transMap.get(srcKey) : srcLine;
          return cleanTranslatedLine(orig, cand);
        });
        if (hasLineChanges(originalLines, convLines)) {
          return {
            translatedLines: convLines,
            transMap: buildFirstOccurrenceMap(originalLines, convLines),
            providerName: conv.providerName,
            cachedBy: conv.cachedBy || "",
            batchCount: conv.batchCount,
            sourceNote: "official " + opp.label,
          };
        }
      } catch (e) {
        console.log(
          "spotify-lyrics-lite: official " +
            opp.label +
            " conversion failed (" +
            (e && e.message ? e.message : e) +
            "), falling back to source lyrics",
        );
      }
    }
  }

  const unique = collectUniqueLines(originalLines);
  if (unique.length === 0 || !canTranslateAny(unique)) {
    return { skip: true, reason: "no translatable lines" };
  }

  const translated = await translateLines(unique, sourceLang, googleLang, deadline, cacheEnabled);
  const translatedLines = originalLines.map(function (w) {
    const key = String(w || "").trim();
    const cand = translated.transMap.has(key) ? translated.transMap.get(key) : w;
    return cleanTranslatedLine(w, cand);
  });
  if (!hasLineChanges(originalLines, translatedLines)) {
    return { skip: true, reason: "translation unchanged" };
  }
  return {
    translatedLines,
    transMap: buildFirstOccurrenceMap(originalLines, translatedLines),
    providerName: translated.providerName,
    cachedBy: translated.cachedBy || "",
    batchCount: translated.batchCount,
    sourceNote: "",
  };
}

function formatSummary(
  format,
  lang,
  lineCount,
  alts,
  official,
  fieldNos,
  targetLang,
  spotifyLang,
  googleLang,
  mode,
  cacheEnabled,
) {
  let msg =
    "spotify-lyrics-lite: format=" +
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
  return (
    msg +
    " target=" +
    targetLang +
    " (" +
    spotifyLang +
    "/" +
    googleLang +
    ") cache=" +
    (cacheEnabled === false ? "off" : "on") +
    " ver=" +
    SCRIPT_VERSION
  );
}

function formatModelBadge(providerName, cachedBy, sourceNote) {
  const isCached = providerName === "cache";
  const eff = cachedBy || providerName || "";
  let label = "Google 翻譯";
  if (eff === "official-alt") label = "Spotify 官方繁中";
  else if (sourceNote) label = "Spotify 官方簡轉繁";
  return isCached ? label + "·快取" : label;
}

async function main() {
  const started = Date.now();
  const status = $response.status !== undefined ? $response.status : $response.statusCode;
  if (status !== 200) {
    console.log("spotify-lyrics-lite: status " + status + ", pass-through");
    return $done({});
  }

  const isQuanX = typeof $task !== "undefined";
  const rawBody = isQuanX ? $response.bodyBytes : $response.body;
  const targetLang = resolveTargetLang();
  const mode = resolveMode();
  const showModel = resolveShowModel();
  const cacheEnabled = resolveCacheEnabled();
  const clearCacheToken = resolveClearCacheToken();
  const consumedClearCacheToken = String(readStore(CLEAR_CACHE_STATE_KEY) || "").trim();
  if (!clearCacheToken) {
    if (consumedClearCacheToken) writeStore(CLEAR_CACHE_STATE_KEY, "");
  } else if (clearCacheToken !== consumedClearCacheToken) {
    const clearedCount = clearLyricsCacheIfPresent();
    writeStore(CLEAR_CACHE_STATE_KEY, clearCacheToken);
    console.log("spotify-lyrics-lite: clearCache one-shot cleared " + clearedCount + " cached translation(s)");
    notifyLyricsCacheCleared(clearedCount, "Spotify 歌詞翻譯（輕量版）");
  }
  if (!cacheEnabled) clearLyricsCacheIfPresent();

  const deadline = started + MAX_TOTAL_MS;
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
      console.log("spotify-lyrics-lite: missing lyrics lines, pass-through");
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
        cacheEnabled,
      ),
    );

    if (lyrics.language && baseLanguage(lyrics.language) === baseLanguage(targetLang)) {
      console.log("spotify-lyrics-lite: source language matches " + targetLang + ", pass-through");
      return $done({});
    }

    const originalLines = lyrics.lines.map(function (line) {
      return line && typeof line.words === "string" ? line.words : "";
    });
    const resolved = await resolveTranslatedLines(
      lyrics.language,
      originalLines,
      existing,
      officialLangs,
      targetLang,
      spotifyLang,
      googleLang,
      mode,
      deadline,
      cacheEnabled,
    );
    if (resolved.skip) {
      if (resolved.reason !== "no translatable lines") {
        console.log("spotify-lyrics-lite: " + resolved.reason + ", pass-through");
      }
      return $done({});
    }

    const finalLines = showModel
      ? attachModelBadgeToLines(
          originalLines,
          resolved.translatedLines,
          formatModelBadge(resolved.providerName, resolved.cachedBy, resolved.sourceNote),
        )
      : resolved.translatedLines;

    if (mode === "bilingual") {
      const wasSyllableSynced = lyrics.syncType === "SYLLABLE_SYNCED";
      if (wasSyllableSynced) lyrics.syncType = "LINE_SYNCED";
      applyJsonBilingualLines(lyrics.lines, resolved.transMap, wasSyllableSynced, finalLines);
      applyJsonBilingualLines(lyrics.previewLines, resolved.transMap, wasSyllableSynced, null);
    } else {
      const kept = existing.filter(function (alt) {
        return !alt || String(alt.language || "").toLowerCase() !== spotifyLang.toLowerCase();
      });
      const newAlt = { language: spotifyLang, lines: finalLines };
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
      "spotify-lyrics-lite: translated json lyrics (" +
        mode +
        ") via " +
        resolved.providerName +
        " (" +
        resolved.batchCount +
        " batch(es), " +
        (lyrics.language || "auto") +
        " -> " +
        spotifyLang +
        (resolved.sourceNote ? ", from " + resolved.sourceNote : "") +
        ", " +
        (Date.now() - started) +
        "ms)",
    );
    const outText = JSON.stringify(obj);
    if (bodyIsString) return $done({ body: outText });
    return finishBinary(utf8Encode(outText), isQuanX);
  }

  const binaryBody = toBytes(rawBody);
  if (!binaryBody || !binaryBody.length) {
    console.log("spotify-lyrics-lite: empty body, pass-through");
    return $done({});
  }

  const info = readLyricsInfo(binaryBody);
  if (!info || info.lines.length === 0) {
    console.log("spotify-lyrics-lite: missing lyrics lines, pass-through");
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
      cacheEnabled,
    ),
  );

  if (info.language && baseLanguage(info.language) === baseLanguage(targetLang)) {
    console.log("spotify-lyrics-lite: source language matches " + targetLang + ", pass-through");
    return $done({});
  }

  const resolved = await resolveTranslatedLines(
    info.language,
    info.lines,
    info.alternatives,
    info.officialLanguages,
    targetLang,
    spotifyLang,
    googleLang,
    mode,
    deadline,
    cacheEnabled,
  );
  if (resolved.skip) {
    if (resolved.reason !== "no translatable lines") {
      console.log("spotify-lyrics-lite: " + resolved.reason + ", pass-through");
    }
    return $done({});
  }

  const finalLines = showModel
    ? attachModelBadgeToLines(
        info.lines,
        resolved.translatedLines,
        formatModelBadge(resolved.providerName, resolved.cachedBy, resolved.sourceNote),
      )
    : resolved.translatedLines;

  const outBytes =
    mode === "bilingual"
      ? injectBilingualProto(binaryBody, info.lines, finalLines, resolved.transMap)
      : injectAlternativeProto(binaryBody, spotifyLang, finalLines);
  if (!outBytes) {
    console.log("spotify-lyrics-lite: failed to locate lyrics field, pass-through");
    return $done({});
  }
  console.log(
    "spotify-lyrics-lite: translated proto lyrics (" +
      mode +
      ") via " +
      resolved.providerName +
      " (" +
      resolved.batchCount +
      " batch(es), " +
      (info.language || "auto") +
      " -> " +
      spotifyLang +
      (resolved.sourceNote ? ", from " + resolved.sourceNote : "") +
      ", " +
      (Date.now() - started) +
      "ms)",
  );
  finishBinary(outBytes, isQuanX);
}

const SCRIPT_STARTED = Date.now();
main().catch(function (e) {
  console.log(
    "spotify-lyrics-lite: error " +
      (e && e.message ? e.message : e) +
      " (" +
      (Date.now() - SCRIPT_STARTED) +
      "ms), pass-through",
  );
  $done({});
});
