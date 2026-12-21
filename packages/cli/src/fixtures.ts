import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, win32 } from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { type Host, type Kind, type Listed, nodeHost } from './host.ts';
import type { Measured } from './hotspots.ts';

type Files = Readonly<Record<string, string>>;

// The tests' Git, and the Git the code under test starts, read no system or developer config and no Git variable of
// the shell that started the tests. Git for Windows refuses the null device as a config file; a missing file reads as
// empty.
for (const variable of Object.keys(process.env).filter(
  (name) => name.startsWith('GIT_') && !name.startsWith('GIT_CONFIG_'),
)) {
  Reflect.deleteProperty(process.env, variable);
}

// _OODOUR_INTERNAL_TEST_TEMP moves the temporary folders of the tests and of the programs they start, for instance to a
// faster drive. Nx can load it from an env file, which never replaces a variable the shell set, such as TEMP.
const testTemp = process.env['_OODOUR_INTERNAL_TEST_TEMP'];

if (testTemp !== undefined && testTemp !== '') {
  mkdirSync(testTemp, { recursive: true });

  for (const variable of ['TEMP', 'TMP', 'TMPDIR']) {
    process.env[variable] = testTemp;
  }
}

process.env['GIT_CONFIG_NOSYSTEM'] = '1';
process.env['GIT_CONFIG_GLOBAL'] = join(
  tmpdir(),
  'oodour-tests-read-no-global-git-config',
);

let gitVersion: readonly number[] | undefined;

// Whether the installed Git is this version or later, for tests of what older Git cannot do. Only the test files that
// ask start Git for its version.
export function gitAtLeast(major: number, minor: number): boolean {
  gitVersion ??= (
    /(\d+)\.(\d+)/.exec(
      execFileSync('git', ['--version'], { encoding: 'utf8' }),
    ) ?? []
  )
    .slice(1)
    .map(Number);
  const [gitMajor = 0, gitMinor = 0] = gitVersion;

  return gitMajor > major || (gitMajor === major && gitMinor >= minor);
}

// A share on a host that cannot exist, in the form the system names one; elsewhere than Windows a backslash is part of
// a name, so a link to `\\host\share` would be an ordinary relative link.
export const networkShare =
  process.platform === 'win32'
    ? '\\\\oodour-test.invalid\\share'
    : '//oodour-test.invalid/share';

export function folderWith(context: TestContext, files: Files): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'oodour-')));
  context.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  writeFiles(root, files);

  return root;
}

export function writeFiles(root: string, files: Files): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}

export function runGit(
  root: string,
  args: readonly string[],
  date = '2026-11-01T12:00:00Z',
): string {
  // A commit would otherwise start a second Git in the background for auto maintenance.
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=oodour',
      '-c',
      'user.email=oodour',
      '-c',
      'maintenance.auto=false',
      ...args,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    },
  );
}

export function commitFiles(root: string, files: Files, date?: string): void {
  writeFiles(root, files);
  runGit(root, ['add', '.'], date);
  runGit(root, ['commit', '-q', '-m', 'change'], date);
}

// Each repository a test builds is kept here, and a later test, in this process or another, that asks for the same
// commits copies it: on Windows, starting Git costs several times what copying its files does. Stryker's sandboxes link
// to the same node_modules folder.
const keptRepositories = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'node_modules',
  '.cache',
  'oodour-fixtures',
);
let keyBase: string | undefined;

function keptRepository(commits: readonly Files[]): string {
  keyBase ??= JSON.stringify([
    readFileSync(import.meta.filename, 'utf8'),
    process.platform,
    installedGit(),
  ]);

  return join(
    keptRepositories,
    createHash('sha256')
      .update(keyBase)
      .update(JSON.stringify(commits))
      .digest('hex'),
  );
}

// The Git on the path, by where it is, its size and when it was written, so that another Git builds its own
// repositories, without starting Git to ask its version.
function installedGit(): string {
  const program = process.platform === 'win32' ? 'git.exe' : 'git';

  for (const folder of (process.env['PATH'] ?? '').split(delimiter)) {
    const found = statSync(join(folder, program), { throwIfNoEntry: false });

    if (found?.isFile() === true) {
      return `${join(folder, program)} ${String(found.size)} ${String(found.mtimeMs)}`;
    }
  }

  return '';
}

