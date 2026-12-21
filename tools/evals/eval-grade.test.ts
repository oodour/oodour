import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { CheckResults } from './eval-layout.ts';
import {
  gradeRunDir,
  grading,
  isExpectation,
  listed,
  parseGrading,
  parseTiming,
  timing,
  toolUsedVerdict,
} from './eval-grade.ts';
import {
  readEvalMetadata,
  resultFile,
  writeEvalMetadata,
  type Assertion,
} from './eval-layout.ts';
import { isRecord } from './json-values.ts';
import type { ToolCall } from './eval-transcript.ts';
import { slimOutput } from './slim-output.ts';

function call(name: string, input: unknown, denied = false): ToolCall {
  return { agent: 'main', name, input, result: '', isError: denied, denied };
}

const hotspotsCheck = {
  tool: 'Bash',
  inputMatch: 'oodour\\.ts\\\\?"? hotspots -- ',
  min: 1,
  max: null,
};
const hotspots: Assertion = {
  type: 'tool_used',
  name: 'ran-hotspots',
  text: 'The hot-spot command ran.',
  withOnly: true,
  toolUsed: hotspotsCheck,
};
const judged: Assertion = {
  type: 'llm',
  name: 'c1',
  text: 'PASS if: it ranks the reporters.',
  withOnly: false,
};

// A Read, two hot-spot runs (#2, #5), a denied hot-spot run and another Bash command.
function hotspotCalls(): ToolCall[] {
  const command = (folder: string) => ({
    command: `node "P/scripts/oodour.ts" hotspots -- ${folder}`,
  });

  return [
    call('Read', { file_path: 'a.ts' }),
    call('Bash', command('src')),
    call('Bash', command('lib'), true),
    call('Bash', { command: 'node other.ts' }),
    call('Bash', command('test')),
  ];
}

test('toolUsedVerdict counts the matching calls that ran against the bounds and names them', () => {
  const calls = hotspotCalls();

  assert.deepEqual(
    [
      toolUsedVerdict(calls, hotspotsCheck),
      toolUsedVerdict([call('Agent', {})], {
        tool: 'Agent',
        inputMatch: null,
        min: 0,
        max: 0,
      }),
      toolUsedVerdict([], { tool: 'Agent', inputMatch: null, min: 0, max: 0 }),
    ],
    [
      {
        passed: true,
        evidence:
          '2 matching Bash call(s), wanted at least 1: #2 main, #5 main',
      },
      {
        passed: false,
        evidence: '1 matching Agent call(s), wanted 0 to 0: #1 main',
      },
      { passed: true, evidence: '0 matching Agent call(s), wanted 0 to 0' },
    ],
  );
});

test('grading takes the judges majority, and leaves an assertion no judge saw or the judges split on for review', () => {
  const verdict = (passed: boolean) => [
    { text: judged.text, passed, evidence: String(passed) },
  ];
  const graded = (judges: Parameters<typeof grading>[2]) =>
    grading([], [judged], judges);

  assert.deepEqual(
    [
      graded([verdict(true), verdict(false), verdict(true)]).expectations,
      graded([]).user_notes_summary.needs_review,
      graded([verdict(true), verdict(false)]).user_notes_summary.needs_review,
    ],
    [
      [
        {
          name: 'c1',
          text: judged.text,
          withOnly: false,
          passed: true,
          evidence: 'true | true',
        },
      ],
      [`not judged: ${judged.text}`],
      [`judges split: ${judged.text}`],
    ],
  );
});

function verdictOn(text: string, passed: boolean) {
  return { text, passed, evidence: String(passed) };
}

test('grading fails an assertion the judges fail by majority, with their evidence', () => {
  const failedByMajority = grading(
    [],
    [judged],
    [false, true, false].map((passed) => [verdictOn(judged.text, passed)]),
  );

  assert.deepEqual(
    [failedByMajority.expectations, failedByMajority.summary],
    [
      [
        {
          name: 'c1',
          text: judged.text,
          withOnly: false,
          passed: false,
          evidence: 'false | false',
        },
      ],
      { passed: 0, failed: 1, total: 1, pass_rate: 0 },
    ],
  );
});

