import type { MeasuredFunction } from './crap.ts';
import {
  nestedIn,
  within,
  type FunctionSite,
  type Position,
  type Range,
} from './functions.ts';

/**
 * The parts of an Istanbul file coverage the join reads: functions and statements, each with its hit count, and
 * branches, each with a hit count per path.
 */
export interface IstanbulFileCoverage {
  readonly fnMap: Readonly<
    Record<string, { readonly name: string; readonly loc: Range }>
  >;
  readonly f: Readonly<Record<string, number>>;
  readonly statementMap: Readonly<Record<string, Range>>;
  readonly s: Readonly<Record<string, number>>;
  readonly branchMap: Readonly<
    Record<string, { readonly loc: { readonly start: Position } }>
  >;
  readonly b: Readonly<Record<string, readonly number[]>>;
}

/**
 * Each function the coverage lists, with the share of its statements that ran. A function joins its coverage entry by
 * where its body starts, which is where Istanbul's function location starts.
 */
export function measuredFromIstanbul(
  file: string,
  sites: readonly FunctionSite[],
  coverage: IstanbulFileCoverage,
): MeasuredFunction[] {
  const join = new IstanbulJoin(file, sites, coverage);

  return sites.flatMap((site) => join.measured(site));
}

/** A statement's stretch of source, and whether it ran. */
interface CoveredStatement {
  readonly range: Range;
  readonly ran: boolean;
}

/** A branch's position, and how many of its paths no test took. */
interface CoveredBranch {
  readonly range: Range;
  readonly untaken: number;
}

/** The sites of one file joined to its Istanbul coverage. */
class IstanbulJoin {
  readonly #file: string;
  readonly #sites: readonly FunctionSite[];
  readonly #coverage: IstanbulFileCoverage;
  readonly #statements: readonly CoveredStatement[];
  readonly #branches: readonly CoveredBranch[];

  constructor(
    file: string,
    sites: readonly FunctionSite[],
    coverage: IstanbulFileCoverage,
  ) {
    this.#file = file;
    this.#sites = sites;
    this.#coverage = coverage;
    this.#statements = statementsOf(coverage);
    this.#branches = branchesOf(coverage);
  }

  /** The site's measurement, or nothing when the coverage lists no function that starts where its body does. */
  measured(site: FunctionSite): MeasuredFunction[] {
    const id = functionIdAt(this.#coverage, site.bodyStart);

    if (id === undefined) {
      return [];
    }

    const { name, complexity, start, publicMethod } = site;
    const isOwn = ownTest(site, this.#sites);
    // Stryker disable next-line MuirProteusJsNumericLiteral: Istanbul lists a count for every function it maps, so the fallback is never read
    const called = (this.#coverage.f[id] ?? 0) > 0;

    return [
      {
        file: this.#file,
        line: start.line,
        name,
        complexity,
        coverage: statementShare(this.#statements.filter(isOwn), called),
        called,
        publicMethod,
        untestedBranches: this.#branches
          .filter(isOwn)
          .reduce((sum, { untaken }) => sum + untaken, 0),
      },
    ];
  }
}

function statementsOf(coverage: IstanbulFileCoverage): CoveredStatement[] {
  return Object.entries(coverage.statementMap).map(([id, range]) => {
    // Stryker disable next-line MuirProteusJsNumericLiteral: Istanbul lists a count for every statement it maps, so the fallback is never read
    const count = coverage.s[id] ?? 0;

    return { range, ran: count > 0 };
  });
}

function branchesOf(coverage: IstanbulFileCoverage): CoveredBranch[] {
  return Object.entries(coverage.branchMap).map(([id, { loc }]) => ({
    range: { start: loc.start, end: loc.start },
    // Stryker disable next-line ArrayDeclaration: the mutant's one entry is a string, which the zero filter drops as it drops none
    untaken: (coverage.b[id] ?? []).filter((count) => count === 0).length,
  }));
}

/** The ID of the function Istanbul lists as starting where the site's body does. */
function functionIdAt(
  coverage: IstanbulFileCoverage,
  bodyStart: Position,
): string | undefined {
  return Object.entries(coverage.fnMap).find(([, { loc }]) =>
    samePosition(loc.start, bodyStart),
  )?.[0];
}

/** Whether something lies in the site's body but in no function nested in it: it is the site's own. */
function ownTest(
  site: FunctionSite,
  sites: readonly FunctionSite[],
): (covered: { readonly range: Range }) => boolean {
  const nested = nestedIn(site, sites).map(bodyOf);

  return ({ range }) =>
    within(range, bodyOf(site)) &&
    !nested.some((inner) => within(range, inner));
}

/** The share of the statements that ran; a function with no statement of its own counts as run when it was called. */
function statementShare(
  own: readonly CoveredStatement[],
  called: boolean,
): number {
  return own.length > 0
    ? own.filter(({ ran }) => ran).length / own.length
    : Number(called);
}

/**
 * Each file's coverage, by path, from the coverage map Vitest hands a reporter. Vitest types that map `unknown`; it is
 * an Istanbul coverage map, read here through its JSON form and checked before the join trusts it.
 */
export function parseCoverageMap(
  value: unknown,
): Map<string, IstanbulFileCoverage> {
  const json = hasToJSON(value) ? value.toJSON() : value;

  if (!isRecord(json)) {
    throw new Error('The coverage map is not an object of files.');
  }

  return new Map(
    Object.entries(json).map(([path, file]) => {
      if (!isFileCoverage(file)) {
        throw new Error(
          `The coverage of ${path} is not an Istanbul file coverage.`,
        );
      }

      return [path, file];
    }),
  );
}

function hasToJSON(value: unknown): value is { toJSON: () => unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  );
}

function isFileCoverage(value: unknown): value is IstanbulFileCoverage {
  return (
    isRecord(value) &&
    isRecordOf(value['fnMap'], isFunctionEntry) &&
    isRecordOf(value['f'], isCount) &&
    isRecordOf(value['statementMap'], isRange) &&
    isRecordOf(value['s'], isCount) &&
    isRecordOf(value['branchMap'], isBranchEntry) &&
    isRecordOf(value['b'], isCounts)
  );
}

function isFunctionEntry(entry: unknown): boolean {
  return (
    isRecord(entry) &&
    typeof entry['name'] === 'string' &&
    isRange(entry['loc'])
  );
}

function isBranchEntry(entry: unknown): boolean {
  return (
    isRecord(entry) &&
    isRecord(entry['loc']) &&
    isPosition(entry['loc']['start'])
  );
}

function isCounts(counts: unknown): boolean {
  return Array.isArray(counts) && counts.every(isCount);
}

function isRange(value: unknown): value is Range {
  return (
    isRecord(value) && isPosition(value['start']) && isPosition(value['end'])
  );
}

function isPosition(value: unknown): value is Position {
  return isRecord(value) && isCount(value['line']) && isCount(value['column']);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number';
}

function isRecordOf(
  value: unknown,
  isEntry: (entry: unknown) => boolean,
): boolean {
  return isRecord(value) && Object.values(value).every(isEntry);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** From where the function's body starts to its end: the stretch whose statements are its own. */
function bodyOf({ bodyStart, end }: FunctionSite): Range {
  return { start: bodyStart, end };
}

function samePosition(a: Position, b: Position): boolean {
  return a.line === b.line && a.column === b.column;
}
