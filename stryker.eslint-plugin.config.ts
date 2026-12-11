// Mutation testing for eslint-plugin.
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
    testFiles: ['packages/eslint-plugin/src/**/*.test.ts'],
    // The rules' tests then load the sandbox's core, not the working tree's through node_modules.
    nodeArgs: [sandboxCore],
    // Test files that start typescript-eslint's project service start slowly, and slower still beside the checker.
    timeoutFactor: 3,
  }),
  tsconfigFile: 'packages/eslint-plugin/tsconfig.json',
  htmlReporter: { fileName: 'reports/mutation/eslint-plugin.html' },
  mutate: [
    'packages/eslint-plugin/src/**/*.ts',
    '!packages/eslint-plugin/src/**/*.test.ts',
  ],
  incrementalFile: 'reports/stryker-incremental/eslint-plugin.json',
};

export default config;
