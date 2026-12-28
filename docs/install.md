# 使用前提與平台支援

[← 返回 README](../README.md) · [English overview](../README.en.md)

> [!IMPORTANT]
> **本倉庫模組針對 Spotify iOS / iPadOS App（需 iOS / iPadOS 16.1+）設計與驗證；不支援 Android、Windows 或網頁版 Spotify，且必須開啟 MITM HTTPS 解密並連接代理節點才能使用。**（Spotify macOS 桌面版須從官網下載、非 Mac App Store，架構與 iOS 不同：**`full`／`lite` 不適用於 macOS 桌面版**；`lyrics`／`lyrics-lite` 在 macOS 桌面版僅屬實驗性、尚未實機驗證。）

## 風險與免責聲明

> [!WARNING]
> **使用 `full`／`lite` 的風險自負**：這些模組透過修改 Spotify 帳號屬性、攔截並改寫 App 回應來移除廣告或調整功能。這類做法**可能違反 Spotify 的服務條款（Terms of Service）**，Spotify 可能隨時限制、停用或封鎖你的帳號，或讓相關功能（例如廣告移除、歌詞、播放）突然失效。使用本專案即表示你了解並自行承擔所有後果；本專案與 Spotify 及任何代理工具開發商無關，不提供任何明示或默示的保證。若你不願承擔風險，請勿安裝 `full`／`lite`；正版 Premium 帳號通常不需要它們。
>
> `lyrics`／`lyrics-lite` 不會修改 Spotify 帳號屬性，只會改寫歌詞回應以提供翻譯／雙語顯示，但仍需要 MITM HTTPS 解密與代理節點，請自行評估使用風險。

## 相容性與已驗證版本

本文件最後對照更新：**2026-12-28**。

| 模組 | 對照 Spotify 版本 | 驗證方式與注意事項 |
| :--- | :--- | :--- |
| `full` / `lite` | **Spotify iOS 9.2.x（iOS 16.1+）** | 以 9.2.x 的帳號屬性與 `bootstrap`／`customize` protobuf 結構為基準，並有單元測試覆蓋 Premium 偵測、屬性改寫與未知欄位保留。`lite` 注入的屬性清單集中於 `lite/scripts/spotify-proto.js` 的 `PREMIUM_ATTRIBUTES`，方便 Spotify 更改屬性名稱（`ads`、`high-bitrate`、`unrestricted`、`subscription-enddate` 等）時單點更新；巢狀結構變動仍需手動跟進。 |
| `lyrics` / `lyrics-lite` | **Spotify iOS 9.2.10**（App 9.2.10.3040／iOS 27.3.1；最低 **iOS 16.1+**） | `lyrics` 已於 **Loon、Shadowrocket、Surge、Quantumult X 與 Stash**（全 5 款用戶端）實機測試確認可用（2026-12-27～28 實機驗證歌詞請求、AI 翻譯、雙語顯示與官方翻譯重用，含 Quantumult X v1.9.1-build976 自託管 HTTP Backend 設定頁與 Stash 5.1.2 原生覆寫參數表單）。`lyrics-lite` 與完整版共用同一套非 AI Google 翻譯與 protobuf／JSON 改寫管線，並有獨立單元測試覆蓋。Spotify 後端欄位或歌詞格式變動仍可能造成解析失敗。 |

- **最低作業系統需求**：Apple App Store 與 Spotify 官方支援頁面目前要求 **iOS / iPadOS 16.1 或以上**；低於 iOS 16.1 無法安裝新版 Spotify 9.2.x，本倉庫模組亦不保證可順利運作。
- **macOS 桌面版說明**：Spotify Mac 版須從 spotify.com 官網下載（非 Mac App Store，採 Chromium/CEF 架構、版本號 `1.2.x`），與 iOS 9.2.x 介面及 API 不同——`full`（內含 `ios-*` 旗標快照）與 `lite`（`platform=iphone → ipad`）**不適用於 macOS 桌面版**；`lyrics`／`lyrics-lite` 雖支援 JSON 回應格式，但須仰賴 Surge Mac／Stash Mac 的系統代理與 MITM 能否順利解密 `spclient` 流量，目前**尚未實機驗證**（Mac 桌面端一般建議改用桌面專用生態工具，例如 Spicetify 或原生歌詞工具）。
- 其他 9.2.x 小版本通常相容，但未逐版實機驗證；低於 9.2 或未來大版本不保證可用。
- 若 Spotify 更新後功能失效（例如畫面沒有翻譯、日誌只有 `pass-through`、`missing lyrics lines` 或回應解析錯誤），請先確認 App 版本是否已超出上表；回報時請附上 **Spotify App 版本（設定 → 關於）**、**iOS 版本**，以及相關的 `spotify-lyrics:`／`spotify-lyrics-lite:`／`spotify-proto:` 日誌與 `ver=`（不要貼出 API Key 或完整憑證）。