export function repositoryWith(
  context: TestContext,
  commits: readonly Files[],
): string {
  const root = folderWith(context, {});
  const kept = keptRepository(commits);

  if (existsSync(kept)) {
    cpSync(kept, root, { recursive: true });

    return root;
  }

  // No template: the kept copy holds the config and HEAD, not the sample hooks.
  runGit(root, ['init', '-q', '--template=']);

  for (const files of commits) {
    commitFiles(root, files);
  }

  keep(root, kept);

  return root;
}

function keep(root: string, kept: string): void {
  mkdirSync(keptRepositories, { recursive: true });
  const copy = mkdtempSync(join(keptRepositories, 'copy-'));
  cpSync(root, copy, { recursive: true });

  try {
    renameSync(copy, kept);
  } catch {
    // Another test process kept the same repository first.
    rmSync(copy, { recursive: true, force: true });
  }
}

// For tests that read no history: the files are in the work tree, uncommitted, which spares two Git starts.
export function repositoryHolding(context: TestContext, files: Files): string {
  const root = repositoryWith(context, []);
  writeFiles(root, files);

  return root;
}

export function partialCloneOf(
  context: TestContext,
  origin: string,
  filter = 'blob:none',
): string {
  runGit(origin, ['config', 'uploadpack.allowFilter', 'true']);
  const clone = folderWith(context, {});
  runGit(clone, [
    'clone',
    '-q',
    `--filter=${filter}`,
    pathToFileURL(origin).href,
    '.',
  ]);
  rmSync(origin, { recursive: true, force: true });

  return clone;
}

export function outsideAnyRepository(context: TestContext): void {
  setForTest(context, 'GIT_CEILING_DIRECTORIES', tmpdir());
}

export function refusedByGit(context: TestContext): void {
  setForTest(context, 'GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
}

// Puts a mock of a built-in's method in place for the rest of the test. A module that imported the method by name sees
// the mock, and the original again once the test ends, only after syncBuiltinESMExports.
export function builtInMockForTest<
  TMock extends { readonly mock: { restore(): void } },
>(context: TestContext, install: () => TMock): TMock {
  const mocked = install();
  syncBuiltinESMExports();
  context.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });

  return mocked;
}

// A program named git that is not Git, where the system looks for a program before PATH: in the working folder, which
// Windows searches first, and elsewhere through a `.` at the start of PATH. Node.js started as `git` fails on Git's
// arguments, so a Git call that runs it fails.
export function plantGit(folder: string, context: TestContext): void {
  if (process.platform === 'win32') {
    symlinkSync(process.execPath, join(folder, 'git.exe'), 'file');
    setForTest(context, 'NoDefaultCurrentDirectoryInExePath', undefined);
  } else {
    symlinkSync(process.execPath, join(folder, 'git'), 'file');
    setForTest(context, 'PATH', `.${delimiter}${process.env['PATH'] ?? ''}`);
  }
}

// This system's files, with the case rules of a system whose names have no case.
export const caseInsensitiveHost: Host = { ...nodeHost, ignoresCase: true };

export type FakeEntry =
  | { readonly file: string }
  | { readonly link: string }
  | { readonly folder: true };

const fakeError = (code: string, path: string): Error =>
  Object.assign(new Error(`${code}: ${path}`), { code });

const kindOf = (entry: FakeEntry): Kind => ({
  isFile: () => 'file' in entry,
  isDirectory: () => 'folder' in entry,
  isSymbolicLink: () => 'link' in entry,
});

// The key of a Windows path in the fake host: names have no case there, and a separator at the end names the same
// entry.
const fakeKey = (path: string): string => {
  const normal = win32.normalize(path).toLowerCase();

  return normal.endsWith('\\') && win32.parse(normal).root !== normal
    ? normal.slice(0, -1)
    : normal;
};

interface HeldEntry {
  readonly name: string;
  readonly entry: FakeEntry;
}

type Held = ReadonlyMap<string, HeldEntry>;

// A Windows system in memory, working in `cwd`, that holds `entries` and the folders above them, for tests of Windows
// path rules on any system. Its home folder is the working folder, so a `~/` name stays inside what the test holds.
export const windowsHost = (
  cwd: string,
  entries: Readonly<Record<string, FakeEntry>>,
): Host => ({
  path: win32,
  resolve: fakeResolve(cwd),
  homedir: () => cwd,
  ignoresCase: true,
  ...fakeFiles(heldEntries(entries)),
});

