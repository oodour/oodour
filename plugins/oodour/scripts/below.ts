import { lstatSync, readlinkSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

export type Place = 'direct' | 'linked';

const mostLinks = 40;

export function pathBelow(root: string, path: string): string | undefined {
  const below = relative(root, resolve(root, path));

  return below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)
    ? undefined
    : below;
}

// Where the separator is a backslash, a slash separates too.
const segmentsOf = (path: string): readonly string[] =>
  path.split(sep).flatMap((part) => part.split('/'));

interface Walk {
  readonly base: string;
  readonly segments: readonly string[];
}

interface Walked {
  readonly path: string;
  readonly links: number;
}

// The ground a walk crosses: where an absolute link target starts, what each path holds, and whether a `..` at the
// base ends the walk or stays at the base.
interface Ground {
  readonly startAbsolute: (target: string) => Walk | undefined;
  readonly entryAt: (path: string) => Entry;
  readonly endsAtStepBackFromBase: () => boolean;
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

    return { path: join(this.#base, ...this.#walked), links: this.#links };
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
      this.#ground.endsAtStepBackFromBase()
      ? endWith(undefined)
      : carryOn;
  }

  #stepInto(segment: string): Step {
    const path = childPath(this.#trail.at(-1) ?? this.#base, segment);
    const entry = this.#ground.entryAt(path);

    // Nothing below a missing entry is a link, so only a step back can lead anywhere else.
    if (!entry.exists && !this.#pending.includes('..')) {
      return endWith({
        path: join(path, ...this.#pending),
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
    const next = isAbsolute(target)
      ? this.#ground.startAbsolute(target)
      : {
          base: this.#base,
          segments: [...this.#walked, ...segmentsOf(target)],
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

export function placeBelow(root: string): (path: string) => Place | undefined {
  const entryAt = remembered(readEntry);
  // Only the part of an absolute path before its first `..` names a place by its text alone.
  const fromRoot = (path: string): Walk | undefined => {
    const segments = segmentsOf(path);
    const stepBack = segments.indexOf('..');
    const plainCount = stepBack === -1 ? segments.length : stepBack;
    const plain = segments.slice(0, plainCount).join(sep);
    const below = isAbsolute(plain) ? pathBelow(root, plain) : undefined;

    return below === undefined
      ? undefined
      : {
          base: root,
          segments: [...segmentsOf(below), ...segments.slice(plainCount)],
        };
  };

  return (path) => {
    const start = isAbsolute(path)
      ? fromRoot(path)
      : { base: root, segments: segmentsOf(path) };
    const walked =
      start &&
      walk(start, {
        startAbsolute: fromRoot,
        entryAt,
        endsAtStepBackFromBase: () => true,
      });

    return walked && (walked.links === 0 ? 'direct' : 'linked');
  };
}

// The path of `name` in `folder`, without `join`, which would apply a `..` by its text. A root such as `/` ends in the
// separator already, and `//name` would name a network path.
export const childPath = (folder: string, name: string): string =>
  folder.endsWith(sep) ? `${folder}${name}` : `${folder}${sep}${name}`;

// \\host\share and //host/share name a network path; \\?\ and \\.\ are device paths that can name one too.
export const namesNetworkPath = (path: string): boolean =>
  /^[\\/]{2}/.test(path);

const fromFilesystemRoot = (path: string): Walk | undefined => {
  if (namesNetworkPath(path)) {
    return undefined;
  }

  const { root } = parse(path);

  return { base: root, segments: segmentsOf(path.slice(root.length)) };
};

export const localPath = (path: string): string | undefined =>
  localPathWith(path, readEntry);

// For many paths in a short time: each entry is read once, so a change made to it meanwhile goes unseen.
export function cachedLocalPath(): (path: string) => string | undefined {
  const entryAt = remembered(readEntry);

  return (path) => localPathWith(path, entryAt);
}

function localPathWith(
  path: string,
  entryAt: (path: string) => Entry,
): string | undefined {
  const start = fromFilesystemRoot(
    isAbsolute(path) ? path : childPath(process.cwd(), path),
  );

  // A `..` at the filesystem root names the root itself.
  return (
    start &&
    walk(start, {
      startAbsolute: fromFilesystemRoot,
      entryAt,
      endsAtStepBackFromBase: () => false,
    })?.path
  );
}

interface Entry {
  readonly exists: boolean;
  readonly target: string | undefined;
}

// Below a file, past the longest name, or in a folder the user may not search, nothing can be opened, Git included.
const unreachable = new Set(['ENOTDIR', 'ENAMETOOLONG', 'EACCES']);

function readEntry(path: string): Entry {
  try {
    const stats = lstatSync(path, { throwIfNoEntry: false });

    return {
      exists: stats !== undefined,
      target: stats?.isSymbolicLink() === true ? readlinkSync(path) : undefined,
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
}

function remembered(read: (path: string) => Entry): (path: string) => Entry {
  const entries = new Map<string, Entry>();

  return (path) => {
    const known = entries.get(path) ?? read(path);
    entries.set(path, known);

    return known;
  };
}
