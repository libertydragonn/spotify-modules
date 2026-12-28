/**
 * Spotify Lyrics Translation via optional AI LLMs + Google Translate fallback (zero-dependency).
 * Replaces Baidu Translate and removes bundled protobuf-ts / md5 / Env libraries.
 *
 * Maintenance map (single-file script for proxy compatibility; pure policy helpers stay separated):
 *   resolveAiConfig / buildAiProviders        provider toggles, explicit *Model, strictModel, aiOrder
 *   resolveTranslatedLines                    official-alt reuse, AI vs Google fallback, cache policy
 *   translateLinesWithAi                      per-provider attempts, skip reasons, recovery
 *   computeAiTierBudget / computeDownstreamReservePlan  time-budget policy (pure; plan uses latency stats)
 *   resolveAiFailurePolicy                    group-fatal/auth/daily/openrouter cooldown policy (pure)
 *   runAiChunk                                provider-specific HTTP request construction/parsing
 *   loadAiState / saveAiState                 version+fingerprint tagged cooldown persistence
 *
 * Features:
 * - Default mode=bilingual embeds "original\ntranslated" directly in LyricsLine.words
 *   (downgrading SYLLABLE_SYNCED -> LINE_SYNCED and dropping syllables on rewritten lines)
 *   so Traditional Chinese works reliably on Spotify iOS 9.2.x even without an official
 *   translation button. Optional mode=native injects BCP-47 tags into alternatives (field 9)
 *   and translation_languages (field 19).
 * - Optional BYOK AI LLM translation chain (strict priority order, per-provider toggles
 *   useGemini/useDeepseek/useGrok/useVercel/useOpenrouter/useCloudflare let you disable any provider
 *   without deleting its saved key; falls back seamlessly to free Google Translate whenever
 *   unconfigured, disabled, rate-limited, blocked, invalid, or timed out):
 *     1. Google Gemini (useGemini + geminiKey): gemini-helium -> gemini-4-hydrogen -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite (LOW thinking on gemini-4-*, MINIMAL on helium/3.*)
 *     2. Official DeepSeek (useDeepseek + deepseekKey, optional deepseekModel): optional custom model -> deepseek-flash (non-thinking JSON mode) via https://api.deepseek.com/chat/completions
 *     3. Official Grok (useGrok + grokKey, optional grokModel): grok-4.3 (Grok Responses API; reasoning none on 4.3, low on 4.5-4.7; JSON output; store false) via https://api.grok.com/v1/responses
 *     4. Vercel AI Gateway (useVercel + vercelKey, optional vercelModel): quality-first affordable Free-Tier priority deepseek/deepseek-v4.1-flash-1214 -> google/gemini-2.5-flash-lite -> openai/gpt-5-nano -> openai/gpt-4.1-nano via https://ai-gateway.vercel.sh/v1/chat/completions
 *     5. OpenRouter free (useOpenrouter + openrouterKey): google/gemma-4-26b-a4b-it:free -> nvidia/nemotron-3.5-lightning:free -> google/gemma-4-31b-it:free (OpenRouter-side fallback via models[], capped at OpenRouter's 3-item limit; override with openrouterModel; openrouter/free router also works)
 *     6. Cloudflare Workers AI free (useCloudflare + cfAccountId + cfToken): @cf/meta/llama-3.3-70b-instruct-fp8-fast
 *     7. Free Google Translate fallback: android-at POST -> ios-it -> dict-chrome-ex -> gtx
 * - Model selection is strict per provider: setting geminiModel/deepseekModel/grokModel/vercelModel/
 *   openrouterModel/cfModel replaces that provider's default fallback list (no weaker same-provider models
 *   are appended) and disables the final Google Translate fallback plus Google conversion of official
 *   zh-Hans alternatives (exact official zh-Hant alternatives are still reused). Optional
 *   strictModel=true additionally uses ONLY explicitly selected models for multi-model providers and skips
 *   multi-model providers without one; single-model providers (OpenRouter/Cloudflare) stay available when
 *   enabled. Optional aiOrder=grok,vercel,... (provider keys; aliases google/xai/or/cf accepted) restricts
 *   AI to exactly the listed providers in that order; under strictModel a provider named in aiOrder may
 *   use its default chain even without an explicit *Model (so aiOrder=vercel,grok gives Vercel primary
 *   with Grok fallback). AI cache entries whose provider is not in the current model list are ignored.
 * - AI cooldown state persists the last sanitized failure reason so later songs log
 *   "cooldown (last error: ...)" instead of a bare "cooldown". One-shot resetAi clears AI cooldowns and
 *   last errors without touching the translation cache, keys, or provider preference. Stored cooldowns
 *   are tagged with SCRIPT_VERSION + the active provider/model fingerprint and are ignored automatically
 *   after a script update or config change, so a stale 429/timeout does not survive an upgrade. A plain
 *   upstream 429 on OpenRouter cools down for 60s (daily free-tier quota still uses the 60m cooldown).
 * - Optional showModel flag appends a compact model badge (e.g. 〔Gemini Helium〕) to the first
 *   translated lyric line only (no duplication on repeated lines or preview_lines). Optional cache
 *   flag (default true; false disables and clears spotify_lyrics_cache_v1).
 * - Optional clearCache action clears spotify_lyrics_cache_v1 once without disabling caching: the
 *   action fires when its value (true/false switch or a custom token) differs from the last consumed
 *   value, so turning it back off re-arms it and leaving it on never wipes cache on every song.
 *   Clearing only touches the translation cache; provider preference and AI cooldown state stay intact.
 * - Multi-endpoint Google Translate fallback chain preferring full-song context first
 *   (single-shot POST on android-at; compact parallel GET batches otherwise), explicit sl=<sourceLang>
 *   (smart Latin fallback for ja/ko), official alternatives reuse (embed official zh-Hant directly
 *   or convert official zh-Hans -> zh-TW), vocalization filtering, line-boundary reconstruction with
 *   70% alignment coverage check, preferred-provider memory & 5-min failure cooldown, cold-start
 *   staggered hedging (450ms), local content-hashed translation cache (namespaced separately for
 *   AI vs MT, no track IDs/tokens/keys stored), and hard time budgets (3.2s pure Google Translate,
 *   14.5s (strictly below Spotify iOS's 20s client cutoff) with 2s Google reserve and adaptive
 *   per-downstream-tier reserve (2.5s for <=3 active tiers, 2.0s when all 4 tiers are active)).
 * - Rewrites both LyricsLine (field 2) and preview_lines (field 17) in bilingual mode.
 * - Returns body-only via $done({ body }) / $done({ bodyBytes }) without mutating HTTP/2
 *   response headers (matching working Shadowrocket/Surge/Loon/Stash protobuf scripts).
 * - Supports both Protobuf (default) and JSON responses on:
 *     https://spclient.spotify.com/color-lyrics/v2/(download/)track/<id>
 *     https://<region>-spclient.spotify.com/color-lyrics/v2/(download/)track/<id>
 *     https://<region>-spclient.wg.spotify.com/color-lyrics/v2/(download/)track/<id>
 *     https://spclient.wg.spotify.com/color-lyrics/v2/(download/)track/<id>
 *
 * Privacy: ONLY deduplicated lyric text lines are sent to configured AI providers / Google Translate
 * without cookies. API keys are sent only via HTTP headers to their own provider host, never in
 * query strings, logs, or cache. Spotify headers, cookies, Authorization tokens, and track IDs are
 * never forwarded or cached.
 *
 * ColorLyricsResponse wire schema:
 *   ColorLyricsResponse  1: LyricsResponse
 *   LyricsResponse       1: sync_type (enum)       2: LyricsLine (repeated)
 *                        8: showTranslation (bool) 9: Alternative (repeated)
 *                        10: language (string)     17: preview_lines (repeated LyricsLine)
 *                        19: translation_languages (repeated string)
 *   LyricsLine           1: start_time_ms          2: words (string)
 *                        3: syllables (repeated)
 *   Alternative          1: language (string)      2: lines (repeated string)
 *                        3: is_rtl_language (bool)
 *
 * Unknown and sibling fields are copied verbatim. Any error, timeout, non-200 status,
 * same-language lyrics, existing exact target-language/script translation (in native mode),
 * or unchanged output passes through via $done({}).
 */

