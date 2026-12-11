[English](README.md) | 繁體中文

# ModVidDL

Chromium 瀏覽器用的模組化影片下載插件。每個平台是一個模組，在設定中開啟才會運作；沒開的模組不需要權限，也不佔記憶體。實際下載由本機的小程式（host）呼叫 `yt-dlp` 完成。

支援平台：YouTube（影片、Shorts）、Threads（影片貼文）、Instagram（影片貼文、Reels）、Facebook（影片、Reels）、X（影片和 GIF 貼文）、Reddit（Reddit 代管的影片貼文）和 Hanime1（播放頁）。

狀態：開發初期（已完成里程碑 M0–M8：host、核心、YouTube、Threads、Instagram、Facebook、X、Reddit 和 Hanime1 模組）。設計見 [docs/DESIGN.md](docs/DESIGN.md)。
