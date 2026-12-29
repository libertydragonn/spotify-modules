/**
 * Self-hosted Quantumult X HTTP Backend settings UI for Spotify Lyrics Translation.
 * Zero external dependencies, unminified, pure HTML forms (no client-side JS required).
 *
 * Quantumult X [http_backend] entry:
 *   https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/scripts/spotify-lyrics-qx-ui.js, tag=Spotify Lyrics Settings, path=^/spotify-lyrics/?, enabled=true
 *
 * Open in Safari while Quantumult X is running:
 *   http://127.0.0.1:9999/spotify-lyrics/
 *
 * Security: localhost Host check, Origin check, per-device CSRF token in $prefs,
 * strict CSP (default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'),
 * and masked secret indicators (raw API keys are never echoed back in HTML).
 */

const BASE_PATH = "/spotify-lyrics";
const TOKEN_KEY = "spotify_lyrics_qx_ui_token";
const CACHE_KEY = "spotify_lyrics_cache_v1";
const AI_STATE_KEY = "spotify_lyrics_ai_state_v1";
const AI_LATENCY_KEY = "spotify_lyrics_ai_latency_v1";

const LANG_OPTIONS = ["zh-TW", "zh-CN", "en", "ja", "ko", "fr", "de", "es"];
const MODE_OPTIONS = [
  ["bilingual", "雙語內嵌（bilingual）"],
  ["native", "原生翻譯選單（native）"],
];
const LOCAL_HOST_RE = /^(?:127\.0\.0\.1|localhost|quantumult-x|\[::1\])(?::\d+)?$/i;
const LOCAL_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|quantumult-x|\[::1\])(?::\d+)?$/i;

const BOOL_FIELDS = [
  ["showModel", "spotify_lyrics_show_model", false],
  ["cache", "spotify_lyrics_cache", true],
  ["strictModel", "spotify_lyrics_strict_model", false],
  ["useGemini", "spotify_lyrics_use_gemini", true],
  ["useDeepseek", "spotify_lyrics_use_deepseek", true],
  ["useGrok", "spotify_lyrics_use_grok", true],
  ["useVercel", "spotify_lyrics_use_vercel", true],
  ["useOpenrouter", "spotify_lyrics_use_openrouter", true],
  ["useCloudflare", "spotify_lyrics_use_cloudflare", true],
];

const TEXT_FIELDS = [
  ["aiOrder", "spotify_lyrics_ai_order"],
  ["geminiModel", "spotify_lyrics_gemini_model"],
  ["deepseekModel", "spotify_lyrics_deepseek_model"],
  ["grokModel", "spotify_lyrics_grok_model"],
  ["vercelModel", "spotify_lyrics_vercel_model"],
  ["openrouterModel", "spotify_lyrics_openrouter_model"],
  ["cfModel", "spotify_lyrics_cf_model"],
];

const SECRET_FIELDS = [
  ["geminiKey", "spotify_lyrics_gemini_key"],
  ["deepseekKey", "spotify_lyrics_deepseek_key"],
  ["grokKey", "spotify_lyrics_grok_key"],
  ["vercelKey", "spotify_lyrics_vercel_key"],
  ["openrouterKey", "spotify_lyrics_openrouter_key"],
  ["cfAccountId", "spotify_lyrics_cf_account_id"],
  ["cfToken", "spotify_lyrics_cf_token"],
];

