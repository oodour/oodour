// Mutation testing for core.
//
// The ESLint package and the test reporters test the core too, through their rules and reports, so their tests run here
// as well. Each test process loads stryker.sandbox-core.ts first, which points its `@oodour/core` imports at the
// sandbox's mutated copy instead of the real one the workspace links into node_modules.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import {
  installProductionMutators,
  runnerOptions,
  sandboxCore,
  sharedOptions,
} from './stryker.shared.ts';

await installProductionMutators();

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({
    testFiles: [
      'packages/core/src/**/*.test.ts',
      'packages/eslint-plugin/src/**/*.test.ts',
      'packages/test-metrics/src/**/*.test.ts',
    ],
    nodeArgs: [sandboxCore],
    // The ESLint package's test files that start typescript-eslint's project service start slowly.
    timeoutFactor: 3,
  }),
  tsconfigFile: 'packages/core/tsconfig.json',
  htmlReporter: { fileName: 'reports/mutation/core.html' },
  mutate: [
    'packages/core/src/**/*.ts',
    '!packages/core/src/**/*.test.ts',
    '!packages/core/src/testing/**',
  ],
  // The default puts `// @ts-nocheck` atop every file in the sandbox, the test reporters' fixtures included, which moves
  // each fixture line their end-to-end tests expect down by one.
  disableTypeChecks: 'packages/core/src/**/*.ts',
  incrementalFile: 'reports/stryker-incremental/core.json',
};

export default config;
