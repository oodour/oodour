import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { churn } from './churn.ts';
import { type FunctionComplexity, functionComplexity } from './complexity.ts';
import { type Ignored, isTest, type Sources, sources } from './files.ts';
import { gitIn, repositoryTop } from './git.ts';
import { type History, historyOf, uncountedHistory } from './history.ts';
import type { Host } from './host.ts';
import {
  dependentsThroughReexports,
  type ModuleFacts,
} from './module-links.ts';
import { readModules } from './modules.ts';
import type { Quadrant } from './quadrant.ts';
import { reportList, reportText } from './report-text.ts';

export interface FileMeasures {
  readonly file: string;
  readonly commits: number;
  readonly dependents: { readonly production: number; readonly test: number };
  readonly largest: FunctionComplexity | undefined;
  readonly exportsConcreteClass: boolean;
  readonly concreteClassesNamed: readonly string[];
}

const auditFirstQuadrants: readonly Quadrant[] = [
  'changed and complex',
  'depended on',
];

const policy = {
  percentile: 75,
  leastCommits: 2,
  leastComplexity: 5,
  dependentsShare: 10,
  leastDependents: 2,
} as const;

export interface Thresholds {
  readonly commits: number;
  readonly complexity: number;
  readonly dependents: number;
}

export interface Ranked {
  readonly thresholds: Thresholds;
  readonly rows: readonly (FileMeasures & { readonly quadrant: Quadrant })[];
}

export interface Measured {
  readonly files: readonly FileMeasures[];
  readonly history: History;
  readonly reexportsOnly: readonly string[];
  readonly parseErrors: readonly string[];
  readonly skipped: readonly string[];
  readonly ignored: Ignored;
}

interface Surveyed {
  readonly root: string;
  readonly modules: ReadonlyMap<string, ModuleFacts>;
  readonly dependents: ReadonlyMap<string, readonly string[]>;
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
  const { root, all, inScope, skipped, ignored } = found;
  const modules = readModules(root, all, host);
  const survey = {
    root,
    modules,
    dependents: importersIn(inScope, dependentsThroughReexports(modules)),
    history,
  };
  const production = inScope.filter((file) => !isTest(file));
  const measured = production
    .filter((file) => modules.get(file)?.reexportsOnly !== true)
    .map((file) => measureFile(file, survey));

  return {
    files: measured.flatMap((result) =>
      'parseError' in result ? [] : [result],
    ),
    history,
    reexportsOnly: production.filter(
      (file) => modules.get(file)?.reexportsOnly === true,
    ),
    parseErrors: measured.flatMap((result) =>
      'parseError' in result ? [result.parseError] : [],
    ),
    skipped,
    ignored,
  };
}

