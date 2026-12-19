/** A file's most complex function, as ESLint's complexity rule names and counts it. */
export interface FunctionComplexity {
  /** The name ESLint's complexity rule gives the function, such as `Method 'total'`. */
  readonly name: string;
  readonly line: number;
  readonly complexity: number;
}

export interface FileMeasures {
  readonly file: string;
  readonly commits: number;
  readonly dependents: { readonly production: number; readonly test: number };
  readonly largest: FunctionComplexity | undefined;
  readonly exportsConcreteClass: boolean;
  readonly concreteClassesNamed: readonly string[];
}

export type Quadrant =
  | 'changed and complex'
  | 'depended on'
  | 'complex, seldom changed'
  | 'simple';

const auditFirstQuadrants: readonly Quadrant[] = [
  'changed and complex',
  'depended on',
];

// Without counted history no file is known to be seldom changed, only complex.
const shownWithoutHistory: Readonly<Record<Quadrant, string>> = {
  'changed and complex': 'changed and complex',
  'depended on': 'depended on',
  'complex, seldom changed': 'complex',
  simple: 'simple',
};

/** The quadrant as a report shows it when no commit history was counted. */
export function quadrantWithoutHistory(quadrant: Quadrant): string {
  return shownWithoutHistory[quadrant];
}

/** The numbers the thresholds are derived with, exported so that a report can state them. */
export const hotSpotPolicy = {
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

/**
 * True for a test file: `.test.` or `.spec.` before a JavaScript or TypeScript extension, or a file in a `__tests__`,
 * `test`, `tests`, `spec` or `e2e` folder, the folders the ESLint presets treat as tests.
 */
export function isTest(file: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?|spec|e2e)\//.test(
    file,
  );
}

/**
 * Derives the thresholds from the files, sorts each file into a quadrant, and keeps the rows worth showing: every file
 * of the two quadrants to audit first, then the rest by commits and complexity up to `limit` rows.
 */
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

function thresholdsOf(files: readonly FileMeasures[]): Thresholds {
  return {
    commits: Math.max(
      hotSpotPolicy.leastCommits,
      percentileOf(
        files.flatMap(({ commits }) => (commits > 0 ? [commits] : [])),
      ),
    ),
    complexity: Math.max(
      hotSpotPolicy.leastComplexity,
      percentileOf(
        files.flatMap(({ largest }) => (largest ? [largest.complexity] : [])),
      ),
    ),
    dependents: Math.max(
      hotSpotPolicy.leastDependents,
      Math.ceil(files.length / hotSpotPolicy.dependentsShare),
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

function percentileOf(values: readonly number[]): number {
  const index = Math.ceil((values.length * hotSpotPolicy.percentile) / 100) - 1;

  // Stryker disable next-line MuirProteusJsNumericLiteral: no values have no percentile, and each threshold has a least value of 2 or more
  return values.toSorted((a, b) => a - b)[index] ?? 0;
}

/**
 * Commits per current path from a newest-first `git log --format=%H --name-status` text, following renames when the
 * log has them: the parsing half of counting churn.
 */
export function commitsPerCurrentPath(
  newestFirstLog: string,
): Map<string, number> {
  const commits = new Map<string, number>();
  const laterPath = new Map<string, string>();

  for (const line of newestFirstLog.split('\n')) {
    const [, from, to] = line.split('\t');

    if (from !== undefined) {
      const path = laterPath.get(to ?? from) ?? to ?? from;

      commits.set(path, (commits.get(path) ?? 0) + 1);
      // Without a rename this names the path the line already counts for.
      laterPath.set(from, path);
    }
  }

  return commits;
}
