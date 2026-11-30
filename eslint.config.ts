import oodour from '@oodour/eslint-plugin';
import tseslint from 'typescript-eslint';

const typedFiles = [
  '.claude/hooks/**/*.ts',
  'tools/**/*.ts',
  '.claude/mods/*/hooks/**/*.ts',
  '.claude/mods/*/.node-test/*.ts',
  '*.test.ts',
  'stryker*.ts',
  'packages/*/src/**/*.ts',
  'plugins/*/scripts/*.ts',
];

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      '.oracle/**',
      '**/.claude-plugin/types/**',
      '.claude/worktrees/**',
      '.stryker-tmp/**',
      '**/dist/**',
      '.nx/**',
      'packages/*/tests/**',
    ],
  },
  {
    files: typedFiles,
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        { assertionStyle: 'never' },
      ],
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            {
              from: 'package',
              name: ['describe', 'it', 'suite', 'test'],
              package: 'node:test',
            },
          ],
        },
      ],
    },
  },
  // OOdour's own preset, built from packages/eslint-plugin.
  oodour.configs['recommended-type-checked'].map((config) =>
    config.rules === undefined ? config : { ...config, files: typedFiles },
  ),
  {
    // A tree walker's switch over the parser's ~170 node types picks a few and hands the rest to its default.
    files: [
      'packages/core/src/**/*.ts',
      'packages/eslint-plugin/src/rules/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
    },
  },
  {
    // The engine's generic `on` overloads expand each hook parameter to a union of every event's hook,
    // which this check walks for each call: minutes per file against 1 s for tsc. Hooks return
    // `Result | Promise<Result>`, never void, so the check cannot fire on them.
    files: ['.claude/mods/*/hooks/**/*.ts'],
    rules: {
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { arguments: false } },
      ],
    },
  },
);