test('grading counts only the verdicts on the assertion text', () => {
  const passedAlone = grading(
    [],
    [judged],
    [[verdictOn(judged.text, true), verdictOn('Another assertion.', false)]],
  );

  assert.deepEqual(
    [passedAlone.expectations.map(({ passed }) => passed), passedAlone.summary],
    [[true], { passed: 1, failed: 0, total: 1, pass_rate: 1 }],
  );
});

test('grading with nothing to grade has empty notes, no calls and a pass rate of 0', () => {
  assert.deepEqual(grading([], [], []), {
    expectations: [],
    summary: { passed: 0, failed: 0, total: 0, pass_rate: 0 },
    execution_metrics: {
      tool_calls: {},
      total_tool_calls: 0,
      errors_encountered: 0,
      permission_denials: 0,
    },
    user_notes_summary: {
      uncertainties: [],
      needs_review: [],
      workarounds: [],
    },
    session_error: null,
  });
});

test('grading counts the calls per tool, the calls that failed and the calls that were denied', () => {
  const failed: ToolCall = { ...call('Read', {}), isError: true };

  assert.deepEqual(
    grading([failed, call('Read', {}), call('Bash', {}, true)], [], [])
      .execution_metrics,
    {
      tool_calls: { Read: 2, Bash: 1 },
      total_tool_calls: 3,
      errors_encountered: 2,
      permission_denials: 1,
    },
  );
});

test('isExpectation takes a text, a pass and evidence; listed refuses a list with anything else', () => {
  const expectation = { text: 't', passed: true, evidence: 'e' };

  assert.deepEqual(
    [
      expectation,
      { ...expectation, text: 1 },
      { ...expectation, passed: 'yes' },
      { ...expectation, evidence: null },
      null,
    ].map((value) => isExpectation(value)),
    [true, false, false, false, false],
  );
  assert.deepEqual(listed([expectation], isExpectation, 'f.json'), [
    expectation,
  ]);
  ['x', [expectation, 'x']].forEach((value) => {
    assert.throws(() => listed(value, isExpectation, 'f.json'), {
      message: 'f.json is not a list of the expected records',
    });
  });
});

const testsPass: Assertion = {
  type: 'check',
  name: 'tests-pass',
  text: 'The tests pass.',
  withOnly: false,
  command: ['node', '--test'],
};

test('grading passes a check whose command exited 0 after the session, with its last output line', () => {
  const graded = grading([], [testsPass], [], {
    sessionError: null,
    checks: { 'tests-pass': { status: 0, output: 'ℹ tests 4\nℹ fail 0\n' } },
  });

  assert.deepEqual(graded.expectations, [
    {
      name: 'tests-pass',
      text: 'The tests pass.',
      withOnly: false,
      passed: true,
      evidence: 'node --test exited 0: ℹ fail 0',
    },
  ]);
});

test('grading fails a check that exited otherwise, or that never ran, and says which', () => {
  const evidence = (checks: CheckResults) =>
    grading([], [testsPass], [], {
      sessionError: null,
      checks,
    }).expectations.map(({ passed, evidence }) => [passed, evidence]);

  assert.deepEqual(
    [
      ...evidence({ 'tests-pass': { status: 1, output: 'ℹ fail 2\n\n' } }),
      ...evidence({
        'tests-pass': { status: null, output: 'spawn node ENOENT' },
      }),
      ...evidence({}),
    ],
    [
      [false, 'node --test exited 1: ℹ fail 2'],
      [false, 'node --test did not finish: spawn node ENOENT'],
      [
        false,
        'node --test never ran: the run recorded no result for this check',
      ],
    ],
  );
});

test('grading fails every assertion with the reason when the session gave no result', () => {
  const graded = grading([], [hotspots, judged], [], {
    sessionError: 'It timed out.',
    checks: {},
  });

  assert.deepEqual(
    [
      graded.expectations.map(({ passed, evidence }) => [passed, evidence]),
      graded.summary,
      graded.session_error,
    ],
    [
      [
        [false, 'It timed out.'],
        [false, 'It timed out.'],
      ],
      { passed: 0, failed: 2, total: 2, pass_rate: 0 },
      'It timed out.',
    ],
  );
});

