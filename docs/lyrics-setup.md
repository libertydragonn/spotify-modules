# lyrics 設定與排查

[← 歌詞翻譯總覽](lyrics.md) · [AI 供應商與模型](lyrics-providers.md) · [返回 README](../README.md)

## 目錄

- [設定方式](#設定方式)
- [clearCache（一鍵清除已翻譯歌詞快取）](#clearcache一鍵清除已翻譯歌詞快取)
- [resetAi（重置 AI 冷卻狀態）](#resetai重置-ai-冷卻狀態)
- [排查未觸發或仍是舊譯文](#排查未觸發或仍是舊譯文)
- [常見問題](#常見問題)

## 設定方式

> [!TIP]
> **純 Google 輕量版 `lyrics-lite`**：若不打算填寫任何 AI API Key 或使用 3–4 GB RAM 舊機，可直接安裝 `spotify-lyrics-lite.{module,lpx,conf,stoverride}`（與完整版 `lyrics` 請擇一啟用）。僅有 `lang`、`mode`、`showModel`、`cache`、`clearCache` 5 個參數，且與完整版共用相同的 `spotify_lyrics_*` `$prefs` 鍵名與 `spotify_lyrics_cache_v1` 快取；設定與排查方式與下方相同（日誌前綴為 `spotify-lyrics-lite:`）。

### Shadowrocket / Surge（推薦，更新模組不會遺失 Key）

打開 `配置` → `模組` → 點擊 `Spotify 歌詞翻譯（Google / AI）` → **`編輯參數`**：

- 在 `geminiKey`、`deepseekKey`、`grokKey`、`vercelKey`、`openrouterKey`、`cfAccountId`、`cfToken` 欄位，將預設的 `none` **直接取代為純金鑰**（**不要**加 `{{{ }}}`、不要加引號、不要有前後空白；不用的欄位保持 `none` 或留空）。
- 模型欄位 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel`、`cfModel`：填了就會「只使用該模型」，留空／`none` 才走自動備援鏈（OpenRouter 例外：留空或填 `google/gemma-4-26b-a4b-it:free` 會走免費接替鏈）。
- `strictModel` 預設 `false`；設 `true` 且至少填一個模型欄位時，只允許指定模型（詳見 [歌詞翻譯總覽](lyrics.md#只使用指定模型與-strictmodel)）。
- `aiOrder`（選填）：自訂 AI 供應商順序並**只使用列出的供應商**，逗號分隔，例如 `aiOrder=vercel,grok` 表示先 Vercel，失敗才試 Grok。可用 `gemini`、`deepseek`、`grok`、`vercel`、`openrouter`、`cloudflare`（別名 `google`／`xai`／`or`／`cf`）。與 `strictModel=true` 搭配時，列出的供應商即使沒填 `*Model` 也會使用其預設模型（`grok` → `grok-4.3`、`vercel` → DeepSeek 預設鏈）。詳見 [自訂順序](lyrics.md#自訂順序只使用列出的供應商aiorder)。
- 保持 `[Script]` 裡原本的 `{{{...}}}` 原樣不動，軟體執行時會自動代入（儲存於本地 `.meta`）。因 `.module` 僅支援文字參數列（無原生開關元件），想暫停某供應商時，只需把對應的 `useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare` 改為 `false`，即可保留原本金鑰。
- `showModel=true`（預設）會於每首歌**第一句譯文尾端**即時加上模型標籤，例如 `〔Gemini Helium〕`、`〔Gemini 4 Hydrogen〕`、`〔Gemini 3.5 Flash-Lite〕`、`〔Gemini 3.1 Flash-Lite〕`、`〔DeepSeek V4.1 Flash〕`、`〔Grok 4.3〕`、`〔Vercel DeepSeek V4.1 Flash〕`、`〔Vercel Gemini 2.5 Lite〕`、`〔Vercel GPT-5 Nano〕`、`〔Vercel GPT-4.1 Nano〕`、`〔OpenRouter Gemma 4 26B〕`／`〔OpenRouter Nemotron Lightning〕`／`〔OpenRouter Gemma 4 31B〕`、`〔Cloudflare Llama 3.3〕`、`〔Google 翻譯〕`；命中快取會多顯示 `·快取`。想隱藏可設為 `false`。
- `cache=true`（預設）會在本機保留 7 天翻譯快取；改為 `false` 會完全不讀寫腳本翻譯快取（AI 與 Google 皆不使用），並在下次觸發時**自動清空 `spotify_lyrics_cache_v1`**（註：已在 Spotify 畫面開過的歌仍需到 Spotify `設定 → 儲存空間 → 清除快取` 才會重抓）。只想清一次而保留快取，請用下方 [clearCache](#clearcache一鍵清除已翻譯歌詞快取)。
- 更新模組或修改參數後，請在模組上點**`更新`**，並重新點選目前設定的**`使用配置`**（或重開 VPN 隧道）確保最新 MITM 主機與參數生效。

### 手動編輯 `[Script]` 純文本（不推薦，更新模組會覆蓋）

必須將整個 `{{{...}}}` **連同三個大括號一起替換成純金鑰**（並保留外層雙引號）。若誤包 `{{{ }}}`，腳本會判定為未填寫的佔位符而直接忽略：

- ✅ 正確：`argument="lang=zh-TW&mode=bilingual&showModel=true&cache=true&clearCache=false&resetAi=false&strictModel=false&useGemini=true&geminiKey=AIzaSy你的Key&geminiModel=none&useDeepseek=true&deepseekKey=sk-ds你的Key&deepseekModel=none&useGrok=true&grokKey=xai-你的Key&grokModel=none&useVercel=true&vercelKey=vck_你的Key&vercelModel=none&useOpenrouter=true&openrouterKey=sk-or-v1-你的Key&openrouterModel=none&useCloudflare=true&cfAccountId=none&cfToken=none&cfModel=none"`
- ❌ 錯誤：`argument="lang=zh-TW&mode=bilingual&showModel=true&cache=true&useGemini=true&geminiKey={{{AIzaSy你的Key}}}&..."`

### Loon / Stash / Quantumult X

- **Loon**：外掛參數使用**原生 iOS 開關按鈕（`switch`）**管理 `showModel`、`cache`、`clearCache`、`resetAi`、`strictModel`、`useGemini`、`useDeepseek`、`useGrok`、`useVercel`、`useOpenrouter`、`useCloudflare`（可一鍵切換而不清空 Key），並支援填入 `geminiKey`、`deepseekKey`、`grokKey`、`vercelKey`、`openrouterKey` 等，以及選填的 `geminiModel`、`deepseekModel`、`grokModel`、`vercelModel`、`openrouterModel`、`cfModel`。**注意**：除了開啟外掛與 MITM 外，還必須開啟 Loon 全域的 **MITM、腳本（Script）、重寫（Rewrite）** 總開關並重連 VPN。
- **Stash（5.0+ 推薦，原生參數表單，更新覆寫不會遺失 Key）**：安裝或更新 `spotify-lyrics.stoverride` 後，在覆寫詳情點 **「參數」**，即可直接以原生下拉選單、開關（`switch`）與輸入框設定 `lang`／`mode`／AI Key／獨立開關／模型／`aiOrder`／`clearCache`／`resetAi`，按 **「儲存並套用」** 立即生效（參數僅存於本機、不會隨覆寫匯出）。同時確認 Stash 已啟用 **HTTPS 解密（MITM）** 並信任 CA 憑證。若為 Stash 5.0 以下舊版，可升級至 5.0+ 或透過 BoxJs 訂閱 `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.boxjs.json`（未展開參數時腳本會自動回退讀取 `$persistentStore`）。
- **Quantumult X**：
  1. **正確匯入位置**：到 **重寫 → 規則資源 → `+`** 加入 `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.conf`（**不要**匯入到「配置文件 → 下載配置」，否則會報 `hostname = ...` 語法錯誤）。接著打開 **「重寫」** 與 **「MitM」** 兩個總開關，並生成／信任 MitM CA 證書。若代理節點訂閱（例如 `hy2://`、Clash、Surge 或 Base64）匯入失敗，請見 [Quantumult X 匯入節點與訂閱連結注意事項](install.md#quantumult-x-匯入節點與訂閱連結注意事項)。
  2. **方式一：自託管本機設定頁（推薦，零第三方依賴）**：QX 的 `.conf` 沒有圖形參數介面，本倉庫提供零依賴 `HTTP Backend` 設定頁。可用介面新增或直接編輯配置文件：
     - **介面新增（HTTP Backend → 新增）欄位填寫**：
       - **標籤**：`Spotify Lyrics Settings`（或任意易辨識名稱）
       - **主機名**：**留空不填**（走本機 `127.0.0.1`；不要填其他網域，否則會被腳本的本機安全檢查攔截）
       - **處理請求的路徑 `*`**：`^/spotify-lyrics/?`
       - **腳本路徑 `*`**：直接貼上 `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/scripts/spotify-lyrics-qx-ui.js`（**不要**點右邊的「本地」按鈕）
       - 點右上角 `✓` 儲存，返回確認 **HTTP Backend 總開關**、剛新增的項目與 **QX VPN** 皆為開啟狀態。
     - **或手動編輯配置文件 `[http_backend]`**：

       ```ini
       [http_backend]
       https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/scripts/spotify-lyrics-qx-ui.js, tag=Spotify Lyrics Settings, path=^/spotify-lyrics/?, enabled=true
       ```

     開啟 QX 與 HTTP Backend 後，用 Safari 開啟 `http://127.0.0.1:9999/spotify-lyrics/`（若在 QX 的 HTTP Backend 頁面改過埠號，請將 `9999` 換成自訂埠號），即可像 Loon 一樣設定 `lang`／`mode`／AI Key／獨立開關／模型、檢視快取與冷卻狀態、一鍵清快取或重置 AI 冷卻。金鑰只寫入 `$prefs` 並做遮罩顯示（不回顯明文），僅允許本機 `Host` 與 CSRF Token 驗證的請求。設定完成後，確認 **重寫** 與 **MitM** 總開關已開啟，再於 Spotify 播一首**未快取過的新外語歌**（或先清除 Spotify 快取）測試。
  3. **方式二：BoxJs 訂閱（選用）**：若你已安裝 BoxJs，可訂閱：
     `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.boxjs.json`
  4. **方式三：手動寫入 `$prefs` 鍵名**：
     - 語言／模式：`spotify_lyrics_lang`、`spotify_lyrics_mode`（`$argument` 優先，未傳時讀取 `$prefs`）。
     - 金鑰：`spotify_lyrics_gemini_key`、`spotify_lyrics_deepseek_key`、`spotify_lyrics_grok_key`、`spotify_lyrics_vercel_key`、`spotify_lyrics_openrouter_key`、`spotify_lyrics_cf_account_id`、`spotify_lyrics_cf_token`。
     - 模型：`spotify_lyrics_gemini_model`、`spotify_lyrics_deepseek_model`、`spotify_lyrics_grok_model`、`spotify_lyrics_vercel_model`、`spotify_lyrics_openrouter_model`、`spotify_lyrics_cf_model`。
     - 獨立開關：`spotify_lyrics_use_gemini`、`spotify_lyrics_use_deepseek`、`spotify_lyrics_use_grok`、`spotify_lyrics_use_vercel`、`spotify_lyrics_use_openrouter`、`spotify_lyrics_use_cloudflare`。
     - 其他選填：`spotify_lyrics_show_model`、`spotify_lyrics_cache`、`spotify_lyrics_clear_cache`、`spotify_lyrics_reset_ai`、`spotify_lyrics_strict_model`、`spotify_lyrics_ai_order`。

## clearCache（一鍵清除已翻譯歌詞快取）

一次性動作，**不關閉快取、不清 Key**。

- **Loon（原生開關，一鍵）**：打開歌詞外掛 → 把 **`清除歌詞快取一次（clearCache）`** 開關打開。下一次歌詞請求會先清空 `spotify_lyrics_cache_v1`，該次請求立即重新翻譯並寫回新快取；之後即使開關留在開啟狀態也只清一次，快取照常運作。要再清一次：把開關關掉，播任意一首外語歌讓腳本看到關閉狀態後，再打開。
- **Surge / Shadowrocket**：模組 →「編輯參數」把 `clearCache` 由 `false` 改成 `true`，或直接填新的任意字串（例如 `clear2`）。下次歌詞請求會清除一次並保持快取開啟；要再清一次可填另一個新字串，或改回 `false` 並播一首歌後再設 `true`。
- **Stash（5.0+ 原生開關，一鍵）**：覆寫詳情 →「參數」→ 打開 **`清除歌詞快取一次（clearCache）`** 後點「儲存並套用」（規則同 Loon）；舊版可於 BoxJs 或 `argument` 調整。
- **Quantumult X**：在 `$prefs` 設 `spotify_lyrics_clear_cache=true`（或任何非 `false` 的新字串）；要再清一次請改為另一個新字串，或先設 `false` 並播一首歌後再設 `true`。
- **行為**：清除成功會顯示通知「已清除 N 筆翻譯快取」，日誌顯示 `clearCache one-shot cleared N cached translation(s)`。只會清腳本自己的 `spotify_lyrics_cache_v1`（AI 與 Google 譯文共用），**不會**重置 AI 冷卻／供應商偏好，也**不會**清 Spotify App 自己的歌詞快取。
- **若歌曲已在 Spotify 內快取**，仍需播一首新的外語歌，或到 Spotify `設定 → 儲存空間 → 清除快取` 讓 Spotify 重新請求歌詞。判斷方法見 [排查未觸發或仍是舊譯文](#排查未觸發或仍是舊譯文)。

## resetAi（重置 AI 冷卻狀態）

一次性動作，**不清翻譯快取、不動 Key**。

- 當某供應商被標記 `cooldown`（失敗、限流、逾時、401／402／403 等）時，插件會把最後錯誤原因保存在 `spotify_lyrics_ai_state_v1`（金鑰已遮罩）；下一首的日誌會顯示 `xxx: cooldown (last error: HTTP ...)`，可直接看出是金鑰、權限、額度、逾時還是網路問題。
- **自動失效**：冷卻狀態會標記 script 版本（`SCRIPT_VERSION`）與目前供應商／模型設定的指紋。**更新 script 或更改供應商／模型／`strictModel` 設定後，舊冷卻會自動忽略**，下一首直接重試，不需要手動 reset。
- **同一設定下想立刻重試**：
  - **Loon**：打開 `重置 AI 冷卻一次（resetAi）` 開關。
  - **Surge／Shadowrocket**：把 `resetAi` 由 `false` 改為 `true`（或新字串）。
  - **Stash（5.0+）**：覆寫詳情 →「參數」→ 打開 `重置 AI 冷卻一次（resetAi）` 後點「儲存並套用」；舊版可於 BoxJs 或 `argument` 設 `resetAi=true`。
  - **Quantumult X**：`$prefs` 設 `spotify_lyrics_reset_ai=true`。
- 下一次歌詞請求會先清除 AI 冷卻狀態與延遲歷史（`spotify_lyrics_ai_latency_v1`）再重試所選模型；日誌顯示 `resetAi one-shot cleared AI cooldown state and latency history`，並通知「已重置 AI 冷卻狀態」。
- 重複使用規則同 `clearCache`（Loon 關掉後播一首歌再開；其他可換新字串或 `false`→`true`）。
- 只清 AI 冷卻／錯誤狀態與延遲統計，不清 `spotify_lyrics_cache_v1` 翻譯快取、不清 Key、不改供應商偏好。

## 排查未觸發或仍是舊譯文

### 第一步：確認 Spotify 有沒有重新請求歌詞

**務必開啟一首「從未看過歌詞的全新外語歌」**（或先到 Spotify `設定 → 儲存空間 → 清除快取` 後重啟 Spotify），因為 Spotify 會把開過的歌詞快取在本機，重開同一首歌**不會**發出 `/color-lyrics/` 請求，腳本也不會被觸發。

**判斷是哪一層快取**：看日誌有沒有當次的 `spotify-lyrics: format=...` 與 `ai=[...]`。

- **有** → 是插件在翻譯，可看 `ai=[...]` 與 `via ...` 確認用了哪個模型。
- **完全沒有** → **Loon 用戶**請先檢查啟動日誌是否出現 `rewrite:false script:false` 或 `0 scripts. 0 rewrites.`——若是，請打開 Loon 全域的 **「腳本（Script）」** 與 **「重寫（Rewrite）」** 總開關（確認外掛已啟用）並重連 VPN 後再試；排除總開關問題後，若仍沒有紀錄，表示 Spotify 沒發請求（是 **Spotify App 快取**），請播一首從未聽過的外語歌，或清 Spotify 快取後重開。`clearCache` 的通知也會提醒這件事。

### 畫面即時檢視

開啟 `showModel=true`（預設開啟）後，第一句譯文尾端會直接顯示模型標籤；命中快取會顯示 `·快取`，免翻日誌就能確認目前是哪個模型翻譯。

### 日誌判讀（`spotify-lyrics:` 開頭）

- `ai=[gemini:gemini-helium,...]` ＝ **已成功讀到 Key**；若顯示 `ai=none` ＝ **未讀到有效 Key**（檢查對應 `use*` 是否設為 `false`，以及下一行是否有 `config warning:` 提示誤包 `{{{ }}}`、含空白或 `cfAccountId` 缺漏／格式錯誤）。
- `via gemini:gemini-helium`（或 `gemini-4-hydrogen` / `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `deepseek:deepseek-flash` / `grok:grok-4.3` / `vercel:...` / `openrouter:...` / `cloudflare:...`）＝ **AI 已成功生效**。
- `AI fallback to Google Translate (...)` ＝ **自動模式下已呼叫 AI 但失敗降級**，括號內會顯示實際 HTTP 錯誤原因（例如地區不支援、金鑰無效或配額已滿，且已自動遮罩金鑰）。
- `explicit model selected and AI failed; keeping original lyrics ...` ＝ **你指定了模型但該模型失敗**，這次保留原文、沒有退回 Google 翻譯；同時會彈出「AI 翻譯失敗，已保留原文」通知顯示遮罩後的錯誤原因。
- `xxx: cooldown (last error: ...) [retry in Ns]` ＝ 該供應商在冷卻中、本次直接跳過；括號內是上次失敗原因（金鑰已遮罩），`retry in Ns` 是還需等待的秒數。OpenRouter 上游 429（每次請求）冷卻 **60 秒**，OpenRouter 每日免費額度用完或其他供應商一般 429 冷卻 5 分鐘，每日配額（`free-models-per-day` 等）冷卻 60 分鐘；可用 `resetAi` 立即重置重試或等冷卻到期。
- `AI request <provider> timeout=Nms (remaining=Mms)` ＝ 實際送出前記錄的單次 timeout 與當下剩餘 AI 預算；若 `timeout` 比該供應商平常的上限小很多，代表它被下游預留時間壓縮了。
- `tier budget reserved (need Xms, Yms left; plan: type=Zms, ...)` ＝ 為了保留時間給下游供應商，這一層直接跳過；會顯示還差多少時間，以及各下游供應商實際保留了多少毫秒。
- `dynamic tier reserve: <provider>=<reserve>ms (base ...ms, max ...ms x1.2, samples N)` ＝ 依最近成功耗時（250ms 量化、最大值 `max`）下調了下游預留（樣本需 ≥3、48 小時 TTL）。動態調整**只會下調、不會高於原本靜態預留**；樣本不足、過期或延遲較慢時維持原常數。耗時統計存於 `spotify_lyrics_ai_latency_v1`，只記錄完整且有變更的成功翻譯，不記錄逾時／失敗／未變更輸出。
- `cleared latency history for <provider> after timeout (reverted to static reserve)` ＝ 該供應商發生逾時，已自動清除其過樂觀的延遲樣本並退回原本靜態預留，避免因先前短歌樣本導致長歌永久被截短超時；`resetAi` 也會一併清除。
- `AI response parse failed via ... | response prefix: ...` ＝ 模型回傳格式無法解析或行數不符；`response prefix` 是遮罩後最多 140 字的開頭片段，方便判斷是模型格式問題（不含金鑰）。
- `ignored N leading/trailing blank AI entries` ＝ 模型在 JSON 陣列前後多包了空白項目，已保守移除；只有前後空白項目會被忽略，中間多出的真實文字仍會判定行數不符，避免譯文錯位。
- `finishReason:length (no usable text)`、`finishReason:content_filter`、`AI refusal: ...`、`empty <provider> content (reasoning only)` ＝ 模型輸出被截斷、被內容過濾、拒答或只輸出思考內容；屬於輸出品質問題，**不會冷卻供應商**，會直接往下一層。
- `ignoring AI cooldowns from previous script/config (legacy -> 版本)` 或 `(config changed)` ＝ **舊版 script 或舊設定留下的冷卻已自動失效**，本次會重新嘗試供應商；更新模組或更改供應商／模型／`strictModel` 後不需要再手動清冷卻。
- 每行摘要最後的 `ver=2026-12-29.1` ＝ **目前實際執行的 script 版本**；若日誌沒有 `ver=` 或版本較舊，代表 Loon 還在使用舊快取，請重啟 Loon 或等 script 更新後再試。
- `HTTP 400: 'models' array must have 3 items or fewer.` ＝ OpenRouter 的 `models` 備援陣列最多 3 個模型；`2026-12-27.6` 起免費鏈已縮為 3 個（主模型在內），若仍看到此錯誤代表 script 尚未更新到 `2026-12-27.6` 以上（目前版本為 `2026-12-29.1`）。
- `resetAi one-shot cleared AI cooldown state and latency history` ＝ **`resetAi` 已觸發**，AI 冷卻狀態與延遲歷史已清除，本次請求會重新嘗試所選模型。
- `clearCache one-shot cleared N cached translation(s)` ＝ **`clearCache` 已觸發**，本次請求前已清空 N 筆腳本翻譯快取並重新翻譯（`N=0` 表示原本沒有快取）。
- `strictModel=on and AI failed; keeping original lyrics ...` ＝ **`strictModel=true` 已生效且指定模型失敗**，這次直接保留原文、沒有退回其他供應商或 Google 翻譯。
- `ignoring cached AI translation by ... (explicit model selection excludes it)` ＝ **指定模型後忽略了其他模型的舊 AI 快取**，改用目前指定的模型重新翻譯。
- `OpenRouter free fallback served by ... (primary ...)` ＝ **OpenRouter 主免費模型失敗（常見為上游 429），已由免費接替鏈中的下一個模型成功回答**；標籤與快取會記錄實際回答的模型（例如 `〔OpenRouter Nemotron Lightning〕`）。
- `HTTP 429: Provider returned error [Google AI Studio, rate_limit_exceeded, ...]` ＝ **OpenRouter 上游免費模型被限流**（不是金鑰錯誤）；中括號會標出是哪家上游與錯誤類型。OpenRouter 免費額度為每分鐘 20 次、每日 50 次（儲值 \$10 後每日 1,000 次；每日 00:00 UTC 重置）；若是帳號免費額度用完，所有 `:free` 模型都會 429，需等重置或改用付費模型（例如 `openrouterModel=deepseek/deepseek-v4.1-flash-1214`，需 OpenRouter 餘額）。

## 常見問題

### 為什麼更新模型後，某首歌還是顯示舊的 Google／低階模型翻譯？

有兩層快取：腳本快取（可用 `clearCache` 清）與 **Spotify App 自己的歌詞快取**。若播歌後完全沒有新的 `spotify-lyrics:` 記錄，就是 Spotify 沒重新請求，腳本沒有被觸發；請播一首新的外語歌或清 Spotify 快取。

### 為什麼指定了模型，卻變成保留原文、沒有翻譯？

指定任何 `*Model` 或 `strictModel=true` 後，失敗時不會退回 Google 翻譯；請看「AI 翻譯失敗，已保留原文」通知或日誌中的 HTTP 原因。如果是舊版留下的冷卻，更新 script 或改設定後會自動失效；同設定下可用 `resetAi`。各錯誤與冷卻時間見 [AI 供應商與模型](lyrics-providers.md#逾時預算與冷卻)。

### 只想測試某一個供應商，要刪掉其他 Key 嗎？

不用。把其他供應商的 `use*=false` 即可（Loon／Stash 5.0+ 直接關閉開關；Surge／Shadowrocket 改參數；QX 改 `$prefs` 或用本機設定頁）。不想用 OpenRouter 的免費鏈備援時，可設 `useOpenrouter=false`／`useCloudflare=false` 或留空其 Key。

### Vercel DeepSeek 用一陣子後一直失敗／顯示 request timeout？

- 舊版 Vercel DeepSeek 單次上限只有 **7 秒**；較長的歌詞（60–80 行）經常需要更久，一旦逾時就會被記成 `cooldown (last error: request timeout)` 並冷卻 5 分鐘，期間每首歌都直接跳過 Vercel，所以看起來像「用了一會就不能用」。
- `2026-12-27.7` 起 Vercel DeepSeek 上限提高到 **15 秒**（`aiOrder` 指定 Vercel 優先時另有 Grok 保留時間，見 [逾時預算](lyrics-providers.md#逾時預算與冷卻)）。更新 script 後，舊版留下的冷卻會因版本變更自動失效，不用手動 `resetAi`；`ver=` 應顯示 `2026-12-29.1`。
- 想在 `strictModel=true` 下讓 Vercel 失敗時自動改發 Grok：設定
  - `aiOrder=vercel,grok`
  - `vercelKey`、`vercelModel=deepseek/deepseek-v4.1-flash-1214`
  - `grokKey`；`grokModel` 可留空（預設 `grok-4.3`）或填 `grok-4.7`
  - 保持 `strictModel=true`

  `aiOrder` 會限制只呼叫這兩家並依序嘗試；Vercel 回 402／403／429 或逾時都會往 Grok 前進。若 Vercel 已進入冷卻，下一首會直接由 Grok 接手。詳見 [自訂順序](lyrics.md#自訂順序只使用列出的供應商aiorder)。
- 若日誌仍顯示 `cooldown (last error: HTTP 402 ...)`，代表 Vercel 免費額度疑慮／帳務問題（HTTP 402 是額度或付款），不是逾時；Grok 會接手，Vercel 冷卻 10 分鐘後再試。

### OpenRouter 一直失敗？

先看通知或日誌的錯誤：

- `HTTP 400: 'models' array must have 3 items or fewer.` → script 版本太舊，更新到 `2026-12-27.6` 以上。
- `HTTP 429: Provider returned error [Google AI Studio, ...]` → 上游免費模型限流；等 60 秒冷卻或讓 OpenRouter 自動接替到下一個免費模型。
- 帳號每日免費額度用完（訊息含 `free-models-per-day` 等）→ 等 00:00 UTC 重置、儲值 \$10 提高每日上限，或改用付費模型如 `openrouterModel=deepseek/deepseek-v4.1-flash-1214`（需餘額）。
- `HTTP 401`／`403` → 檢查 `openrouterKey` 是否正確、是否被停用。

### 日誌顯示 `config warning:` 怎麼辦？

通常是金鑰或模型欄位格式錯誤：例如把 `{{{ }}}` 留在參數中、金鑰含前後空白、`cfAccountId` 不是 32 位 hex、或模型 ID 格式不符。依警告訊息修正即可（金鑰不會出現在日誌中）。
