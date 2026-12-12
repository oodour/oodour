import { cachedLocalPath, localPath, namesNetworkPath } from './below.ts';
import { gitText } from './git-text.ts';
import type { Host } from './host.ts';
import {
  assertLocalConfig,
  type ConfigCheck,
  type ConfigReader,
} from './metadata-config.ts';
import { type GitRuns, readingsFrom, refuse } from './metadata-paths.ts';

// Git opens the files its metadata names, wherever they are, and on Windows opening \\host\share sends the user's
// credentials to that host. So the metadata is read here first, without git, and a network path in it refuses the
// repository.
export function assertLocalMetadata(
  folder: string,
  readConfig: ConfigReader,
  host: Host,
): void {
  const real =
    localPath(folder, host) ??
    refuse(`${folder} is a network or device path, or leads to one`);
  // The top of the work tree, which Git reads a relative path in the config from, holds the folder.
  const workTreeTops = foldersUpFrom(real, host);

  // Git takes the first git folder on the way up that it accepts as one, and its rules for that have more corners
  // than a copy of them would keep up with. So every folder it could take is checked.
  const runs: GitRuns = { cwds: workTreeTops, host };
  const check = { ...runs, readConfig, local: cachedLocalPath(host) };

  for (const gitFolder of workTreeTops.flatMap((folder) =>
    gitFoldersIn(folder, runs),
  )) {
    assertLocalRepository(gitFolder, check);
  }
}

const foldersUpFrom = (folder: string, host: Host): readonly string[] =>
  host.path.dirname(folder) === folder
    ? [folder]
    : [folder, ...foldersUpFrom(host.path.dirname(folder), host)];

function assertLocalRepository(gitFolder: string, tops: ConfigCheck): void {
  const { host } = tops;
  const commonFolders = commonFoldersOf(gitFolder, tops);
  const check = {
    ...tops,
    cwds: [...new Set([...tops.cwds, gitFolder, ...commonFolders])],
  };

  for (const commonFolder of commonFolders) {
    assertLocalConfig(host.path.join(commonFolder, 'config'), check);
  }

  assertLocalConfig(host.path.join(gitFolder, 'config.worktree'), check);
  assertLocalFolders(gitFolder, commonFolders, check);
}

// The folders a commondir file in the git folder points to, or the git folder itself.
function commonFoldersOf(gitFolder: string, runs: GitRuns): readonly string[] {
  const { host } = runs;
  const named = host.path.join(gitFolder, 'commondir');
  const commondir =
    localPath(named, host) ?? refuse(`${named} leads to a network path`);
  const pointed =
    host.lstat(commondir)?.isFile() === true
      ? pointedFolders(commondir, commondirOf, gitFolder, runs)
      : [];

  return pointed.length === 0 ? [gitFolder] : pointed;
}

// The links, alternates and reftables of the git folder and its common folders.
function assertLocalFolders(
  gitFolder: string,
  commonFolders: readonly string[],
  runs: GitRuns,
): void {
  const { host } = runs;
  const walked = new Set<string>();

  for (const metadataFolder of [gitFolder, ...commonFolders]) {
    assertLocalLinks(metadataFolder, walked, host);
  }

  for (const commonFolder of commonFolders) {
    assertLocalAlternates(
      host.path.join(commonFolder, 'objects'),
      walked,
      runs,
    );
  }

  for (const metadataFolder of [gitFolder, ...commonFolders]) {
    assertLocalTables(host.path.join(metadataFolder, 'reftable'), host);
  }
}

// Git reads each table that tables.list names from the reftable folder.
function assertLocalTables(reftable: string, host: Host): void {
  const file = host.path.join(reftable, 'tables.list');

  for (const line of linesOf(file, host)) {
    if (namesNetworkPath(line)) {
      refuse(`${file} names a network path (${line})`);
    }

    readingsFrom(
      reftable,
      line,
      `${file} names a path that leads to a network path (${line})`,
      {
        // Stryker disable next-line ArrayDeclaration: a name from its drive is read from a folder only when the folder is on that drive, and the mutant's folder is on none
        cwds: [],
        host,
      },
    );
  }
}

function linesOf(file: string, host: Host): readonly string[] {
  const local =
    localPath(file, host) ?? refuse(`${file} leads to a network path`);

  if (host.lstat(local)?.isFile() !== true) {
    // Stryker disable next-line ArrayDeclaration: a line that names a folder that does not exist refuses nothing
    return [];
  }

  // Stryker disable next-line MethodExpression: an empty line names the folder the list is read from, which is local and walked already, so keeping it refuses nothing more
  return gitText(host.readFile(local)).split(/\r?\n/).filter(Boolean);
}

