import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  gradeRunDir,
  grading,
  parseGrading,
  parseTiming,
  timing,
  toolUsedVerdict,
} from './eval-grade.ts';
import { isRecord, type Assertion } from './eval-layout.ts';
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
  name: 'ran-hotspots',
  text: 'The hot-spot command ran.',
  withOnly: true,
  toolUsed: hotspotsCheck,
};
const judged: Assertion = {
  name: 'c1',
  text: 'PASS if: it ranks the reporters.',
  withOnly: false,
  toolUsed: null,
};

test('toolUsedVerdict counts the matching calls that ran against the bounds and names them', () => {
  const calls = [
    call('Read', { file_path: 'a.ts' }),
    call('Bash', { command: 'node "P/scripts/oodour.ts" hotspots -- src' }),
    call(
      'Bash',
      { command: 'node "P/scripts/oodour.ts" hotspots -- lib' },
      true,
    ),
  ];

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
        evidence: '1 matching Bash call(s), wanted at least 1: #2 main',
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

test('grading fails every assertion with the reason when the session gave no result', () => {
  const graded = grading([], [hotspots, judged], [], 'It timed out.');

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

interface RunShape {
  readonly config?: string;
  readonly stdout?: string;
  readonly transcript?: boolean;
}

// A run folder of an iteration with a plugin arm and a no-plugin arm, with its transcript under projects/ unless left
// out.
function run({
  config = 'with_plugin',
  stdout,
  transcript = true,
}: RunShape = {}) {
  const root = mkdtempSync(join(tmpdir(), 'eval-grade-')).replaceAll('\\', '/');
  const iteration = `${root}/iteration-1`;
  const projects = `${root}/projects`;
  const evalDir = `${iteration}/eval-real-audit-measured-opus`;
  const runDir = `${evalDir}/${config}/run-1`;
  mkdirSync(`${runDir}/outputs`, { recursive: true });
  mkdirSync(`${projects}/D--work-abc`, { recursive: true });
  writeIteration(root, iteration, evalDir);
  writeResult(runDir, stdout);

  if (transcript) {
    writeTranscript(projects);
  }

  return { runDir, projects };
}

// iteration.json with a plugin arm and a no-plugin arm, and the case's eval_metadata.json.
function writeIteration(
  root: string,
  iteration: string,
  evalDir: string,
): void {
  writeFileSync(
    `${evalDir}/eval_metadata.json`,
    JSON.stringify({ eval_id: 1, assertions: [hotspots, judged] }),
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

// The run-slim output file of a session s1 in D:\work\abc, with the given stdout or a finished one.
function writeResult(runDir: string, stdout: string | undefined): void {
  writeFileSync(
    `${runDir}/outputs/result.json`,
    JSON.stringify({
      cwd: 'D:\\work\\abc',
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

// The transcript of session s1: one Bash call to the hot-spot command, and its result.
function writeTranscript(projects: string): void {
  writeFileSync(
    `${projects}/D--work-abc/s1.jsonl`,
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
          content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }],
        },
      }),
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

test('gradeRunDir fails every grader of a run that printed no result or that the usage limit stopped', () => {
  const unfinished = run({ stdout: '' });
  const limited = run({
    stdout: JSON.stringify({
      type: 'result',
      session_id: 's1',
      is_error: true,
      result: "You've hit your limit",
    }),
  });

  gradeRunDir(unfinished.runDir, unfinished.projects);
  gradeRunDir(limited.runDir, limited.projects);

  assert.deepEqual(
    [unfinished, limited].map(({ runDir }) => {
      const graded = gradingOf(runDir);

      return [graded.summary.failed, graded.session_error?.split(':')[0]];
    }),
    [
      [2, 'The session printed no result'],
      [2, 'The usage limit stopped the session'],
    ],
  );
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
