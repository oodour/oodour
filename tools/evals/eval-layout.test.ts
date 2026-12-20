import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  configOf,
  gradedRuns,
  isAssertion,
  isCheck,
  isCheckResult,
  isJudged,
  iterationOf,
  metadataFile,
  readEvalMetadata,
  readIteration,
  tagged,
  writeEvalMetadata,
} from './eval-layout.ts';

function iterationWith(description: unknown): string {
  const iteration = mkdtempSync(join(tmpdir(), 'eval-layout-'));
  writeFileSync(join(iteration, 'iteration.json'), JSON.stringify(description));

  return iteration;
}

const slashed = (path: string): string => resolve(path).replaceAll('\\', '/');

test('readIteration gives the configurations in file order with absolute plugin paths or null, the models, runs and cases', () => {
  const iteration = iterationWith({
    configs: {
      with_plugin: { plugin: 'plugins\\oodour' },
      without_plugin: { plugin: null },
    },
    models: ['claude-sonnet-5-5', 'claude-opus-5-5'],
    runs: { 'claude-sonnet-5-5': 5, 'claude-opus-5-5': 3 },
    cases: ['evals/oodour/audit-hot-spots'],
  });

  assert.deepEqual(readIteration(iteration), {
    configs: { with_plugin: slashed('plugins/oodour'), without_plugin: null },
    models: ['claude-sonnet-5-5', 'claude-opus-5-5'],
    runs: { 'claude-sonnet-5-5': 5, 'claude-opus-5-5': 3 },
    cases: [slashed('evals/oodour/audit-hot-spots')],
  });
});

function readsIteration(description: unknown): boolean {
  try {
    readIteration(iterationWith(description));

    return true;
  } catch {
    return false;
  }
}

const good = {
  configs: { a: { plugin: 'p' } },
  models: ['m'],
  runs: 1,
  cases: ['c'],
};

const broken = [
  { ...good, configs: {} },
  { ...good, configs: { a: {} } },
  { ...good, configs: { a: { plugin: 'p' }, b: { plugin: 3 } } },
  { ...good, models: [] },
  { ...good, models: ['m', 4] },
  { ...good, runs: 0 },
  { ...good, runs: 1.5 },
  { ...good, runs: { other: 3 } },
  { ...good, cases: [] },
  { configs: good.configs, models: good.models, runs: 1 },
];

test('readIteration refuses a file without configs, models, whole runs or cases, or a configuration without a plugin key', () => {
  assert.deepEqual(readIteration(iterationWith(good)).runs, { m: 1 });
  assert.deepEqual(broken.filter(readsIteration), []);

  const iteration = iterationWith({ ...good, cases: [] });

  assert.throws(() => readIteration(iteration), {
    message: `${iteration}/iteration.json needs configs (name -> {plugin: <folder> | null}), models, runs (a count, or a count per model) and cases`,
  });
});

const check = { tool: 'Skill', inputMatch: null, min: 1, max: null };

test('isAssertion takes a named grader text with its arm and a tool_used check or null', () => {
  const assertion = { name: 's', text: 'a', withOnly: true };

  assert.deepEqual(
    [
      { ...assertion, toolUsed: null },
      { ...assertion, toolUsed: check },
      { ...assertion, toolUsed: { ...check, inputMatch: 'x', max: 2 } },
    ].map((value) => isAssertion(value)),
    [true, true, true],
  );
});

test('isAssertion refuses a tool_used check with a field of the wrong type', () => {
  assert.deepEqual(
    [
      { ...check, min: '1' },
      { ...check, tool: 3 },
      { ...check, inputMatch: 3 },
      { ...check, max: '2' },
      'Skill',
    ].map((toolUsed) =>
      isAssertion({ name: 's', text: 'a', withOnly: true, toolUsed }),
    ),
    [false, false, false, false, false],
  );
});

test('a check grader goes to no judge; an llm grader does', () => {
  const grader = { name: 'tests-pass', text: 'a', withOnly: false };

  assert.deepEqual(
    [
      { ...grader, toolUsed: null, command: ['node', '--test'] },
      { ...grader, toolUsed: null },
    ].map((assertion) => isJudged(assertion)),
    [false, true],
  );
});

test('isCheck tells a check grader from a tool_used or llm grader', () => {
  const grader = { name: 'tests-pass', text: 'a', withOnly: false };

  assert.deepEqual(
    [
      { ...grader, toolUsed: null, command: ['node', '--test'] },
      { ...grader, toolUsed: null },
      {
        ...grader,
        toolUsed: { tool: 'Read', inputMatch: null, min: 1, max: null },
      },
    ].map((assertion) => isCheck(assertion)),
    [true, false, false],
  );
});

test('isAssertion refuses a grader that holds both a tool_used check and a command', () => {
  assert.equal(
    isAssertion({
      name: 'mixed',
      text: 'a',
      withOnly: false,
      toolUsed: { tool: 'Read', inputMatch: null, min: 1, max: null },
      command: ['node', '--test'],
    }),
    false,
  );
});

test('isAssertion takes a check grader with a list of strings for its command, and refuses any other command', () => {
  const grader = {
    name: 'tests-pass',
    text: 'a',
    withOnly: false,
    toolUsed: null,
  };

  assert.deepEqual(
    [['node', '--test'], ['node'], [], ['node', 3], 'node --test'].map(
      (command) => isAssertion({ ...grader, command }),
    ),
    [true, true, false, false, false],
  );
});

test('isCheckResult takes an exit status or null with the output, and refuses any other status or a missing output', () => {
  assert.deepEqual(
    [
      { status: 0, output: '' },
      { status: null, output: 'spawn node ENOENT' },
      { status: '0', output: '' },
      { output: '' },
      { status: 1 },
      'exited 0',
    ].map((value) => isCheckResult(value)),
    [true, true, false, false, false, false],
  );
});