test('timing sums the tokens of every model and rounds seconds and cost', () => {
  const output = slimOutput({
    ms: 2600,
    stdout: JSON.stringify({
      type: 'result',
      num_turns: 4,
      total_cost_usd: 0.123,
      modelUsage: {
        a: {
          inputTokens: 1,
          outputTokens: 2,
          cacheReadInputTokens: 3,
          cacheCreationInputTokens: 4,
        },
        b: { inputTokens: 10 },
      },
    }),
  });

  assert.deepEqual(timing(output), {
    total_tokens: 20,
    total_duration_seconds: 3,
    total_cost_usd: 0.12,
    turns: 4,
  });
});

test('timing rounds to whole seconds and whole cents', () => {
  const timed = (ms: number, cost: number) =>
    timing(
      slimOutput({
        ms,
        stdout: JSON.stringify({ type: 'result', total_cost_usd: cost }),
      }),
    );

  assert.deepEqual(
    [timed(1500, 0.125), timed(1499, 0)].map(
      ({ total_duration_seconds: seconds, total_cost_usd: cost }) => [
        seconds,
        cost,
      ],
    ),
    [
      [2, 0.13],
      [1, 0],
    ],
  );
});

test('a session that printed no result line counts no tokens, no cost and no turns', () => {
  assert.deepEqual(timing(slimOutput({ ms: 2000, stdout: '' })), {
    total_tokens: 0,
    total_duration_seconds: 2,
    total_cost_usd: 0,
    turns: 0,
  });
});

interface RunShape {
  readonly config?: string;
  readonly stdout?: string;
  readonly transcript?: boolean;
  readonly callResult?: string;
}

// A run folder of an iteration with a plugin arm and a no-plugin arm, with its transcript under projects/ unless left
// out.
function run({
  config = 'with_plugin',
  stdout,
  transcript = true,
  callResult = 'ok',
}: RunShape = {}) {
  const root = mkdtempSync(join(tmpdir(), 'eval-grade-')).replaceAll('\\', '/');
  const iteration = `${root}/iteration-1`;
  const projects = `${root}/projects`;
  const evalDir = `${iteration}/eval-real-audit-measured-opus`;
  const runDir = `${evalDir}/${config}/run-1`;
  mkdirSync(`${runDir}/outputs`, { recursive: true });
  mkdirSync(`${projects}/-work-abc`, { recursive: true });
  writeIteration(root, iteration, evalDir);
  writeResult(runDir, stdout);

  if (transcript) {
    writeTranscript(projects, callResult);
  }

  return { runDir, projects, root };
}

// iteration.json with a plugin arm and a no-plugin arm, and the case's eval_metadata.json.
function writeIteration(
  root: string,
  iteration: string,
  evalDir: string,
): void {
  writeFileSync(
    `${evalDir}/eval_metadata.json`,
    JSON.stringify({
      eval_id: 1,
      eval_name: 'real-audit-measured',
      prompt: 'Audit this.',
      allowed_tools: ['Bash'],
      max_turns: null,
      assertions: [hotspots, judged],
    }),
  );
  writeFileSync(
    `${iteration}/iteration.json`,
    JSON.stringify({
      configs: {
        with_plugin: { plugin: `${root}/plugin` },
        without_plugin: { plugin: null },
      },
      models: ['opus'],
      runs: 1,
      cases: ['evals/oodour-real/real-audit-measured'],
    }),
  );
}

// The run-slim output file of a session s1 in /work/abc, with the given stdout or a finished one.
function writeResult(runDir: string, stdout: string | undefined): void {
  writeFileSync(
    `${runDir}/outputs/result.json`,
    JSON.stringify({
      cwd: '/work/abc',
      ms: 2000,
      stdout:
        stdout ??
        JSON.stringify({
          type: 'result',
          session_id: 's1',
          num_turns: 3,
          total_cost_usd: 0.5,
          result: 'Refactor X.',
        }),
    }),
  );
}

// The transcript of session s1, ending in a newline as Claude Code writes it: one Bash call to the hot-spot command, and
// its result.
function writeTranscript(projects: string, callResult: string): void {
  writeFileSync(
    `${projects}/-work-abc/s1.jsonl`,
    [
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 't',
              name: 'Bash',
              input: { command: 'node "x/oodour.ts" hotspots -- src' },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 't', content: callResult },
          ],
        },
      }),
      '',
    ].join('\n'),
  );
}

