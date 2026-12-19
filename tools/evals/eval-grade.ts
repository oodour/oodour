// Grades one hybrid eval run: `timing.json` from its slim `claude -p` output file, and `grading.json` in
// skill-creator's schema (`expectations` of `{text, passed, evidence}`, `summary`, `execution_metrics`), each
// `tool_used` grader graded from the session transcript, each `check` grader from the exit status eval-run.ts
// recorded, and each `llm` grader from the judges' majority. Repository-only; nothing here ships with the plugin.
//
//   node tools/evals/eval-grade.ts <run dir>...
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  callsFile,
  checksFile,
  configOf,
  evalFolderOf,
  finalFile,
  gradingFile,
  isJudged,
  iterationOf,
  judgeFiles,
  readEvalMetadata,
  readIteration,
  resultFile,
  timingFile,
  type Assertion,
  type ToolUsedCheck,
} from './eval-layout.ts';
import { isRecord, readJson, writeJson } from './json-values.ts';
import {
  sessionTranscripts,
  toolCalls,
  type ToolCall,
} from './eval-transcript.ts';
import {
  noSessionResult,
  slimOutput,
  type SlimOutput,
  stopReason,
  type StopReason,
} from './slim-output.ts';

export interface Timing {
  readonly total_tokens: number;
  readonly total_duration_seconds: number;
  readonly total_cost_usd: number;
  readonly turns: number;
}

export function timing({ ms, result }: SlimOutput): Timing {
  const { tokens, costUsd, turns } = result ?? noSessionResult;

  return {
    total_tokens: tokens,
    total_duration_seconds: Math.round(ms / 1000),
    total_cost_usd: Math.round(costUsd * 100) / 100,
    turns,
  };
}

export interface Expectation {
  readonly text: string;
  readonly passed: boolean;
  readonly evidence: string;
}

// A graded expectation also names its grader and says whether `claude plugin eval` would count it as a plugin-fired
// indicator rather than part of the score.
export interface GradedExpectation extends Expectation {
  readonly name: string;
  readonly withOnly: boolean;
}

export interface Grading {
  readonly expectations: readonly GradedExpectation[];
  readonly summary: {
    readonly passed: number;
    readonly failed: number;
    readonly total: number;
    readonly pass_rate: number;
  };
  readonly execution_metrics: {
    readonly tool_calls: Readonly<Record<string, number>>;
    readonly total_tool_calls: number;
    readonly errors_encountered: number;
    readonly permission_denials: number;
  };
  readonly user_notes_summary: {
    readonly uncertainties: readonly string[];
    readonly needs_review: readonly string[];
    readonly workarounds: readonly string[];
  };
  // Why the session gave no result to grade (a timeout, a crash, a usage limit), or null.
  readonly session_error: string | null;
}

function bounds({ min, max }: ToolUsedCheck): string {
  return max === null
    ? `at least ${String(min)}`
    : `${String(min)} to ${String(max)}`;
}

// The matching calls are those of the grader's tool, in any agent of the session, whose input's JSON text matches;
// a call the permission rules denied did not run and does not count.
export function toolUsedVerdict(
  calls: readonly ToolCall[],
  check: ToolUsedCheck,
): Pick<Expectation, 'passed' | 'evidence'> {
  const pattern =
    check.inputMatch === null ? null : new RegExp(check.inputMatch);
  const matching = calls.flatMap((call, index) =>
    !call.denied &&
    call.name === check.tool &&
    (pattern === null || pattern.test(JSON.stringify(call.input ?? null)))
      ? [`#${String(index + 1)} ${call.agent}`]
      : [],
  );
  const count = matching.length;
  const passed =
    count >= check.min && (check.max === null || count <= check.max);
  const which = count === 0 ? '' : `: ${matching.join(', ')}`;

  return {
    passed,
    evidence: `${String(count)} matching ${check.tool} call(s), wanted ${bounds(check)}${which}`,
  };
}

// How each check grader's command ended in the run's work copy after the session, by grader name.
export interface CheckResult {
  readonly status: number | null;
  readonly output: string;
}

