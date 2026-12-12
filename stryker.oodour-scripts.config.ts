// CI runs this configuration on Windows only. Three of the scripts' tests run on Windows only (folder names that ignore
// case, and an include name Git for Windows decodes) and two off Windows only (links and FIFOs), and some disable
// reasons hold only on Windows (a platform constant is true where the mutants run), so the scripts reach their score
// there. A run on Linux or macOS shows survivors.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import {
  installProductionMutators,
  runnerOptions,
  sharedOptions,
} from './stryker.shared.ts';

await installProductionMutators();

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({ testFiles: ['plugins/oodour/scripts/*.test.ts'] }),
  tsconfigFile: 'plugins/oodour/scripts/tsconfig.json',
  htmlReporter: { fileName: 'reports/mutation/oodour-scripts.html' },
  mutate: [
    'plugins/oodour/scripts/*.ts',
    '!plugins/oodour/scripts/*.test.ts',
    '!plugins/oodour/scripts/fixtures.ts',
  ],
  incrementalFile: 'reports/stryker-incremental/oodour-scripts.json',
};

export default config;
