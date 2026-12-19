import { cachedLocalPath, namesNetworkPath } from './below.ts';
import { gitText } from './git-text.ts';
import type { Host } from './host.ts';
import {
  assertLocalConfig,
  type ConfigCheck,
  type ConfigReader,
} from './metadata-config.ts';
import {
  type GitRuns,
  localOrRefuse,
  readingsFrom,
  refuse,
} from './metadata-paths.ts';

// Git opens the files its metadata names, wherever they are, and on Windows opening \\host\share sends the user's
// credentials to that host. So the metadata is read here first, without git, and a network path in it refuses the
// repository.
export function assertLocalMetadata(
  folder: string,
  readConfig: ConfigReader,
  host: Host,
): void {
  const real = localOrRefuse(
    folder,
    `${folder} is a network or device path, or leads to one`,
    host,
  );
  // The top of the work tree, which Git reads a relative path in the config from, holds the folder.
  const workTreeTops = foldersUpFrom(real, host);

  // Git takes the first git folder on the way up that it accepts as one, and its rules for that have more corners
  // than a copy of them would keep up with. So every folder it could take is checked.
  const runs: GitRuns = { cwds: workTreeTops, host };
  const check = { ...runs, readConfig, local: cachedLocalPath(host) };

  for (const gitFolder of workTreeTops.flatMap((folder) =>
    gitFoldersIn(folder, runs),
  )) {
    new RepositoryMetadata(gitFolder, check).assertLocal();
  }
}

const foldersUpFrom = (folder: string, host: Host): readonly string[] =>
  host.path.dirname(folder) === folder
    ? [folder]
    : [folder, ...foldersUpFrom(host.path.dirname(folder), host)];

// Git reads borrowed objects from the folders an alternates file names, each line a path from the objects folder. It
// takes the alternates files of borrowed folders too, down to a folder this many borrowings deep, and reads the objects
// of the folders that one names but not their alternates.
const mostAlternates = 5;

// One git folder and the common folders it shares, checked together: Git may run in any of them, and a folder that
// links or alternates lead back to is walked once.
class RepositoryMetadata {
  readonly #gitFolder: string;
  readonly #commonFolders: readonly string[];
  readonly #check: ConfigCheck;
  readonly #walked = new Set<string>();

  constructor(gitFolder: string, tops: ConfigCheck) {
    const commonFolders = commonFoldersOf(gitFolder, tops);

    this.#gitFolder = gitFolder;
    this.#commonFolders = commonFolders;
    this.#check = {
      ...tops,
      cwds: [...new Set([...tops.cwds, gitFolder, ...commonFolders])],
    };
  }

  assertLocal(): void {
    this.#assertLocalConfigs();
    this.#assertLocalFolders();
  }

  #assertLocalConfigs(): void {
    const { host } = this.#check;

    for (const commonFolder of this.#commonFolders) {
      assertLocalConfig(host.path.join(commonFolder, 'config'), this.#check);
    }

    assertLocalConfig(
      host.path.join(this.#gitFolder, 'config.worktree'),
      this.#check,
    );
  }

  // The links, alternates and reftables of the git folder and its common folders.
  #assertLocalFolders(): void {
    const { host } = this.#check;

    for (const metadataFolder of this.#metadataFolders()) {
      this.#assertLocalLinks(metadataFolder);
    }

    for (const commonFolder of this.#commonFolders) {
      this.#assertLocalAlternates(host.path.join(commonFolder, 'objects'));
    }

    for (const metadataFolder of this.#metadataFolders()) {
      assertLocalTables(host.path.join(metadataFolder, 'reftable'), host);
    }
  }

  #metadataFolders(): readonly string[] {
    return [this.#gitFolder, ...this.#commonFolders];
  }

  #assertLocalAlternates(objects: string, depth = 0): void {
    if (depth > mostAlternates) {
      return;
    }

    const { host } = this.#check;

    for (const file of [
      host.path.join(objects, 'info', 'alternates'),
      host.path.join(objects, 'info', 'http-alternates'),
    ]) {
      for (const line of linesOf(file, host)) {
        const refusal = `${file} names a network path (${line})`;
        const lent = namesNetworkPath(line)
          ? refuse(refusal)
          : readingsFrom(objects, line, refusal, this.#check);

        for (const reading of lent) {
          this.#assertLocalLinks(reading);
          this.#assertLocalAlternates(reading, depth + 1);
        }
      }
    }
  }

  // readdirSync with `recursive` goes through links, so the folders are walked one at a time, a link is only read, and
  // the local folder a link leads to is walked in turn, once.
  #assertLocalLinks(folder: string): void {
    const { host } = this.#check;

    if (
      this.#walked.has(folder) ||
      host.lstat(folder)?.isDirectory() !== true
    ) {
      return;
    }

    this.#walked.add(folder);

    for (const entry of host.readdir(folder)) {
      const path = host.path.join(folder, entry.name);

      // Stryker disable next-line ConditionalExpression: `true` takes every entry for a link, and an entry that is none is its own local path, so it is walked or left all the same; `false`, which follows no link, is killed by "a link in the git folder that leads to a network path is refused before Git runs"
      if (entry.isSymbolicLink()) {
        this.#assertLocalLinks(
          localOrRefuse(path, `${path} leads to a network path`, host),
        );

        continue;
      }

      // Stryker disable next-line ConditionalExpression: `true` walks every entry, and the walk returns at once for anything but a folder; `false`, which walks no subfolder, is killed by "a link that leads to a network path in a folder below the git folder is refused, naming the link"
      if (entry.isDirectory()) {
        this.#assertLocalLinks(path);
      }
    }
  }
}

// The folders a commondir file in the git folder points to, or the git folder itself.
function commonFoldersOf(gitFolder: string, runs: GitRuns): readonly string[] {
  const { host } = runs;
  const named = host.path.join(gitFolder, 'commondir');
  const commondir = localOrRefuse(
    named,
    `${named} leads to a network path`,
    host,
  );
  const pointed =
    host.lstat(commondir)?.isFile() === true
      ? pointedFolders(commondir, commondirOf, gitFolder, runs)
      : [];

  return pointed.length === 0 ? [gitFolder] : pointed;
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
  const local = localOrRefuse(file, `${file} leads to a network path`, host);

  if (host.lstat(local)?.isFile() !== true) {
    // Stryker disable next-line ArrayDeclaration: a line that names a folder that does not exist refuses nothing
    return [];
  }

  // Stryker disable next-line MethodExpression: an empty line names the folder the list is read from, which is local and walked already, so keeping it refuses nothing more
  return gitText(host.readFile(local)).split(/\r?\n/).filter(Boolean);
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
  const dotGit = localOrRefuse(named, `${named} leads to a network path`, host);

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
