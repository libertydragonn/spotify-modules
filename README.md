# Spotify Modules (Hardened Unified Repo)

整合並強化兩套 Spotify 代理模組，所有腳本、圖示與設定皆完全自託管於本倉庫，**零第三方腳本依賴**，不再需要維護多個 Fork。

## 使用前提

> [!IMPORTANT]
> **僅支援 iOS / iPadOS（macOS 僅 Quantumult X 與 Shadowrocket 支援；不支援 Android、Windows 或網頁版 Spotify），且必須開啟 MITM HTTPS 解密並連接代理節點才能使用。**
>
> 1. **開啟 MITM（HTTPS 解密）**：請先在代理工具（Surge / Shadowrocket / Loon / Quantumult X / Stash）中開啟 MITM，並**安裝且信任對應的 CA 憑證**，模組才會生效。模組已自動將解密主機範圍收緊為 `spclient.wg.spotify.com` 與 `*-spclient.spotify.com`。
> 2. **連接代理節點（如 VLESS、WireGuard 等協定）**：流量須透過代理節點與 MITM 處理才會生效，請先連接可用的 **VLESS**、**WireGuard** 等協定節點；如需自建節點，可於 VPS 使用 [3x-ui](https://github.com/MHSanaei/3x-ui) 等面板架設。若沒有 VPS，也可前往 [Proton VPN](https://protonvpn.com/) 註冊帳號，於官網後台下載 **WireGuard** 設定檔匯入上述代理工具使用。

> **重要提醒**：`full`（完整去廣告版）與 `lite`（輕量版）會攔截相同的 `bootstrap` 與 `customize` 端點，**請擇一啟用，勿同時開啟**。若你的帳號本身為**正版 Spotify Premium，通常不需啟用 `full` / `lite`**；兩套模組皆已內建真實 Premium 偵測並自動放行，避免覆寫 Spotify 9.2.x 新版原生功能（例如官方 `文A 翻譯`）。免費帳號啟用後建議重新登入 Spotify 以套用設定，音質無法設為「超高」。

### 支援平台與代理用戶端（iOS / iPadOS；macOS 僅 Quantumult X / Shadowrocket）

本倉庫僅支援 **iOS / iPadOS** 平台，**macOS 僅 Quantumult X 與 Shadowrocket 支援**（不支援 Android、Windows 或網頁版 Spotify）。下列 App 皆需於非中國大陸區 Apple App Store 下載：

| 代理用戶端 | 支援平台 | 支援格式與模組 | App Store 連結 |
| :--- | :--- | :--- | :--- |
| Shadowrocket | iOS / iPadOS / macOS | `.module`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id932747118) |
| Surge | iOS / iPadOS | `.module`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1442620678) |
| Loon | iOS / iPadOS | `.lpx` / `.plugin`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1373567447) |
| Quantumult X | iOS / iPadOS / macOS | `.conf`（`lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1443988620) |
| Stash | iOS / iPadOS | `.stoverride`（`lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1596063349) |

## 訂閱連結

### `full` — 完整去廣告版（基於 `devchristian1337/loon-plugins`）

包含播放、首頁、搜尋、捲動廣告移除、新版 Spotify 設定端點支援（9.1.98+），以及可選的 Podcast 推薦隱藏。免費帳號會自動保留伺服器下發的 `lyrics`／`translation` 新版旗標；正版 Premium 帳號則自動放行。

