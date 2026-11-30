// Grades one hybrid eval run: `timing.json` from its slim `claude -p` output file, and `grading.json` in
// skill-creator's schema (`expectations` of `{text, passed, evidence}`, `summary`, `execution_metrics`), each
// `tool_used` grader graded from the session transcript and each `llm` grader from the judges' majority.
// Repository-only; nothing here ships with the plugin.
//
//   node tools/evals/eval-grade.ts <run dir>...
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  configOf,
  evalFolderOf,
  isAssertion,
  isRecord,
  iterationOf,
  readIteration,
  readJson,
  type Assertion,
  type ToolUsedCheck,
} from './eval-layout.ts';
import {
  sessionTranscripts,
  toolCalls,
  type ToolCall,
} from './eval-transcript.ts';
import { limitStopped, slimOutput, type SlimOutput } from './slim-output.ts';

export interface Timing {
  readonly total_tokens: number;
  readonly total_duration_seconds: number;
  readonly total_cost_usd: number;
  readonly turns: number;
}

function numberAt(
  record: Readonly<Record<string, unknown>>,
  key: string,
): number {
  const value = record[key];

  return typeof value === 'number' ? value : 0;
}

// Every token the session's models processed: input, output and both cache kinds, summed over the models it used.
function tokens(result: Readonly<Record<string, unknown>>): number {
  const usage = result['modelUsage'];
  const models: unknown[] = isRecord(usage) ? Object.values(usage) : [];

  return models
    .filter((model) => isRecord(model))
    .flatMap((model) =>
      [
        'inputTokens',
        'outputTokens',
        'cacheReadInputTokens',
        'cacheCreationInputTokens',
      ].map((key) => numberAt(model, key)),
    )
    .reduce((sum, count) => sum + count, 0);
}