// Git reads borrowed objects from the folders an alternates file names, each line a path from the objects folder. It
// takes the alternates files of borrowed folders too, down to a folder this many borrowings deep, and reads the objects
// of the folders that one names but not their alternates.
const mostAlternates = 5;

function assertLocalAlternates(
  objects: string,
  walked: Set<string>,
  runs: GitRuns,
  depth = 0,
): void {
  if (depth > mostAlternates) {
    return;
  }

  const { host } = runs;

  for (const file of [
    host.path.join(objects, 'info', 'alternates'),
    host.path.join(objects, 'info', 'http-alternates'),
  ]) {
    for (const line of linesOf(file, host)) {
      const refusal = `${file} names a network path (${line})`;
      const lent = namesNetworkPath(line)
        ? refuse(refusal)
        : readingsFrom(objects, line, refusal, runs);

      for (const reading of lent) {
        assertLocalLinks(reading, walked, host);
        assertLocalAlternates(reading, walked, runs, depth + 1);
      }
    }
  }
}

// readdirSync with `recursive` goes through links, so the folders are walked one at a time, a link is only read, and
// the local folder a link leads to is walked in turn, once.
function assertLocalLinks(
  folder: string,
  walked: Set<string>,
  host: Host,
): void {
  if (walked.has(folder) || host.lstat(folder)?.isDirectory() !== true) {
    return;
  }

  walked.add(folder);

  for (const entry of host.readdir(folder)) {
    const path = host.path.join(folder, entry.name);

    // Stryker disable next-line ConditionalExpression: `true` takes every entry for a link, and an entry that is none is its own local path, so it is walked or left all the same; `false`, which follows no link, is killed by "a link in the git folder that leads to a network path is refused before Git runs"
    if (entry.isSymbolicLink()) {
      assertLocalLinks(
        localPath(path, host) ?? refuse(`${path} leads to a network path`),
        walked,
        host,
      );

      continue;
    }

    // Stryker disable next-line ConditionalExpression: `true` walks every entry, and the walk returns at once for anything but a folder; `false`, which walks no subfolder, is killed by "a link that leads to a network path in a folder below the git folder is refused, naming the link"
    if (entry.isDirectory()) {
      assertLocalLinks(path, walked, host);
    }
  }
}

// The folder's .git, then the folder itself as a bare repository.
function gitFoldersIn(folder: string, runs: GitRuns): readonly string[] {
  const { host } = runs;
  const has = (name: string): boolean =>
    host.lstat(host.path.join(folder, name)) !== undefined;
  const bare =
    has('HEAD') && (has('commondir') || (has('objects') && has('refs')));
  // Stryker disable next-line ArrayDeclaration: a git folder that does not exist holds nothing to refuse
  const bareFolders = bare ? [folder] : [];

  return [...dotGitFolders(folder, runs), ...bareFolders];
}

// A .git folder by its name too: Git reads the relative names in it from there. A .git that does not exist holds
// nothing to refuse, so it is looked into all the same.
function dotGitFolders(folder: string, runs: GitRuns): readonly string[] {
  const { host } = runs;
  const named = host.path.join(folder, '.git');
  const dotGit =
    localPath(named, host) ?? refuse(`${named} leads to a network path`);

  if (host.lstat(dotGit)?.isFile() === true) {
    return pointedFolders(dotGit, gitdirOf, folder, runs);
  }

  return [...new Set([named, dotGit])];
}

// Git reads all of a .git file after `gitdir: `, and all of a commondir file, less the line ends at its end.
const commondirOf = (text: string): string => text.replace(/[\r\n]+$/, '');
const gitdirOf = (text: string): string | undefined =>
  text.startsWith('gitdir: ')
    ? commondirOf(text.slice('gitdir: '.length))
    : undefined;

// A file such as .git or commondir that names another folder; a relative name is read from `base`.
function pointedFolders(
  file: string,
  nameIn: (text: string) => string | undefined,
  base: string,
  runs: GitRuns,
): readonly string[] {
  const named = nameIn(gitText(runs.host.readFile(file)));

  if (named === undefined) {
    // Stryker disable next-line ArrayDeclaration: a git folder that does not exist holds nothing to refuse
    return [];
  }

  if (namesNetworkPath(named)) {
    refuse(`${file} points to a network path (${named})`);
  }

  return [
    ...readingsFrom(
      base,
      named,
      `${file} points to a path that leads to a network path (${named})`,
      runs,
    ),
  ];
}
