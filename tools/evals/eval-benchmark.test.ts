import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  armSummary,
  benchmark,
  benchmarkMarkdown,
  main,
  stats,
  summaryMarkdown,
  writeBenchmark,
  type BenchmarkOptions,
  type GradedRun,
  type Stats,
} from './eval-benchmark.ts';
import { grading, type GradedExpectation, type Grading } from './eval-grade.ts';
import {
  writeEvalMetadata,
  type Assertion,
  type EvalMetadata,
} from './eval-layout.ts';
import { isRecord } from './json-values.ts';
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

test('stats gives the mean, sample deviation, minimum and maximum, no deviation for one value, and zeros for none', () => {
  assert.deepEqual(
    [stats([1, 2, 3]), stats([5]), stats([])],
    [
      { mean: 2, stddev: 1, min: 1, max: 3 },
      { mean: 5, stddev: 0, min: 5, max: 5 },
      { mean: 0, stddev: 0, min: 0, max: 0 },
    ],
  );
});

function expectation(
  name: string,
  passed: boolean,
  withOnly = false,
): GradedExpectation {
  return { name, text: `${name}.`, passed, evidence: '', withOnly };
}

function gradingOf(
  expectations: readonly GradedExpectation[],
  notes: Partial<Grading['user_notes_summary']> = {},
  sessionError: string | null = null,
): Grading {
  const passed = expectations.filter((item) => item.passed).length;

  return {
    expectations,
    summary: {
      passed,
      failed: expectations.length - passed,
      total: expectations.length,
      pass_rate: passed / Math.max(expectations.length, 1),
    },
    execution_metrics: {
      tool_calls: {},
      total_tool_calls: 3,
      errors_encountered: 0,
      permission_denials: 0,
    },
    user_notes_summary: {
      uncertainties: [],
      needs_review: [],
      workarounds: [],
      ...notes,
    },
    session_error: sessionError,
  };
}

function one(value: number): Stats {
  return { mean: value, stddev: 0, min: value, max: value };
}

const options: BenchmarkOptions = {
  configs: ['with_plugin', 'without_plugin'],
  skillName: 'oodour',
  skillPath: 'plugins/oodour',
  executorModel: 'opus',
  timestamp: '2026-11-30T00:00:00Z',
};

// One run on Opus that took the given seconds and tokens.
function soloRun(
  run: Pick<GradedRun, 'evalId' | 'caseName' | 'config' | 'grading'>,
  seconds: number,
  tokens: number,
): GradedRun {
  return {
    ...run,
    evalName: `eval-${run.caseName}-opus`,
    model: 'opus',
    runNumber: 1,
    timing: {
      total_tokens: tokens,
      total_duration_seconds: seconds,
      total_cost_usd: 1,
      turns: 2,
    },
  };
}

// Two cases with one run each, the higher eval id first: the plugin arm passes half its graders and has notes.
const bCaseRun = soloRun(
  {
    evalId: 10,
    caseName: 'b-case',
    config: 'with_plugin',
    grading: gradingOf(
      [expectation('read', true), expectation('write', false)],
      { uncertainties: ['u.'], needs_review: ['n.'], workarounds: ['w.'] },
    ),
  },
  12.5,
  1500,
);
const aCaseRun = soloRun(
  {
    evalId: 2,
    caseName: 'a-case',
    config: 'without_plugin',
    grading: gradingOf([expectation('read', true)]),
  },
  20,
  1000,
);

function expectedEntry(run: GradedRun, notes: readonly string[]) {
  const { summary } = run.grading;

  return {
    eval_id: run.evalId,
    configuration: run.config,
    model: run.model,
    run_number: 1,
    result: {
      pass_rate: summary.pass_rate,
      passed: summary.passed,
      failed: summary.failed,
      total: summary.total,
      time_seconds: run.timing.total_duration_seconds,
      tokens: run.timing.total_tokens,
      tool_calls: 3,
      errors: 0,
    },
    expectations: run.grading.expectations,
    notes,
  };
}

