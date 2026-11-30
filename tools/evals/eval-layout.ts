// The hybrid eval iteration folder and the files that describe it, read and named in one place:
//
//   <iteration>/iteration.json                      configs (name -> {plugin}), models, runs, cases
//   <iteration>/eval-<case>-<model>/eval_metadata.json, prompt.md
//   <iteration>/eval-<case>-<model>/<config>/run-<k>/outputs/result.json, grading.json, timing.json
//
// Repository-only; nothing here ships with the plugin.
import { globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// The file's JSON object, or an empty one when the file holds some other JSON value.
function readRecord(path: string): Readonly<Record<string, unknown>> {
  const parsed = readJson(path);

  return isRecord(parsed) ? parsed : {};
}

export function absolute(path: string): string {
  return resolve(path).replaceAll('\\', '/');
}

export interface Iteration {
  // Each configuration's plugin folder, absolute, or null for the arm that runs without a plugin; in file order, the
  // one under test first and its baseline second.
  readonly configs: Readonly<Record<string, string | null>>;
  readonly models: readonly string[];
  // Runs per configuration for each model.
  readonly runs: Readonly<Record<string, number>>;
  // The case folders, absolute.
  readonly cases: readonly string[];
}

function isStringList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'string')
  );
}

function isRunCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

// `runs` is one count for every model, or a count per model, such as 3 for Opus and 5 for Sonnet.
function runsPerModel(
  runs: unknown,
  models: readonly string[],
): Readonly<Record<string, number>> | null {
  const counts = models.map((model) => (isRecord(runs) ? runs[model] : runs));

  return counts.every(isRunCount)
    ? Object.fromEntries(
        // Stryker disable next-line LzJsNumericLiteral: counts has one entry per model, so the fallback never applies
        models.map((model, index) => [model, counts[index] ?? 0]),
      )
    : null;
}

// A config's name and absolute plugin folder, or null for no plugin; none when the config is malformed.
function configPlugin(
  name: string,
  config: unknown,
): (readonly [string, string | null])[] {
  if (!isRecord(config)) {
    return [];
  }

  const { plugin } = config;

  if (plugin === null) {
    return [[name, null]];
  }

  return typeof plugin === 'string' ? [[name, absolute(plugin)]] : [];
}

// Each config's plugin, or null when there is no config or any one is malformed.
function configPlugins(
  configs: unknown,
): (readonly [string, string | null])[] | null {
  const entries = isRecord(configs) ? Object.entries(configs) : [];
  const plugins = entries.flatMap(([name, config]) =>
    configPlugin(name, config),
  );

  return plugins.length === 0 || plugins.length !== entries.length
    ? null
    : plugins;
}

// Relative plugin and case paths resolve against the folder the command runs in, the repository root.
export function readIteration(iterationDir: string): Iteration {
  const file = `${iterationDir}/iteration.json`;
  const { configs, models, runs, cases } = readRecord(file);
  const plugins = configPlugins(configs);
  const counts = isStringList(models) ? runsPerModel(runs, models) : null;

  if (
    plugins === null ||
    !isStringList(models) ||
    counts === null ||
    !isStringList(cases)
  ) {
    throw new Error(
      `${file} needs configs (name -> {plugin: <folder> | null}), models, runs (a count, or a count per model) and cases`,
    );
  }

  return {
    configs: Object.fromEntries(plugins),
    models,
    runs: counts,
    cases: cases.map(absolute),
  };
}

export interface ToolUsedCheck {
  readonly tool: string;
  // A regular expression over the JSON text of the call's input, or null for any input.
  readonly inputMatch: string | null;
  readonly min: number;
  readonly max: number | null;
}

// One grader of a case: a `tool_used` grader carries its check, an `llm` grader has none and goes to the judges.
export interface Assertion {
  readonly name: string;
  readonly text: string;
  readonly withOnly: boolean;
  readonly toolUsed: ToolUsedCheck | null;
}

function isToolUsedCheck(value: unknown): value is ToolUsedCheck {
  return (
    isRecord(value) &&
    typeof value['tool'] === 'string' &&
    (value['inputMatch'] === null || typeof value['inputMatch'] === 'string') &&
    typeof value['min'] === 'number' &&
    (value['max'] === null || typeof value['max'] === 'number')
  );
}

export function isAssertion(value: unknown): value is Assertion {
  return (
    isRecord(value) &&
    typeof value['name'] === 'string' &&
    typeof value['text'] === 'string' &&
    typeof value['withOnly'] === 'boolean' &&
    (value['toolUsed'] === null || isToolUsedCheck(value['toolUsed']))
  );
}

export function evalFolder(
  iterationDir: string,
  evalCase: string,
  model: string,
): string {
  return `${iterationDir}/eval-${evalCase}-${model}`;
}

// The model a run ran on, from the eval folder evalFolder named.
export function modelOf(runDir: string, evalCase: string): string {
  return basename(evalFolderOf(runDir)).slice(`eval-${evalCase}-`.length);
}

// A run folder below its eval folder, which evalFolder names.
export function runFolder(
  evalDir: string,
  config: string,
  run: number,
): string {
  return `${evalDir}/${config}/run-${String(run)}`;
}

// A run folder's eval folder, two levels up.
export function evalFolderOf(runDir: string): string {
  return resolve(runDir, '..', '..');
}

export function configOf(runDir: string): string {
  return basename(dirname(resolve(runDir)));
}

export function iterationOf(runDir: string): string {
  return dirname(evalFolderOf(runDir));
}

export interface GradedRunFolder {
  readonly evalName: string;
  readonly config: string;
  readonly run: number;
  readonly runDir: string;
}

// Every run folder of the iteration that holds a grading.json, in path order.
export function gradedRuns(iterationDir: string): GradedRunFolder[] {
  return globSync(join('eval-*', '*', 'run-*', 'grading.json'), {
    cwd: iterationDir,
  })
    .sort()
    .map((path) => {
      // Stryker disable next-line StringLiteral: the glob gives four path parts, so the defaults never apply
      const [evalName = '', config = '', run = ''] = path.split(sep);

      return {
        evalName,
        config,
        run: Number(run.replace('run-', '')),
        runDir: join(iterationDir, evalName, config, run),
      };
    });
}
