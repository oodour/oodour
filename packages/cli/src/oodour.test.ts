import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import {
  folderWith,
  networkShare,
  outsideAnyRepository,
  plantGit,
  refusedByGit,
  repositoryWith,
  setForTest,
  windowsHost,
} from './fixtures.ts';
import { runCommand } from './command.ts';
import type { Host } from './host.ts';

const cli = join(import.meta.dirname, 'oodour.ts');
// The workspace links the core's package, whose built files a test run does not build first.
const sourceCondition = '--conditions=@oodour/source';
const usage =
  'usage: oodour [--trusted-repository] hotspots [--since <date>] [--limit <count>] [-- <folder>]\n' +
  '       oodour [--trusted-repository] measure [-- <folder>]\n';

test('hotspots prints the hot-spot report for the scope it is given, counting commits in a trusted repository', (context) => {
  const root = repositoryWith(context, [
    { 'a.ts': 'export const a = (n: number) => (n > 0 ? n : 0);' },
  ]);

  const run = spawnSync(
    process.execPath,
    [
      sourceCondition,
      cli,
      '--trusted-repository',
      'hotspots',
      root,
      '--since',
      '2 years ago',
      '--limit',
      '5',
    ],
    { encoding: 'utf8' },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    run.stdout,
    /^Hot spots in .+: 1 production files, commits since 2 years ago\.\nHistory: the full history/,
  );
  assert.match(
    run.stdout,
    /\n\| a\.ts \| 1 \| 0, 0 \| Arrow function, line 1: 2 \| no \| none \| simple \|\n/,
  );
});

test("a run keeps the CLI's compiled code in the temporary folder, for the next run to start sooner", (context) => {
  const temp = folderWith(context, {});
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    // Node.js 26.15.1 and later keep no compile cache while collecting V8 coverage, and a child started without this
    // key gets the parent's value back, so an empty value is what turns coverage off.
    NODE_V8_COVERAGE: '',
  };
  Reflect.deleteProperty(env, 'NODE_COMPILE_CACHE');
  Reflect.deleteProperty(env, 'NODE_DISABLE_COMPILE_CACHE');

  const run = spawnSync(process.execPath, [sourceCondition, cli], {
    encoding: 'utf8',
    env,
  });

  assert.equal(run.status, 2, run.stderr);
  assert.ok(
    existsSync(join(temp, 'node-compile-cache')),
    'no compile cache in the temporary folder',
  );
});

test('a trusted run without --since counts the commits of the last 12 months', (context) => {
  const root = repositoryWith(context, [{ 'a.ts': 'export const a = 1;' }]);

  const { status, stdout } = runCommand([
    '--trusted-repository',
    'hotspots',
    root,
  ]);

  assert.equal(status, 0);
  assert.match(
    stdout,
    /^Hot spots in .+: 1 production files, commits since 12 months ago\.\n/,
  );
});

test('a repository not trusted gets no commit counts, and its history line says how to trust it', (context) => {
  const root = repositoryWith(context, [
    { 'a.ts': 'export const a = (n: number) => (n > 0 ? n : 0);' },
  ]);

  const { status, stdout } = runCommand(['hotspots', root]);

  assert.equal(status, 0);
  assert.match(
    stdout,
    /^Hot spots in .+: 1 production files, no commits counted\.\n/,
  );
  assert.match(
    stdout,
    /\nHistory: a repository not trusted with --trusted-repository, so no commit counts, and no file counts as often changed\.\n/,
  );
  assert.match(stdout, /\n\| a\.ts \| - \| 0, 0 \|/);
});

test('measure prints the measurements as JSON, under the scope as it was given', (context) => {
  const root = folderWith(context, { 'a.ts': 'export const a = 1;' });
  outsideAnyRepository(context);

  const { status, stdout, stderr } = runCommand(['measure', root]);
  const printed: unknown = JSON.parse(stdout);

  assert.deepEqual([status, stderr], [0, '']);
  assert.ok(stdout.endsWith('}\n'));
  assert.deepEqual(printed, {
    scope: root,
    trusted: false,
    files: [{ file: 'a.ts', functions: [], classes: [], fileMetrics: [] }],
    acrossFiles: [],
    leftOut: { notParsed: [], untyped: [], skipped: [] },
  });
});

