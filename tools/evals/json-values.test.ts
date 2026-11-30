import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRecord } from './json-values.ts';

test('isRecord takes a plain object, not null, an array or a string', () => {
  assert.deepEqual(
    [{}, null, [], 'a'].map((value) => isRecord(value)),
    [true, false, false, false],
  );
});
