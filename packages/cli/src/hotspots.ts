import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  complexity as cyclomaticComplexity,
  dependentsThroughReexports,
  type FileMeasures,
  type FunctionComplexity,
  hotSpotPolicy as policy,
  isTest,
  measure,
  type ModuleShape,
  moduleShape,
  parseSource,
  type Ranked,
  unitName,
} from '@oodour/core';
import {
  type Churn,
  churn,
  type HistoryLimit,
  type Uncountable,
} from './churn.ts';
import { type Ignored, type Sources, sources } from './files.ts';
import { gitIn, repositoryTop } from './git.ts';
import { readModules } from './modules.ts';

export type Uncounted = Uncountable | 'no repository' | 'untrusted';

export interface Measured {
  readonly files: readonly FileMeasures[];
  readonly history: readonly HistoryLimit[] | Uncounted;
  readonly reexportsOnly: readonly string[];
  readonly parseErrors: readonly string[];
  readonly skipped: readonly string[];
  readonly ignored: Ignored;
}

type ParseResult = ParsedFile | { readonly parseError: string };

// What the measures of one file are read from.
interface Readings {
  readonly root: string;
  readonly parsed: ReadonlyMap<string, ParseResult>;
  readonly modules: ReturnType<typeof readModules>;
  readonly dependents: ReturnType<typeof dependentsThroughReexports>;
  readonly counted: Churn | Uncounted;
}

export function measureTrustedScope(scope: string, since: string): Measured {
  const repository = gitIn(scope);
  const found = sources(scope, repository);

  return measureCounted(
    found,
    repository ? churn(repository.git, since) : 'no repository',
  );
}

// A repository not trusted runs no Git: Git starts programs its config names and opens paths its metadata names.
export function measureUntrustedScope(scope: string): Measured {
  const found = sources(scope, undefined);

  return measureCounted(
    found,
    repositoryTop(scope) !== undefined ? 'untrusted' : 'no repository',
  );
}

function measureCounted(found: Sources, counted: Churn | Uncounted): Measured {
  const { root, all, inScope, skipped, ignored } = found;
  const readings = readingsOf(root, all, counted);
  const production = inScope.filter((file) => !isTest(file));
  const isReexportOnly = (file: string): boolean =>
    readings.modules.get(file)?.reexportsOnly === true;
  const measured = production
    .filter((file) => !isReexportOnly(file))
    .map((file) => measuredFile(file, readings));

  return {
    files: measured.flatMap((result) =>
      'parseError' in result ? [] : [result],
    ),
    history: historyOf(readings.counted),
    reexportsOnly: production.filter(isReexportOnly),
    parseErrors: measured.flatMap((result) =>
      'parseError' in result ? [result.parseError] : [],
    ),
    skipped,
    ignored,
  };
}

function readingsOf(
  root: string,
  all: readonly string[],
  counted: Churn | Uncounted,
): Readings {
  const parsed = new Map(all.map((file) => [file, parsedFile(root, file)]));
  const modules = readModules(root, all, shapesOf(parsed));

  return {
    root,
    parsed,
    modules,
    dependents: dependentsThroughReexports(modules),
    counted,
  };
}

const historyOf = (counted: Churn | Uncounted): Measured['history'] =>
  typeof counted === 'string' ? counted : counted.limits;

const commitsOf = (counted: Churn | Uncounted, file: string): number =>
  typeof counted === 'string' ? 0 : (counted.commits.get(file) ?? 0);

const dependentCounts = (
  importers: readonly string[],
): FileMeasures['dependents'] => ({
  production: importers.filter((importer) => !isTest(importer)).length,
  test: importers.filter(isTest).length,
});

const shapesOf = (
  parsed: ReadonlyMap<string, ParseResult>,
): Map<string, ModuleShape> =>
  new Map(
    [...parsed].flatMap(([file, result]) =>
      'parseError' in result ? [] : [[file, result.shape] as const],
    ),
  );

function measuredFile(
  file: string,
  readings: Readings,
): FileMeasures | { readonly parseError: string } {
  const result = readings.parsed.get(file) ?? parsedFile(readings.root, file);

  if ('parseError' in result) {
    return result;
  }

  // Stryker disable ArrayDeclaration: every file that parsed has its facts, so no fallback is taken
  const facts = readings.modules.get(file) ?? {
    concreteClasses: [],
    concreteClassesNamed: [],
  };
  // Stryker restore ArrayDeclaration

  return {
    file,
    commits: commitsOf(readings.counted, file),
    // Stryker disable next-line ArrayDeclaration: every file listed has its dependents, an empty list at least
    dependents: dependentCounts(readings.dependents.get(file) ?? []),
    largest: result.largest,
    exportsConcreteClass: facts.concreteClasses.length > 0,
    concreteClassesNamed: facts.concreteClassesNamed,
  };
}

interface ParsedFile {
  readonly largest: FunctionComplexity | undefined;
  readonly shape: ModuleShape;
}