function gradingOf(runDir: string) {
  return parseGrading(
    JSON.parse(readFileSync(`${runDir}/grading.json`, 'utf8')),
    'grading.json',
  );
}

function timingOf(runDir: string) {
  return parseTiming(
    JSON.parse(readFileSync(`${runDir}/timing.json`, 'utf8')),
    'timing.json',
  );
}

function callCountOf(runDir: string): number {
  return readFileSync(`${runDir}/outputs/calls.jsonl`, 'utf8')
    .split('\n')
    .filter(Boolean).length;
}

test('gradeRunDir grades a check from the results the run wrote to outputs/checks.json', () => {
  const { runDir, projects } = run();
  const evalDir = dirname(dirname(runDir));
  writeEvalMetadata(evalDir, {
    ...readEvalMetadata(evalDir),
    assertions: [testsPass],
  });
  writeFileSync(
    `${runDir}/outputs/checks.json`,
    JSON.stringify({ 'tests-pass': { status: 0, output: 'ℹ fail 0' } }),
  );

  gradeRunDir(runDir, projects);

  assert.deepEqual(
    gradingOf(runDir).expectations.map(({ name, passed }) => [name, passed]),
    [['tests-pass', true]],
  );
});

test('gradeRunDir refuses a checks.json that is not a record of exit statuses and output', () => {
  const refusals = [
    [],
    { 'tests-pass': { status: '0', output: '' } },
    { 'tests-pass': { status: 0 } },
  ].map((checks) => {
    const { runDir, projects } = run();
    writeFileSync(`${runDir}/outputs/checks.json`, JSON.stringify(checks));

    try {
      gradeRunDir(runDir, projects);

      return 'graded';
    } catch (error) {
      return (
        error instanceof Error &&
        error.message.endsWith('is not a record of check results')
      );
    }
  });

  assert.deepEqual(refusals, [true, true, true]);
});

test('gradeRunDir writes timing, calls, final report and grading from the run output and transcript', () => {
  const { runDir, projects } = run();
  writeFileSync(
    `${runDir}/llm-grades.json`,
    JSON.stringify([{ text: judged.text, passed: true, evidence: 'e' }]),
  );

  gradeRunDir(runDir, projects);

  assert.deepEqual(
    [
      timingOf(runDir),
      gradingOf(runDir).expectations.map(({ name, passed }) => [name, passed]),
      callCountOf(runDir),
      readFileSync(`${runDir}/outputs/final.md`, 'utf8'),
    ],
    [
      {
        total_tokens: 0,
        total_duration_seconds: 2,
        total_cost_usd: 0.5,
        turns: 3,
      },
      [
        ['ran-hotspots', true],
        ['c1', true],
      ],
      1,
      'Refactor X.\n',
    ],
  );
});

test('gradeRunDir leaves the with-only graders out of a run without a plugin', () => {
  const { runDir, projects } = run({ config: 'without_plugin' });

  gradeRunDir(runDir, projects);

  assert.deepEqual(
    gradingOf(runDir).expectations.map(({ name }) => name),
    [],
  );
  assert.deepEqual(gradingOf(runDir).user_notes_summary.needs_review, [
    `not judged: ${judged.text}`,
  ]);
});

// Grades a run with the given stdout and gives its failed count and session error.
function gradedFailure(stdout: string): readonly [number, string | null] {
  const { runDir, projects } = run({ stdout });

  gradeRunDir(runDir, projects);

  const graded = gradingOf(runDir);

  return [graded.summary.failed, graded.session_error];
}

test('gradeRunDir fails every grader of a run with no session id, no result line or no output at all', () => {
  const noResult = 'The session printed no result: it timed out or crashed.';

  assert.deepEqual(
    [
      '',
      JSON.stringify({ type: 'result', result: 'Done.' }),
      JSON.stringify({ type: 'system', session_id: 's1' }),
    ].map(gradedFailure),
    [
      [2, noResult],
      [2, noResult],
      [2, noResult],
    ],
  );
});

