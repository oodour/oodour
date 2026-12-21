import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEnvironment } from './eval-checks.ts';

test('checkEnvironment hands a check only the variables a program needs to start, never the runner secrets', () => {
  const needed = {
    Path: 'C:/bin',
    PATHEXT: '.EXE',
    SystemRoot: 'C:/Windows',
    windir: 'C:/Windows',
    ComSpec: 'C:/Windows/cmd.exe',
    TEMP: 'C:/t',
    TMP: 'C:/t',
    TMPDIR: '/t',
    HOME: '/h',
    USERPROFILE: 'C:/h',
    LANG: 'C.UTF-8',
  };

  assert.deepEqual(
    checkEnvironment({
      ...needed,
      ANTHROPIC_API_KEY: 'secret',
      GH_TOKEN: 'secret',
    }),
    needed,
  );
});
