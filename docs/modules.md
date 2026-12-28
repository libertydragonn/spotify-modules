# full / lite 模組說明

[← 返回 README](../README.md) · 訂閱連結請見 [README 快速訂閱](../README.md#快速訂閱)

> [!WARNING]
> `full`／`lite` 會修改 Spotify 帳號屬性並改寫 App 回應，**可能違反 Spotify 服務條款，存在帳號被限制、停用、封鎖或功能失效的風險**，請自行承擔。不願承擔風險請勿安裝；正版 Premium 帳號通常不需要它們。詳見 [風險與免責聲明](install.md#風險與免責聲明)。

## full 完整去廣告版

基於 [`devchristian1337/loon-plugins`](https://github.com/devchristian1337/loon-plugins)。

包含播放、首頁、搜尋、捲動廣告移除、新版 Spotify 設定端點支援（9.1.98+），以及可選的 Podcast 推薦隱藏。已將重複的 protobuf `[Script]` 規則合併為單一條目，並將 `SNAPSHOT_*_JSON` 改為按需懶解析（屬性端點、真實 Premium 放行與未知版面不會觸發 `JSON.parse`）。免費帳號會自動保留伺服器下發的 `lyrics`／`translation` 新版旗標；正版 Premium 帳號則自動放行。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.lpx` |

### 參數

- `hide_podcast_recs`（Boolean，預設 `false`）：設為 `true` 可隱藏 Podcast 推薦。

## lite 輕量版

基於 [`app2smile/rules`](https://github.com/app2smile/rules)。

僅修改帳號屬性並修正歌手／專輯清單展示，腳本體積小（~12 KB，約為 `full` 的 1/13）、零壓縮與零外部依賴，推薦給 **3GB / 4GB RAM 或 CPU 較舊的裝置**；偵測到真實 Premium 帳號時自動放行。

| 用戶端 | 訂閱連結 |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.module` |
| Loon (`.plugin`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.plugin` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.stoverride` |

## 共同注意事項

- `full` 與 `lite` 會攔截相同的 `bootstrap` 與 `customize` 端點，**請擇一啟用，勿同時開啟**。
- **正版 Spotify Premium 通常不需啟用 `full` / `lite`**；兩套模組皆已內建真實 Premium 偵測並自動放行，避免覆寫 Spotify 9.2.x 新版原生功能（例如官方 `文A 翻譯`）。
- 免費帳號啟用後建議重新登入 Spotify 以套用設定；音質無法設為「超高」。
- 歌詞翻譯模組 `lyrics`／`lyrics-lite` **可與 `full` 或 `lite` 同時啟用（或單獨使用）**，不會互相衝突；但 `lyrics` 與 `lyrics-lite` 之間請擇一啟用。
- **相容性**：`full`／`lite` 僅針對 **Spotify iOS / iPadOS App（9.2.x，需 iOS / iPadOS 16.1+）** 設計，**不適用於 Spotify macOS 桌面版**（官網下載，非 Mac App Store，採 Chromium/CEF 架構）；低於 iOS 16.1 無法安裝新版 Spotify，不保證可順利運行。Spotify 若更改欄位名稱或巢狀結構，移除廣告等功能可能失效，需更新腳本。已驗證版本與回報方式見 [相容性與已驗證版本](install.md#相容性與已驗證版本)。
- 安全性與 MITM／URL 正則細節見 [安全性強化與建置](security.md)。
