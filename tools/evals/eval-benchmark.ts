// benchmark.json and benchmark.md for a hybrid eval iteration, in the schema of skill-creator's
// aggregate_benchmark.py, and summary.md in the table `tools/eval-summary.ts` prints for a `claude plugin eval` round,
// one per model, so the two kinds of round read alike. Repository-only; nothing here ships with the plugin.
//
//   node tools/evals/eval-benchmark.ts <iteration dir> <skill name>
import { existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  formatReport,
  type ArmSummary,
  type CaseSummary,
} from '../eval-summary.ts';
import {
  parseGrading,
  parseTiming,
  type GradedExpectation,
  type Grading,
  type Timing,
} from './eval-grade.ts';
import {
  evalFolderOf,
  gradedRuns,
  isRecord,
  readIteration,
  readJson,
} from './eval-layout.ts';

export interface Stats {
  readonly mean: number;
  readonly stddev: number;
  readonly min: number;
  readonly max: number;
}

interface ConfigSummary {
  readonly pass_rate: Stats;
  readonly time_seconds: Stats;
  readonly tokens: Stats;
}

export interface GradedRun {
  // The eval folder's name: each model's runs of one case have a folder of their own and share its eval id.
  readonly evalName: string;
  readonly evalId: number;
  readonly caseName: string;
  readonly model: string;
  readonly config: string;
  readonly runNumber: number;
  readonly grading: Grading;
  readonly timing: Timing;
}

export interface BenchmarkOptions {
  readonly configs: readonly [string, string];
  readonly skillName: string;
  readonly skillPath: string;
  readonly executorModel: string;
  readonly timestamp: string;
}

function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

function runEntry({ evalId, config, runNumber, grading, timing }: GradedRun) {
  const {
    summary,
    execution_metrics: metrics,
    user_notes_summary: notes,
  } = grading;

  return {
    eval_id: evalId,
    configuration: config,
    run_number: runNumber,
    result: {
      pass_rate: summary.pass_rate,
      passed: summary.passed,
      failed: summary.failed,
      total: summary.total,
      time_seconds: timing.total_duration_seconds,
      tokens: timing.total_tokens,
      tool_calls: metrics.total_tool_calls,
      errors: metrics.errors_encountered,
    },
    expectations: grading.expectations,
    notes: [
      ...notes.uncertainties,
      ...notes.needs_review,
      ...notes.workarounds,
    ],
  };
}

function configSummary(
  entries: readonly ReturnType<typeof runEntry>[],
  config: string,
): ConfigSummary {
  const own = entries
    .filter((entry) => entry.configuration === config)
    .map((entry) => entry.result);

  return {
    pass_rate: stats(own.map((result) => result.pass_rate)),
    time_seconds: stats(own.map((result) => result.time_seconds)),
    tokens: stats(own.map((result) => result.tokens)),
  };
}

// The delta is the first configuration's means minus the second's, in the order `configs` names them.
export function benchmark(
  runs: readonly GradedRun[],
  options: BenchmarkOptions,
) {
  const entries = runs.map(runEntry);
  const perConfig = Object.fromEntries(
    options.configs.map(
      (config) => [config, configSummary(entries, config)] as const,
    ),
  );
  const [primary, baseline] = options.configs.map((config) =>
    configSummary(entries, config),
  );
  const counts = runs.reduce<ReadonlyMap<string, number>>((found, run) => {
    const key = `${run.evalName}\0${run.config}`;

    return new Map([...found, [key, (found.get(key) ?? 0) + 1]]);
  }, new Map());

  return {
    metadata: {
      skill_name: options.skillName,
      skill_path: options.skillPath,
      executor_model: options.executorModel,
      analyzer_model: '<model-name>',
      timestamp: options.timestamp,
      evals_run: [...new Set(runs.map((run) => run.evalId))].sort(
        (left, right) => left - right,
      ),
      runs_per_configuration: Math.max(0, ...counts.values()),
    },
    runs: entries,
    run_summary: {
      ...perConfig,
      delta: {
        pass_rate: signed(
          (primary?.pass_rate.mean ?? 0) - (baseline?.pass_rate.mean ?? 0),
          2,
        ),
        time_seconds: signed(
          (primary?.time_seconds.mean ?? 0) -
            (baseline?.time_seconds.mean ?? 0),
          1,
        ),
        tokens: signed(
          (primary?.tokens.mean ?? 0) - (baseline?.tokens.mean ?? 0),
          0,
        ),
      },
    },
    notes: [],
  };
}