test('isAssertion refuses a grader without its name, text or arm', () => {
  assert.deepEqual(
    [
      { name: 'c1', text: 'a', toolUsed: null },
      { name: 'c1', withOnly: false, toolUsed: null },
      { text: 'a', withOnly: false, toolUsed: null },
      'a',
    ].map((value) => isAssertion(value)),
    [false, false, false, false],
  );
});

const tool = { tool: 'Read', inputMatch: null, min: 1, max: null };

const taggedGraders = {
  llm: { type: 'llm', name: 'g', text: 'a', withOnly: false, toolUsed: null },
  tool_used: {
    type: 'tool_used',
    name: 'g',
    text: 'a',
    withOnly: false,
    toolUsed: tool,
  },
  check: {
    type: 'check',
    name: 'g',
    text: 'a',
    withOnly: false,
    toolUsed: null,
    command: ['node', '--test'],
  },
} as const;

test('isAssertion takes a grader of each kind its tag names, and refuses an unknown tag', () => {
  assert.deepEqual(
    [
      ...Object.values(taggedGraders),
      { ...taggedGraders.llm, type: 'regex' },
      { ...taggedGraders.llm, type: null },
    ].map((value) => isAssertion(value)),
    [true, true, true, false, false],
  );
});

test('isAssertion refuses a grader whose fields are those of another kind than its tag names', () => {
  assert.deepEqual(
    [
      { ...taggedGraders.llm, type: 'tool_used' },
      { ...taggedGraders.llm, type: 'check' },
      { ...taggedGraders.tool_used, type: 'llm' },
      { ...taggedGraders.check, type: 'llm' },
      { ...taggedGraders.check, type: 'tool_used' },
    ].map((value) => isAssertion(value)),
    [false, false, false, false, false],
  );
});

test('tagged keeps a grader tag, and gives one read before the tag the kind its fields tell', () => {
  const grader = { name: 'g', text: 'a', withOnly: false };
  const untagged = [
    { ...grader, toolUsed: null },
    { ...grader, toolUsed: tool },
    { ...grader, toolUsed: null, command: ['node', '--test'] },
  ];

  assert.deepEqual(
    [...Object.values(taggedGraders), ...untagged].map(
      (assertion) => tagged(assertion).type,
    ),
    ['llm', 'tool_used', 'check', 'llm', 'tool_used', 'check'],
  );
});

const metadata = {
  eval_id: 1,
  eval_name: 'demeter-chain',
  prompt: 'Review this.',
  allowed_tools: ['Read'],
  max_turns: null,
  assertions: [{ name: 'c1', text: 'a', withOnly: false, toolUsed: null }],
};

function readsMetadata(value: unknown): boolean {
  const evalDir = mkdtempSync(join(tmpdir(), 'eval-layout-'));
  writeFileSync(metadataFile(evalDir), JSON.stringify(value));

  try {
    readEvalMetadata(evalDir);

    return true;
  } catch {
    return false;
  }
}

test('readEvalMetadata gives back what writeEvalMetadata wrote, and refuses a file without any one field', () => {
  const evalDir = join(mkdtempSync(join(tmpdir(), 'eval-layout-')), 'eval-x');
  writeEvalMetadata(evalDir, { ...metadata, max_turns: 6 });

  assert.deepEqual(readEvalMetadata(evalDir), { ...metadata, max_turns: 6 });
  assert.deepEqual(
    [
      metadata,
      { ...metadata, eval_id: '1' },
      { ...metadata, eval_name: 1 },
      { ...metadata, prompt: null },
      { ...metadata, allowed_tools: [1] },
      { ...metadata, max_turns: '6' },
      { ...metadata, assertions: [{ name: 'c1' }] },
      [],
    ].map(readsMetadata),
    [true, false, false, false, false, false, false, false],
  );
});

test('writeEvalMetadata writes each grader tag into eval_metadata.json', () => {
  const evalDir = join(mkdtempSync(join(tmpdir(), 'eval-layout-')), 'eval-x');
  writeEvalMetadata(evalDir, {
    ...metadata,
    assertions: Object.values(taggedGraders),
  });

  assert.deepEqual(
    readEvalMetadata(evalDir).assertions.map(({ type }) => type),
    ['llm', 'tool_used', 'check'],
  );
});

test('gradedRuns lists the graded run folders of every eval folder and configuration, with their run numbers', () => {
  const iteration = mkdtempSync(join(tmpdir(), 'eval-layout-'));
  const graded = [
    'eval-demeter-chain-opus/with_plugin/run-2',
    'eval-demeter-chain-opus/without_plugin/run-1',
  ];
  [...graded, 'eval-demeter-chain-opus/with_plugin/run-3'].forEach((run) => {
    mkdirSync(join(iteration, run), { recursive: true });
  });
  graded.forEach((run) => {
    writeFileSync(join(iteration, run, 'grading.json'), '{}');
  });

  assert.deepEqual(gradedRuns(iteration), [
    {
      evalName: 'eval-demeter-chain-opus',
      config: 'with_plugin',
      run: 2,
      runDir: join(iteration, graded[0] ?? ''),
    },
    {
      evalName: 'eval-demeter-chain-opus',
      config: 'without_plugin',
      run: 1,
      runDir: join(iteration, graded[1] ?? ''),
    },
  ]);
});

test('a run folder names its configuration and sits three levels below its iteration', () => {
  const runDir = '/it/eval-x-opus/with_plugin/run-1';

  assert.deepEqual(
    [configOf(runDir), iterationOf(runDir)],
    ['with_plugin', resolve('/it')],
  );
});
