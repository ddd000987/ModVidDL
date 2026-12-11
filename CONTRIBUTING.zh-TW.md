[English](CONTRIBUTING.md) | 繁體中文

# 參與 ModVidDL 開發

這一頁寫給想從原始碼建置 ModVidDL、執行測試，或替新網站加上支援的人。如果只是想使用 ModVidDL，請看 [README](README.zh-TW.md)。

## 架構

ModVidDL 分成兩部分：

- **插件**（`extension/`，TypeScript）：瀏覽器端。每個支援的網站是 `extension/modules/` 底下的一個模組。
- **host**（`host/`，Go）：插件透過 native messaging 溝通的 Windows 小程式。它用 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 下載，並負責安裝和更新 yt-dlp、ffmpeg、deno。

完整設計（含模組規格）寫在 [docs/DESIGN.md](docs/DESIGN.md)。插件和 host 之間的訊息格式寫在 [protocol/PROTOCOL.md](protocol/PROTOCOL.md)。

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

把 `extension/dist` 當作未封裝的插件載入。manifest 裡有固定的金鑰，所以插件 ID 不會變，host 才認得它。

## 檢查

CI 會在每個 pull request 上用 Windows 跑這些檢查。開 PR 前請先跑過：

```powershell
cd extension
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

```powershell
cd host
gofmt -l .        # 應該什麼都不印
go vet ./...
go test ./...
```

## 新增網站

從 [extension/modules/_template](extension/modules/_template) 開始。它的 README 說明怎麼複製、`module.json` 要改什麼，以及模組怎麼和 host 溝通。模組只能依賴 `@modviddl/sdk`，引用其他套件會讓 lint 失敗。

## 回報問題和建議

請到 [Issues](https://github.com/ddd000987/ModVidDL/issues/new/choose) 頁面使用問題範本。