function measureFile(
  file: string,
  survey: Surveyed,
): FileMeasures | { readonly parseError: string } {
  // Stryker disable ArrayDeclaration: every file listed has its facts, so no fallback is taken
  const { concreteClasses, concreteClassesNamed } = survey.modules.get(
    file,
  ) ?? {
    concreteClasses: [],
    concreteClassesNamed: [],
  };
  // Stryker restore ArrayDeclaration
  const complexity = functionComplexity(
    file,
    readFileSync(join(survey.root, file), 'utf8'),
  );

  if ('parseError' in complexity) {
    return complexity;
  }

  return {
    file,
    commits: survey.history.commitsOf(file),
    // Stryker disable next-line ArrayDeclaration: every file listed has its dependents, an empty list at least
    dependents: dependentCounts(survey.dependents.get(file) ?? []),
    largest: largestOf(complexity.functions),
    exportsConcreteClass: concreteClasses.length > 0,
    concreteClassesNamed,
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

function dependentCounts(
  importers: readonly string[],
): FileMeasures['dependents'] {
  return {
    production: importers.filter((importer) => !isTest(importer)).length,
    test: importers.filter(isTest).length,
  };
}

function largestOf(
  functions: readonly FunctionComplexity[],
): FunctionComplexity | undefined {
  return functions.reduce<FunctionComplexity | undefined>(
    (most, next) =>
      most === undefined || next.complexity > most.complexity ? next : most,
    undefined,
  );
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

export function renderHotspots(
  scope: string,
  since: string,
  measured: Measured,
  ranked: Ranked,
): string {
  return [
    `Hot spots in ${reportText(scope)}: ${String(measured.files.length)} production files, ${measured.history.period(since)}.`,
    `History: ${measured.history.line()}`,
    thresholdsLine(ranked.thresholds, measured.history),
    ...ignoredLines(measured),
    ...leftOutLines(measured),
    '',
    '| File | Commits | Dependents in scope (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
    '| --- | ---: | --- | --- | --- | --- | --- |',
    ...ranked.rows.map((row) => `| ${tableRow(row, measured.history)} |`),
    '',
  ].join('\n');
}

function thresholdsLine(
  { commits, complexity, dependents }: Thresholds,
  history: History,
): string {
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

function leftOutLines(measured: Measured): string[] {
  return [
    ...(measured.reexportsOnly.length > 0
      ? [`Left out, only re-exporting: ${reportList(measured.reexportsOnly)}.`]
      : []),
    ...(measured.parseErrors.length > 0
      ? [`Left out, not parsed: ${reportList(measured.parseErrors, '; ')}`]
      : []),
    ...(measured.skipped.length > 0
      ? [
          'Left out, not entered (links, folders it may not list, names ending in a dot or a space, other repositories): ' +
            `${reportList(measured.skipped)}.`,
        ]
      : []),
  ];
}

// Every cell is escaped as a whole, so a field read from the repository cannot add a line or a cell.
function tableRow(row: Ranked['rows'][number], history: History): string {
  const [commits, quadrant] = history.cells(row);

  return [
    row.file,
    commits,
    `${String(row.dependents.production)}, ${String(row.dependents.test)}`,
    row.largest
      ? `${row.largest.name}, line ${String(row.largest.line)}: ${String(row.largest.complexity)}`
      : 'none',
    row.exportsConcreteClass ? 'yes' : 'no',
    row.concreteClassesNamed.length > 0
      ? row.concreteClassesNamed.join(', ')
      : 'none',
    quadrant,
  ]
    .map((cell) => reportText(String(cell)))
    .join(' | ');
}

function thresholdsOf(files: readonly FileMeasures[]): Thresholds {
  return {
    commits: Math.max(
      policy.leastCommits,
      percentileOf(
        files.flatMap(({ commits }) => (commits > 0 ? [commits] : [])),
      ),
    ),
    complexity: Math.max(
      policy.leastComplexity,
      percentileOf(
        files.flatMap(({ largest }) => (largest ? [largest.complexity] : [])),
      ),
    ),
    dependents: Math.max(
      policy.leastDependents,
      Math.ceil(files.length / policy.dependentsShare),
    ),
  };
}

function complexityOf(measured: FileMeasures): number {
  // Stryker disable next-line MuirProteusJsNumericLiteral: a function's complexity is 1 at least, so any value below 1 ranks a file with no function after the others
  return measured.largest?.complexity ?? 0;
}

function quadrantOf(measured: FileMeasures, thresholds: Thresholds): Quadrant {
  const often = measured.commits >= thresholds.commits;
  const complex = complexityOf(measured) >= thresholds.complexity;

  if (often && complex) {
    return 'changed and complex';
  }

  if (
    measured.dependents.production >= thresholds.dependents &&
    (often || measured.exportsConcreteClass)
  ) {
    return 'depended on';
  }

  return complex ? 'complex, seldom changed' : 'simple';
}

export function rankHotSpots(
  files: readonly FileMeasures[],
  limit: number,
): Ranked {
  const thresholds = thresholdsOf(files);
  const ranked = files
    .map((measured) => ({
      ...measured,
      quadrant: quadrantOf(measured, thresholds),
    }))
    .sort((a, b) => b.commits - a.commits || complexityOf(b) - complexityOf(a));
  const auditFirst = auditFirstQuadrants.flatMap((quadrant) =>
    ranked.filter((row) => row.quadrant === quadrant),
  );
  const rest = ranked.filter(
    (row) => !auditFirstQuadrants.includes(row.quadrant),
  );

  return {
    thresholds,
    rows: [
      ...auditFirst,
      ...rest.slice(0, Math.max(0, limit - auditFirst.length)),
    ],
  };
}

function percentileOf(values: readonly number[]): number {
  const index = Math.ceil((values.length * policy.percentile) / 100) - 1;

  // Stryker disable next-line MuirProteusJsNumericLiteral: no values have no percentile, and each threshold has a least value of 2 or more
  return values.toSorted((a, b) => a - b)[index] ?? 0;
}
