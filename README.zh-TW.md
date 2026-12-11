[English](README.md) | 繁體中文

# ModVidDL

Chromium 瀏覽器用的模組化影片下載插件。每個平台是一個模組，在設定中開啟才會運作；沒開的模組不需要權限，也不佔記憶體。實際下載由本機的小程式（host）呼叫 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 完成。

## 功能

- 下載按鈕直接出現在網頁上，位在播放器或貼文的動作列旁；平台有多種畫質時可以從選單挑選。
- 進度顯示在按鈕和工具列圖示上；關掉分頁後下載仍會繼續。
- 下載完成會跳出通知，點一下就打開資料夾。
- host 只在模組需要時才安裝 yt-dlp、ffmpeg 和 deno，會驗證檢查碼，也能在設定頁更新。
- 介面有英文和繁體中文，跟隨瀏覽器的語言。

## 支援平台

| 平台 | 可下載的內容 |
|---|---|
| YouTube | 影片、Shorts |
| Threads | 影片貼文 |
| Instagram | 影片貼文、Reels |
| Facebook | 影片、Reels |
| X | 影片和 GIF 貼文 |
| Reddit | Reddit 代管的影片貼文 |
| Hanime1 | 播放頁 |

需要登入才能看的內容（部分平台的私人、年齡限制或 NSFW 貼文）目前還不支援。有 DRM 保護的內容永遠不支援。

## 系統需求

- host 需要 Windows 10 或 11（64 位元）。
- Chrome 或 Edge 116 以上。

## 安裝

1. 從[最新版本](https://github.com/ddd000987/ModVidDL/releases/latest)下載 `modviddl-host.exe` 和 `ModVidDL-extension-<版本>.zip`。
2. 把插件解壓縮到一個會保留的資料夾，瀏覽器會從那裡載入。
3. 打開 `chrome://extensions`（或 `edge://extensions`），開啟「開發人員模式」，按「載入未封裝項目」並選擇那個資料夾。設定頁會自動打開。
4. 雙擊 `modviddl-host.exe`，按「安裝」。不需要系統管理員權限，會裝到 `%LOCALAPPDATA%\Programs\ModVidDL`。這個 exe 沒有程式碼簽章，第一次執行時 Windows SmartScreen 可能會警告：按「其他資訊」，再按「仍要執行」。
5. 回到設定頁，host 會顯示已連線。開啟想用的模組，並允許瀏覽器詢問的網站權限，host 就會下載該模組需要的工具。

升級時，載入新的插件資料夾（或替換檔案後按「重新載入」），再雙擊新的 `modviddl-host.exe`。要移除 host，到 Windows 的「設定 → 應用程式」解除安裝。

## 使用

在支援的網站打開影片，按下載按鈕即可。檔案預設存到 `下載\ModVidDL`，可以在設定頁更改資料夾。這些檔案不會出現在瀏覽器的下載清單裡；按工具列圖示可以看到最近的下載。

## 從原始碼建置

需要 [Node.js](https://nodejs.org/) 24、[pnpm](https://pnpm.io/) 11 和 [Go](https://go.dev/) 1.26。

```powershell
cd extension
pnpm install
pnpm build        # 輸出到 extension/dist
pnpm test
```

```powershell
cd host
./build.ps1 -Version 0.1.0   # 輸出到 host/build/modviddl-host.exe
go test ./...
```

把 `extension/dist` 當作未封裝的插件載入。manifest 裡有固定的金鑰，所以插件 ID 不會變，host 才認得它。設計、通訊協定和模組規格寫在 [docs/DESIGN.md](docs/DESIGN.md) 和 [protocol/PROTOCOL.md](protocol/PROTOCOL.md)；要寫新模組可以從 [extension/modules/_template](extension/modules/_template) 開始。

## 免責聲明

ModVidDL 是用來保存你有權保留的影片的工具。使用者須自行遵守各網站的服務條款和所在地的著作權法。本專案與任何支援的平台都沒有關係。

## 授權

[MIT](LICENSE)。yt-dlp、ffmpeg 和 deno 是執行時從它們各自的 Release 下載，沿用各自的授權。