const PROVIDERS = [
  {
    title: "Google Gemini",
    hint: "預設鏈：gemini-helium → gemini-4-hydrogen → gemini-3.5-flash-lite → gemini-3.1-flash-lite",
    toggle: "useGemini",
    toggleKey: "spotify_lyrics_use_gemini",
    secrets: [{ field: "geminiKey", key: "spotify_lyrics_gemini_key", label: "Gemini API Key" }],
    model: { field: "geminiModel", key: "spotify_lyrics_gemini_model", placeholder: "留空用預設鏈（例：gemini-helium）" },
  },
  {
    title: "官方 DeepSeek API",
    hint: "platform.deepseek.com 付費餘額制；預設 deepseek-flash（單次上限 15s）",
    toggle: "useDeepseek",
    toggleKey: "spotify_lyrics_use_deepseek",
    secrets: [{ field: "deepseekKey", key: "spotify_lyrics_deepseek_key", label: "DeepSeek API Key" }],
    model: { field: "deepseekModel", key: "spotify_lyrics_deepseek_model", placeholder: "留空用 deepseek-flash" },
  },
  {
    title: "官方 Grok API",
    hint: "console.x.ai；所有付費方案含 Plus 皆計入每週 included usage；預設 grok-4.3",
    toggle: "useGrok",
    toggleKey: "spotify_lyrics_use_grok",
    secrets: [{ field: "grokKey", key: "spotify_lyrics_grok_key", label: "Grok API Key" }],
    model: { field: "grokModel", key: "spotify_lyrics_grok_model", placeholder: "留空用 grok-4.3（可填 grok-4.7）" },
  },
  {
    title: "Vercel AI Gateway",
    hint: "Free-Tier 每月含 $5 額度；預設 deepseek/deepseek-v4.1-flash-1214（單次上限 15s）",
    toggle: "useVercel",
    toggleKey: "spotify_lyrics_use_vercel",
    secrets: [{ field: "vercelKey", key: "spotify_lyrics_vercel_key", label: "Vercel API Key" }],
    model: { field: "vercelModel", key: "spotify_lyrics_vercel_model", placeholder: "留空用 deepseek/deepseek-v4.1-flash-1214（勿填 gpt-4o）" },
  },
  {
    title: "OpenRouter",
    hint: "免費接替鏈（上限 3 個 :free）：gemma-4-26b-a4b-it:free → nemotron-3.5-lightning:free → gemma-4-31b-it:free",
    toggle: "useOpenrouter",
    toggleKey: "spotify_lyrics_use_openrouter",
    secrets: [{ field: "openrouterKey", key: "spotify_lyrics_openrouter_key", label: "OpenRouter API Key" }],
    model: { field: "openrouterModel", key: "spotify_lyrics_openrouter_model", placeholder: "留空用免費接替鏈" },
  },
  {
    title: "Cloudflare Workers AI",
    hint: "需同時填入 Account ID 與 API Token；預設 @cf/meta/llama-3.3-70b-instruct-fp8-fast",
    toggle: "useCloudflare",
    toggleKey: "spotify_lyrics_use_cloudflare",
    secrets: [
      { field: "cfAccountId", key: "spotify_lyrics_cf_account_id", label: "Cloudflare Account ID" },
      { field: "cfToken", key: "spotify_lyrics_cf_token", label: "Cloudflare API Token" },
    ],
    model: { field: "cfModel", key: "spotify_lyrics_cf_model", placeholder: "留空用預設 Llama 3.3 70B" },
  },
];

function readStore(key) {
  try {
    if (typeof $prefs !== "undefined" && typeof $prefs.valueForKey === "function") {
      const v = $prefs.valueForKey(key);
      return v === undefined || v === null ? "" : String(v);
    }
    if (typeof $persistentStore !== "undefined" && typeof $persistentStore.read === "function") {
      const v = $persistentStore.read(key);
      return v === undefined || v === null ? "" : String(v);
    }
  } catch (e) {}
  return "";
}

function writeStore(key, value) {
  const s = value === undefined || value === null ? "" : String(value);
  try {
    if (typeof $prefs !== "undefined" && typeof $prefs.setValueForKey === "function") {
      $prefs.setValueForKey(s, key);
    } else if (typeof $persistentStore !== "undefined" && typeof $persistentStore.write === "function") {
      $persistentStore.write(s, key);
    }
  } catch (e) {}
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) return String(headers[keys[i]] || "").trim();
  }
  return "";
}

function escapeHtml(str) {
  return String(str === undefined || str === null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function maskSecret(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 10) return "已設定（" + s.length + " 字元）";
  return "已設定（" + s.slice(0, 4) + "…" + s.slice(-4) + "）";
}

function parseBool(raw, defaultVal) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off" || s === "none") return false;
  return defaultVal;
}

function safeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function generateRandomHex(bytes) {
  try {
    if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
      const buf = new Uint8Array(bytes);
      crypto.getRandomValues(buf);
      let hex = "";
      for (let i = 0; i < buf.length; i++) {
        const b = buf[i];
        hex += (b < 16 ? "0" : "") + b.toString(16);
      }
      return hex;
    }
  } catch (e) {}
  // Fallback for JS runtimes without Web Crypto (endpoint is still localhost-only + Origin-checked).
  const targetLen = bytes * 2;
  let out = Date.now().toString(16);
  while (out.length < targetLen) {
    const chunk = Math.floor(Math.random() * 0x100000000).toString(16);
    out += ("00000000" + chunk).slice(-8);
  }
  return out.slice(0, targetLen);
}

function getOrCreateCsrfToken() {
  let token = readStore(TOKEN_KEY).trim();
  if (token.length >= 64) return token;
  token = generateRandomHex(32);
  writeStore(TOKEN_KEY, token);
  return token;
}

function parseFormBody(body) {
  const out = Object.create(null);
  const raw = String(body || "");
  if (!raw) return out;
  const pairs = raw.split("&");
  for (let i = 0; i < pairs.length; i++) {
    const part = pairs[i];
    if (!part) continue;
    const eq = part.indexOf("=");
    const kRaw = eq >= 0 ? part.slice(0, eq) : part;
    const vRaw = eq >= 0 ? part.slice(eq + 1) : "";
    let k = kRaw;
    let v = vRaw;
    try {
      k = decodeURIComponent(kRaw.replace(/\+/g, " "));
    } catch (e) {}
    try {
      v = decodeURIComponent(vRaw.replace(/\+/g, " "));
    } catch (e) {}
    if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = v;
  }
  return out;
}

function extractPath() {
  if (typeof $request.path === "string" && $request.path) {
    return $request.path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  }
  const url = String($request.url || "");
  const m = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec(url);
  const p = m && m[1] ? m[1] : "/";
  return p.replace(/\/+$/, "") || "/";
}

function htmlResponse(status, body) {
  return {
    status: status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      Connection: "Close",
    },
    body: body,
  };
}

function textResponse(status, text) {
  return {
    status: status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Connection: "Close",
    },
    body: text,
  };
}

function countCacheEntries() {
  const raw = readStore(CACHE_KEY);
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? Object.keys(parsed).length : 0;
  } catch (e) {
    return 0;
  }
}

function readCooldownSummary() {
  const raw = readStore(AI_STATE_KEY);
  const items = [];
  if (!raw) return items;
  const now = Date.now();
  try {
    const parsed = JSON.parse(raw);
    const cds = parsed && parsed.cooldowns && typeof parsed.cooldowns === "object" ? parsed.cooldowns : null;
    if (!cds) return items;
    const keys = Object.keys(cds);
    for (let i = 0; i < keys.length; i++) {
      const exp = cds[keys[i]];
      if (typeof exp === "number" && exp > now) {
        items.push(keys[i] + "（" + Math.max(1, Math.ceil((exp - now) / 1000)) + "s）");
      }
    }
  } catch (e) {}
  return items;
}

function countLatencyEntries() {
  const raw = readStore(AI_LATENCY_KEY);
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    return parsed && parsed.providers && typeof parsed.providers === "object"
      ? Object.keys(parsed.providers).length
      : 0;
  } catch (e) {
    return 0;
  }
}

