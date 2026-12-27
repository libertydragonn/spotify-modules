# 省電與效能最佳化建議

[← 返回 README](../README.md)

若開啟模組後覺得手機發熱或耗電明顯，建議依序檢查以下設定：

1. **正版 Spotify Premium 請停用 `full` / `lite`，只保留 `lyrics`**：真實 Premium 帳號不需要去廣告或解鎖模組，停用可省下多餘的腳本與 protobuf 解析開銷。本倉庫亦已將 `full` 的 `/gabo-receiver-service` 改為零 JS 的原生 `reject-200` 並移除 `alt-svc: h3` 標頭，且在 `spot-NoScrollAd.js` 偵測到真實 Premium 時直接跳過解析。
2. **Shadowrocket 全域路由改為「配置（規則分流）」**：切勿長期開著「代理（全域代理）」，否則 Apple iCloud（如 `metrics.icloud.com`、`gateway.icloud.com`）、Spotify 音訊 CDN 與系統連線會全數擠進代理隧道；遇到逾時重試時會讓 CPU 與無線模組無法休眠。規則分流能讓國內／Apple 系統／音訊流量直連，只代理需要的域名。
3. **節點協定關閉 Mux / XHTTP**：若使用自建 VLESS，建議優先採用 **VLESS + Reality（TCP / Vision，不開 Mux）** 或 **WireGuard**（如 Proton VPN 匯出的 WireGuard 設定檔），比 **XHTTP + HTTP/2 Mux** 更省電且不容易出現大量連線斷開重試。
4. **保持 `cache=true`（預設）**：本機快取可保存最多 **48 首／7 天**的翻譯結果，重複聽歌直接命中本機快取，省去網路喚醒與 API 請求；同時腳本也會跳過重複的本機狀態磁碟寫入。切換翻譯模型後若想清掉舊譯文快取，用一次 `clearCache` 即可（快取仍保持開啟），再讓 Spotify 重新請求歌詞便會用新模型重譯。
5. **排錯結束後關閉 PacketTunnel 除錯日誌**：連續寫入詳細連線日誌會明顯增加閃存 I/O 與耗電，僅在排查問題時暫時開啟。
