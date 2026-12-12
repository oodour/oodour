import type { Host } from './host.ts';

export type Place = 'direct' | 'linked';

const mostLinks = 40;

export function pathBelow(
  root: string,
  path: string,
  host: Host,
): string | undefined {
  const below = host.path.relative(root, host.resolve(root, path));

  return below === '..' ||
    below.startsWith(`..${host.path.sep}`) ||
    host.path.isAbsolute(below)
    ? undefined
    : below;
}

// Where the separator is a backslash, a slash separates too.
const segmentsOf = (path: string, sep: string): readonly string[] =>
  path.split(sep).flatMap((part) => part.split('/'));

interface Walk {
  readonly base: string;
  readonly segments: readonly string[];
}

interface Walked {
  readonly path: string;
  readonly links: number;
}

// The ground a walk crosses: its path rules, where an absolute link target starts, what each path holds, and whether
// a `..` at the base ends the walk or stays at the base.
interface Ground {
  readonly path: Host['path'];
  readonly startAbsolute: (target: string) => Walk | undefined;
  readonly entryAt: (path: string) => Entry;
  readonly endsAtStepBackFromBase: boolean;
}

// What a step decides: carry on walking, or end the walk with this result.
type Step =
  | { readonly done: false }
  | { readonly done: true; readonly result: Walked | undefined };

const carryOn: Step = { done: false };

const endWith = (result: Walked | undefined): Step => ({ done: true, result });

// Links are followed by reading them, never by opening their targets: on Windows, opening a link to \\host\share
// sends the user's credentials to that host. A path is walked one segment at a time, since a system that follows a
// link before it applies `..` can step back out of the folder that link led into.
class Walker {
  #base: string;
  #walked: string[] = [];
  // The path after each walked segment, so a long path is not joined again at every step.
  #trail: string[] = [];
  #pending: string[];
  #links = 0;
  readonly #ground: Ground;

  constructor(start: Walk, ground: Ground) {
    this.#base = start.base;
    this.#pending = [...start.segments];
    this.#ground = ground;
  }

  walk(): Walked | undefined {
    for (
      let segment = this.#pending.shift();
      segment !== undefined;
      segment = this.#pending.shift()
    ) {
      const step = this.#stepTo(segment);

      if (step.done) {
        return step.result;
      }
    }

    return {
      path: this.#ground.path.join(this.#base, ...this.#walked),
      links: this.#links,
    };
  }

  #stepTo(segment: string): Step {
    if (segment === '' || segment === '.') {
      return carryOn;
    }

    if (segment === '..') {
      return this.#stepBack();
    }

    return this.#stepInto(segment);
  }

  #stepBack(): Step {
    this.#trail.pop();

    return this.#walked.pop() === undefined &&
      this.#ground.endsAtStepBackFromBase
      ? endWith(undefined)
      : carryOn;
  }

  #stepInto(segment: string): Step {
    const path = childPath(
      this.#trail.at(-1) ?? this.#base,
      segment,
      this.#ground.path.sep,
    );
    const entry = this.#ground.entryAt(path);

    // Nothing below a missing entry is a link, so only a step back can lead anywhere else.
    if (!entry.exists && !this.#pending.includes('..')) {
      return endWith({
        path: this.#ground.path.join(path, ...this.#pending),
        links: this.#links,
      });
    }

    if (entry.target === undefined) {
      this.#walked.push(segment);
      this.#trail.push(path);

      return carryOn;
    }

    return this.#follow(entry.target);
  }

  #follow(target: string): Step {
    if (this.#links === mostLinks) {
      return endWith(undefined);
    }

    this.#links += 1;
    const next = this.#ground.path.isAbsolute(target)
      ? this.#ground.startAbsolute(target)
      : {
          base: this.#base,
          segments: [
            ...this.#walked,
            ...segmentsOf(target, this.#ground.path.sep),
          ],
        };

    if (next === undefined) {
      return endWith(undefined);
    }

    this.#base = next.base;
    this.#walked = [];
    this.#trail = [];
    this.#pending = [...next.segments, ...this.#pending];

    return carryOn;
  }
}

const walk = (start: Walk, ground: Ground): Walked | undefined =>
  new Walker(start, ground).walk();