test('measure prints every number with two decimals at most', (context) => {
  const root = folderWith(context, {
    'a.ts': 'export function add(a: number, b: number) { return a + b; }',
  });
  outsideAnyRepository(context);
  const numbers: number[] = [];

  JSON.parse(runCommand(['measure', root]).stdout, (_key, value: unknown) => {
    if (typeof value === 'number') {
      numbers.push(value);
    }

    return value;
  });

  assert.ok(
    numbers.some((value) => !Number.isInteger(value)),
    'a fraction',
  );
  assert.deepEqual(
    numbers.filter((value) => Number(value.toFixed(2)) !== value),
    [],
  );
});

test('measure rounds a number to its nearest two decimals', (context) => {
  const root = folderWith(context, {
    'a.ts': 'export function add(a: number, b: number) { return a + b; }',
  });
  outsideAnyRepository(context);
  const numberByKey = new Map<string, number>();

  JSON.parse(runCommand(['measure', root]).stdout, (key, value: unknown) => {
    if (typeof value === 'number') {
      numberByKey.set(key, value);
    }

    return value;
  });

  const [length = 0, vocabulary = 0] = ['length', 'vocabulary'].map((key) =>
    numberByKey.get(key),
  );

  assert.equal(
    numberByKey.get('volume'),
    Number((length * Math.log2(vocabulary)).toFixed(2)),
  );
});

test('a relative folder, and no folder at all, are read from the working folder', (context) => {
  const root = repositoryWith(context, [
    { 'lib/a.ts': 'export const a = 1;', 'b.ts': 'export const b = 1;' },
  ]);

  const runs = [['hotspots', 'lib'], ['hotspots']].map((args) =>
    spawnSync(
      process.execPath,
      [sourceCondition, cli, '--trusted-repository', ...args],
      {
        cwd: root,
        encoding: 'utf8',
      },
    ),
  );

  assert.deepEqual(
    runs.map(({ stdout }) =>
      stdout.match(/^Hot spots in [^:]*|^\| (?!File|---)\S+/gm),
    ),
    [
      ['Hot spots in lib', '| lib/a.ts'],
      ['Hot spots in .', '| b.ts', '| lib/a.ts'],
    ],
  );
});

test('a git program in the working folder is not the Git that runs', (context) => {
  const root = repositoryWith(context, [{ 'a.ts': '' }]);
  plantGit(root, context);

  const run = spawnSync(
    process.execPath,
    [sourceCondition, cli, '--trusted-repository', 'hotspots'],
    { cwd: root, encoding: 'utf8' },
  );

  assert.deepEqual([run.status, run.stderr], [0, '']);
});

test('a limit of 1 lists one file, with nothing on stderr', (context) => {
  const root = repositoryWith(context, [
    { 'a.ts': 'export const a = 1;', 'b.ts': 'export const b = 1;' },
  ]);

  const { status, stdout, stderr } = runCommand([
    'hotspots',
    root,
    '--limit',
    '1',
  ]);

  assert.deepEqual(
    [status, stderr, stdout.match(/^\| (?!File|---)\S+/gm)?.length],
    [0, '', 1],
  );
});

test('the command line writes a refusal to stderr and exits with its status', () => {
  const run = spawnSync(process.execPath, [sourceCondition, cli, 'churn'], {
    encoding: 'utf8',
  });

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [2, '', `oodour: unknown command churn\n${usage}`],
  );
});

test('a repository not trusted starts no Git process, and a trusted one does', (context) => {
  const root = repositoryWith(context, [{ 'a.ts': '' }]);
  const trace = join(folderWith(context, {}), 'trace');
  setForTest(context, 'GIT_TRACE', trace);

  runCommand(['hotspots', root]);
  const tracedUntrusted = existsSync(trace);
  runCommand(['--trusted-repository', 'hotspots', root]);

  assert.deepEqual(
    { tracedUntrusted, tracedTrusted: existsSync(trace) },
    { tracedUntrusted: false, tracedTrusted: true },
  );
});

test('a folder that does not exist is named on stderr with exit 1', () => {
  const missing = join(tmpdir(), 'oodour-no-such-folder');

  assert.deepEqual(runCommand(['hotspots', missing]), {
    status: 1,
    stdout: '',
    stderr: `oodour: no folder ${missing}\n`,
  });
});

