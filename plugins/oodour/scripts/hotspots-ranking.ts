import type { History } from './history.ts';
import type { FileMeasures } from './hotspots.ts';
import type { Quadrant } from './quadrant.ts';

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

// The values at or above which a file counts as often changed, complex, or depended on, and how they were set.
export interface Thresholds {
  readonly commits: number;
  readonly complexity: number;
  readonly dependents: number;
  line(history: Pick<History, 'oftenChangedClause'>): string;
}

export interface Ranked {
  readonly thresholds: Thresholds;
  readonly rows: readonly (FileMeasures & { readonly quadrant: Quadrant })[];
}

class PolicyThresholds implements Thresholds {
  readonly commits: number;
  readonly complexity: number;
  readonly dependents: number;

  constructor(files: readonly FileMeasures[]) {
    this.commits = Math.max(
      policy.leastCommits,
      percentileOf(
        files.flatMap(({ commits }) => (commits > 0 ? [commits] : [])),
      ),
    );
    this.complexity = Math.max(
      policy.leastComplexity,
      percentileOf(
        files.flatMap(({ largest }) => (largest ? [largest.complexity] : [])),
      ),
    );
    this.dependents = Math.max(
      policy.leastDependents,
      Math.ceil(files.length / policy.dependentsShare),
    );
  }

  line(history: Pick<History, 'oftenChangedClause'>): string {
    const percentile = `the ${String(policy.percentile)}th percentile`;
    const often = history.oftenChangedClause(
      `often changed at ${String(this.commits)} commits or more (${percentile}, at least ${String(policy.leastCommits)}); `,
    );

    return (
      often +
      `complex at a largest function of ${String(this.complexity)} or more (${percentile}, at least ${String(policy.leastComplexity)}); ` +
      `many dependents at ${String(this.dependents)} production files or more ` +
      `(one in ${String(policy.dependentsShare)}, at least ${String(policy.leastDependents)}).`
    );
  }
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
  const thresholds = new PolicyThresholds(files);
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
