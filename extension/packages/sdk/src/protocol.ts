export const PROTOCOL_VERSION = 0;
export type JsonObject = Record<string, unknown>;

export const protocolErrorCodes = [
  'bad_request', 'unknown_type', 'protocol_mismatch', 'internal', 'not_found',
  'busy', 'component_missing', 'checksum_mismatch', 'network', 'backend_failed',
] as const;
export type ProtocolErrorCode = typeof protocolErrorCodes[number];
export type ClientErrorCode = ProtocolErrorCode | 'host_not_installed' | 'host_disconnected'
  | 'invalid_response' | 'timeout';
export interface ErrorInfo { code: string; message: string }
export interface ComponentStatus { id: string; installed: boolean; version?: string; sizeBytes?: number }
export interface BackendInfo { id: string; components: string[] }
export interface Config { downloadDir: string; maxConcurrent: number }
export interface HelloResult {
  hostVersion: string;
  protocolVersion: number;
  os: 'windows';
  components: ComponentStatus[];
  backends: BackendInfo[];
}
export interface Format {
  id: string;
  ext: string;
  kind: 'av' | 'video' | 'audio';
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  abrKbps?: number;
  tbrKbps?: number;
  sizeBytes?: number;
  sizeApprox?: boolean;
}
export interface Subtitle { lang: string; name: string; auto: boolean }
/** `playlistItem` picks one entry when the page is a playlist, as it does for a job. */
export interface ProbeParams { backend: string; url: string; playlistItem?: number }
export interface ProbeResult { title: string; durationSec?: number; thumbnail?: string; formats: Format[]; subtitles: Subtitle[] }
export interface JobOptions {
  audioOnly?: 'm4a' | 'mp3'; subtitles?: string[]; embedSubtitles?: boolean; fileName?: string; playlistItem?: number
}
export interface Progress {
  phase: 'download' | 'postprocess';
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  etaSec?: number;
}
export interface Job {
  id: string;
  backend: string;
  url: string;
  format: string;
  options: JobOptions;
  meta: JsonObject;
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  title?: string;
  progress?: Progress;
  outputFile?: string;
  error?: ErrorInfo;
  createdAt: string;
  updatedAt: string;
}
export interface ComponentProgress {
  id: string;
  phase: 'download' | 'verify' | 'extract' | 'done';
  receivedBytes?: number;
  totalBytes?: number;
}

export interface JobStart { backend: string; url: string; format: string; options?: JobOptions; meta?: JsonObject }
interface ComponentsResult { components: ComponentStatus[] }
interface Update { id: string; from: string; to: string }
interface Removed { removed: string[] }

export interface HostMethods {
  hello: [undefined, HelloResult];
  'config.get': [undefined, Config];
  'config.set': [Partial<Config>, Config];
  'components.status': [undefined, ComponentsResult];
  'components.ensure': [{ backends: string[] }, ComponentsResult];
  'components.update': [{ ids?: string[] } | undefined, ComponentsResult & { updated: Update[] }];
  'components.prune': [{ keepBackends: string[] }, ComponentsResult & Removed];
  probe: [ProbeParams, ProbeResult];
  'job.start': [JobStart, { job: Job }];
  'job.list': [undefined, { jobs: Job[] }];
  'job.cancel': [{ id: string }, { job: Job }];
  'job.remove': [{ ids?: string[] } | undefined, Removed];
  'job.reveal': [{ id: string }, Record<string, never>];
}

export type HostMethod = keyof HostMethods;
export type HostArgs<K extends HostMethod> =
  undefined extends HostMethods[K][0] ? [params?: HostMethods[K][0]] : [params: HostMethods[K][0]];
export type Request = {
  [K in HostMethod]: { protocolVersion: number; id: string; type: K } &
    (undefined extends HostMethods[K][0] ? { params?: HostMethods[K][0] } : { params: HostMethods[K][0] })
}[HostMethod];

export type Response =
  | { [K in HostMethod]: { protocolVersion: number; id: string; type: K; ok: true; result: HostMethods[K][1] } }[HostMethod]
  | { protocolVersion: number; id: string; type: string; ok: false; error: ErrorInfo };

