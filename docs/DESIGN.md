# ModVidDL — Design

Status: M0, M1 and M2 implemented and checked end to end in Chrome. M3 (Threads), M4 (Instagram), M5 (Facebook), M6 (X), M7 (Reddit) and M8 (Hanime1) implemented; end-to-end checks pending.

## 1. Overview

ModVidDL is a Chromium browser extension for downloading videos, built as **one core plus many platform modules**. Each module adds support for one platform. Modules are enabled in the settings page; a module that is not enabled:

- holds **no permissions** (its host permissions are optional and never requested),
- uses **no memory** (its content script is never injected),
- uses **no disk** (the local tools it needs are never downloaded).

Actual downloading is done by a small local program, the **host**, which drives command-line tools (first `yt-dlp`) through Chrome native messaging.

### 1.1 Audience and scope

The first target is **personal use** by a technical user.

In scope:

- Chromium browsers (Chrome, Edge), extension loaded unpacked in developer mode.
- Windows for the host.
- YouTube as the first platform module, Threads as the second, Instagram as the third, Facebook as the fourth, X as the fifth, Reddit as the sixth, Hanime1 as the seventh.
- UI in English and Traditional Chinese, switchable, defaulting to the system language.

Out of scope (for now):

- Store publishing (Chrome Web Store does not accept YouTube downloaders).
- Firefox and other non-Chromium browsers.
- In-browser downloading (no ffmpeg.wasm, no SABR/PO-token handling in the extension).
- Code-signed installers, macOS and Linux hosts.
- DRM-protected content. Never supported.

## 2. Key decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | Core + modules; modules self-describe in `module.json` and are assembled at build time | MV3 forbids remote code, so modules ship inside the extension; adding/removing a module is adding/removing a folder |
| D2 | Host permissions are `optional_host_permissions`, requested when a module is enabled | Nothing is asked at install time; disabling a module gives the permission back |
| D3 | Content scripts are registered at runtime with `chrome.scripting.registerContentScripts` | Disabled modules are never injected |
| D4 | Core and modules are decoupled: modules depend only on the SDK; the core never imports a module | Modules can be added, removed or rewritten without touching the core |
| D5 | Downloading is delegated to `yt-dlp` via a local host (option "B") | Most reliable against YouTube changes; full quality/format support; fixes reach users without an extension release |
| D6 | The host is one self-installing `.exe` (install, host, uninstall in one binary) | No separate installer to build; no admin rights; easy upgrade |
| D7 | The host manages its own copies of tools (`yt-dlp`, `ffmpeg`, `deno`) in its own folder, not on `PATH` | Predictable versions; checksum-verified; no interference with the user's system |
| D8 | Host backends are pluggable (`yt-dlp` first; `streamlink`, `gallery-dl`, ... later) | Some platforms are better served by other tools; components are installed only when an enabled module needs that backend |
| D9 | Host is written in Go | Small single exe (~5–7 MB), straightforward registry/process/Win32 work |
| D10 | Tools are installed when a module that needs them is enabled, not at host install time | Keeps unused tools off disk; removes a separate "install components" step |
| D11 | The extension is a pnpm workspace: `sdk`, `core`, `app` and every module are separate packages | pnpm's strict `node_modules` makes undeclared imports fail, so decoupling is enforced by the package graph, not by discipline; a module can later move to its own repo |

Options considered and rejected for the first version:

- **In-browser YouTube download with YouTube.js + googlevideo + BgUtils (option A).** Works without a local program, but needs `eval` (sandbox page), breaks on every YouTube change until the libraries catch up, and every fix needs an extension release.
- **Recording the page player's MSE buffers (option D).** Robust against token changes but slow (video must play through) and quality depends on the player.
- **Server-side service (option E).** Datacenter IPs are blocked hardest by YouTube; privacy cost.

## 3. Architecture

```
┌──────────────────────── Chrome ────────────────────────┐
│                                                        │
│  page (youtube.com)                                    │
│    └ module content script ──┐                         │
│                              │ runtime messages (SDK)  │
│  options page / popup ───────┤                         │
│                              ▼                         │
│  service worker: core                                  │
│    registry · settings · permissions · injector        │
│    host client · job list                              │
│                              │                         │
└──────────────────────────────┼─────────────────────────┘
                               │ native messaging (stdio, JSON)
                               ▼
              modviddl-host.exe  (host mode)
                core: protocol · job queue · component manager
                backends: ytdlp (· fake for tests)
                               │ spawns (detached)
                               ▼
              modviddl-host.exe --job <id>  (job-runner mode)
                └ yt-dlp.exe  (+ ffmpeg.exe, deno.exe)
                               │
                               ▼
                    Downloads\ModVidDL\...
```

Rules:

- Content scripts never talk to the host directly. All traffic goes content script → core → host.
- The core never reads module-specific data; it routes it.
- The host never trusts URLs or paths for anything other than what the protocol allows (see §7.6).

## 4. Repository layout

```
docs/
  DESIGN.md                 this file
protocol/
  PROTOCOL.md               message reference (single source of truth)
  fixtures/*.json           example messages, validated by both sides
extension/                  pnpm workspace root
  pnpm-workspace.yaml       packages/*, modules/*
  package.json              workspace scripts only
  tsconfig.base.json        shared compiler options; packages use project references
  packages/
    sdk/                    @modviddl/sdk — types, message protocol, module helpers
    core/                   @modviddl/core — service worker logic; depends on sdk
    app/                    @modviddl/app — the extension shell; depends on core, sdk
      manifest.base.json    static part of manifest; generated parts merged at build
      scripts/
        gen-registry.ts     scans modules/*/module.json → registry, manifest, locales
      src/
        background.ts       service worker entry, wires core
        options/            settings page
        popup/              job list
        i18n/               locale loader
      locales/en.json, zh_TW.json
  modules/
    _template/
    youtube/                @modviddl/module-youtube; depends on sdk only
    threads/                @modviddl/module-threads; depends on sdk only
    instagram/              @modviddl/module-instagram; depends on sdk only
    facebook/               @modviddl/module-facebook; depends on sdk only
    x/                      @modviddl/module-x; depends on sdk only
    reddit/                 @modviddl/module-reddit; depends on sdk only
    hanime1/                @modviddl/module-hanime1; depends on sdk only
      package.json
      module.json
      src/content.ts
      locales/en.json, zh_TW.json
host/
  go.mod
  cmd/modviddl-host/main.go mode dispatch
  internal/
    nm/                     native messaging framing
    protocol/               message types
    install/                install / uninstall / upgrade
    jobs/                   queue, state files, job runner
    components/             tool download, verification, update
    i18n/                   dialog strings
  backends/
    registry.go             compiled-in list of backends
    ytdlp/
    fake/                   test-only backend
  locales/en.json, zh_TW.json
```

Dependency direction inside the extension:

```
modules/*  ──→  sdk  ←──  core  ←──  app
```

- Workspace packages reference each other with `workspace:*`; `exports` point at TypeScript sources, so Vite compiles everything in one pass and no package needs a separate build during development.
- Each module's `package.json` lists only `@modviddl/sdk`. Importing anything else fails to resolve.
- Three layers enforce the boundaries: pnpm's strict `node_modules`, ESLint `no-restricted-imports` (blocks relative paths across packages), and dependency-cruiser in CI.
- Task orchestration starts with `pnpm -r`; Turborepo is added only if builds get slow.

## 5. Extension

### 5.1 Build

- TypeScript (project references per package), Vite without an extension plugin (a small build script assembles `dist/`; content scripts are built as classic scripts because `registerContentScripts` does not load ES modules), Vitest.
- `packages/app/scripts/gen-registry.ts` runs before every build:
  1. Validates each `modules/*/module.json` against a JSON Schema and checks `apiVersion`. Invalid module → build fails naming the module.
  2. Writes the union of all module `hosts` into the manifest's `optional_host_permissions`.
  3. Emits `registry.generated.ts` (module id → metadata + content-script entry).
  4. Merges module locale files into the core locale files, prefixing keys with `<moduleId>.`.
