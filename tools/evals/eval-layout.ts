// The hybrid eval iteration folder and the files that describe it, read and named in one place:
//
//   <iteration>/iteration.json                      configs (name -> {plugin}), models, runs, cases
//   <iteration>/eval-<case>-<model>/eval_metadata.json, prompt.md
//   <iteration>/eval-<case>-<model>/<config>/run-<k>/outputs/result.json, calls.jsonl, final.md
//   <iteration>/eval-<case>-<model>/<config>/run-<k>/grading.json, timing.json, llm-grades[-2|-3].json
//
// Repository-only; nothing here ships with the plugin.
import { globSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import {
  isListOf,
  isNonEmptyListOf,
  isRecord,
  isString,
  readJson,
  writeJson,
} from './json-values.ts';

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
        // Stryker disable next-line MuirProteusJsNumericLiteral: counts has one entry per model, so the fallback never applies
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
  const counts = isNonEmptyListOf(models, isString)
    ? runsPerModel(runs, models)
    : null;

  if (
    plugins === null ||
    !isNonEmptyListOf(models, isString) ||
    counts === null ||
    !isNonEmptyListOf(cases, isString)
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

interface Grader {
  readonly name: string;
  readonly text: string;
  readonly withOnly: boolean;
}

// The kinds of grader in `claude plugin eval`'s format, a set fixed outside this code, as the front matter's `type`
// names them.
export const graderKinds = ['llm', 'tool_used', 'check'] as const;

export type GraderKind = (typeof graderKinds)[number];

// An `llm` grader: it has no check and goes to the judges.
export interface JudgedAssertion extends Grader {
  readonly type?: 'llm';
  readonly toolUsed: null;
}

// A `tool_used` grader, graded from the session's calls.
export interface CheckedAssertion extends Grader {
  readonly type?: 'tool_used';
  readonly toolUsed: ToolUsedCheck;
}

// A `check` grader: a command run in the run's work copy after the session, which passes on exit status 0.
export interface CommandAssertion extends Grader {
  readonly type?: 'check';
  readonly toolUsed: null;
  readonly command: readonly string[];
}

// One grader of a case. Its `type` names its kind; eval_metadata.json written before the tag has none.
export type Assertion = JudgedAssertion | CheckedAssertion | CommandAssertion;

// A grader whose kind is named by its tag, so a switch on `type` covers every kind.
export type TaggedAssertion =
  | (JudgedAssertion & { readonly type: 'llm' })
  | (CheckedAssertion & { readonly type: 'tool_used' })
  | (CommandAssertion & { readonly type: 'check' });

// The grader with its kind's tag: its own, or for one read from eval_metadata.json written before the tag, the kind
// its shape tells. Goes once every iteration still graded has been set up again, and the tag is required.
export function tagged(assertion: Assertion): TaggedAssertion {
  switch (assertion.type) {
    case 'llm':
      return { ...assertion, type: assertion.type };
    case 'tool_used':
      return { ...assertion, type: assertion.type };
    case 'check':
      return { ...assertion, type: assertion.type };
    case undefined:
      return taggedByShape(assertion);
    default:
      return assertion satisfies never;
  }
}

function taggedByShape(assertion: Assertion): TaggedAssertion {
  if ('command' in assertion) {
    return { ...assertion, type: 'check' };
  }

  return assertion.toolUsed === null
    ? { ...assertion, type: 'llm' }
    : { ...assertion, type: 'tool_used' };
}

export function isCheck(assertion: Assertion): assertion is CommandAssertion {
  return tagged(assertion).type === 'check';
}

export function isJudged(assertion: Assertion): assertion is JudgedAssertion {
  return tagged(assertion).type === 'llm';
}

// How a check grader's command ended in the run's work copy after the session: its exit status, or null when it did
// not start or was stopped, and the end of its output.
export interface CheckResult {
  readonly status: number | null;
  readonly output: string;
}

// The check results of one run, by grader name, as `outputs/checks.json` holds them.
export type CheckResults = Readonly<Record<string, CheckResult>>;

export function isCheckResult(value: unknown): value is CheckResult {
  return (
    isRecord(value) &&
    (value['status'] === null || typeof value['status'] === 'number') &&
    typeof value['output'] === 'string'
  );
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
  return isRecord(value) && isGrader(value) && hasKindFields(value);
}

function isGrader(value: Readonly<Record<string, unknown>>): boolean {
  return (
    isString(value['name']) &&
    isString(value['text']) &&
    typeof value['withOnly'] === 'boolean'
  );
}

// The fields the grader's kind needs, and none another kind has.
function hasKindFields(value: Readonly<Record<string, unknown>>): boolean {
  const { toolUsed } = value;
  const kind = 'type' in value ? value['type'] : kindByShape(value);

  switch (kind) {
    case 'llm':
      return toolUsed === null && !('command' in value);
    case 'tool_used':
      return isToolUsedCheck(toolUsed) && !('command' in value);
    case 'check':
      return toolUsed === null && isCommand(value['command']);
    default:
      return false;
  }
}

// The kind of a grader from eval_metadata.json written before the tag. Goes with `taggedByShape`.
function kindByShape(value: Readonly<Record<string, unknown>>): GraderKind {
  if ('command' in value) {
    return 'check';
  }

  return value['toolUsed'] === null ? 'llm' : 'tool_used';
}

// A check grader's command: a program and its arguments.
export function isCommand(value: unknown): value is readonly string[] {
  return isNonEmptyListOf(value, isString);
}

// A case as eval-run.ts setup writes it into each of its eval folders, for the grader, the judges and the benchmark.
export interface EvalMetadata {
  readonly eval_id: number;
  readonly eval_name: string;
  readonly prompt: string;
  readonly allowed_tools: readonly string[];
  readonly max_turns: number | null;
  readonly assertions: readonly Assertion[];
}

export function metadataFile(evalDir: string): string {
  return `${evalDir}/eval_metadata.json`;
}

// The case's prompt without its front matter, as each session of the case reads it.
export function promptFile(evalDir: string): string {
  return `${evalDir}/prompt.md`;
}

export function writeEvalMetadata(
  evalDir: string,
  metadata: EvalMetadata,
): void {
  mkdirSync(evalDir, { recursive: true });
  writeJson(metadataFile(evalDir), metadata);
}

function isCaseIdentity(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['eval_id'] === 'number' &&
    isString(value['eval_name']) &&
    isString(value['prompt'])
  );
}

function isCaseRules(value: Readonly<Record<string, unknown>>): boolean {
  const maxTurns = value['max_turns'];

  return (
    isListOf(value['allowed_tools'], isString) &&
    (maxTurns === null || typeof maxTurns === 'number') &&
    isListOf(value['assertions'], isAssertion)
  );
}

function isEvalMetadata(value: unknown): value is EvalMetadata {
  return isRecord(value) && isCaseIdentity(value) && isCaseRules(value);
}

// The eval folder's case metadata; it refuses a file that setup did not write in full.
export function readEvalMetadata(evalDir: string): EvalMetadata {
  const file = metadataFile(evalDir);
  const metadata = readJson(file);

  if (!isEvalMetadata(metadata)) {
    throw new Error(
      `${file} is not the case metadata eval-run.ts setup writes; run setup again`,
    );
  }

  return metadata;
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

// What the session left: the run-slim `--out` file, and the final report and calls the grader writes beside it.
export function outputsFolder(runDir: string): string {
  return `${runDir}/outputs`;
}

// How each check grader's command ended, written by eval-run.ts right after the session.
export function checksFile(runDir: string): string {
  return `${outputsFolder(runDir)}/checks.json`;
}

export function resultFile(runDir: string): string {
  return `${outputsFolder(runDir)}/result.json`;
}

export function finalFile(runDir: string): string {
  return `${outputsFolder(runDir)}/final.md`;
}

export function callsFile(runDir: string): string {
  return `${outputsFolder(runDir)}/calls.jsonl`;
}

const gradingName = 'grading.json';

export function gradingFile(runDir: string): string {
  return `${runDir}/${gradingName}`;
}

export function timingFile(runDir: string): string {
  return `${runDir}/timing.json`;
}

// The verdict files of the first, second and third judge of a run; a judge writes the first name in its own folder.
export const judgeFiles = [
  'llm-grades.json',
  'llm-grades-2.json',
  'llm-grades-3.json',
] as const;

export function verdictFile(folder: string): string {
  return `${folder}/${judgeFiles[0]}`;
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
  return globSync(join('eval-*', '*', 'run-*', gradingName), {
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
