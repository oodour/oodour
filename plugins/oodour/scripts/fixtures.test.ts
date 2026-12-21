import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, win32 } from 'node:path';
import { test } from 'node:test';
import {
  builtInMockForTest,
  folderWith,
  repositoryWith,
  runGit,
  windowsHost,
} from './fixtures.ts';

test("the tests' Git reads neither the system's nor the developer's config", (context) => {
  const root = repositoryWith(context, []);
  const origins = runGit(root, ['config', '--show-origin', '--list'])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.slice(0, line.indexOf('\t')));

  assert.deepEqual(
    [...new Set(origins)],
    ['file:.git/config', 'command line:'],
  );
});

// The copy has the same HEAD as the original, and a clean work tree that holds the last commit's files.
function assertCopyOf(copy: string, original: string): void {
  assert.equal(
    runGit(copy, ['rev-parse', 'HEAD']),
    runGit(original, ['rev-parse', 'HEAD']),
  );
  assert.equal(readFileSync(join(copy, 'b', 'c.ts'), 'utf8'), 'three');
  assert.equal(runGit(copy, ['status', '--porcelain']), '');
}

test('a repository with the commits of one built before is a copy of it, made without starting Git', (context) => {
  const commits = [{ 'a.ts': 'one' }, { 'a.ts': 'two', 'b/c.ts': 'three' }];
  const first = repositoryWith(context, commits);
  const started = builtInMockForTest(context, () =>
    context.mock.method(childProcess, 'execFileSync'),
  );

  const second = repositoryWith(context, commits);

  assert.equal(started.mock.callCount(), 0);
  started.mock.restore();
  syncBuiltinESMExports();
  assertCopyOf(second, first);
});

test('_OODOUR_INTERNAL_TEST_TEMP names the temporary folder of the tests and of the programs they start', (context) => {
  const temp = join(folderWith(context, {}), 'temp');
  const script = `await import(${JSON.stringify(new URL('fixtures.ts', import.meta.url).href)}); console.log((await import('node:os')).tmpdir());`;

  const shown = childProcess.execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    {
      encoding: 'utf8',
      env: { ...process.env, _OODOUR_INTERNAL_TEST_TEMP: temp },
    },
  );

  assert.equal(shown.trim(), temp);
  assert.ok(existsSync(temp));
});

test('the fake Windows host resolves a name on its own drive from its working folder and on another from that root', () => {
  const work = 'C:\\work';
  const host = windowsHost(work, {});
  const drive = work.slice(0, 2);
  const otherDrive = 'Q:';

  assert.deepEqual(
    [
      host.resolve(`${drive}sub`),
      host.resolve(`${otherDrive}sub`),
      host.resolve('\\sub'),
    ],
    [
      win32.join(work, 'sub'),
      `${otherDrive}\\sub`,
      win32.join(win32.parse(work).root, 'sub'),
    ],
  );
});

// A fake Windows host in `work` holding a.ts and Sub\link, which leads to a.ts.
function fakeWork(work: string) {
  const file = win32.join(work, 'a.ts');
  const link = win32.join(work, 'Sub', 'link');
  const host = windowsHost(work, {
    [file]: { file: 'text' },
    [link]: { link: file },
  });

  return { host, file, link };
}

test('the fake Windows host tells files, folders and links apart, whatever the case of their names', () => {
  const work = 'C:\\work';
  const { host, file, link } = fakeWork(work);
  const kind = (path: string) => {
    const found = host.lstat(path);

    return (
      found && [found.isFile(), found.isDirectory(), found.isSymbolicLink()]
    );
  };

  assert.deepEqual(
    [
      win32.parse(work).root,
      `${work.toUpperCase()}\\`,
      file.toUpperCase(),
      link.toLowerCase(),
      win32.join(work, 'b.ts'),
    ].map(kind),
    [
      [false, true, false],
      [false, true, false],
      [true, false, false],
      [false, false, true],
      undefined,
    ],
  );
});

test('the fake Windows host reads a file, a link and a folder, and fails to read an entry as another kind', () => {
  const work = 'C:\\work';
  const { host, file, link } = fakeWork(work);

  assert.deepEqual(
    [
      host.readFile(file).toString(),
      host.readlink(link),
      host.readdir(work).map((entry) => entry.name),
    ],
    ['text', file, ['a.ts', 'Sub']],
  );
  assert.throws(() => host.readFile(work), { code: 'ENOENT' });
  assert.throws(() => host.readlink(file), { code: 'ENOENT' });
  assert.throws(() => host.readdir(file), { code: 'ENOENT' });
});

test('the fake Windows host follows links to what they lead to, read from their own folder, and finds nothing past a loop', () => {
  const host = windowsHost('C:\\work', {
    'C:\\work\\a.ts': { file: 'text' },
    'C:\\work\\Sub\\to-a': { link: '..\\a.ts' },
    'C:\\work\\to-to-a': { link: 'C:\\work\\Sub\\to-a' },
    'C:\\work\\to-sub': { link: 'Sub' },
    'C:\\work\\nowhere': { link: 'gone' },
    'C:\\work\\loop': { link: 'loop' },
  });
  const kind = (path: string) => {
    const found = host.stat(path);

    return (
      found && [found.isFile(), found.isDirectory(), found.isSymbolicLink()]
    );
  };

  assert.deepEqual(
    ['a.ts', 'Sub\\to-a', 'to-to-a', 'to-sub', 'nowhere', 'loop'].map((name) =>
      kind(win32.join('C:\\work', name)),
    ),
    [
      [true, false, false],
      [true, false, false],
      [true, false, false],
      [false, true, false],
      undefined,
      undefined,
    ],
  );
});

test('a repository with other commits is built for them', (context) => {
  repositoryWith(context, [{ 'a.ts': 'one' }]);

  const other = repositoryWith(context, [{ 'a.ts': 'other' }]);

  assert.equal(readFileSync(join(other, 'a.ts'), 'utf8'), 'other');
  assert.equal(runGit(other, ['log', '--format=%s']), 'change\n');
});
