import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isRecord, writeJson } from './json-values.ts';

test('writeJson indents by two spaces and ends the file with a newline', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'json-values-')), 'a.json');
  writeJson(file, { a: [1] });

  assert.equal(readFileSync(file, 'utf8'), '{\n  "a": [\n    1\n  ]\n}\n');
});

test('isRecord takes a plain object, not null, an array or a string', () => {
  assert.deepEqual(
    [{}, null, [], 'a'].map((value) => isRecord(value)),
    [true, false, false, false],
  );
});
