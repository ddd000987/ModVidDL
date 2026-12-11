English | [繁體中文](README.zh-TW.md)

# ModVidDL

A modular video-download extension for Chromium browsers. Each platform is a module you turn on in the settings; modules you do not enable hold no permissions and use no memory. Downloads are done on your computer by a small local program (the host) that drives [yt-dlp](https://github.com/yt-dlp/yt-dlp).

## Features

- A Download button on the page itself, next to the player or the post's actions, with a quality menu where the platform offers several.
- Progress on the button and on the toolbar badge; downloads keep running after you close the tab.
- A notification when a download is done; clicking it opens the folder.
- The host installs yt-dlp, ffmpeg and deno only when a module needs them, verifies their checksums and updates them from the settings page.
- English and Traditional Chinese interface, following the browser's language.

## Supported platforms

| Platform | What can be downloaded |
|---|---|
| YouTube | Videos, Shorts |
| Threads | Video posts |
| Instagram | Video posts, Reels |
| Facebook | Videos, Reels |
| X | Video and GIF posts |
| Reddit | Reddit-hosted video posts |
| Hanime1 | Watch pages |

Content that needs signing in (private, age-restricted or NSFW posts on some platforms) is not supported yet. DRM-protected content is never supported.

## Requirements

- Windows 10 or 11 (64-bit) for the host.
- Chrome or Edge 116 or later.

## Install

1. Download `modviddl-host.exe` and `ModVidDL-extension-<version>.zip` from the [latest release](https://github.com/ddd000987/ModVidDL/releases/latest).
2. Unzip the extension into a folder you will keep; the browser loads it from there.
3. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked** and choose that folder. The settings page opens.
4. Double-click `modviddl-host.exe` and click **Install**. It needs no admin rights and installs to `%LOCALAPPDATA%\Programs\ModVidDL`. The exe is not code-signed, so Windows SmartScreen may warn you the first time: click **More info**, then **Run anyway**.
5. Back in the settings page, the host shows as connected. Turn on the modules you want and allow the site permission the browser asks for. The host then downloads the tools that module needs.

To upgrade, load the new extension folder (or replace the files and click **Reload**) and double-click the new `modviddl-host.exe`. To uninstall the host, use **Settings → Apps** in Windows.

## Use

Open a video on a supported site and click the Download button. Files go to `Downloads\ModVidDL` by default; you can change the folder in the settings. They do not appear in the browser's download list; the toolbar popup lists recent downloads.

## Build from source

You need [Node.js](https://nodejs.org/) 24, [pnpm](https://pnpm.io/) 11 and [Go](https://go.dev/) 1.26.

```powershell
cd extension
pnpm install
pnpm build        # writes extension/dist
pnpm test
```

```powershell
cd host
./build.ps1 -Version 0.1.0   # writes host/build/modviddl-host.exe
go test ./...
```

Load `extension/dist` as an unpacked extension. The manifest holds a fixed key, so the extension ID stays the same and the host accepts it. The design, protocol and module contract are described in [docs/DESIGN.md](docs/DESIGN.md) and [protocol/PROTOCOL.md](protocol/PROTOCOL.md); [extension/modules/_template](extension/modules/_template) is a starting point for a new module.

## Disclaimer

ModVidDL is a tool for saving videos you are allowed to keep. You are responsible for following each site's terms of service and the copyright laws that apply to you. The project is not affiliated with any of the supported platforms.

## License

[MIT](LICENSE). yt-dlp, ffmpeg and deno are downloaded from their own releases at run time and keep their own licenses.