// The with-only graders `claude plugin eval` reports in columns of their own; like it, the summary scores a run on
// the graders that are not with-only, and lists every grader below 100% among the criteria.
const indicatorNames: readonly string[] = ['skill-fired', 'leaf-read'];

function scored(
  expectations: readonly GradedExpectation[],
): GradedExpectation[] {
  return expectations.filter(({ withOnly }) => !withOnly);
}

// A run passes in full when it has scored expectations, every one passed, and none waits for the judges.
function fullyPassed(grading: Grading): boolean {
  const own = scored(grading.expectations);

  return (
    own.length > 0 &&
    own.every(({ passed }) => passed) &&
    grading.user_notes_summary.needs_review.length === 0
  );
}

function share(values: readonly boolean[]): number | undefined {
  return values.length === 0
    ? undefined
    : values.filter(Boolean).length / values.length;
}

export function armSummary(gradings: readonly Grading[]): ArmSummary {
  const all = gradings.flatMap((grading) => grading.expectations);
  const indicator = (name: string): number | undefined =>
    share(all.filter((item) => item.name === name).map(({ passed }) => passed));
  const criteria = [
    ...new Set(
      all
        .filter(({ name }) => !indicatorNames.includes(name))
        .map(({ name }) => name),
    ),
  ];
  const scores = gradings.map(
    (grading) =>
      share(scored(grading.expectations).map(({ passed }) => passed)) ?? 0,
  );

  return {
    runs: gradings.length,
    passed: gradings.filter(fullyPassed).length,
    errored: gradings.filter((grading) => grading.session_error !== null)
      .length,
    meanScore:
      scores.length === 0
        ? 0
        : scores.reduce((sum, score) => sum + score, 0) / scores.length,
    criteria: Object.fromEntries(
      criteria.map((name) => [
        name,
        share(
          all.filter((item) => item.name === name).map(({ passed }) => passed),
        ) ?? 0,
      ]),
    ),
    skillFired: indicator('skill-fired'),
    leafRead: indicator('leaf-read'),
  };
}

// One table per model: a row per case and configuration, then the overall rows.
export function summaryMarkdown(runs: readonly GradedRun[]): string {
  const models = [...new Set(runs.map((run) => run.model))].sort();

  return models
    .map((model) => {
      const own = runs.filter((run) => run.model === model);
      const cases: CaseSummary[] = [...new Set(own.map((run) => run.caseName))]
        .sort()
        .map((name) => {
          const ofCase = own.filter((run) => run.caseName === name);
          const configs = [...new Set(ofCase.map((run) => run.config))];

          return {
            name,
            arms: Object.fromEntries(
              configs.map((config) => [
                config,
                armSummary(
                  ofCase
                    .filter((run) => run.config === config)
                    .map((run) => run.grading),
                ),
              ]),
            ),
          };
        });

      return formatReport({
        model,
        judge: 'blind Opus judge agents',
        costUsd: own.reduce((sum, run) => sum + run.timing.total_cost_usd, 0),
        cases,
      });
    })
    .join('\n\n');
}

function evalMetadata(evalFolder: string): {
  readonly evalId: number;
  readonly caseName: string;
} {
  const file = join(evalFolder, 'eval_metadata.json');
  const metadata = readJson(file);
  const id = isRecord(metadata) ? metadata['eval_id'] : undefined;
  const name = isRecord(metadata) ? metadata['eval_name'] : undefined;

  if (typeof id !== 'number' || typeof name !== 'string') {
    throw new Error(`${file} has no eval_id or eval_name`);
  }

  return { evalId: id, caseName: name };
}

