import { statSync } from 'node:fs';
import { placeBelow } from './below.ts';
import { repositoryTop, type Repository } from './git.ts';
import type { Host, Listed } from './host.ts';
import {
  type IgnoreFile,
  ignoreFileIn,
  isFileIgnored,
  isFolderIgnored,
  isNamed,
} from './gitignore.ts';

const withSlashes = (path: string): string => path.replaceAll('\\', '/');

// The folders the ignore files match, from the scope, which the walk did not enter; the whole scope when it lies in an
// ignored folder; undefined when no ignore file was applied (outside a repository, or Git listed the files).
export type Ignored = readonly string[] | 'whole scope' | undefined;

export interface Sources {
  readonly root: string;
  readonly all: readonly string[];
  readonly inScope: readonly string[];
  readonly skipped: readonly string[];
  readonly ignored: Ignored;
  // Whether a listed file is a test, judged by its path from the repository's top, the scope's own folders included.
  readonly isTest: (file: string) => boolean;
}

const source = /(?<!\.d)\.[cm]?[jt]sx?$/;

const endsInDotOrSpace = /[. ]$/;

// A test file by name, or in a folder the ESLint presets treat as tests.
export function isTest(file: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?|spec|e2e)\//.test(
    file,
  );
}

// Git never lists what is in .git, whatever its case where names have none; node_modules is left out by choice.
const isNotWalked = (name: string, host: Pick<Host, 'ignoresCase'>): boolean =>
  isNamed(name, '.git', host) || name === 'node_modules';

export interface Walked {
  readonly files: readonly string[];
  readonly skipped: readonly string[];
  readonly ignored: readonly string[] | undefined;
}

// Where the scope sits below the repository's top, and the ignore files above it.
export interface Ignoring {
  readonly prefix: string;
  readonly above: readonly IgnoreFile[];
}

const joined = (...parts: readonly string[]): string =>
  parts.filter((part) => part !== '').join('/');

// readdirSync names a link as a link, so the walk never enters one: on Windows, listing a folder a link leads to on
// \\host\share sends the user's credentials to that host. globSync enters links on Node.js 22. A name ending in a dot
// or a space is reported, not listed: a reader that opens it without the \\?\ prefix opens the name without them.
// Inside a repository, each folder's .gitignore is read as text and what the ignore files match is left out, as Git
// leaves out untracked files they match, without starting Git.
export const filesBelow = (
  root: string,
  host: Host,
  ignoring?: Ignoring,
): Walked => new FolderWalk(root, ignoring, host).walk();

interface Unwalked {
  readonly folder: string;
  readonly ignoreFiles: readonly IgnoreFile[];
}

class FolderWalk {
  readonly #root: string;
  readonly #ignoring: Ignoring | undefined;
  readonly #prefix: string;
  readonly #files: string[] = [];
  readonly #skipped: string[] = [];
  readonly #ignored: string[] = [];
  readonly #folders: Unwalked[];
  readonly #host: Host;

  constructor(root: string, ignoring: Ignoring | undefined, host: Host) {
    this.#root = root;
    this.#ignoring = ignoring;
    this.#host = host;
    // Stryker disable next-line StringLiteral: without `ignoring` no ignore file is read, so the prefix reaches no rule
    this.#prefix = ignoring?.prefix ?? '';
    this.#folders = [{ folder: '', ignoreFiles: ignoring?.above ?? [] }];
  }

  walk(): Walked {
    for (
      let next = this.#folders.pop();
      next !== undefined;
      next = this.#folders.pop()
    ) {
      this.#enter(next);
    }

    return {
      files: this.#files.sort(),
      skipped: this.#skipped.sort(),
      ignored: this.#ignoring === undefined ? undefined : this.#ignored.sort(),
    };
  }

