import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const extensionRoot = fileURLToPath(new URL('../../../', import.meta.url));

test('depcruise rejects a direct app import of a module', () => {
  const cache = resolve(extensionRoot, 'node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const workspace = mkdtempSync(resolve(cache, 'architecture-'));
  try {
    const app = resolve(workspace, 'packages/app/src');
    const module = resolve(workspace, 'modules/example');
    mkdirSync(app, { recursive: true });
    mkdirSync(module, { recursive: true });
    writeFileSync(resolve(workspace, 'package.json'), '{"type":"module"}');
    writeFileSync(resolve(module, 'content.js'), 'export const content = 1;');
    writeFileSync(resolve(app, 'index.js'), "export { content } from '../../../modules/example/content.js';");

    const cruise = resolve(extensionRoot, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs');
    const config = resolve(extensionRoot, '.dependency-cruiser.cjs');
    const result = spawnSync(process.execPath, [cruise, '--config', config, 'packages', 'modules'], {
      cwd: workspace, encoding: 'utf8', timeout: 8000,
    });
    expect(result.error).toBeUndefined();
    // dependency-cruiser exits with the number of error-level violations.
    expect(result.status).toBeGreaterThan(0);
    expect(result.stdout + result.stderr).toContain('app-does-not-import-modules');
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}, 10_000);
