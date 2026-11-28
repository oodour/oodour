// Mutation testing for the command-line package. CI runs it on Windows only, as it does the plugin's scripts the package
// started from (see stryker.oodour-scripts.config.ts): some tests run on Windows only and some disable reasons hold only
// there.
//
// With LZ_NODE_TEST_RUNNER set to the runner's source entry in an lz-node-test checkout at a pinned commit, Stryker runs
// lz-node-test's node:test runner, which runs per mutant only the test files whose tests reach it, and adds that
// checkout's Node.js mutators and numeric-literal mutator to Stryker's own:
//   LZ_NODE_TEST_RUNNER=<checkout>/packages/stryker-node-test-runner/src/index.ts \
//     node --conditions=@oodour/source --conditions=@layzee/source node_modules/@stryker-mutator/core/bin/stryker.js run \
//     stryker.cli.config.ts
// Unset, it falls back to Stryker's command runner, which runs the whole suite for every mutant.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import { runnerOptions, sharedOptions } from './stryker.shared.ts';

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...(await runnerOptions({
    testFiles: ['packages/cli/src/*.test.ts'],
    commandTimeoutMS: 60000,
  })),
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