  #enter({ folder, ignoreFiles }: Unwalked): void {
    const entries =
      folder === ''
        ? this.#host.readdir(this.#root)
        : listed(this.#host.path.join(this.#root, folder), this.#host);

    if (
      entries === undefined ||
      (folder !== '' &&
        entries.some((entry) => isNamed(entry.name, '.git', this.#host)))
    ) {
      this.#skipped.push(folder);

      return;
    }

    const applied = this.#withOwnIgnoreFile(folder, entries, ignoreFiles);

    for (const entry of entries) {
      this.#classify(entry, joined(folder, entry.name), applied);
    }
  }

  // The ignore files above the folder, and its own .gitignore inside a repository.
  #withOwnIgnoreFile(
    folder: string,
    entries: readonly Listed[],
    above: readonly IgnoreFile[],
  ): readonly IgnoreFile[] {
    const ownName = entries.find(
      (entry) =>
        isNamed(entry.name, '.gitignore', this.#host) && entry.isFile(),
    )?.name;

    if (this.#ignoring === undefined || ownName === undefined) {
      return above;
    }

    return [
      ...above,
      ignoreFileIn(
        joined(this.#prefix, folder),
        this.#host
          .readFile(this.#host.path.join(this.#root, folder, ownName))
          .toString('utf8'),
        this.#host,
      ),
    ];
  }

  // Lists the entry at `path` as a file, a folder to walk, skipped or ignored.
  #classify(
    entry: Listed,
    path: string,
    ignoreFiles: readonly IgnoreFile[],
  ): void {
    if (entry.isDirectory()) {
      this.#classifyFolder(entry, path, ignoreFiles);
    } else if (entry.isSymbolicLink() || endsInDotOrSpace.test(entry.name)) {
      this.#skipped.push(path);
    } else if (
      entry.isFile() &&
      !isFileIgnored(ignoreFiles, joined(this.#prefix, path))
    ) {
      this.#files.push(path);
    }
  }

  #classifyFolder(
    entry: Listed,
    path: string,
    ignoreFiles: readonly IgnoreFile[],
  ): void {
    if (isNotWalked(entry.name, this.#host)) {
      return;
    }

    if (endsInDotOrSpace.test(entry.name)) {
      this.#skipped.push(path);
    } else if (isFolderIgnored(ignoreFiles, joined(this.#prefix, path))) {
      this.#ignored.push(path);
    } else {
      this.#folders.push({ folder: path, ignoreFiles });
    }
  }
}

// .git/info/exclude, then the .gitignore of each folder from the top down to the one above the scope (`root`). A folder
// on the way that these ignore makes the whole scope ignored: Git re-includes nothing below an ignored folder.
export function ignoringAt(
  top: string,
  root: string,
  host: Host,
): Ignoring | 'whole scope' {
  const prefix = withSlashes(host.path.relative(top, root));
  // At the top itself the prefix is '', which names the top a second time. The top and the scope's own .gitignore are
  // then read again here or by the walk, and the same rules applied twice decide the same.
  const folders = [
    '',
    ...prefix
      .split('/')
      .map((_, index, parts) => joined(...parts.slice(0, index + 1))),
  ];
  const ignoreFileAt = (folder: string, path: string): IgnoreFile[] => {
    const text = plainFileText(top, path, host);

    return text === undefined ? [] : [ignoreFileIn(folder, text, host)];
  };
  let above = ignoreFileAt('', '.git/info/exclude');

  for (const folder of folders) {
    if (folder !== '' && isFolderIgnored(above, folder)) {
      return 'whole scope';
    }

    above = [...above, ...ignoreFileAt(folder, joined(folder, '.gitignore'))];
  }

  return { prefix, above };
}

// The text of a file below `top`, read only when no part of its path is a link.
function plainFileText(
  top: string,
  path: string,
  host: Host,
): string | undefined {
  const parts = path.split('/');
  let current = top;

  for (const [index, part] of parts.entries()) {
    current = host.path.join(current, part);
    const stats = host.lstat(current);

    if (
      stats === undefined ||
      !(index === parts.length - 1 ? stats.isFile() : stats.isDirectory())
    ) {
      return undefined;
    }
  }

  return host.readFile(current).toString('utf8');
}

const unlistable = new Set(['EPERM', 'EACCES']);

function listed(folder: string, host: Host): readonly Listed[] | undefined {
  try {
    return host.readdir(folder);
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      typeof error.code === 'string' &&
      unlistable.has(error.code)
    ) {
      return undefined;
    }

    throw error;
  }
}

// A link, or a file below a linked folder, could lead outside the root, so it is checked before anything opens it.
// A link that stays below the root is left out too: the file it leads to is listed under its own path.
function isSourceOnDisk(root: string, host: Host): (file: string) => boolean {
  const place = placeBelow(root, host);

  return (file) =>
    source.test(file) &&
    place(file) === 'direct' &&
    statSync(host.path.join(root, file), {
      throwIfNoEntry: false,
    })?.isFile() === true;
}

export const sources = (
  scope: string,
  repository: Repository | undefined,
  host: Host,
): Sources =>
  repository === undefined
    ? sourcesWalked(scope, host)
    : sourcesListedByGit(repository, host);

// A link could lead anywhere, outside the repository too, so the walk starts at no link, as it enters none.
const isReachedThroughLink = (
  root: string,
  top: string | undefined,
  host: Host,
): boolean =>
  host.lstat(root)?.isSymbolicLink() === true ||
  (top !== undefined && placeBelow(top, host)(root) !== 'direct');

// The ignore files that apply to a scope reached through no link; undefined outside a repository.
function ignoringBelowTop(
  root: string,
  host: Host,
): Ignoring | 'whole scope' | undefined {
  const top = repositoryTop(root, host);

  if (isReachedThroughLink(root, top, host)) {
    throw new Error(
      `${root} is a link or lies below one, and an audit of a repository not trusted enters no link`,
    );
  }

  return top === undefined ? undefined : ignoringAt(top, root, host);
}

// The walk names files from the scope, so the folders from the repository's top down to it are put back first.
const testsBelow = (
  ignoring: Ignoring | undefined,
): ((file: string) => boolean) =>
  ignoring === undefined
    ? isTest
    : (file) => isTest(joined(ignoring.prefix, file));

function sourcesWalked(scope: string, host: Host): Sources {
  const root = host.resolve(scope);
  const ignoring = ignoringBelowTop(root, host);

  if (ignoring === 'whole scope') {
    return {
      root,
      all: [],
      inScope: [],
      skipped: [],
      ignored: ignoring,
      isTest,
    };
  }

  const { files, skipped, ignored } = filesBelow(root, host, ignoring);
  const all = files.filter(isSourceOnDisk(root, host));

  return {
    root,
    all,
    inScope: all,
    skipped,
    ignored,
    isTest: testsBelow(ignoring),
  };
}

function sourcesListedByGit(repository: Repository, host: Host): Sources {
  const { git, top, prefix } = repository;
  const all = git([
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--full-name',
    ':/',
  ])
    .split('\n')
    .filter(isSourceOnDisk(top, host));

  return {
    root: top,
    all,
    inScope: all.filter((file) => file.startsWith(prefix)),
    skipped: [],
    ignored: undefined,
    isTest,
  };
}
