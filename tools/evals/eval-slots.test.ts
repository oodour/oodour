import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  runAll,
  slotMinutes,
  slotPace,
  type RunStatus,
  type SlotRun,
} from './eval-slots.ts';

const plan: readonly SlotRun[] = [1, 2, 3, 4].map((run) => ({
  runDir: `/it/iteration-1/eval-demeter-chain-claude-opus-5-5/with_plugin/run-${String(run)}`,
}));

test('a part books 30 minutes while its runs need more than one wave, the worst case of its waves when they fit in less, and one wave when a wave alone passes 30', () => {
  assert.deepEqual(
    [
      slotMinutes(29, 2, 17),
      slotMinutes(3, 2, 17),
      slotMinutes(2, 2, 17),
      slotMinutes(3, 1, 7),
      slotMinutes(5, 3, 40),
      slotMinutes(31, 1, 1),
    ],
    [30, 30, 17, 21, 40, 30],
  );
});

/** Asks the pace once at each clock reading, in milliseconds, and gives back its answers. */
function askAt(
  readings: readonly number[],
  concurrency: number,
  startMinutes: number,
): boolean[] {
  let clock = 0;
  const { canStart } = slotPace(concurrency, startMinutes, () => clock);

  return readings.map((reading) => {
    clock = reading;

    return canStart();
  });
}

test('a slot starts its first wave whatever the clock, then no run after its start window', () => {
  assert.deepEqual(askAt([0, 1, 1], 2, 0), [true, true, false]);
});

test('a slot starts runs up to the last millisecond of its start window, counted from its first start', () => {
  const minute = 60_000;

  assert.deepEqual(askAt([5 * minute, 18 * minute, 18 * minute + 1], 1, 13), [
    true,
    true,
    false,
  ]);
});

test('runAll starts no run once canStart says no, and gives back the runs it did not start', async () => {
  let started = 0;

  const { failed, unstarted } = await runAll(
    plan,
    { concurrency: 1, canStart: () => started < 1 },
    () => {
      started += 1;

      return Promise.resolve(0);
    },
    () => undefined,
  );

  assert.deepEqual(
    [started, failed, unstarted.map(({ runDir }) => runDir)],
    [1, [], plan.slice(1).map(({ runDir }) => runDir)],
  );
});

test('runAll runs at most the concurrency at once, reports a line per run and gives back those that did not exit 0', async () => {
  const statuses: readonly RunStatus[] = [0, 'limit', 1, 0];
  const lines: string[] = [];
  let running = 0;
  let most = 0;

  const { failed } = await runAll(
    plan,
    { concurrency: 2, canStart: () => true },
    async (run) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;

      return statuses[plan.indexOf(run)] ?? 1;
    },
    (line) => {
      lines.push(line);
    },
  );

  assert.deepEqual(
    [most, [...lines].sort(), [...failed].sort()],
    [
      2,
      plan
        .map((run, index) => `${run.runDir} exit ${String(statuses[index])}`)
        .sort(),
      [plan[1]?.runDir, plan[2]?.runDir].sort(),
    ],
  );
});
