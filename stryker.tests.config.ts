// Mutation testing of the tests themselves: Muir's node:test mutators make an assertion fail, make the code that
// assert.throws or assert.rejects checks throw an unrelated error, and empty a try block whose catch asserts. A
// survivor is an assertion whose failure no test run sees. The mutated test files are the files the runner runs, so
// each mutant runs the test that holds it.
//
// The install removes Stryker's own mutators, so this configuration installs no production mutators. CI runs it on
// Windows, where the scripts' and the CLI's Windows-only tests run.
import { muirProteusNodeTestMutators } from '@muirjs/proteus-node-test';
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';
import { runnerOptions, sharedOptions } from './stryker.shared.ts';

await muirProteusNodeTestMutators();

const testFiles = [
  '*.test.ts',
  '.claude/hooks/*.test.ts',
  '.claude/mods/oracle-scrub/.node-test/*.test.ts',
  '.claude/mods/oracle-guard/.node-test/*.test.ts',
  'tools/**/*.test.ts',
  'plugins/oodour/scripts/*.test.ts',
  'packages/*/src/**/*.test.ts',
];

const config: PartialStrykerOptions = {
  ...sharedOptions,
  ...runnerOptions({
    testFiles,
    // The sandbox holds no sealed store, so the test that reads the real one is skipped. It also instruments each copy
    // of a shared script's test differently, so the test that compares the copies' text is skipped too.
    nodeArgs: [
      '--test-skip-pattern=the real store',
      '--test-skip-pattern=is the same in both',
    ],
  }),
  // The tests that read the real eval cases run here, so the sandbox keeps them.
  ignorePatterns: sharedOptions.ignorePatterns.filter(
    (pattern) => !pattern.includes('/evals'),
  ),
  // An assertion's mutants compile whenever the assertion does, so no checker runs.
  checkers: [],
  // Keeps the test files' lines where they are, for the tests that read their own positions.
  disableTypeChecks: false,
  htmlReporter: { fileName: 'reports/mutation/tests.html' },
  mutate: testFiles,
  incrementalFile: 'reports/stryker-incremental/tests.json',
};

export default config;
