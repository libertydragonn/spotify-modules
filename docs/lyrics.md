# 歌詞翻譯（lyrics）總覽

[← 返回 README](../README.md) · [設定與排查](lyrics-setup.md) · [AI 供應商與模型](lyrics-providers.md)

> [!NOTE]
> `lyrics` 只改寫歌詞回應以提供翻譯／雙語顯示，**不會修改 Spotify 帳號屬性**；但仍需要 MITM HTTPS 解密與代理節點。使用前請先閱讀 [使用前提與平台支援](install.md)（含風險與免責聲明）。

## 目錄

- [功能特色](#功能特色)
- [顯示模式與相容性](#顯示模式與相容性)
- [AI 翻譯鏈與優先順序](#ai-翻譯鏈與優先順序)
- [只使用指定模型與 strictModel](#只使用指定模型與-strictmodel)
- [快取與冷卻](#快取與冷卻)
- [隱私與技術細節](#隱私與技術細節)

## 功能特色

- **預設免 API Key**：使用多端點 **Google 翻譯**自動備援（`android-at` POST → `ios-it` → `dict-chrome-ex` → `gtx`），取代原 `app2smile/rules` 的百度翻譯版本，降低單一 VPS／機房 IP 遇到 HTTP 429 的機率。預設語言為 `zh-TW`（可透過參數 `lang` 改為 `zh-CN`、`en`、`ja`、`ko` 等）。
- **選填 AI 語境翻譯（BYOK）**：填入任一或全部 API Key 後，可讓俚語、雙關與隱喻翻得更到位。每個供應商都有獨立開關（`useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`，預設 `true`），可隨時暫停而不需刪除 Key；失敗／限流／超時／內容封鎖／格式異常時自動降級。留空或關閉開關則完全不呼叫 AI。
- **顯示模式**：預設 `bilingual` 直接在每句歌詞下方內嵌譯文；可選 `native` 使用 Spotify 原生翻譯選單。
- **輕量純 Google 版 `lyrics-lite`（舊機／免 Key 推薦）**：若不需要任何 AI API 供應商，可改用 `lyrics/scripts/spotify-lyrics-lite.js`（及對應的 `spotify-lyrics-lite.{module,lpx,conf,stoverride}`），移除全部 AI 供應商、冷卻與延遲統計邏輯，腳本由約 **142 KB 縮至約 67 KB（減少約 53%）**、參數精簡為 5 個（`lang`、`mode`、`showModel`、`cache`、`clearCache`），並共用相同的 `spotify_lyrics_*` `$prefs` 鍵名與 `spotify_lyrics_cache_v1` 快取。
- **`lyrics`／`lyrics-lite` 可與 `full` 或 `lite` 同時啟用（或單獨使用）**，互不衝突；但 `lyrics` 與 `lyrics-lite` 之間**請擇一啟用**。

## 顯示模式與相容性

### `mode=bilingual`（預設，推薦）

直接在每句歌詞與預覽行（`preview_lines` / field 17）下方內嵌譯文（`原文\n繁體中文`），同步將 `SYLLABLE_SYNCED` 降回 `LINE_SYNCED` 以保持整行高亮；**免點選原生翻譯選單，日語／韓語／英語等沒有官方翻譯按鈕的歌也能直接顯示繁體中文**（已確認 Spotify iOS 9.2.x 原生選單會忽略 `zh-Hant` 譯文）。

即使 `translation_languages`（field 19）標示官方有提供翻譯，雙語模式也不會跳過：

- 若回應內已有官方 `alternatives`（field 9）的繁中，直接內嵌；
- 若僅有官方簡中，則轉成繁中（`zh-CN → zh-TW`）以優先保留官方語意且不浪費 AI 配額；
- 若無預載內容才進入 AI / Google 翻譯。
- **`strictModel=true` 或指定任何 `*Model` 時**會略過「官方簡中→繁中」的 Google 轉換，直接以指定模型翻譯；若已有精確的 `zh-Hant` 官方翻譯仍優先直接內嵌。

### `mode=native`（可選）

將標準 BCP-47 語言代碼（例如 `zh-Hant`、`zh-Hans`）寫入 `alternatives`（field 9）與 `translation_languages`（field 19），保留原句外觀供原生翻譯選單切換。

## AI 翻譯鏈與優先順序

預設順序：

**Gemini → 官方 DeepSeek → 官方 Grok → Vercel AI Gateway → OpenRouter → Cloudflare Workers AI → 免費 Google 翻譯**

只有填了 Key 且對應 `use*` 為 `true` 的層才會被呼叫，未填的層直接跳過（舊有用戶不填新 Key 行為不變）。

| 順位 | 供應商（預設模型） | 計費／額度 | 詳細 |
| :---: | :--- | :--- | :--- |
| 1 | **Google Gemini**：`gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` | 免費層合計每日約 1,040 次（免綁卡） | [Gemini 詳細](lyrics-providers.md#google-gemini) |
| 2 | **官方 DeepSeek**：`deepseek-flash`（DeepSeek-V4.1-Flash-1214） | 付費餘額制（官方直連） | [DeepSeek 詳細](lyrics-providers.md#官方-deepseek) |
| 3 | **官方 Grok**：`grok-4.3` | 所有付費 Grok 會員含 API，用量計入每週 included usage | [Grok 詳細](lyrics-providers.md#官方-grok) |
| 4 | **Vercel AI Gateway**：`deepseek/deepseek-v4.1-flash-1214` → `google/gemini-2.5-flash-lite` → `openai/gpt-5-nano` → `openai/gpt-4.1-nano` | 每月 \$5 免費額度（需綁付款方式驗證） | [Vercel 詳細](lyrics-providers.md#vercel-ai-gateway) |
| 5 | **OpenRouter 免費鏈**：`google/gemma-4-26b-a4b-it:free` → `nvidia/nemotron-3.5-lightning:free` → `google/gemma-4-31b-it:free` | 免費：每分鐘 20 次、每日 50 次；儲值 \$10 後每日 1,000 次 | [OpenRouter 詳細](lyrics-providers.md#openrouter-免費模型) |
| 6 | **Cloudflare Workers AI**：`@cf/meta/llama-3.3-70b-instruct-fp8-fast` | 免費層每日 10,000 Neurons | [Cloudflare 詳細](lyrics-providers.md#cloudflare-workers-ai) |
| 7 | **免費 Google 翻譯**（保底） | 免費 | [Google 翻譯詳細](lyrics-providers.md#免費-google-翻譯保底) |

### 優先順序與調整

- 想先用 Grok：設 `useDeepseek=false`。
- 想先吃 Vercel 免費額度：設 `useDeepseek=false`、`useGrok=false`（或不填官方 Key）。
- 想先用官方付費模型而非 Gemini：再設 `useGemini=false`。
- 官方 Grok／DeepSeek 與 Vercel 每月免費額度分開計費；實際譯文品質建議用同一首歌 A/B 比較後再決定。
- 各模型的價格、端點、冷卻與逾時預算見 [AI 供應商與模型](lyrics-providers.md)。

### 自訂順序／只使用列出的供應商（`aiOrder`）

- `aiOrder` 可填逗號分隔的供應商清單：`gemini`、`deepseek`、`grok`、`vercel`、`openrouter`、`cloudflare`（別名 `google`／`xai`／`or`／`cf`）。
- 一旦設定，**只有列出的供應商會被呼叫**，並依你指定的順序嘗試；未列出的供應商即使有 Key、`use*=true` 也不會被呼叫。留空／`none` 使用預設順序。
- 例如 `aiOrder=vercel,grok` → 先 Vercel；Vercel 失敗（限流、額度、403、逾時等）才試 Grok。`aiOrder=vercel,grok,cloudflare` → 依序嘗試三家。
- 與 `strictModel=true` 搭配：`aiOrder` 列出的供應商視為你明確選用，**即使沒有填該供應商的 `*Model`，也會使用其預設模型鏈**（`grok` → `grok-4.3`；`vercel` → DeepSeek 預設鏈；`gemini` → 4 個預設 Gemini；`deepseek` → `deepseek-flash`）。若想要每家只試一顆指定模型，仍可填 `vercelModel=deepseek/deepseek-v4.1-flash-1214`、`grokModel=grok-4.3`（或 `grok-4.7`）。
- 未知名稱會在日誌顯示 `config warning: aiOrder has unknown provider(s): ...` 並忽略；其餘有效名稱仍生效。`aiOrder` 只影響 `lyrics`，與 `full`／`lite` 無關。

## 只使用指定模型與 strictModel

### 供應商層級（指定模型後即生效）

只要設定了 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel` 或 `cfModel`，該供應商就**只會呼叫你指定的那一個模型**，不再附加該供應商的預設備援模型，也**不再退回 Google 翻譯、不做官方簡中→繁中的 Google 轉換**（Spotify 若已有精確的 `zh-Hant` 官方翻譯仍直接使用）。

例如：

- `vercelModel=deepseek/deepseek-v4.1-flash-1214` → Vercel 只會用 DeepSeek，不會再試 `google/gemini-2.5-flash-lite`／`openai/gpt-5-nano`／`openai/gpt-4.1-nano`。
- `geminiModel=gemini-helium` → Gemini 只會用 helium，不會再試 4-hydrogen／3.5-flash-lite／3.1-flash-lite。
- 若該模型失敗，**其他已啟用的供應商仍可能被嘗試**（除非設 `use*=false` 或 `strictModel=true`）；全部失敗時直接保留原文歌詞 pass-through，並跳出「AI 翻譯失敗，已保留原文」通知顯示錯誤原因。

> **OpenRouter 例外**：`openrouterModel` 留空或明確設為 `google/gemma-4-26b-a4b-it:free` 時仍會使用內建 3 個免費模型的接替鏈；設成其他模型（例如 `openrouter/free` 或付費模型）才只使用該指定模型。詳見 [OpenRouter 詳細](lyrics-providers.md#openrouter-免費模型)。

### 全域嚴格模式（`strictModel=true`）

- 多模型供應商（Gemini／DeepSeek／Grok／Vercel）只使用明確指定的 `*Model`（或列在 `aiOrder` 的供應商，見上一節），沒有指定模型且未列入 `aiOrder` 就完全不呼叫。
- **單一模型供應商 OpenRouter／Cloudflare 只要有啟用並填了 Key，就會使用其免費鏈／唯一模型**，不需要另填 `openrouterModel`／`cfModel`。若不想讓它們成為備援，設 `useOpenrouter=false`／`useCloudflare=false` 或留空 Key。
- 指定模型失敗或沒有可用 Key 時直接保留原文歌詞 pass-through（Google 翻譯與官方簡中→繁中轉換在此模式已停用；精確 `zh-Hant` 官方翻譯仍優先）。
- 若完全沒有設定任何 `*Model`，`strictModel=true` 會被忽略並在日誌顯示 `config warning`，維持原本自動模式。

### 實際例子

| 需求 | 設定 |
| :--- | :--- |
| 只用 Vercel DeepSeek，不降級到 Vercel 其他模型或 Google | `vercelModel=deepseek/deepseek-v4.1-flash-1214`；想連其他供應商都不要再加 `strictModel=true` |
| 只用 Gemini helium | `geminiModel=gemini-helium`（再加 `strictModel=true` 即完全只允許它） |
| 只用 Cloudflare | 填 `cfAccountId`／`cfToken`，其他 `use*=false`；`cfModel` 可留空用預設模型，即使 `grokModel` 還留著舊值，`strictModel=true` 仍會允許 Cloudflare |
| 只用免費 Grok | 填 `grokKey`、`grokModel=grok-4.3`、`useCloudflare=false`／`useOpenrouter=false`（或留空其 Key），配合 `strictModel=true` |
| 只用免費 OpenRouter | 填 `openrouterKey`，其他 `use*=false`，`openrouterModel` 留空（或填 `google/gemma-4-26b-a4b-it:free`）即走免費接替鏈，配合 `strictModel=true` |
| Vercel DeepSeek 優先，失敗時自動改用 Grok（strictModel 仍開著） | `aiOrder=vercel,grok`、`vercelKey`、`vercelModel=deepseek/deepseek-v4.1-flash-1214`、`grokKey`；Grok 可留空 `grokModel`（用預設 `grok-4.3`）或填 `grokModel=grok-4.7`；`strictModel=true`。其他供應商不用逐一關閉，`aiOrder` 已限制只呼叫這兩家 |

## 快取與冷卻

- **AI 與 Google 翻譯使用各自獨立的本機雜湊快取命名空間**，填入 Key 後不會吃到舊的 Google 機翻快取。
- **AI 快取只接受目前允許的模型清單**（`ai=[...]`）產生的條目；切換模型或供應商後不會再吃到舊模型的 AI 快取（即使完全沒指定模型也一樣）。指定模型後亦不會讀取舊的 Google 翻譯快取。
- 同一允許模型仍會命中自己的快取（最多 48 首、7 天，不含歌曲 ID 或憑證）；需要強制重譯請用 `clearCache`。
- **快取分兩層**：`clearCache` 只清腳本快取；**Spotify App 自己的歌詞快取**仍可能讓舊歌直接顯示舊譯文而不觸發腳本。判斷方法與處理見 [設定與排查](lyrics-setup.md#排查未觸發或仍是舊譯文)。
- AI 冷卻狀態會記住最後錯誤原因；更新 script 或更改供應商／模型設定會自動失效舊冷卻。`clearCache` 與 `resetAi` 的用法、日誌對照見 [設定與排查](lyrics-setup.md)。
- API 金鑰僅透過 HTTP 標頭傳送給各自官方主機，**不會**放入 URL、日誌或本機快取。

## 隱私與技術細節

- 涵蓋 `/color-lyrics/v2/track/` 與離線下載 `/color-lyrics/v2/download/track/`，採用純 body 回傳（`$done({ body })` / `bodyBytes`），不改寫 HTTP/2 回應標頭；僅以不帶 Cookie 的請求傳送去重後的純歌詞文字，**不會**轉送 Spotify 請求標頭、Cookie、Authorization Token 或歌曲 ID。
- 翻譯品質與首次載入速度強化：優先使用 `android-at` POST 單次全曲送譯保留上下文（其餘 GET 端點精簡並行分批）、依 Spotify 標示語言傳送明確 `sl=`（日韓曲純拉丁批次自動改 `sl=auto`）、多句分行重建與 70% 對齊覆蓋率檢查、略過純擬聲吟唱（英文 `Ooh`／`La la la`／`Lala`，中文 `啊啊啊`／`啦啦啦`／`哈哈`，日文 `ララララ`／`あーあー`／`オーオー`，韓文 `나나나`／`라라라`／`랄라랄라` 等整行吟唱；單一音節如 `La`／`啊`／`ラ`／`나`、常見擬態／正常詞句如 `ふわふわ`／`ひらひら`／`いい`／`하나하나` 或混合句仍會送去翻譯）與清理多餘換行／引號／重複譯文、記住可用端點與冷卻機制、冷啟動 450ms 錯峰競速、內容雜湊本機翻譯快取。
- 對 `lang` 與 `mode` 參數做白名單驗證（支援 `zh-Hant-TW` 等多子標籤，非法或未替換佔位符時回退 `zh-TW` / `bilingual`）；區分繁簡字體（`zh-Hans` 不會阻擋 `zh-TW` 翻譯）；保留既有的目標語言／字體官方翻譯，支援 RTL 語言旗標；翻譯結果與原文相同、超時或全部端點失敗時安全放行。
- **相容性**：已於 **Loon、Shadowrocket、Surge、Quantumult X 與 Stash**（全 5 款支援用戶端）實機測試確認可用（**Spotify iOS 9.2.10**／App 9.2.10.3040／iOS 27.3.1，實機日誌驗證歌詞請求、AI 翻譯與雙語顯示）；其他 9.2.x 小版本通常相容但未逐版驗證，Spotify 後端欄位／格式變動仍可能造成解析失敗。詳見 [相容性與已驗證版本](install.md#相容性與已驗證版本)。
- 零依賴實作取代原本內嵌的 `protobuf-ts`、`md5` 與 `Env.min.js`，移除百度翻譯 API；金鑰只透過標頭傳送且日誌遮罩。
- 更多安全性與 MITM 正則細節見 [安全性強化與建置](security.md)。
