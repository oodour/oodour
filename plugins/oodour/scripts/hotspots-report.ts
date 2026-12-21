import type { History } from './history.ts';
import type { Measured } from './hotspots.ts';
import type { Ranked } from './hotspots-ranking.ts';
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

export function renderHotspots(
  scope: string,
  since: string,
  measured: Measured,
  ranked: Ranked,
): string {
  return [
    `Hot spots in ${reportText(scope)}: ${String(measured.files.length)} production files, ${measured.history.period(since)}.`,
    `History: ${measured.history.line()}`,
    `Thresholds: ${ranked.thresholds.line(measured.history)}`,
    ...ignoredLines(measured),
    ...leftOutLines(measured),
    '',
    '| File | Commits | Dependents in scope (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
    '| --- | ---: | --- | --- | --- | --- | --- |',
    ...ranked.rows.map((row) => `| ${tableRow(row, measured.history)} |`),
    '',
  ].join('\n');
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
