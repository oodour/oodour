import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, type RunDeps, type RunStatus } from './eval-run.ts';

interface Round {
  readonly iteration: string;
  readonly workRoot: string;
  /** The options every command of the round passes. */
  readonly options: readonly string[];
}

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'eval-run-main-')).replaceAll('\\', '/');
}

function writeCase(folder: string): void {
  mkdirSync(`${folder}/graders`, { recursive: true });
  writeFileSync(
    `${folder}/prompt.md`,
    '---\nallowed_tools: [Read]\n---\n\nReview this.\n',
  );
  writeFileSync(
    `${folder}/graders/c1.md`,
    '---\ntype: llm\n---\n\nPASS if it reviews.\n',
  );
}

/** An iteration of two cases, two configurations without a plugin and one model, with `runs` runs each. */
function round(runs = 1): Round {
  const root = temp();
  const iteration = `${root}/iteration-1`;
  const workRoot = `${root}/work`;

  writeCase(`${root}/cases/demo`);
  writeCase(`${root}/cases/other`);
  mkdirSync(iteration, { recursive: true });
  writeFileSync(
    `${iteration}/iteration.json`,
    JSON.stringify({
      configs: { first: { plugin: null }, second: { plugin: null } },
      models: ['claude-opus-5-5'],
      runs: { 'claude-opus-5-5': runs },
      cases: [`${root}/cases/demo`, `${root}/cases/other`],
    }),
  );

  return {
    iteration,
    workRoot,
    options: [
      '--case',
      'demo',
      '--work-root',
      workRoot,
      '--run-slim',
      'run-slim.ts',
    ],
  };
}

interface Recorded {
  readonly deps: RunDeps;
  /** Each session's run-slim file and `--out` file, and each heavy-lock call's first argument, in order. */
  readonly calls: string[];
  readonly logs: string[];
  readonly warnings: string[];
  readonly waits: number[];
}

/** Fakes that record what the command does; acquire answers from `acquireCodes`, a session from `statusOf`. */
function recorded(
  acquireCodes: number[] = [],
  statusOf: (out: string) => Promise<RunStatus> = () => Promise.resolve(0),
): Recorded {
  const calls: string[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const waits: number[] = [];
  const deps: RunDeps = {
    slimRun: (runSlim, args) => {
      const out = args[args.indexOf('--out') + 1] ?? '';
      calls.push(`session ${runSlim} ${out}`);

      return statusOf(out);
    },
    scaffold: () => {
      throw new Error('no case here has a scaffold script');
    },
    heavyLock: (script, args) => {
      calls.push(`${script} ${args.join(' ')}`);

      return args[0] === 'acquire' ? (acquireCodes.shift() ?? 0) : 0;
    },
    wait: (milliseconds) => {
      waits.push(milliseconds);

      return Promise.resolve();
    },
    log: (line) => {
      logs.push(line);
    },
    warn: (line) => {
      warnings.push(line);
    },
    pid: 4242,
  };

  return { deps, calls, logs, warnings, waits };
}

const runDir = ({ iteration }: Round, config: string): string =>
  `${iteration}/eval-demo-claude-opus-5-5/${config}/run-1`;

/** A round after `setup`, with the working copies setup made. */
async function setUpRound(): Promise<Round & { workCopies: string[] }> {
  const fixture = round();
  const { deps, logs } = recorded();
  await main(['setup', fixture.iteration, ...fixture.options], deps);

  return {
    ...fixture,
    workCopies: logs.map((line) => line.replace(/^made /, '')),
  };
}

/** Gives the run a result, as a session that ended does. */
function finish(run: string): void {
  mkdirSync(`${run}/outputs`, { recursive: true });
  writeFileSync(`${run}/outputs/result.json`, '{}');
}

const lockOptions = ['--lock', 'heavy-lock.ts', '--lock-owner', 'OOdour'];

test('main refuses a command line without a command it knows, an iteration, or run folders where rerun needs them', async () => {
  const { iteration } = round();
  const usage = /^usage: eval-run\.ts setup\|run/;

  for (const args of [
    [],
    ['run'],
    ['grade', iteration],
    ['rerun', iteration],
    ['run', iteration, `${iteration}/x`],
    ['setup', iteration, `${iteration}/x`],
  ]) {
    await assert.rejects(main(args, recorded().deps), { message: usage });
  }
});

test('main refuses a concurrency that is not a whole number of at least 1, and a lock without its owner or the reverse', async () => {
  const { iteration } = round();

  for (const concurrency of ['0', '1.5', 'two']) {
    await assert.rejects(
      main(['run', iteration, '--concurrency', concurrency], recorded().deps),
      {
        message: `--concurrency must be a whole number of at least 1, not ${concurrency}`,
      },
    );
  }

  for (const lock of [lockOptions.slice(0, 2), lockOptions.slice(2)]) {
    await assert.rejects(main(['run', iteration, ...lock], recorded().deps), {
      message: '--lock and --lock-owner go together',
    });
  }
});

test('main setup makes a working copy for each run of the chosen cases, says so, and starts no session', async () => {
  const fixture = round();
  const { deps, calls, logs } = recorded();

  assert.equal(
    await main(['setup', fixture.iteration, ...fixture.options], deps),
    0,
  );
  assert.deepEqual(
    [
      logs.length,
      logs.every((line) =>
        line.startsWith(`made ${fixture.workRoot}/iteration-1/`),
      ),
      readdirSync(`${fixture.workRoot}/iteration-1`).length,
      readdirSync(fixture.iteration).toSorted(),
      calls,
    ],
    [2, true, 2, ['eval-demo-claude-opus-5-5', 'iteration.json'], []],
  );
});

test('main run starts each run without a result through run-slim, reports each, and exits 1 naming those that failed', async () => {
  const fixture = await setUpRound();
  const { deps, calls, logs, warnings } = recorded([], (out) =>
    Promise.resolve(out.includes('/second/') ? 1 : 0),
  );

  assert.equal(
    await main(['run', fixture.iteration, ...fixture.options], deps),
    1,
  );
  assert.deepEqual(
    [calls.toSorted(), logs.toSorted(), warnings],
    [
      [
        `session run-slim.ts ${runDir(fixture, 'first')}/outputs/result.json`,
        `session run-slim.ts ${runDir(fixture, 'second')}/outputs/result.json`,
      ],
      [
        `${runDir(fixture, 'first')} exit 0`,
        `${runDir(fixture, 'second')} exit 1`,
      ],
      [`runs that did not exit 0: ${runDir(fixture, 'second')}`],
    ],
  );
});

test('main run skips a run that has a result and exits 0 when every run it starts does', async () => {
  const fixture = await setUpRound();
  finish(runDir(fixture, 'first'));
  const { deps, calls, warnings } = recorded();

  assert.equal(
    await main(['run', fixture.iteration, ...fixture.options], deps),
    0,
  );
  assert.deepEqual(
    [calls, warnings],
    [
      [`session run-slim.ts ${runDir(fixture, 'second')}/outputs/result.json`],
      [],
    ],
  );
});

test('main rerun sets the named run and its working copy aside, makes a fresh copy and runs only that run', async () => {
  const fixture = await setUpRound();
  const first = runDir(fixture, 'first');
  finish(first);
  const { deps, calls } = recorded();

  assert.equal(
    await main(['rerun', fixture.iteration, first, ...fixture.options], deps),
    0,
  );
  assert.deepEqual(
    [
      calls,
      existsSync(
        `${fixture.iteration}/set-aside-1/eval-demo-claude-opus-5-5/first/run-1/outputs/result.json`,
      ),
      existsSync(`${first}/outputs/result.json`),
      readdirSync(`${fixture.workRoot}/iteration-1/set-aside-1`).length,
      fixture.workCopies.every((workCopy) => existsSync(workCopy)),
    ],
    [
      [`session run-slim.ts ${first}/outputs/result.json`],
      true,
      false,
      1,
      true,
    ],
  );
});

test('main rerun refuses a folder that is not a run of the iteration, and starts nothing', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded();
  const stranger = `${fixture.iteration}/eval-demo-claude-opus-5-5/first/run-9`;

  await assert.rejects(
    main(['rerun', fixture.iteration, stranger, ...fixture.options], deps),
    { message: `not run folders of ${fixture.iteration}: ${stranger}` },
  );
  assert.deepEqual(calls, []);
});

