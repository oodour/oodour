// Mutation testing for test-metrics.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import {
  installProductionMutators,
  runnerOptions,
  sharedOptions,
} from './stryker.shared.ts';

await installProductionMutators();

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({ testFiles: ['packages/test-metrics/src/**/*.test.ts'] }),
  tsconfigFile: 'packages/test-metrics/tsconfig.json',
  htmlReporter: { fileName: 'reports/mutation/test-metrics.html' },
  mutate: [
    'packages/test-metrics/src/**/*.ts',
    '!packages/test-metrics/src/**/*.test.ts',
  ],
  // The default puts `// @ts-nocheck` atop every file in the sandbox, which moves each fixture line the end-to-end
  // tests expect down by one.
  disableTypeChecks: 'packages/test-metrics/src/**/*.ts',
  incrementalFile: 'reports/stryker-incremental/test-metrics.json',
};

export default config;
