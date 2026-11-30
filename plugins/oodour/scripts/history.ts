import type { Churn, HistoryLimit, Uncountable } from './churn.ts';

export type Uncounted = Uncountable | 'no repository' | 'untrusted';

// What the hot spots report asks of the commit history, whether it was counted or not.
export interface History {
  commitsOf(file: string): number;
  period(since: string): string;
  line(): string;
  oftenChangedClause(clause: string): string;
  cells(row: {
    readonly commits: number;
    readonly quadrant: string;
  }): readonly [number | string, string];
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

class CountedHistory implements History {
  readonly churn: Churn;

  constructor(churn: Churn) {
    this.churn = churn;
  }

  commitsOf(file: string): number {
    return this.churn.commits.get(file) ?? 0;
  }

  period(since: string): string {
    return `commits since ${since}`;
  }

  line(): string {
    const { limits } = this.churn;

    return limits.length === 0
      ? 'the full history of the period.'
      : `${limits.map((limit) => limitClauses[limit]).join('; ')}.`;
  }

  oftenChangedClause(clause: string): string {
    return clause;
  }

  cells(row: {
    readonly commits: number;
    readonly quadrant: string;
  }): readonly [number, string] {
    return [row.commits, row.quadrant];
  }
}

class UncountedHistory implements History {
  readonly reason: Uncounted;

  constructor(reason: Uncounted) {
    this.reason = reason;
  }

  commitsOf(): number {
    return 0;
  }

  period(): string {
    return 'no commits counted';
  }

  line(): string {
    return `${uncountedReasons[this.reason]}, so no commit counts, and no file counts as often changed.`;
  }

  oftenChangedClause(): string {
    return '';
  }

  // Without counted history no file is known to be seldom changed, only complex.
  cells(row: { readonly quadrant: string }): readonly [string, string] {
    return ['-', row.quadrant.replace(', seldom changed', '')];
  }
}

export const countedHistory = (churn: Churn): History =>
  new CountedHistory(churn);

export const uncountedHistory = (reason: Uncounted): History =>
  new UncountedHistory(reason);

export const historyOf = (counted: Churn | Uncountable): History =>
  typeof counted === 'string'
    ? uncountedHistory(counted)
    : countedHistory(counted);
