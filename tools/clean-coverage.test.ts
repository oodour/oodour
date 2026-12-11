import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { muirTestEach } from '@muirjs/madrox-node-test';
import { cleanCoverage } from './clean-coverage.ts';
import { tempDir } from './temp-dir.ts';

function projectCoverage(root: string, project: string): void {
  mkdirSync(join(root, project), { recursive: true });
  writeFileSync(join(root, project, 'coverage-1-2-0.json'), '{}');
}

test("removes the project's coverage folder and leaves the other projects' folders", () => {
  const root = tempDir('clean-coverage-');
  projectCoverage(root, 'core');
  projectCoverage(root, 'cli');

  cleanCoverage(root, 'core');

  assert.deepEqual(readdirSync(root), ['cli']);
});

test('does nothing when the project has no coverage folder yet', () => {
  const root = tempDir('clean-coverage-');

  cleanCoverage(root, 'core');

  assert.deepEqual(readdirSync(root), []);
});

test('refuses a name that reaches outside the coverage folder or is not one folder inside it', async (context) => {
  const parent = tempDir('clean-coverage-');
  const root = join(parent, 'v8');
  projectCoverage(root, 'core');
  projectCoverage(parent, 'sibling');

  await muirTestEach([
    ['..', '..'],
    ['.', '.'],
    ['an empty name', ''],
    ['core/nested', 'core/nested'],
    ['../sibling', '../sibling'],
    ['an absolute path', parent],
  ])('refuses %s', { parent: context }, (_label, name: string) => {
    assert.throws(() => {
      cleanCoverage(root, name);
    }, /names no project folder/);
  });

  assert.ok(existsSync(join(root, 'core')));
  assert.ok(existsSync(join(parent, 'sibling')));
});

const script = join(import.meta.dirname, 'clean-coverage.ts');

test("the command removes the named project's folder under dist/coverage/v8 of the folder it runs in", () => {
  const cwd = tempDir('clean-coverage-');
  const root = join(cwd, 'dist', 'coverage', 'v8');
  projectCoverage(root, 'core');
  projectCoverage(root, 'cli');

  const run = spawnSync(process.execPath, [script, 'core'], {
    cwd,
    env: { ...process.env, NODE_V8_COVERAGE: '' },
  });

  assert.equal(run.status, 0);
  assert.deepEqual(readdirSync(root), ['cli']);
});

test('the command prints its usage and exits 2 without a project', () => {
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });

  assert.equal(run.status, 2);
  assert.equal(run.stderr, 'Usage: node tools/clean-coverage.ts <project>\n');
});
