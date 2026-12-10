import { cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, resolve } from 'node:path';
import { build } from 'vite';
import { generateRegistry } from './gen-registry.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(root, '../../dist');
const { hosts, entries } = await generateRegistry();

await build({
  configFile: false,
  root,
  base: './',
  build: {
    target: 'chrome116',
    outDir,
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: {
        background: resolve(root, 'src/background.ts'),
        options: resolve(root, 'options.html'),
        popup: resolve(root, 'popup.html'),
      },
      output: {
        entryFileNames: ({ name }) => name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});

for (const { source, output } of entries) {
  await build({
    configFile: false,
    root,
    build: {
      target: 'chrome116',
      outDir: resolve(outDir, dirname(output)),
      emptyOutDir: false,
      lib: { entry: source, name: 'ModVidDLContent', formats: ['iife'], fileName: () => basename(output) },
    },
  });
}

const manifest = JSON.parse(await readFile(resolve(root, 'manifest.base.json'), 'utf8'));
const { version } = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
await Promise.all([
  writeFile(resolve(outDir, 'manifest.json'), JSON.stringify({ ...manifest, version, optional_host_permissions: hosts }, null, 2) + '\n'),
  cp(resolve(root, '_locales'), resolve(outDir, '_locales'), { recursive: true }),
  cp(resolve(root, 'notification.png'), resolve(outDir, 'notification.png')),
]);