const DEFAULT_LANG = "zh-TW";
const DEFAULT_MODE = "bilingual";
const DEFAULT_SHOW_MODEL = false;
const DEFAULT_CACHE = true;
const DEFAULT_STRICT_MODEL = false;
const DEFAULT_USE_AI_PROVIDER = true;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4}){0,2}$/;
const MAX_TOTAL_MS = 3200;
const MAX_REQ_MS = 1800;
const AI_TOTAL_MS = 14500;
const AI_EXPLICIT_TOTAL_MS = 17000;
const AI_GOOGLE_RESERVE_MS = 2000;
const AI_HEAVY_GEMINI_REQ_MS = 4000;
const AI_REQ_MS = 5000;
const AI_DEEPSEEK_REQ_MS = 15000;
const AI_VERCEL_DEEPSEEK_REQ_MS = 15000;
const AI_GROK_REQ_MS = 15000;
const AI_CF_REQ_MS = 15000;
const AI_OPENROUTER_REQ_MS = 15000;
const AI_TIER_RESERVE_MS = 2500;
const AI_TIER_RESERVE_4_MS = 2000;
const AI_TIER_RESERVE_6_MS = 1600;
// Grok is slow (grok-4.7 took ~10s for 45 lines). In a small explicit fallback chain such as
// aiOrder=vercel,grok, keep enough time for a downstream Grok attempt instead of the generic 2.5s.
const AI_GROK_FALLBACK_RESERVE_MS = 7000;
const AI_MIN_TIER_ATTEMPT_MS = 1200;
const HEDGE_DELAY_MS = 450;
const MIN_REMAINING_MS = 250;
const MAX_PARALLEL_BATCHES = 4;
const PROVIDER_STORE_KEY = "spotify_lyrics_provider_v1";
const PROVIDER_COOLDOWN_MS = 5 * 60 * 1000;
const AI_STATE_STORE_KEY = "spotify_lyrics_ai_state_v1";
const AI_LATENCY_STORE_KEY = "spotify_lyrics_ai_latency_v1";
const AI_LATENCY_SCHEMA = 1;
const AI_LATENCY_MAX_SAMPLES = 5;
const AI_LATENCY_MIN_SAMPLES = 3;
const AI_LATENCY_FACTOR = 1.2;
const AI_LATENCY_MIN_RESERVE_MS = 1500;
const AI_LATENCY_MIN_BASE_RATIO = 0.6;
const AI_LATENCY_MAX_PROVIDERS = 24;
const AI_LATENCY_TTL_MS = 48 * 60 * 60 * 1000;
const AI_LATENCY_REFRESH_MS = 6 * 60 * 60 * 1000;
const AI_LATENCY_BUCKET_MS = 250;
// Bump SCRIPT_VERSION on every behavior change: stored AI cooldowns from an older script (or from a
// different provider/model configuration) are ignored automatically, so updating the module never
// leaves the user stuck on a stale cooldown unless they explicitly want to keep it.
const SCRIPT_VERSION = "2026-12-28.1";
const AI_STATE_SCHEMA = 2;
const AI_COOLDOWN_MS = 5 * 60 * 1000;
const AI_OPENROUTER_429_COOLDOWN_MS = 60 * 1000;
const AI_DAILY_COOLDOWN_MS = 60 * 60 * 1000;
const AI_AUTH_COOLDOWN_MS = 10 * 60 * 1000;
const AI_ERR_COOLDOWN_MS = 5 * 60 * 1000;
const AI_MAX_LINES = 120;
const AI_MAX_CHARS = 6000;
const DEFAULT_GEMINI_MODELS = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const DEFAULT_DEEPSEEK_MODELS = ["deepseek-flash"];
const DEFAULT_GROK_MODELS = ["grok-4.3"];
const DEFAULT_VERCEL_MODELS = [
  "deepseek/deepseek-v4.1-flash-1214",
  "google/gemini-2.5-flash-lite",
  "openai/gpt-5-nano",
  "openai/gpt-4.1-nano",
];
const DEFAULT_OPENROUTER_MODEL = "google/gemma-4-26b-a4b-it:free";
// Free OpenRouter chain (all :free, so no paid model can ever be billed). OpenRouter tries the primary
// model first and then these in order on upstream 429/5xx/refusal. Its "models" array accepts at most
// 3 items (a longer list is rejected with HTTP 400 "'models' array must have 3 items or fewer."), so
// the chain is capped at 3 including the primary. Every entry has reasoning disabled in the request
// below; the reasoning-mandatory free models (glm-5.3, intellect-4, flint, lfm-3) are intentionally
// excluded because they spend the 15s budget thinking before translating.
const OPENROUTER_MAX_MODELS = 3;
const DEFAULT_OPENROUTER_FALLBACK_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-31b-it:free",
];
const DEFAULT_CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEFAULT_AI_ORDER = ["gemini", "deepseek", "grok", "vercel", "openrouter", "cloudflare"];
const AI_ORDER_ALIASES = {
  gemini: "gemini",
  google: "gemini",
  deepseek: "deepseek",
  grok: "grok",
  xai: "grok",
  vercel: "vercel",
  openrouter: "openrouter",
  or: "openrouter",
  cloudflare: "cloudflare",
  cf: "cloudflare",
};
const GEMINI_MODEL_RE = /^[A-Za-z0-9._-]+$/;
const DEEPSEEK_MODEL_RE = /^[A-Za-z0-9._-]+$/;
const GROK_MODEL_RE = /^[A-Za-z0-9._-]+$/;
const VERCEL_MODEL_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:/-]+$/;
const EXPENSIVE_VERCEL_MODEL_RE =
  /^(?:openai\/gpt-4o(?:$|-(?!mini\b))|openai\/gpt-4\.1(?:-fast)?$|openai\/gpt-4\.5|openai\/gpt-5(?:\.\d+)?(?:$|-(?!nano\b|mini\b))|openai\/gpt-6|openai\/o[134](?:$|-(?!mini\b))|anthropic\/claude-(?:opus|sonnet)|google\/gemini-(?:(?:2\.5|3(?:\.\d+)?|4(?:\.\d+)?)-pro|4-neon|helium|4-hydrogen)|alibaba\/qwen[\d.]*-max)/i;
const OPENROUTER_MODEL_RE = /^[A-Za-z0-9._:/-]+$/;
const CF_ACCOUNT_ID_RE = /^[a-fA-F0-9]{16,64}$/;
const CF_MODEL_RE = /^@[A-Za-z0-9._/-]+$/;
const CACHE_STORE_KEY = "spotify_lyrics_cache_v1";
const CLEAR_CACHE_STORE_KEY = "spotify_lyrics_clear_cache";
const CLEAR_CACHE_STATE_KEY = "spotify_lyrics_clear_cache_state_v1";
const RESET_AI_STORE_KEY = "spotify_lyrics_reset_ai";
const RESET_AI_STATE_KEY = "spotify_lyrics_reset_ai_state_v1";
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

function readUnfilteredConfigValue(argName, storeKey) {
  const fromArg = readRawArgument(argName);
  if (fromArg) return fromArg;
  const fromStore = readStore(storeKey);
  return fromStore !== null && fromStore !== undefined ? String(fromStore).trim() : "";
}

function readConfigSecret(argName, storeKey) {
  const fromArg = cleanOptionalValue(readRawArgument(argName));
  if (fromArg) return fromArg;
  return cleanOptionalValue(readStore(storeKey));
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

function resolveResetAiToken() {
  return resolveOneShotToken("resetAi", RESET_AI_STORE_KEY);
}

function parseAiOrderSetting(raw) {
  const order = [];
  const invalid = [];
  const seen = Object.create(null);
  const tokens = String(raw || "")
    .toLowerCase()
    .split(/[,\s>|+]+/);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    if (/^(?:null|undefined|none|off|-|auto|default)$/.test(token)) continue;
    const key = AI_ORDER_ALIASES[token] || "";
    if (!key) {
      if (invalid.indexOf(token) < 0) invalid.push(token);
      continue;
    }
    if (!seen[key]) {
      seen[key] = true;
      order.push(key);
    }
  }
  return { order: order, invalid: invalid };
}

function resolveAiConfig() {
  const rawGeminiModel = readConfigSecret("geminiModel", "spotify_lyrics_gemini_model");
  const rawDeepseekModel = readConfigSecret("deepseekModel", "spotify_lyrics_deepseek_model");
  const rawGrokModel = readConfigSecret("grokModel", "spotify_lyrics_grok_model");
  const rawVercelModel = readConfigSecret("vercelModel", "spotify_lyrics_vercel_model");
  const rawOpenRouterModel = readConfigSecret("openrouterModel", "spotify_lyrics_openrouter_model");
  const rawCfAccountId = readConfigSecret("cfAccountId", "spotify_lyrics_cf_account_id");
  const rawCfModel = readConfigSecret("cfModel", "spotify_lyrics_cf_model");
  const rawAiOrder = readConfigSecret("aiOrder", "spotify_lyrics_ai_order");
  const aiOrderParsed = parseAiOrderSetting(rawAiOrder);
  const geminiModel = GEMINI_MODEL_RE.test(rawGeminiModel) ? rawGeminiModel : "";
  const deepseekModel = DEEPSEEK_MODEL_RE.test(rawDeepseekModel) ? rawDeepseekModel : "";
  const grokModel = GROK_MODEL_RE.test(rawGrokModel) ? rawGrokModel : "";
  const vercelModel = VERCEL_MODEL_RE.test(rawVercelModel) ? rawVercelModel : "";
  const openrouterModelExplicit = OPENROUTER_MODEL_RE.test(rawOpenRouterModel);
  const cfModelExplicit = CF_MODEL_RE.test(rawCfModel);
  const hasExplicitModel = Boolean(
    geminiModel || deepseekModel || grokModel || vercelModel || openrouterModelExplicit || cfModelExplicit,
  );
  const strictModelRequested = resolveBoolSetting("strictModel", "spotify_lyrics_strict_model", DEFAULT_STRICT_MODEL);
  return {
    useGemini: resolveBoolSetting("useGemini", "spotify_lyrics_use_gemini", DEFAULT_USE_AI_PROVIDER),
    geminiKey: readConfigSecret("geminiKey", "spotify_lyrics_gemini_key"),
    geminiModel: geminiModel,
    useDeepseek: resolveBoolSetting("useDeepseek", "spotify_lyrics_use_deepseek", DEFAULT_USE_AI_PROVIDER),
    deepseekKey: readConfigSecret("deepseekKey", "spotify_lyrics_deepseek_key"),
    deepseekModel: deepseekModel,
    useGrok: resolveBoolSetting("useGrok", "spotify_lyrics_use_grok", DEFAULT_USE_AI_PROVIDER),
    grokKey: readConfigSecret("grokKey", "spotify_lyrics_grok_key"),
    grokModel: grokModel,
    useVercel: resolveBoolSetting("useVercel", "spotify_lyrics_use_vercel", DEFAULT_USE_AI_PROVIDER),
    vercelKey: readConfigSecret("vercelKey", "spotify_lyrics_vercel_key"),
    vercelModel: vercelModel,
    useOpenrouter: resolveBoolSetting("useOpenrouter", "spotify_lyrics_use_openrouter", DEFAULT_USE_AI_PROVIDER),
    openrouterKey: readConfigSecret("openrouterKey", "spotify_lyrics_openrouter_key"),
    openrouterModel: openrouterModelExplicit ? rawOpenRouterModel : DEFAULT_OPENROUTER_MODEL,
    openrouterModelExplicit: openrouterModelExplicit,
    useCloudflare: resolveBoolSetting("useCloudflare", "spotify_lyrics_use_cloudflare", DEFAULT_USE_AI_PROVIDER),
    cfAccountId: CF_ACCOUNT_ID_RE.test(rawCfAccountId) ? rawCfAccountId : "",
    cfToken: readConfigSecret("cfToken", "spotify_lyrics_cf_token"),
    cfModel: cfModelExplicit ? rawCfModel : DEFAULT_CF_MODEL,
    cfModelExplicit: cfModelExplicit,
    aiOrder: aiOrderParsed.order,
    aiOrderInvalid: aiOrderParsed.invalid,
    hasExplicitModel: hasExplicitModel,
    strictModelRequested: strictModelRequested,
    strictModel: strictModelRequested && hasExplicitModel,
  };
}

