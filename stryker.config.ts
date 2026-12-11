// Mutation testing for the repository's tooling: the hooks, the mods' logic and the tools.
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import {
  installProductionMutators,
  runnerOptions,
  sharedOptions,
} from './stryker.shared.ts';

await installProductionMutators();

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({
    testFiles: [
      '*.test.ts',
      '.claude/hooks/*.test.ts',
      'tools/*.test.ts',
      'tools/nx/*.test.ts',
      'tools/evals/*.test.ts',
      '.claude/mods/oracle-scrub/.node-test/*.test.ts',
      '.claude/mods/oracle-guard/.node-test/*.test.ts',
    ],
    // The sandbox holds no sealed store and no eval cases, so the tests that read the real ones are skipped.
    nodeArgs: ['--test-skip-pattern=the real (store|eval cases)'],
    // Stryker's own default, as these tests are quick.
    timeoutMS: 5000,
  }),
  tsconfigFile: 'tsconfig.json',
  mutate: [
    '.claude/hooks/*.ts',
    '!.claude/hooks/*.test.ts',
    '.claude/mods/oracle-scrub/hooks/scrub.ts',
    '.claude/mods/oracle-guard/hooks/decide.ts',
    '.claude/mods/oracle-guard/hooks/paths.ts',
    'tools/**/*.ts',
    '!tools/**/*.test.ts',
  ],
  incrementalFile: 'reports/stryker-incremental/oodour.json',
};

export default config;
