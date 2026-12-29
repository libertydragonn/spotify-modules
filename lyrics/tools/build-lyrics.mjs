// Builds lyrics/scripts/spotify-lyrics.js and lyrics/scripts/spotify-lyrics-lite.js
// from single-source modules under lyrics/src/ (zero dependencies, unminified for auditability).
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const lyricsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = resolve(lyricsRoot, "src");
const scriptsDir = resolve(lyricsRoot, "scripts");

// Normalize CRLF so the generated output and its Source SHA-256 are identical on Windows and
// Linux/macOS checkouts (git core.autocrlf=true otherwise changes the hash and creates a diff).
function normalizeEol(text) {
  return text.replace(/\r\n/g, "\n");
}

const core = normalizeEol(await readFile(resolve(srcDir, "core.js"), "utf8"));
const ai = normalizeEol(await readFile(resolve(srcDir, "ai.js"), "utf8"));
const entryFull = normalizeEol(await readFile(resolve(srcDir, "entry-full.js"), "utf8"));
const entryLite = normalizeEol(await readFile(resolve(srcDir, "entry-lite.js"), "utf8"));

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function buildFullHeader(sha) {
  return `/**
 * Auto-generated from lyrics/src/{core,ai,entry-full}.js by node lyrics/tools/build-lyrics.mjs
 * (unminified JS for auditability). Do not edit directly. Source SHA-256: ${sha}
 *
 * Spotify Lyrics Translation via optional AI LLMs + Google Translate fallback (zero-dependency).
 * Replaces Baidu Translate and removes bundled protobuf-ts / md5 / Env libraries.
 *
 * Features:
 * - Default mode=bilingual embeds "original\\ntranslated" directly in LyricsLine.words
 *   (downgrading SYLLABLE_SYNCED -> LINE_SYNCED and dropping syllables on rewritten lines)
 *   so Traditional Chinese works reliably on Spotify iOS 9.2.x even without an official
 *   translation button. Optional mode=native injects BCP-47 tags into alternatives (field 9)
 *   and translation_languages (field 19).
 * - Optional BYOK AI LLM translation chain (Gemini -> official DeepSeek -> official Grok ->
 *   Vercel AI Gateway -> OpenRouter -> Cloudflare Workers AI -> free Google Translate fallback).
 *   Per-provider toggles (use*), explicit *Model overrides, strictModel, aiOrder, clearCache,
 *   resetAi, cooldown persistence with version+fingerprint tagging, and adaptive time budgets.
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
 */

`;
}

function buildLiteHeader(sha) {
  return `/**
 * Auto-generated from lyrics/src/{core,entry-lite}.js by node lyrics/tools/build-lyrics.mjs
 * (unminified JS for auditability). Do not edit directly. Source SHA-256: ${sha}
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

`;
}

const fullBody = [core, ai, entryFull].join("\n");
const liteBody = [core, entryLite].join("\n");

const fullOutput = buildFullHeader(sha256(fullBody)) + fullBody;
const liteOutput = buildLiteHeader(sha256(liteBody)) + liteBody;

new vm.Script(fullOutput, { filename: "spotify-lyrics.js" });
new vm.Script(liteOutput, { filename: "spotify-lyrics-lite.js" });

const fullOutPath = resolve(scriptsDir, "spotify-lyrics.js");
const liteOutPath = resolve(scriptsDir, "spotify-lyrics-lite.js");
await writeFile(fullOutPath, fullOutput);
await writeFile(liteOutPath, liteOutput);

console.log(`spotify-lyrics.js: ${Buffer.byteLength(fullOutput, "utf8")} bytes (unminified)`);
console.log(`spotify-lyrics-lite.js: ${Buffer.byteLength(liteOutput, "utf8")} bytes (unminified)`);
