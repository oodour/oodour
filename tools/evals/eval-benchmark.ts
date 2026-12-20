// benchmark.json and benchmark.md for a hybrid eval iteration, in the schema of skill-creator's
// aggregate_benchmark.py, and summary.md in the table `tools/eval-summary.ts` prints for a `claude plugin eval` round,
// one per model, so the two kinds of round read alike. Repository-only; nothing here ships with the plugin.
//
//   node tools/evals/eval-benchmark.ts <iteration dir> <skill name>
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  gradingFile,
  modelOf,
  readEvalMetadata,
  readIteration,
  timingFile,
  type GradedRunFolder,
} from './eval-layout.ts';
import { readJson, writeJson } from './json-values.ts';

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

// The configuration under test, then the baseline it is measured against when the round has one.
type Configs = readonly [string] | readonly [string, string];

type Delta = ReturnType<typeof delta>;

// Each configuration's summary under its name, and the delta when the round has a baseline.
interface RunSummary {
  readonly delta?: Delta;
  readonly [config: string]: ConfigSummary | Delta | undefined;
}

export interface BenchmarkOptions {
  readonly configs: Configs;
  readonly skillName: string;
  readonly skillPath: string;
  readonly executorModel: string;
  readonly timestamp: string;
}

function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

function runEntry(run: GradedRun) {
  const notes = run.grading.user_notes_summary;

  return {
    eval_id: run.evalId,
    configuration: run.config,
    model: run.model,
    run_number: run.runNumber,
    result: runResult(run.grading, run.timing),
    expectations: run.grading.expectations,
    notes: [
      ...notes.uncertainties,
      ...notes.needs_review,
      ...notes.workarounds,
    ],
  };
}

