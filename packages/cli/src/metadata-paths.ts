import { childPath, localPath } from './below.ts';
import type { Host } from './host.ts';

export const refuse = (reason: string): never => {
  throw new Error(`git: ${reason}`);
};

// The local path Git would read for `path`, or a refusal when it is, or leads to, a network or device path.
export const localOrRefuse = (
  path: string,
  refusal: string,
  host: Host,
): string => localPath(path, host) ?? refuse(refusal);

// The folders Git may run in, which it reads a name such as `D:sub` from, and the system it runs on.
export interface GitRuns {
  readonly cwds: readonly string[];
  readonly host: Host;
}

const windowsPaths = (host: Host): boolean => host.path.sep === '\\';

const driveRelative = (name: string, host: Host): RegExpExecArray | null =>
  windowsPaths(host) ? /^([a-z]:)(?![\\/])(.*)/is.exec(name) : null;

// Not `resolve`, which would take a `..` by its text only; readingsOf takes it both ways. Git on Windows opens a name
// such as `D:sub` from that drive's current folder, which is the folder Git runs in when the base is on that drive, and
// a name such as `\sub` from the root of the drive it runs on.
export function from(
  base: string,
  name: string,
  host: Host,
): readonly string[] {
  const named = driveRelative(name, host);

  if (named !== null) {
    return fromDrive(base, named, host);
  }

  if (windowsPaths(host) && /^[\\/](?![\\/])/.test(name)) {
    return [`${host.path.parse(base).root}${name.slice(1)}`, name];
  }

  return [
    host.path.isAbsolute(name) ? name : childPath(base, name, host.path.sep),
  ];
}

function fromDrive(
  base: string,
  named: RegExpExecArray,
  host: Host,
): readonly string[] {
  // Stryker disable next-line StringLiteral: the match and both groups take part in every match, so no default is used
  const [name = '', drive = '', rest = ''] = named;
  const sameDrive = base.slice(0, 2).toLowerCase() === drive.toLowerCase();

  // Stryker disable next-line ArrayDeclaration: a name that leads to nothing is local, so one more reading by such a name refuses nothing
  const fromBase = sameDrive ? [childPath(base, rest, host.path.sep)] : [];

  return [`${drive}\\${rest}`, host.resolve(name), ...fromBase];
}

export const pathsFrom = (
  base: string,
  name: string,
  { cwds, host }: GitRuns,
): readonly string[] => [
  ...new Set(
    (driveRelative(name, host) === null ? [base] : [base, ...cwds]).flatMap(
      (folder) => from(folder, name, host),
    ),
  ),
];

export const readingsFrom = (
  base: string,
  name: string,
  refusal: string,
  runs: GitRuns,
): ReadonlySet<string> =>
  new Set(
    pathsFrom(base, name, runs).flatMap((path) => [
      ...readingsOf(path, refusal, runs.host),
    ]),
  );

// The system Git runs on takes a `..` by its text or after following the links before it, depending on the platform
// and the call, so a path is read both ways.
export function readingsOf(
  path: string,
  refusal: string,
  host: Host,
): ReadonlySet<string> {
  return new Set(
    [path, host.path.normalize(path)].map((reading) =>
      localOrRefuse(reading, refusal, host),
    ),
  );
}
