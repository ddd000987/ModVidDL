# ModVidDL native messaging protocol

Single source of truth for messages between the extension (service worker) and `modviddl-host.exe`.
Transport: Chrome native messaging over stdio. Each message is a 32-bit little-endian length followed by UTF-8 JSON.
Messages from the host must be smaller than 1 MB; messages to the host smaller than 4 GB (Chrome limit), in practice small.

Current version: `protocolVersion = 0` (unstable until 1).

## Envelope

Every message is a JSON object with `protocolVersion`.

Request (extension → host):

| Field | Type | Notes |
|---|---|---|
| `protocolVersion` | integer | Sender's version |
| `id` | string | Chosen by the extension, unique per connection; echoed in the response |
| `type` | string | Request type, e.g. `hello` |
| `params` | object | Optional; type-specific |

Response (host → extension), exactly one per request:

| Field | Type | Notes |
|---|---|---|
| `protocolVersion` | integer | Host's version |
| `id` | string | Same as the request |
| `type` | string | Same as the request |
| `ok` | boolean | |
| `result` | object | Present when `ok` is `true` |
| `error` | object | Present when `ok` is `false`: `{ "code": string, "message": string }` |

Event (host → extension, unsolicited; from M1):

| Field | Type | Notes |
|---|---|---|
| `protocolVersion` | integer | |
| `event` | string | e.g. `job.progress` |
| `data` | object | |

A message with `event` is an event; a message with `id` is a response.

## Error codes

| Code | Meaning |
|---|---|
| `bad_request` | Malformed JSON, missing `id`/`type`, or invalid params |
| `unknown_type` | `type` is not supported by this host |
| `protocol_mismatch` | Request `protocolVersion` is not supported; the extension should tell the user to update the host or extension |
| `internal` | Unexpected host failure |

If a request cannot be parsed at all, the host replies with `id: ""` and `type: ""`.

## Requests

Requests that take long (`components.ensure`, `components.update`, `probe`) have no host-side timeout; the extension uses 15 minutes for `components.*` and 2 minutes for `probe`, 10 seconds for everything else.

### `hello`

Sent by the extension right after connecting.

Params: none.

Result:

| Field | Type | Notes |
|---|---|---|
| `hostVersion` | string | Semver of the host exe, e.g. `0.1.0` |
| `protocolVersion` | integer | Highest protocol version the host speaks |
| `os` | string | `windows` |
| `components` | ComponentStatus[] | Every known component, installed or not |
| `backends` | BackendInfo[] | Backends compiled into this host |

`BackendInfo`: `{ "id": string, "components": string[] }`.

`ComponentStatus`:

| Field | Type | Notes |
|---|---|---|
| `id` | string | `yt-dlp`, `ffmpeg`, `deno` |
| `installed` | boolean | |
| `version` | string | Present when installed |
| `sizeBytes` | integer | Disk usage when installed |

### `config.get` / `config.set`

The host owns settings that affect where files are written, so the download folder cannot be chosen per request.

`config.get` params: none. `config.set` params: any subset of the fields below. Both return the full config.

| Field | Type | Notes |
|---|---|---|
| `downloadDir` | string | Absolute path. Default: the user's Downloads folder + `\ModVidDL`. `config.set` rejects relative paths and paths that cannot be created (`bad_request`) |
| `maxConcurrent` | integer | 1–5, default 2 |

### `components.status`

Result: `{ "components": ComponentStatus[] }`.

### `components.ensure`

Params: `{ "backends": string[] }`. Installs every component the listed backends need that is not installed yet. Unknown backend → `bad_request`.

Emits `components.progress` events while working. Result: `{ "components": ComponentStatus[] }`.

### `components.update`

Params: `{ "ids"?: string[] }` (default: all installed). Checks each component's source and replaces it when the remote checksum differs from the installed one.

Emits `components.progress`. Result: `{ "updated": [{ "id", "from", "to" }], "components": ComponentStatus[] }`.

### `components.prune`

Params: `{ "keepBackends": string[] }`. Removes installed components not needed by any listed backend. Fails with `busy` while a job is running.

Result: `{ "removed": string[], "components": ComponentStatus[] }`.

### `probe`

Params: `{ "backend": string, "url": string }`. `url` must be `http` or `https`.

Result (`ProbeResult`, always trimmed below 1 MB):

| Field | Type | Notes |
|---|---|---|
| `title` | string | |
| `durationSec` | number | Optional |
| `thumbnail` | string | Optional URL |
| `formats` | Format[] | At most 200 entries |
| `subtitles` | `{ "lang", "name", "auto" }[]` | `auto` = automatic captions |