export interface HostEvents {
  'job.updated': { job: Job };
  'components.progress': ComponentProgress;
}
export type HostEvent = {
  [K in keyof HostEvents]: { protocolVersion: number; event: K; data: HostEvents[K] }
}[keyof HostEvents];

type Guard<T = unknown> = (value: unknown) => value is T;
export const isObject: Guard<JsonObject> = (value): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const string: Guard<string> = (value): value is string => typeof value === 'string';
const boolean: Guard<boolean> = (value): value is boolean => typeof value === 'boolean';
const number: Guard<number> = (value): value is number => typeof value === 'number' && Number.isFinite(value);
const integer: Guard<number> = (value): value is number => number(value) && Number.isInteger(value);
const absent: Guard<undefined> = (value): value is undefined => value === undefined;
const optional = <T>(guard: Guard<T>): Guard<T | undefined> =>
  (value): value is T | undefined => value === undefined || guard(value);
const array = <T>(guard: Guard<T>, max = Infinity): Guard<T[]> =>
  (value): value is T[] => Array.isArray(value) && value.length <= max && value.every(guard);
const oneOf = <T extends string>(...values: T[]): Guard<T> =>
  (value): value is T => string(value) && values.some(item => item === value);
const shape = <T>(fields: { [K in keyof T]-?: Guard<T[K]> }): Guard<T> =>
  (value): value is T => isObject(value) && Object.entries<Guard>(fields).every(([key, guard]) => guard(value[key]));
const strings = array(string);
const windowsPath: Guard<string> = (value): value is string =>
  string(value) && /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$))/i.test(value);
const concurrent: Guard<number> = (value): value is number => integer(value) && value >= 1 && value <= 5;
const percent: Guard<number> = (value): value is number => number(value) && value >= 0 && value <= 100;
const selector: Guard<string> = (value): value is string =>
  string(value) && value.length >= 1 && value.length <= 200 && !value.startsWith('-');
const utc: Guard<string> = (value): value is string =>
  string(value) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)
    && Number.isFinite(Date.parse(value));
