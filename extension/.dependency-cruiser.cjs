const workspace = ['^(packages|modules)/', '(^|/)node_modules/@modviddl/'];
const sdk = ['^packages/sdk/', '(^|/)node_modules/@modviddl/sdk(/|$)'];

module.exports = {
  forbidden: [
    {
      name: 'app-does-not-import-modules',
      severity: 'error',
      from: { path: '^packages/app/' },
      to: { path: ['^modules/', '(^|/)node_modules/@modviddl/module-'] },
    },
    {
      name: 'sdk-is-independent',
      severity: 'error',
      from: { path: '^packages/sdk/' },
      to: { path: workspace, pathNot: '^packages/sdk/' },
    },
    {
      name: 'core-uses-only-sdk',
      severity: 'error',
      from: { path: '^packages/core/src/' },
      to: { pathNot: ['^packages/core/', ...sdk] },
    },
    {
      name: 'core-tests-use-only-sdk-from-the-workspace',
      severity: 'error',
      from: { path: '^packages/core/test/' },
      to: { path: workspace, pathNot: ['^packages/core/', ...sdk] },
    },
    {
      name: 'modules-use-only-sdk',
      severity: 'error',
      from: { path: '^(modules/[^/]+)/', pathNot: '^modules/[^/]+/test/' },
      to: { pathNot: ['^$1/', ...sdk] },
    },
    {
      name: 'module-tests-use-only-sdk-and-vitest',
      severity: 'error',
      from: { path: '^(modules/[^/]+)/test/' },
      to: { pathNot: ['^$1/', ...sdk, '(^|/)node_modules/vitest(/|$)'] },
    },
    {
      name: 'no-module-imports',
      severity: 'error',
      from: { path: '^((?:packages|modules)/[^/]+)/' },
      to: {
        path: ['^modules/', '(^|/)node_modules/@modviddl/module-'],
        pathNot: '^$1/',
      },
    },
    {
      name: 'no-relative-cross-package-imports',
      severity: 'error',
      from: { path: '^((?:packages|modules)/[^/]+)/' },
      to: {
        pathNot: '^$1/',
        dependencyTypes: ['local'],
        dependencyTypesNot: ['aliased-workspace'],
      },
    },
    {
      name: 'dependencies-resolve',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'default'] },
  },
};