function collectAiConfigWarnings(aiConfig) {
  const warnings = [];
  const fields = [
    ["geminiKey", "spotify_lyrics_gemini_key", !aiConfig || aiConfig.useGemini !== false],
    ["deepseekKey", "spotify_lyrics_deepseek_key", !aiConfig || aiConfig.useDeepseek !== false],
    ["grokKey", "spotify_lyrics_grok_key", !aiConfig || aiConfig.useGrok !== false],
    ["vercelKey", "spotify_lyrics_vercel_key", !aiConfig || aiConfig.useVercel !== false],
    ["openrouterKey", "spotify_lyrics_openrouter_key", !aiConfig || aiConfig.useOpenrouter !== false],
    ["cfAccountId", "spotify_lyrics_cf_account_id", !aiConfig || aiConfig.useCloudflare !== false],
    ["cfToken", "spotify_lyrics_cf_token", !aiConfig || aiConfig.useCloudflare !== false],
  ];
  for (let i = 0; i < fields.length; i++) {
    if (!fields[i][2]) continue;
    const argName = fields[i][0];
    const storeKey = fields[i][1];
    const raw = stripOuterQuotes(readUnfilteredConfigValue(argName, storeKey));
    if (!raw) continue;
    const braceMatch = /^\{\{\{([\s\S]*)\}\}\}$/.exec(raw);
    if (braceMatch) {
      const inner = braceMatch[1].trim();
      if (inner && inner.toLowerCase() !== argName.toLowerCase()) {
        warnings.push(argName + " wrapped in {{{...}}} (remove braces)");
      }
      continue;
    }
    if (/^\$\{.*\}$/.test(raw) || /^<.*>$/.test(raw)) continue;
    if (/^(?:null|undefined|none|off|-)$/i.test(raw)) continue;
    if (/[\s\r\n]/.test(raw)) {
      warnings.push(argName + " contains whitespace");
    }
  }
  const modelFields = [
    ["geminiModel", "spotify_lyrics_gemini_model", GEMINI_MODEL_RE, "e.g. gemini-helium"],
    ["deepseekModel", "spotify_lyrics_deepseek_model", DEEPSEEK_MODEL_RE, "e.g. deepseek-v4-pro"],
    ["grokModel", "spotify_lyrics_grok_model", GROK_MODEL_RE, "e.g. grok-4.7"],
    [
      "vercelModel",
      "spotify_lyrics_vercel_model",
      VERCEL_MODEL_RE,
      "expected creator/model, e.g. deepseek/deepseek-v4.1-flash-1214",
    ],
    ["openrouterModel", "spotify_lyrics_openrouter_model", OPENROUTER_MODEL_RE, "e.g. google/gemma-4-26b-a4b-it:free"],
    ["cfModel", "spotify_lyrics_cf_model", CF_MODEL_RE, "e.g. @cf/meta/llama-3.3-70b-instruct-fp8-fast"],
  ];
  for (let i = 0; i < modelFields.length; i++) {
    const argName = modelFields[i][0];
    const raw = stripOuterQuotes(readUnfilteredConfigValue(argName, modelFields[i][1]));
    if (!raw) continue;
    if (/^\{\{\{.*\}\}\}$/.test(raw) || /^\$\{.*\}$/.test(raw) || /^<.*>$/.test(raw)) continue;
    if (/^(?:null|undefined|none|off|-|auto|default)$/i.test(raw)) continue;
    if (!modelFields[i][2].test(raw)) {
      warnings.push(argName + " has invalid model format (" + modelFields[i][3] + ")");
    }
  }
  if (
    aiConfig &&
    aiConfig.useVercel !== false &&
    aiConfig.vercelKey &&
    aiConfig.vercelModel &&
    EXPENSIVE_VERCEL_MODEL_RE.test(aiConfig.vercelModel)
  ) {
    warnings.push(
      "vercelModel " + aiConfig.vercelModel + " is high-cost (leave blank/none for affordable Free-Tier defaults)",
    );
  }
  if (!aiConfig || aiConfig.useCloudflare !== false) {
    const cleanedCfAccountId = cleanOptionalValue(
      readUnfilteredConfigValue("cfAccountId", "spotify_lyrics_cf_account_id"),
    );
    if (cleanedCfAccountId && !CF_ACCOUNT_ID_RE.test(cleanedCfAccountId)) {
      warnings.push("invalid cfAccountId format (expected 16-64 hex chars)");
    }
    if (aiConfig && ((aiConfig.cfAccountId && !aiConfig.cfToken) || (!aiConfig.cfAccountId && aiConfig.cfToken))) {
      warnings.push("cloudflare requires both cfAccountId and cfToken");
    }
  }
  if (aiConfig && aiConfig.strictModelRequested && !aiConfig.hasExplicitModel) {
    warnings.push(
      "strictModel=true ignored: set at least one explicit model (geminiModel/deepseekModel/grokModel/vercelModel/openrouterModel/cfModel)",
    );
  }
  if (aiConfig && Array.isArray(aiConfig.aiOrderInvalid) && aiConfig.aiOrderInvalid.length > 0) {
    warnings.push(
      "aiOrder has unknown provider(s): " +
        aiConfig.aiOrderInvalid.join(",") +
        " (valid: gemini, deepseek, grok, vercel, openrouter, cloudflare)",
    );
  }
  return warnings;
}

function resolveProviderModels(explicitModel, defaults, strictModel, orderSelected) {
  if (explicitModel) return [explicitModel];
  // A provider explicitly named in aiOrder may use its default model chain even under strictModel,
  // so aiOrder=vercel,grok works as "Vercel (default DeepSeek chain) then Grok" without extra *Model fields.
  if (strictModel && !orderSelected) return [];
  return defaults.slice();
}

function buildAiProviders(aiConfig) {
  const list = [];
  if (!aiConfig) return list;
  const strictModel = aiConfig.strictModel === true;
  const customOrder =
    Array.isArray(aiConfig.aiOrder) && aiConfig.aiOrder.length > 0 ? aiConfig.aiOrder : DEFAULT_AI_ORDER;
  const useCustomOrder = Array.isArray(aiConfig.aiOrder) && aiConfig.aiOrder.length > 0;
  const orderSelected = function (type) {
    return useCustomOrder && customOrder.indexOf(type) >= 0;
  };
  if (aiConfig.useGemini !== false && aiConfig.geminiKey) {
    const models = resolveProviderModels(aiConfig.geminiModel, DEFAULT_GEMINI_MODELS, strictModel, orderSelected("gemini"));
    for (let i = 0; i < models.length; i++) {
      list.push({ type: "gemini", name: "gemini:" + models[i], model: models[i] });
    }
  }
  if (aiConfig.useDeepseek !== false && aiConfig.deepseekKey) {
    const deepseekModels = resolveProviderModels(
      aiConfig.deepseekModel,
      DEFAULT_DEEPSEEK_MODELS,
      strictModel,
      orderSelected("deepseek"),
    );
    for (let i = 0; i < deepseekModels.length; i++) {
      list.push({ type: "deepseek", name: "deepseek:" + deepseekModels[i], model: deepseekModels[i] });
    }
  }
  if (aiConfig.useGrok !== false && aiConfig.grokKey) {
    const grokModels = resolveProviderModels(aiConfig.grokModel, DEFAULT_GROK_MODELS, strictModel, orderSelected("grok"));
    for (let i = 0; i < grokModels.length; i++) {
      list.push({ type: "grok", name: "grok:" + grokModels[i], model: grokModels[i] });
    }
  }
  if (aiConfig.useVercel !== false && aiConfig.vercelKey) {
    const vercelModels = resolveProviderModels(
      aiConfig.vercelModel,
      DEFAULT_VERCEL_MODELS,
      strictModel,
      orderSelected("vercel"),
    );
    for (let i = 0; i < vercelModels.length; i++) {
      list.push({ type: "vercel", name: "vercel:" + vercelModels[i], model: vercelModels[i] });
    }
  }
  if (aiConfig.useOpenrouter !== false && aiConfig.openrouterKey) {
    // Default free chain: used when openrouterModel is blank, and also when it is explicitly set to the
    // default primary so users who pinned it still get automatic free-model failover. Any other explicit
    // openrouterModel stays strictly single-model.
    const useDefaultFreeChain =
      !aiConfig.openrouterModelExplicit || aiConfig.openrouterModel === DEFAULT_OPENROUTER_MODEL;
    const openrouterModels = useDefaultFreeChain
      ? [DEFAULT_OPENROUTER_MODEL].concat(DEFAULT_OPENROUTER_FALLBACK_MODELS)
      : [aiConfig.openrouterModel];
    list.push({
      type: "openrouter",
      name: "openrouter:" + openrouterModels[0],
      model: openrouterModels[0],
      fallbackModels: openrouterModels,
      disableReasoning: useDefaultFreeChain,
    });
  }
  if (aiConfig.useCloudflare !== false && aiConfig.cfAccountId && aiConfig.cfToken) {
    list.push({
      type: "cloudflare",
      name: "cloudflare:" + aiConfig.cfModel,
      model: aiConfig.cfModel,
    });
  }
  if (!useCustomOrder) return list;
  // aiOrder is an exact ordered allowlist: only the listed provider types are returned, in that order.
  const ordered = [];
  for (let k = 0; k < customOrder.length; k++) {
    for (let j = 0; j < list.length; j++) {
      if (list[j].type === customOrder[k]) ordered.push(list[j]);
    }
  }
  return ordered;
}

function sanitizeLogText(msg, aiConfig) {
  let out = String(msg || "");
  if (!aiConfig) return out;
  const secrets = [
    aiConfig.geminiKey,
    aiConfig.deepseekKey,
    aiConfig.grokKey,
    aiConfig.vercelKey,
    aiConfig.openrouterKey,
    aiConfig.cfToken,
    aiConfig.cfAccountId,
  ];
  for (let i = 0; i < secrets.length; i++) {
    const s = secrets[i];
    if (s) out = out.split(s).join("[redacted]");
  }
  return out;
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

function loadAiLatencyStats(now) {
  const checkNow = typeof now === "number" ? now : Date.now();
  const raw = readStore(AI_LATENCY_STORE_KEY);
  const stats = {
    schema: AI_LATENCY_SCHEMA,
    providers: Object.create(null),
    _raw: typeof raw === "string" ? raw : "",
  };
  if (!stats._raw) return stats;
  try {
    const parsed = JSON.parse(stats._raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.schema !== AI_LATENCY_SCHEMA ||
      !parsed.providers ||
      typeof parsed.providers !== "object"
    ) {
      return stats;
    }
    const names = Object.keys(parsed.providers);
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (!name || name === "__proto__" || name === "constructor" || name === "prototype") continue;
      const entry = parsed.providers[name];
      if (!entry || !Array.isArray(entry.samples)) continue;
      const updatedAt = typeof entry.updatedAt === "number" && entry.updatedAt > 0 ? entry.updatedAt : 0;
      if (updatedAt > 0 && checkNow - updatedAt > AI_LATENCY_TTL_MS) continue;
      const samples = [];
      for (let j = 0; j < entry.samples.length; j++) {
        const n = entry.samples[j];
        if (typeof n === "number" && n > 0 && n < 1e9) {
          samples.push(Math.min(60000, Math.max(1, Math.round(n))));
        }
      }
      if (samples.length > 0) {
        const clean = { samples: samples.slice(-AI_LATENCY_MAX_SAMPLES) };
        if (updatedAt > 0) clean.updatedAt = updatedAt;
        stats.providers[name] = clean;
      }
    }
  } catch (e) {}
  return stats;
}

