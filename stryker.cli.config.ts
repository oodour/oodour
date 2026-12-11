// Mutation testing for the command-line package. CI runs it on Windows only, as it does the plugin's scripts the package
// started from (see stryker.oodour-scripts.config.ts): some tests run on Windows only and some disable reasons hold only
// there.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import {
  installProductionMutators,
  runnerOptions,
  sharedOptions,
} from './stryker.shared.ts';

await installProductionMutators();

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({ testFiles: ['packages/cli/src/*.test.ts'] }),
  tsconfigFile: 'packages/cli/tsconfig.json',
  htmlReporter: { fileName: 'reports/mutation/cli.html' },
  mutate: [
    'packages/cli/src/*.ts',
    '!packages/cli/src/*.test.ts',
    '!packages/cli/src/fixtures.ts',
  ],
  incrementalFile: 'reports/stryker-incremental/cli.json',
};

export default config;
