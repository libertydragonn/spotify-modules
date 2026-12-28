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