function runResult(grading: Grading, timing: Timing) {
  const { summary, execution_metrics: metrics } = grading;

  return {
    pass_rate: summary.pass_rate,
    passed: summary.passed,
    failed: summary.failed,
    total: summary.total,
    time_seconds: timing.total_duration_seconds,
    tokens: timing.total_tokens,
    tool_calls: metrics.total_tool_calls,
    errors: metrics.errors_encountered,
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

// The delta is the first configuration's means minus the second's, in the order `configs` names them; a round with
// one configuration has no delta.
function runSummary(
  entries: readonly ReturnType<typeof runEntry>[],
  [first, second]: Configs,
): RunSummary {
  const primary = configSummary(entries, first);

  if (second === undefined) {
    return { [first]: primary };
  }

  const baseline = configSummary(entries, second);

  return {
    [first]: primary,
    [second]: baseline,
    delta: delta(primary, baseline),
  };
}

// `run_summary` pools the models, as skill-creator's schema has it; a round runs each model a different number of
// times, so `run_summary_by_model` is the one to compare.
export function benchmark(
  runs: readonly GradedRun[],
  options: BenchmarkOptions,
) {
  const entries = runs.map(runEntry);
  const models = [...new Set(entries.map(({ model }) => model))].sort();

  return {
    metadata: benchmarkMetadata(runs, options),
    runs: entries,
    run_summary: runSummary(entries, options.configs),
    run_summary_by_model: Object.fromEntries(
      models.map((model) => [
        model,
        runSummary(
          entries.filter((entry) => entry.model === model),
          options.configs,
        ),
      ]),
    ),
    notes: [],
  };
}

function benchmarkMetadata(
  runs: readonly GradedRun[],
  options: BenchmarkOptions,
) {
  return {
    skill_name: options.skillName,
    skill_path: options.skillPath,
    executor_model: options.executorModel,
    analyzer_model: '<model-name>',
    timestamp: options.timestamp,
    evals_run: [...new Set(runs.map((run) => run.evalId))].sort(
      (left, right) => left - right,
    ),
    runs_per_configuration: runsPerConfiguration(runs),
  };
}

// The most runs any case has in one configuration, over every model.
function runsPerConfiguration(runs: readonly GradedRun[]): number {
  return mostRuns(runs.map((run) => `${String(run.evalId)}\0${run.config}`));
}

function mostRuns(caseAndConfigKeys: readonly string[]): number {
  const counts = caseAndConfigKeys.reduce<ReadonlyMap<string, number>>(
    (found, key) => new Map([...found, [key, (found.get(key) ?? 0) + 1]]),
    new Map(),
  );

  return Math.max(0, ...counts.values());
}

function runCountLine(entries: readonly ReturnType<typeof runEntry>[]): string {
  const runs = mostRuns(
    entries.map((entry) => `${String(entry.eval_id)}\0${entry.configuration}`),
  );

  return `${String(runs)} run${runs === 1 ? '' : 's'} each per configuration`;
}

function delta(primary: ConfigSummary, baseline: ConfigSummary) {
  const difference = (metric: keyof ConfigSummary): number =>
    primary[metric].mean - baseline[metric].mean;

  return {
    pass_rate: signed(difference('pass_rate'), 2),
    time_seconds: signed(difference('time_seconds'), 1),
    tokens: signed(difference('tokens'), 0),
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

  return {
    runs: gradings.length,
    passed: gradings.filter(fullyPassed).length,
    errored: gradings.filter((grading) => grading.session_error !== null)
      .length,
    meanScore: meanScore(gradings),
    criteria: criteriaRates(all),
    skillFired: passShare(all, 'skill-fired'),
    leafRead: passShare(all, 'leaf-read'),
  };
}

function passShare(
  expectations: readonly GradedExpectation[],
  name: string,
): number | undefined {
  return share(
    expectations
      .filter((item) => item.name === name)
      .map(({ passed }) => passed),
  );
}

// The share of scored expectations each run passed, averaged over the runs.
function meanScore(gradings: readonly Grading[]): number {
  const scores = gradings.map(
    (grading) =>
      share(scored(grading.expectations).map(({ passed }) => passed)) ?? 0,
  );

  return scores.length === 0
    ? 0
    : scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

function criteriaRates(
  expectations: readonly GradedExpectation[],
): Record<string, number> {
  const criteria = [
    ...new Set(
      expectations
        .filter(({ name }) => !indicatorNames.includes(name))
        .map(({ name }) => name),
    ),
  ];

  return Object.fromEntries(
    // Stryker disable next-line MuirProteusJsNumericLiteral: each name comes from an expectation, so its share is never undefined
    criteria.map((name) => [name, passShare(expectations, name) ?? 0]),
  );
}

// One table per model: a row per case and configuration, then the overall rows.
export function summaryMarkdown(runs: readonly GradedRun[]): string {
  const models = [...new Set(runs.map((run) => run.model))].sort();

  return models
    .map((model) =>
      modelReport(
        model,
        runs.filter((run) => run.model === model),
      ),
    )
    .join('\n\n');
}

function modelReport(model: string, own: readonly GradedRun[]): string {
  const cases = [...new Set(own.map((run) => run.caseName))]
    .sort()
    .map((name) =>
      caseSummary(
        name,
        own.filter((run) => run.caseName === name),
      ),
    );

  return formatReport({
    model,
    judge: 'blind Opus judge agents',
    costUsd: own.reduce((sum, run) => sum + run.timing.total_cost_usd, 0),
    cases,
  });
}

// One case's arms, a summary per configuration its runs ran in.
function caseSummary(name: string, ofCase: readonly GradedRun[]): CaseSummary {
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
}

function configNames(
  configs: Readonly<Record<string, unknown>>,
  iteration: string,
): Configs {
  const names = Object.keys(configs);
  const [first, second] = names;

  if (names.length > 2 || first === undefined) {
    throw new Error(
      `iteration.json in ${iteration} must name one or two configs; it names ${String(names.length)}`,
    );
  }

  return second === undefined ? [first] : [first, second];
}

function readGradedRun({
  evalName,
  config,
  run,
  runDir,
}: GradedRunFolder): GradedRun {
  const { eval_id: evalId, eval_name: caseName } = readEvalMetadata(
    evalFolderOf(runDir),
  );
  const gradingPath = gradingFile(runDir);
  const timingPath = timingFile(runDir);

  return {
    evalName,
    evalId,
    caseName,
    model: modelOf(runDir, caseName),
    config,
    runNumber: run,
    grading: parseGrading(readJson(gradingPath), gradingPath),
    timing: parseTiming(readJson(timingPath), timingPath),
  };
}

// iteration.json names one or two configurations, the one under test first; its `models` name the executors.
export function writeBenchmark(
  iteration: string,
  skillName: string,
  timestamp: string,
): void {
  const { configs, models } = readIteration(iteration);
  const names = configNames(configs, iteration);
  const [first] = names;
  const runs = gradedRuns(iteration).map(readGradedRun);
  const waiting = runs
    .filter((run) => run.grading.user_notes_summary.needs_review.length > 0)
    .map(
      ({ evalName, config, runNumber }) =>
        `${evalName}/${config}/run-${String(runNumber)}`,
    );

  // A pass rate counts only graded expectations, so one taken before the judges finish reads too high.
  if (waiting.length > 0) {
    throw new Error(
      `judge these runs before the benchmark; their grading.json has needs_review entries: ${waiting.join(', ')}`,
    );
  }

  const result = benchmark(runs, {
    configs: names,
    skillName,
    skillPath: configs[first] ?? '(no plugin)',
    executorModel: models.join(', '),
    timestamp,
  });

  writeReports(iteration, result, runs);
}

// benchmark.json and benchmark.md in skill-creator's form, and summary.md with a table per model.
function writeReports(
  iteration: string,
  result: ReturnType<typeof benchmark>,
  runs: readonly GradedRun[],
): void {
  writeJson(join(iteration, 'benchmark.json'), result);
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
  const { metadata } = result;

  return [
    `# Skill Benchmark: ${metadata.skill_name}`,
    '',
    `**Model**: ${metadata.executor_model}`,
    `**Date**: ${metadata.timestamp}`,
    `**Evals**: ${metadata.evals_run.join(', ')}`,
    '',
    ...Object.keys(result.run_summary_by_model).flatMap((model) => [
      `## Summary: ${model}`,
      '',
      runCountLine(result.runs.filter((entry) => entry.model === model)),
      '',
      ...summaryTable(
        result.runs.filter((entry) => entry.model === model),
        summarisedConfigs(result.run_summary),
      ),
      '',
    ]),
  ].join('\n');
}

// The configurations a run summary holds, in the order `configs` named them; `delta`, when present, comes after both.
function summarisedConfigs(summary: RunSummary): Configs {
  const [first, second] = Object.keys(summary);

  if (first === undefined) {
    throw new Error('a run summary holds at least one configuration');
  }

  return second === undefined ? [first] : [first, second];
}

const percent = (value: number): string => `${(value * 100).toFixed(0)}%`;
const seconds = (value: number): string => `${value.toFixed(1)}s`;
const count = (value: number): string => value.toFixed(0);

// Each configuration's means and standard deviations, each metric on a row, with the delta between two of them.
function summaryTable(
  entries: readonly ReturnType<typeof runEntry>[],
  configs: Configs,
): string[] {
  const change = deltaColumn(entries, configs);
  const measure = (
    metric: keyof ConfigSummary,
    format: (value: number) => string,
  ): string => measured(entries, configs, metric, format);

  return [
    tableRow(['Metric', ...configs.map(titled), ...change.header]),
    change.separator,
    tableRow(['Pass Rate', measure('pass_rate', percent), ...change.pass_rate]),
    tableRow([
      'Time',
      measure('time_seconds', seconds),
      ...change.time_seconds,
    ]),
    tableRow(['Tokens', measure('tokens', count), ...change.tokens]),
  ];
}

function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

// Each configuration's mean and standard deviation of one metric, as table cells.
function measured(
  entries: readonly ReturnType<typeof runEntry>[],
  configs: Configs,
  metric: keyof ConfigSummary,
  format: (value: number) => string,
): string {
  return configs
    .map((config) => {
      const { mean, stddev } = configSummary(entries, config)[metric];

      return `${format(mean)} ± ${format(stddev)}`;
    })
    .join(' | ');
}

// The table's separator and the delta column's cells; a round with one configuration has no delta cells.
function deltaColumn(
  entries: readonly ReturnType<typeof runEntry>[],
  [first, second]: Configs,
) {
  if (second === undefined) {
    return {
      separator: '|--------|------------|',
      header: [],
      pass_rate: [],
      time_seconds: [],
      tokens: [],
    };
  }

  const change = delta(
    configSummary(entries, first),
    configSummary(entries, second),
  );

  return {
    separator: '|--------|------------|---------------|-------|',
    header: ['Delta'],
    pass_rate: [change.pass_rate],
    time_seconds: [`${change.time_seconds}s`],
    tokens: [change.tokens],
  };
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

// The command line: the iteration folder and the skill name, with the time stamped to the second.
export function main(args: readonly string[], now: Date): void {
  const [iteration, skillName] = args;

  if (skillName === undefined || !isIteration(iteration)) {
    throw new Error(
      'usage: eval-benchmark.ts <iteration dir with iteration.json> <skill name>',
    );
  }

  writeBenchmark(iteration, skillName, `${now.toISOString().slice(0, 19)}Z`);
}

function isIteration(folder: string | undefined): folder is string {
  return folder !== undefined && existsSync(join(folder, 'iteration.json'));
}

// Stryker disable all: only a command-line run of this file reaches these lines, and no unit test runs it as a script
if (import.meta.main) {
  main(process.argv.slice(2), new Date());
}
// Stryker restore all
