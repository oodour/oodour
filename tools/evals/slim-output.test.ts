import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitStopped, slimOutput, uncheckedStopped } from './slim-output.ts';

test('slimOutput takes the session id from the init line when the session was stopped before its result line', () => {
  const stopped = {
    cwd: 'S:/work',
    ms: 5,
    stdout: [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's9' }),
      'not json',
      JSON.stringify({ type: 'assistant' }),
    ].join('\n'),
  };

  assert.deepEqual(slimOutput(stopped), {
    cwd: 'S:/work',
    ms: 5,
    result: null,
    session: 's9',
  });
});

test('limitStopped tells a session the usage limit ended at once from one that reported its work', () => {
  const ended = (text: string): ReturnType<typeof slimOutput> =>
    slimOutput({
      stdout: JSON.stringify({ type: 'result', is_error: true, result: text }),
    });

  assert.deepEqual(
    [
      limitStopped(ended("You've hit your 5-hour limit · resets 3:30pm")),
      limitStopped(ended('Refactor order-service.ts first.')),
      limitStopped(ended("Earlier: You've hit your limit; the audit is done.")),
    ],
    [true, false, false],
  );
});

test('uncheckedStopped tells an error that names auto mode from a reply that mentions it, a limit and no result', () => {
  const ended = (
    isError: boolean,
    text: string,
  ): ReturnType<typeof slimOutput> =>
    slimOutput({
      stdout: JSON.stringify({
        type: 'result',
        is_error: isError,
        result: text,
      }),
    });

  assert.deepEqual(
    [
      uncheckedStopped(ended(true, 'Auto mode is unavailable for this run')),
      uncheckedStopped(ended(false, 'The audit ran in auto mode.')),
      uncheckedStopped(ended(true, "You've hit your session limit")),
      uncheckedStopped(slimOutput({ stdout: '' })),
      uncheckedStopped(
        slimOutput({
          stdout: JSON.stringify({ type: 'result', is_error: true }),
        }),
      ),
    ],
    [true, false, false, false, false],
  );
});

test('slimOutput takes the last result line and session id, and no cwd or time from a file without them', () => {
  const result = (session: string): string =>
    JSON.stringify({ type: 'result', session_id: session, result: session });

  assert.deepEqual(
    slimOutput({ stdout: [result('s1'), result('s2')].join('\n') }),
    {
      cwd: null,
      ms: 0,
      result: { text: 's2', tokens: 0, costUsd: 0, turns: 0, isError: false },
      session: 's2',
    },
  );
});
