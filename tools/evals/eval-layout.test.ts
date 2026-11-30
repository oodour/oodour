import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  configOf,
  gradedRuns,
  isAssertion,
  iterationOf,
  readIteration,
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
      with_plugin: { plugin: 'plugins/oodour' },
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

test('readIteration refuses a file without configs, models, whole runs or cases, or a configuration without a plugin key', () => {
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

  assert.deepEqual(readIteration(iterationWith(good)).runs, { m: 1 });
  assert.deepEqual(
    broken.filter((description) => {
      try {
        readIteration(iterationWith(description));

        return true;
      } catch {
        return false;
      }
    }),
    [],
  );
});

test('isAssertion takes a named grader text with its arm and a tool_used check or null', () => {
  const check = { tool: 'Skill', inputMatch: null, min: 1, max: null };
  const values = [
    { name: 'c1', text: 'a', withOnly: false, toolUsed: null },
    { name: 's', text: 'a', withOnly: true, toolUsed: check },
    { name: 's', text: 'a', withOnly: true, toolUsed: { ...check, min: '1' } },
    { name: 'c1', text: 'a', toolUsed: null },
    { text: 'a', withOnly: false, toolUsed: null },
    'a',
  ];

  assert.deepEqual(
    values.map((value) => isAssertion(value)),
    [true, true, false, false, false, false],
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
  const runDir = 'D:/it/eval-x-opus/with_plugin/run-1';

  assert.deepEqual(
    [configOf(runDir), iterationOf(runDir)],
    ['with_plugin', resolve('D:/it')],
  );
});
