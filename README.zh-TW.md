[English](README.md) | 繁體中文

# ModVidDL

Chromium 瀏覽器用的模組化影片下載插件。每個平台是一個模組，在設定中開啟才會運作；沒開的模組不需要權限，也不佔記憶體。實際下載由本機的小程式（host）呼叫 `yt-dlp` 完成。

狀態：開發初期（里程碑 M0）。設計見 [docs/DESIGN.md](docs/DESIGN.md)。
