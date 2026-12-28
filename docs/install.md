# 使用前提與平台支援

[← 返回 README](../README.md) · [English overview](../README.en.md)

> [!IMPORTANT]
> **僅支援 iOS / iPadOS（macOS 僅 Quantumult X 與 Shadowrocket 支援；不支援 Android、Windows 或網頁版 Spotify），且必須開啟 MITM HTTPS 解密並連接代理節點才能使用。**

## 風險與免責聲明

> [!WARNING]
> **使用 `full`／`lite` 的風險自負**：這些模組透過修改 Spotify 帳號屬性、攔截並改寫 App 回應來移除廣告或調整功能。這類做法**可能違反 Spotify 的服務條款（Terms of Service）**，Spotify 可能隨時限制、停用或封鎖你的帳號，或讓相關功能（例如廣告移除、歌詞、播放）突然失效。使用本專案即表示你了解並自行承擔所有後果；本專案與 Spotify 及任何代理工具開發商無關，不提供任何明示或默示的保證。若你不願承擔風險，請勿安裝 `full`／`lite`；正版 Premium 帳號通常不需要它們。
>
> `lyrics` 不會修改 Spotify 帳號屬性，只會改寫歌詞回應以提供翻譯／雙語顯示，但仍需要 MITM HTTPS 解密與代理節點，請自行評估使用風險。

## 相容性與已驗證版本

本文件最後對照更新：**2026-12-28**。

| 模組 | 對照 Spotify 版本 | 驗證方式與注意事項 |
| :--- | :--- | :--- |
| `full` / `lite` | **Spotify iOS 9.2.x** | 以 9.2.x 的帳號屬性與 `bootstrap`／`customize` protobuf 結構為基準，並有單元測試覆蓋 Premium 偵測、屬性改寫與未知欄位保留。`lite` 注入的屬性清單集中於 `lite/scripts/spotify-proto.js` 的 `PREMIUM_ATTRIBUTES`，方便 Spotify 更改屬性名稱（`ads`、`high-bitrate`、`unrestricted`、`subscription-enddate` 等）時單點更新；巢狀結構變動仍需手動跟進。 |
| `lyrics` | **Spotify iOS 9.2.10**（App 9.2.10.3040／iOS 27.3.1） | 已於 **Loon、Shadowrocket 與 Surge** 實機測試確認可用（2026-12-27 實機 PacketTunnel 日誌確認歌詞請求、AI 翻譯、雙語顯示與官方翻譯重用）。Spotify 後端欄位或歌詞格式變動仍可能造成解析失敗。 |

- 其他 9.2.x 小版本通常相容，但未逐版實機驗證；低於 9.2 或未來大版本不保證可用。
- 若 Spotify 更新後功能失效（例如畫面沒有翻譯、日誌只有 `pass-through`、`missing lyrics lines` 或回應解析錯誤），請先確認 App 版本是否已超出上表；回報時請附上 **Spotify App 版本（設定 → 關於）**、**iOS 版本**，以及相關的 `spotify-lyrics:`／`spotify-proto:` 日誌與 `ver=`（不要貼出 API Key 或完整憑證）。

## 使用前提

1. **開啟 MITM（HTTPS 解密）**：請先在代理工具（Surge / Shadowrocket / Loon / Quantumult X / Stash）中開啟 MITM，並**安裝且信任對應的 CA 憑證**，模組才會生效。模組已自動將解密主機範圍收緊為 `spclient.wg.spotify.com` 與 `*-spclient.spotify.com`。
   - **Loon 用戶注意**：除了開啟 MITM（並於 iOS「憑證信任設定」完全信任 CA 憑證）與啟用外掛外，還必須打開 Loon 全域的 **「腳本（Script）」** 與 **「重寫（Rewrite）」** 總開關並重連 VPN；若啟動日誌出現 `rewrite:false script:false` 或 `Load ... 0 scripts. 0 rewrites.`，代表總開關未開、所有模組都不會生效。
2. **連接代理節點（如 VLESS、WireGuard 等協定）**：流量須透過代理節點與 MITM 處理才會生效，請先連接可用的 **VLESS**、**WireGuard** 等協定節點；如需自建節點，可於 VPS 使用 [3x-ui](https://github.com/MHSanaei/3x-ui) 等面板架設。若沒有 VPS，也可前往 [Proton VPN](https://protonvpn.com/) 註冊帳號，於官網後台下載 **WireGuard** 設定檔匯入上述代理工具使用。

> **重要提醒**：`full`（完整去廣告版）與 `lite`（輕量版）會攔截相同的 `bootstrap` 與 `customize` 端點，**請擇一啟用，勿同時開啟**。若你的帳號本身為**正版 Spotify Premium，通常不需啟用 `full` / `lite`**；兩套模組皆已內建真實 Premium 偵測並自動放行，避免覆寫 Spotify 9.2.x 新版原生功能（例如官方 `文A 翻譯`）。免費帳號啟用後建議重新登入 Spotify 以套用設定，音質無法設為「超高」。

## 支援平台與代理用戶端

本倉庫僅支援 **iOS / iPadOS** 平台，**macOS 僅 Quantumult X 與 Shadowrocket 支援**（不支援 Android、Windows 或網頁版 Spotify）。下列 App 皆需於非中國大陸區 Apple App Store 下載：

| 代理用戶端 | 支援平台 | 支援格式與模組 | 實機測試狀態 | App Store 連結 |
| :--- | :--- | :--- | :--- | :--- |
| Shadowrocket | iOS / iPadOS / macOS | `.module`（`full` / `lite` / `lyrics`） | 已實機測試可用 | [App Store](https://apps.apple.com/app/id932747118) |
| Surge | iOS / iPadOS | `.module`（`full` / `lite` / `lyrics`） | 已實機測試可用 | [App Store](https://apps.apple.com/app/id1442620678) |
| Loon | iOS / iPadOS | `.lpx` / `.plugin`（`full` / `lite` / `lyrics`） | 已實機測試可用 | [App Store](https://apps.apple.com/app/id1373567447) |
| Quantumult X | iOS / iPadOS / macOS | `.conf`（`lite` / `lyrics`） | 格式相容（未實機測試） | [App Store](https://apps.apple.com/app/id1443988620) |
| Stash | iOS / iPadOS | `.stoverride`（`lite` / `lyrics`） | 格式相容（未實機測試） | [App Store](https://apps.apple.com/app/id1596063349) |

## 接下來

- 訂閱連結：[README 快速訂閱](../README.md#快速訂閱)
- 去廣告模組說明：[full / lite 模組說明](modules.md)
- 歌詞翻譯：[歌詞翻譯總覽](lyrics.md) · [設定與排查](lyrics-setup.md)
