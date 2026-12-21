import {
  type Dirent,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  type Stats,
} from 'node:fs';
import { homedir } from 'node:os';
import path, { type PlatformPath, resolve } from 'node:path';

export type Kind = Pick<Stats, 'isFile' | 'isDirectory' | 'isSymbolicLink'>;

export type Listed = Pick<
  Dirent,
  'name' | 'isFile' | 'isDirectory' | 'isSymbolicLink'
>;

// What the scripts read from the system they run on: its path rules and its files. Some reads go to the real system
// whatever the host, as no test needs a fake of them: Git and the programs it starts, the real path Git's work tree is
// checked against, whether a listed source is a file (statSync follows links), the sources the measures parse, and
// TypeScript's module resolution.
export interface Host {
  // Without `resolve`, which would read the process's working folder; `resolve` below reads the host's.
  readonly path: Omit<PlatformPath, 'resolve'>;
  // From the host's working folder; on Windows, a name such as `D:sub` from that drive's working folder.
  readonly resolve: (...paths: readonly string[]) => string;
  readonly homedir: () => string;
  readonly ignoresCase: boolean;
  readonly lstat: (path: string) => Kind | undefined;
  // The kind of what a path leads to, its links followed; undefined when nothing is there.
  readonly stat: (path: string) => Kind | undefined;
  readonly readlink: (path: string) => string;
  readonly readFile: (path: string) => Buffer;
  readonly readdir: (path: string) => readonly Listed[];
}

// Git sets core.ignoreCase on the file systems of Windows and macOS when it creates a repository.
export const ignoresCase = (platform: NodeJS.Platform): boolean =>
  platform === 'win32' || platform === 'darwin';

export const nodeHost: Host = {
  path,
  resolve,
  homedir,
  ignoresCase: ignoresCase(process.platform),
  lstat: (file) => lstatSync(file, { throwIfNoEntry: false }),
  stat: (file) => statSync(file, { throwIfNoEntry: false }),
  readlink: (file) => readlinkSync(file),
  readFile: (file) => readFileSync(file),
  readdir: (folder) => readdirSync(folder, { withFileTypes: true }),
};