test('main run holds the heavy lock for each part: waits, retries a held slot every 30 seconds, waits again when dropped from the list, and releases', async () => {
  const fixture = await setUpRound();
  const { deps, calls, waits } = recorded([2, 4, 0, 0]);
  const args = [
    'run',
    fixture.iteration,
    ...fixture.options,
    ...lockOptions,
    '--concurrency',
    '1',
  ];

  assert.equal(await main(args, deps), 0);
  assert.deepEqual(
    [calls, waits],
    [lockedPartCalls(fixture), [30_000, 30_000]],
  );
});

// What a round of two runs, one at a time, calls when the first acquire finds the slot held and the second finds it
// dropped from the waiting list.
function lockedPartCalls(fixture: Round): string[] {
  const slot = (part: number): string =>
    `--owner OOdour --task oodour hybrid eval run iteration-1, part ${String(part)} of 2: 1 slim claude -p runs, 1 at a time --minutes 17`;
  const session = (config: string): string =>
    `session run-slim.ts ${runDir(fixture, config)}/outputs/result.json`;

  return [
    `heavy-lock.ts wait ${slot(1)}`,
    `heavy-lock.ts acquire ${slot(1)} --pid 4242`,
    `heavy-lock.ts acquire ${slot(1)} --pid 4242`,
    `heavy-lock.ts wait ${slot(1)}`,
    `heavy-lock.ts acquire ${slot(1)} --pid 4242`,
    session('first'),
    'heavy-lock.ts release --owner OOdour',
    `heavy-lock.ts wait ${slot(2)}`,
    `heavy-lock.ts acquire ${slot(2)} --pid 4242`,
    session('second'),
    'heavy-lock.ts release --owner OOdour',
  ];
}

test('main run stops when the heavy lock refuses with another code, and starts no session', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded([1]);

  await assert.rejects(
    main(['run', fixture.iteration, ...fixture.options, ...lockOptions], deps),
    { message: 'heavy-lock acquire exited 1' },
  );
  assert.equal(
    calls.some(
      (call) => call.startsWith('session') || call.includes('release'),
    ),
    false,
  );
});

test('main run releases the heavy lock when a session throws', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded([0], () =>
    Promise.reject(new Error('run-slim could not start')),
  );

  await assert.rejects(
    main(['run', fixture.iteration, ...fixture.options, ...lockOptions], deps),
    { message: 'run-slim could not start' },
  );
  assert.equal(calls.at(-1), 'heavy-lock.ts release --owner OOdour');
});
