import type { ModuleSettings, SettingValue } from './module.js';
import type { ComponentProgress, ErrorInfo, HostMethods, Job, JobOptions } from './protocol.js';

export type Substitutions = Record<string, string | number>;
export interface BackendSelection { backend?: string }
export interface ModuleTranslations { language: string; messages: Record<string, string> }

export interface ExtensionMethods {
  'host.hello': [undefined, HostMethods['hello'][1]];
  'config.get': [undefined, HostMethods['config.get'][1]];
  'config.set': [HostMethods['config.set'][0], HostMethods['config.set'][1]];
  'components.status': [undefined, HostMethods['components.status'][1]];
  'components.update': [undefined, HostMethods['components.update'][1]];
  'components.prune': [undefined, HostMethods['components.prune'][1]];
  'jobs.list': [undefined, Job[]];
  'jobs.cancel': [{ id: string }, Job];
  'jobs.retry': [{ id: string }, Job];
  'jobs.reveal': [{ id: string }, HostMethods['job.reveal'][1]];
  'jobs.clear': [undefined, HostMethods['job.remove'][1]];
  'modules.list': [undefined, Record<string, { enabled: boolean; settings: ModuleSettings }>];
  'module.enable': [{ moduleId: string }, undefined];
  'module.disable': [{ moduleId: string }, undefined];
  'module.setting': [{ moduleId: string; key: string; value: SettingValue }, undefined];
  'module.settings': [{ moduleId: string }, ModuleSettings];
  'module.probe': [BackendSelection & { moduleId: string; url: string; playlistItem?: number }, HostMethods['probe'][1]];
  'module.download': [BackendSelection & { moduleId: string; url: string; format: string; options?: JobOptions }, Job];
  'module.reveal': [{ moduleId: string; id: string }, HostMethods['job.reveal'][1]];
  'module.cancel': [{ moduleId: string; id: string }, Job];
  'module.openSettings': [{ moduleId: string }, undefined];
  'module.translate': [{ moduleId: string; key: string; params?: Substitutions }, string];
  'module.translations': [{ moduleId: string }, ModuleTranslations];
  'module.error': [{ moduleId: string; message: string }, undefined];
}
export type ExtensionMethod = keyof ExtensionMethods;
export type ExtensionRequest<K extends ExtensionMethod = ExtensionMethod> = {
  [P in K]: { kind: P } & (ExtensionMethods[P][0] extends undefined
    ? { data?: undefined } : { data: ExtensionMethods[P][0] })
}[K];
export type ExtensionReply<T> = { ok: true; result: T } | { ok: false; error: ErrorInfo };
export type ExtensionEvent =
  | { kind: 'jobs.changed'; jobs: Job[] }
  | { kind: 'module.jobUpdated'; job: Job }
  | { kind: 'components.progress'; progress: ComponentProgress };

export interface ExtensionRuntime {
  sendMessage(message: { kind: ExtensionMethod; data?: unknown }): Promise<unknown>;
}
export class ExtensionError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
export async function sendExtensionMessage<K extends ExtensionMethod>(
  runtime: ExtensionRuntime, message: ExtensionRequest<K> & { kind: K },
): Promise<ExtensionMethods[K][1]> {
  const reply = await runtime.sendMessage(message) as ExtensionReply<ExtensionMethods[K][1]> | undefined;
  if (!reply) throw new ExtensionError('internal', 'No service worker reply.');
  if (!reply.ok) throw new ExtensionError(reply.error.code, reply.error.message);
  return reply.result;
}