test('benchmark lists the evals in id order, leaves the analyzer a placeholder and adds no notes of its own', () => {
  const { metadata, notes } = benchmark([bCaseRun, aCaseRun], options);

  assert.deepEqual(
    [metadata, notes],
    [
      {
        skill_name: 'oodour',
        skill_path: 'plugins/oodour',
        executor_model: 'opus',
        analyzer_model: '<model-name>',
        timestamp: '2026-11-30T00:00:00Z',
        evals_run: [2, 10],
        runs_per_configuration: 1,
      },
      [],
    ],
  );
});

test('benchmark joins each run notes and signs a negative delta', () => {
  const result = benchmark([bCaseRun, aCaseRun], options);

  assert.deepEqual(
    [result.runs, result.run_summary],
    [
      [
        expectedEntry(bCaseRun, ['u.', 'n.', 'w.']),
        expectedEntry(aCaseRun, []),
      ],
      {
        with_plugin: {
          pass_rate: one(0.5),
          time_seconds: one(12.5),
          tokens: one(1500),
        },
        without_plugin: {
          pass_rate: one(1),
          time_seconds: one(20),
          tokens: one(1000),
        },
        delta: { pass_rate: '-0.50', time_seconds: '-7.5', tokens: '+500' },
      },
    ],
  );
});

test('benchmarkMarkdown writes the header, the run count and a row per metric with each configuration titled', () => {
  assert.equal(
    benchmarkMarkdown(benchmark([bCaseRun, aCaseRun], options)),
    [
      '# Skill Benchmark: oodour',
      '',
      '**Model**: opus',
      '**Date**: 2026-11-30T00:00:00Z',
      '**Evals**: 2, 10',
      '',
      '## Summary: opus',
      '',
      '1 run each per configuration',
      '',
      '| Metric | With Plugin | Without Plugin | Delta |',
      '|--------|------------|---------------|-------|',
      '| Pass Rate | 50% ± 0% | 100% ± 0% | -0.50 |',
      '| Time | 12.5s ± 0.0s | 20.0s ± 0.0s | -7.5s |',
      '| Tokens | 1500 ± 0 | 1000 ± 0 | +500 |',
      '',
    ].join('\n'),
  );
});

test('benchmark summarises each model apart, in name order, while run_summary pools them', () => {
  const result = benchmark(
    [
      gradedRun('with_plugin', 1, [call('Read')], 'sonnet'),
      gradedRun('without_plugin', 1, [], 'sonnet'),
      ...runs,
    ],
    options,
  );

  assert.deepEqual(
    [
      Object.keys(result.run_summary_by_model),
      result.run_summary_by_model['opus']?.delta?.pass_rate,
      result.run_summary_by_model['sonnet']?.delta?.pass_rate,
      result.run_summary.delta?.pass_rate,
    ],
    [['opus', 'sonnet'], '+0.25', '+0.50', '+0.33'],
  );
  assert.match(
    benchmarkMarkdown(result),
    /## Summary: opus\n\n2 runs each per configuration\n[^#]*\+0\.25 \|[^#]*## Summary: sonnet\n\n1 run each per configuration\n[^#]*\| Pass Rate \| 50% ± 0% \| 0% ± 0% \| \+0\.50 \|/,
  );
});

test('benchmarkMarkdown refuses a run summary that holds no configuration', () => {
  assert.throws(
    () => benchmarkMarkdown({ ...benchmark(runs, options), run_summary: {} }),
    /^Error: a run summary holds at least one configuration$/,
  );
});

test('benchmark counts no runs per configuration when there are no runs', () => {
  assert.equal(benchmark([], options).metadata.runs_per_configuration, 0);
});

