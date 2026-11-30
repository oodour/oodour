import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  armSummary,
  benchmark,
  benchmarkMarkdown,
  stats,
  summaryMarkdown,
  writeBenchmark,
  type GradedRun,
} from './eval-benchmark.ts';
import { grading } from './eval-grade.ts';
import type { Assertion } from './eval-layout.ts';
import type { ToolCall } from './eval-transcript.ts';

const skillFired: Assertion = {
  name: 'skill-fired',
  text: 'It fired.',
  withOnly: true,
  toolUsed: { tool: 'Skill', inputMatch: null, min: 1, max: null },
};
const readSome: Assertion = {
  name: 'read',
  text: 'It read a file.',
  withOnly: false,
  toolUsed: { tool: 'Read', inputMatch: null, min: 1, max: null },
};

function call(name: string): ToolCall {
  return {
    agent: 'main',
    name,
    input: {},
    result: '',
    isError: false,
    denied: false,
  };
}

function gradedRun(
  config: string,
  runNumber: number,
  calls: readonly ToolCall[],
  model = 'opus',
): GradedRun {
  const withPlugin = config === 'with_plugin';

  return {
    evalName: `eval-demeter-chain-${model}`,
    evalId: 1,
    caseName: 'demeter-chain',
    model,
    config,
    runNumber,
    grading: grading(
      calls,
      withPlugin ? [skillFired, readSome] : [readSome],
      [],
    ),
    timing: {
      total_tokens: 100 * runNumber,
      total_duration_seconds: 10 * runNumber,
      total_cost_usd: 0.25,
      turns: 2,
    },
  };
}

const runs = [
  gradedRun('with_plugin', 1, [call('Skill'), call('Read')]),
  gradedRun('with_plugin', 2, [call('Read')]),
  gradedRun('without_plugin', 1, []),
  gradedRun('without_plugin', 2, [call('Read')]),
];

test('stats gives the mean, sample deviation, minimum and maximum, and zeros for no values', () => {
  assert.deepEqual(
    [stats([1, 2, 3]), stats([])],
    [
      { mean: 2, stddev: 1, min: 1, max: 3 },
      { mean: 0, stddev: 0, min: 0, max: 0 },
    ],
  );
});

test('benchmark gives each configuration its pass rate, time and tokens and the first minus the second as delta', () => {
  const result = benchmark(runs, {
    configs: ['with_plugin', 'without_plugin'],
    skillName: 'oodour',
    skillPath: 'plugins/oodour',
    executorModel: 'opus',
    timestamp: '2026-11-30T00:00:00Z',
  });

  assert.deepEqual(
    [
      result.metadata.evals_run,
      result.metadata.runs_per_configuration,
      result.run_summary.delta,
    ],
    [[1], 2, { pass_rate: '+0.25', time_seconds: '+0.0', tokens: '+0' }],
  );
  assert.match(
    benchmarkMarkdown(result),
    /\| Pass Rate \| 75% ± 35% \| 50% ± 71% \| \+0.25 \|/,
  );
});

test('armSummary scores a run on its graders that are not with-only and reports skill-fired apart', () => {
  const summary = armSummary(
    runs
      .filter((run) => run.config === 'with_plugin')
      .map((run) => run.grading),
  );

  assert.deepEqual(summary, {
    runs: 2,
    passed: 2,
    errored: 0,
    meanScore: 1,
    criteria: { read: 1 },
    skillFired: 0.5,
    leafRead: undefined,
  });
});

test('summaryMarkdown prints the plugin-eval summary table once per model', () => {
  const text = summaryMarkdown([
    ...runs,
    gradedRun('with_plugin', 1, [], 'sonnet'),
  ]);

  assert.deepEqual(
    [
      text.match(/^Model \w+/gm),
      text.includes(
        '| demeter-chain | with_plugin | 2 | 2 | 0 | 100% | 100% | 100% | 50% | - | - |',
      ),
      text.includes(
        '| demeter-chain | without_plugin | 2 | 1 | 0 | 50% | 50% | 0% | - | - | read 50% |',
      ),
    ],
    [['Model opus', 'Model sonnet'], true, true],
  );
});

// An iteration of demeter-chain on Opus, with a plugin arm and a no-plugin arm, holding the graded runs above.
function gradedIteration(): string {
  const iteration = mkdtempSync(join(tmpdir(), 'eval-benchmark-'));
  writeFileSync(
    join(iteration, 'iteration.json'),
    JSON.stringify({
      configs: {
        with_plugin: { plugin: 'plugins/oodour' },
        without_plugin: { plugin: null },
      },
      models: ['opus'],
      runs: 2,
      cases: ['evals/oodour/demeter-chain'],
    }),
  );
  const evalDir = join(iteration, 'eval-demeter-chain-opus');
  mkdirSync(evalDir, { recursive: true });
  writeFileSync(
    join(evalDir, 'eval_metadata.json'),
    JSON.stringify({ eval_id: 1, eval_name: 'demeter-chain' }),
  );
  runs.forEach((run) => {
    writeRunFolder(evalDir, run);
  });

  return iteration;
}

function writeRunFolder(evalDir: string, run: (typeof runs)[number]): void {
  const runDir = join(evalDir, run.config, `run-${String(run.runNumber)}`);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'grading.json'), JSON.stringify(run.grading));
  writeFileSync(join(runDir, 'timing.json'), JSON.stringify(run.timing));
}

function writtenRunCount(file: string): number {
  const written: unknown = JSON.parse(readFileSync(file, 'utf8'));

  return typeof written === 'object' &&
    written !== null &&
    'runs' in written &&
    Array.isArray(written.runs)
    ? written.runs.length
    : 0;
}

test('writeBenchmark writes benchmark.json, benchmark.md and summary.md from the graded runs of the iteration', () => {
  const iteration = gradedIteration();

  writeBenchmark(iteration, 'oodour', '2026-11-30T00:00:00Z');

  assert.deepEqual(
    [
      writtenRunCount(join(iteration, 'benchmark.json')),
      readFileSync(join(iteration, 'summary.md'), 'utf8').startsWith(
        'Model opus, judge blind Opus judge agents, cost $1.00',
      ),
      readFileSync(join(iteration, 'benchmark.md'), 'utf8').startsWith(
        '# Skill Benchmark: oodour',
      ),
    ],
    [4, true, true],
  );
});
