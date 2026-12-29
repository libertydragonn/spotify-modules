# 安全性強化與建置

[← 返回 README](../README.md)

## 已執行的安全性強化

1. **消除第三方供應鏈風險與 40 碼 Commit SHA 端到端鎖定**：所有 15 份清單／BoxJs 檔案內部的 `script-path`、`url`、`icon` 皆指向本倉庫 `libertydragonn/spotify-modules` 並由 `npm run pin:release` 寫死為 **40 碼 Commit SHA**（CI 以 `git show <SHA>:<path>` 逐位元組核對，杜絕「外層鎖住但腳本仍跟著分支變動」）；文件入口訂閱連結則指向 `stable` 滾動穩定分支（與 `main` 日常開發隔離），並移除 `lite/spotify.module` 的 `script-update-interval=0`（加上 `timeout=10`）。
2. **移除壓縮混淆與內嵌程式庫（單一原始碼建置）**：
   - `full/tools/build-spotify.mjs` 移除 `terser` 依賴，`full/scripts/spot-proto-ev3.js` 改以未壓縮可讀 JS 產出並附 `full/src/proto.js` SHA-256；兩份設定快照以無損共享表與版本差異結構打包為 3 個按需懶解析的 `SNAPSHOT_*_JSON` 單引號字串（`common` / `legacy` / `v9_1_76`），於建置時執行 JS 字串與完整往返驗證；體積由約 405 KB 縮至約 147 KB（約 -64%），輸出位元組與原始快照完全一致，且 `nebula/v1/configuration/attributes`、真實 Premium 放行與未知版面不會觸發 `JSON.parse`。同時 `full/spotify-vip.{module,lpx}` 已將重複指向 `spot-proto-ev3.js` 的 2 條 `[Script]` 規則合併為 1 條。
   - `lite/scripts/spotify-proto.js` 以零依賴、可讀的 wire-format protobuf 實作取代原本內嵌的 63 KB 壓縮 `protobuf.js`，並移除 `$notification.post` URL 洩漏與當機問題。
   - `lyrics/tools/build-lyrics.mjs` 以零依賴建置將單一原始碼 `lyrics/src/{core,ai,entry-full,entry-lite}.js` 同時產出兩支未壓縮、附來源 SHA-256 的單檔腳本：`lyrics/scripts/spotify-lyrics.js`（取代原本內嵌的 `protobuf-ts`、`md5` 與 `Env.min.js`，移除百度翻譯 API，改以無 Cookie 的選填 BYOK AI 翻譯鏈：Google Gemini `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → 官方 DeepSeek API `deepseek-flash`（DeepSeek-V4.1-Flash-1214）→ 官方 Grok API `grok-4.3` → Vercel AI Gateway 品質優先平價免費層 `deepseek/deepseek-v4.1-flash-1214` → `google/gemini-2.5-flash-lite` → `openai/gpt-5-nano` → `openai/gpt-4.1-nano` → OpenRouter `google/gemma-4-26b-a4b-it:free` → Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`，附獨立開關 `useGemini` / `useDeepseek` / `useGrok` / `useVercel` / `useOpenrouter` / `useCloudflare`；與 4 端點 Google 翻譯自動備援 `android-at` POST 單次全曲優先 → `ios-it` → `dict-chrome-ex` 逐行重複 `&q=` → `gtx`；API 金鑰僅透過 HTTP 標頭傳送且不寫入 URL／日誌／快取）與 `lyrics/scripts/spotify-lyrics-lite.js`（純 Google 翻譯輕量版，移除所有 AI 供應商、冷卻與延遲統計程式碼，體積約 67 KB、較完整版約 -53%），消除雙檔重複維護與漂移風險。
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

為避免日常開發提交直接推送到用戶端，並確保清單與其內部腳本真正**端到端鎖定**：