export type CheckResults = Readonly<Record<string, CheckResult>>;

function checkVerdict(
  command: readonly string[],
  result: CheckResult | undefined,
): Pick<Expectation, 'passed' | 'evidence'> {
  if (result === undefined) {
    return {
      passed: false,
      evidence: `${command.join(' ')} never ran: the run recorded no result for this check`,
    };
  }

  const lastLine = result.output.trim().split('\n').at(-1) ?? '';

  return {
    passed: result.status === 0,
    evidence: `${command.join(' ')} exited ${String(result.status)}: ${lastLine}`,
  };
}

// The judges' majority on one assertion, with the agreeing judges' evidence; 'split' when they divide evenly.
function judgedVerdict(
  text: string,
  judges: readonly (readonly Expectation[])[],
): Expectation | 'split' | undefined {
  const verdicts = judges.flatMap((verdictsOfJudge) =>
    verdictsOfJudge.filter((verdict) => verdict.text === text),
  );
  const passed = verdicts.filter((verdict) => verdict.passed);
  const failed = verdicts.filter((verdict) => !verdict.passed);

  if (verdicts.length === 0) {
    return undefined;
  }

  if (passed.length === failed.length) {
    return 'split';
  }

  // Stryker disable next-line EqualityOperator: an even count returned 'split' above, so > and >= agree here
  const majority = passed.length > failed.length ? passed : failed;

  return {
    text,
    passed: majority === passed,
    evidence: majority.map(({ evidence }) => evidence).join(' | '),
  };
}

// How the run ended: why the session gave no result (or null), and what its check commands did afterwards.
export interface RunEnd {
  readonly sessionError: string | null;
  readonly checks: CheckResults;
}

const endedCleanly: RunEnd = { sessionError: null, checks: {} };

function verdict(
  assertion: Assertion,
  calls: readonly ToolCall[],
  judges: readonly (readonly Expectation[])[],
  { sessionError, checks }: RunEnd,
): GradedExpectation | 'split' | undefined {
  const { name, text, withOnly } = assertion;

  if (sessionError !== null) {
    return { name, text, withOnly, passed: false, evidence: sessionError };
  }

  if ('command' in assertion) {
    return {
      name,
      text,
      withOnly,
      ...checkVerdict(assertion.command, checks[name]),
    };
  }

  if (!isJudged(assertion)) {
    return {
      name,
      text,
      withOnly,
      ...toolUsedVerdict(calls, assertion.toolUsed),
    };
  }

  const judged = judgedVerdict(text, judges);

  return judged === undefined || judged === 'split'
    ? judged
    : { name, withOnly, ...judged };
}

// skill-creator's aggregate_benchmark.py takes tokens from timing.json only when grading.json has no `timing`, so
// grading.json carries none.
export function grading(
  calls: readonly ToolCall[],
  assertions: readonly Assertion[],
  judges: readonly (readonly Expectation[])[],
  ended: RunEnd = endedCleanly,
): Grading {
  const graded = assertions.map((assertion) =>
    verdict(assertion, calls, judges, ended),
  );
  const expectations = graded.filter(
    (expectation) => expectation !== undefined && expectation !== 'split',
  );

  return {
    expectations,
    summary: gradingSummary(expectations),
    execution_metrics: executionMetrics(calls),
    user_notes_summary: {
      uncertainties: [],
      needs_review: assertions.flatMap(({ text }, index) =>
        reviewNote(text, graded[index]),
      ),
      workarounds: [],
    },
    session_error: ended.sessionError,
  };
}

function gradingSummary(
  expectations: readonly GradedExpectation[],
): Grading['summary'] {
  const passed = expectations.filter(
    (expectation) => expectation.passed,
  ).length;

  return {
    passed,
    failed: expectations.length - passed,
    total: expectations.length,
    pass_rate:
      expectations.length === 0
        ? 0
        : Math.round((passed / expectations.length) * 100) / 100,
  };
}

