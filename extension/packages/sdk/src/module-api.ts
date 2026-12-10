import { sendExtensionMessage } from './messages.js';
import type { BackendSelection, ExtensionMethod, ExtensionMethods, ExtensionRequest, ExtensionRuntime, Substitutions } from './messages.js';
import { isJob, isObject } from './protocol.js';
import type { Job, JobOptions } from './protocol.js';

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
  ): Promise<ExtensionMethods[K][1] | undefined> {
    try { return await sendExtensionMessage(runtime, message); }
    catch (error) { void report(error); }
  }

  return {
    probe(url: string, selection?: BackendSelection) {
      return call({ kind: 'module.probe', data: { moduleId, url, backend: selection?.backend } });
    },
    startDownload(url: string, format: string, options?: JobOptions, selection?: BackendSelection) {
      return call({ kind: 'module.download', data: { moduleId, url, format, options, backend: selection?.backend } });
    },
    async getSettings() {
      return await call({ kind: 'module.settings', data: { moduleId } }) ?? {};
    },
    async t(key: string, params?: Substitutions) {
      return await call({ kind: 'module.translate', data: { moduleId, key, params } }) ?? key;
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