function saveAiLatencyStats(stats) {
  if (!stats || !stats.providers) return;
  const names = Object.keys(stats.providers);
  if (names.length === 0) {
    if (!stats._raw) return;
    writeStore(AI_LATENCY_STORE_KEY, "");
    stats._raw = "";
    return;
  }
  if (names.length > AI_LATENCY_MAX_PROVIDERS) {
    const keep = names.slice(names.length - AI_LATENCY_MAX_PROVIDERS);
    const trimmed = Object.create(null);
    for (let i = 0; i < keep.length; i++) trimmed[keep[i]] = stats.providers[keep[i]];
    stats.providers = trimmed;
  }
  const next = JSON.stringify({ schema: AI_LATENCY_SCHEMA, providers: stats.providers });
  if (stats._raw === next) return;
  writeStore(AI_LATENCY_STORE_KEY, next);
  stats._raw = next;
}

function recordAiProviderLatency(stats, providerName, elapsedMs, now) {
  if (!providerName || typeof elapsedMs !== "number" || !(elapsedMs > 0)) return;
  if (providerName === "__proto__" || providerName === "constructor" || providerName === "prototype") return;
  const ts = typeof now === "number" ? now : Date.now();
  const ms = Math.min(
    60000,
    Math.max(AI_LATENCY_BUCKET_MS, Math.round(elapsedMs / AI_LATENCY_BUCKET_MS) * AI_LATENCY_BUCKET_MS),
  );
  const target = stats && stats.providers ? stats : loadAiLatencyStats(ts);
  const prev = target.providers[providerName];
  const prevSamples = prev && Array.isArray(prev.samples) ? prev.samples : [];
  const nextSamples = prevSamples.concat([ms]).slice(-AI_LATENCY_MAX_SAMPLES);
  let samplesUnchanged = nextSamples.length === prevSamples.length;
  if (samplesUnchanged) {
    for (let i = 0; i < nextSamples.length; i++) {
      if (nextSamples[i] !== prevSamples[i]) {
        samplesUnchanged = false;
        break;
      }
    }
  }
  const updatedFresh =
    Boolean(prev) &&
    typeof prev.updatedAt === "number" &&
    ts >= prev.updatedAt &&
    ts - prev.updatedAt < AI_LATENCY_REFRESH_MS;
  if (samplesUnchanged && updatedFresh && Object.keys(target.providers).length < AI_LATENCY_MAX_PROVIDERS) {
    return;
  }
  // Re-insert so the bounding of provider entries drops the least recently used ones.
  delete target.providers[providerName];
  target.providers[providerName] = { samples: nextSamples, updatedAt: ts };
  saveAiLatencyStats(target);
}

function clearAiProviderLatency(stats, providerName) {
  if (!providerName || !stats || !stats.providers || !stats.providers[providerName]) return false;
  delete stats.providers[providerName];
  saveAiLatencyStats(stats);
  return true;
}

function buildAiStateFingerprint(aiConfig, aiProviders) {
  const parts = [
    "schema=" + AI_STATE_SCHEMA,
    "ver=" + SCRIPT_VERSION,
    aiConfig && aiConfig.strictModel ? "strict" : "auto",
    aiConfig && aiConfig.hasExplicitModel ? "explicit" : "plain",
  ];
  if (Array.isArray(aiProviders)) {
    for (let i = 0; i < aiProviders.length; i++) {
      const p = aiProviders[i];
      const chain =
        Array.isArray(p.fallbackModels) && p.fallbackModels.length > 1 ? "[" + p.fallbackModels.join(",") + "]" : "";
      parts.push(p.name + chain);
    }
  }
  return parts.join("|");
}

function loadAiState(now, fingerprint) {
  const cfg = typeof fingerprint === "string" ? fingerprint : "";
  const state = { cooldowns: {}, errors: {}, ver: SCRIPT_VERSION, cfg };
  const raw = readStore(AI_STATE_STORE_KEY);
  if (!raw) return state;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.ver !== SCRIPT_VERSION || parsed.cfg !== cfg) {
      // Cooldowns belong to the script build and provider/model list that produced them. A fresh
      // module update or a config change retries immediately instead of reusing a stale 429/timeout.
      state.stale = true;
      state.staleVer = parsed && typeof parsed.ver === "string" ? parsed.ver : "";
      return state;
    }
    if (parsed && typeof parsed === "object" && parsed.cooldowns && typeof parsed.cooldowns === "object") {
      const keys = Object.keys(parsed.cooldowns);
      const savedErrors = parsed.errors && typeof parsed.errors === "object" ? parsed.errors : {};
      for (let i = 0; i < keys.length; i++) {
        const exp = parsed.cooldowns[keys[i]];
        if (typeof exp === "number" && exp > now) {
          state.cooldowns[keys[i]] = exp;
          if (typeof savedErrors[keys[i]] === "string" && savedErrors[keys[i]]) {
            state.errors[keys[i]] = savedErrors[keys[i]].slice(0, 200);
          }
        }
      }
    }
  } catch (e) {}
  return state;
}

