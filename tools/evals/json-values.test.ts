import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  isListOf,
  isNonEmptyListOf,
  isRecord,
  isString,
  writeJson,
} from './json-values.ts';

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

test('isListOf takes a list whose every item passes, the empty list included, and nothing else', () => {
  assert.deepEqual(
    [['a', 'b'], [], ['a', 1], 'a', { 0: 'a' }].map((value) =>
      isListOf(value, isString),
    ),
    [true, true, false, false, false],
  );
});

test('isNonEmptyListOf takes what isListOf takes, except the empty list', () => {
  assert.deepEqual(
    [['a'], [], [1], 'a'].map((value) => isNonEmptyListOf(value, isString)),
    [true, false, false, false],
  );
});
