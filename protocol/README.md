# protocol/

- `PROTOCOL.md`: message reference.
- `fixtures/`: example messages used by contract tests on both sides.
- `extension-id.json`: the extension's public key (`key`, base64 DER SPKI) and the resulting extension ID (`id`). The manifest uses `key`; the host uses `id` for `allowed_origins`. Both sides have a test that checks they match this file. The private key is not kept: an unpacked extension needs only the public key.