test('a scope that names a file, or a link that leads to one, is no folder', () => {
  const host = windowsHost('C:\\work', {
    'C:\\work\\a.ts': { file: 'export const a = 1;' },
    'C:\\work\\to-a': { link: 'a.ts' },
  });

  assert.deepEqual(
    ['a.ts', 'to-a'].map((scope) => runCommand(['hotspots', scope], host)),
    ['a.ts', 'to-a'].map((scope) => ({
      status: 1,
      stdout: '',
      stderr: `oodour: no folder ${scope}\n`,
    })),
  );
});

test('a network or device path is refused before anything reads it, with exit 1', () => {
  const device = '\\\\?\\C:\\repo';
  const unread = (path: string): never => {
    throw new Error(`read ${path}`);
  };
  const host: Host = {
    ...windowsHost(device.slice(4), {}),
    lstat: unread,
    stat: unread,
    readlink: unread,
    readFile: unread,
    readdir: unread,
  };

  assert.deepEqual(runCommand(['hotspots', device], host), {
    status: 1,
    stdout: '',
    stderr: `oodour: ${device} is a network or device path, or leads to one; audit a local folder\n`,
  });
});

test('a folder that leads to a network path through a link is refused before anything reads it', (context) => {
  const root = repositoryWith(context, []);
  const scope = join(root, 'share');
  symlinkSync(networkShare, scope, 'dir');

  assert.deepEqual(runCommand(['hotspots', scope]), {
    status: 1,
    stdout: '',
    stderr: `oodour: ${scope} is a network or device path, or leads to one; audit a local folder\n`,
  });
});

test('a scope that steps back after a link is read as its text names it, so a link to a network path is refused', (context) => {
  const root = repositoryWith(context, [{ 'elsewhere/inner/a.ts': '' }]);
  symlinkSync(join(root, 'elsewhere', 'inner'), join(root, 'link'), 'junction');
  symlinkSync(networkShare, join(root, 'evil'), 'dir');
  const scope = [root, 'link', '..', 'evil'].join(sep);

  assert.deepEqual(runCommand(['hotspots', scope]), {
    status: 1,
    stdout: '',
    stderr: `oodour: ${scope} is a network or device path, or leads to one; audit a local folder\n`,
  });
});

test('a repository Git refuses fails with what Git said and exit 1', (context) => {
  const root = repositoryWith(context, []);
  refusedByGit(context);

  const result = runCommand(['--trusted-repository', 'hotspots', root]);

  assert.deepEqual([result.status, result.stdout], [1, '']);
  assert.match(result.stderr, /^oodour: git: .*dubious ownership/s);
});

// Each wrong command line, and the reason given for it.
const wrongArguments: readonly (readonly [readonly string[], string])[] = [
  [[], 'no command'],
  [['churn', '.'], 'unknown command churn'],
  [['hotspots', 'a', 'b'], 'one folder at most, not b'],
  [['--help', 'hotspots'], "Unknown option '--help'"],
  [['hotspots', '--depth', '3'], "Unknown option '--depth'"],
  [
    ['hotspots', '--limit', 'ten'],
    '--limit takes a whole number of 1 or more, not ten',
  ],
  [
    ['hotspots', '--limit', '0'],
    '--limit takes a whole number of 1 or more, not 0',
  ],
  [
    ['hotspots', '.', '--trusted-repository'],
    '--trusted-repository goes first, before the command',
  ],
  [['measure', 'a', 'b'], 'one folder at most, not b'],
  [
    ['measure', '--since', '1 week ago'],
    '--since and --limit belong to hotspots, not measure',
  ],
  [
    ['measure', '--limit', '5'],
    '--since and --limit belong to hotspots, not measure',
  ],
];

test('--help and -h print the usage and exit 0', () => {
  assert.deepEqual(
    [['--help'], ['-h']].map((args) => runCommand(args)),
    [
      { status: 0, stdout: usage, stderr: '' },
      { status: 0, stdout: usage, stderr: '' },
    ],
  );
});

test('a wrong argument is named above the usage, with exit 2', () => {
  for (const [args, reason] of wrongArguments) {
    const result = runCommand(args);

    assert.deepEqual([result.status, result.stdout], [2, ''], args.join(' '));
    assert.ok(result.stderr.startsWith(`oodour: ${reason}`), result.stderr);
    assert.ok(result.stderr.endsWith(`\n${usage}`), result.stderr);
  }
});