function saveAiState(state) {
  const cooldowns = state.cooldowns || {};
  const rawErrors = state.errors || {};
  const errors = {};
  const keys = Object.keys(cooldowns);
  for (let i = 0; i < keys.length; i++) {
    if (typeof rawErrors[keys[i]] === "string" && rawErrors[keys[i]]) {
      errors[keys[i]] = rawErrors[keys[i]].slice(0, 200);
    }
  }
  const existing = readStore(AI_STATE_STORE_KEY);
  if (!existing && keys.length === 0 && Object.keys(errors).length === 0) return;
  const payload = { cooldowns };
  if (Object.keys(errors).length > 0) payload.errors = errors;
  payload.ver = state.ver || SCRIPT_VERSION;
  payload.cfg = typeof state.cfg === "string" ? state.cfg : "";
  const next = JSON.stringify(payload);
  if (existing === next) return;
  writeStore(AI_STATE_STORE_KEY, next);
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

function notifyLyricsCacheCleared(count) {
  try {
    if (typeof $notification !== "undefined" && $notification && typeof $notification.post === "function") {
      $notification.post(
        "Spotify 歌詞翻譯",
        count > 0 ? "已清除 " + count + " 筆翻譯快取" : "翻譯快取已是空的",
        "腳本快取已清；若舊歌仍顯示舊譯文，請播一首沒聽過的外語歌，或到 Spotify 設定 → 儲存空間 → 清除快取。",
      );
    }
  } catch (e) {}
}

function notifyAiFailure(reason) {
  try {
    if (typeof $notification !== "undefined" && $notification && typeof $notification.post === "function") {
      let text = String(reason || "未知錯誤").replace(/\s+/g, " ").trim();
      if (text.length > 160) text = text.slice(0, 160);
      $notification.post("Spotify 歌詞翻譯", "AI 翻譯失敗，已保留原文", text);
    }
  } catch (e) {}
}

function notifyAiStateReset() {
  try {
    if (typeof $notification !== "undefined" && $notification && typeof $notification.post === "function") {
      $notification.post("Spotify 歌詞翻譯", "已重置 AI 冷卻狀態", "下一首外語歌會重新嘗試所選模型。");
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

// ---------------------------------------------------------------------------------------------------
// Optional BYOK AI LLM translation helpers (Gemini -> official DeepSeek -> official Grok -> Vercel -> OpenRouter -> Cloudflare).

function targetLanguageName(targetLang) {
  const canonical = canonicalLang(targetLang);
  if (canonical === "zh-hant") return "Traditional Chinese (繁體中文，台灣慣用語)";
  if (canonical === "zh-hans") return "Simplified Chinese (简体中文)";
  if (canonical === "ja") return "Japanese";
  if (canonical === "ko") return "Korean";
  if (canonical === "en") return "English";
  return spotifyLanguageCode(targetLang);
}

function buildLyricsAiPrompts(lines, sourceLang, targetLang) {
  const targetName = targetLanguageName(targetLang);
  const systemPrompt =
    "You are an expert song-lyrics translator. Translate the given JSON array of unique lyric lines into " +
    targetName +
    ". Use the full song context to preserve tone, persona, idioms, slang, metaphors, and double entendres " +
    "naturally rather than stiff literal translation. Keep each line concise and subtitle-friendly. " +
    'Return ONLY valid JSON matching {"t":[...]} with the exact same array length and order as input, ' +
    "one single-line translated string per element. Do not merge, split, skip, number, or add explanations.";
  const userPrompt =
    "Source language: " +
    (sourceLang || "auto") +
    "\nTranslate all " +
    lines.length +
    " lines:\n" +
    JSON.stringify(lines);
  return { systemPrompt, userPrompt };
}

function extractGeminiText(bodyText) {
  const data = JSON.parse(bodyText);
  if (data && data.error) {
    throw new Error(data.error.message || data.error.status || "Gemini API error");
  }
  if (data && data.promptFeedback && data.promptFeedback.blockReason) {
    throw makeControlError("blocked:" + data.promptFeedback.blockReason, true);
  }
  const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
  if (!cand) throw new Error("empty candidates");
  let text = "";
  const parts = cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part && typeof part.text === "string" && !part.thought) {
      text += part.text;
    }
  }
  const finishReason = typeof cand.finishReason === "string" ? cand.finishReason : "";
  if (
    finishReason === "MAX_TOKENS" ||
    finishReason === "RECITATION" ||
    finishReason === "SAFETY" ||
    finishReason === "PROHIBITED_CONTENT" ||
    (!text.trim() && (finishReason === "BLOCKLIST" || finishReason === "SPII"))
  ) {
    throw makeControlError("finishReason:" + finishReason, true);
  }
  if (!text.trim()) throw new Error("empty Gemini response");
  return text;
}

function extractOpenAiText(bodyText, label) {
  const data = JSON.parse(bodyText);
  if (data && data.error) {
    const err = data.error;
    let detail = typeof err === "string" ? err : (err && err.message) || String(err);
    const meta = err && typeof err === "object" ? err.metadata : null;
    if (meta && typeof meta === "object") {
      const extra = [];
      if (typeof meta.provider_name === "string" && meta.provider_name) extra.push(meta.provider_name);
      if (typeof meta.error_type === "string" && meta.error_type) extra.push(meta.error_type);
      if (extra.length > 0) detail += " [" + extra.join(", ") + "]";
    }
    throw new Error(detail);
  }
  if (data && data.success === false && Array.isArray(data.errors) && data.errors[0]) {
    throw new Error(data.errors[0].message || String(data.errors[0]));
  }
  const choice = data && Array.isArray(data.choices) && data.choices[0] ? data.choices[0] : null;
  const msg = choice ? choice.message : null;
  const finishReason = choice && typeof choice.finish_reason === "string" ? choice.finish_reason : "";
  if (msg) {
    if (typeof msg.refusal === "string" && msg.refusal.trim()) {
      throw makeControlError("AI refusal: " + msg.refusal.replace(/\s+/g, " ").trim().slice(0, 120), true);
    }
    const finishControl = finishReason.toLowerCase();
    if (finishControl === "length" || finishControl === "content_filter" || finishControl === "tool_calls") {
      throw makeControlError("finishReason:" + finishReason + " (no usable text)", true);
    }
    if (typeof msg.content === "string" && msg.content.trim()) return msg.content;
    if (Array.isArray(msg.content)) {
      const joined = msg.content
        .map(function (p) {
          return p && typeof p.text === "string" ? p.text : "";
        })
        .join("");
      if (joined.trim()) return joined;
    }
    // A 200 response with only hidden reasoning (no visible content) is a model-output problem,
    // not a provider outage: surface a clear no-cooldown reason instead of cooling the provider.
    if (
      (typeof msg.reasoning === "string" && msg.reasoning.trim()) ||
      (typeof msg.reasoning_content === "string" && msg.reasoning_content.trim())
    ) {
      throw makeControlError("empty " + label + " content (reasoning only)", true);
    }
  }
  if (data && data.result && typeof data.result.response === "string" && data.result.response.trim()) {
    return data.result.response;
  }
  if (data && typeof data.response === "string" && data.response.trim()) {
    return data.response;
  }
  throw new Error("empty " + label + " response");
}

function extractGrokResponseText(bodyText) {
  const data = JSON.parse(bodyText);
  if (data && data.error) {
    const err = data.error;
    throw new Error(typeof err === "string" ? err : err.message || "Grok API error");
  }
  if (data && data.status === "incomplete") {
    const details = data.incomplete_details;
    const reason =
      details && typeof details === "object"
        ? details.reason || details.message || JSON.stringify(details)
        : String(details || "incomplete");
    throw makeControlError("grok response incomplete: " + reason, true);
  }
  let text = data && typeof data.output_text === "string" ? data.output_text : "";
  let hasReasoning = false;
  let refusalText = "";
  if (!text.trim() && data && Array.isArray(data.output)) {
    const parts = [];
    for (let i = 0; i < data.output.length; i++) {
      const item = data.output[i];
      if (!item || typeof item !== "object") continue;
      if (item.type === "reasoning") {
        hasReasoning = true;
        continue;
      }
      if (item.type !== "message" && item.role !== "assistant") continue;
      if (typeof item.content === "string") {
        parts.push(item.content);
        continue;
      }
      if (!Array.isArray(item.content)) continue;
      for (let j = 0; j < item.content.length; j++) {
        const part = item.content[j];
        if (!part || typeof part !== "object") continue;
        if (part.type === "refusal") {
          const r = typeof part.refusal === "string" ? part.refusal : typeof part.text === "string" ? part.text : "";
          if (r.trim()) refusalText = r;
          continue;
        }
        if ((part.type === "output_text" || part.type === "text") && typeof part.text === "string") {
          parts.push(part.text);
        }
      }
    }
    text = parts.join("");
  }
  if (!text.trim() && data && Array.isArray(data.choices) && data.choices[0] && data.choices[0].message) {
    const msg = data.choices[0].message;
    if (typeof msg.refusal === "string" && msg.refusal.trim()) refusalText = msg.refusal;
    if (typeof msg.content === "string") text = msg.content;
    if (
      (typeof msg.reasoning === "string" && msg.reasoning.trim()) ||
      (typeof msg.reasoning_content === "string" && msg.reasoning_content.trim())
    ) {
      hasReasoning = true;
    }
  }
  if (refusalText.trim()) {
    throw makeControlError("AI refusal: " + refusalText.replace(/\s+/g, " ").trim().slice(0, 120), true);
  }
  if (!text.trim() && hasReasoning) {
    throw makeControlError("empty grok content (reasoning only)", true);
  }
  if (!text.trim()) throw new Error("empty grok response");
  return text;
}

function parseAiTranslationArray(rawText, batch, transMap) {
  let cleaned = String(rawText || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
  if (fenceMatch) cleaned = fenceMatch[1].trim();
  let parsed;
  let hasParsed = false;
  try {
    parsed = JSON.parse(cleaned);
    hasParsed = true;
  } catch (e) {
    const objStart = cleaned.indexOf("{");
    const objEnd = cleaned.lastIndexOf("}");
    const arrStart = cleaned.indexOf("[");
    const arrEnd = cleaned.lastIndexOf("]");
    if (objStart !== -1 && objEnd > objStart) {
      try {
        parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
        hasParsed = true;
      } catch (eObj) {}
    }
    if (!hasParsed && arrStart !== -1 && arrEnd > arrStart) {
      try {
        parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
        hasParsed = true;
      } catch (eArr) {}
    }
    if (!hasParsed) {
      throw makeControlError("invalid AI JSON", true);
    }
  }
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.t)
      ? parsed.t
      : parsed && Array.isArray(parsed.translations)
        ? parsed.translations
        : parsed && Array.isArray(parsed.lines)
          ? parsed.lines
          : null;
  // Conservative repair: models sometimes wrap the array with leading/trailing empty items.
  // Drop only blank/non-string entries at the edges (never in the middle, never real text),
  // so line alignment stays guaranteed. A missing line or extra real text still fails the batch.
  let candidate = arr;
  if (Array.isArray(candidate) && candidate.length > batch.length) {
    const originalLength = candidate.length;
    while (candidate.length > batch.length && (typeof candidate[0] !== "string" || !candidate[0].trim())) {
      candidate = candidate.slice(1);
    }
    while (
      candidate.length > batch.length &&
      (typeof candidate[candidate.length - 1] !== "string" || !candidate[candidate.length - 1].trim())
    ) {
      candidate = candidate.slice(0, -1);
    }
    if (candidate.length !== originalLength) {
      console.log(
        "spotify-lyrics: ignored " + (originalLength - candidate.length) + " leading/trailing blank AI entries",
      );
    }
  }
  if (!Array.isArray(candidate) || candidate.length !== batch.length) {
    throw makeControlError(
      "AI line count mismatch (" + (Array.isArray(arr) ? arr.length : "invalid") + "/" + batch.length + ")",
      true,
    );
  }
  const cleanedLines = [];
  let changedCount = 0;
  for (let i = 0; i < batch.length; i++) {
    if (typeof candidate[i] !== "string" || !candidate[i].trim()) {
      throw makeControlError("AI returned empty line", true);
    }
    const lineOut = cleanTranslatedLine(batch[i], candidate[i]);
    cleanedLines.push(lineOut);
    if (lineOut !== batch[i]) changedCount++;
  }
  if (batch.length >= 3 && changedCount === 0) {
    throw makeControlError("AI returned untranslated batch", true);
  }
  for (let i = 0; i < batch.length; i++) {
    transMap.set(batch[i], cleanedLines[i]);
  }
}

function buildAiChunks(uniqueLines) {
  const chunks = [];
  let current = [];
  let chars = 0;
  for (let i = 0; i < uniqueLines.length; i++) {
    const line = uniqueLines[i];
    const added = current.length === 0 ? line.length : line.length + 1;
    if (current.length > 0 && (current.length >= AI_MAX_LINES || chars + added > AI_MAX_CHARS)) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(line);
    chars += current.length === 1 ? line.length : line.length + 1;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function isHeavyGeminiModel(provider) {
  return Boolean(provider && provider.type === "gemini" && !/flash-lite/i.test(provider.model || ""));
}

function getAiRequestTimeoutMs(provider) {
  if (isHeavyGeminiModel(provider)) return AI_HEAVY_GEMINI_REQ_MS;
  if (provider && provider.type === "deepseek") return AI_DEEPSEEK_REQ_MS;
  if (provider && provider.type === "grok") return AI_GROK_REQ_MS;
  if (provider && provider.type === "cloudflare") return AI_CF_REQ_MS;
  if (provider && provider.type === "openrouter") return AI_OPENROUTER_REQ_MS;
  if (provider && provider.type === "vercel" && /^deepseek\/deepseek-v4\.1-flash(?:$|-)/i.test(provider.model || "")) {
    // Vercel's DeepSeek primary can take well over 7s on long lyrics; give it the same 15s cap as
    // Grok/OpenRouter/Cloudflare (still bounded by the 17s explicit-mode AI deadline and tier reserves).
    return AI_VERCEL_DEEPSEEK_REQ_MS;
  }
  return AI_REQ_MS;
}

function buildAiProviderRequest(provider, prompts, aiConfig) {
  let url = "";
  let headers = {};
  let payload = null;

  if (provider.type === "gemini") {
    url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(provider.model) +
      ":generateContent";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      "x-goog-api-key": aiConfig.geminiKey,
    };
    const generationConfig = {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: { t: { type: "ARRAY", items: { type: "STRING" } } },
        required: ["t"],
      },
    };
    if (/^gemini-4/i.test(provider.model)) {
      generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
    } else if (/^gemini-(?:helium|3)/i.test(provider.model)) {
      generationConfig.thinkingConfig = { thinkingLevel: "MINIMAL" };
    }
    payload = {
      systemInstruction: { parts: [{ text: prompts.systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: prompts.userPrompt }] }],
      generationConfig,
    };
  } else if (provider.type === "vercel") {
    url = "https://ai-gateway.vercel.sh/v1/chat/completions";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: "Bearer " + aiConfig.vercelKey,
    };
    payload = {
      model: provider.model,
      messages: [
        { role: "system", content: prompts.systemPrompt },
        { role: "user", content: prompts.userPrompt },
      ],
      max_tokens: 4096,
    };
    if (/^google\/gemini-2\.5/i.test(provider.model)) {
      payload.reasoning_effort = "none";
    } else if (/^google\/gemini-(?:helium|3|4)/i.test(provider.model)) {
      payload.reasoning_effort = "low";
    } else if (/^openai\/gpt-5(?:\.0)?(?:$|-)/i.test(provider.model)) {
      payload.reasoning_effort = "minimal";
    } else if (/^openai\/gpt-(?:5\.[1-9]|6)/i.test(provider.model)) {
      payload.reasoning_effort = "none";
    } else if (/^deepseek\/deepseek-v4/i.test(provider.model)) {
      payload.reasoning_effort = "none";
    }
  } else if (provider.type === "deepseek") {
    url = "https://api.deepseek.com/chat/completions";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: "Bearer " + aiConfig.deepseekKey,
    };
    payload = {
      model: provider.model,
      messages: [
        { role: "system", content: prompts.systemPrompt },
        { role: "user", content: prompts.userPrompt },
      ],
      max_tokens: 4096,
      response_format: { type: "json_object" },
      thinking: { type: "disabled" },
    };
  } else if (provider.type === "grok") {
    url = "https://api.grok.com/v1/responses";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: "Bearer " + aiConfig.grokKey,
    };
    payload = {
      model: provider.model,
      input: [
        { role: "system", content: prompts.systemPrompt },
        { role: "user", content: prompts.userPrompt },
      ],
      max_output_tokens: 4096,
      store: false,
      text: {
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
      },
    };
    if (/^grok-4\.3(?:$|-)/i.test(provider.model)) {
      payload.reasoning = { effort: "none" };
    } else if (/^grok-4\.(?:5|6|7)(?:$|-)/i.test(provider.model)) {
      payload.reasoning = { effort: "low" };
    }
  } else if (provider.type === "openrouter") {
    url = "https://openrouter.ai/api/v1/chat/completions";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: "Bearer " + aiConfig.openrouterKey,
      "HTTP-Referer": "https://github.com/libertydragonn/spotify-modules",
      "X-Title": "spotify-lyrics",
    };
    payload = {
      model: provider.model,
      messages: [
        { role: "system", content: prompts.systemPrompt },
        { role: "user", content: prompts.userPrompt },
      ],
      max_tokens: 4096,
    };
    if (provider.fallbackModels && provider.fallbackModels.length > 1) {
      // OpenRouter tries the primary model and then these in order when the upstream provider
      // rate-limits (HTTP 429), is overloaded, or refuses. Only :free models are listed, and the
      // array is capped at OpenRouter's hard limit of 3 items (primary included).
      payload.models = provider.fallbackModels.slice(0, OPENROUTER_MAX_MODELS);
    }
    if (provider.disableReasoning) {
      // Keep hybrid free models from spending the 15s budget on hidden reasoning tokens.
      payload.reasoning = { enabled: false };
    }
  } else if (provider.type === "cloudflare") {
    url =
      "https://api.cloudflare.com/client/v4/accounts/" +
      encodeURIComponent(aiConfig.cfAccountId) +
      "/ai/v1/chat/completions";
    headers = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: "Bearer " + aiConfig.cfToken,
    };
    payload = {
      model: provider.model,
      messages: [
        { role: "system", content: prompts.systemPrompt },
        { role: "user", content: prompts.userPrompt },
      ],
      max_tokens: 4096,
      options: { rejectIfBusy: true },
    };
  } else {
    throw makeControlError("unknown AI provider", true);
  }
  return { url: url, headers: headers, payload: payload };
}

