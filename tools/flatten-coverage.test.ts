import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { flattenCoverage } from './flatten-coverage.ts';
import { tempDir } from './temp-dir.ts';

function projectCoverage(
  root: string,
  project: string,
  files: Readonly<Record<string, string>>,
): void {
  mkdirSync(join(root, project), { recursive: true });

  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, project, name), text);
  }
}

test("copies every project's coverage files into one folder, each named after its project", () => {
  const from = tempDir('flatten-from-');
  const to = join(tempDir('flatten-to-'), 'all');
  projectCoverage(from, 'core', { 'coverage-1-2-0.json': '{"core":1}' });
  projectCoverage(from, 'cli', { 'coverage-1-2-0.json': '{"cli":1}' });

  flattenCoverage(from, to);

  assert.deepEqual(readdirSync(to).sort(), [
    'cli-coverage-1-2-0.json',
    'core-coverage-1-2-0.json',
  ]);
  assert.equal(
    readFileSync(join(to, 'core-coverage-1-2-0.json'), 'utf8'),
    '{"core":1}',
  );
});

test('leaves out files that are not JSON', () => {
  const from = tempDir('flatten-from-');
  const to = join(tempDir('flatten-to-'), 'all');
  projectCoverage(from, 'core', {
    'coverage-1-2-0.json': '{}',
    'notes.txt': 'x',
  });

  flattenCoverage(from, to);

  assert.deepEqual(readdirSync(to), ['core-coverage-1-2-0.json']);
});

test('empties the folder first, so coverage from an earlier run does not count', () => {
  const from = tempDir('flatten-from-');
  const to = join(tempDir('flatten-to-'), 'all');
  mkdirSync(to);
  writeFileSync(join(to, 'old-coverage.json'), '{}');
  projectCoverage(from, 'core', { 'coverage-1-2-0.json': '{}' });

  flattenCoverage(from, to);

  assert.deepEqual(readdirSync(to), ['core-coverage-1-2-0.json']);
});

test('fails when no project wrote coverage, rather than gating on none', () => {
  const from = tempDir('flatten-from-');
  const to = join(tempDir('flatten-to-'), 'all');

  assert.throws(() => {
    flattenCoverage(from, to);
  }, /no coverage files/);
});