- `manifest.json` contains a fixed `key` so the unpacked extension ID never changes (the host's `allowed_origins` depends on it). The key and ID live in `protocol/extension-id.json`; tests on both sides check that the manifest and the host match it.

Base permissions (always granted): `storage`, `scripting`, `nativeMessaging`, `notifications`.
Optional: per-module host permissions; later `cookies` (see §12).

### 5.2 Module contract

`module.json`:

```json
{
  "id": "youtube",
  "apiVersion": 0,
  "nameKey": "name",
  "hosts": ["*://*.youtube.com/*"],
  "contentScripts": [
    { "matches": ["*://*.youtube.com/*"], "js": ["src/content.ts"], "runAt": "document_idle" }
  ],
  "backends": ["yt-dlp"],
  "settings": [
    { "key": "subtitles", "type": "boolean", "default": false, "labelKey": "settings.subtitles" }
  ]
}
```

- `apiVersion` equals the SDK major version. The SDK stays at `0.x` until the first one or two real modules have validated it, then becomes `1.0`.
- `settings` is a schema; the settings page renders it generically and stores values under `modules.<id>.<key>`. The core does not interpret them.
- Modules run **only** as content scripts. No module code runs in the service worker.

SDK surface available to content scripts (draft):

| Function | Purpose |
|---|---|
| `probe(url, { playlistItem })` | Ask the backend for available formats; `playlistItem` picks one entry of a playlist page |
| `startDownload(url, formatId, options)` | Start a job, returns job id |
| `onJobUpdate(cb)` | Progress / done / error events for jobs started from this tab |
| `reveal(jobId)` / `cancel(jobId)` | Open the folder of, or cancel, a job this module started from this tab; the core refuses any other job |
| `getSettings()` | This module's settings |
| `t(key)` | Localized string from this module's namespace |

SDK calls catch exceptions and report them to the core with the module id, so a broken module cannot break the core or other modules.

### 5.3 Enable / disable lifecycle

Enable (must run inside the click handler of the toggle):

1. `chrome.permissions.request({ origins: module.hosts })`. Denied → toggle reverts.
2. `chrome.scripting.registerContentScripts(...)` (persisted across sessions).
3. Inject into already-open matching tabs.
4. Ask the host to ensure components for `module.backends` (progress shown on the settings page).
5. Save `enabled: true`.

Disable: `unregisterContentScripts` → `permissions.remove` → save `enabled: false`. Components are not deleted automatically; the settings page offers "Remove unused components".

Reconcile on `runtime.onStartup` and `runtime.onInstalled`, and on `permissions.onRemoved`. A module is active only when its saved `enabled` is true **and** all its hosts are granted. Reconcile never turns a module on; it only turns off modules whose hosts are no longer granted (for example revoked in Chrome settings).

Two modules may share a host. Disabling one removes only the host permissions that no other enabled module needs.

A module with several backends picks one per call (`probe` / `startDownload` take an optional `backend`, default the first declared); the core rejects backends the module did not declare. Each content-script entry is built to `modules/<id>/<entry name>.js`.

### 5.4 Host client

- Wraps `chrome.runtime.connectNative("com.modviddl.host")`.
- Sends `hello` on connect; on protocol mismatch shows a clear "host needs update" state.
- Reconnects on disconnect; on reconnect calls `job.list` to recover progress.
- Native messaging limits: messages **from** the host are at most 1 MB, so the host trims `probe` results to the fields the UI needs.

### 5.5 UI

Settings page:

- Checklist at the top: Host (installed / version / test connection), Modules.
- Module list with toggles and per-module settings rendered from schema.
- Components: status, versions, "Check for updates", "Remove unused components".
- Download folder, max concurrent jobs, language (System / English / 繁體中文).

Popup: job list (queued, running, done, failed) with cancel, retry, open folder.

In-page (YouTube module): a Download button next to Share opens a panel with video qualities (with size estimates), audio-only (M4A, MP3) and a subtitles option.

In-page (Threads module): a Download button at the end of each video post's action row. One click downloads every video in the post; the same button then shows progress (click to cancel), and when done opens the folder. No format panel: Threads serves one progressive MP4 per video.

In-page (Instagram module): the same one-click button, placed after Share in each video post's action bar: the row of feed and post pages, or the column of the Reels viewer.

In-page (Facebook module): the same one-click button, placed after Share in each video's action bar: the row under feed posts and on video pages, or the column of the Reels viewer.

In-page (X module): a download button in each video player's control bar, after the settings button; clicking it opens a menu of the qualities that video has. GIFs have one quality, so they keep a one-click button: before Share in the action bar of a post with a single GIF, or in the top corner of the GIF otherwise.

In-page (Reddit module): on new Reddit, a small round button in the top corner of each Reddit-hosted video; on old Reddit, a download icon in the link list under the post, after share.

In-page (Hanime1 module): a download button in the player's control bar, before picture-in-picture, that opens a menu of the qualities the video offers.

### 5.6 i18n

- Strings live in `locales/*.json`, loaded by a small custom loader (not `chrome.i18n`, which cannot switch language at runtime).
- Default: `chrome.i18n.getUILanguage()`; fallback `en`.
- Manifest name/description use `_locales/en` and `_locales/zh_TW` (required by Chrome).
- Adding a language = adding one JSON file per package.

## 6. Host modes

One executable, `modviddl-host.exe`, dispatches on its arguments:

| Launched by | Arguments | Mode |
|---|---|---|
| Chrome / Edge | first argument is `chrome-extension://<id>/` (plus `--parent-window=<hwnd>` on Windows) | **host**: stdio protocol |
| User double-click | none | **install**: install, or if already installed show status with Reinstall / Uninstall |
| Apps list | `--uninstall` | **uninstall** |
| The host itself | `--job <id>` | **job runner**: runs one download, writes its state file |

### 6.1 Install

1. Copy itself to `%LOCALAPPDATA%\Programs\ModVidDL\modviddl-host.exe`.
2. Write the native messaging manifest `com.modviddl.host.json` next to it: `type: stdio`, `path` = the exe, `allowed_origins` = the fixed extension ID (embedded at build time).
3. Register it under HKCU:
   - `Software\Google\Chrome\NativeMessagingHosts\com.modviddl.host`
   - `Software\Microsoft\Edge\NativeMessagingHosts\com.modviddl.host`
4. Write an uninstall entry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\ModVidDL` (`DisplayName`, `DisplayVersion`, `InstallLocation`, `UninstallString = "<exe>" --uninstall`, `NoModify`, `NoRepair`).
5. Show "Installed, return to the browser".

Double-clicking opens a setup wizard (§6.4) instead of installing at once: a welcome page (what the host is, where it goes, no admin rights) with Install and Cancel; an update page when an older version is installed; or, when this or a newer version is installed, a status page with Reinstall and Uninstall command links. Install runs behind a progress page and ends on a finish page with a link to the installation folder; a failure page shows the error under "details" and links to the log folder.

No admin rights needed. The exe is unsigned for personal use; SmartScreen shows a warning once.

### 6.2 Upgrade

Double-clicking a newer exe upgrades in place. The installed exe may be running (Chrome connected), and Windows cannot overwrite a running exe but can rename it: rename the old exe to `.old`, copy the new one, delete `.old` on the next start. A `.old` left by an earlier upgrade can still be mapped by a host that started before it; then it can be neither removed nor replaced, so the backup takes a unique name (`modviddl-host.exe.<suffix>.old`). Every start and every upgrade removes all such copies that are no longer in use. Host self-update (later) uses the same mechanism.

### 6.3 Uninstall

Remove registry keys, manifest, `bin\` and state; then delete the exe and folder via a short-lived delayed-delete process (a running exe cannot delete itself). Downloaded videos live in the user's download folder and are never touched.

### 6.4 Dialogs

Native Win32 only, no GUI framework. The setup wizard is one `TaskDialogIndirect` window that navigates between pages (`host/internal/taskdialog`); the background work runs on a goroutine and the dialog's timer callback moves to the next page when it ends. Each page has the same fixed width so the window does not jump, and the progress page stays at least 0.8 s so it can be read. Uninstall removes the program folder only after the window closes, as the running exe may live in it. Strings come from `host/locales/*.json`, chosen by `GetUserDefaultUILanguage`, fallback English.

Task dialogs need Common Controls v6, which the exe gets from its application manifest. `build.ps1` generates the resource object (`cmd/modviddl-host/rsrc_windows_amd64.syso`, not committed) with `go-winres` from `host/winres/`: the manifest (Common Controls v6, per-monitor DPI awareness, long paths), the icon and the version resource. A plain `go build` has none of these and falls back to `MessageBoxW` dialogs.

## 7. Host internals

### 7.1 Data folder

```
%LOCALAPPDATA%\ModVidDL\
  bin\<component>\...        managed tools
  components.json            installed component versions and hashes
  jobs\<id>.json             job state
  logs\
```

### 7.2 Job queue and detached jobs

Chrome terminates the host when the port disconnects (for example when the service worker is stopped). Downloads must not die with it:

- `job.start` writes `jobs\<id>.json` and spawns `modviddl-host.exe --job <id>` as a detached process.
- The job runner starts the backend tool, parses its progress and updates the state file.
- The host process (whenever connected) watches state files and forwards progress as events.
- Concurrency limit is enforced by the host when spawning runners.
- Backends never write to the download folder directly. Each job runs in `<downloadDir>\.modviddl-tmp\<jobId>\` (hidden, same volume); on success the runner moves the files into the download folder, adding ` (1)`, ` (2)`, ... instead of overwriting; on error or cancel the work folder is deleted. (Found in M1: an audio-only job of a video already downloaded reused the video's file name, and yt-dlp deleted it as an intermediate file.)

**Must be verified in M1:** the runner survives the host being killed, including when Chrome places the host in a Windows job object (may need `CREATE_BREAKAWAY_FROM_JOB`).

### 7.3 Component manager

Components are described by data:

```json
{
  "id": "yt-dlp",
  "versionSource": { "type": "github-release", "repo": "yt-dlp/yt-dlp" },
  "asset": "yt-dlp.exe",
  "checksum": { "type": "sums-file", "asset": "SHA2-256SUMS" },
  "extract": null,
  "exe": "yt-dlp.exe"
}
```

Initial components:

- `yt-dlp`: `yt-dlp/yt-dlp` latest release, `yt-dlp.exe`, checked against `SHA2-256SUMS`.
- `ffmpeg` (with `ffprobe`): `yt-dlp/FFmpeg-Builds` rolling `latest` release, `ffmpeg-master-latest-win64-gpl-shared.zip` (~90 MB; the static build is ~200 MB), checked against `checksums.sha256`; the zip's `bin\` folder (exes + DLLs) is kept. These builds carry yt-dlp's patches.
- `deno`: `denoland/deno` latest release, `deno-x86_64-pc-windows-msvc.zip`, checked against `<asset>.sha256sum` (PowerShell `Get-FileHash` format).

A checksum file is parsed by taking the 64-hex token on the line naming the asset, or the only 64-hex token if no line names it. A component is updated when the remote checksum differs from the installed one; `version` is the release tag, or the asset date for rolling releases. Release metadata comes from the GitHub API; downloads follow redirects only to `github.com` and `*.githubusercontent.com`.

Operations: `ensure(backends)`, `status`, `update`, `prune`. Rules:

- Download URLs come only from the component descriptors compiled into the host; never from the extension.
- HTTPS only; checksum must match or the file is deleted and the operation fails.
- Files go only into `bin\`; `PATH` and existing system installs are never touched.
- The manager updates `yt-dlp` itself; `yt-dlp -U` is not used, so all updates go through checksum verification.

Approximate sizes: download ~140 MB, on disk ~300 MB (yt-dlp ~18 MB, ffmpeg+ffprobe ~150–200 MB, deno ~100 MB+). Host exe ~5–7 MB.

### 7.4 Backend interface

```go
type Env struct {
    ComponentDir func(id string) string // folder of an installed component
    DownloadDir  string
}

type Backend interface {
    ID() string
    Components() []string // component ids it needs
    Probe(ctx context.Context, env Env, url string) (protocol.ProbeResult, error)
    // Cancellation = ctx cancelled; the whole process tree must be killed
    // (tools run inside a Windows job object).
    Download(ctx context.Context, env Env, job protocol.Job, report func(Update)) (outputFile string, err error)
}
```

Backends are Go packages listed in `backends/registry.go`; the test-only `fake` backend is added by `backends/registry_fake.go` under the `fake` build tag (Go cannot load plugins at runtime on Windows, so this is build-time assembly, same as the extension). Adding a backend = new package + one line in the registry + its component descriptors. The host core does not change.

### 7.5 yt-dlp backend

- `Probe`: `yt-dlp -J --no-playlist <url>`, reduced to formats (id, resolution, codec, size estimate, audio/video), title, duration, subtitles.
- `Download`: `yt-dlp -f <format> --newline --progress-template ... -o <template> --paths <dir> --ffmpeg-location <bin> --js-runtimes deno:<path> --ignore-config <url>`; exact flags fixed in M1.
- Arguments are always passed as an argument array, never through a shell.
- Certificates: yt-dlp bundles its own CA lists (certifi for Python, another for curl_cffi, which YouTube subtitle requests use). On machines where antivirus or a proxy inspects HTTPS, those lists do not trust the inspecting root and requests fail. The host exports the Windows ROOT store to `certs\roots.pem` (refreshed daily) and passes it via `SSL_CERT_FILE` and `CURL_CA_BUNDLE`, plus `--compat-options no-certifi`.

### 7.6 Protocol

Full reference lives in `protocol/PROTOCOL.md`; every message carries `protocolVersion`.

| Request (extension → host) | Response / events |
|---|---|
| `hello` | host version, protocol version, component status |
| `components.status` | installed components and versions |
| `components.ensure { backends }` | `components.progress` events, then result |
| `components.update` | progress events, then result |
| `components.prune` | removed components |
| `probe { backend, url, playlistItem? }` | formats (trimmed to < 1 MB); `playlistItem` probes one entry of a playlist page (`--yes-playlist --playlist-items <n>`) |
| `job.start { backend, url, formatId, options }` | job id |
| `job.list` | all known jobs and their state |
| `job.cancel { id }` | result |
| `job.reveal { id }` | opens Explorer selecting the job's output file |
| `job.remove { ids? }` | removed ids (records only, never files) |
| `config.get` / `config.set` | download folder, max concurrent jobs (owned by the host) |
| — | events: `job.updated`, `components.progress` |

Safety rules: the host accepts connections only from the fixed extension origin (`allowed_origins`); output paths are restricted to the configured download folder; `job.reveal` only accepts a job id, never a path.

Both sides validate `protocol/fixtures/*.json` in their test suites (contract tests).

## 8. User flow

One-time setup:

1. Build → `extension/dist/` and `ModVidDL-Host.exe`.
2. `chrome://extensions` → Developer mode → Load unpacked → `extension/dist/`. The settings page opens with a checklist.
3. Double-click `ModVidDL-Host.exe` (accept SmartScreen once). The settings page detects the host and turns green.
4. Turn on the YouTube module → allow the permission prompt → the host downloads yt-dlp, ffmpeg and deno with progress shown → done.

Daily use:

1. On a YouTube video, click Download next to Share.
2. The panel lists formats (2–5 s to probe); pick one, optionally subtitles.
3. Progress shows in the panel and on the toolbar badge. The tab can be closed.
4. A notification appears when done; clicking it reveals the file.

Files are written by yt-dlp directly to `Downloads\ModVidDL\` (configurable) and do **not** appear in Chrome's download list; the popup is the job list.

Maintenance: rebuild + Reload for the extension; double-click a newer exe for the host; "Check for updates" for tools; uninstall the host from Windows Apps.

## 9. Testing

- Extension core: Vitest unit tests (permission reconcile, registry generation, host client reconnect, i18n loader) using a fake module.
- Host: Go tests for native messaging framing, install/uninstall against a temp registry hive/folder where possible, component manager against an `httptest` server serving fake releases (including a tampered file), job runner with the `fake` backend.
- Contract tests: both sides validate `protocol/fixtures`.
- Architecture checks: dependency-cruiser (modules → SDK only; core ↛ modules; modules ↛ each other); a deliberate cross-package import in a test fixture must fail lint; build succeeds with each module folder removed.
- Manual end-to-end checklist per milestone.
- GitHub Actions: `ci.yml` runs typecheck, lint, tests and build for the extension and gofmt, vet, tests and build for the host on Windows for every push to `main` and every pull request. `release.yml` runs on a `v*` tag: it checks that the tag matches the extension version, builds both parts and opens a draft release with `modviddl-host.exe`, `ModVidDL-extension-v<version>.zip` and `SHA256SUMS.txt`; the notes are written by hand before publishing.

## 10. Milestones

### M0 — Skeleton

- Extension skeleton with fixed `key`; settings page shell; i18n loader.
- Host exe with install / host / uninstall modes; `hello` round-trip.

Done when:

- The unpacked extension ID equals the expected ID.
- Double-clicking the exe installs it; it appears in Apps and uninstalls cleanly.
- "Test connection" on the settings page shows the host version.
- Double-clicking a newer exe while the host is connected upgrades it.

### M1 — Cores, pluggable backends, components, yt-dlp backend

Extension: generated registry (`backends` field), settings and permissions with reconcile, injector, host client with reconnect, settings checklist and component progress, popup job list, i18n switching.

Host: versioned protocol, job queue with detached job runner and state files, data-driven component manager, backend interface and registry, `fake` and `ytdlp` backends.

Done when:

- A new backend needs only a new package and one registry line; the host core is unchanged (demonstrated by `fake`).
- With no modules enabled, `bin\` is empty; enabling a module that declares `yt-dlp` installs yt-dlp, ffmpeg and deno.
- A tampered download is rejected and deleted.
- Killing the host mid-download does not stop the download; after reconnect, progress continues. Stopping the service worker has no effect on jobs.
- Both sides pass the protocol contract tests.

### M2 — YouTube module

In-page Download button (handles YouTube's in-page navigation), format panel, audio-only, subtitles option, notifications, reveal file, cancel from the panel.

Done when: a 10-minute 1080p video and an audio-only MP3 download correctly from a watch page; the module can be disabled and re-enabled without reloading tabs.

### M3 — Threads module

yt-dlp has no Threads extractor and a post page's HTML has no video data, so the module finds the video URL itself: from the data Threads embeds in the page (`video_versions`, all carousel items) or, for posts loaded later, from the `<video>` element. It passes the direct MP4 URL to yt-dlp with a `fileName` job option ("author - caption [post code]"), because yt-dlp would otherwise name the file after the URL hash. Posts are found by structure (`data-pressable-container`, the timestamp link, the action row), not by class names or localized labels. Videos inside quoted posts are skipped.

Done when: a single-video post and a carousel post download from the feed and from a post page, logged in and logged out; cancel and open folder work from the button.

### M4 — Instagram module

Instagram embeds the same `video_versions` data as Threads in the page it first loads, so the module downloads those direct MP4 URLs with a `fileName` (all carousel videos). Posts loaded later by scrolling or client-side navigation are not in that data and play from `blob:` URLs; for them the module passes the post page (`https://www.instagram.com/p/<code>/`) to yt-dlp's Instagram extractor with `bv*+ba/b`, which works for public posts while Instagram allows logged-out access. The action bar is found by structure: the innermost element with at least three items that each hold one SVG button and no image or link (which rules out comments), inside the post's `article` (feed) or beside the media (post page, Reels viewer). In the Reels viewer's column the button goes after the last item with a count (share) and copies its spacing. The post code comes from the timestamp link; the post page and the Reels viewer have none, so the code comes from the page URL when the post is in the middle of the screen, read at click time because the viewer changes the URL as the user scrolls.

Done when: a Reel and a carousel post download from a post page logged out, and a feed post (including one loaded by scrolling) and a reel in the Reels viewer download logged in; cancel and open folder work from the button.

### M5 — Facebook module

Facebook embeds the video's progressive MP4 URLs (with sound) in the page it first loads: `browser_native_hd_url` / `browser_native_sd_url` (in `videoDeliveryLegacyFields`) when logged out, and a `progressive_urls` list with HD and SD entries (in `videoDeliveryResponseFragment`) when logged in. The module downloads the best of those directly with a `fileName` of the owner's name and the video ID. Videos loaded later by scrolling (the feed, the next reels) are not in that data and play from `blob:` URLs; for them the module passes `https://www.facebook.com/watch/?v=<id>` to yt-dlp's Facebook extractor with `bv*+ba/b`, which works for public videos (it has no cookies yet). The video ID comes from the player's `data-video-id`, then from a link to the video in the post, then from the page URL when the post is in the middle of the screen; feed posts only fill in their timestamp link on hover, so the attribute is the main source. Icons are CSS sprites in `<i>` elements or SVGs with localized labels, so the action bar is found by structure: the innermost element with at least three items that each hold one or two buttons with an icon and no image, link or video. The player's own controls also form such a row; they are told apart because they sit mostly over the video, while the action bar sits beside it (a feed row can overlap the video's bottom edge by a pixel or two). In a row the button goes after the last bar item (share, before the reactions summary); in the Reels viewer's column it goes after the last item with a count (share, before more).

Done when: a video page and a reel download logged out, and a feed video and a reel in the Reels viewer download logged in; cancel and open folder work from the button.

### M6 — X module

X plays every video from `blob:` URLs, and the MP4 variants only appear in the GraphQL responses the page fetches; reading them would mean patching the page's `fetch`, so the module always passes the post to yt-dlp's Twitter extractor with a `fileName` of the author's display name (or handle) and the post ID. The live markup has no `data-testid` attributes, so posts are found by structure: each post is an `article`, and a quoted post is an `article` nested inside it, so a video belongs to its closest `article` and only that article's own elements count. The post ID comes from the first link of the form `/<user>/status/<id>` with text (the timestamp; a quoted post's cover link has none). X mounts a video player's full control bar only while the pointer is over the video, and removes it when the pointer leaves; the button goes after the bar's settings button (the only `button[data-slot="xds-menu-trigger"][aria-haspopup="menu"]` in the player, since labels are localized) whenever the bar appears, so it shows and hides with the bar. Clicking it opens a menu (`role="menu"`; arrow keys move, Escape and clicks outside close it) that lists the heights the host's `probe` reports for that video, the same variants X's own quality menu offers. The probe starts when the pointer enters the button, so the list is usually ready when the menu opens; until then the menu says it is checking, and the result is kept for the page's lifetime. When the probe fails the menu offers best, 1080p, 720p and 480p instead, with a note. A picked height downloads with `bv*[height<=<h>]+ba/b[height<=<h>]/bv*+ba/b` and a `fileName` ending in the height (`Name [id] 720p`), so different qualities do not overwrite each other; best uses `bv*+ba/b` and no suffix. The module's `quality` setting (best, 1080, 720, 480 or 360; default best) marks the highest listed height at or below it (or the lowest when all are higher) as the default and focuses it. While a download runs the button shows progress and cancels it; once done, the menu adds "Open folder" above the qualities. The menu opens upward and its height is capped at the room between the button and the top of the video. GIFs (a `tweet_video_thumb` poster or a `video.twimg.com/tweet_video/` source) have one quality and no full control bar, so a post with one GIF gets a one-click button before Share in its action bar (the `role="group"` with at least three buttons and no video), and other GIFs get an overlay button in their top corner. yt-dlp lists a post's videos and GIFs (not photos) as playlist entries in media order, followed by the videos of the post it quotes, so every job and probe passes the `playlistItem` option (`--yes-playlist --playlist-items <n>`) with the video's 1-based position among the post's own videos, which is also their order in the page. A `/video/<n>` URL is not used: with `--no-playlist` yt-dlp counts photos too and rejects GIFs. Quoted GIFs always get an overlay, since the quoted post has no action bar. Buttons stop pointer, click and key events so X does not open the post or the media viewer or toggle playback. The control bar's structure was read from a live timeline (December 2026). Content that needs signing in to X fails until cookies are supported.

Done when: a single-video post, a multi-video post and a quoted video download from the timeline and from a post page at a quality chosen from the control bar menu, and a GIF downloads with one click; cancel works from the button and open folder from the menu (from the button for GIFs).

### M7 — Reddit module

Reddit serves its own videos from v.redd.it as DASH with separate video and audio streams (some videos have no audio), and a post holds at most one video, so the module downloads with `bv*+ba/b`. yt-dlp's Reddit extractor reads the post's `.json`, which Reddit refuses without signing in ("Account authentication is required"), so the module passes the v.redd.it playlist straight to yt-dlp instead: the player's `src` as is (it may carry an access token), else the post's `content-href` or old Reddit's `data-url` turned into `https://v.redd.it/<video>/HLSPlaylist.m3u8`. Only when the page shows none (a crosspost, for example) does it fall back to `https://www.reddit.com/comments/<id>/`, which needs cookies. The job has a `fileName` of the post title (cut to 120 characters) and the post ID, or the subreddit and the ID when the title is missing; no `playlistItem` is needed. New Reddit renders each post as a `shreddit-post` whose attributes carry the permalink, the `t3_` fullname, the title and the subreddit, with the media slotted in its light DOM; a video is a `shreddit-player` or `shreddit-player-2` inside it, so ads (`shreddit-ad-post`) and players outside a post are skipped. The post's action bar lives in its shadow root, so the button is an overlay in the top corner of the player's wrapper, which gets `position: relative` when it is static. Old Reddit renders each post as a `.thing.link` with `data-fullname`, `data-permalink`, `data-subreddit` and `data-domain`; posts whose domain or URL is `v.redd.it` get a list item after share in the post's `ul.flat-list.buttons` (a list item cannot host a shadow root, so it wraps the button's host). Link posts to other sites (YouTube, Streamable and so on) are not handled yet. Buttons stop pointer and click events so Reddit does not open the post. NSFW, quarantined and private content needs signing in to Reddit and fails until cookies are supported. The markup was written from Reddit's known structure; neither automated browser could open Reddit, so the end-to-end check is manual.

Done when: a video downloads with sound from the home feed, a subreddit and a post page on both new and old Reddit; cancel and open folder work from the button.

### M8 — Hanime1 module

yt-dlp has no Hanime1 extractor and the site sits behind Cloudflare, so the module does not pass the watch page to yt-dlp. A watch page (`https://hanime1.me/watch?v=<number>`) plays one video in a `video#player` that Plyr wraps in a `.plyr` element; the video has one `source` per quality (`size="1080"`, `720`, `480`), each a progressive MP4 with sound on `vdownload.hembed.com`. Each URL carries a signed `secure` token that expires, so the module reads the sources when a download starts, keeps the HTTPS ones with their height (the `size` attribute, or the `-<height>p.mp4` in the path when `size` is missing), and passes the chosen file to yt-dlp's generic extractor with the format `b`. Clicking the button opens a menu (`role="menu"`; arrow keys move, Escape and clicks outside close it) that lists every source and downloads only the one chosen. The module's `quality` setting (best, 1080, 720, 480 or 360; default best) picks the highest source at or below it, or the lowest when every source is higher; the menu marks that one as the default and focuses it, so Enter downloads it. While a download runs the button shows progress and cancels it; once done, the menu adds "Open folder" above the qualities. The CDN answers without a referrer or cookies, so the host needs no extra headers. The job's `fileName` is the title from `#shareBtn-title` (or `og:title` without the site suffix), cut to 120 characters, the video number and the height, such as `Title [409710] 1080p`, so different qualities of one video do not overwrite each other. The button sits in Plyr's `.plyr__controls` bar before the picture-in-picture button (or full screen when that is missing), takes its size, colors and hover from Plyr's CSS custom properties, which reach into the shadow root, and opens the menu upwards; the `.plyr` wrapper clips its overflow, so the menu stays inside the player. The bar hides while the video plays, and the button with it. Until Plyr has built the bar, the button is an overlay in the top corner of the `.plyr` wrapper (or the video's parent) and moves into the bar once it appears. The overlay stops pointer, click and key events so Plyr does not toggle playback. The content script only runs on watch pages. The structure was read from a live watch page.

Done when: a watch page video downloads with sound at any quality chosen from the control bar menu; cancel works from the button and open folder from the menu.

### Later

- More platform modules (each a folder under `extension/modules/`).
- More backends: `streamlink` (live), `N_m3u8DL-RE` (complex HLS/DASH), `gallery-dl` (images), `aria2c` (accelerated direct downloads).
- Cookies for logged-in content (see §12).
- Scheduled update checks for components and the host.

## 11. Risks

| Risk | Mitigation |
|---|---|
| YouTube changes break yt-dlp | Component manager updates yt-dlp without an extension release; UI shows "yt-dlp may need updating" with an update button |
| Detached job runner killed with Chrome's job object | Runner starts with `CREATE_BREAKAWAY_FROM_JOB` (fallback without it); an integration test shows jobs survive the host being killed. Not yet checked with Chrome closed mid-download; if it fails, the job ends as `runner_lost` and can be retried |
| `probe` output exceeds the 1 MB native messaging limit | Host trims results; playlists paginated |
| SmartScreen / Edge developer-mode prompts | Accepted for personal use |
| Tool download sources change layout or checksum format | Descriptors are data; tests run against fake releases; failures are explicit |

## 12. Open questions

1. **Smaller JS runtime.** Deno is used (~110 MB on disk). QuickJS is much smaller but slower; revisit if disk size matters.
2. **Cookies for logged-in content.** Chrome's app-bound cookie encryption on Windows prevents `--cookies-from-browser`; the likely route is an optional `cookies` permission per module, passing cookies to the host for a single job.
