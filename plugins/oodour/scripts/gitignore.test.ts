import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ignoreFileIn, isFileIgnored } from './gitignore.ts';
import { ignoresCase } from './host.ts';

test('names differ by case on Linux only, as Git sets up a repository on Windows and macOS to ignore it', () => {
  assert.deepEqual(
    (['win32', 'darwin', 'linux'] as const).map((platform) =>
      ignoresCase(platform),
    ),
    [true, true, false],
  );
});

test("an ignore file's rule matches a name in another case only where case is ignored", () => {
  assert.deepEqual(
    [true, false].map((caseIgnored) =>
      isFileIgnored(
        [ignoreFileIn('', 'case.ts\n', { ignoresCase: caseIgnored })],
        'Case.ts',
      ),
    ),
    [true, false],
  );
});