| 通道 | 說明 | 適用對象 |
| :--- | :--- | :--- |
| `main` | 日常開發與待實機測試的提交 | 貢獻者、開發者 |
| `stable` | **預設穩定發布分支**：所有文件訂閱連結皆指向 `stable`；清單內部的 `script-path`／`url`／`icon` 已鎖定至對應的 40 碼 Commit SHA | 一般使用者（僅在正式發布更新時取得一致的「清單＋腳本」組合） |
| **完整 40 碼發布 Commit SHA** | **唯一真正端到端的不可變鎖定**：訂閱 GitHub Release 頁面提供的 `/<40碼發布SHA>/...` 連結時，外層清單與內部每一支 `script-path`（已寫死為 40 碼腳本 SHA）都不會再隨分支變動 | 高安全需求使用者（防上游變更與帳號風險；也可自行 fork 倉庫管理） |
| Git Tag（例如 `v1.2.0`） | 僅作人類可讀的版本標記；**除非開啟 GitHub Tag Ruleset 保護，否則 Tag 可被強制移動或刪除，並非不可變** | 瀏覽發行紀錄與比對版本差異 |

> **歷史版本說明**：早期 `v1.0.0` 與 `v1.1.0` 清單檔內部的 `script-path` 仍指向 `/stable/`，僅替換訂閱網址並無法鎖住腳本；**自 `v1.2.0` 起**改採兩步提交並於發布時將所有清單內部網址寫死為 40 碼 Commit SHA。

### 維護者帳號與發布檢查清單

- **帳號與分支保護**：建議於 GitHub 啟用 **Passkey／硬體 2FA**，並於 Repository Settings → Rules／Rulesets 同時保護 **`stable` 分支**與 **`v*` Tag**（禁止強制推送、移動與刪除）。
- **兩步發布流程**（避免循環引用，確保清單內部 SHA 對應的檔案內容與發布提交完全一致）：
  1. **Commit 1（程式碼／腳本／文件）**：在 `main` 完成變更、建置與測試後提交，取得腳本提交 SHA：
     ```bash
     npm run build && npm test && npm run check:links
     git add -A && git commit -m "..."
     ```
  2. **Commit 2（鎖定清單內部網址）**：執行 `npm run pin:release` 將全部 15 份清單／BoxJs 的 `script-path`／`url`／`icon` 寫死為 Commit 1 的 40 碼 SHA，驗證通過後提交並推送至 `main`：
     ```bash
     npm run pin:release
     npm test && npm run check:links && npm run check:release
     git add -A && git commit -m "chore(release): pin manifests to $(git rev-parse --short HEAD)"
     git push origin main
     ```
  3. **推進穩定分支與建立 Release**：確認實機與 CI 通過後，快轉 `stable`、建立 annotated tag，並在 GitHub Release 頁面附上使用 **Commit 2 完整 40 碼發布 SHA** 的安裝連結：
     ```bash
     git branch -f stable main
     git push origin main:stable
     git tag -a vX.Y.Z -m "Release vX.Y.Z"
     git push origin vX.Y.Z
     ```

## 建置與測試

零依賴，不需執行 `npm install`：

```bash
npm run build
npm run pin:release
npm test
npm run check:links
npm run check:release
```

> **Windows 換行相容**：若 Windows 的 Git 設定 `core.autocrlf=true`，工作區原始碼會是 CRLF。建置工具（`build-lyrics.mjs`、`build-spotify.mjs`）會先把原始碼正規化為 LF 再計算 Source SHA-256 與輸出，因此產生的腳本與 Linux/macOS 相同；`pin-release.mjs`／`check-release.mjs` 也會把文字檔以 LF 正規化後再比對（二進位圖示仍逐位元組比對），不會再誤報 STALE PIN 或產生假的 generated diff。

`.github/workflows/ci.yml` 以完整歷史（`fetch-depth: 0`）檢出，於每次 push 到 `main`／`stable`、`v*` tag 或發起 PR 時自動執行 `npm run build`、驗證 `full/scripts/spot-proto-ev3.js` 與 `lyrics/scripts/spotify-lyrics{,-lite}.js` 皆為最新產物（`git diff --exit-code`）、執行 `npm test`、`npm run check:links` 與 `npm run check:release`（核對單一 40 碼 Commit SHA、位元組一致性及文件措辭）。

## 授權與致謝

本倉庫採用 MIT License（詳見 [LICENSE](../LICENSE)），保留原作者 `devchristian1337` 與 `app2smile` 之版權聲明。