export function timing({ ms, result }: SlimOutput): Timing {
  return {
    total_tokens: tokens(result),
    total_duration_seconds: Math.round(ms / 1000),
    total_cost_usd: Math.round(numberAt(result, 'total_cost_usd') * 100) / 100,
    turns: numberAt(result, 'num_turns'),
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

  const majority = passed.length > failed.length ? passed : failed;

  return {
    text,
    passed: majority === passed,
    evidence: majority.map(({ evidence }) => evidence).join(' | '),
  };
}

function verdict(
  assertion: Assertion,
  calls: readonly ToolCall[],
  judges: readonly (readonly Expectation[])[],
  sessionError: string | null,
): GradedExpectation | 'split' | undefined {
  const { name, text, withOnly, toolUsed } = assertion;

  if (sessionError !== null) {
    return { name, text, withOnly, passed: false, evidence: sessionError };
  }

  if (toolUsed !== null) {
    return { name, text, withOnly, ...toolUsedVerdict(calls, toolUsed) };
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
  sessionError: string | null = null,
): Grading {
  const graded = assertions.map((assertion) =>
    verdict(assertion, calls, judges, sessionError),
  );
  const expectations = graded.filter(
    (expectation) => expectation !== undefined && expectation !== 'split',
  );
  const passed = expectations.filter(
    (expectation) => expectation.passed,
  ).length;
  const toolCallCounts = calls.reduce<Readonly<Record<string, number>>>(
    (counts, { name }) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }),
    {},
  );

  return {
    expectations,
    summary: {
      passed,
      failed: expectations.length - passed,
      total: expectations.length,
      pass_rate:
        expectations.length === 0
          ? 0
          : Math.round((passed / expectations.length) * 100) / 100,
    },
    execution_metrics: {
      tool_calls: toolCallCounts,
      total_tool_calls: calls.length,
      errors_encountered: calls.filter((call) => call.isError).length,
      permission_denials: calls.filter((call) => call.denied).length,
    },
    user_notes_summary: {
      uncertainties: [],
      needs_review: assertions.flatMap(({ text }, index) => {
        const found = graded[index];

        if (found === undefined) {
          return [`not judged: ${text}`];
        }

        return found === 'split' ? [`judges split: ${text}`] : [];
      }),
      workarounds: [],
    },
    session_error: sessionError,
  };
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
    numbers(metrics, [
      'total_tool_calls',
      'errors_encountered',
      'permission_denials',
    ]) &&
    isRecord(metrics) &&
    isRecord(metrics['tool_calls']) &&
    Object.values(metrics['tool_calls']).every(
      (count) => typeof count === 'number',
    ) &&
    isRecord(notes) &&
    ['uncertainties', 'needs_review', 'workarounds'].every((key) =>
      strings(notes[key]),
    ) &&
    (sessionError === null || typeof sessionError === 'string')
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

// The verdict files of the first, second and third judge of a run.
export const judgeFiles = [
  'llm-grades.json',
  'llm-grades-2.json',
  'llm-grades-3.json',
] as const;

function sessionError(output: SlimOutput): string | null {
  if (limitStopped(output)) {
    return 'The usage limit stopped the session: rerun it once the limit resets.';
  }

  return output.session === null || Object.keys(output.result).length === 0
    ? 'The session printed no result: it timed out or crashed.'
    : null;
}

// A run folder holds `outputs/result.json` (the run-slim `--out` file) and a verdict file per judge that has graded
// it, and sits in its eval folder beside `eval_metadata.json`, in a configuration folder iteration.json names.
// With-only graders are left out for a configuration that runs without a plugin.
export function gradeRunDir(runDir: string, projects: string): void {
  const resultFile = join(runDir, 'outputs', 'result.json');

  if (!existsSync(resultFile)) {
    throw new Error(`${resultFile} is missing; run the case first`);
  }

  const output = slimOutput(readJson(resultFile));
  const { result } = output;
  const final =
    typeof result['result'] === 'string'
      ? result['result']
      : '(no result: the session printed none)';
  const { configs } = readIteration(iterationOf(runDir));
  const config = configOf(runDir);

  if (!(config in configs)) {
    throw new Error(
      `${runDir}: iteration.json names no configuration ${config}`,
    );
  }

  const metadata = readJson(join(evalFolderOf(runDir), 'eval_metadata.json'));
  const assertions = listed(
    isRecord(metadata) ? metadata['assertions'] : undefined,
    isAssertion,
    'eval_metadata.json assertions',
  ).filter(({ withOnly }) => !withOnly || configs[config] !== null);
  const judges = judgeFiles
    .map((name) => join(runDir, name))
    .filter((file) => existsSync(file))
    .map((file) => listed(readJson(file), isExpectation, file));
  const error = sessionError(output);
  const { cwd, session } = output;
  const calls =
    cwd === null || session === null
      ? []
      : sessionTranscripts(projects, cwd, session).flatMap(
          ({ agent, file }) => {
            if (!existsSync(file)) {
              throw new Error(
                `no transcript for session ${session} at ${file}`,
              );
            }

            return toolCalls(
              readFileSync(file, 'utf8').split('\n').filter(Boolean),
              agent,
            );
          },
        );
  // The judge reads the calls, not the transcripts, with each result cut short.
  const callLines = calls.map((call, index) =>
    JSON.stringify({
      index: index + 1,
      ...call,
      result: call.result.slice(0, 2000),
    }),
  );

  writeFileSync(join(runDir, 'outputs', 'final.md'), `${final}\n`);
  writeFileSync(
    join(runDir, 'outputs', 'calls.jsonl'),
    callLines.map((line) => `${line}\n`).join(''),
  );
  writeFileSync(
    join(runDir, 'timing.json'),
    `${JSON.stringify(timing(output), null, 2)}\n`,
  );
  writeFileSync(
    join(runDir, 'grading.json'),
    `${JSON.stringify(grading(calls, assertions, judges, error), null, 2)}\n`,
  );
}

// Grades each run folder against the transcripts in ~/.claude/projects.
if (import.meta.main) {
  process.argv.slice(2).forEach((runDir) => {
    gradeRunDir(runDir, join(homedir(), '.claude', 'projects'));
  });
}
