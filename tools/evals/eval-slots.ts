// Slots of the heavy lock for a hybrid eval round: how long a part books, booking and releasing it, and pacing the runs
// inside it so one at its worst case still ends before the slot does. Repository-only; nothing here ships with the
// plugin.
import type { StopReason } from './slim-output.ts';

// A heavy-lock part holds the machine for 30 minutes at most, so waiting sessions get a turn between parts; a wave
// whose worst case is longer is booked whole, as slotMinutes says.
const partMinutes = 30;

// The minutes a part books for the runs still to start: 30 while their waves at their worst case need more, less when
// they fit in less, and one whole wave when a wave alone passes 30.
export function slotMinutes(
  pending: number,
  concurrency: number,
  worstMinutes: number,
): number {
  return Math.max(
    worstMinutes,
    Math.min(partMinutes, Math.ceil(pending / concurrency) * worstMinutes),
  );
}

export type RunStatus = number | StopReason;

/** A run as the slot sees it: the folder its line reports. */
export interface SlotRun {
  readonly runDir: string;
}

export interface Ran<Run extends SlotRun> {
  readonly failed: readonly string[];
  readonly unstarted: readonly Run[];
}

/** How many runs go at once, and whether one more may start now. */
export interface Pace {
  readonly concurrency: number;
  readonly canStart: () => boolean;
}

// Starts the runs at the pace, reports one line per run as it ends, and gives back the run folders that did not exit 0
// and the runs it did not start. A session that throws fails the whole only once every other session has ended, so a
// caller's lock outlives them all.
export async function runAll<Run extends SlotRun>(
  runs: readonly Run[],
  { concurrency, canStart }: Pace,
  start: (run: Run) => Promise<RunStatus>,
  report: (line: string) => void,
): Promise<Ran<Run>> {
  const queue = [...runs];
  const failed: string[] = [];
  const next = (): Run | undefined => (canStart() ? queue.shift() : undefined);
  const worker = async (): Promise<void> => {
    for (let run = next(); run !== undefined; run = next()) {
      const status = await start(run);
      report(`${run.runDir} exit ${String(status)}`);

      if (status !== 0) {
        failed.push(run.runDir);
      }
    }
  };
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, runs.length) }, worker),
  );
  const thrown = settled.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );

  if (thrown !== undefined) {
    throw thrown.reason;
  }

  return { failed, unstarted: queue };
}

// The first wave starts whatever its length; after it, a run starts only within `startMinutes` of the first start, which
// comes as the slot is held, so one at its worst case still ends inside the slot.
export function slotPace(
  concurrency: number,
  startMinutes: number,
  now: () => number,
): Pace {
  let lastStart: number | undefined;
  let asked = 0;

  return {
    concurrency,
    canStart: () => {
      lastStart ??= now() + startMinutes * 60_000;
      asked += 1;

      return asked <= concurrency || now() <= lastStart;
    },
  };
}

/** The heavy-lock script and the owner name a round books its slots under. */
export interface Lock {
  readonly script: string;
  readonly owner: string;
}

export interface Slot {
  readonly task: string;
  readonly minutes: number;
}

/** Runs work inside a slot of the heavy lock, or straight away when the round takes no lock. */
export interface SlotHolder {
  hold<T>(slot: Slot, work: () => Promise<T>): Promise<T>;
}

export const noLock: SlotHolder = { hold: (_slot, work) => work() };

/** What booking a slot needs from outside: the heavy-lock script, a timer and the process that holds the slot. */
export interface LockDeps {
  /** Runs the heavy-lock script with the arguments and gives back its exit code. */
  readonly heavyLock: (script: string, args: readonly string[]) => number;
  readonly wait: (milliseconds: number) => Promise<void>;
  /** The process that holds the slot, so the lock can tell when it ends. */
  readonly pid: number;
}

// The heavy-lock acquire codes that mean "not yet": another holder has the slot, or this one fell off the waiting list.
const slotHeld = 2;
const droppedFromWaitingList = 4;

export function heavyLock(lock: Lock, deps: LockDeps): SlotHolder {
  const call = (args: readonly string[]): number =>
    deps.heavyLock(lock.script, args);

  // Waits for the slot, then retries acquiring it every 30 seconds until it is held.
  const acquire = async (slot: readonly string[]): Promise<void> => {
    const acquiring = ['acquire', ...slot, '--pid', String(deps.pid)];
    call(['wait', ...slot]);

    for (let code = call(acquiring); code !== 0; code = call(acquiring)) {
      if (code === droppedFromWaitingList) {
        call(['wait', ...slot]);
      } else if (code !== slotHeld) {
        throw new Error(`heavy-lock acquire exited ${String(code)}`);
      }

      await deps.wait(30_000);
    }
  };

  return {
    async hold({ task, minutes }, work) {
      await acquire([
        '--owner',
        lock.owner,
        '--task',
        task,
        '--minutes',
        String(minutes),
      ]);

      try {
        return await work();
      } finally {
        call(['release', '--owner', lock.owner]);
      }
    },
  };
}