function renderPage(csrf, message, isError) {
  const langVal = readStore("spotify_lyrics_lang").trim() || "zh-TW";
  const modeVal = readStore("spotify_lyrics_mode").trim().toLowerCase() === "native" ? "native" : "bilingual";
  const showModel = parseBool(readStore("spotify_lyrics_show_model"), false);
  const cacheOn = parseBool(readStore("spotify_lyrics_cache"), true);
  const strictModel = parseBool(readStore("spotify_lyrics_strict_model"), false);
  const aiOrder = readStore("spotify_lyrics_ai_order").trim();

  const cacheCount = countCacheEntries();
  const cooldowns = readCooldownSummary();
  const latencyCount = countLatencyEntries();

  const langOpts = LANG_OPTIONS.map(function (code) {
    return (
      '<option value="' +
      escapeHtml(code) +
      '"' +
      (code === langVal ? " selected" : "") +
      ">" +
      escapeHtml(code) +
      "</option>"
    );
  }).join("");

  const modeOpts = MODE_OPTIONS.map(function (pair) {
    return (
      '<option value="' +
      escapeHtml(pair[0]) +
      '"' +
      (pair[0] === modeVal ? " selected" : "") +
      ">" +
      escapeHtml(pair[1]) +
      "</option>"
    );
  }).join("");

  const providerCards = PROVIDERS.map(function (p) {
    const enabled = parseBool(readStore(p.toggleKey), true);
    const secretsHtml = p.secrets
      .map(function (s) {
        const current = readStore(s.key);
        const masked = maskSecret(current);
        const badge = masked
          ? '<span class="badge ok">' + escapeHtml(masked) + "</span>"
          : '<span class="badge">未設定</span>';
        return (
          '<div class="field">' +
          '<label for="' + escapeHtml(s.field) + '">' + escapeHtml(s.label) + " " + badge + "</label>" +
          '<input id="' + escapeHtml(s.field) + '" name="' + escapeHtml(s.field) +
          '" type="password" value="" autocomplete="off" placeholder="留空保留原值，填入即覆蓋">' +
          '<label class="inline"><input type="checkbox" name="clear_' + escapeHtml(s.field) + '" value="1"> 清除已儲存的 ' +
          escapeHtml(s.label) + "</label>" +
          "</div>"
        );
      })
      .join("");
    const modelVal = readStore(p.model.key).trim();
    return (
      '<section class="card">' +
      '<div class="card-head">' +
      "<h2>" + escapeHtml(p.title) + "</h2>" +
      '<label class="switch-label"><input type="checkbox" name="' + escapeHtml(p.toggle) + '" value="1"' +
      (enabled ? " checked" : "") + "> 啟用</label>" +
      "</div>" +
      '<p class="hint">' + escapeHtml(p.hint) + "</p>" +
      secretsHtml +
      '<div class="field">' +
      '<label for="' + escapeHtml(p.model.field) + '">指定模型（選填，填了後只用該模型）</label>' +
      '<input id="' + escapeHtml(p.model.field) + '" name="' + escapeHtml(p.model.field) +
      '" type="text" value="' + escapeHtml(modelVal) + '" autocomplete="off" placeholder="' +
      escapeHtml(p.model.placeholder) + '">' +
      "</div>" +
      "</section>"
    );
  }).join("");

  const banner = message
    ? '<div class="banner ' + (isError ? "err" : "ok") + '">' + escapeHtml(message) + "</div>"
    : "";
  const cdText = cooldowns.length > 0 ? escapeHtml(cooldowns.join("、")) : "無冷卻中的供應商";

  const html =
    '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>Spotify 歌詞翻譯設定（QX 本機）</title>" +
    "<style>" +
    ":root{color-scheme:light dark;--bg:#f5f6f8;--card:#fff;--fg:#111827;--muted:#6b7280;--bd:#e5e7eb;--pri:#1db954;--pri-fg:#fff;--ok-bg:#dcfce7;--ok-fg:#166534;--err-bg:#fee2e2;--err-fg:#991b1b;--warn-bg:#f3f4f6;}" +
    "@media(prefers-color-scheme:dark){:root{--bg:#111315;--card:#1b1f23;--fg:#f3f4f6;--muted:#9ca3af;--bd:#2d333b;--ok-bg:#14532d;--ok-fg:#bbf7d0;--err-bg:#7f1d1d;--err-fg:#fecaca;--warn-bg:#272c33;}}" +
    "*{box-sizing:border-box}body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:var(--bg);color:var(--fg);line-height:1.45}" +
    "main{max-width:640px;margin:0 auto}h1{font-size:1.35rem;margin:0 0 4px}h2{font-size:1.05rem;margin:0}" +
    ".sub,.hint{font-size:.85rem;color:var(--muted);margin:4px 0 12px}" +
    ".card{background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:14px;margin-bottom:14px}" +
    ".card-head{display:flex;justify-content:space-between;align-items:center;gap:8px}" +
    ".field{margin-top:10px}label{display:block;font-size:.88rem;font-weight:600;margin-bottom:4px}" +
    ".inline,.switch-label{display:flex;align-items:center;gap:6px;font-weight:500;font-size:.85rem;margin-top:6px;cursor:pointer}" +
    "input[type=text],input[type=password],select{width:100%;padding:9px 10px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--fg);font-size:.95rem}" +
    ".badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:.75rem;background:var(--warn-bg);color:var(--muted);font-weight:500;margin-left:4px}" +
    ".badge.ok{background:var(--ok-bg);color:var(--ok-fg)}" +
    ".banner{padding:10px 12px;border-radius:10px;margin-bottom:14px;font-size:.9rem;font-weight:600}" +
    ".banner.ok{background:var(--ok-bg);color:var(--ok-fg)}.banner.err{background:var(--err-bg);color:var(--err-fg)}" +
    ".actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}" +
    "button{border:0;border-radius:9px;padding:10px 14px;font-size:.92rem;font-weight:600;cursor:pointer;background:var(--warn-bg);color:var(--fg)}" +
    "button.primary{background:var(--pri);color:var(--pri-fg);width:100%;padding:12px;font-size:1rem;margin-top:4px}" +
    ".stats{font-size:.86rem;margin:8px 0}.stats div{margin:3px 0}" +
    ".inline-form{display:inline;margin:0}" +
    "</style></head><body><main>" +
    "<h1>Spotify 歌詞翻譯設定</h1>" +
    '<p class="sub">Quantumult X 本機 HTTP Backend（僅限本機連線，金鑰只寫入 <code>$prefs</code>、不回顯明文）</p>' +
    banner +
    '<section class="card"><h2>狀態與快捷操作</h2>' +
    '<div class="stats">' +
    "<div>翻譯快取：<strong>" + cacheCount + "</strong> 筆</div>" +
    "<div>冷卻中供應商：<strong>" + cooldowns.length + "</strong>（" + cdText + "）</div>" +
    "<div>延遲歷史紀錄：<strong>" + latencyCount + "</strong> 個供應商</div>" +
    "</div>" +
    '<div class="actions">' +
    '<form class="inline-form" method="post" action="' + BASE_PATH + '/clear-cache">' +
    '<input type="hidden" name="csrf" value="' + escapeHtml(csrf) + '">' +
    '<button type="submit">立即清除歌詞快取</button></form>' +
    '<form class="inline-form" method="post" action="' + BASE_PATH + '/reset-ai">' +
    '<input type="hidden" name="csrf" value="' + escapeHtml(csrf) + '">' +
    '<button type="submit">立即重置 AI 冷卻與延遲</button></form>' +
    "</div></section>" +
    '<form method="post" action="' + BASE_PATH + '/save">' +
    '<input type="hidden" name="csrf" value="' + escapeHtml(csrf) + '">' +
    '<section class="card"><h2>一般設定</h2>' +
    '<div class="field"><label for="lang">目標語言（lang）</label><select id="lang" name="lang">' + langOpts + "</select></div>" +
    '<div class="field"><label for="mode">顯示模式（mode）</label><select id="mode" name="mode">' + modeOpts + "</select></div>" +
    '<label class="inline"><input type="checkbox" name="showModel" value="1"' + (showModel ? " checked" : "") + "> 顯示模型標籤（showModel，腳本預設關閉）</label>" +
    '<label class="inline"><input type="checkbox" name="cache" value="1"' + (cacheOn ? " checked" : "") + "> 啟用 7 天翻譯快取（取消勾選儲存會一併清除快取）</label>" +
    '<label class="inline"><input type="checkbox" name="strictModel" value="1"' + (strictModel ? " checked" : "") + "> 嚴格模式 strictModel（只允許指定模型，不退回其他供應商／Google）</label>" +
    '<div class="field"><label for="aiOrder">自訂供應商順序（aiOrder，選填）</label>' +
    '<input id="aiOrder" name="aiOrder" type="text" value="' + escapeHtml(aiOrder) + '" autocomplete="off" placeholder="例：vercel,grok（留空用預設順序）">' +
    "</div></section>" +
    providerCards +
    '<button class="primary" type="submit">儲存設定</button>' +
    "</form>" +
    '<p class="sub" style="margin-top:14px">儲存後請播一首<strong>未在 Spotify 快取過的新外語歌</strong>（或先清除 Spotify 快取）測試。</p>' +
    "</main></body></html>";

  return htmlResponse("HTTP/1.1 200 OK", html);
}