| 用戶端 | 連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/full/spotify-vip.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/full/spotify-vip.lpx` |

### `lite` — 輕量版（基於 `app2smile/rules`）

僅修改帳號屬性並修正歌手/專輯清單展示，腳本體積小、零壓縮與零外部依賴；偵測到真實 Premium 帳號時自動放行。

| 用戶端 | 連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.module` |
| Loon (`.plugin`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.plugin` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.stoverride` |

### `lyrics` — Spotify 歌詞翻譯（選填 AI 語境翻譯 + 免費 Google 翻譯）

預設**免 API Key** 使用多端點 **Google 翻譯**自動備援（`android-at` POST → `ios-it` → `dict-chrome-ex` → `gtx`），取代原 `app2smile/rules` 的百度翻譯版本，降低單一 VPS／機房 IP 遇到 HTTP 429 的機率。預設語言為 `zh-TW`（可透過參數 `lang` 改為 `zh-CN`、`en`、`ja`、`ko` 等）。

> **選填 AI 語境翻譯（BYOK，嚴格優先順序與獨立開關）**：若想讓俚語、雙關與隱喻翻得更到位，可填入以下任一或全部 API Key；每個供應商皆提供獨立開關（`useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`，預設 `true`），可隨時暫停單一服務商而**不需刪除已填的 Key**，失敗／限流／超時／內容封鎖／格式異常時自動降級（留空或關閉開關則完全不呼叫 AI；一旦設定 `*Model` 或 `strictModel=true`，降級規則見下方「只使用指定模型」）：
> 1. **Google Gemini（`useGemini` + `geminiKey`）**：`gemini-helium`（20 RPD，`MINIMAL`）→ `gemini-4-hydrogen`（20 RPD，`LOW`）→ `gemini-3.5-flash-lite`（500 RPD，`MINIMAL`）→ `gemini-3.1-flash-lite`（500 RPD，`MINIMAL`）（`gemini-4-hydrogen` 因 Gemini 4 系列不支援 `MINIMAL` 會自動改送 `thinkingLevel: "LOW"`，其餘維持 `"MINIMAL"` 以壓低延遲與輸出；需連線台灣／日本／新加坡／美國等支援地區代理節點，不支援香港 IP；Google AI Studio 免費層免綁卡，合計每日免費 **1,040 次請求**，於美西時間午夜重置；遇到每日配額 `429` 會自動冷卻 60 分鐘立即切換下一個模型；若遇到帳號／地區級錯誤如 HTTP 400 不支援地區或金鑰無效、401／403，會直接將整組 Gemini 冷卻 10 分鐘並立刻轉交官方 DeepSeek → 官方 Grok → Vercel → OpenRouter → Cloudflare；若設定 `geminiModel`（例如 `gemini-helium`）則只會使用該模型，不再嘗試上述其他 Gemini 備援）。
> 2. **官方 DeepSeek API（`useDeepseek` + `deepseekKey`，選填 `deepseekModel`）**：預設使用 **`deepseek-flash`**（目前由 DeepSeek-V4.1-Flash-1214 提供；`thinking: { type: "disabled" }` 關閉思考、`response_format: { type: "json_object" }` 強制 JSON，單次上限 `7s`）；若設定 `deepseekModel`（例如 `deepseek-v4-pro`）則只會使用該模型，不再附加 `deepseek-flash` 備援，失敗時依一般規則往下一層（不退回 Google 翻譯）。端點 `https://api.deepseek.com/chat/completions`（Bearer `deepseekKey`）。**付費餘額制、非免費層**（platform.deepseek.com 儲值）；依官方 2026-12 價目（每 1M tokens，快取未命中）：**尖峰 $0.30 輸入／$1.20 輸出、離峰 $0.15／$0.60**（尖峰為 UTC 週一至週五 01:00–04:00 與 06:00–10:00，其餘含週末為離峰；依每首約 600 input + 500 output 估算，尖峰約 \$0.00078／首、離峰約 \$0.00039／首）。**定位**：與 Vercel 主模型同一顆 DeepSeek-V4.1-Flash-1214，但走 DeepSeek 官方直連，離峰更便宜、不受 Gateway 免費層模型限制；適合已儲值官方餘額、想要最穩定中文譯文的人。`deepseekModel` 可填 `deepseek-v4-pro` 等（較貴且預設思考，可能較慢）。若 `deepseekKey` 留空或 `useDeepseek=false`，此層完全不呼叫。401／402（餘額不足）／403 會把整組 DeepSeek 冷卻 10 分鐘並直接往下一層。
> 3. **官方 Grok API（`useGrok` + `grokKey`，選填 `grokModel`）**：預設使用 **`grok-4.3`**（官方 Grok 目前最便宜的型號；1M 上下文；`reasoning: { effort: "none" }` 關閉推理、`text.format` 用 `json_schema` 約束 `{"t":[string,...]}`、`store: false` 關閉 Responses API 的伺服端回應儲存、`max_output_tokens: 4096`，單次上限 `7s`）。端點為 Grok 官方 **Responses API** `https://api.grok.com/v1/responses`（Bearer `grokKey`；官方已將舊 Chat Completions 標為 legacy/deprecated，因此這裡用 Responses API）。**所有 Grok 付費會員方案都包含 API**：The X Subscription 的所有付費方案（Plus、Premium、Super、Ultra）以及 SuperGrok 等 Grok 會員，都包含 Grok API 使用權；**Plus 是入門方案，官方方案表已列明含 Grok API**，Premium／Super／Ultra 相對 Plus 提供 4x／15x／50x 使用額度。可用同一個 Grok 帳號登入 Grok Console（console.x.ai）建立 API Key，直接調用官方 Grok API；**API 用量會計入會員的每週 included usage**（Dashboard 會把 API 與 Chat／Grok Build 一起顯示，例如「API 11%・Chat 8%」），在每週額度內不需另外儲值 API credits（Credit balance 可為 \$0.00）。若超過每週 included usage，才依帳號方案使用 Additional usage／top-up credits 或停止；非會員或其他方案的 API 計費則以 Grok Console 顯示為準。`grok-4.3` 官方價 **\$1.25 輸入／\$2.50 輸出 per 1M**（<200k prompt；每首約 600 input + 500 output 估算約 \$0.002／首，約為官方 DeepSeek 的 2.5–5 倍、但仍約為 `gpt-4o` 的三分之一）。`grokModel` 可填 `grok-4.7`／`grok-4.6`／`grok-4.5`（較高品質但每 1M \$2／\$6，且無法關閉推理；腳本會改送 `reasoning.effort: "low"` 以控制延遲與費用）或 `grok-4.20-0309-non-reasoning` 等（不送 reasoning 欄位）；若設定 `grokModel`（例如 `grok-4.7`）則只會使用該模型，不再附加 `grok-4.3` 備援，失敗時依一般規則往下一層（不退回 Google 翻譯）。若 `grokKey` 留空或 `useGrok=false`，此層完全不呼叫。401／402／403 會把整組 Grok 冷卻 10 分鐘並直接往下一層。
> 4. **Vercel AI Gateway（`useVercel` + `vercelKey`，選填 `vercelModel`）**：預設留空或保持 `none`，自動依序使用「品質優先、但仍然平價」且支援免費層額度（Free-Tier eligible）的模型：**`deepseek/deepseek-v4.1-flash-1214`**（\$0.25 / \$1.00 per 1M，`reasoning_effort: "none"` 關閉思考以壓低延遲與費用；2026-12 新世代、官方模型卡標示 552B MoE／8B・16B 啟動參數／1M 上下文，屬大型模型而非 Lite 等級，中文語境與歌詞意譯預期優於舊預設 Gemini 2.5 Flash-Lite；單次上限 `7s`）→ **`google/gemini-2.5-flash-lite`**（\$0.10 / \$0.40 per 1M，`reasoning_effort: "none"`）→ **`openai/gpt-5-nano`**（\$0.05 / \$0.40 per 1M，`reasoning_effort: "minimal"`）→ **`openai/gpt-4.1-nano`**（\$0.10 / \$0.40 per 1M，無思考 Token 開銷）；**上述自動降級鏈只在 `vercelModel` 留空／`none` 時生效**：主模型若限流、逾時、被拒或格式異常，會自動降級到後面三個昔日超低價模型；**若設定 `vercelModel`（例如 `deepseek/deepseek-v4.1-flash-1214`）則只會使用該模型，不再附加 Gemini 2.5 Lite／GPT-5 Nano／GPT-4.1 Nano 等備援，也不會退回 Google 翻譯**。請求端點為 `https://ai-gateway.vercel.sh/v1/chat/completions`。**免費用戶每月含 \$5 免費額度**（自首次請求起算，每 30 天重置，按上游模型原價計費無加成；依每首歌約 600 input + 500 output tokens 估算，按目錄標價主模型 DeepSeek 單首約 \$0.00065，每月 \$5 免費額度約可翻譯 **7,500–7,900 首歌**，Gateway 若路由到較低價上游實際可翻更多；若降級到 Gemini 2.5 Flash-Lite／GPT-5 Nano／GPT-4.1 Nano，單首約 \$0.00023–\$0.00026，約可翻譯 19,000–21,000 首）。**為什麼不選高價旗艦？** 例如 `openai/gpt-4o`（\$2.50 / \$10.00 per 1M，單首約 \$0.0065、\$5 僅約 770 首，比 DeepSeek 主模型貴約 10 倍）不會列入預設。**不選非免費層模型**：`google/gemini-3.5-flash-lite`、`google/gemini-3.1-flash-lite` 等目前不適用免費層額度（免費層會回 HTTP 403），只適合作為已購買付費額度時的手動 `vercelModel` 選項；**舊版預設 `google/gemini-3.5-flash-lite` 若仍留在舊參數中，現在會視為你指定的單一模型：遇到 HTTP 403 不會再自動改試 DeepSeek，請把 `vercelModel` 改回 `none`／留空以使用新的預設鏈**。**若你曾手動把 `vercelModel` 固定為 `google/gemini-2.5-flash-lite`，也請改回 `none` 或留空才會套用新的主模型**；若手動將 `vercelModel` 設為高價旗艦模型，日誌會提示 `config warning`。**官方注意事項**：需先在 Vercel 團隊綁定有效付款方式（信用卡驗證）才會啟用免費 \$5 額度（Auto-reload 預設關閉，不會自動扣款）；一旦購買付費 AI Gateway 額度，團隊會轉為付費層且每月 \$5 免費額度將停止；免費層僅開放 Free-Tier 可用模型（自動模式下單一模型回傳 HTTP 403／429 會自動切換下一個平價 Vercel 模型；若為 401 金鑰無效、402 額度用盡或帳戶需驗證付款方式，則會立即將整組 Vercel 冷卻 10 分鐘並降級至 OpenRouter；手動指定 `vercelModel` 時只會試該模型）。
> 5. **OpenRouter 免費模型（`useOpenrouter` + `openrouterKey`，選填 `openrouterModel`）**：預設使用**免費自動接替鏈**：**`google/gemma-4-26b-a4b-it:free`**（Google Gemma 4 26B A4B，指令微調 MoE、推理預設關閉、速度快且多語翻譯佳）→ `nvidia/nemotron-3.5-lightning:free` → `google/gemma-4-31b-it:free`。請求會透過 OpenRouter 官方 `models` 陣列一次送出（**全部皆為 `:free`，不會誤用付費模型**），並以 `reasoning: { enabled: false }` 關閉混合推理模型的思考；**OpenRouter 的 `models` 陣列硬性上限是 3 個模型（主模型也算在內），超過會回傳 HTTP 400 `'models' array must have 3 items or fewer.`，所以免費鏈固定最多 3 個**。當主模型被上游限流（HTTP 429）、過載或拒答時，OpenRouter 會自動改用下一個免費模型，日誌與標籤會顯示實際回答的模型（例如 `OpenRouter Nemotron Lightning`）。`openrouterModel` 留空或明確設為 `google/gemma-4-26b-a4b-it:free` 都會使用這條免費接替鏈；設成其他模型（例如 `openrouter/free` 官方隨機免費路由，或付費的 `deepseek/deepseek-v4.1-flash-1214`）則只使用該指定模型（單次上限 `15s`）。免費額度：未儲值帳號每分鐘 20 次、每日 50 次；儲值至少 \$10 後每日 1,000 次（每日 00:00 UTC 重置）。
> 6. **Cloudflare Workers AI（`useCloudflare` + `cfAccountId` + `cfToken`，選填 `cfModel`）**：預設 `@cf/meta/llama-3.3-70b-instruct-fp8-fast`（需兩者同時填寫；免費層每日 10,000 Neurons，啟用 `options.rejectIfBusy: true` 快速失敗不排隊）；若設定 `cfModel` 則只使用該指定模型。**注意**：這是最後順位 AI 備援，只要前面的 Gemini、DeepSeek 官方、Grok 官方、Vercel 或 OpenRouter 成功就不會被呼叫；若想單獨測試 Cloudflare，只需將其餘 `use*` 設為 `false`（**不必刪掉已填的 Key**）。
> 7. **免費 Google 翻譯保底**：上述 AI 全部失敗、冷卻中、關閉或留空時自動退回；**但只要有指定任何 `*Model` 或 `strictModel=true`，就不會退回 Google 翻譯，而是直接保留原文歌詞 pass-through（並顯示 AI 失敗原因通知）**（純 Google 模式硬超時預算 `3.2s`；啟用 AI 時模組 `timeout=18s`；自動模式總預算 `14.5s`［嚴格低於 Spotify iOS 的 `20s` 硬斷線門檻，確保不卡白畫面］並保留 `2s` 給 Google 翻譯保底；**指定任何 `*Model` 或 `strictModel=true` 時因不退回 Google，總預算延長為 `17s`（AI 截止 `15s`，仍低於模組 `18s` 與 Spotify `20s`）**；`gemini-helium`／`gemini-4-hydrogen` 等重型模型單次上限 `4s`，一旦超時立即寫入 5 分鐘冷卻並跳轉高速 `gemini-3.5-flash-lite`；其餘 Gemini 模型與 Vercel 備援單次上限 `5s`；Vercel 主模型 DeepSeek V4.1 Flash 1214 與官方 DeepSeek 單次上限 `7s`；官方 Grok、OpenRouter 與 Cloudflare 單次上限 `15s`（實際仍受層級預算限制；指定模型／`strictModel` 單獨使用時可吃滿 15s，自動模式受 12.5s AI 截止限制最多 12.5s；OpenRouter 免費模型回應較慢，原本 5s 幾乎必逾時；避免長歌詞因原本 5–10s 逾時被冷卻）。每個下一級服務商各硬保留 `2.5s`［4 層同時啟用時每層 `2.0s`；6 層（Gemini＋DeepSeek 官方＋Grok 官方＋Vercel＋OpenRouter＋Cloudflare）同時啟用時每層 `1.6s`，自動模式最壞情況仍嚴格控制在 `12.5s` AI 預算內］）。
>
> - **優先順序與調整**：預設為 Gemini → 官方 DeepSeek → 官方 Grok → Vercel → OpenRouter → Cloudflare → Google 翻譯；只有填了 Key 且對應 `use*` 為 `true` 的層才會被呼叫，未填的層直接跳過（舊有用戶不填新 Key 行為不變）。若同時填 DeepSeek 與 Grok 但想先用 Grok，設 `useDeepseek=false`；想先吃 Vercel 免費額度，設 `useDeepseek=false`、`useGrok=false`（或不填官方 Key）；若同時有 Gemini Key 但想先用官方付費模型，再設 `useGemini=false`。官方 Grok／DeepSeek 為官方計費（Grok 會員的 API 用量計入會員每週 included usage，超過才看 Additional usage；DeepSeek 為官方餘額制），與 Vercel 每月免費額度分開計費；實際譯文品質建議用同一首歌 A/B 比較後再決定。
> - **只使用指定模型 / 不再向下降級（`*Model` 與 `strictModel`）**：
>   - **供應商層級（指定模型後即生效）**：只要設定了 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel` 或 `cfModel`，該供應商就**只會呼叫你指定的那一個模型**，不再附加該供應商的預設備援模型，也**不再退回 Google 翻譯、不做官方簡中→繁中的 Google 轉換**（Spotify 若已有精確的 `zh-Hant` 官方翻譯仍直接使用）。例：`vercelModel=deepseek/deepseek-v4.1-flash-1214` → Vercel 只會用 DeepSeek，不會再試 `google/gemini-2.5-flash-lite`／`openai/gpt-5-nano`／`openai/gpt-4.1-nano`；`geminiModel=gemini-helium` → Gemini 只會用 helium，不會再試 4-hydrogen／3.5-flash-lite／3.1-flash-lite。若該模型失敗，**其他已啟用的供應商仍可能被嘗試**（除非你設 `use*=false` 或 `strictModel=true`）；全部失敗時直接保留原文歌詞 pass-through，並跳出「AI 翻譯失敗，已保留原文」通知顯示錯誤原因。
>   - **全域嚴格模式（`strictModel=true`）**：多模型供應商（Gemini／DeepSeek／Grok／Vercel）只使用明確指定的 `*Model`，沒有指定模型就完全不呼叫；**單一模型供應商 OpenRouter／Cloudflare 只要有啟用並填了 Key，就會用其唯一模型（OpenRouter 預設 `google/gemma-4-26b-a4b-it:free`、Cloudflare 預設 `@cf/meta/llama-3.3-70b-instruct-fp8-fast` 或你的 `cfModel`），不需要另填 `openrouterModel`／`cfModel`**。若不想讓它們成為備援，設 `useOpenrouter=false`／`useCloudflare=false` 或留空 Key。指定模型失敗或沒有可用 Key 時直接保留原文歌詞 pass-through（Google 翻譯與官方簡中→繁中轉換在上述指定模型時已停用，精確 `zh-Hant` 官方翻譯仍優先）。若完全沒有設定任何 `*Model`，`strictModel=true` 會被忽略並在日誌顯示 `config warning`，維持原本自動模式。
>   - **快取**：AI 快取只會接受由**目前允許的模型清單**（`ai=[...]`）產生的條目；切換模型或供應商後不會再吃到舊模型的 AI 快取（即使完全沒指定模型也一樣）。指定模型後亦不會讀取舊的 Google 翻譯快取。同一允許模型仍會命中自己的快取；需要強制重譯請用 `clearCache`。注意：以上只清**腳本快取**，Spotify App 自己的歌詞快取仍可能讓舊歌直接顯示舊譯文而不觸發腳本（見下方說明）。
>   - **實際例子**：只想用 Vercel DeepSeek、絕不降級到 Vercel 的 Gemini 2.5 Lite 或 Google 翻譯 → 設 `vercelModel=deepseek/deepseek-v4.1-flash-1214`；想連其他供應商都完全不要 → 再加 `strictModel=true`。只想用 Gemini helium → 設 `geminiModel=gemini-helium`（再加 `strictModel=true` 即完全只允許它）。只想用 Cloudflare → 填 `cfAccountId`／`cfToken`、把其他 `use*=false`（`cfModel` 可留空用預設模型）；即使 `grokModel` 還留著舊值，`strictModel=true` 仍會允許 Cloudflare 的預設模型。只想用免費 Grok → 填 `grokKey`、`grokModel=grok-4.3`、`useCloudflare=false`／`useOpenrouter=false`（或留空其 Key），再配合 `strictModel=true`。只想用免費 OpenRouter → 填 `openrouterKey`、把其他 `use*=false`（`openrouterModel` 可留空用預設 Gemma 4 26B，或填 `openrouterModel=openrouter/free`／其他 `:free` 模型），再配合 `strictModel=true`。
> - **設定方式**：
>   - **Shadowrocket / Surge（推薦，更新模組不會遺失 Key）**：打開 `配置` → `模組` → 點擊 `Spotify 歌詞翻譯（Google / AI）` → **`編輯參數`**，在 `geminiKey`、`deepseekKey`、`grokKey`、`vercelKey`、`openrouterKey`、`cfAccountId`、`cfToken` 欄位將預設的 `none` **直接取代為純金鑰**（**不要**加 `{{{ }}}`、不要加引號、不要有前後空白；不用的欄位保持 `none` 或留空；模型欄位 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel`、`cfModel` 填了就會「只使用該模型」，留空／`none` 才走自動備援鏈；`strictModel` 預設 `false`，設 `true` 且至少填一個模型欄位時只允許指定模型），並保持 `[Script]` 裡原本的 `{{{...}}}` 原樣不動，軟體執行時會自動代入（儲存於本地 `.meta`）。因 `.module` 模組格式僅支援文字參數列（無原生開關元件），想暫停某個服務商時只需將對應的 `useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare` 改為 `false` 即可保留原本的金鑰。預設 `showModel=true` 會於每首歌**第一句譯文尾端**即時加上模型標籤（如 `〔Gemini Helium〕`、`〔Gemini 4 Hydrogen〕`、`〔Gemini 3.5 Flash-Lite〕`、`〔Gemini 3.1 Flash-Lite〕`、`〔DeepSeek V4.1 Flash〕`、`〔Grok 4.3〕`、`〔Vercel DeepSeek V4.1 Flash〕`、`〔Vercel Gemini 2.5 Lite〕`、`〔Vercel GPT-5 Nano〕`、`〔Vercel GPT-4.1 Nano〕`、`〔OpenRouter〕`、`〔Cloudflare Llama 3.3〕`、`〔Google 翻譯〕`），想隱藏可改為 `false`。預設 `cache=true` 會在本機保留 7 天翻譯快取；若改為 `false`，除了完全不讀寫腳本翻譯快取（AI 與 Google 皆不使用），也會在下次觸發時**自動清空已儲存的 `spotify_lyrics_cache_v1`**（註：已在 Spotify 畫面開過的歌仍需到 Spotify `設定 → 儲存空間 → 清除快取` 才會重抓）。只想清一次而保留快取，請用下方「一鍵清除已翻譯歌詞快取（`clearCache`）」；更新模組或修改參數後，請在模組上點**`更新`**，並重新點選目前設定的**`使用配置`**（或重開 VPN 隧道）確保最新 MITM 主機與參數生效。
>   - **手動編輯 `[Script]` 純文本（不推薦，更新模組會覆蓋）**：必須將整個 `{{{...}}}` **連同三個大括號一起替換成純金鑰**（並保留外層雙引號）。若誤包 `{{{ }}}`，腳本會將其判定為未填寫的佔位符而直接忽略：
>     - ✅ 正確：`argument="lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false&resetAi=false&strictModel=false&useGemini=true&geminiKey=AIzaSy你的Key&geminiModel=none&useDeepseek=true&deepseekKey=sk-ds你的Key&deepseekModel=none&useGrok=true&grokKey=xai-你的Key&grokModel=none&useVercel=true&vercelKey=vck_你的Key&vercelModel=none&useOpenrouter=true&openrouterKey=sk-or-v1-你的Key&openrouterModel=none&useCloudflare=true&cfAccountId=none&cfToken=none&cfModel=none"`
>     - ❌ 錯誤：`argument="lang=zh-TW&mode=bilingual&showModel=true&cache=true&useGemini=true&geminiKey={{{AIzaSy你的Key}}}&..."`
>   - **Loon / Stash / Quantumult X**：Loon 的外掛參數使用**原生 iOS 開關按鈕（`switch`）**管理 `showModel`、`cache`、`clearCache`、`resetAi`、`strictModel`、`useGemini`、`useDeepseek`、`useGrok`、`useVercel`、`useOpenrouter`、`useCloudflare`（可一鍵切換開關而不清空 Key），並支援填入 `geminiKey`、`deepseekKey`、`grokKey`、`vercelKey`、`openrouterKey` 等與選填 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel`、`cfModel`（留空走各供應商預設主模型與備援順序；填了只使用該模型），以及 `strictModel` 嚴格模式開關（只允許明確指定的模型，不退回其他供應商或 Google 翻譯）；Stash 直接在 `argument` 調整；Quantumult X 請在 `$prefs` 寫入對應鍵名 `spotify_lyrics_gemini_key`、`spotify_lyrics_deepseek_key`、`spotify_lyrics_deepseek_model`、`spotify_lyrics_grok_key`、`spotify_lyrics_grok_model`、`spotify_lyrics_vercel_key`、`spotify_lyrics_vercel_model`、`spotify_lyrics_openrouter_key`、`spotify_lyrics_cf_account_id`、`spotify_lyrics_cf_token`（獨立開關：`spotify_lyrics_use_gemini`、`spotify_lyrics_use_deepseek`、`spotify_lyrics_use_grok`、`spotify_lyrics_use_vercel`、`spotify_lyrics_use_openrouter`、`spotify_lyrics_use_cloudflare`；其他選填：`spotify_lyrics_show_model`、`spotify_lyrics_cache`、`spotify_lyrics_clear_cache`、`spotify_lyrics_reset_ai`、`spotify_lyrics_strict_model`、`spotify_lyrics_gemini_model`、`spotify_lyrics_openrouter_model`、`spotify_lyrics_cf_model`）。
>   - **一鍵清除已翻譯歌詞快取（`clearCache`，一次性，不關閉快取、不清 Key）**：
>     - **Loon（原生開關，一鍵）**：打開歌詞外掛 → 把 **`Clear lyric cache once`** 開關打開。下一次歌詞請求時會先清空 `spotify_lyrics_cache_v1`，該次請求立即重新翻譯並寫回新快取；之後即使開關留在開啟狀態也只清一次，快取照常運作。要再清一次：把開關關掉，播任意一首外語歌讓腳本看到關閉狀態後，再打開。
>     - **Surge / Shadowrocket**：模組 →「編輯參數」把 `clearCache` 由 `false` 改成 `true`，或直接填新的任意字串（例如 `clear2`）。下次歌詞請求會清除一次並保持快取開啟；要再清一次可填另一個新字串，或改回 `false` 並播一首歌後再設 `true`。
>     - **Stash**：把 `argument` 的 `clearCache` 改為 `true`（或新的任意字串），規則同 Surge。
>     - **Quantumult X**：在 `$prefs` 設 `spotify_lyrics_clear_cache=true`（或任何非 `false` 的新字串）；要再清一次請改為另一個新字串，或先設 `false` 並播一首歌後再設 `true`。
>     - 清除成功會顯示通知「已清除 N 筆翻譯快取」（Quantumult X 視通知權限），日誌顯示 `clearCache one-shot cleared N cached translation(s)`。只會清腳本自己的 `spotify_lyrics_cache_v1`（AI 與 Google 譯文共用），**不會**重置 AI 冷卻／供應商偏好，也**不會**清 Spotify App 自己的歌詞快取；若歌曲已在 Spotify 內快取，仍需播一首新的外語歌或到 Spotify `設定 → 儲存空間 → 清除快取` 讓 Spotify 重新請求歌詞。**判斷方法**：看日誌有沒有當次的 `spotify-lyrics: format=...` 與 `ai=[...]`；如果播歌後完全沒有新的 `spotify-lyrics:` 記錄、畫面仍是舊的 Google／低階模型標籤，就是 Spotify App 自己快取了歌詞，不是腳本快取沒清（腳本根本沒被觸發）。`cache=false` 仍保留原本「停用快取並每次清空」的行為。
>   - **重置 AI 冷卻狀態（`resetAi`，一次性；不清翻譯快取、不動 Key）**：
>     - 當某供應商被標記 `cooldown`（失敗、限流、逾時、401／402／403 等）時，插件會把最後錯誤原因保存在 `spotify_lyrics_ai_state_v1`（金鑰已遮罩）；下一首的日誌會顯示 `xxx: cooldown (last error: HTTP ...)`，可直接看出是金鑰、權限、額度、逾時還是網路問題。
>     - 要立即重試而不等 5／10 分鐘冷卻：**Loon** 打開 `Reset AI cooldowns once` 開關；**Surge／Shadowrocket** 把 `resetAi` 由 `false` 改為 `true`（或新字串）；**Stash** `argument` 設 `resetAi=true`；**Quantumult X** `$prefs` 設 `spotify_lyrics_reset_ai=true`。下一次歌詞請求會先清除 AI 冷卻狀態再重試所選模型；日誌顯示 `resetAi one-shot cleared AI cooldown state`，並通知「已重置 AI 冷卻狀態」。重複使用規則同 `clearCache`（Loon 關掉後播一首歌再開；其他可換新字串或 false→true）。
>     - 只清 AI 冷卻／錯誤狀態，不清 `spotify_lyrics_cache_v1` 翻譯快取、不清 Key、不改供應商偏好。
> - **如何確認 AI 已生效 / 排查未觸發**：
>   - **務必開啟一首「從未看過歌詞的全新外語歌」**（或先到 Spotify `設定 → 儲存空間 → 清除快取` 後重啟 Spotify），因為 Spotify 會把開過的歌詞快取在本機，重開同一首歌**不會**發出 `/color-lyrics/` 請求，腳本也不會被觸發。
>   - **畫面即時檢視**：開啟 `showModel=true`（模組預設開啟）後，第一句譯文尾端會直接顯示模型名稱（例如 `〔Gemini Helium〕`、`〔Gemini 4 Hydrogen〕`、`〔Gemini 3.5 Flash-Lite〕`、`〔Gemini 3.1 Flash-Lite〕`、`〔DeepSeek V4.1 Flash〕`、`〔Grok 4.3〕`、`〔Vercel DeepSeek V4.1 Flash〕`、`〔Vercel Gemini 2.5 Lite〕`、`〔Vercel GPT-5 Nano〕`、`〔Vercel GPT-4.1 Nano〕`；命中快取會顯示 `·快取`），免翻日誌就能確認目前是哪個模型翻譯。
>   - **代理日誌檢視**：查看 `spotify-lyrics:` 開頭的記錄：
>     - `ai=[gemini:gemini-helium,...]` ＝ **已成功讀到 Key**；若顯示 `ai=none` ＝ **未讀到有效 Key**（同時檢查是否把對應的 `use*` 開關設為 `false`，以及下一行是否有 `config warning:` 提示誤包 `{{{ }}}`、含空白或 `cfAccountId` 缺漏／格式錯誤）。
>     - `via gemini:gemini-helium`（或 `gemini-4-hydrogen` / `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `deepseek:deepseek-flash` / `grok:grok-4.3` / `vercel:...` / `openrouter:...` / `cloudflare:...`）＝ **AI 已成功生效**。
>     - `AI fallback to Google Translate (...)` ＝ **自動模式下已呼叫 AI 但失敗降級**，括號內會顯示實際 HTTP 錯誤原因（例如地區不支援、金鑰無效或配額已滿，且已自動遮罩金鑰）。
>     - `explicit model selected and AI failed; keeping original lyrics ...` ＝ **你指定了模型但該模型失敗**，這次保留原文、沒有退回 Google 翻譯；同時會彈出「AI 翻譯失敗，已保留原文」通知顯示遮罩後的錯誤原因。
>     - `xxx: cooldown (last error: ...)` ＝ 該供應商在冷卻中、本次直接跳過；括號內是上次失敗原因（金鑰已遮罩）。OpenRouter 上游 429（每次請求）冷卻 **60 秒**，OpenRouter 每日免費額度用完或其他供應商一般 429 冷卻 5 分鐘，每日配額（`free-models-per-day` 等）冷卻 60 分鐘；可用 `resetAi` 立即重置重試或等冷卻到期。
>     - `ignoring AI cooldowns from previous script/config (legacy -> 版本)` 或 `(config changed)` ＝ **舊版 script 或舊設定留下的冷卻已自動失效**，本次會重新嘗試供應商；更新模組或更改供應商／模型／`strictModel` 後不需要再手動清冷卻。
>     - 每行摘要最後的 `ver=2026-12-27.6` ＝ **目前實際執行的 script 版本**；若日誌沒有 `ver=` 或版本較舊，代表 Loon 還在使用舊快取，請重啟 Loon 或等 script 更新後再試。
>     - `HTTP 400: 'models' array must have 3 items or fewer.` ＝ OpenRouter 的 `models` 備援陣列最多 3 個模型；`2026-12-27.6` 起免費鏈已縮為 3 個（主模型在內），若仍看到此錯誤代表 script 尚未更新到 `2026-12-27.6`。
>     - `resetAi one-shot cleared AI cooldown state` ＝ **`resetAi` 已觸發**，AI 冷卻狀態已清除，本次請求會重新嘗試所選模型。
>     - `clearCache one-shot cleared N cached translation(s)` ＝ **`clearCache` 已觸發**，本次請求前已清空 N 筆腳本翻譯快取並重新翻譯（`N=0` 表示原本沒有快取）。
>     - `strictModel=on and AI failed; keeping original lyrics ...` ＝ **`strictModel=true` 已生效且指定模型失敗**，這次直接保留原文、沒有退回其他供應商或 Google 翻譯。
>     - `ignoring cached AI translation by ... (explicit model selection excludes it)` ＝ **指定模型後忽略了其他模型的舊 AI 快取**，改用目前指定的模型重新翻譯。
>     - `OpenRouter free fallback served by ... (primary ...)` ＝ **OpenRouter 主免費模型失敗（常見為上游 429），已由免費接替鏈中的下一個模型成功回答**；標籤與快取會記錄實際回答的模型（例如 `〔OpenRouter Nemotron Super VL〕`）。
>     - `HTTP 429: Provider returned error [Google AI Studio, rate_limit_exceeded, ...]` ＝ **OpenRouter 上游免費模型被限流**（不是金鑰錯誤）；中括號會標出是哪家上游與錯誤類型。OpenRouter 免費額度為每分鐘 20 次、每日 50 次（儲值 \$10 後每日 1,000 次；每日 00:00 UTC 重置）；若是帳號免費額度用完，所有 `:free` 模型都會 429，需等重置或改用付費模型（例如 `openrouterModel=deepseek/deepseek-v4.1-flash-1214`，需 OpenRouter 餘額）。
> - **快取與冷卻隔離**：AI 與 Google 翻譯使用各自獨立的本機雜湊快取命名空間，填入 Key 後不會吃到舊的 Google 機翻快取；API 金鑰僅透過 HTTP 標頭傳送給各自官方主機，**不會**放入 URL、日誌或本機快取。

> **顯示模式（`mode`）與相容性**：
> - **`mode=bilingual`（預設，推薦）**：直接在每句歌詞與預覽行（`preview_lines` / field 17）下方內嵌譯文（`原文\n繁體中文`），同步將 `SYLLABLE_SYNCED` 降回 `LINE_SYNCED` 以保持整行高亮；**免點選原生翻譯選單，日語／韓語／英語等沒有官方翻譯按鈕的歌也能直接顯示繁體中文**（已確認 Spotify iOS 9.2.x 原生選單會忽略 `zh-Hant` 譯文）。即使 `translation_languages`（field 19）標示官方有提供翻譯，雙語模式也不會跳過：若回應內已有官方 `alternatives`（field 9）的繁中則直接內嵌，若僅有官方簡中則轉成繁中（`zh-CN → zh-TW`）以優先保留官方語意且不浪費 AI 配額；若無預載內容才進入 AI / Google 翻譯（`strictModel=true` 或指定任何 `*Model` 時會略過這段 Google 簡轉繁、直接以指定模型翻譯；若已有精確的 `zh-Hant` 官方翻譯仍優先直接內嵌）。
> - **`mode=native`（可選）**：將標準 BCP-47 語言代碼（例如 `zh-Hant`、`zh-Hans`）寫入 `alternatives`（field 9）與 `translation_languages`（field 19），保留原句外觀供原生翻譯選單切換。
> - `lyrics` 涵蓋 `/color-lyrics/v2/track/` 與離線下載 `/color-lyrics/v2/download/track/`，**可與 `full` 或 `lite` 同時啟用（或單獨使用）**。腳本採用純 body 回傳（不改寫 HTTP/2 回應標頭），並強化翻譯品質與首次載入速度：優先使用 `android-at` POST 單次全曲送譯保留上下文（其餘 GET 端點精簡並行分批）、依 Spotify 標示語言傳送明確 `sl=`（日韓曲純拉丁批次自動改 `sl=auto`）、多句分行重建與 70% 對齊覆蓋率檢查、略過純擬聲吟唱（`Ooh`、`La la la` 等）與清理多餘換行／引號／重複譯文、記住可用端點與冷卻機制、冷啟動 450ms 錯峰競速、內容雜湊本機翻譯快取（最多 48 首、7 天，不含歌曲 ID 或憑證）。僅以不帶 Cookie 的請求傳送去重後的純歌詞文字，**不會**轉送 Spotify 請求標頭、Cookie、Authorization Token 或歌曲 ID。

| 用戶端 | 連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.stoverride` |

## 省電與效能最佳化建議

若開啟模組後覺得手機發熱或耗電明顯，建議依序檢查以下設定：

1. **正版 Spotify Premium 請停用 `full` / `lite`，只保留 `lyrics`**：真實 Premium 帳號不需要去廣告或解鎖模組，停用可省下多餘的腳本與 protobuf 解析開銷（本倉庫亦已將 `full` 的 `/gabo-receiver-service` 改為零 JS 的原生 `reject-200` 並移除 `alt-svc: h3` 標頭，且在 `spot-NoScrollAd.js` 偵測到真實 Premium 時直接跳過解析）。
2. **Shadowrocket 全域路由改為「配置（規則分流）」**：切勿長期開著「代理（全域代理）」，否則 Apple iCloud（如 `metrics.icloud.com`、`gateway.icloud.com`）、Spotify 音訊 CDN 與系統連線會全數擠進代理隧道，遇到逾時重試時會讓 CPU 與無線模組無法休眠；規則分流能讓國內／Apple 系統／音訊流量直連，只代理需要的域名。
3. **節點協定關閉 Mux / XHTTP**：若使用自建 VLESS，建議優先採用 **VLESS + Reality（TCP / Vision，不開 Mux）** 或 **WireGuard**（如 Proton VPN 匯出的 WireGuard 設定檔），比 **XHTTP + HTTP/2 Mux** 更省電且不容易出現大量連線斷開重試。
4. **保持 `cache=true`（預設）**：本機快取可保存最多 **48 首／7 天**的翻譯結果，重複聽歌直接命中本機快取，省去網路喚醒與 API 請求；同時腳本也會跳過重複的本機狀態磁碟寫入。切換翻譯模型後若想清掉舊譯文快取，用一次 `clearCache` 即可（快取仍保持開啟），再讓 Spotify 重新請求歌詞便會用新模型重譯。
5. **排錯結束後關閉 PacketTunnel 除錯日誌**：連續寫入詳細連線日誌會明顯增加閃存 I/O 與耗電，僅在排查問題時暫時開啟。

## 已執行的安全性強化

1. **消除第三方供應鏈風險**：所有 `script-path`、`url`、`icon`、`homepage`、`openUrl` 皆改指向本倉庫 `libertydragonn/spotify-modules`，並移除 `lite/spotify.module` 的 `script-update-interval=0`（加上 `timeout=10`）。
2. **移除壓縮混淆與內嵌程式庫**：
   - `full/tools/build-spotify.mjs` 移除 `terser` 依賴，`full/scripts/spot-proto-ev3.js` 改以未壓縮可讀 JS 產出並附 `full/src/proto.js` SHA-256。
   - `lite/scripts/spotify-proto.js` 以零依賴、可讀的 wire-format protobuf 實作取代原本內嵌的 63 KB 壓縮 `protobuf.js`，並移除 `$notification.post` URL 洩漏與當機問題。
   - `lyrics/scripts/spotify-lyrics.js` 以零依賴實作取代原本內嵌的 `protobuf-ts`、`md5` 與 `Env.min.js`，移除百度翻譯 API，改以無 Cookie 的選填 BYOK AI 翻譯鏈（Google Gemini `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → 官方 DeepSeek API `deepseek-flash`（DeepSeek-V4.1-Flash-1214）→ 官方 Grok API `grok-4.3` → Vercel AI Gateway 品質優先平價免費層 `deepseek/deepseek-v4.1-flash-1214` → `google/gemini-2.5-flash-lite` → `openai/gpt-5-nano` → `openai/gpt-4.1-nano` → OpenRouter `google/gemma-4-26b-a4b-it:free` → Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`，附獨立開關 `useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`）與 4 端點 Google 翻譯自動備援（`android-at` POST 單次全曲優先 → `ios-it` → `dict-chrome-ex` 逐行重複 `&q=` → `gtx`；API 金鑰僅透過 HTTP 標頭傳送且不寫入 URL／日誌／快取；支援 `showModel` 即時模型標籤、指定 `*Model` 後只使用該模型（不附加同供應商備援）、`strictModel` 全域嚴格模式（只允許指定模型，失敗保留原文、不退回其他供應商或 Google 翻譯）、`clearCache` 一次性清除已翻譯歌詞快取（不關閉快取、不清 AI 冷卻與供應商偏好）、每日配額 429 長冷卻、明確 `sl=`、官方 `alternatives` 優先重用與簡轉繁、擬聲詞過濾、多句對齊重建與覆蓋率檢查、並行分批、端點記憶與冷卻、冷啟動錯峰競速、AI／MT 獨立命名空間快取與硬超時預算；支援 `mode=bilingual` 雙語內嵌含 `preview_lines` 與 `mode=native` BCP-47 field 9 + field 19；純 body `$done` 回傳不改寫 HTTP/2 回應標頭），且不將 Spotify 憑證或錯誤 URL 洩漏至通知。
3. **保護正版 Premium 與新版歌詞翻譯**：
   - `full` 與 `lite` 偵測到 `type=premium` 且 `catalogue=premium` 時會自動放行原始回應；`full` 並以本機布林旗標跳過後續 `remote-config-resolver` 覆寫與 `spot-NoScrollAd.js` 解析，同時在免費帳號上保留伺服器下發的 `lyrics`／`translation` 新版旗標，並停止對免費帳號偽造 `lyrics-offline` / `ios-feature-lyrics.lyrics_offline_enabled`（避免觸發無權限的離線歌詞下載 403）。
4. **收緊 MITM 與 URL 正則**：
   - `full` / `lite` 的 MITM 主機收緊為 `spclient.wg.spotify.com, *-spclient.spotify.com`；`lyrics` 涵蓋 `spclient.spotify.com, spclient.wg.spotify.com, *-spclient.spotify.com, *-spclient.wg.spotify.com` 與 `/color-lyrics/v2/(download/)track/`，並將阻斷 QUIC 規則精準限縮為僅匹配 `spclient`（`PROTOCOL,QUIC` 短路前置）與移除 `If-None-Match` 避免 304 快取略過翻譯。
   - 所有 URL 正則皆嚴格錨定 Spotify `spclient` 主機。
   - `full/spotify-vip.lpx` 中的 AI DJ 條件重寫亦已錨定至 Spotify 主機。
5. **修正參數與輔助腳本**：
   - `full/spotify-vip.module` 補齊 `#!arguments=hide_podcast_recs:false`、將 `/gabo-receiver-service` 改為零 JS 原生 `reject-200`（`spot-gabo.js` 亦移除 `alt-svc: h3` 標頭）、將回應腳本緩衝上限收緊為 `max-size=2097152`（2 MB，同步套用於 `lite/spotify.module`）並移除 `header-del if-none-match` 多餘單引號；`full/scripts/spot-NoHomeAd.js` 同時安全支援 Loon 物件與 Surge/Shadowrocket 字串 `$argument`。
   - `lite/scripts/spotify-json.js` 僅在 Spotify 主機移除 `:443` 並僅替換查詢參數 `platform=iphone`；`lite/scripts/spotify-qx-header.js` 改為複製 headers 並以不分大小寫刪除 `If-None-Match`。
   - `lyrics/scripts/spotify-lyrics.js` 對 `lang` 與 `mode` 參數做白名單驗證（支援 `zh-Hant-TW` 等多子標籤並於非法或未替換佔位符時自動回退預設值 `zh-TW` / `bilingual`），區分繁簡體字體（`zh-Hans` 不會阻擋 `zh-TW` 翻譯），保留既有的目標語言／字體官方翻譯，支援 RTL 語言旗標，並在翻譯結果與原文相同、超時或全部端點失敗時安全放行。

## 建置與測試

零依賴，不需執行 `npm install`：

```bash
npm run build
npm test
```

## 授權與致謝

本倉庫採用 MIT License（詳見 [LICENSE](./LICENSE)），保留原作者 `devchristian1337` 與 `app2smile` 之版權聲明。
