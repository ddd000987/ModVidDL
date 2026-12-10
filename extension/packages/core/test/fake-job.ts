import type { Job } from '@modviddl/sdk';

export function fakeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1', backend: 'fake', url: 'https://example.com/video', format: 'best',
    options: {}, meta: { moduleId: 'example', tabId: 42, pageTitle: 'Example page' },
    state: 'queued', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
    ...overrides,
  };
}