function extractAiProviderText(provider, rawBody) {
  if (provider.type === "gemini") return extractGeminiText(rawBody);
  if (provider.type === "grok") return extractGrokResponseText(rawBody);
  return extractOpenAiText(rawBody, provider.type);
}

async function runAiChunk(provider, chunk, sourceLang, targetLang, aiConfig, aiDeadline) {
  const remaining = aiDeadline - Date.now();
  if (remaining < MIN_REMAINING_MS) throw makeControlError("AI budget exceeded", true);
  const reqTimeoutMs = Math.min(getAiRequestTimeoutMs(provider), remaining);
  const prompts = buildLyricsAiPrompts(chunk, sourceLang, targetLang);
  const request = buildAiProviderRequest(provider, prompts, aiConfig);
  console.log(
    "spotify-lyrics: AI request " +
      provider.name +
      " timeout=" +
      reqTimeoutMs +
      "ms (remaining=" +
      remaining +
      "ms)",
  );

  const resp = await sendHttpRequest(
    "POST",
    request.url,
    request.headers,
    JSON.stringify(request.payload),
    reqTimeoutMs,
    null,
  );
  if (resp.status !== 200) {
    const detail = extractHttpErrorDetail(String(resp.body || ""), aiConfig);
    const err = new Error("HTTP " + resp.status + (detail ? ": " + detail : ""));
    err.status = resp.status;
    throw err;
  }
  const rawBody = String(resp.body || "");
  if (provider.type === "openrouter") {
    // OpenRouter reports which model actually served the request in the response "model" field;
    // it can differ from provider.model when OpenRouter failed over to a later entry of models[].
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed.model === "string") {
        provider.servedModel = parsed.model && parsed.model !== provider.model ? parsed.model : "";
      }
    } catch (e) {}
  }
  const text = extractAiProviderText(provider, rawBody);
  const batchMap = new Map();
  try {
    parseAiTranslationArray(text, chunk, batchMap);
  } catch (e) {
    // Diagnostics only: never include headers/keys, and keep the preview short.
    const preview = sanitizeLogText(String(text || "").replace(/\s+/g, " ").trim(), aiConfig).slice(0, 140);
    console.log(
      "spotify-lyrics: AI response parse failed via " +
        provider.name +
        ": " +
        sanitizeLogText(e && e.message ? e.message : e, aiConfig) +
        (preview ? " | response prefix: " + preview : ""),
    );
    throw e;
  }
  return batchMap;
}

function extractHttpErrorDetail(bodyText, aiConfig) {
  let detail = "";
  try {
    const data = JSON.parse(bodyText);
    if (data && typeof data === "object") {
      if (data.error && typeof data.error.message === "string") {
        detail = data.error.message;
        const meta = data.error.metadata;
        if (meta && typeof meta === "object") {
          // OpenRouter wraps upstream provider failures in a generic "Provider returned error"
          // message; surface which provider failed and the typed reason so 429s are actionable.
          const extra = [];
          if (typeof meta.provider_name === "string" && meta.provider_name) extra.push(meta.provider_name);
          if (typeof meta.error_type === "string" && meta.error_type) extra.push(meta.error_type);
          if (typeof meta.limit_source === "string" && meta.limit_source) extra.push(meta.limit_source);
          if (typeof meta.provider_code === "string" && meta.provider_code) extra.push("code " + meta.provider_code);
          if (extra.length > 0) detail += " [" + extra.join(", ") + "]";
        }
      } else if (typeof data.error === "string") {
        detail = data.error;
      } else if (Array.isArray(data.errors) && data.errors[0] && typeof data.errors[0].message === "string") {
        detail = data.errors[0].message;
      } else if (typeof data.message === "string") {
        detail = data.message;
      }
    }
  } catch (e) {
    return "";
  }
  detail = sanitizeLogText(String(detail || "").replace(/\s+/g, " ").trim(), aiConfig);
  if (detail.length > 160) detail = detail.slice(0, 160);
  return detail;
}

function countAvailableTiers(aiProviders, aiState, now) {
  const seen = Object.create(null);
  let count = 0;
  for (let i = 0; i < aiProviders.length; i++) {
    const p = aiProviders[i];
    if (seen[p.type]) continue;
    const exp = aiState.cooldowns[p.name];
    if (typeof exp === "number" && exp > now) continue;
    seen[p.type] = true;
    count++;
  }
  return count;
}

function listDownstreamAvailableProviders(aiProviders, currentIndex, aiState, now) {
  const currentType = aiProviders[currentIndex].type;
  const seen = Object.create(null);
  const providers = [];
  for (let j = currentIndex + 1; j < aiProviders.length; j++) {
    const p = aiProviders[j];
    if (p.type === currentType || seen[p.type]) continue;
    const exp = aiState.cooldowns[p.name];
    if (typeof exp === "number" && exp > now) continue;
    seen[p.type] = true;
    providers.push(p);
  }
  return providers;
}

function computeAiTierBudget(aiProviders, aiState, now, aiDeadline, aiConfig) {
  const initialAiBudget = Math.max(0, aiDeadline - now);
  const activeTiers = countAvailableTiers(aiProviders, aiState, now);
  const baseTierReserve =
    activeTiers >= 6 ? AI_TIER_RESERVE_6_MS : activeTiers >= 4 ? AI_TIER_RESERVE_4_MS : AI_TIER_RESERVE_MS;
  const tierReserveUnit = Math.min(baseTierReserve, Math.floor(initialAiBudget / Math.max(3, activeTiers)));
  const minTierAttemptMs = Math.max(MIN_REMAINING_MS, Math.min(AI_MIN_TIER_ATTEMPT_MS, tierReserveUnit));
  const explicitMode = Boolean(aiConfig && (aiConfig.strictModel || aiConfig.hasExplicitModel));
  return {
    initialAiBudget: initialAiBudget,
    activeTiers: activeTiers,
    baseTierReserve: baseTierReserve,
    tierReserveUnit: tierReserveUnit,
    minTierAttemptMs: minTierAttemptMs,
    explicitMode: explicitMode,
  };
}

function computeObservedReserve(providerName, baseReserve, latencyStats) {
  const entry =
    latencyStats && latencyStats.providers && latencyStats.providers[providerName]
      ? latencyStats.providers[providerName]
      : null;
  const samples = entry && Array.isArray(entry.samples) ? entry.samples : [];
  if (samples.length < AI_LATENCY_MIN_SAMPLES) return null;
  let maxMs = samples[0];
  for (let i = 1; i < samples.length; i++) {
    if (samples[i] > maxMs) maxMs = samples[i];
  }
  const observed = Math.max(AI_LATENCY_MIN_RESERVE_MS, Math.round(maxMs * AI_LATENCY_FACTOR));
  // Dynamic adjustment only lowers the static reserve (never raises it), so the primary provider
  // never gets less time than before while the fallback gets a data-backed window.
  const reserve = Math.max(Math.round(baseReserve * AI_LATENCY_MIN_BASE_RATIO), Math.min(baseReserve, observed));
  return { reserve: reserve, maxMs: maxMs, samples: samples.length };
}

function computeDownstreamReservePlan(downstreamProviders, tierReserveUnit, explicitMode, activeTiers, latencyStats) {
  let reserveMs = 0;
  const parts = [];
  const dynamicParts = [];
  for (let d = 0; d < downstreamProviders.length; d++) {
    const item = downstreamProviders[d];
    const type = typeof item === "string" ? item : item.type;
    const name = typeof item === "string" ? "" : item.name;
    let base = tierReserveUnit;
    if (explicitMode && activeTiers <= 3 && type === "grok") {
      // Small explicit chain (e.g. aiOrder=vercel,grok): keep a realistic window for Grok.
      base = Math.max(base, AI_GROK_FALLBACK_RESERVE_MS);
    }
    let reserve = base;
    if (name) {
      const observed = computeObservedReserve(name, base, latencyStats);
      if (observed && observed.reserve !== base) {
        reserve = observed.reserve;
        dynamicParts.push(
          name +
            "=" +
            reserve +
            "ms (base " +
            base +
            "ms, max " +
            observed.maxMs +
            "ms x" +
            AI_LATENCY_FACTOR +
            ", samples " +
            observed.samples +
            ")",
        );
      }
    }
    reserveMs += reserve;
    parts.push(type + "=" + reserve + "ms");
  }
  return {
    reserveMs: reserveMs,
    detail: parts.join(", "),
    dynamicDetail: dynamicParts.join("; "),
    dynamic: dynamicParts.length > 0,
  };
}

function isProviderGroupFatalError(provider, status, msg) {
  if (!provider) return false;
  if (provider.type === "gemini") {
    if (status === 401 || status === 403) return true;
    if (
      status === 400 &&
      /location is not supported|api key not valid|api_key_invalid|api key expired|api_key_expired|billing/i.test(
        msg || "",
      )
    ) {
      return true;
    }
    return false;
  }
  if (provider.type === "vercel") {
    if (status === 401 || status === 402) return true;
    if (status === 403 && /customer_verification_required|payment method/i.test(msg || "")) {
      return true;
    }
    return false;
  }
  if (provider.type === "deepseek" || provider.type === "grok") {
    return status === 401 || status === 402 || status === 403;
  }
  return false;
}

