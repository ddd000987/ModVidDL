English | [繁體中文](CONTRIBUTING.zh-TW.md)

# Contributing to ModVidDL

This page is for people who want to build ModVidDL from source, run its tests or add support for a new site. If you only want to use ModVidDL, see the [README](README.md).

## How it fits together

ModVidDL has two parts:

- **The extension** (`extension/`, TypeScript): the browser side. Each supported site is a module under `extension/modules/`.
- **The host** (`host/`, Go): a small Windows program the extension talks to through native messaging. It downloads with [yt-dlp](https://github.com/yt-dlp/yt-dlp) and installs and updates yt-dlp, ffmpeg and deno.

The full design, including the module contract, is in [docs/DESIGN.md](docs/DESIGN.md). The messages between the extension and the host are described in [protocol/PROTOCOL.md](protocol/PROTOCOL.md).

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

Load `extension/dist` as an unpacked extension. The manifest holds a fixed key, so the extension ID stays the same and the host accepts it.

## Checks

CI runs these on every pull request, on Windows. Run them before you open one:

```powershell
cd extension
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

```powershell
cd host
gofmt -l .        # should print nothing
go vet ./...
go test ./...
```

## Adding a site

Start from [extension/modules/_template](extension/modules/_template). Its README explains how to copy it, what to change in `module.json`, and how a module talks to the host. A module may depend only on `@modviddl/sdk`; lint fails if it imports anything else.

## Reporting bugs and ideas

Use the issue templates on the [Issues](https://github.com/ddd000987/ModVidDL/issues/new/choose) page.