// One parse and one walk per file give both its largest function and its module facts.
function parsedFile(
  root: string,
  file: string,
): ParsedFile | { readonly parseError: string } {
  const source = parseSource(readFileSync(join(root, file), 'utf8'), file);

  if ('parseError' in source) {
    return source;
  }

  const measured = measure(source, [cyclomaticComplexity, moduleShape]);
  const [shape] = measured.of(moduleShape);

  if (shape === undefined) {
    // Stryker disable next-line StringLiteral: the walk always closes the file unit, so nothing reaches this message
    throw new Error(`The module shape of ${file} was not measured.`);
  }

  return {
    largest: measured
      .of(cyclomaticComplexity)
      .map(({ unit, value }) => ({
        name: unitName(unit),
        line: unit.node.loc.start.line,
        complexity: value,
      }))
      .reduce<FunctionComplexity | undefined>(
        (most, next) =>
          most === undefined || next.complexity > most.complexity ? next : most,
        undefined,
      ),
    shape: shape.value,
  };
}

function ignoredLines({ ignored }: Measured): string[] {
  if (ignored === undefined) {
    return [];
  }

  if (ignored === 'whole scope') {
    return [
      "Left out, ignored: the whole scope, which lies in a folder the repository's ignore files ignore.",
    ];
  }

  const folders =
    ignored.length > 0
      ? `the folder${ignored.length > 1 ? 's' : ''} ${ignored.join(', ')}, and `
      : '';

  return [
    'Left out, ignored by .gitignore files and .git/info/exclude, committed files too (the global excludes file, ' +
      `core.excludesFile, and a linked work tree's exclude file are not read): ${folders}the files they match.`,
  ];
}

const limitClauses: Readonly<Record<HistoryLimit, string>> = {
  shallow: 'a shallow clone, so the commit counts are too low',
  partial:
    "a partial clone, so renames are not followed and a renamed file's older commits count for its old path",
};

const uncountedReasons: Readonly<Record<Uncounted, string>> = {
  'no repository': 'no Git repository, or git is not installed',
  untrusted: 'a repository not trusted with --trusted-repository',
  treeless:
    'a treeless clone, whose older commits name no files without fetching',
};

function historyLine(history: Measured['history']): string {
  if (typeof history === 'string') {
    return `${uncountedReasons[history]}, so no commit counts, and no file counts as often changed.`;
  }

  return history.length === 0
    ? 'the full history of the period.'
    : `${history.map((limit) => limitClauses[limit]).join('; ')}.`;
}

type RankedRow = Ranked['rows'][number];

const listed = (items: readonly string[]): string =>
  items.length > 0 ? items.join(', ') : 'none';

// Without counted history no file is known to be seldom changed, only complex.
const quadrantWithoutHistory: Readonly<Record<RankedRow['quadrant'], string>> =
  {
    'changed and complex': 'changed and complex',
    'depended on': 'depended on',
    'complex, seldom changed': 'complex',
    simple: 'simple',
  };

function tableRow(row: RankedRow, history: Measured['history']): string {
  const counted = typeof history !== 'string';
  const cells = [
    row.file,
    counted ? row.commits : '-',
    `${String(row.dependents.production)}, ${String(row.dependents.test)}`,
    row.largest
      ? `${row.largest.name}, line ${String(row.largest.line)}: ${String(row.largest.complexity)}`
      : 'none',
    row.exportsConcreteClass ? 'yes' : 'no',
    listed(row.concreteClassesNamed),
    counted ? row.quadrant : quadrantWithoutHistory[row.quadrant],
  ];

  return `| ${cells.join(' | ')} |`;
}

function thresholdsLine(
  { thresholds }: Ranked,
  history: Measured['history'],
): string {
  const { commits, complexity, dependents } = thresholds;
  const percentile = `the ${String(policy.percentile)}th percentile`;
  const often =
    typeof history === 'string'
      ? ''
      : `often changed at ${String(commits)} commits or more (${percentile}, at least ${String(policy.leastCommits)}); `;

  return (
    `Thresholds: ${often}` +
    `complex at a largest function of ${String(complexity)} or more (${percentile}, at least ${String(policy.leastComplexity)}); ` +
    `many dependents at ${String(dependents)} production files or more ` +
    `(one in ${String(policy.dependentsShare)}, at least ${String(policy.leastDependents)}).`
  );
}

// A line for each list of files left out that has any.
function leftOutLines({
  reexportsOnly,
  parseErrors,
  skipped,
}: Measured): string[] {
  const lineFor = (files: readonly string[], line: string): string[] =>
    files.length > 0 ? [line] : [];

  return [
    ...lineFor(
      reexportsOnly,
      `Left out, only re-exporting: ${reexportsOnly.join(', ')}.`,
    ),
    ...lineFor(parseErrors, `Left out, not parsed: ${parseErrors.join('; ')}`),
    ...lineFor(
      skipped,
      'Left out, not entered (links, folders it may not list, names ending in a dot or a space, other repositories): ' +
        `${skipped.join(', ')}.`,
    ),
  ];
}

export function renderHotspots(
  scope: string,
  since: string,
  measured: Measured,
  ranked: Ranked,
): string {
  const period =
    typeof measured.history === 'string'
      ? 'no commits counted'
      : `commits since ${since}`;

  return [
    `Hot spots in ${scope}: ${String(measured.files.length)} production files, ${period}.`,
    `History: ${historyLine(measured.history)}`,
    thresholdsLine(ranked, measured.history),
    ...ignoredLines(measured),
    ...leftOutLines(measured),
    '',
    '| File | Commits | Dependents (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
    '| --- | ---: | --- | --- | --- | --- | --- |',
    ...ranked.rows.map((row) => tableRow(row, measured.history)),
    '',
  ].join('\n');
}