// A name such as `D:sub` on a drive other than the working folder's is read from that drive's root, as Windows does in
// a process that never changed folder on it.
function fakeResolve(cwd: string): Host['resolve'] {
  const cwdDrive = win32.parse(cwd).root.slice(0, 2).toLowerCase();

  // shortcut: a drive-relative name is taken as one only when it is the call's only name, which is how the scripts call it.
  return (...paths) =>
    win32.resolve(
      cwd,
      ...(paths.length === 1
        ? paths.map((path) => fromDriveRoot(path, cwdDrive))
        : paths),
    );
}

// `D:sub` names `D:\sub` when D: is not the working folder's drive; any other name stays as it is.
function fromDriveRoot(path: string, cwdDrive: string): string {
  const [, drive = cwdDrive, rest = ''] =
    /^([a-z]:)(?![\\/])(.*)/is.exec(path) ?? [];

  return drive.toLowerCase() === cwdDrive ? path : `${drive}\\${rest}`;
}

function heldEntries(entries: Readonly<Record<string, FakeEntry>>): Held {
  const held = new Map<string, HeldEntry>();

  for (const [path, entry] of Object.entries(entries)) {
    for (
      let folder = win32.dirname(path);
      !held.has(fakeKey(folder));
      folder = win32.dirname(folder)
    ) {
      held.set(fakeKey(folder), {
        name: win32.basename(folder),
        entry: { folder: true },
      });
    }

    held.set(fakeKey(path), { name: win32.basename(path), entry });
  }

  return held;
}

// The fake's files; reading an entry as a kind it is not fails as reading a missing one does.
function fakeFiles(
  held: Held,
): Pick<Host, 'lstat' | 'stat' | 'readlink' | 'readFile' | 'readdir'> {
  const entryAt = (path: string): FakeEntry | undefined =>
    held.get(fakeKey(path))?.entry;
  const missing = (path: string): never => {
    throw fakeError('ENOENT', path);
  };

  return {
    lstat: (path) => {
      const entry = entryAt(path);

      return entry && kindOf(entry);
    },
    stat: (path) => {
      const entry = linkedEntryAt(held, path);

      return entry && kindOf(entry);
    },
    readlink: (path) => {
      const entry = entryAt(path);

      return entry !== undefined && 'link' in entry
        ? entry.link
        : missing(path);
    },
    readFile: (path) => {
      const entry = entryAt(path);

      return entry !== undefined && 'file' in entry
        ? Buffer.from(entry.file)
        : missing(path);
    },
    readdir: (folder) => {
      const entry = entryAt(folder);

      return entry !== undefined && 'folder' in entry
        ? listedIn(held, fakeKey(folder))
        : missing(folder);
    },
  };
}

// The entry a path leads to once its links are followed, a link's target read from the link's folder; undefined when
// nothing is there or the links run in a loop, as Windows gives up on one.
function linkedEntryAt(
  held: Held,
  path: string,
  hopsLeft = 64,
): FakeEntry | undefined {
  const entry = held.get(fakeKey(path))?.entry;
  const target = linkTarget(path, entry);

  if (target === undefined) {
    return entry;
  }

  return hopsLeft > 0 ? linkedEntryAt(held, target, hopsLeft - 1) : undefined;
}

const linkTarget = (
  path: string,
  entry: FakeEntry | undefined,
): string | undefined =>
  entry !== undefined && 'link' in entry
    ? win32.resolve(win32.dirname(path), entry.link)
    : undefined;

const listedIn = (held: Held, key: string): readonly Listed[] =>
  [...held]
    .filter(([path]) => path !== key && fakeKey(win32.dirname(path)) === key)
    .map(([, child]) => ({ name: child.name, ...kindOf(child.entry) }));

export function setForTest(
  context: TestContext,
  variable: string,
  value: string | undefined,
): void {
  const previous = process.env[variable];
  setVariable(variable, value);
  context.after(() => {
    setVariable(variable, previous);
  });
}

function setVariable(variable: string, value: string | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, variable);
  } else {
    process.env[variable] = value;
  }
}

type FileMeasures = Measured['files'][number];

// The measures of a file that has no commits, dependents, functions or classes, but for the values given.
export const fileMeasures = (
  file: string,
  values: Partial<FileMeasures> = {},
): FileMeasures => ({
  file,
  commits: 0,
  dependents: { production: 0, test: 0 },
  largest: undefined,
  exportsConcreteClass: false,
  concreteClassesNamed: [],
  ...values,
});