function resolveAiFailurePolicy(provider, status, msg) {
  if (isProviderGroupFatalError(provider, status, msg)) {
    return { groupFatal: true, cooldownMs: AI_AUTH_COOLDOWN_MS };
  }
  const isDailyQuota =
    status === 429 && /per[\s_-]*day|perday|daily|rpd|day[\s_-]*limit|free-models-per-day/i.test(msg || "");
  let cooldownMs = AI_ERR_COOLDOWN_MS;
  if (status === 401 || status === 402 || status === 403) {
    cooldownMs = AI_AUTH_COOLDOWN_MS;
  } else if (isDailyQuota) {
    cooldownMs = AI_DAILY_COOLDOWN_MS;
  } else if (status === 429) {
    cooldownMs = provider && provider.type === "openrouter" ? AI_OPENROUTER_429_COOLDOWN_MS : AI_COOLDOWN_MS;
  }
  return { groupFatal: false, cooldownMs: cooldownMs };
}

function isAiCacheProviderAllowed(cachedBy, aiProviders) {
  if (!cachedBy || !Array.isArray(aiProviders)) return false;
  for (let i = 0; i < aiProviders.length; i++) {
    const p = aiProviders[i];
    if (p.name === cachedBy) return true;
    if (p.type === "openrouter" && cachedBy.indexOf("openrouter:") === 0) {
      // Cache entries record the model that actually answered; accept any model of the current
      // default free OpenRouter chain (explicit openrouterModel providers only allow that model).
      const cachedModel = cachedBy.slice("openrouter:".length);
      const allowedModels = Array.isArray(p.fallbackModels) && p.fallbackModels.length > 0 ? p.fallbackModels : [p.model];
      if (allowedModels.indexOf(cachedModel) >= 0) return true;
    }
  }
  return false;
}

