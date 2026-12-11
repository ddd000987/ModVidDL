import { ExtensionError, sendExtensionMessage } from './messages.js';
import type { BackendSelection, ExtensionMethod, ExtensionMethods, ExtensionRequest, ExtensionRuntime, Substitutions } from './messages.js';
import { enabledKey } from './module.js';
import { isJob, isObject } from './protocol.js';
import type { ErrorInfo, Job, JobOptions } from './protocol.js';

export interface ModuleCallOptions {
  onError?(error: ErrorInfo): void;
}

interface StorageChanges {
  addListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
  removeListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
}

interface ModuleRuntime extends ExtensionRuntime {
  onMessage: {
    addListener(listener: (message: unknown) => void): void;
    removeListener(listener: (message: unknown) => void): void;
  };
}
export function createModuleApi(moduleId: string, runtime: ModuleRuntime = chrome.runtime) {
  async function report(error: unknown): Promise<void> {
    try {
      await runtime.sendMessage({
        kind: 'module.error', data: { moduleId, message: error instanceof Error ? error.message : String(error) },
      });
    } catch {
      // The extension may have been reloaded while this tab was open.
    }
  }

  async function call<K extends ExtensionMethod>(
    message: ExtensionRequest<K> & { kind: K },
    options?: ModuleCallOptions,
  ): Promise<ExtensionMethods[K][1] | undefined> {
    try { return await sendExtensionMessage(runtime, message); }
    catch (error) {
      void report(error);
      try {
        options?.onError?.({
          code: error instanceof ExtensionError ? error.code : 'internal',
          message: error instanceof Error ? error.message : String(error),
        });
      } catch (callbackError) { void report(callbackError); }
    }
  }

  return {
    /** `playlistItem` picks one entry when the page is a playlist, as the job option does. */
    probe(url: string, selection?: BackendSelection & ModuleCallOptions & { playlistItem?: number }) {
      return call({ kind: 'module.probe', data: { moduleId, url, backend: selection?.backend,
        playlistItem: selection?.playlistItem } }, selection);
    },
    startDownload(url: string, format: string, options?: JobOptions, selection?: BackendSelection & ModuleCallOptions) {
      return call({ kind: 'module.download', data: { moduleId, url, format, options, backend: selection?.backend } }, selection);
    },
    reveal(id: string, options?: ModuleCallOptions) {
      return call({ kind: 'module.reveal', data: { moduleId, id } }, options);
    },
    /** Cancels a queued or running job that this module started from this tab. */
    cancel(id: string, options?: ModuleCallOptions) {
      return call({ kind: 'module.cancel', data: { moduleId, id } }, options);
    },
    openSettings(options?: ModuleCallOptions) {
      return call({ kind: 'module.openSettings', data: { moduleId } }, options);
    },
    getTranslations() {
      return call({ kind: 'module.translations', data: { moduleId } });
    },
    async getSettings() {
      return await call({ kind: 'module.settings', data: { moduleId } }) ?? {};
    },
    async t(key: string, params?: Substitutions) {
      return await call({ kind: 'module.translate', data: { moduleId, key, params } }) ?? key;
    },
    onDisabled(callback: () => void | Promise<void>, storage?: StorageChanges) {
      const key = enabledKey(moduleId);
      const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
        if (area === 'local' && changes[key]?.newValue === false) {
          void Promise.resolve().then(callback).catch(report);
        }
      };
      try {
        const changes = storage ?? chrome.storage.onChanged;
        changes.addListener(listener);
        return () => {
          try { changes.removeListener(listener); }
          catch (error) { void report(error); }
        };
      } catch (error) {
        void report(error);
        return () => {};
      }
    },
    onJobUpdate(callback: (job: Job) => void | Promise<void>) {
      const listener = (message: unknown) => {
        if (!isObject(message) || message.kind !== 'module.jobUpdated'
          || !isJob(message.job) || message.job.meta.moduleId !== moduleId) return;
        const job = message.job;
        void Promise.resolve().then(() => callback(job)).catch(report);
      };
      try { runtime.onMessage.addListener(listener); }
      catch (error) { void report(error); }
      return () => {
        try { runtime.onMessage.removeListener(listener); }
        catch (error) { void report(error); }
      };
    },
  };
}
