# Spotify Modules (Hardened Unified Repo)

整合並強化 `full`（完整去廣告版）、`lite`（輕量版）與 `lyrics`（歌詞翻譯）三套 Spotify 代理模組；所有腳本、圖示與設定完全自託管於本倉庫，**零第三方腳本依賴**。

> [!IMPORTANT]
> 僅支援 **iOS / iPadOS**（macOS 僅 Quantumult X 與 Shadowrocket 支援；不支援 Android、Windows 或網頁版 Spotify），且必須開啟 **MITM HTTPS 解密**並連接代理節點才能使用。`full` 與 `lite` 請**擇一啟用**；正版 Premium 帳號通常不需啟用去廣告模組。詳見 **[使用前提與平台支援](docs/install.md)**。

## 快速訂閱

### `full` — 完整去廣告版

播放、首頁、搜尋、捲動廣告移除、新版 Spotify 設定端點（9.1.98+），以及可選的 Podcast 推薦隱藏；真實 Premium 帳號自動放行。詳見 [full / lite 模組說明](docs/modules.md#full-完整去廣告版)。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/full/spotify-vip.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/full/spotify-vip.lpx` |

### `lite` — 輕量版

僅修改帳號屬性並修正歌手／專輯清單展示，腳本體積小、零壓縮與零外部依賴；真實 Premium 帳號自動放行。詳見 [full / lite 模組說明](docs/modules.md#lite-輕量版)。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.module` |
| Loon (`.plugin`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.plugin` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lite/spotify.stoverride` |

### `lyrics` — Spotify 歌詞翻譯

預設**免 API Key** 使用多端點 Google 翻譯（`android-at` → `ios-it` → `dict-chrome-ex` → `gtx`），可選填 AI Key 使用語境翻譯（Gemini／DeepSeek／Grok／Vercel／OpenRouter／Cloudflare）。功能、模型、設定與排查請見下方文件導覽。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/main/lyrics/spotify-lyrics.stoverride` |

## 文件導覽

| 文件 | 內容 |
| :--- | :--- |
| **[使用前提與平台支援](docs/install.md)** | MITM、代理節點、支援平台與代理用戶端、Premium 提醒 |
| **[full / lite 模組說明](docs/modules.md)** | 兩套去廣告模組的行為、差異與注意事項 |
| **[歌詞翻譯總覽](docs/lyrics.md)** | 功能特色、顯示模式、AI 翻譯鏈、指定模型／`strictModel`、快取、隱私與技術細節 |
| **[設定與排查（lyrics）](docs/lyrics-setup.md)** | Surge／Shadowrocket／Loon／Stash／Quantumult X 設定、`clearCache`／`resetAi`、日誌判讀與常見問題 |
| **[AI 供應商與模型](docs/lyrics-providers.md)** | Gemini／DeepSeek／Grok／Vercel／OpenRouter／Cloudflare／Google 翻譯的型號、價格、額度、冷卻與逾時預算 |
| **[省電與效能](docs/performance.md)** | 發熱、耗電的排查順序與建議設定 |
| **[安全性強化與建置](docs/security.md)** | 供應鏈與混淆移除、MITM 正則、Premium 保護、建置與測試 |

## 建置與測試

零依賴，不需執行 `npm install`：

```bash
npm run build
npm test
```

詳細說明見 [安全性強化與建置](docs/security.md#建置與測試)。

## 授權與致謝

本倉庫採用 MIT License（詳見 [LICENSE](./LICENSE)），保留原作者 `devchristian1337` 與 `app2smile` 之版權聲明。
