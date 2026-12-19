// The options every Stryker configuration shares: stryker.config.ts for the tooling, stryker.oodour-scripts.config.ts
// for the plugin's scripts, stryker.core.config.ts for the core, stryker.cli.config.ts for the command-line package,
// stryker.eslint-plugin.config.ts for the ESLint plugin, stryker.test-metrics.config.ts for the test reporters and
// stryker.tests.config.ts for the test files themselves.
//
// Each configuration runs Muir's node:test runner, which runs each test file in its own process and, per mutant, only
// the test files whose tests reach it. Stryker finds no .ts configuration by itself, so every run names its file. While
// iterating, add --incremental; finish with one run without it, as an incremental run copies older results into the
// report and misses changes to test utilities, fixtures and config.
import { availableParallelism, freemem } from 'node:os';
import { muirProteusJsMutators } from '@muirjs/proteus-js';
import { muirProteusNodeMutators } from '@muirjs/proteus-node';
import type { PartialStrykerOptions } from '@stryker-mutator/api/core';

/**
 * Adds Muir's Node.js mutators and its numeric-literal mutator to Stryker's own, for a configuration that mutates
 * production code. stryker.tests.config.ts, which mutates the tests, installs its own mutators instead.
 */
export async function installProductionMutators(): Promise<void> {
  await muirProteusNodeMutators();
  await muirProteusJsMutators({ MuirProteusJsNumericLiteral: true });
}

// The share of memory and cores one checker or test runner process takes, measured by lz-gardening with this runner
// and the TypeScript checker (0.24 to 0.29 GB), and the 4 GB that stays free for the machine's other sessions.
const gbPerUnit = 0.3;
const reservedGb = 4;

export const sharedOptions = {
  concurrency: Math.max(
    2,
    Math.min(
      availableParallelism() - 1,
      Math.floor((freemem() / 2 ** 30 - reservedGb) / gbPerUnit),
    ),
  ),
  checkers: ['typescript'],
  reporters: ['clear-text', 'progress', 'html'],
  // The change cases stay in: a test checks that their scaffolds fetch no code.
  ignorePatterns: [
    '/.oracle',
    '/plans',
    '/reports',
    '/dist',
    '/.nx',
    '/evals/*',
    '!/evals/oodour-change',
  ],
  // Every mutant is killed or carries a reasoned disable, so a survivor fails the run.
  thresholds: { high: 100, low: 100, break: 100 },
} satisfies PartialStrykerOptions;

/**
 * The node argument that makes a test file's imports of a workspace package, such as `@oodour/core`, load its source
 * rather than its build, which may be stale or missing. The test processes need it of their own, as they do not inherit
 * Stryker's.
 */
const sourceCondition = '--conditions=@oodour/source';

/**
 * The argument that points a test process's `@oodour/core` imports at the sandbox's copy of the core (see
 * stryker.sandbox-core.ts), for the packages whose tests reach the core.
 */
export const sandboxCore = '--import=./stryker.sandbox-core.ts';

export interface RunnerSetup {
  readonly testFiles: readonly string[];
  /** Node arguments for the test processes beside `sourceCondition`. */
  readonly nodeArgs?: readonly string[];
  readonly timeoutFactor?: number;
  readonly timeoutMS?: number;
}

/** The test runner options of a configuration: Muir's node:test runner with per-test coverage. */
export function runnerOptions({
  testFiles,
  nodeArgs = [],
  timeoutFactor,
  timeoutMS = 60000,
}: RunnerSetup): PartialStrykerOptions {
  return {
    testRunner: 'muir-siryn-node-test',
    appendPlugins: ['@muirjs/siryn-node-test'],
    coverageAnalysis: 'perTest',
    muirSirynNodeTest: {
      testFiles: [...testFiles],
      nodeArgs: [sourceCondition, ...nodeArgs],
    },
    ...(timeoutFactor === undefined ? {} : { timeoutFactor }),
    timeoutMS,
  };
}