## 使用前提

1. **開啟 MITM（HTTPS 解密）**：請先在代理工具（Surge / Shadowrocket / Loon / Quantumult X / Stash）中開啟 MITM，並**安裝且信任對應的 CA 憑證**，模組才會生效。模組已自動將解密主機範圍收緊為 `spclient.wg.spotify.com` 與 `*-spclient.spotify.com`。
   - **Loon 用戶注意**：除了開啟 MITM（並於 iOS「憑證信任設定」完全信任 CA 憑證）與啟用外掛外，還必須打開 Loon 全域的 **「腳本（Script）」** 與 **「重寫（Rewrite）」** 總開關並重連 VPN；若啟動日誌出現 `rewrite:false script:false` 或 `Load ... 0 scripts. 0 rewrites.`，代表總開關未開、所有模組都不會生效。
   - **Quantumult X 用戶注意**：`.conf` 檔案須加到 **重寫 → 規則資源 → `+`**（勿匯入為完整設定檔），並開啟全域 **「重寫」** 與 **「MitM」** 總開關及信任 CA 憑證；AI 歌詞設定頁步驟見 [設定與排查（QX）](lyrics-setup.md#設定方式)。
2. **連接代理節點（如 VLESS、WireGuard 等協定）**：流量須透過代理節點與 MITM 處理才會生效，請先連接可用的 **VLESS**、**WireGuard** 等協定節點；如需自建節點，可於 VPS 使用 [3x-ui](https://github.com/MHSanaei/3x-ui) 等面板架設。若沒有 VPS，也可前往 [Proton VPN](https://protonvpn.com/) 註冊帳號，於官網後台下載 **WireGuard** 設定檔匯入上述代理工具使用。

### Quantumult X 匯入節點與訂閱連結注意事項

**一、添加訂閱連結（多節點／推薦）**

若訂閱連結的格式**不是 Quantumult X 原生格式**（例如 `hy2://`、Clash、Surge 或通用 Base64 訂閱連結），直接匯入會失敗或解析不出節點；**必須先配置 `resource_parser_url` 並打開「資源解析器」開關**：

1. **確認已配置資源解析器**（非 QX 原生格式訂閱必做）：打開 QX，點擊右下角 **風車圖示** 進入設定 → 向下滑至 **設定檔 → 編輯**，在 `[general]` 段落加入以下語句並儲存：

   ```ini
   [general]
   resource_parser_url=https://raw.githubusercontent.com/KOP-XIAO/QuantumultX/master/Scripts/resource-parser.js
   ```

   > 註：上述為社群常用的第三方資源解析腳本，僅供轉換非 QX 原生節點訂閱，與本倉庫零外部依賴的 Spotify 模組無關；若不希望載入任何第三方解析腳本，可改用 QX 原生格式訂閱或下方「手動添加單個節點」。

2. **進入節點資源頁面**：返回設定頁面頂部，在 **節點** 欄位點擊 **引用（訂閱）**（部分版本顯示為 **節點資源**）。
3. **新增並填寫訂閱連結**：點擊左上角或右上角的 **`+` / 新增** 圖示，填寫：
   - **資源標籤**：自訂區分名稱（例如 `自建節點`）。
   - **資源路徑**：貼上完整訂閱連結（注意前後不要有多餘空白）。
   - **資源解析器**：若訂閱內容非 QX 原生格式，**務必打開資源解析器開關**。
4. **儲存並拉取節點**：點擊右上角 **`✓` 儲存**，等待 QX 自動拉取節點列表；返回主介面展開該資源，長按或下拉測試延遲即可使用。

**二、手動添加單個節點（適合自建 VPS，免第三方解析腳本）**

- **方法 A（透過 URI／掃碼匯入）**：進入設定 → **節點** → 選擇 **掃碼** 或 **SS URI**（支援 SS／SSR 及 QX 原生格式的節點字串；介面上的「添加」通常僅支援 SS 協議）。匯入後會自動寫入設定檔的 `[server_local]` 段落，每次僅能添加一個。
- **方法 B（直接編輯 `[server_local]` 或「配置片段」）**：管理多個自建節點時，建議用 **設定 → 設定檔 → 新建配置片段 → 選擇「節點」** 儲存為本地或 iCloud 檔案，再於 **引用（訂閱）** 中填入該檔名匯入，避免與主設定檔混在一起；也可直接寫入主設定檔的 `[server_local]` 下。

以下為官方範例支援的常見原生格式（請將範例網域、密碼、UUID 與金鑰替換為你的實際參數）：

```ini
[server_local]
# Hysteria 2（需 v1.9.0 / build 965+，支援 Salamander 混淆與端口跳躍；salamander-password 與 gecko-password 不可混用）
hysteria2=example.com:443, password=pwd, salamander-password=obfskey, port-hopping=20000-50000, port-hopping-interval=30, tls-host=apple.com, tls-verification=true, udp-relay=true, tag=hy2-01

# VLESS + REALITY + XTLS Vision（需 v1.5.5+；官方範例使用 obfs=over-tls 與 obfs-host）
vless=example.com:443, method=none, password=YOUR_UUID, obfs=over-tls, obfs-host=apple.com, reality-base64-pubkey=YOUR_PUBLIC_KEY, reality-hex-shortid=0123456789abcdef, vless-flow=xtls-rprx-vision, tag=vless-reality-01

# AnyTLS（需 v1.6.0+；若搭配 reality-base64-pubkey 會改用 REALITY）
anytls=example.com:443, password=pwd, over-tls=true, tls-host=apple.com, udp-relay=true, tag=anytls-01
```

進階欄位（例如 Hysteria 2 的 `gecko-password` 或 `mieru` 配置），可直接在 QX App 的 **設定 → 範例設定（`sample.conf`）** 中核對最新語法。

> **重要提醒**：`full`（完整去廣告版）與 `lite`（輕量版）會攔截相同的 `bootstrap` 與 `customize` 端點，**請擇一啟用，勿同時開啟**。若你的帳號本身為**正版 Spotify Premium，通常不需啟用 `full` / `lite`**；兩套模組皆已內建真實 Premium 偵測並自動放行，避免覆寫 Spotify 9.2.x 新版原生功能（例如官方 `文A 翻譯`）。免費帳號啟用後建議重新登入 Spotify 以套用設定，音質無法設為「超高」。

## 支援平台與代理用戶端

本倉庫模組針對 **Spotify iOS / iPadOS App（最低 iOS / iPadOS 16.1+）** 設計與驗證；**不支援 Android、Windows 或網頁版 Spotify**。下表「代理工具平台」欄位指**代理工具本身**可安裝的系統（**Surge** 與 **Stash** 另有官網獨立 macOS 版，**Loon** 的 [Loon4Mac](https://github.com/Loon0x00/Loon4Mac) 仍在測試中可能不穩定）；對於 **Spotify macOS 桌面版**（官網下載，非 Mac App Store），`full`／`lite` **不適用**，`lyrics`／`lyrics-lite` 僅屬實驗性且**尚未實機驗證**。iOS／iPadOS 版皆需於非中國大陸區 Apple App Store 下載：

| 代理用戶端 | 代理工具平台 | 支援格式與模組 | 實機測試狀態 | 下載連結 |
| :--- | :--- | :--- | :--- | :--- |
| Shadowrocket | iOS / iPadOS / macOS | `.module`（`full` / `lite` / `lyrics` / `lyrics-lite`） | 已實機測試可用（iOS） | [App Store](https://apps.apple.com/app/id932747118) |
| Surge | iOS / iPadOS / macOS（獨立版） | `.module`（`full` / `lite` / `lyrics` / `lyrics-lite`） | 已實機測試可用（iOS） | [App Store](https://apps.apple.com/app/id1442620678) · [macOS](https://nssurge.com/) |
| Loon | iOS / iPadOS / macOS（測試版，可能不穩定） | `.lpx` / `.plugin`（`full` / `lite` / `lyrics` / `lyrics-lite`） | 已實機測試可用（iOS） | [App Store](https://apps.apple.com/app/id1373567447) · [Loon4Mac](https://github.com/Loon0x00/Loon4Mac) |
| Quantumult X | iOS / iPadOS / macOS | `.conf`（`lite` / `lyrics` / `lyrics-lite`） | 已實機測試可用（iOS） | [App Store](https://apps.apple.com/app/id1443988620) |
| Stash | iOS / iPadOS / macOS（獨立版） | `.stoverride`（`lite` / `lyrics` / `lyrics-lite`） | 已實機測試可用（iOS） | [App Store](https://apps.apple.com/app/id1596063349) · [macOS](https://stash.ws/macos) |

## 接下來

- 訂閱連結：[README 快速訂閱](../README.md#快速訂閱)
- 去廣告模組說明：[full / lite 模組說明](modules.md)
- 歌詞翻譯：[歌詞翻譯總覽](lyrics.md) · [設定與排查](lyrics-setup.md)
