import type { MeasuredFunction } from './crap.ts';
import { nestedIn, type FunctionSite } from './functions.ts';

/** A line, or a function by the line it starts on, with how many times the tests ran it. */
interface Counted {
  readonly line: number;
  readonly count: number;
}

/**
 * The parts of a file's `node:test` coverage the join reads: its functions, its lines and its branches. A branch is a
 * block that ran a different number of times than the block around it, by the line it starts on.
 */
export interface NodeFileCoverage {
  readonly functions: readonly (Counted & { readonly name: string })[];
  readonly lines: readonly Counted[];
  readonly branches: readonly Counted[];
}

/** V8's entries for a class's field initializers and static members: one each for the whole class, on its first one. */
const memberInitializers = new Set([
  '<instance_members_initializer>',
  '<static_initializer>',
]);

/**
 * Each function the coverage lists, with the share of its lines that ran. A function joins its coverage entry by the
 * line it starts on, the only position `node:test` gives a function.
 */
export function measuredFromNodeCoverage(
  file: string,
  sites: readonly FunctionSite[],
  coverage: NodeFileCoverage,
): MeasuredFunction[] {
  return new NodeCoverageJoin(file, sites, coverage).measured();
}

/** A site the coverage lists a function for, and whether a test called it. */
interface JoinedSite {
  readonly site: FunctionSite;
  readonly called: boolean;
}

/** The sites of one file joined to its `node:test` coverage. */
class NodeCoverageJoin {
  readonly #file: string;
  readonly #sites: readonly FunctionSite[];
  readonly #coverage: NodeFileCoverage;
  readonly #joined: readonly JoinedSite[];
  readonly #calledSites: ReadonlySet<FunctionSite>;
  readonly #untakenBlocks: readonly Counted[];

  constructor(
    file: string,
    sites: readonly FunctionSite[],
    coverage: NodeFileCoverage,
  ) {
    this.#file = file;
    this.#sites = sites;
    this.#coverage = coverage;
    this.#joined = joinedSites(sites, coverage);
    this.#calledSites = new Set(
      this.#joined.filter(({ called }) => called).map(({ site }) => site),
    );
    this.#untakenBlocks = untakenBlocksOf(coverage);
  }

  measured(): MeasuredFunction[] {
    return this.#joined.flatMap((joined) => this.#measuredSite(joined));
  }

  #measuredSite(joined: JoinedSite): MeasuredFunction[] {
    const { site, called } = joined;
    const { name, complexity, start, publicMethod } = site;

    if (!this.#coverage.lines.some(({ line }) => isOnLines(line, site))) {
      return [];
    }

    const measured = {
      file: this.#file,
      line: start.line,
      name,
      complexity,
      called,
      publicMethod,
    };

    // The first line also holds whatever ran around the function, such as `export` when the module loaded.
    if (!called) {
      return [{ ...measured, coverage: 0, untestedBranches: 0 }];
    }

    return [{ ...measured, ...this.#calledCoverage(site) }];
  }

  #calledCoverage(site: FunctionSite): {
    readonly coverage: number;
    readonly untestedBranches: number;
  } {
    const nested = nestedIn(site, this.#sites);
    const own = this.#coverage.lines.filter(({ line }) =>
      ownsLine(site, nested, line),
    );
    // V8 lists no blocks for a function that never ran, so an untaken block on its lines belongs to the called function
    // around it.
    const calledNested = nested.filter((inner) => this.#calledSites.has(inner));

    return {
      coverage: lineShare(own),
      untestedBranches: this.#untakenBlocks.filter(({ line }) =>
        ownsLine(site, calledNested, line),
      ).length,
    };
  }
}

function joinedSites(
  sites: readonly FunctionSite[],
  coverage: NodeFileCoverage,
): JoinedSite[] {
  return sites.flatMap((site) => {
    const entries = entriesFor(site, sites, coverage.functions);

    return entries.length > 0
      ? [{ site, called: entries.some(({ count }) => count > 0) }]
      : [];
  });
}

/**
 * The blocks no test took that count. `node:test` drops the lines a `node:coverage ignore` comment covers, but keeps
 * the blocks on them by their first line alone, and counts a block as ignored only when all its lines are. With no end
 * line to go by, a block counts as ignored when its first two lines are left out: an ignored one-line block still
 * counts, and a longer block ignored in its first two lines alone does not.
 */
function untakenBlocksOf(coverage: NodeFileCoverage): Counted[] {
  const listedLines = new Set(coverage.lines.map(({ line }) => line));

  return coverage.branches.filter(
    ({ line, count }) =>
      count === 0 && (listedLines.has(line) || listedLines.has(line + 1)),
  );
}

/**
 * The share of the function's own lines that ran. With its first line left out of the coverage, a function whose other
 * lines are all a function inside it has no line of its own, so a call covers it.
 */
function lineShare(own: readonly Counted[]): number {
  return own.length > 0
    ? own.filter(({ count }) => count > 0).length / own.length
    : 1;
}

/**
 * The coverage entries on the line the function starts on. `node:test` lists the functions of one line in source order
 * and gives no column, so when the line holds as many functions as entries, each function takes the entry in its place;
 * otherwise it takes them all.
 */
function entriesFor(
  site: FunctionSite,
  sites: readonly FunctionSite[],
  functions: NodeFileCoverage['functions'],
) {
  const onLine = functions.filter(
    ({ line, name }) =>
      line === site.start.line && !memberInitializers.has(name),
  );
  const neighbours = sites
    .filter(({ start }) => start.line === site.start.line)
    .toSorted((first, second) => first.start.column - second.start.column);
  const entry =
    neighbours.length === onLine.length
      ? onLine[neighbours.indexOf(site)]
      : undefined;

  return entry === undefined ? onLine : [entry];
}

/**
 * Whether a line is the function's own rather than a line of a function inside it. A line holds no columns, so the
 * first line stays the function's own when a function inside it starts there too.
 */
function ownsLine(
  site: FunctionSite,
  inners: readonly FunctionSite[],
  line: number,
): boolean {
  return (
    isOnLines(line, site) &&
    (line === site.start.line ||
      !inners.some((inner) => isOnLines(line, inner)))
  );
}

function isOnLines(line: number, { start, end }: FunctionSite): boolean {
  return line >= start.line && line <= end.line;
}