function executionMetrics(
  calls: readonly ToolCall[],
): Grading['execution_metrics'] {
  const toolCallCounts = calls.reduce<Readonly<Record<string, number>>>(
    (counts, { name }) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }),
    {},
  );

  return {
    tool_calls: toolCallCounts,
    total_tool_calls: calls.length,
    errors_encountered: calls.filter((call) => call.isError).length,
    permission_denials: calls.filter((call) => call.denied).length,
  };
}

// Why a grader needs a person to look at it: the judges gave no verdict, or split evenly.
function reviewNote(
  text: string,
  found: GradedExpectation | 'split' | undefined,
): string[] {
  if (found === undefined) {
    return [`not judged: ${text}`];
  }

  return found === 'split' ? [`judges split: ${text}`] : [];
}

export function isExpectation(value: unknown): value is Expectation {
  return (
    isRecord(value) &&
    typeof value['text'] === 'string' &&
    typeof value['passed'] === 'boolean' &&
    typeof value['evidence'] === 'string'
  );
}

function isGradedExpectation(value: unknown): value is GradedExpectation {
  return (
    isExpectation(value) &&
    isRecord(value) &&
    typeof value['name'] === 'string' &&
    typeof value['withOnly'] === 'boolean'
  );
}

export function listed<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
  what: string,
): T[] {
  if (!Array.isArray(value) || !value.every(guard)) {
    throw new Error(`${what} is not a list of the expected records`);
  }

  return value;
}

function numbers(value: unknown, keys: readonly string[]): boolean {
  return isRecord(value) && keys.every((key) => typeof value[key] === 'number');
}

