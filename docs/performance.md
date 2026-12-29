# 省電與效能最佳化建議

[← 返回 README](../README.md)

若開啟模組後覺得手機發熱或耗電明顯，建議依序檢查以下設定：

1. **正版 Spotify Premium 請停用 `full` / `lite`，只保留 `lyrics`**：真實 Premium 帳號不需要去廣告或解鎖模組，停用可省下多餘的腳本與 protobuf 解析開銷。本倉庫亦已將 `full` 的 `/gabo-receiver-service` 改為零 JS 的原生 `reject-200` 並移除 `alt-svc: h3` 標頭，且在 `spot-NoScrollAd.js` 偵測到真實 Premium 時直接跳過解析。
2. **Shadowrocket 全域路由改為「配置（規則分流）」**：切勿長期開著「代理（全域代理）」，否則 Apple iCloud（如 `metrics.icloud.com`、`gateway.icloud.com`）、Spotify 音訊 CDN 與系統連線會全數擠進代理隧道；遇到逾時重試時會讓 CPU 與無線模組無法休眠。規則分流能讓國內／Apple 系統／音訊流量直連，只代理需要的域名。
3. **節點協定關閉 Mux / XHTTP**：若使用自建 VLESS，建議優先採用 **VLESS + Reality（TCP / Vision，不開 Mux）** 或 **WireGuard**（如 Proton VPN 匯出的 WireGuard 設定檔），比 **XHTTP + HTTP/2 Mux** 更省電且不容易出現大量連線斷開重試。
4. **保持 `cache=true`（預設）**：本機快取可保存最多 **48 首／7 天**的翻譯結果，重複聽歌直接命中本機快取，省去網路喚醒與 API 請求；同時腳本也會跳過重複的本機狀態磁碟寫入。切換翻譯模型後若想清掉舊譯文快取，用一次 `clearCache` 即可（快取仍保持開啟），再讓 Spotify 重新請求歌詞便會用新模型重譯。
5. **排錯結束後關閉 PacketTunnel 除錯日誌**：連續寫入詳細連線日誌會明顯增加閃存 I/O 與耗電，僅在排查問題時暫時開啟。

## 舊機與切換更新緩慢優化

在 3GB / 4GB RAM 或 CPU 較舊的裝置上，每次「啟用、停用或更新」模組都會觸發代理 App 重新編譯整份配置（含外部大型規則集）並重載受 iOS 限制在 **50 MB RAM 上限** 的 PacketTunnel 隧道；若覺得切換或更新特別慢，建議依序調整：

1. **優先改用輕量模組組合**：
   - 去廣告／解鎖優先選 **`lite`**（~12 KB，2 支腳本）取代 **`full`**（~162 KB，4 支腳本；雖然 `full` 已合併重複的 protobuf `[Script]` 規則並改為懶解析 `SNAPSHOT_*_JSON` 快照，但仍須下載較多腳本）。正版 Premium 帳號則直接停用 `full`／`lite`。
   - 不需要 AI API 翻譯時改用 **`lyrics-lite`**（純 Google 翻譯輕量版，~67 KB、僅 5 個參數，較完整版 `lyrics` 的 ~142 KB／27 個參數減少約 53%）。
   - `lyrics-lite` 的 Google 翻譯預算已調為 **總計 7 秒／單次 3.5 秒**（原 3.2s／1.8s），在慢速 XHTTP 節點或舊機冷啟動時較不會因預算不足而直接顯示原文；成功路徑仍由 450ms 對沖加速，重複歌曲由快取即時命中。
2. **精簡未使用的外部大型規則集**：多數時候切換模組變慢的主因並非本倉庫小體積模組，而是同時啟用了大量去廣告／分流規則集；移除不需要的遠端清單能明顯縮短重編與隧道重載時間。
3. **確認 `raw.githubusercontent.com` 節點穩定並關閉自動全量更新**：若代理節點連 GitHub 延遲高，且開啟了「打開 App 自動更新所有訂閱」，每次啟動或更新都會排隊等待多次 TLS 連線；建議改為手動更新並讓 GitHub raw 走穩定低延遲節點。
4. **切換開關後停頓 3–5 秒再操作下一個**：給 50 MB 隧道完成重載與記憶體回收的時間，避免連續點按導致重複重編與卡頓。