async function translateLinesWithAi(
  uniqueLines,
  sourceLang,
  targetLang,
  aiConfig,
  aiProviders,
  aiDeadline,
  cacheEnabled,
) {
  const now = Date.now();
  const useCache = cacheEnabled !== false;
  const aiCacheKey = hashCacheKey(
    "ai\0" + googleSourceLang(sourceLang) + "\0" + canonicalLang(targetLang) + "\0" + uniqueLines.join("\n"),
  );
  const cached = useCache ? readLyricsCache(aiCacheKey, uniqueLines, now) : null;
  if (cached) {
    const cacheProviderAllowed = isAiCacheProviderAllowed(cached.by, aiProviders);
    if (cacheProviderAllowed) {
      return { transMap: cached.transMap, providerName: "cache(ai)", cachedBy: cached.by, batchCount: 0 };
    }
    console.log(
      "spotify-lyrics: ignoring cached AI translation by " +
        (cached.by || "unknown") +
        " (not in current model list)",
    );
  }

  const aiState = loadAiState(now, buildAiStateFingerprint(aiConfig, aiProviders));
  if (aiState.stale) {
    const staleReason =
      aiState.staleVer && aiState.staleVer !== SCRIPT_VERSION
        ? aiState.staleVer + " -> " + SCRIPT_VERSION
        : aiState.staleVer
          ? "config changed"
          : "legacy -> " + SCRIPT_VERSION;
    console.log(
      "spotify-lyrics: ignoring AI cooldowns from previous script/config (" + staleReason + "); retrying providers",
    );
  }
  const chunks = buildAiChunks(uniqueLines);
  const failures = [];
  const skippedGroups = Object.create(null);
  let heavyGeminiTimedOut = false;
  const tierBudget = computeAiTierBudget(aiProviders, aiState, now, aiDeadline, aiConfig);
  const activeTiers = tierBudget.activeTiers;
  const tierReserveUnit = tierBudget.tierReserveUnit;
  const minTierAttemptMs = tierBudget.minTierAttemptMs;
  const explicitMode = tierBudget.explicitMode;
  const aiLatencyStats = loadAiLatencyStats(now);
  let lastDynamicReserveLog = "";

  for (let i = 0; i < aiProviders.length; i++) {
    const provider = aiProviders[i];
    if (skippedGroups[provider.type]) continue;
    if (heavyGeminiTimedOut && isHeavyGeminiModel(provider)) {
      failures.push(provider.name + ": skipped after heavy timeout");
      continue;
    }
    const nowCheck = Date.now();
    const exp = aiState.cooldowns[provider.name];
    if (typeof exp === "number" && exp > nowCheck) {
      const lastErr = aiState.errors && aiState.errors[provider.name];
      const retryInSec = Math.max(1, Math.ceil((exp - nowCheck) / 1000));
      failures.push(
        provider.name +
          ": cooldown" +
          (lastErr ? " (last error: " + lastErr + ")" : "") +
          " [retry in " +
          retryInSec +
          "s]",
      );
      continue;
    }
    if (aiDeadline - nowCheck < MIN_REMAINING_MS) {
      failures.push("AI budget exceeded");
      break;
    }
    const downstreamProviders = listDownstreamAvailableProviders(aiProviders, i, aiState, nowCheck);
    const downstreamTiers = downstreamProviders.length;
    const downstreamPlan = computeDownstreamReservePlan(
      downstreamProviders,
      tierReserveUnit,
      explicitMode,
      activeTiers,
      aiLatencyStats,
    );
    const downstreamReserveMs = downstreamPlan.reserveMs;
    if (downstreamPlan.dynamic && downstreamPlan.dynamicDetail !== lastDynamicReserveLog) {
      lastDynamicReserveLog = downstreamPlan.dynamicDetail;
      console.log("spotify-lyrics: dynamic tier reserve: " + downstreamPlan.dynamicDetail);
    }
    const tierDeadline =
      downstreamTiers > 0 ? Math.max(nowCheck, aiDeadline - downstreamReserveMs) : aiDeadline;
    if (downstreamTiers > 0 && tierDeadline - nowCheck < minTierAttemptMs) {
      failures.push(
        provider.name +
          ": tier budget reserved (need " +
          minTierAttemptMs +
          "ms, " +
          Math.max(0, tierDeadline - nowCheck) +
          "ms left; plan: " +
          downstreamPlan.detail +
          ")",
      );
      continue;
    }
    const providerStartedAt = Date.now();
    const providerMap = new Map();
    try {
      for (let c = 0; c < chunks.length; c++) {
        const chunkMap = await runAiChunk(provider, chunks[c], sourceLang, targetLang, aiConfig, tierDeadline);
        mergeMap(chunkMap, providerMap);
      }
      delete aiState.cooldowns[provider.name];
      if (aiState.errors) delete aiState.errors[provider.name];
      saveAiState(aiState);
      let complete = true;
      let changed = false;
      for (let k = 0; k < uniqueLines.length; k++) {
        if (!providerMap.has(uniqueLines[k])) {
          complete = false;
          break;
        }
        if (providerMap.get(uniqueLines[k]) !== uniqueLines[k]) changed = true;
      }
      // Record only complete, changed translations: failures/timeouts/unchanged replies must not
      // distort the reserve estimate for downstream fallback attempts.
      if (complete && changed) {
        const finishedAt = Date.now();
        recordAiProviderLatency(aiLatencyStats, provider.name, finishedAt - providerStartedAt, finishedAt);
      }
      const servedProviderName =
        provider.type === "openrouter" && provider.servedModel
          ? "openrouter:" + provider.servedModel
          : provider.name;
      if (provider.type === "openrouter" && provider.servedModel) {
        console.log(
          "spotify-lyrics: OpenRouter free fallback served by " +
            sanitizeLogText(provider.servedModel, aiConfig) +
            " (primary " +
            provider.model +
            ")",
        );
      }
      if (useCache && complete && changed) {
        writeLyricsCache(aiCacheKey, uniqueLines, providerMap, Date.now(), servedProviderName);
      }
      if (failures.length > 0) {
        console.log("spotify-lyrics: AI recovered via " + servedProviderName + " after [" + failures.join("; ") + "]");
      }
      return { transMap: providerMap, providerName: servedProviderName, cachedBy: "", batchCount: chunks.length };
    } catch (e) {
      const msg = sanitizeLogText(e && e.message ? e.message : String(e), aiConfig);
      failures.push(provider.name + ": " + msg);
      const isTimeout = (!e || e.status === undefined) && /timeout/i.test(msg);
      if (isTimeout && clearAiProviderLatency(aiLatencyStats, provider.name)) {
        console.log(
          "spotify-lyrics: cleared latency history for " +
            provider.name +
            " after timeout (reverted to static reserve)",
        );
      }
      if (isHeavyGeminiModel(provider) && isTimeout) {
        heavyGeminiTimedOut = true;
      }
      if (!e || !e.noCooldown) {
        const status = e && e.status;
        const policy = resolveAiFailurePolicy(provider, status, msg);
        if (policy.groupFatal) {
          const cdUntil = Date.now() + AI_AUTH_COOLDOWN_MS;
          for (let j = 0; j < aiProviders.length; j++) {
            if (aiProviders[j].type === provider.type) {
              aiState.cooldowns[aiProviders[j].name] = cdUntil;
              aiState.errors[aiProviders[j].name] = msg.slice(0, 200);
            }
          }
          skippedGroups[provider.type] = true;
        } else {
          aiState.cooldowns[provider.name] = Date.now() + policy.cooldownMs;
          aiState.errors[provider.name] = msg.slice(0, 200);
        }
        saveAiState(aiState);
      }
    }
  }

  saveAiState(aiState);
  throw new Error(failures.join("; ") || "all AI providers failed");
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

async function resolveTranslatedLines(
  sourceLang,
  originalLines,
  alternatives,
  officialLanguages,
  targetLang,
  spotifyLang,
  googleLang,
  mode,
  aiConfig,
  aiProviders,
  deadline,
  cacheEnabled,
) {
  const targetCanonical = canonicalLang(targetLang);
  const strictModel = Boolean(aiConfig && aiConfig.strictModel);
  const noGoogleFallback = strictModel || Boolean(aiConfig && aiConfig.hasExplicitModel);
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
    // Step A (bilingual): reuse Spotify's exact target-language alternative directly if present,
    // without skipping on field 19 (translation_languages) alone.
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

  // Step B (both modes): convert official opposite Chinese script (e.g. zh-Hans -> zh-TW) when available.
  const opp = oppositeChineseSpec(targetCanonical);
  const oppAlt = opp ? findUsableAlternative(alternatives, opp.canonical, originalLines) : null;
  if (oppAlt && noGoogleFallback) {
    console.log(
      "spotify-lyrics: " +
        (strictModel ? "strictModel=on" : "explicit model selected") +
        ", skipping Google conversion of official " +
        opp.label +
        " alternative",
    );
  }
  if (oppAlt && !noGoogleFallback) {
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
          "spotify-lyrics: official " +
            opp.label +
            " conversion failed (" +
            sanitizeLogText(e && e.message ? e.message : e, aiConfig) +
            "), falling back to source lyrics",
        );
      }
    }
  }

  // Step C: try configured AI LLM chain first (Gemini -> official DeepSeek -> official Grok -> Vercel -> OpenRouter -> Cloudflare), then free Google Translate.
  const unique = collectUniqueLines(originalLines);
  if (unique.length === 0 || !canTranslateAny(unique)) {
    return { skip: true, reason: "no translatable lines" };
  }

  if (Array.isArray(aiProviders) && aiProviders.length > 0) {
    // Explicit/strict mode never falls back to Google Translate, so no 2s Google reserve is needed:
    // the AI may use the full 17s explicit budget (module timeout is 18s, Spotify hard limit 20s).
    const aiDeadline = Math.max(Date.now(), deadline - (noGoogleFallback ? 0 : AI_GOOGLE_RESERVE_MS));
    try {
      const aiTranslated = await translateLinesWithAi(
        unique,
        sourceLang,
        targetLang,
        aiConfig,
        aiProviders,
        aiDeadline,
        cacheEnabled,
      );
      const aiLines = originalLines.map(function (w) {
        const key = String(w || "").trim();
        const cand = aiTranslated.transMap.has(key) ? aiTranslated.transMap.get(key) : w;
        return cleanTranslatedLine(w, cand);
      });
      if (hasLineChanges(originalLines, aiLines)) {
        return {
          translatedLines: aiLines,
          transMap: buildFirstOccurrenceMap(originalLines, aiLines),
          providerName: aiTranslated.providerName,
          cachedBy: aiTranslated.cachedBy || "",
          batchCount: aiTranslated.batchCount,
          sourceNote: "",
        };
      }
      if (noGoogleFallback) {
        console.log(
          "spotify-lyrics: " +
            (strictModel ? "strictModel=on" : "explicit model selected") +
            " and AI output was unchanged; keeping original lyrics (no Google Translate fallback)",
        );
        notifyAiFailure("AI 回傳未翻譯內容");
        return { skip: true, reason: "explicit model: AI output unchanged, no fallback" };
      }
      console.log("spotify-lyrics: AI fallback to Google Translate (unchanged output)");
    } catch (e) {
      if (noGoogleFallback) {
        const safeMsg = sanitizeLogText(e && e.message ? e.message : e, aiConfig);
        console.log(
          "spotify-lyrics: " +
            (strictModel ? "strictModel=on" : "explicit model selected") +
            " and AI failed; keeping original lyrics (no Google Translate fallback) (" +
            safeMsg +
            ")",
        );
        notifyAiFailure(safeMsg);
        return { skip: true, reason: "explicit model: AI failed, no fallback" };
      }
      console.log(
        "spotify-lyrics: AI fallback to Google Translate (" +
          sanitizeLogText(e && e.message ? e.message : e, aiConfig) +
          ")",
      );
    }
  }

  if (noGoogleFallback) {
    console.log(
      "spotify-lyrics: " +
        (strictModel ? "strictModel=on" : "explicit model selected") +
        " but no allowed AI provider is available; keeping original lyrics (no Google Translate fallback)",
    );
    notifyAiFailure("沒有可用的指定模型（請檢查 Key 與 use* 開關）");
    return { skip: true, reason: "explicit model: no AI provider available, no fallback" };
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

function finishBinary(bytes, isQuanX) {
  if (isQuanX) {
    $done({
      bodyBytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  } else {
    $done({ body: bytes });
  }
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
  aiProviders,
  cacheEnabled,
) {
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
  const aiList =
    aiProviders && aiProviders.length > 0
      ? "[" +
        aiProviders
          .map(function (p) {
            return p.name;
          })
          .join(",") +
        "]"
      : "none";
  return (
    msg +
    " target=" +
    targetLang +
    " (" +
    spotifyLang +
    "/" +
    googleLang +
    ") ai=" +
    aiList +
    " cache=" +
    (cacheEnabled === false ? "off" : "on") +
    " ver=" +
    SCRIPT_VERSION
  );
}

function formatModelBadge(providerName, cachedBy, sourceNote) {
  const isCached = providerName === "cache" || providerName === "cache(ai)";
  const eff = cachedBy || providerName || "";
  let label = eff;
  if (eff === "gemini:gemini-helium") label = "Gemini Helium";
  else if (eff === "gemini:gemini-4-hydrogen") label = "Gemini 4 Hydrogen";
  else if (eff === "gemini:gemini-3.5-flash-lite") label = "Gemini 3.5 Flash-Lite";
  else if (eff === "gemini:gemini-3.1-flash-lite") label = "Gemini 3.1 Flash-Lite";
  else if (eff.indexOf("gemini:") === 0) label = "Gemini " + eff.slice(7);
  else if (eff === "deepseek:deepseek-flash") label = "DeepSeek V4.1 Flash";
  else if (eff.indexOf("deepseek:") === 0) label = "DeepSeek " + eff.slice(9);
  else if (eff === "grok:grok-4.3") label = "Grok 4.3";
  else if (eff.indexOf("grok:") === 0) label = "Grok " + eff.slice(5);
  else if (eff === "vercel:deepseek/deepseek-v4.1-flash-1214") label = "Vercel DeepSeek V4.1 Flash";
  else if (eff === "vercel:google/gemini-2.5-flash-lite") label = "Vercel Gemini 2.5 Lite";
  else if (eff === "vercel:openai/gpt-5-nano") label = "Vercel GPT-5 Nano";
  else if (eff === "vercel:openai/gpt-5.4-nano") label = "Vercel GPT-5.4 Nano";
  else if (eff === "vercel:openai/gpt-4.1-nano") label = "Vercel GPT-4.1 Nano";
  else if (eff === "vercel:google/gemini-3.5-flash-lite") label = "Vercel Gemini 3.5 Lite";
  else if (eff.indexOf("vercel:") === 0) label = "Vercel " + eff.slice(7);
  else if (eff === "openrouter:openrouter/free") label = "OpenRouter";
  else if (eff === "openrouter:google/gemma-4-26b-a4b-it:free") label = "OpenRouter Gemma 4 26B";
  else if (eff === "openrouter:google/gemma-4-31b-it:free") label = "OpenRouter Gemma 4 31B";
  else if (eff === "openrouter:nvidia/nemotron-3.5-lightning:free") label = "OpenRouter Nemotron Lightning";
  else if (eff.indexOf("openrouter:") === 0) label = "OpenRouter " + eff.slice(11);
  else if (eff === "cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast") label = "Cloudflare Llama 3.3";
  else if (eff.indexOf("cloudflare:") === 0) label = "Cloudflare " + eff.slice(11);
  else if (eff === "official-alt") label = "Spotify 官方繁中";
  else if (sourceNote) label = "Spotify 官方簡轉繁";
  else if (eff === "android-at" || eff === "ios-it" || eff === "dict-chrome-ex" || eff === "gtx" || eff === "cache") {
    label = "Google 翻譯";
  } else if (eff === "cache(ai)") label = "AI";
  return isCached ? label + "·快取" : label;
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

let lastAiConfig = null;

async function main() {
  const started = Date.now();
  const status = $response.status !== undefined ? $response.status : $response.statusCode;
  if (status !== 200) {
    console.log("spotify-lyrics: status " + status + ", pass-through");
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
    console.log("spotify-lyrics: clearCache one-shot cleared " + clearedCount + " cached translation(s)");
    notifyLyricsCacheCleared(clearedCount);
  }
  const resetAiToken = resolveResetAiToken();
  const consumedResetAiToken = String(readStore(RESET_AI_STATE_KEY) || "").trim();
  if (!resetAiToken) {
    if (consumedResetAiToken) writeStore(RESET_AI_STATE_KEY, "");
  } else if (resetAiToken !== consumedResetAiToken) {
    if (readStore(AI_STATE_STORE_KEY)) writeStore(AI_STATE_STORE_KEY, "");
    if (readStore(AI_LATENCY_STORE_KEY)) writeStore(AI_LATENCY_STORE_KEY, "");
    writeStore(RESET_AI_STATE_KEY, resetAiToken);
    console.log("spotify-lyrics: resetAi one-shot cleared AI cooldown state and latency history");
    notifyAiStateReset();
  }
  if (!cacheEnabled) clearLyricsCacheIfPresent();
  const aiConfig = resolveAiConfig();
  lastAiConfig = aiConfig;
  const aiProviders = buildAiProviders(aiConfig);
  const aiWarnings = collectAiConfigWarnings(aiConfig);
  const noGoogleFallback = Boolean(aiConfig.strictModel || aiConfig.hasExplicitModel);
  const deadline =
    started + (aiProviders.length > 0 ? (noGoogleFallback ? AI_EXPLICIT_TOTAL_MS : AI_TOTAL_MS) : MAX_TOTAL_MS);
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
        aiProviders,
        cacheEnabled,
      ),
    );
    if (aiWarnings.length > 0) {
      console.log("spotify-lyrics: config warning: " + aiWarnings.join("; "));
    }

    if (lyrics.language && baseLanguage(lyrics.language) === baseLanguage(targetLang)) {
      console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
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
      aiConfig,
      aiProviders,
      deadline,
      cacheEnabled,
    );
    if (resolved.skip) {
      if (resolved.reason !== "no translatable lines") {
        console.log("spotify-lyrics: " + resolved.reason + ", pass-through");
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
      "spotify-lyrics: translated json lyrics (" +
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
      aiProviders,
      cacheEnabled,
    ),
  );
  if (aiWarnings.length > 0) {
    console.log("spotify-lyrics: config warning: " + aiWarnings.join("; "));
  }

  if (info.language && baseLanguage(info.language) === baseLanguage(targetLang)) {
    console.log("spotify-lyrics: source language matches " + targetLang + ", pass-through");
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
    aiConfig,
    aiProviders,
    deadline,
    cacheEnabled,
  );
  if (resolved.skip) {
    if (resolved.reason !== "no translatable lines") {
      console.log("spotify-lyrics: " + resolved.reason + ", pass-through");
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
    console.log("spotify-lyrics: failed to locate lyrics field, pass-through");
    return $done({});
  }
  console.log(
    "spotify-lyrics: translated proto lyrics (" +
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
    "spotify-lyrics: error " +
      sanitizeLogText(e && e.message ? e.message : e, lastAiConfig) +
      " (" +
      (Date.now() - SCRIPT_STARTED) +
      "ms), pass-through",
  );
  $done({});
});