test('gradeRunDir fails every grader of a run the usage limit stopped', () => {
  const stdout = JSON.stringify({
    type: 'result',
    session_id: 's1',
    is_error: true,
    result: "You've hit your limit",
  });

  assert.deepEqual(gradedFailure(stdout), [
    2,
    'The usage limit stopped the session: rerun it once the limit resets.',
  ]);
});

test('gradeRunDir fails every grader of a run auto mode could not check', () => {
  const stdout = JSON.stringify({
    type: 'result',
    session_id: 's1',
    is_error: true,
    result:
      'Auto mode could not evaluate this action and is blocking it for safety',
  });

  assert.deepEqual(gradedFailure(stdout), [
    2,
    'Auto mode could not check an action, so the session ended in an error: rerun it.',
  ]);
});

test('gradeRunDir writes a placeholder final report for a run that printed no result', () => {
  const { runDir, projects } = run({ stdout: '' });

  gradeRunDir(runDir, projects);

  assert.equal(
    readFileSync(`${runDir}/outputs/final.md`, 'utf8'),
    '(no result: the session printed none)\n',
  );
});

test('gradeRunDir writes each call to calls.jsonl, numbered from 1, with its result cut to 2000 characters', () => {
  const callResult = `a${'x'.repeat(2499)}`;
  const { runDir, projects } = run({ callResult });
  const second = { type: 'tool_use', id: 'u', name: 'Read', input: {} };

  appendFileSync(
    `${projects}/-work-abc/s1.jsonl`,
    `${JSON.stringify({ type: 'assistant', message: { content: [second] } })}\n`,
  );
  gradeRunDir(runDir, projects);

  assert.equal(
    readFileSync(`${runDir}/outputs/calls.jsonl`, 'utf8'),
    callLine(
      1,
      'Bash',
      { command: 'node "x/oodour.ts" hotspots -- src' },
      callResult.slice(0, 2000),
    ) + callLine(2, 'Read', {}),
  );
});

// A line of calls.jsonl for a call of the main agent that was neither an error nor denied.
function callLine(
  index: number,
  name: string,
  input: object,
  result = '',
): string {
  const line = {
    index,
    agent: 'main',
    name,
    input,
    result,
    isError: false,
    denied: false,
  };

  return `${JSON.stringify(line)}\n`;
}

test('gradeRunDir refuses a run without its output file, a configuration iteration.json does not name, or bad graders', () => {
  const missing = run();
  const unnamed = run({ config: 'other_plugin' });
  const badGraders = run();

  rmSync(`${missing.runDir}/outputs/result.json`);
  writeFileSync(
    `${dirname(dirname(badGraders.runDir))}/eval_metadata.json`,
    JSON.stringify({ assertions: 'all' }),
  );

  assert.throws(
    () => {
      gradeRunDir(missing.runDir, missing.projects);
    },
    {
      message: `${resultFile(missing.runDir)} is missing; run the case first`,
    },
  );
  assert.throws(
    () => {
      gradeRunDir(unnamed.runDir, unnamed.projects);
    },
    {
      message: `${unnamed.runDir}: iteration.json names no configuration other_plugin`,
    },
  );
  assert.throws(() => {
    gradeRunDir(badGraders.runDir, badGraders.projects);
  }, /eval_metadata\.json is not the case metadata eval-run\.ts setup writes; run setup again$/);
});

test('the command grades each run folder it names against the transcripts in ~/.claude/projects', () => {
  const { runDir, root } = run({ transcript: false });
  mkdirSync(`${root}/.claude/projects/-work-abc`, { recursive: true });
  writeTranscript(`${root}/.claude/projects`, 'ok');

  const graded = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'eval-grade.ts'), runDir],
    {
      encoding: 'utf8',
      env: { ...process.env, HOME: root, USERPROFILE: root },
    },
  );

  assert.deepEqual(
    [graded.status, graded.stderr, gradingOf(runDir).summary.total],
    [0, '', 1],
  );
});

test('importing the grader grades nothing, whatever the command line holds', async () => {
  const { runDir } = run();
  const { argv } = process;
  const library = './eval-grade.ts?library';

  process.argv = [...argv.slice(0, 2), runDir];

  try {
    await import(library);
  } finally {
    process.argv = argv;
  }

  assert.equal(existsSync(`${runDir}/grading.json`), false);
});

