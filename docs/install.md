# 使用前提與平台支援

[← 返回 README](../README.md) · [English overview](../README.en.md)

> [!IMPORTANT]
> **僅支援 iOS / iPadOS（macOS 僅 Quantumult X 與 Shadowrocket 支援；不支援 Android、Windows 或網頁版 Spotify），且必須開啟 MITM HTTPS 解密並連接代理節點才能使用。**

## 風險與免責聲明

> [!WARNING]
> **使用 `full`／`lite` 的風險自負**：這些模組透過修改 Spotify 帳號屬性、攔截並改寫 App 回應來移除廣告或調整功能。這類做法**可能違反 Spotify 的服務條款（Terms of Service）**，Spotify 可能隨時限制、停用或封鎖你的帳號，或讓相關功能（例如廣告移除、歌詞、播放）突然失效。使用本專案即表示你了解並自行承擔所有後果；本專案與 Spotify 及任何代理工具開發商無關，不提供任何明示或默示的保證。若你不願承擔風險，請勿安裝 `full`／`lite`；正版 Premium 帳號通常不需要它們。
>
> `lyrics` 不會修改 Spotify 帳號屬性，只會改寫歌詞回應以提供翻譯／雙語顯示，但仍需要 MITM HTTPS 解密與代理節點，請自行評估使用風險。

## 使用前提

1. **開啟 MITM（HTTPS 解密）**：請先在代理工具（Surge / Shadowrocket / Loon / Quantumult X / Stash）中開啟 MITM，並**安裝且信任對應的 CA 憑證**，模組才會生效。模組已自動將解密主機範圍收緊為 `spclient.wg.spotify.com` 與 `*-spclient.spotify.com`。
2. **連接代理節點（如 VLESS、WireGuard 等協定）**：流量須透過代理節點與 MITM 處理才會生效，請先連接可用的 **VLESS**、**WireGuard** 等協定節點；如需自建節點，可於 VPS 使用 [3x-ui](https://github.com/MHSanaei/3x-ui) 等面板架設。若沒有 VPS，也可前往 [Proton VPN](https://protonvpn.com/) 註冊帳號，於官網後台下載 **WireGuard** 設定檔匯入上述代理工具使用。

> **重要提醒**：`full`（完整去廣告版）與 `lite`（輕量版）會攔截相同的 `bootstrap` 與 `customize` 端點，**請擇一啟用，勿同時開啟**。若你的帳號本身為**正版 Spotify Premium，通常不需啟用 `full` / `lite`**；兩套模組皆已內建真實 Premium 偵測並自動放行，避免覆寫 Spotify 9.2.x 新版原生功能（例如官方 `文A 翻譯`）。免費帳號啟用後建議重新登入 Spotify 以套用設定，音質無法設為「超高」。

## 支援平台與代理用戶端

本倉庫僅支援 **iOS / iPadOS** 平台，**macOS 僅 Quantumult X 與 Shadowrocket 支援**（不支援 Android、Windows 或網頁版 Spotify）。下列 App 皆需於非中國大陸區 Apple App Store 下載：

| 代理用戶端 | 支援平台 | 支援格式與模組 | App Store 連結 |
| :--- | :--- | :--- | :--- |
| Shadowrocket | iOS / iPadOS / macOS | `.module`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id932747118) |
| Surge | iOS / iPadOS | `.module`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1442620678) |
| Loon | iOS / iPadOS | `.lpx` / `.plugin`（`full` / `lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1373567447) |
| Quantumult X | iOS / iPadOS / macOS | `.conf`（`lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1443988620) |
| Stash | iOS / iPadOS | `.stoverride`（`lite` / `lyrics`） | [App Store](https://apps.apple.com/app/id1596063349) |

## 接下來

- 訂閱連結：[README 快速訂閱](../README.md#快速訂閱)
- 去廣告模組說明：[full / lite 模組說明](modules.md)
- 歌詞翻譯：[歌詞翻譯總覽](lyrics.md) · [設定與排查](lyrics-setup.md)
