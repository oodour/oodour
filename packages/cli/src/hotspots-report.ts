import { hotSpotPolicy as policy, type Ranked } from '@oodour/core';
import type { History } from './history.ts';
import type { Measured } from './hotspots.ts';
import { reportList, reportText } from './report-text.ts';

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