function handleSave(form, csrf) {
  const rawLang = String(form.lang || "").trim();
  if (LANG_OPTIONS.indexOf(rawLang) >= 0) writeStore("spotify_lyrics_lang", rawLang);

  const rawMode = String(form.mode || "").trim().toLowerCase();
  if (rawMode === "bilingual" || rawMode === "native") writeStore("spotify_lyrics_mode", rawMode);

  for (let i = 0; i < BOOL_FIELDS.length; i++) {
    const field = BOOL_FIELDS[i][0];
    const storeKey = BOOL_FIELDS[i][1];
    writeStore(storeKey, form[field] === "1" ? "true" : "false");
  }
  if (form.cache !== "1") writeStore(CACHE_KEY, "");

  for (let i = 0; i < TEXT_FIELDS.length; i++) {
    const field = TEXT_FIELDS[i][0];
    const storeKey = TEXT_FIELDS[i][1];
    if (field in form) writeStore(storeKey, String(form[field] || "").trim());
  }

  for (let i = 0; i < SECRET_FIELDS.length; i++) {
    const field = SECRET_FIELDS[i][0];
    const storeKey = SECRET_FIELDS[i][1];
    if (form["clear_" + field] === "1") {
      writeStore(storeKey, "");
      continue;
    }
    const nextVal = String(form[field] || "").trim();
    if (nextVal) writeStore(storeKey, nextVal);
  }

  return renderPage(csrf, "已儲存設定，請開一首未快取的新外語歌測試。", false);
}

