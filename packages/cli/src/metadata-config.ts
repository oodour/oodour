import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, normalize } from 'node:path';
import { namesNetworkPath } from './below.ts';
import { from, pathsFrom, readingsOf, refuse } from './metadata-paths.ts';

export type ConfigReader = (file: string) => string;

const mostIncludes = 10;

// Which values Git reads as paths, and from where, depends on the key and the command; every value is checked as a
// path from every folder Git could read it from.
export interface ConfigCheck {
  readonly readConfig: ConfigReader;
  readonly local: (path: string) => string | undefined;
  readonly places: readonly string[];
}

export function assertLocalConfig(
  file: string,
  check: ConfigCheck,
  depth = 0,
): void {
  for (const local of readingsOf(file)) {
    if (lstatSync(local, { throwIfNoEntry: false }) !== undefined) {
      assertLocalConfigReading({ file, local, check, depth });
    }
  }
}

// One reading of a config file: the file as named, the local path it was read from, and how many includes deep it is.
interface ConfigReading {
  readonly file: string;
  readonly local: string;
  readonly check: ConfigCheck;
  readonly depth: number;
}

// One value of a config entry, read as a path.
interface ConfigPath {
  readonly key: string;
  readonly value: string;
  readonly path: string;
}

function assertLocalConfigReading(reading: ConfigReading): void {
  const { file, local, check, depth } = reading;

  if (depth > mostIncludes) {
    refuse(`${file} is included more than ${String(mostIncludes)} deep`);
  }

  // `git config --list -z` writes each entry as its key, a newline and its value (none for a bare key), then a NUL.
  for (const entry of check.readConfig(local).split('\0')) {
    const key = entry.replace(/\n.*/s, '');
    const value = entry.slice(key.length + 1);

    // Git reaches no remote here (GIT_ALLOW_PROTOCOL=none, no lazy fetch), so a remote may live anywhere.
    if (!/^remote\..+\.(?:url|pushurl)$/.test(key)) {
      for (const path of pathsIn(value)) {
        assertLocalPath(reading, { key, value, path });
      }
    }
  }
}

const isInclude = (key: string): boolean =>
  key === 'include.path' || /^includeif\..+\.path$/.test(key);

// A path that starts with `~/` is read from the home folder.
const isFromHome = (path: string): boolean => path.startsWith('~/');

const nameOf = (path: string): string =>
  isFromHome(path) ? path.slice(2) : path;

function assertLocalPath(reading: ConfigReading, named: ConfigPath): void {
  const { key, value, path } = named;
  const { local, check } = reading;

  if (namesNetworkPath(path)) {
    refuse(`${key} in ${local} names a network path (${value})`);
  }

  if (
    (isFromHome(path) ? [homedir()] : check.places)
      .flatMap((place) => from(place, nameOf(path)))
      .flatMap((read) => [read, normalize(read)])
      .some((read) => check.local(read) === undefined)
  ) {
    refuse(`${key} in ${local} leads to a network path (${value})`);
  }

  if (isInclude(key)) {
    assertLocalIncluded(reading, path);
  }
}

// Git reads a relative include from the folder of the config file as it named it, before any link, and one named from
// its drive from the folder Git runs in.
function assertLocalIncluded(reading: ConfigReading, path: string): void {
  const { check } = reading;
  const folders = isFromHome(path)
    ? [homedir()]
    : [dirname(reading.file), dirname(reading.local)];

  for (const included of new Set(
    folders.flatMap((base) => pathsFrom(base, nameOf(path), check.places)),
  )) {
    assertLocalConfig(included, check, reading.depth + 1);
  }
}

// Git reads some values as a path only after a prefix: `:(optional)`, `%(prefix)/`, or a format such as `files://`.
function pathsIn(value: string): ReadonlySet<string> {
  const required = value.replace(/^:\(optional\)/, '');
  const unprefixed = required.replace(/^%\(prefix\)\//, '');

  return new Set([
    value,
    required,
    unprefixed,
    unprefixed.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''),
  ]);
}
