# 使用前提與平台支援

[← 返回 README](../README.md)

> [!IMPORTANT]
> **僅支援 iOS / iPadOS（macOS 僅 Quantumult X 與 Shadowrocket 支援；不支援 Android、Windows 或網頁版 Spotify），且必須開啟 MITM HTTPS 解密並連接代理節點才能使用。**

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