function main() {
  const req = typeof $request !== "undefined" && $request ? $request : {};
  const headers = req.headers || {};
  const host = headerValue(headers, "Host");
  if (!host || !LOCAL_HOST_RE.test(host)) {
    return $done(textResponse("HTTP/1.1 403 Forbidden", "Forbidden: localhost only"));
  }

  const path = extractPath();
  const method = String(req.method || "").toUpperCase();
  const bodyStr = typeof req.body === "string" ? req.body : "";
  const isPost = method === "POST" || (!method && bodyStr.length > 0);
  const csrf = getOrCreateCsrfToken();

  if (path === BASE_PATH && !isPost) {
    return $done(renderPage(csrf, "", false));
  }

  if (isPost && (path === BASE_PATH + "/save" || path === BASE_PATH + "/clear-cache" || path === BASE_PATH + "/reset-ai")) {
    const origin = headerValue(headers, "Origin");
    if (origin && !LOCAL_ORIGIN_RE.test(origin)) {
      return $done(textResponse("HTTP/1.1 403 Forbidden", "Forbidden: invalid Origin"));
    }
    const form = parseFormBody(bodyStr);
    if (!safeEqual(form.csrf, csrf)) {
      return $done(textResponse("HTTP/1.1 403 Forbidden", "Forbidden: invalid CSRF token"));
    }
    if (path === BASE_PATH + "/save") {
      return $done(handleSave(form, csrf));
    }
    if (path === BASE_PATH + "/clear-cache") {
      const count = countCacheEntries();
      writeStore(CACHE_KEY, "");
      return $done(renderPage(csrf, "已清除 " + count + " 筆歌詞快取。", false));
    }
    writeStore(AI_STATE_KEY, "");
    writeStore(AI_LATENCY_KEY, "");
    return $done(renderPage(csrf, "已重置 AI 冷卻狀態與延遲歷史。", false));
  }

  return $done(textResponse("HTTP/1.1 404 Not Found", "Not Found"));
}

try {
  main();
} catch (e) {
  $done(textResponse("HTTP/1.1 500 Internal Server Error", "Internal error"));
}