test('benchmark gives each configuration its pass rate, time and tokens and the first minus the second as delta', () => {
  const result = benchmark(runs, options);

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
    /\n2 runs each per configuration\n[^]*\| Pass Rate \| 75% ± 35% \| 50% ± 71% \| \+0.25 \|/,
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

test('armSummary passes a run only when it has scored expectations, all passed and none waits for the judges, and counts errored runs', () => {
  const read = expectation('read', true);

  assert.deepEqual(
    armSummary([
      gradingOf([read, expectation('leaf-read', true, true)]),
      gradingOf([read, expectation('write', false)]),
      gradingOf([read], { needs_review: ['Judge it.'] }),
      gradingOf([expectation('skill-fired', false, true)]),
      gradingOf([read], {}, 'It crashed.'),
    ]),
    {
      runs: 5,
      passed: 2,
      errored: 1,
      meanScore: 0.7,
      criteria: { read: 1, write: 0 },
      skillFired: 0,
      leafRead: 1,
    },
  );
});

test('armSummary of no runs scores zero and reports no indicators', () => {
  assert.deepEqual(armSummary([]), {
    runs: 0,
    passed: 0,
    errored: 0,
    meanScore: 0,
    criteria: {},
    skillFired: undefined,
    leafRead: undefined,
  });
});

test('summaryMarkdown prints the plugin-eval summary table once per model, in name order, a row per case in name order', () => {
  const text = summaryMarkdown([
    gradedRun('with_plugin', 1, [], 'sonnet'),
    ...runs,
    {
      ...gradedRun('with_plugin', 1, [call('Read')]),
      evalName: 'eval-a-case-opus',
      caseName: 'a-case',
    },
  ]);

  assert.deepEqual(
    [
      text.match(/^Model \w+/gm),
      text.match(/^\| (a-case|demeter-chain) \|.*$/gm)?.slice(0, 3),
    ],
    [
      ['Model opus', 'Model sonnet'],
      [
        '| a-case | with_plugin | 1 | 1 | 0 | 100% | 100% | 100% | 0% | - | - |',
        '| demeter-chain | with_plugin | 2 | 2 | 0 | 100% | 100% | 100% | 50% | - | - |',
        '| demeter-chain | without_plugin | 2 | 1 | 0 | 50% | 50% | 0% | - | - | read 50% |',
      ],
    ],
  );
});

const demeterChainMetadata: EvalMetadata = {
  eval_id: 1,
  eval_name: 'demeter-chain',
  prompt: 'Review this.',
  allowed_tools: ['Read'],
  max_turns: null,
  assertions: [],
};

// An iteration of demeter-chain on Opus, with a plugin arm and a no-plugin arm, holding the graded runs above.
function gradedIteration(
  described: Readonly<Record<string, unknown>> = {},
): string {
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
      ...described,
    }),
  );
  const evalDir = join(iteration, 'eval-demeter-chain-opus');
  writeEvalMetadata(evalDir, demeterChainMetadata);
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

function writtenMetadata(iteration: string): unknown {
  const written: unknown = JSON.parse(
    readFileSync(join(iteration, 'benchmark.json'), 'utf8'),
  );

  return isRecord(written) ? written['metadata'] : undefined;
}

test('writeBenchmark names every model and, when the first configuration has no plugin, no skill path', () => {
  const iteration = gradedIteration({
    configs: {
      without_plugin: { plugin: null },
      with_plugin: { plugin: 'plugins/oodour' },
    },
    models: ['opus', 'sonnet'],
  });

  writeBenchmark(iteration, 'oodour', '2026-11-30T00:00:00Z');

  assert.deepEqual(writtenMetadata(iteration), {
    skill_name: 'oodour',
    skill_path: '(no plugin)',
    executor_model: 'opus, sonnet',
    analyzer_model: '<model-name>',
    timestamp: '2026-11-30T00:00:00Z',
    evals_run: [1],
    runs_per_configuration: 2,
  });
});

test('writeBenchmark summarises a round with one configuration, with no delta', () => {
  const iteration = gradedIteration({
    configs: { with_plugin: { plugin: 'plugins/oodour' } },
  });

  writeBenchmark(iteration, 'oodour', '2026-11-30T00:00:00Z');
  const table = writtenTable(iteration);

  assert.deepEqual(
    [
      writtenSummaryKeys(iteration),
      table.slice(0, 3),
      table.map((line) => line.split('|').length),
    ],
    [
      ['with_plugin'],
      [
        '| Metric | With Plugin |',
        '|--------|------------|',
        '| Pass Rate | 75% ± 35% |',
      ],
      [4, 4, 4, 4, 4],
    ],
  );
});

