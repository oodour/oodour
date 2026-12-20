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
import { churn } from './churn.ts';
import { type Ignored, type Sources, sources } from './files.ts';
import { gitIn, repositoryTop } from './git.ts';
import { type History, historyOf, uncountedHistory } from './history.ts';
import type { Host } from './host.ts';
import { readModules } from './modules.ts';
import { reportList, reportText } from './report-text.ts';

export interface Measured {
  readonly files: readonly FileMeasures[];
  readonly history: History;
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
  readonly history: History;
}

export function measureTrustedScope(
  scope: string,
  since: string,
  host: Host,
): Measured {
  const repository = gitIn(scope, host);
  const found = sources(scope, repository, host);

  return measureCounted(
    found,
    repository
      ? historyOf(churn(repository.git, since))
      : uncountedHistory('no repository'),
    host,
  );
}

// A repository not trusted runs no Git: Git starts programs its config names and opens paths its metadata names.
export function measureUntrustedScope(scope: string, host: Host): Measured {
  const found = sources(scope, undefined, host);

  return measureCounted(
    found,
    uncountedHistory(
      repositoryTop(scope, host) !== undefined ? 'untrusted' : 'no repository',
    ),
    host,
  );
}

function measureCounted(
  found: Sources,
  history: History,
  host: Host,
): Measured {
  const { inScope, skipped, ignored } = found;
  const readings = readingsOf(found, history, host);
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
    history,
    reexportsOnly: production.filter(isReexportOnly),
    parseErrors: measured.flatMap((result) =>
      'parseError' in result ? [result.parseError] : [],
    ),
    skipped,
    ignored,
  };
}

function readingsOf(
  { root, all, inScope }: Sources,
  history: History,
  host: Host,
): Readings {
  const parsed = new Map(all.map((file) => [file, parsedFile(root, file)]));
  const modules = readModules(root, all, shapesOf(parsed), host);

  return {
    root,
    parsed,
    modules,
    dependents: importersIn(inScope, dependentsThroughReexports(modules)),
    history,
  };
}

// The whole repository is read so re-export chains resolve, but only importers inside the scope count.
function importersIn(
  scope: readonly string[],
  dependents: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, readonly string[]> {
  const inside = new Set(scope);

  return new Map(
    [...dependents].map(([file, importers]) => [
      file,
      importers.filter((importer) => inside.has(importer)),
    ]),
  );
}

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
    commits: readings.history.commitsOf(file),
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
      ? `the folder${ignored.length > 1 ? 's' : ''} ${reportList(ignored)}, and `
      : '';

  return [
    'Left out, ignored by .gitignore files and .git/info/exclude, committed files too (the global excludes file, ' +
      `core.excludesFile, and a linked work tree's exclude file are not read): ${folders}the files they match.`,
  ];
}

type RankedRow = Ranked['rows'][number];

const listed = (items: readonly string[]): string =>
  items.length > 0 ? items.join(', ') : 'none';

// Every cell is escaped as a whole, so a field read from the repository cannot add a line or a cell.
function tableRow(row: RankedRow, history: History): string {
  const [commits, quadrant] = history.cells(row);
  const cells = [
    row.file,
    commits,
    `${String(row.dependents.production)}, ${String(row.dependents.test)}`,
    row.largest
      ? `${row.largest.name}, line ${String(row.largest.line)}: ${String(row.largest.complexity)}`
      : 'none',
    row.exportsConcreteClass ? 'yes' : 'no',
    listed(row.concreteClassesNamed),
    quadrant,
  ];

  return `| ${cells.map((cell) => reportText(String(cell))).join(' | ')} |`;
}

function thresholdsLine({ thresholds }: Ranked, history: History): string {
  const { commits, complexity, dependents } = thresholds;
  const percentile = `the ${String(policy.percentile)}th percentile`;
  const often = history.oftenChangedClause(
    `often changed at ${String(commits)} commits or more (${percentile}, at least ${String(policy.leastCommits)}); `,
  );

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
      `Left out, only re-exporting: ${reportList(reexportsOnly)}.`,
    ),
    ...lineFor(
      parseErrors,
      `Left out, not parsed: ${reportList(parseErrors, '; ')}`,
    ),
    ...lineFor(
      skipped,
      'Left out, not entered (links, folders it may not list, names ending in a dot or a space, other repositories): ' +
        `${reportList(skipped)}.`,
    ),
  ];
}

export function renderHotspots(
  scope: string,
  since: string,
  measured: Measured,
  ranked: Ranked,
): string {
  return [
    `Hot spots in ${reportText(scope)}: ${String(measured.files.length)} production files, ${measured.history.period(since)}.`,
    `History: ${measured.history.line()}`,
    thresholdsLine(ranked, measured.history),
    ...ignoredLines(measured),
    ...leftOutLines(measured),
    '',
    '| File | Commits | Dependents in scope (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
    '| --- | ---: | --- | --- | --- | --- | --- |',
    ...ranked.rows.map((row) => tableRow(row, measured.history)),
    '',
  ].join('\n');
}