const httpUrl: Guard<string> = (value): value is string => {
  if (!string(value) || !/^https?:\/\//i.test(value)) return false;
  try { return Boolean(new URL(value).hostname); } catch { return false; }
};
const metadata: Guard<JsonObject> = (value): value is JsonObject => {
  if (!isObject(value)) return false;
  try { return new TextEncoder().encode(JSON.stringify(value)).length <= 4096; } catch { return false; }
};

export const isErrorInfo = shape<ErrorInfo>({ code: string, message: string });
const component = shape<ComponentStatus>({
  id: string, installed: boolean, version: optional(string), sizeBytes: optional(integer),
});
export const isComponentStatus: Guard<ComponentStatus> = (value): value is ComponentStatus =>
  component(value) && (!value.installed || (value.version !== undefined && value.sizeBytes !== undefined));
export const isBackendInfo = shape<BackendInfo>({ id: string, components: strings });
export const isConfig = shape<Config>({ downloadDir: windowsPath, maxConcurrent: concurrent });
export const isHelloResult = shape<HelloResult>({
  hostVersion: string, protocolVersion: integer, os: oneOf('windows'),
  components: array(isComponentStatus), backends: array(isBackendInfo),
});
export const isFormat = shape<Format>({
  id: string, ext: string, kind: oneOf('av', 'video', 'audio'), height: optional(integer), fps: optional(number),
  vcodec: optional(string), acodec: optional(string), abrKbps: optional(number), tbrKbps: optional(number),
  sizeBytes: optional(integer), sizeApprox: optional(boolean),
});
export const isSubtitle = shape<Subtitle>({ lang: string, name: string, auto: boolean });
export const isProbeResult = shape<ProbeResult>({
  title: string, durationSec: optional(number), thumbnail: optional(string), formats: array(isFormat, 200),
  subtitles: array(isSubtitle),
});
export const isJobOptions = shape<JobOptions>({
  audioOnly: optional(oneOf('m4a', 'mp3')), subtitles: optional(strings), embedSubtitles: optional(boolean),
  fileName: optional(string), playlistItem: optional(integer),
});
export const isProgress = shape<Progress>({
  phase: oneOf('download', 'postprocess'), percent: optional(percent), downloadedBytes: optional(integer),
  totalBytes: optional(integer), speedBps: optional(number), etaSec: optional(number),
});
const job = shape<Job>({
  id: string, backend: string, url: httpUrl, format: selector, options: isJobOptions, meta: metadata,
  state: oneOf('queued', 'running', 'done', 'error', 'cancelled'), title: optional(string),
  progress: optional(isProgress), outputFile: optional(windowsPath), error: optional(isErrorInfo),
  createdAt: utc, updatedAt: utc,
});
export const isJob: Guard<Job> = (value): value is Job =>
  job(value) && (value.state !== 'error' || value.error !== undefined);
export const isComponentProgress = shape<ComponentProgress>({
  id: string, phase: oneOf('download', 'verify', 'extract', 'done'),
  receivedBytes: optional(integer), totalBytes: optional(integer),
});

const id = shape<{ id: string }>({ id: string });
const ids = optional(shape<{ ids?: string[] }>({ ids: optional(strings) }));
const components = array(isComponentStatus);
const componentResult = shape<ComponentsResult>({ components });
const removed = shape<Removed>({ removed: strings });
const jobResult = shape<{ job: Job }>({ job: isJob });

const params: { [K in HostMethod]: Guard<HostMethods[K][0]> } = {
  hello: absent,
  'config.get': absent,
  'config.set': shape<Partial<Config>>({ downloadDir: optional(string), maxConcurrent: optional(concurrent) }),
  'components.status': absent,
  'components.ensure': shape<{ backends: string[] }>({ backends: strings }),
  'components.update': ids,
  'components.prune': shape<{ keepBackends: string[] }>({ keepBackends: strings }),
  probe: shape<ProbeParams>({ backend: string, url: httpUrl, playlistItem: optional(integer) }),
  'job.start': shape<JobStart>({
    backend: string, url: httpUrl, format: selector, options: optional(isJobOptions), meta: optional(metadata),
  }),
  'job.list': absent,
  'job.cancel': id,
  'job.remove': ids,
  'job.reveal': id,
};
const results: { [K in HostMethod]: Guard<HostMethods[K][1]> } = {
  hello: isHelloResult,
  'config.get': isConfig,
  'config.set': isConfig,
  'components.status': componentResult,
  'components.ensure': componentResult,
  'components.update': shape<ComponentsResult & { updated: Update[] }>({
    components, updated: array(shape<Update>({ id: string, from: string, to: string })),
  }),
  'components.prune': shape<ComponentsResult & Removed>({ components, removed: strings }),
  probe: isProbeResult,
  'job.start': jobResult,
  'job.list': shape<{ jobs: Job[] }>({ jobs: array(isJob) }),
  'job.cancel': jobResult,
  'job.remove': removed,
  'job.reveal': (value): value is Record<string, never> => isObject(value) && Object.keys(value).length === 0,
};

export function isRequest(value: unknown): value is Request {
  return isObject(value) && integer(value.protocolVersion) && string(value.id) && string(value.type)
    && Object.hasOwn(params, value.type) && params[value.type as HostMethod](value.params);
}

export function isResponse(value: unknown): value is Response {
  if (!isObject(value) || 'event' in value || !integer(value.protocolVersion)
    || !string(value.id) || !string(value.type)) return false;
  if (value.ok === false) return isErrorInfo(value.error);
  return value.ok === true && Object.hasOwn(results, value.type) && results[value.type as HostMethod](value.result);
}

export function isHostEvent(value: unknown): value is HostEvent {
  if (!isObject(value) || !integer(value.protocolVersion)) return false;
  switch (value.event) {
    case 'job.updated': return jobResult(value.data);
    case 'components.progress': return isComponentProgress(value.data);
    default: return false;
  }
}