function writtenSummaryKeys(iteration: string): string[] | undefined {
  const written: unknown = JSON.parse(
    readFileSync(join(iteration, 'benchmark.json'), 'utf8'),
  );
  const summary = isRecord(written) ? written['run_summary'] : undefined;

  return isRecord(summary) ? Object.keys(summary) : undefined;
}

// The table rows of the iteration's benchmark.md.
function writtenTable(iteration: string): string[] {
  return readFileSync(join(iteration, 'benchmark.md'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('|'));
}

// A graded iteration with one of its files replaced by the given text.
function brokenIteration(file: string, text: string): string {
  const iteration = gradedIteration();
  writeFileSync(join(iteration, 'eval-demeter-chain-opus', file), text);

  return iteration;
}

test('writeBenchmark refuses an iteration with more than two configurations, and a run whose metadata, grading or timing is broken', () => {
  const threeConfigs = gradedIteration({
    configs: {
      a: { plugin: null },
      b: { plugin: null },
      c: { plugin: null },
    },
  });
  const runFile = (file: string): string => join('with_plugin', 'run-1', file);

  (
    [
      [threeConfigs, /must name one or two configs; it names 3$/],
      [
        brokenIteration('eval_metadata.json', '{"eval_id":1}'),
        /eval_metadata\.json is not the case metadata eval-run\.ts setup writes; run setup again$/,
      ],
      [
        brokenIteration(runFile('grading.json'), '{}'),
        /run-1[/\\]grading\.json is not a grading/,
      ],
      [
        brokenIteration(runFile('timing.json'), '{}'),
        /run-1[/\\]timing\.json is not a timing/,
      ],
    ] as const
  ).forEach(([iteration, message]) => {
    assert.throws(() => {
      writeBenchmark(iteration, 'oodour', '2026-11-30T00:00:00Z');
    }, message);
  });
});

test('writeBenchmark refuses an iteration while runs wait for their judges, naming each run', () => {
  const [first] = runs;
  const unjudged = JSON.stringify({
    ...first?.grading,
    user_notes_summary: {
      ...first?.grading.user_notes_summary,
      needs_review: ['not judged: It names the smell.'],
    },
  });
  const waiting = brokenIteration(
    join('with_plugin', 'run-1', 'grading.json'),
    unjudged,
  );

  assert.throws(() => {
    writeBenchmark(waiting, 'oodour', '2026-11-30T00:00:00Z');
  }, /needs_review entries: eval-demeter-chain-opus\/with_plugin\/run-1$/);
  writeFileSync(
    join(
      waiting,
      'eval-demeter-chain-opus',
      'with_plugin',
      'run-2',
      'grading.json',
    ),
    unjudged,
  );

  assert.throws(() => {
    writeBenchmark(waiting, 'oodour', '2026-11-30T00:00:00Z');
  }, /needs_review entries: eval-demeter-chain-opus\/with_plugin\/run-1, eval-demeter-chain-opus\/with_plugin\/run-2$/);
});

test('main writes the benchmark stamped to the second, and refuses a folder without iteration.json or a missing skill name', () => {
  const iteration = gradedIteration();
  const usage =
    /^Error: usage: eval-benchmark\.ts <iteration dir with iteration\.json> <skill name>$/;

  main([iteration, 'oodour'], new Date('2026-11-30T01:02:03.456Z'));
  const metadata = writtenMetadata(iteration);

  assert.equal(
    isRecord(metadata) ? metadata['timestamp'] : undefined,
    '2026-11-30T01:02:03Z',
  );
  [
    [iteration],
    [mkdtempSync(join(tmpdir(), 'eval-benchmark-')), 'oodour'],
    [],
  ].forEach((args) => {
    assert.throws(() => {
      main(args, new Date());
    }, usage);
  });
});
