import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('the manifest key matches the protocol and derives the fixed extension ID', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.base.json', import.meta.url), 'utf8'));
  const identity = JSON.parse(readFileSync(
    new URL('../../../../protocol/extension-id.json', import.meta.url), 'utf8',
  ));

  expect(manifest.key).toBe(identity.key);
  const hex = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex');
  const id = Array.from(hex.slice(0, 32), digit => 'abcdefghijklmnop'[parseInt(digit, 16)]).join('');
  expect(id).toBe(identity.id);
  expect(manifest).not.toHaveProperty('host_permissions');
  expect(manifest.optional_host_permissions).toEqual([]);
});
