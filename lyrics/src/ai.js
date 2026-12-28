// Optional BYOK AI translation module (included only in lyrics/scripts/spotify-lyrics.js).

const DEFAULT_STRICT_MODEL = false;
const DEFAULT_USE_AI_PROVIDER = true;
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
const RESET_AI_STORE_KEY = "spotify_lyrics_reset_ai";
const RESET_AI_STATE_KEY = "spotify_lyrics_reset_ai_state_v1";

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
