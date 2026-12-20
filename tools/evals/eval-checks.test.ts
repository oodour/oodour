import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEnvironment } from './eval-checks.ts';

test('checkEnvironment hands a check only the variables a program needs to start, never the runner secrets', () => {
  assert.deepEqual(
    checkEnvironment({
      Path: 'C:/bin',
      SystemRoot: 'C:/Windows',
      TEMP: 'C:/t',
      ANTHROPIC_API_KEY: 'secret',
      GH_TOKEN: 'secret',
    }),
    { Path: 'C:/bin', SystemRoot: 'C:/Windows', TEMP: 'C:/t' },
  );
});
