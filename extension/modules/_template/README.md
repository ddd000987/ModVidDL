# Module template

Copy `_template` to a new folder under `extension/modules/`. Change the package name in `package.json` and the module ID in `module.json` to match the new module. Keep `@modviddl/sdk` as its only dependency.

Update the translated name in each locale file. Declare the module's host patterns, content scripts, backends, and settings in `module.json` as needed. Implement the content script in `src/content.ts` and add the new package to the project references in `extension/tsconfig.json`.

Pass `{ backend }` as the second argument to `probe` or the fourth argument to `startDownload` to select a declared backend. The service worker defaults to the first backend and rejects undeclared backends.

Each source in a content-script entry is built as an IIFE at `modules/<id>/<source-basename>.js`. Source basenames must be unique within the module.

A module is active when its stored toggle is on and all its host permissions are granted. Disabling a module retains grants needed by other enabled modules. Reconciliation turns a module off when any required grant is revoked. Enable it from Settings to turn it back on.

The SDK's `t` resolves a localized string through the service worker. Await it before rendering.
