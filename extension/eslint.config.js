import tseslint from 'typescript-eslint';

const relativeWorkspaceImports = ['../../packages/*', '../../modules/*', '**/../packages/**', '**/../modules/**'];

export default [
  { ignores: ['dist/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: relativeWorkspaceImports,
          message: 'Import workspace packages by their declared package names.',
        }],
      }],
    },
  },
  {
    files: ['packages/app/**/*.{js,mjs,ts}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['@modviddl/module-*', ...relativeWorkspaceImports],
          message: 'The app may import the SDK and core by package name. Modules are discovered at build time.',
        }],
      }],
    },
  },
];
