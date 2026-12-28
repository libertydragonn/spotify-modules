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
