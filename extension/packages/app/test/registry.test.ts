import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { collectRegistry } from '../scripts/gen-registry.ts';
import { isModuleManifest } from '../scripts/validate-module.ts';

const fixtureRoot = fileURLToPath(new URL('./fixtures/modules/', import.meta.url));
const fixture = (name: string) => resolve(fixtureRoot, name);
const manifest = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(fixture(name + '/module.json'), 'utf8'));

test('discovers modules and produces the union, script paths, and prefixed locale keys', async () => {
  const result = await collectRegistry(fixture('valid'));
  expect(Object.keys(result.registry)).toEqual(['alpha', 'beta']);
  expect(result.hosts).toEqual(['https://*.example.com/*', 'https://beta.example.org/*']);
  expect(result.registry.alpha).toEqual({
    nameKey: 'name', hosts: ['https://*.example.com/*'], backends: ['fake', 'other'],
    contentScripts: [
      {
        matches: ['https://*.example.com/*'], js: ['modules/alpha/content.js', 'modules/alpha/player.js'],
        runAt: 'document_end',
      },
      { matches: ['https://*.example.com/*'], js: ['modules/alpha/early.js'], runAt: 'document_start' },
    ],
    settings: [
      { key: 'captions', type: 'boolean', default: false, labelKey: 'captions' },
      { key: 'quality', type: 'select', default: 'best', labelKey: 'quality', options: [{ value: 'best', labelKey: 'best' }] },
      { key: 'suffix', type: 'string', default: '', labelKey: 'suffix' },
    ],
  });
  expect(result.entries.map(entry => [basename(entry.source), entry.output])).toEqual([
    ['content.ts', 'modules/alpha/content.js'], ['player.ts', 'modules/alpha/player.js'],
    ['early.ts', 'modules/alpha/early.js'],
  ]);
  expect(result.locales.en).toMatchObject({ 'alpha.name': 'Alpha', 'beta.name': 'Beta', 'options.title': 'ModVidDL Settings' });
  expect(result.locales.zh_TW).toMatchObject({ 'alpha.captions': '字幕', 'alpha.quality': '畫質' });
  expect(result.locales.en).not.toHaveProperty('name');
  expect(Object.keys(result.locales.zh_TW).sort()).toEqual(Object.keys(result.locales.en).sort());
});

test.each([
  ['wrong-version', 'Module wrong: apiVersion must be 0'],
  ['bad-schema', 'Module bad: module.json does not match module.schema.json'],
  ['duplicate', 'Module duplicates: Duplicate script output modules/duplicates/content.js'],
])('names modules with %s failures', async (name, message) => {
  await expect(collectRegistry(fixture(name))).rejects.toThrow(message);
});

test('accepts a workspace with zero modules and skips the malformed template', async () => {
  const result = await collectRegistry(fixture('zero'));
  expect(result.registry).toEqual({});
  expect(result.hosts).toEqual([]);
  expect(result.entries).toEqual([]);
  expect(result.locales.en['alpha.name']).toBeUndefined();
});

test('the hand-written validator agrees with the SDK schema on every module fixture', async () => {
  const require = createRequire(import.meta.url);
  // ESLint already includes Ajv. Only this test invokes a schema validator.
  const eslintRequire = createRequire(require.resolve('eslint'));
  const Ajv = eslintRequire('ajv') as new () => { compile(schema: unknown): (data: unknown) => boolean };
  const schema: unknown = JSON.parse(await readFile(new URL('../../sdk/module.schema.json', import.meta.url), 'utf8'));
  const matchesSchema = new Ajv().compile(schema);
  const cases = [
    ['valid/alpha', true], ['valid/beta', true], ['valid/_template', false], ['zero/_template', false],
    ['wrong-version/wrong', false], ['bad-schema/bad', false], ['duplicate/duplicates', true],
  ] as const;
  for (const [name, expected] of cases) {
    const data = await manifest(name);
    expect(matchesSchema(data), name).toBe(expected);
    expect(isModuleManifest(data), name).toBe(expected);
  }
});
