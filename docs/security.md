# 安全性強化與建置

[← 返回 README](../README.md)

## 已執行的安全性強化

1. **消除第三方供應鏈風險與隔離開發分支**：所有 `script-path`、`url`、`icon`、`homepage`、`openUrl` 皆改指向本倉庫 `libertydragonn/spotify-modules` 的 **`stable`** 穩定分支（與 `main` 日常開發提交隔離），並移除 `lite/spotify.module` 的 `script-update-interval=0`（加上 `timeout=10`）。
2. **移除壓縮混淆與內嵌程式庫**：
   - `full/tools/build-spotify.mjs` 移除 `terser` 依賴，`full/scripts/spot-proto-ev3.js` 改以未壓縮可讀 JS 產出並附 `full/src/proto.js` SHA-256；兩份設定快照以無損共享表與版本差異結構打包為 3 個按需懶解析的 `SNAPSHOT_*_JSON` 單引號字串（`common` / `legacy` / `v9_1_76`），於建置時執行 JS 字串與完整往返驗證；體積由約 405 KB 縮至約 147 KB（約 -64%），輸出位元組與原始快照完全一致，且 `nebula/v1/configuration/attributes`、真實 Premium 放行與未知版面不會觸發 `JSON.parse`。同時 `full/spotify-vip.{module,lpx}` 已將重複指向 `spot-proto-ev3.js` 的 2 條 `[Script]` 規則合併為 1 條。
   - `lite/scripts/spotify-proto.js` 以零依賴、可讀的 wire-format protobuf 實作取代原本內嵌的 63 KB 壓縮 `protobuf.js`，並移除 `$notification.post` URL 洩漏與當機問題。
   - `lyrics/scripts/spotify-lyrics.js` 以零依賴實作取代原本內嵌的 `protobuf-ts`、`md5` 與 `Env.min.js`，移除百度翻譯 API，改以無 Cookie 的選填 BYOK AI 翻譯鏈（Google Gemini `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → 官方 DeepSeek API `deepseek-flash`（DeepSeek-V4.1-Flash-1214）→ 官方 Grok API `grok-4.3` → Vercel AI Gateway 品質優先平價免費層 `deepseek/deepseek-v4.1-flash-1214` → `google/gemini-2.5-flash-lite` → `openai/gpt-5-nano` → `openai/gpt-4.1-nano` → OpenRouter `google/gemma-4-26b-a4b-it:free` → Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`，附獨立開關 `useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`）與 4 端點 Google 翻譯自動備援（`android-at` POST 單次全曲優先 → `ios-it` → `dict-chrome-ex` 逐行重複 `&q=` → `gtx`；API 金鑰僅透過 HTTP 標頭傳送且不寫入 URL／日誌／快取）。
   - `lyrics/scripts/spotify-lyrics-lite.js` 提供零依賴、未壓縮的純 Google 翻譯輕量版（移除所有 AI 供應商、冷卻與延遲統計程式碼，體積約 67 KB、較完整版約 -53%），保留同樣的無 Cookie 請求、`auto-cookie: false`、protobuf／JSON 改寫、官方譯文重用與 7 天快取。
   - `lyrics` 另支援：`showModel` 即時模型標籤、指定 `*Model` 後只使用該模型（不附加同供應商備援）、`strictModel` 全域嚴格模式（只允許指定模型，失敗保留原文、不退回其他供應商或 Google 翻譯）、`clearCache` 一次性清除已翻譯歌詞快取（不關閉快取、不清 AI 冷卻與供應商偏好）、`resetAi` 一次性重置 AI 冷卻、`aiOrder` 自訂供應商順序並只使用列出的供應商（例如 `vercel,grok` 讓 Vercel 失敗時改發 Grok）、每日配額 429 長冷卻、明確 `sl=`、官方 `alternatives` 優先重用與簡轉繁、擬聲詞過濾、多句對齊重建與覆蓋率檢查、並行分批、端點記憶與冷卻、冷啟動錯峰競速、AI／MT 獨立命名空間快取與硬超時預算；支援 `mode=bilingual` 雙語內嵌含 `preview_lines` 與 `mode=native` BCP-47 field 9 + field 19；純 body `$done` 回傳不改寫 HTTP/2 回應標頭，且不將 Spotify 憑證或錯誤 URL 洩漏至通知。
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
   - `lyrics/scripts/spotify-lyrics-qx-ui.js`（Quantumult X 本機 HTTP Backend 設定頁）僅接受本機 `Host` 與合法 `Origin`、採嚴格 CSP（`default-src 'none'`、無內聯 JS）、不回顯明文金鑰，並以 **256-bit CSRF Token** 防護寫入端點（優先使用 `crypto.getRandomValues`，不支援 Web Crypto 時才安全降級；舊版較短 token 會自動升級為 64 hex 字元）。

## 發布通道與版本鎖定

為避免日常開發提交直接推送到用戶端，本倉庫採用分層發布通道：

| 通道 | 說明 | 適用對象 |
| :--- | :--- | :--- |
| `main` | 日常開發與待實機測試的提交 | 貢獻者、開發者 |
| `stable` | **預設穩定發布分支**：所有模組的 `script-path` 與 README 訂閱連結皆指向 `stable` | 一般使用者（自動接收穩定更新） |
| Git Tag（例如 `v1.0.0`） | 不可變版本快照；將網址中的 `/stable/` 換成 `/v1.0.0/` 即可鎖定版本 | 追求確定性、不想自動更新的使用者 |
| 完整 40 碼 Commit SHA | 最嚴格的不可變鎖定；把 `/stable/` 換成完整 Commit SHA，或自行 fork 倉庫管理 | 高安全需求使用者（防上游變更與帳號風險） |

### 維護者帳號與發布檢查清單

- **帳號安全**：建議於 GitHub 啟用 **Passkey／硬體 2FA**，並於 Repository Settings → Rules／Branches 替 `stable` 分支開啟分支保護（禁止強制推送與刪除）。
- **發布步驟**：
  1. 在 `main` 完成變更並通過 CI 與實機驗證：
     ```bash
     npm run build && npm test && npm run check:links && npm run check:release
     ```
  2. 快轉更新 `stable` 並建立 annotated tag：
     ```bash
     git push origin main:stable
     git tag -a vX.Y.Z -m "Release vX.Y.Z"
     git push origin vX.Y.Z
     ```

## 建置與測試

零依賴，不需執行 `npm install`：

```bash
npm run build
npm test
npm run check:links
npm run check:release
```

`.github/workflows/ci.yml` 會於每次 push 到 `main`／`stable`、`v*` tag 或發起 PR 時自動執行 `npm run build`、驗證 `full/scripts/spot-proto-ev3.js` 為最新產物（`git diff --exit-code`）、執行 `npm test`、`npm run check:links` 與 `npm run check:release`。

## 授權與致謝

本倉庫採用 MIT License（詳見 [LICENSE](../LICENSE)），保留原作者 `devchristian1337` 與 `app2smile` 之版權聲明。