test('gradeRunDir refuses a run whose transcript is missing, which would grade as a run with no calls', () => {
  const { runDir, projects } = run({ transcript: false });

  assert.throws(() => {
    gradeRunDir(runDir, projects);
  }, /no transcript for session s1 /);
});

test('parseGrading refuses a file that is not a grading', () => {
  assert.throws(
    () => parseGrading({ expectations: [] }, 'g.json'),
    /g.json is not a grading/,
  );
  assert.ok(isRecord(grading([], [], [])));
});

function refusal(run: () => unknown): string {
  try {
    run();

    return 'accepted';
  } catch (error) {
    return error instanceof Error ? error.message : 'not an Error';
  }
}

// A grading of one Read call and one passed judged assertion.
const validGrading = grading(
  [call('Read', {})],
  [judged],
  [[{ text: judged.text, passed: true, evidence: 'e' }]],
);

// What parseGrading says of each value: 'accepted', or its error message.
function gradingVerdicts(values: readonly unknown[]): string[] {
  return values.map((value) => refusal(() => parseGrading(value, 'g.json')));
}

const notAGrading =
  "g.json is not a grading in the grader's schema; grade the run again";

test('parseGrading takes a grading with or without a session error, and refuses a value that is no record', () => {
  assert.deepEqual(
    gradingVerdicts([
      validGrading,
      { ...validGrading, session_error: 'Stopped.' },
      'grading',
      { ...validGrading, session_error: 3 },
    ]),
    ['accepted', 'accepted', notAGrading, notAGrading],
  );
});

test('parseGrading refuses expectations that are no list or lack a field of a graded expectation', () => {
  const [expectation] = validGrading.expectations;

  assert.deepEqual(
    gradingVerdicts(
      [
        'none',
        [{ ...expectation, name: 3 }],
        [{ ...expectation, withOnly: 'no' }],
        [{ name: 'c1', withOnly: false }],
      ].map((expectations) => ({ ...validGrading, expectations })),
    ),
    [notAGrading, notAGrading, notAGrading, notAGrading],
  );
});

test('parseGrading refuses a summary that is missing, lacks a count or has one that is no number', () => {
  const { summary } = validGrading;
  const { passed, failed, total } = summary;

  assert.deepEqual(
    gradingVerdicts(
      [undefined, { passed, failed, total }, { ...summary, total: '1' }].map(
        (changed) => ({ ...validGrading, summary: changed }),
      ),
    ),
    [notAGrading, notAGrading, notAGrading],
  );
});

test('parseGrading refuses execution metrics without a total or with a tool count that is no number', () => {
  const { execution_metrics: metrics } = validGrading;
  const { tool_calls: toolCalls } = metrics;

  assert.deepEqual(
    gradingVerdicts(
      [
        { tool_calls: toolCalls, errors_encountered: 0, permission_denials: 0 },
        { ...metrics, tool_calls: { Read: 'x' } },
      ].map((changed) => ({ ...validGrading, execution_metrics: changed })),
    ),
    [notAGrading, notAGrading],
  );
});

test('parseGrading refuses user notes that are missing or hold anything but lists of strings', () => {
  const { user_notes_summary: notes } = validGrading;

  assert.deepEqual(
    gradingVerdicts(
      [
        null,
        { ...notes, needs_review: 'x' },
        { ...notes, workarounds: [3] },
        { uncertainties: [] },
      ].map((changed) => ({ ...validGrading, user_notes_summary: changed })),
    ),
    [notAGrading, notAGrading, notAGrading, notAGrading],
  );
});

test('parseTiming takes a timing only when every count is a number', () => {
  const valid = {
    total_tokens: 1,
    total_duration_seconds: 2,
    total_cost_usd: 0.5,
    turns: 3,
  };
  const variants = [
    valid,
    null,
    { total_tokens: 1 },
    { ...valid, turns: '3' },
    { ...valid, total_tokens: '1', total_duration_seconds: '2' },
  ];
  const refused =
    "t.json is not a timing in the grader's schema; grade the run again";

  assert.deepEqual(
    variants.map((variant) => refusal(() => parseTiming(variant, 't.json'))),
    ['accepted', refused, refused, refused, refused],
  );
});