`Format`:

| Field | Type | Notes |
|---|---|---|
| `id` | string | Backend format id |
| `ext` | string | |
| `kind` | string | `av` (video+audio), `video`, `audio` |
| `height` | integer | Optional |
| `fps` | number | Optional |
| `vcodec` / `acodec` | string | Optional |
| `abrKbps` / `tbrKbps` | number | Optional |
| `sizeBytes` | integer | Optional |
| `sizeApprox` | boolean | `true` when `sizeBytes` is an estimate |

### `job.start`

Params:

| Field | Type | Notes |
|---|---|---|
| `backend` | string | |
| `url` | string | `http` or `https` |
| `format` | string | Backend format selector, 1–200 chars, must not start with `-`; e.g. `137+140` or `bv*[height<=1080]+ba/b` |
| `options` | JobOptions | Optional |
| `meta` | object | Optional, opaque to the host, at most 4 KB when serialized; returned in every `Job` (the extension stores module id, tab id, page title) |

`JobOptions` accepts the following optional fields.

| Field | Type | Notes |
|---|---|---|
| `audioOnly` | `"m4a"` or `"mp3"` | |
| `subtitles` | string[] | Language codes |
| `embedSubtitles` | boolean | |
| `fileName` | string | Download base name without the extension. Must contain 1 to 300 Unicode code points and no NUL. |
| `playlistItem` | integer | 1-based entry to download when the URL is a playlist, such as a post with several videos. From 1 to 1000. |

When `fileName` is supplied, yt-dlp uses the sanitized base name and appends the output extension.
The host limits the sanitized name to 150 UTF-8 bytes and uses the default output template if sanitization leaves an empty name.
Once the backend reports a title, the job uses the original `fileName` as its title.
When `playlistItem` is supplied, yt-dlp downloads only that entry of the playlist (`--yes-playlist --playlist-items`).

Result: `{ "job": Job }`. The job starts queued; the host starts it as soon as fewer than `maxConcurrent` jobs are running.

### `job.list`

Result: `{ "jobs": Job[] }`, newest first.

### `job.cancel`

Params: `{ "id": string }`. Queued or running job → `cancelled`. Finished jobs → `bad_request`. Result: `{ "job": Job }`.

### `job.remove`

Params: `{ "ids"?: string[] }` (default: every job that is `done`, `error` or `cancelled`). Deletes job records only; downloaded files are never deleted. Running or queued ids → `busy`. Result: `{ "removed": string[] }`.

### `job.reveal`

Params: `{ "id": string }`. Opens Explorer with the job's output file selected. Only `done` jobs; never accepts a path. Result: `{}`.

### `Job`

| Field | Type | Notes |
|---|---|---|
| `id` | string | Host-generated |
| `backend`, `url`, `format` | string | As requested |
| `options` | JobOptions | |
| `meta` | object | As requested, or `{}` |
| `state` | string | `queued`, `running`, `done`, `error`, `cancelled` |
| `title` | string | Optional, known once the backend reports it |
| `progress` | Progress | Optional |
| `outputFile` | string | Optional; absolute path, set when `done` |
| `error` | ErrorInfo | Set when `error` |
| `createdAt`, `updatedAt` | string | RFC 3339 UTC |

`Progress`: `{ "phase": "download" | "postprocess", "percent"?: number (0–100), "downloadedBytes"?: integer, "totalBytes"?: integer, "speedBps"?: number, "etaSec"?: number }`.

## Events

| Event | Data | Notes |
|---|---|---|
| `job.updated` | `{ "job": Job }` | On every state change, and on progress at most 4 times a second per job |
| `components.progress` | `{ "id": string, "phase": "download" \| "verify" \| "extract" \| "done", "receivedBytes"?: integer, "totalBytes"?: integer }` | At most 4 times a second per component |

Events are sent only while the extension is connected. After reconnecting, the extension calls `job.list` to catch up.

## Error codes (additional)

| Code | Meaning |
|---|---|
| `not_found` | Unknown job id |
| `busy` | Operation not allowed while jobs are running/queued |
| `component_missing` | A backend's components are not installed; call `components.ensure` |
| `checksum_mismatch` | A downloaded component did not match its published checksum; the file was deleted |
| `network` | Download or API request failed |
| `backend_failed` | The backend tool failed; `message` holds its last error line |

## Fixtures

`fixtures/*.json` hold example messages. Both the host (Go tests) and the extension (Vitest) must parse every fixture and check it against their own types. File naming: `<type>.<request|response|event>[.<variant>].json`.
