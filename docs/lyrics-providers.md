# AI 供應商與模型

[← 歌詞翻譯總覽](lyrics.md) · [設定與排查](lyrics-setup.md) · [返回 README](../README.md)

## 目錄

- [Google Gemini](#google-gemini)
- [官方 DeepSeek](#官方-deepseek)
- [官方 Grok](#官方-grok)
- [Vercel AI Gateway](#vercel-ai-gateway)
- [OpenRouter 免費模型](#openrouter-免費模型)
- [Cloudflare Workers AI](#cloudflare-workers-ai)
- [免費 Google 翻譯保底](#免費-google-翻譯保底)
- [逾時預算與冷卻](#逾時預算與冷卻)

本文列出 `lyrics` 各 AI 供應商的預設模型、端點、價格／額度、失敗處理與逾時設定。所有供應商皆有獨立開關（`useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`，預設 `true`）；留空 Key 或關閉開關即完全不呼叫該層。

## Google Gemini

- **設定欄位**：`useGemini` + `geminiKey`；選填 `geminiModel`。若設定 `geminiModel`（例如 `gemini-helium`），只會使用該模型，不再嘗試其他 Gemini 備援。
- **預設模型順序**：`gemini-helium`（20 RPD，`MINIMAL`）→ `gemini-4-hydrogen`（20 RPD，`LOW`）→ `gemini-3.5-flash-lite`（500 RPD，`MINIMAL`）→ `gemini-3.1-flash-lite`（500 RPD，`MINIMAL`）。
- **推理設定**：`gemini-4-hydrogen` 因 Gemini 4 系列不支援 `MINIMAL`，會自動改送 `thinkingLevel: "LOW"`；其餘維持 `"MINIMAL"` 以壓低延遲與輸出。
- **地區**：需連線台灣／日本／新加坡／美國等支援地區的代理節點；不支援香港 IP。
- **免費額度**：Google AI Studio 免費層免綁卡，合計每日免費 **1,040 次請求**，於美西時間午夜重置。
- **失敗處理**：
  - 每日配額 `429` → 冷卻該模型 60 分鐘，立即切換下一個 Gemini 模型。
  - 帳號／地區級錯誤（HTTP 400 不支援地區或金鑰無效、401／403）→ 整組 Gemini 冷卻 10 分鐘，立刻轉交官方 DeepSeek → 官方 Grok → Vercel → OpenRouter → Cloudflare。
  - 重型模型（非 `flash-lite`）單次逾時 `4s`，逾時即冷卻 5 分鐘並跳轉高速 `gemini-3.5-flash-lite`。

## 官方 DeepSeek

- **設定欄位**：`useDeepseek` + `deepseekKey`；選填 `deepseekModel`。留空或 `useDeepseek=false` 則完全不呼叫。
- **預設模型**：**`deepseek-flash`**（目前由 DeepSeek-V4.1-Flash-1214 提供）。
- **請求格式**：端點 `https://api.deepseek.com/chat/completions`（Bearer `deepseekKey`）；`thinking: { type: "disabled" }` 關閉思考、`response_format: { type: "json_object" }` 強制 JSON；單次上限 `15s`。
- **自訂模型**：`deepseekModel` 可填例如 `deepseek-v4-pro`（較貴且預設思考，可能較慢）。設定後只使用該模型，不再附加 `deepseek-flash`；失敗時依一般規則往下一層（不退回 Google 翻譯）。
- **計費**：**付費餘額制、非免費層**（platform.deepseek.com 儲值）。依官方 2026-12 價目（每 1M tokens，快取未命中）：**尖峰 \$0.30 輸入／\$1.20 輸出、離峰 \$0.15／\$0.60**。尖峰為 UTC 週一至週五 01:00–04:00 與 06:00–10:00，其餘含週末為離峰。依每首約 600 input + 500 output 估算，尖峰約 \$0.00078／首、離峰約 \$0.00039／首。
- **定位**：與 Vercel 主模型同一顆 DeepSeek-V4.1-Flash-1214，但走 DeepSeek 官方直連，離峰更便宜、不受 Gateway 免費層模型限制；適合已儲值官方餘額、想要最穩定中文譯文的人。
- **失敗處理**：401／402（餘額不足）／403 會把整組 DeepSeek 冷卻 10 分鐘並直接往下一層。

## 官方 Grok

- **設定欄位**：`useGrok` + `grokKey`；選填 `grokModel`。留空或 `useGrok=false` 則完全不呼叫。
- **預設模型**：**`grok-4.3`**（官方 Grok 目前最便宜的型號；1M 上下文）。
- **請求格式**：端點為 Grok 官方 **Responses API** `https://api.grok.com/v1/responses`（Bearer `grokKey`；官方已將舊 Chat Completions 標為 legacy/deprecated，因此這裡用 Responses API）。`reasoning: { effort: "none" }` 關閉推理、`text.format` 用 `json_schema` 約束 `{"t":[string,...]}`、`store: false` 關閉伺服端回應儲存、`max_output_tokens: 4096`；單次上限 `15s`。
- **會員與 API**：**所有 Grok 付費會員方案都包含 API**——The X Subscription 的所有付費方案（Plus、Premium、Super、Ultra）以及 SuperGrok 等 Grok 會員，都包含 Grok API 使用權；**Plus 是入門方案，官方方案表已列明含 Grok API**，Premium／Super／Ultra 相對 Plus 提供 4x／15x／50x 使用額度。可用同一個 Grok 帳號登入 Grok Console（console.x.ai）建立 API Key 直接調用；**API 用量會計入會員每週 included usage**（Dashboard 把 API 與 Chat／Grok Build 一起顯示，例如「API 11%・Chat 8%」），在每週額度內不需另外儲值 API credits（Credit balance 可為 \$0.00）。超過每週 included usage 才依方案使用 Additional usage／top-up credits 或停止；非會員或其他方案的 API 計費以 Grok Console 為準。
- **計費**：`grok-4.3` 官方價 **\$1.25 輸入／\$2.50 輸出 per 1M**（<200k prompt；每首約 600 input + 500 output 估算約 \$0.002／首，約為官方 DeepSeek 的 2.5–5 倍、但仍約為 `gpt-4o` 的三分之一）。
- **自訂模型**：`grokModel` 可填 `grok-4.7`／`grok-4.6`／`grok-4.5`（較高品質但每 1M \$2／\$6，且無法關閉推理；腳本改送 `reasoning.effort: "low"` 控制延遲與費用），或 `grok-4.20-0309-non-reasoning` 等（不送 reasoning 欄位）。設定後只使用該模型，不再附加 `grok-4.3` 備援；失敗時依一般規則往下一層（不退回 Google 翻譯）。
- **失敗處理**：401／402／403 會把整組 Grok 冷卻 10 分鐘並直接往下一層。

## Vercel AI Gateway

- **設定欄位**：`useVercel` + `vercelKey`；選填 `vercelModel`。`vercelModel` 留空或 `none` 時使用自動降級鏈。
- **請求端點**：`https://ai-gateway.vercel.sh/v1/chat/completions`。
- **預設自動鏈**（品質優先、仍平價且支援 Free-Tier 額度）：
1. **`deepseek/deepseek-v4.1-flash-1214`**（\$0.25 / \$1.00 per 1M，`reasoning_effort: "none"`；2026-12 新世代，官方模型卡標示 552B MoE／8B・16B 啟動參數／1M 上下文，屬大型模型而非 Lite 等級，中文語境與歌詞意譯預期優於舊預設 Gemini 2.5 Flash-Lite；單次上限 `15s`，指定模型／`strictModel` 單獨使用時可吃滿，自動模式受 12.5s 截止限制）。
  2. **`google/gemini-2.5-flash-lite`**（\$0.10 / \$0.40 per 1M，`reasoning_effort: "none"`，單次上限 `5s`）。
  3. **`openai/gpt-5-nano`**（\$0.05 / \$0.40 per 1M，`reasoning_effort: "minimal"`，單次上限 `5s`）。
  4. **`openai/gpt-4.1-nano`**（\$0.10 / \$0.40 per 1M，無思考 Token 開銷，單次上限 `5s`）。
- **降級規則**：上述自動鏈只在 `vercelModel` 留空／`none` 時生效；主模型若限流、逾時、被拒或格式異常，會自動降級到後面三個昔日超低價模型。**若設定 `vercelModel`**（例如 `deepseek/deepseek-v4.1-flash-1214`）則只使用該模型，不再附加其他 Vercel 備援，也不會退回 Google 翻譯。
- **費用與免費額度**：**免費用戶每月含 \$5 免費額度**（自首次請求起算，每 30 天重置，按上游模型原價計費無加成；依每首約 600 input + 500 output tokens 估算，按目錄標價主模型 DeepSeek 單首約 \$0.00065，每月 \$5 約可翻譯 **7,500–7,900 首歌**；Gateway 若路由到較低價上游實際可翻更多。若降級到 Gemini 2.5 Flash-Lite／GPT-5 Nano／GPT-4.1 Nano，單首約 \$0.00023–\$0.00026，約可翻譯 19,000–21,000 首）。
- **為什麼不選高價旗艦**：例如 `openai/gpt-4o`（\$2.50 / \$10.00 per 1M，單首約 \$0.0065、\$5 僅約 770 首，比 DeepSeek 主模型貴約 10 倍）不會列入預設。
- **不選非免費層模型**：`google/gemini-3.5-flash-lite`、`google/gemini-3.1-flash-lite` 等目前不適用免費層額度（免費層會回 HTTP 403），只適合作為已購買付費額度時的手動 `vercelModel` 選項。**舊版預設 `google/gemini-3.5-flash-lite` 若仍留在舊參數中，現在會視為你指定的單一模型**：遇到 HTTP 403 不會再自動改試 DeepSeek，請把 `vercelModel` 改回 `none`／留空以使用新預設鏈。若曾手動固定 `google/gemini-2.5-flash-lite`，也請改回 `none`／留空才會套用新的主模型；若手動設為高價旗艦模型，日誌會提示 `config warning`。
- **官方注意事項**：需先在 Vercel 團隊綁定有效付款方式（信用卡驗證）才會啟用免費 \$5 額度（Auto-reload 預設關閉，不會自動扣款）；一旦購買付費 AI Gateway 額度，團隊會轉為付費層且每月 \$5 免費額度將停止。免費層僅開放 Free-Tier 可用模型：自動模式下單一模型回傳 HTTP 403／429 會自動切換下一個平價 Vercel 模型；若為 401 金鑰無效、402 額度用盡或帳戶需驗證付款方式，則立即把整組 Vercel 冷卻 10 分鐘並降級至 OpenRouter。手動指定 `vercelModel` 時只會試該模型。
- **Vercel 失敗後接 Grok**：原本 Vercel 排在 Grok 之後，若同時開兩家會先試 Grok。想「Vercel 優先、失敗才發 Grok」可設 `aiOrder=vercel,grok`（見 [自訂順序](lyrics.md#自訂順序只使用列出的供應商aiorder)）：`aiOrder` 會限制只呼叫列出的供應商並依序嘗試，`strictModel=true` 時列出的供應商即使沒填 `*Model` 也會用預設模型（Grok → `grok-4.3`；Vercel → DeepSeek 預設鏈）。Vercel 回 402／403／429 等快速錯誤時，Grok 幾乎可用完整 15s；若 Vercel 是慢慢逾時，請見下方 [逾時預算](#逾時預算與冷卻) 的保留時間說明。

## OpenRouter 免費模型

- **設定欄位**：`useOpenrouter` + `openrouterKey`；選填 `openrouterModel`。
- **預設免費自動接替鏈**（固定 3 個，全部 `:free`）：
  1. **`google/gemma-4-26b-a4b-it:free`** — Google Gemma 4 26B A4B，指令微調 MoE、推理預設關閉、速度快且多語翻譯佳。
  2. `nvidia/nemotron-3.5-lightning:free`
  3. `google/gemma-4-31b-it:free`
- **請求方式**：透過 OpenRouter 官方 `models` 陣列一次送出（**全部皆為 `:free`，不會誤用付費模型**），並以 `reasoning: { enabled: false }` 關閉混合推理模型的思考。**OpenRouter 的 `models` 陣列硬性上限是 3 個模型（主模型也算在內）**，超過會回傳 HTTP 400 `'models' array must have 3 items or fewer.`，所以免費鏈固定最多 3 個。
- **自動接替**：當主模型被上游限流（HTTP 429）、過載或拒答時，OpenRouter 會自動改用下一個免費模型；日誌與標籤會顯示實際回答的模型（例如 `OpenRouter Nemotron Lightning`）。快取也會記錄實際回答的模型。
- **`openrouterModel` 的行為**：
  - 留空，或明確設為 `google/gemma-4-26b-a4b-it:free` → 使用上述 3 個免費模型的接替鏈。
  - 設成其他模型（例如 `openrouter/free` 官方隨機免費路由，或付費的 `deepseek/deepseek-v4.1-flash-1214`）→ 只使用該指定模型，不再附加免費鏈。
- **單次上限**：`15s`。
- **免費額度**：未儲值帳號每分鐘 20 次、每日 50 次；儲值至少 \$10 後每日 1,000 次（每日 00:00 UTC 重置，即台灣時間 08:00）。
- **錯誤與冷卻**：OpenRouter 上游免費模型 429 只冷卻 **60 秒**；若是每日免費額度用完（訊息含 `free-models-per-day` 等）則冷卻 **60 分鐘**。錯誤通知會帶出上游與類型，例如 `HTTP 429: Provider returned error [Google AI Studio, rate_limit_exceeded, code RESOURCE_EXHAUSTED]`。
- **若想更穩定**：可改用 OpenRouter 上的付費模型，例如 `openrouterModel=deepseek/deepseek-v4.1-flash-1214`（OpenRouter 價格約 \$0.02 / \$0.10 per 1M tokens，需要 OpenRouter 餘額）。付費模型不受免費池的 20 次／分、50 次／日限制。

## Cloudflare Workers AI

- **設定欄位**：`useCloudflare` + `cfAccountId` + `cfToken`（兩者需同時填寫）；選填 `cfModel`。
- **預設模型**：`@cf/meta/llama-3.3-70b-instruct-fp8-fast`。
- **請求特性**：`options.rejectIfBusy: true` 快速失敗不排隊；單次上限 `15s`。
- **額度**：免費層每日 10,000 Neurons。
- **自訂模型**：若設定 `cfModel` 則只使用該指定模型。
- **注意**：這是最後順位 AI 備援，只要前面的 Gemini、DeepSeek 官方、Grok 官方、Vercel 或 OpenRouter 成功就不會被呼叫；若想單獨測試 Cloudflare，只需將其餘 `use*` 設為 `false`（**不必刪掉已填的 Key**）。若 `cfAccountId` 非 32 位 hex 或只填了一半，日誌會有 `config warning`。

## 免費 Google 翻譯保底

- 上述 AI 全部失敗、冷卻中、關閉或留空時自動退回。
- **但只要有指定任何 `*Model` 或 `strictModel=true`，就不會退回 Google 翻譯**，而是直接保留原文歌詞 pass-through 並顯示 AI 失敗原因通知。
- 端點順序：`android-at` POST（單次全曲、保留上下文）→ `ios-it` → `dict-chrome-ex`（逐行重複 `&q=`）→ `gtx`。

## 逾時預算與冷卻

- **純 Google 模式（`lyrics-lite` 或完整版未啟用任何 AI 供應商）**：硬超時預算 `7s`；單次 Google 請求上限 `3.5s`（`lyrics-lite` 模組 `timeout=10s`、完整版 `timeout=18s`，仍低於 Spotify 約 20s 等待；450ms 冷啟動對沖與快取命中速度不變）。
- **啟用 AI**：模組 `timeout=18s`（嚴格低於 Spotify iOS 的 `20s` 硬斷線門檻）。
- **自動模式**（未指定任何 `*Model`，可能退回 Google）：總預算 `14.5s`，保留 `2s` 給 Google 翻譯，AI 截止 `12.5s`。
- **指定任何 `*Model` 或 `strictModel=true`**（不退回 Google）：總預算為 `17s`；因不退回 Google，不再保留 2s 給 Google，**AI 截止為 `17s`**（模組 `timeout=18s`、Spotify 硬限制 `20s`）。
- **各供應商單次上限**：
  - 重型 Gemini（`gemini-helium`／`gemini-4-hydrogen` 等非 flash-lite）：`4s`；逾時立即冷卻 5 分鐘並跳轉 `gemini-3.5-flash-lite`。
  - 其餘 Gemini 與 Vercel 備援模型：`5s`。
- Vercel 主模型 DeepSeek V4.1 Flash 1214：`15s`（原本 7s 對 60 行以上歌詞太短，容易逾時）。
- 官方 DeepSeek、官方 Grok、OpenRouter 與 Cloudflare：`15s`。
- 實際仍受層級預算限制：指定模型／`strictModel` 單獨使用時可吃滿各供應商上限（Vercel DeepSeek／官方 DeepSeek／Grok／OpenRouter／Cloudflare 為 15s）；自動模式受 12.5s AI 截止限制最多 12.5s。
- **小型顯式接替鏈的 Grok 保留時間**：在指定模型／`strictModel` 模式且同時配置 Vercel→Grok（例如 `aiOrder=vercel,grok`，啟用的層級 ≤3）時，會替下游 Grok 保留 `7s`：Vercel 約可用 `10s`，Vercel 失敗後 Grok 約有 `7s`。若 Vercel 很快失敗（402／403／429），Grok 仍可用幾乎完整的 15s；若 Vercel 是慢慢逾時，Grok 只剩約 7s，長歌詞搭配 `grok-4.7` 可能仍偏慢，建議 fallback 用較快的 `grok-4.3`（`grokModel` 留空即預設）或只使用 Vercel。
- **動態預留（依成功延遲保守微調）**：每個供應商最近 5 次「完整且有變更」的成功翻譯耗時（量化為 250ms 區間、48 小時 TTL、6 小時刷新防抖，避免多餘寫入）會記錄在 `spotify_lyrics_ai_latency_v1`。當某下游供應商累積至少 3 個有效樣本，會以最近樣本的 **最大值（`max`）× 1.2** 估計實際需要時間（`observed` 下限 `1500ms`），再將該下游預留設為 `max(靜態預留 × 0.6, min(靜態預留, observed))`——也就是**只會下調、絕不高於原本靜態預留**（註：4 層靜態 `2000ms` 與 6 層靜態 `1600ms` 下，`observed` 下限 `1500ms` 高於 `0.6×`，實際下限為 `1500ms`）。例：Grok 最近 3 次成功都是 4s → 特別保留由 7s 降到 4.8s，Vercel 可用約 12.2s；若樣本不足 3 次、過期或較慢，維持原本 7s。若該下游供應商後續發生逾時，會自動清除其延遲歷史退回靜態預留，避免因短歌樣本導致長歌永久被截短餓死；`resetAi` 也會一併清除。日誌會顯示 `dynamic tier reserve: grok:grok-4.3=4800ms (base 7000ms, max 4000ms x1.2, samples 3)`。
- **內容／格式問題不冷卻**：模型輸出被截斷（`finishReason:length`）、內容過濾（`finishReason:content_filter`）、拒答（`AI refusal`）、只有思考內容、JSON 無法解析、行數不符或整批未翻譯，都視為模型輸出品質問題，不寫入供應商冷卻，直接往下一層或保留原文；只有 HTTP 狀態錯誤、逾時、配額與認證問題才會冷卻。
- **層級保留預算**：每個下一級服務商各硬保留 `2.5s`；4 層同時啟用時每層 `2.0s`；6 層（Gemini＋DeepSeek 官方＋Grok 官方＋Vercel＋OpenRouter＋Cloudflare）同時啟用時每層 `1.6s`，自動模式最壞情況仍控制在 `12.5s` AI 預算內。
- **冷卻時間**：
  - 一般 429：5 分鐘。
  - 每日配額 429（`per day`、`daily`、`rpd`、`free-models-per-day` 等）：60 分鐘。
  - 401／402／403（或 Gemini 集團級錯誤）：10 分鐘。
  - 其他錯誤／逾時：5 分鐘。
  - OpenRouter 上游 429（非每日配額）：60 秒。
  - 更新 script 或更改供應商／模型設定時，舊冷卻會自動失效；同設定下要立刻重試可用 `resetAi`（見 [設定與排查](lyrics-setup.md)）。