// iteration.json names the two configurations, the one under test first; its `models` name the executors.
export function writeBenchmark(
  iteration: string,
  skillName: string,
  timestamp: string,
): void {
  const { configs, models } = readIteration(iteration);
  const [first, second] = Object.keys(configs);

  if (
    Object.keys(configs).length !== 2 ||
    first === undefined ||
    second === undefined
  ) {
    throw new Error(
      `iteration.json in ${iteration} must name two configs; it names ${String(Object.keys(configs).length)}`,
    );
  }

  const runs = gradedRuns(iteration).map(
    ({ evalName, config, run, runDir }) => {
      const { evalId, caseName } = evalMetadata(evalFolderOf(runDir));

      return {
        evalName,
        evalId,
        caseName,
        model: basename(evalFolderOf(runDir)).slice(`eval-${caseName}-`.length),
        config,
        runNumber: run,
        grading: parseGrading(
          readJson(join(runDir, 'grading.json')),
          join(runDir, 'grading.json'),
        ),
        timing: parseTiming(
          readJson(join(runDir, 'timing.json')),
          join(runDir, 'timing.json'),
        ),
      };
    },
  );
  const result = benchmark(runs, {
    configs: [first, second],
    skillName,
    skillPath: configs[first] ?? '(no plugin)',
    executorModel: models.join(', '),
    timestamp,
  });

  writeFileSync(
    join(iteration, 'benchmark.json'),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  writeFileSync(join(iteration, 'benchmark.md'), benchmarkMarkdown(result));
  writeFileSync(join(iteration, 'summary.md'), `${summaryMarkdown(runs)}\n`);
}

function titled(config: string): string {
  return config
    .split('_')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

export function benchmarkMarkdown(
  result: ReturnType<typeof benchmark>,
): string {
  const { metadata, run_summary: summary } = result;
  const [first = '', second = ''] = Object.keys(summary).filter(
    (key) => key !== 'delta',
  );
  const measure = (
    config: string,
    metric: 'pass_rate' | 'time_seconds' | 'tokens',
    format: (value: number) => string,
  ): string => {
    const { mean, stddev } = configSummary(result.runs, config)[metric];

    return `${format(mean)} ± ${format(stddev)}`;
  };
  const percent = (value: number): string => `${(value * 100).toFixed(0)}%`;
  const seconds = (value: number): string => `${value.toFixed(1)}s`;
  const count = (value: number): string => value.toFixed(0);
  const runs = metadata.runs_per_configuration;

  return [
    `# Skill Benchmark: ${metadata.skill_name}`,
    '',
    `**Model**: ${metadata.executor_model}`,
    `**Date**: ${metadata.timestamp}`,
    `**Evals**: ${metadata.evals_run.join(', ')} (${String(runs)} run${runs === 1 ? '' : 's'} each per configuration)`,
    '',
    '## Summary',
    '',
    `| Metric | ${titled(first)} | ${titled(second)} | Delta |`,
    '|--------|------------|---------------|-------|',
    `| Pass Rate | ${measure(first, 'pass_rate', percent)} | ${measure(second, 'pass_rate', percent)} | ${summary.delta.pass_rate} |`,
    `| Time | ${measure(first, 'time_seconds', seconds)} | ${measure(second, 'time_seconds', seconds)} | ${summary.delta.time_seconds}s |`,
    `| Tokens | ${measure(first, 'tokens', count)} | ${measure(second, 'tokens', count)} | ${summary.delta.tokens} |`,
    '',
  ].join('\n');
}

function rounded(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function stats(values: readonly number[]): Stats {
  if (values.length === 0) {
    return { mean: 0, stddev: 0, min: 0, max: 0 };
  }

  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const stddev =
    values.length > 1 ? Math.sqrt(squares / (values.length - 1)) : 0;

  return {
    mean: rounded(mean),
    stddev: rounded(stddev),
    min: rounded(Math.min(...values)),
    max: rounded(Math.max(...values)),
  };
}

if (import.meta.main) {
  const [iteration = '', skillName = ''] = process.argv.slice(2);

  if (!existsSync(join(iteration, 'iteration.json')) || skillName === '') {
    throw new Error(
      'usage: eval-benchmark.ts <iteration dir with iteration.json> <skill name>',
    );
  }

  writeBenchmark(
    iteration,
    skillName,
    new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  );
}
