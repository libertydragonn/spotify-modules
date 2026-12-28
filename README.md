# Spotify Modules (Hardened Unified Repo)

**語言：繁體中文 | [English](README.en.md)**

整合並強化 `full`（完整去廣告版）、`lite`（輕量版）、`lyrics`（歌詞翻譯）與 `lyrics-lite`（純 Google 翻譯輕量版）四套 Spotify 代理模組；所有腳本、圖示與設定完全自託管於本倉庫，**零第三方腳本依賴**。

> [!WARNING]
> **免責聲明（請先閱讀，風險自負）**：`full` 與 `lite` 透過修改 Spotify 帳號屬性、攔截並改寫 App 回應來移除廣告或調整功能。這類做法可能違反 Spotify 的服務條款（Terms of Service），存在**帳號被限制、停用、封鎖或功能突然失效**的風險；使用本專案即表示你了解並自行承擔所有後果。本專案與 Spotify 及任何代理工具開發商無關，不提供任何明示或默示的保證。若你不願承擔風險，請勿安裝 `full`／`lite`；正版 Premium 帳號通常不需要它們。詳見 [風險與免責聲明](docs/install.md#風險與免責聲明)。

> [!IMPORTANT]
> **使用門檻（平台限制）**：本倉庫模組針對 **Spotify iOS / iPadOS App** 設計與驗證（**Spotify 官方最低系統需求為 iOS / iPadOS 16.1+**；低於 iOS 16.1 無法安裝新版 Spotify 9.2.x，本模組亦不保證可順利運行；**不支援 Android、Windows 或網頁版 Spotify**）。**macOS 桌面版說明**：Spotify Mac 版須從官網下載（非 Mac App Store，採 Chromium/CEF 架構，與 iOS 不同），因此 **`full`／`lite` 不適用於 macOS 桌面版**；雖然 Surge 與 Stash 皆有獨立 macOS 版（Loon 的 [Loon4Mac](https://github.com/Loon0x00/Loon4Mac) 尚在測試可能不穩定），`lyrics`／`lyrics-lite` 在 macOS 桌面版僅屬**實驗性、尚未實機驗證**。必須開啟 **MITM HTTPS 解密**（安裝並信任 CA 憑證）並連接**代理節點**才能使用（**Loon 用戶注意**：除了 MITM 與外掛開關，還必須開啟全域**腳本（Script）**與**重寫（Rewrite）**總開關）。`full` 與 `lite` 請**擇一啟用**，`lyrics` 與 `lyrics-lite` 亦請**擇一啟用**；正版 Premium 帳號通常不需啟用去廣告模組。詳見 **[使用前提與平台支援](docs/install.md)**。

**省電與效能提醒**：正版 Premium 帳號請停用 `full`／`lite`（僅開 `lyrics` 或 `lyrics-lite`）；3–4 GB RAM 舊機建議優先使用 `lite`（~12 KB）與 `lyrics-lite`（~67 KB），並參考 [舊機與切換更新緩慢優化](docs/performance.md#舊機與切換更新緩慢優化)；若遇發熱或耗電，請保持 `cache=true`、關閉代理 App 除錯日誌與 Mux，並依 [省電與效能](docs/performance.md) 逐項排查。

## 快速訂閱

> **穩定發布通道與版本鎖定**：下方訂閱連結指向 **`stable`** 滾動穩定分支；而各清單檔內部的 `script-path`／`url`／`icon` 皆已由 `npm run pin:release` **寫死為 40 碼 Commit SHA**（由 CI 逐位元組核對）。高安全需求用戶請勿只把上方網址的 `/stable/` 換成 Git Tag（Tag 除非另設保護規則，否則仍可被移動／刪除，**並非不可變**；且 `v1.0.0`／`v1.1.0` 舊清單內部仍指向 `/stable/`），請改用各 **GitHub Release 頁面**提供的**完整 40 碼發布 Commit SHA** 連結，才能端到端鎖死清單與腳本。詳見 [發布通道與版本鎖定](docs/security.md#發布通道與版本鎖定)。

### `full` — 完整去廣告版

播放、首頁、搜尋、捲動廣告移除、新版 Spotify 設定端點（9.1.98+），以及可選的 Podcast 推薦隱藏；已合併重複 protobuf 腳本規則並改為快照懶解析，真實 Premium 帳號自動放行。詳見 [full / lite 模組說明](docs/modules.md#full-完整去廣告版)。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.lpx` |

### `lite` — 輕量版

僅修改帳號屬性並修正歌手／專輯清單展示，腳本體積小（~12 KB）、零壓縮與零外部依賴，適合 3–4 GB RAM 舊機；真實 Premium 帳號自動放行。詳見 [full / lite 模組說明](docs/modules.md#lite-輕量版)。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.module` |
| Loon (`.plugin`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.plugin` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.stoverride` |

### `lyrics` — Spotify 歌詞翻譯

預設**免 API Key** 使用多端點 Google 翻譯（`android-at` → `ios-it` → `dict-chrome-ex` → `gtx`），可選填 AI Key 使用語境翻譯（Gemini／DeepSeek／Grok／Vercel／OpenRouter／Cloudflare）。功能、模型、設定與排查請見下方文件導覽。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.stoverride` |

#### `lyrics-lite` — 純 Google 翻譯輕量版（免 Key／舊機推薦）

僅保留 4 端點 Google 翻譯、官方譯文重用、雙語／原生模式與 7 天快取（移除所有 AI 供應商邏輯，腳本約 **67 KB**、較完整版 ~142 KB 減少約 **53%**，參數精簡為 5 個）。**與完整版 `lyrics` 請擇一啟用**；兩者共用相同的 `spotify_lyrics_*` 偏好與快取鍵。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.stoverride` |

> **Quantumult X 用戶**：`.conf` 請加到「重寫 → 規則資源」（勿匯入完整配置文件）；AI 金鑰與開關可使用倉庫內建的**自託管 HTTP Backend 本機設定頁**或 **BoxJs 訂閱**（見 [設定與排查（QX）](docs/lyrics-setup.md#設定方式)）。若匯入非 QX 原生格式的代理節點訂閱失敗，請見 [QX 匯入節點與訂閱連結注意事項](docs/install.md#quantumult-x-匯入節點與訂閱連結注意事項)。
>
> **Stash 用戶**：Stash 5.0+ 已支援原生覆寫參數，安裝或更新 `.stoverride` 後於覆寫詳情點**「參數」**即可直接填寫 AI Key 與開關（舊版可搭配 BoxJs），詳見 [設定與排查（Stash）](docs/lyrics-setup.md#設定方式)。

## 文件導覽

| 文件 | 內容 |
| :--- | :--- |
| **[使用前提與平台支援](docs/install.md)** | MITM、代理節點、支援平台與代理用戶端、iOS 16.1+ 需求、Premium 提醒 |
| **[full / lite 模組說明](docs/modules.md)** | 兩套去廣告模組的行為、差異與注意事項 |
| **[歌詞翻譯總覽](docs/lyrics.md)** | 功能特色、`lyrics-lite` 輕量版、顯示模式、AI 翻譯鏈、指定模型／`strictModel`、快取、隱私與技術細節 |
| **[設定與排查（lyrics）](docs/lyrics-setup.md)** | Surge／Shadowrocket／Loon／Stash／Quantumult X 設定、`clearCache`／`resetAi`、日誌判讀與常見問題 |
| **[AI 供應商與模型](docs/lyrics-providers.md)** | Gemini／DeepSeek／Grok／Vercel／OpenRouter／Cloudflare／Google 翻譯的型號、價格、額度、冷卻與逾時預算 |
| **[省電與效能](docs/performance.md)** | 發熱、耗電與舊機（3–4 GB RAM）切換／更新緩慢排查建議 |
| **[安全性強化與建置](docs/security.md)** | 供應鏈與混淆移除、MITM 正則、Premium 保護、建置與測試 |

> [!NOTE]
> **相容性**：**全 5 款支援的代理用戶端（Loon、Shadowrocket、Surge、Quantumult X 與 Stash）皆已實機測試確認可用**；目前對照 **Spotify iOS 9.2.x**（`lyrics` 已於 Spotify 9.2.10／App 9.2.10.3040／iOS 27.3.1 實機驗證）。Spotify 後端更新可能造成欄位找不到或功能失效；遇到問題請先查看 [相容性與已驗證版本](docs/install.md#相容性與已驗證版本)，回報時附上 Spotify App 版本與日誌即可。

## 建置與測試

零依賴，不需執行 `npm install`：

```bash
npm run build
npm test
npm run check:links
npm run check:release
```

詳細說明見 [安全性強化與建置](docs/security.md#建置與測試)。

## 授權與致謝

本倉庫採用 MIT License（詳見 [LICENSE](./LICENSE)），保留原作者 `devchristian1337` 與 `app2smile` 之版權聲明。