export function placeBelow(
  root: string,
  host: Host,
): (path: string) => Place | undefined {
  const { sep } = host.path;
  const isAbsolute = (path: string): boolean => host.path.isAbsolute(path);
  const entryAt = remembered(readEntryOn(host));
  // Only the part of an absolute path before its first `..` names a place by its text alone.
  const fromRoot = (path: string): Walk | undefined => {
    const segments = segmentsOf(path, sep);
    const stepBack = segments.indexOf('..');
    const plainCount = stepBack === -1 ? segments.length : stepBack;
    const plain = segments.slice(0, plainCount).join(sep);
    const below = isAbsolute(plain) ? pathBelow(root, plain, host) : undefined;

    return below === undefined
      ? undefined
      : {
          base: root,
          segments: [...segmentsOf(below, sep), ...segments.slice(plainCount)],
        };
  };

  return (path) => {
    const start = isAbsolute(path)
      ? fromRoot(path)
      : { base: root, segments: segmentsOf(path, sep) };
    const walked =
      start &&
      walk(start, {
        path: host.path,
        startAbsolute: fromRoot,
        entryAt,
        endsAtStepBackFromBase: true,
      });

    return walked && (walked.links === 0 ? 'direct' : 'linked');
  };
}

// The path of `name` in `folder`, without `join`, which would apply a `..` by its text. A root such as `/` ends in the
// separator already, and `//name` would name a network path.
export const childPath = (folder: string, name: string, sep: string): string =>
  folder.endsWith(sep) ? `${folder}${name}` : `${folder}${sep}${name}`;

// \\host\share and //host/share name a network path; \\?\ and \\.\ are device paths that can name one too.
export const namesNetworkPath = (path: string): boolean =>
  /^[\\/]{2}/.test(path);

const fromFilesystemRootOn =
  (path: Host['path']) =>
  (name: string): Walk | undefined => {
    if (namesNetworkPath(name)) {
      return undefined;
    }

    const { root } = path.parse(name);

    return {
      base: root,
      segments: segmentsOf(name.slice(root.length), path.sep),
    };
  };

export const localPath = (path: string, host: Host): string | undefined =>
  localPathWith(path, readEntryOn(host), fromFilesystemRootOn(host.path), host);

// For many paths in a short time: each entry is read once, so a change made to it meanwhile goes unseen.
export function cachedLocalPath(
  host: Host,
): (path: string) => string | undefined {
  const entryAt = remembered(readEntryOn(host));
  const fromFilesystemRoot = fromFilesystemRootOn(host.path);

  return (path) => localPathWith(path, entryAt, fromFilesystemRoot, host);
}

function localPathWith(
  path: string,
  entryAt: (path: string) => Entry,
  fromFilesystemRoot: (name: string) => Walk | undefined,
  host: Host,
): string | undefined {
  // A relative name is put below the working folder by its text, so a `..` in it is walked, not applied by text.
  const start = fromFilesystemRoot(
    host.path.isAbsolute(path)
      ? path
      : childPath(host.resolve(), path, host.path.sep),
  );

  // A `..` at the filesystem root names the root itself.
  return (
    start &&
    walk(start, {
      path: host.path,
      startAbsolute: fromFilesystemRoot,
      entryAt,
      endsAtStepBackFromBase: false,
    })?.path
  );
}

interface Entry {
  readonly exists: boolean;
  readonly target: string | undefined;
}

// Below a file, past the longest name, or in a folder the user may not search, nothing can be opened, Git included.
const unreachable = new Set(['ENOTDIR', 'ENAMETOOLONG', 'EACCES']);

function readEntryOn(host: Host): (path: string) => Entry {
  return function readEntry(path: string): Entry {
    try {
      const stats = host.lstat(path);

      return {
        exists: stats !== undefined,
        target:
          stats?.isSymbolicLink() === true ? host.readlink(path) : undefined,
      };
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        typeof error.code === 'string' &&
        unreachable.has(error.code)
      ) {
        return { exists: false, target: undefined };
      }

      throw error;
    }
  };
}

function remembered(read: (path: string) => Entry): (path: string) => Entry {
  const entries = new Map<string, Entry>();

  return (path) => {
    const known = entries.get(path) ?? read(path);
    entries.set(path, known);

    return known;
  };
}
