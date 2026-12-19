import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { muirTestEach } from '@muirjs/madrox-node-test';
import { setImmediate } from 'node:timers/promises';
import { checkEnvironment, main, type RunDeps } from './eval-run.ts';
import { isRecord, readJson } from './json-values.ts';

interface Round {
  readonly iteration: string;
  readonly workRoot: string;
  /** The options every command of the round passes. */
  readonly options: readonly string[];
}

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'eval-run-main-')).replaceAll('\\', '/');
}

function writeCase(folder: string, frontMatter: string): void {
  mkdirSync(`${folder}/graders`, { recursive: true });
  writeFileSync(
    `${folder}/prompt.md`,
    `---\n${frontMatter}\n---\n\nReview this.\n`,
  );
  writeFileSync(
    `${folder}/graders/c1.md`,
    '---\ntype: llm\n---\n\nPASS if it reviews.\n',
  );
}

/**
 * An iteration of two cases, two configurations without a plugin and one model, one run each; the demo case's prompt
 * has the front matter given.
 */
function round(demoFrontMatter = 'allowed_tools: [Read]'): Round {
  const root = temp();
  const iteration = `${root}/iteration-1`;
  const workRoot = `${root}/work`;

  writeCase(`${root}/oodour-change/demo`, demoFrontMatter);
  writeCase(`${root}/oodour-change/other`, 'allowed_tools: [Read]');
  mkdirSync(iteration, { recursive: true });
  writeFileSync(
    `${iteration}/iteration.json`,
    JSON.stringify({
      configs: { first: { plugin: null }, second: { plugin: null } },
      models: ['claude-opus-5-5'],
      runs: { 'claude-opus-5-5': 1 },
      cases: [`${root}/oodour-change/demo`, `${root}/oodour-change/other`],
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
  /** Each session's arguments to run-slim, in order. */
  readonly sessions: (readonly string[])[];
  readonly logs: string[];
  readonly warnings: string[];
  readonly waits: number[];
  /** Each check's command and working folder, in order. */
  readonly checks: string[];
}

/**
 * Fakes that record what the command does; acquire answers from `acquireCodes`, a session from `statusOf`, and each
 * session moves the clock on by `sessionMinutes`.
 */
function recorded(
  acquireCodes: number[] = [],
  statusOf: (out: string) => Promise<number | null> = () => Promise.resolve(0),
  sessionMinutes = 0,
): Recorded {
  const calls: string[] = [];
  const sessions: (readonly string[])[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const waits: number[] = [];
  const checks: string[] = [];
  let clock = 0;
  const deps: RunDeps = {
    slimRun: (runSlim, args, out) => {
      calls.push(`session ${runSlim} ${out}`);
      sessions.push(args);
      clock += sessionMinutes * 60_000;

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
    now: () => clock,
    runCheck: (command, cwd) => {
      checks.push(`${command.join(' ')} in ${cwd}`);

      return Promise.resolve({ status: 0, output: 'ℹ fail 0\n' });
    },
  };

  return { deps, calls, sessions, logs, warnings, waits, checks };
}

const runDir = ({ iteration }: Round, config: string): string =>
  `${iteration}/eval-demo-claude-opus-5-5/${config}/run-1`;

/** A round after `setup`, with the working copies setup made. */
async function setUpRound(
  demoFrontMatter?: string,
): Promise<Round & { workCopies: string[] }> {
  const fixture = round(demoFrontMatter);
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

muirTestEach<[string, (iteration: string) => string[]]>([
  ['no command', () => []],
  ['run without an iteration', () => ['run']],
  ['a command it does not know', (iteration) => ['grade', iteration]],
  ['rerun without run folders', (iteration) => ['rerun', iteration]],
  [
    'run with a run folder',
    (iteration) => ['run', iteration, `${iteration}/x`],
  ],
  [
    'setup with a run folder',
    (iteration) => ['setup', iteration, `${iteration}/x`],
  ],
])('main refuses a command line with %s', async (_what, args) => {
  const { iteration } = round();

  await assert.rejects(main(args(iteration), recorded().deps), {
    message: /^usage: eval-run\.ts setup\|run/,
  });
});

muirTestEach(['0', '1.5', 'two'])(
  'main refuses the concurrency %s, which is not a whole number of at least 1',
  async (concurrency) => {
    const { iteration } = round();

    await assert.rejects(
      main(['run', iteration, '--concurrency', concurrency], recorded().deps),
      {
        message: `--concurrency must be a whole number of at least 1, not ${concurrency}`,
      },
    );
  },
);

muirTestEach([
  ['a lock without its owner', lockOptions.slice(0, 2)],
  ['an owner without its lock', lockOptions.slice(2)],
])('main refuses %s', async (_what, lock) => {
  const { iteration } = round();

  await assert.rejects(main(['run', iteration, ...lock], recorded().deps), {
    message: '--lock and --lock-owner go together',
  });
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

test("main run runs each check grader's command in the run's working copy after its session, and records how it ended", async () => {
  const fixture = round();
  writeFileSync(
    `${dirname(fixture.iteration)}/oodour-change/demo/graders/tests-pass.md`,
    '---\ntype: check\ncommand: [node, --test]\n---\n\nThe tests pass.\n',
  );
  await main(['setup', fixture.iteration, ...fixture.options], recorded().deps);
  const { deps, checks, sessions } = recorded();

  await main(['run', fixture.iteration, ...fixture.options], deps);

  assert.deepEqual(
    [
      checks.toSorted(),
      readJson(`${runDir(fixture, 'first')}/outputs/checks.json`),
    ],
    [
      ['first', 'second']
        .map(
          (config) => `node --test in ${workCopyOf(fixture, sessions, config)}`,
        )
        .toSorted(),
      { 'tests-pass': { status: 0, output: 'ℹ fail 0\n' } },
    ],
  );
});

test('main run runs no check and writes no checks.json for a case without check graders', async () => {
  const fixture = await setUpRound();
  const { deps, checks } = recorded();

  await main(['run', fixture.iteration, ...fixture.options], deps);

  assert.deepEqual(
    [checks, existsSync(`${runDir(fixture, 'first')}/outputs/checks.json`)],
    [[], false],
  );
});

test("main run books each check grader's time limit in the heavy-lock slot, beside the session's", async () => {
  const fixture = round();
  const graders = `${dirname(fixture.iteration)}/oodour-change/demo/graders`;
  writeFileSync(
    `${graders}/tests-pass.md`,
    '---\ntype: check\ncommand: [node, --test]\n---\n\nThe tests pass.\n',
  );
  writeFileSync(
    `${graders}/builds.md`,
    '---\ntype: check\ncommand: [node, build.ts]\n---\n\nIt builds.\n',
  );
  await main(['setup', fixture.iteration, ...fixture.options], recorded().deps);
  const { deps, calls } = recorded([0]);

  await main(
    [
      'run',
      fixture.iteration,
      ...fixture.options,
      ...lockOptions,
      '--concurrency',
      '2',
    ],
    deps,
  );

  assert.match(
    calls.find((call) => call.includes('acquire')) ?? '',
    / --minutes 21 /,
  );
});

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

// The working copy a configuration's session ran in, from the `--cwd` it was given.
function workCopyOf(
  fixture: Round,
  sessions: readonly (readonly string[])[],
  config: string,
): string {
  const args =
    sessions.find((session) =>
      session.includes(`${runDir(fixture, config)}/outputs/result.json`),
    ) ?? [];

  return String(args[args.indexOf('--cwd') + 1]);
}

test('main run reports a session the usage limit stopped as limit, and one that ended without an exit code as 1', async () => {
  const fixture = await setUpRound();
  const { deps, logs, warnings } = recorded([], (out) => {
    if (out.includes('/second/')) {
      return Promise.resolve(null);
    }

    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      JSON.stringify({
        stdout: JSON.stringify({
          type: 'result',
          is_error: true,
          result: "You've hit your weekly limit",
        }),
      }),
    );

    return Promise.resolve(1);
  });

  assert.equal(
    await main(['run', fixture.iteration, ...fixture.options], deps),
    1,
  );
  assert.deepEqual(
    [logs.toSorted(), warnings],
    [
      [
        `${runDir(fixture, 'first')} exit limit`,
        `${runDir(fixture, 'second')} exit 1`,
      ],
      [
        `runs that did not exit 0: ${runDir(fixture, 'first')}, ${runDir(fixture, 'second')}`,
      ],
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

test('main rerun refuses folders that are not runs of the iteration, names each, and starts nothing', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded();
  const strangers = [8, 9].map(
    (run) =>
      `${fixture.iteration}/eval-demo-claude-opus-5-5/first/run-${String(run)}`,
  );

  await assert.rejects(
    main(['rerun', fixture.iteration, ...strangers, ...fixture.options], deps),
    {
      message: `not run folders of ${fixture.iteration}: ${strangers.join(', ')}`,
    },
  );
  assert.deepEqual(calls, []);
});

test('main rerun refuses a single unknown folder even beside a run of the iteration, and starts nothing', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded();
  const stranger = `${fixture.iteration}/eval-demo-claude-opus-5-5/first/run-9`;

  await assert.rejects(
    main(
      [
        'rerun',
        fixture.iteration,
        runDir(fixture, 'first'),
        stranger,
        ...fixture.options,
      ],
      deps,
    ),
    { message: `not run folders of ${fixture.iteration}: ${stranger}` },
  );
  assert.deepEqual(calls, []);
});

test('main run holds the heavy lock for each part: waits, retries a held slot every 30 seconds, waits again when dropped from the list, starts no run that a worst case would push past the slot, and releases', async () => {
  const fixture = await setUpRound();
  const { deps, calls, waits } = recorded([2, 4, 0, 0], undefined, 14);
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
// dropped from the waiting list, and the first session takes 14 minutes, so a second could not end in the slot.
function lockedPartCalls(fixture: Round): string[] {
  const slot = (part: number): string =>
    part === 1
      ? '--owner OOdour --task oodour hybrid eval run iteration-1, part 1: 2 slim claude -p runs left, 1 at a time --minutes 30'
      : '--owner OOdour --task oodour hybrid eval run iteration-1, part 2: 1 slim claude -p runs left, 1 at a time --minutes 17';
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

/** Sessions that end a turn of the event loop after they start, each recording `session <outcome>` as it ends. */
function slowSessions(
  { deps, calls }: Recorded,
  outcome: 'ended' | 'failed',
): RunDeps {
  return {
    ...deps,
    slimRun: async (runSlim, args, out) => {
      const status = await deps.slimRun(runSlim, args, out);
      await setImmediate();
      calls.push(`session ${outcome}`);

      if (outcome === 'failed') {
        throw new Error('run-slim crashed');
      }

      return status;
    },
  };
}

test('main run releases the heavy lock only after the sessions of its part end', async () => {
  const fixture = await setUpRound();
  const fakes = recorded();

  assert.equal(
    await main(
      ['run', fixture.iteration, ...fixture.options, ...lockOptions],
      slowSessions(fakes, 'ended'),
    ),
    0,
  );
  assert.deepEqual(fakes.calls.slice(-2), [
    'session ended',
    'heavy-lock.ts release --owner OOdour',
  ]);
});

test('main run releases the heavy lock only after a slow session fails', async () => {
  const fixture = await setUpRound();
  const fakes = recorded();

  await assert.rejects(
    main(
      ['run', fixture.iteration, ...fixture.options, ...lockOptions],
      slowSessions(fakes, 'failed'),
    ),
    { message: 'run-slim crashed' },
  );
  assert.deepEqual(fakes.calls.slice(-2), [
    'session failed',
    'heavy-lock.ts release --owner OOdour',
  ]);
});

test('main run releases the heavy lock only after every session of its part settles, when one fails at once and another runs on', async () => {
  const fixture = await setUpRound();
  const fakes = recorded();
  const deps: RunDeps = {
    ...fakes.deps,
    slimRun: async (runSlim, args, out) => {
      if (out.includes('/first/')) {
        throw new Error('run-slim could not start');
      }

      const status = await fakes.deps.slimRun(runSlim, args, out);
      await setImmediate();
      await setImmediate();
      fakes.calls.push('slow session ended');

      return status;
    },
  };

  await assert.rejects(
    main(['run', fixture.iteration, ...fixture.options, ...lockOptions], deps),
    { message: 'run-slim could not start' },
  );
  assert.deepEqual(fakes.calls.slice(-2), [
    'slow session ended',
    'heavy-lock.ts release --owner OOdour',
  ]);
});

test('main run names every run that did not exit 0, separated by commas', async () => {
  const fixture = await setUpRound();
  const { deps, warnings } = recorded([], () => Promise.resolve(1));

  assert.equal(
    await main(['run', fixture.iteration, ...fixture.options], deps),
    1,
  );
  assert.deepEqual(warnings, [
    `runs that did not exit 0: ${runDir(fixture, 'first')}, ${runDir(fixture, 'second')}`,
  ]);
});

test('main setup without --case sets up every case of the iteration, numbering them from 1 in its order', async () => {
  const fixture = round();
  const { deps, logs } = recorded();
  const evalId = (caseName: string): unknown => {
    const metadata = readJson(
      `${fixture.iteration}/eval-${caseName}-claude-opus-5-5/eval_metadata.json`,
    );

    return isRecord(metadata) ? metadata['eval_id'] : undefined;
  };

  await main(
    ['setup', fixture.iteration, '--work-root', fixture.workRoot],
    deps,
  );

  assert.deepEqual([logs.length, evalId('demo'), evalId('other')], [4, 1, 2]);
});

test('main run without --work-root refuses, naming the option', async () => {
  const { iteration } = round();

  await assert.rejects(
    main(['run', iteration, '--case', 'demo'], recorded().deps),
    { message: /^--work-root is required: a folder outside the home folder/ },
  );
});

test('main run without --run-slim runs run-slim.ts from ~/.claude/references/slim-claude-p', async () => {
  const fixture = await setUpRound();
  const { deps, calls } = recorded();
  const runSlim = join(
    homedir(),
    '.claude/references/slim-claude-p/run-slim.ts',
  );

  await main(
    [
      'run',
      fixture.iteration,
      '--case',
      'demo',
      '--work-root',
      fixture.workRoot,
    ],
    deps,
  );

  assert.deepEqual(
    calls.toSorted(),
    ['first', 'second'].map(
      (config) =>
        `session ${runSlim} ${runDir(fixture, config)}/outputs/result.json`,
    ),
  );
});

test('main run gives a session without a plugin no plugin folder and no skill to allow, though its case lists Skill', async () => {
  const fixture = await setUpRound('allowed_tools: [Read, Skill]');
  const { deps, sessions } = recorded();
  const first = runDir(fixture, 'first');

  await main(
    ['run', fixture.iteration, ...fixture.options, '--concurrency', '1'],
    deps,
  );

  assert.deepEqual(sessions[0], [
    ...['--cwd', fixture.workCopies[0]],
    ...[
      '--prompt-file',
      `${fixture.iteration}/eval-demo-claude-opus-5-5/prompt.md`,
    ],
    ...['--out', `${first}/outputs/result.json`],
    ...['--model', 'claude-opus-5-5', '--timeout-min', '15'],
    ...['--rules', 'none', '--offline'],
    ...['--deny', 'Agent WebFetch WebSearch Bash PowerShell'],
  ]);
});

/** Gives the second configuration a plugin whose manifest names no plugin; returns its folder. */
function givePluginToSecond({ iteration, workRoot }: Round): string {
  const plugin = `${workRoot}/broken-plugin`;
  const described = readJson(`${iteration}/iteration.json`);

  assert.ok(isRecord(described));
  mkdirSync(`${plugin}/.claude-plugin`, { recursive: true });
  writeFileSync(`${plugin}/.claude-plugin/plugin.json`, '{}');
  writeFileSync(
    `${iteration}/iteration.json`,
    JSON.stringify({
      ...described,
      configs: { first: { plugin: null }, second: { plugin } },
    }),
  );

  return plugin;
}

test("main run refuses a plugin whose manifest names no plugin before any session starts, even the other configuration's", async () => {
  const fixture = await setUpRound();
  const plugin = givePluginToSecond(fixture);
  const { deps, sessions } = recorded();

  await assert.rejects(
    main(
      ['run', fixture.iteration, ...fixture.options, '--concurrency', '1'],
      deps,
    ),
    { message: `${plugin}/.claude-plugin/plugin.json names no plugin` },
  );
  assert.deepEqual(sessions, []);
});

test('main run books each part of the heavy lock for its longest case and two minutes, and for no less than 17 minutes', async () => {
  const bookedFor = async (timeoutSeconds: number): Promise<string[]> => {
    const fixture = await setUpRound(
      `allowed_tools: [Read]\ntimeout_seconds: ${String(timeoutSeconds)}`,
    );
    const { deps, calls } = recorded();
    await main(
      ['run', fixture.iteration, ...fixture.options, ...lockOptions],
      deps,
    );

    return calls
      .filter((call) => call.startsWith('heavy-lock.ts acquire'))
      .map((call) => call.replace(/^.* --minutes (\d+) .*$/, '$1'));
  };

  assert.deepEqual(
    [await bookedFor(600), await bookedFor(1200)],
    [['17'], ['22']],
  );
});