function strings(value: unknown): boolean {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

function isGrading(value: unknown): value is Grading {
  if (!isRecord(value)) {
    return false;
  }

  const {
    expectations,
    summary,
    execution_metrics: metrics,
    user_notes_summary: notes,
    session_error: sessionError,
  } = value;

  return (
    Array.isArray(expectations) &&
    expectations.every(isGradedExpectation) &&
    numbers(summary, ['passed', 'failed', 'total', 'pass_rate']) &&
    isExecutionMetrics(metrics) &&
    isUserNotes(notes) &&
    (sessionError === null || typeof sessionError === 'string')
  );
}

function isExecutionMetrics(metrics: unknown): boolean {
  return (
    numbers(metrics, [
      'total_tool_calls',
      'errors_encountered',
      'permission_denials',
    ]) &&
    isRecord(metrics) &&
    isRecord(metrics['tool_calls']) &&
    Object.values(metrics['tool_calls']).every(
      (count) => typeof count === 'number',
    )
  );
}

function isUserNotes(notes: unknown): boolean {
  return (
    isRecord(notes) &&
    ['uncertainties', 'needs_review', 'workarounds'].every((key) =>
      strings(notes[key]),
    )
  );
}

function isTiming(value: unknown): value is Timing {
  return numbers(value, [
    'total_tokens',
    'total_duration_seconds',
    'total_cost_usd',
    'turns',
  ]);
}

export function parseGrading(value: unknown, file: string): Grading {
  if (!isGrading(value)) {
    throw new Error(
      `${file} is not a grading in the grader's schema; grade the run again`,
    );
  }

  return value;
}

export function parseTiming(value: unknown, file: string): Timing {
  if (!isTiming(value)) {
    throw new Error(
      `${file} is not a timing in the grader's schema; grade the run again`,
    );
  }

  return value;
}

const stopMessages: Readonly<Record<StopReason, string>> = {
  limit: 'The usage limit stopped the session: rerun it once the limit resets.',
  unchecked:
    'Auto mode could not check an action, so the session ended in an error: rerun it.',
};

function sessionError(output: SlimOutput): string | null {
  const reason = stopReason(output);

  if (reason !== null) {
    return stopMessages[reason];
  }

  return output.session === null || output.result === null
    ? 'The session printed no result: it timed out or crashed.'
    : null;
}

// A run folder holds `outputs/result.json` (the run-slim `--out` file) and a verdict file per judge that has graded
// it, and sits in its eval folder beside `eval_metadata.json`, in a configuration folder iteration.json names.
// With-only graders are left out for a configuration that runs without a plugin.
export function gradeRunDir(runDir: string, projects: string): void {
  const output = runOutput(runDir);
  const assertions = runAssertions(runDir);
  const judges = runJudges(runDir);
  const calls = sessionCalls(output, projects);

  writeRunOutputs(runDir, output, calls);
  writeJson(
    gradingFile(runDir),
    grading(calls, assertions, judges, {
      sessionError: sessionError(output),
      checks: runChecks(runDir),
    }),
  );
}

// What the run recorded for its check graders; none when the case has no check or the run never got to them.
function runChecks(runDir: string): CheckResults {
  const file = checksFile(runDir);

  if (!existsSync(file)) {
    return {};
  }

  const checks = readJson(file);

  if (!isRecord(checks)) {
    throw new Error(`${file} is not a record of check results`);
  }

  return Object.fromEntries(
    Object.entries(checks).map(([name, result]) => {
      if (!isCheckResult(result)) {
        throw new Error(`${file} is not a record of check results`);
      }

      return [name, result];
    }),
  );
}

function isCheckResult(value: unknown): value is CheckResult {
  return (
    isRecord(value) &&
    (value['status'] === null || typeof value['status'] === 'number') &&
    typeof value['output'] === 'string'
  );
}

function runOutput(runDir: string): SlimOutput {
  const file = resultFile(runDir);

  if (!existsSync(file)) {
    throw new Error(`${file} is missing; run the case first`);
  }

  return slimOutput(readJson(file));
}

// The final report, the calls the judges read and the timing.
function writeRunOutputs(
  runDir: string,
  output: SlimOutput,
  calls: readonly ToolCall[],
): void {
  writeFileSync(finalFile(runDir), `${finalText(output)}\n`);
  writeFileSync(callsFile(runDir), callsJsonl(calls));
  writeJson(timingFile(runDir), timing(output));
}

// The verdicts of each judge that has graded the run.
function runJudges(runDir: string): Expectation[][] {
  return judgeFiles
    .map((name) => join(runDir, name))
    .filter((file) => existsSync(file))
    .map((file) => listed(readJson(file), isExpectation, file));
}

function finalText({ result }: SlimOutput): string {
  return result?.text ?? '(no result: the session printed none)';
}

// The graders of the run's case, without the with-only ones for a configuration that runs without a plugin.
function runAssertions(runDir: string): Assertion[] {
  const { configs } = readIteration(iterationOf(runDir));
  const config = configOf(runDir);

  if (!(config in configs)) {
    throw new Error(
      `${runDir}: iteration.json names no configuration ${config}`,
    );
  }

  return readEvalMetadata(evalFolderOf(runDir)).assertions.filter(
    ({ withOnly }) => !withOnly || configs[config] !== null,
  );
}

// The tool calls of the session and its subagents, read from their transcripts.
function sessionCalls(output: SlimOutput, projects: string): ToolCall[] {
  const { cwd, session } = output;

  if (cwd === null || session === null) {
    return [];
  }

  return sessionTranscripts(projects, cwd, session).flatMap(
    ({ agent, file }) => {
      if (!existsSync(file)) {
        throw new Error(`no transcript for session ${session} at ${file}`);
      }

      return toolCalls(readFileSync(file, 'utf8').split('\n'), agent);
    },
  );
}

// The judge reads the calls, not the transcripts, with each result cut short.
function callsJsonl(calls: readonly ToolCall[]): string {
  return calls
    .map(
      (call, index) =>
        `${JSON.stringify({
          index: index + 1,
          ...call,
          result: call.result.slice(0, 2000),
        })}\n`,
    )
    .join('');
}

// Grades each run folder against the transcripts in ~/.claude/projects.
if (import.meta.main) {
  process.argv.slice(2).forEach((runDir) => {
    gradeRunDir(runDir, join(homedir(), '.claude', 'projects'));
  });
}
