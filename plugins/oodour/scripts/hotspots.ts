import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { churn } from './churn.ts';
import { type FunctionComplexity, functionComplexity } from './complexity.ts';
import { type Ignored, type Sources, sources } from './files.ts';
import { gitIn, repositoryTop } from './git.ts';
import { type History, historyOf, uncountedHistory } from './history.ts';
import type { Host } from './host.ts';
import {
  dependentsThroughReexports,
  type ModuleFacts,
} from './module-links.ts';
import { readModules } from './modules.ts';

export interface FileMeasures {
  readonly file: string;
  readonly commits: number;
  readonly dependents: { readonly production: number; readonly test: number };
  readonly largest: FunctionComplexity | undefined;
  readonly exportsConcreteClass: boolean;
  readonly concreteClassesNamed: readonly string[];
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
  readonly isTest: (file: string) => boolean;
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
  const { root, all, inScope, skipped, ignored, isTest } = found;
  const modules = readModules(root, all, host);
  const survey = {
    root,
    modules,
    dependents: importersIn(inScope, dependentsThroughReexports(modules)),
    history,
    isTest,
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
    dependents: dependentCounts(
      survey.dependents.get(file) ?? [],
      survey.isTest,
    ),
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
  isTest: (file: string) => boolean,
): FileMeasures['dependents'] {
  return {
    production: importers.filter((importer) => !isTest(importer)).length,
    test: importers.filter(isTest).length,
  };
}

// Ties go to the function that starts first, then to the first by name, so the order a walk reports them in counts
// for nothing.
const largestFirst = (a: FunctionComplexity, b: FunctionComplexity): number =>
  b.complexity - a.complexity ||
  a.line - b.line ||
  a.name.localeCompare(b.name, 'en');

const largestOf = (
  functions: readonly FunctionComplexity[],
): FunctionComplexity | undefined => functions.toSorted(largestFirst).at(0);
