import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  complexity as cyclomaticComplexity,
  dependentsThroughReexports,
  type FileMeasures,
  type FunctionComplexity,
  measure,
  type ModuleShape,
  moduleShape,
  parseSource,
  unitName,
} from '@oodour/core';
import { churn } from './churn.ts';
import { type Ignored, type Sources, sources } from './files.ts';
import { gitIn, repositoryTop } from './git.ts';
import { type History, historyOf, uncountedHistory } from './history.ts';
import type { Host } from './host.ts';
import { readModules } from './modules.ts';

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
  const { inScope, skipped, ignored, isTest } = found;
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
  { root, all, inScope, isTest }: Sources,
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
    isTest,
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
  isTest: (file: string) => boolean,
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
  const result = readings.parsed.get(file);

  if (result === undefined) {
    // Stryker disable next-line StringLiteral: every file in scope is among the files parsed, so nothing reaches this message
    throw new Error(`${file} was not parsed.`);
  }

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
    dependents: dependentCounts(
      readings.dependents.get(file) ?? [],
      readings.isTest,
    ),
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
      .toSorted(largestFirst)
      .at(0),
    shape: shape.value,
  };
}

// Ties go to the function that starts first, then to the first by name, so the order a walk reports them in counts
// for nothing.
const largestFirst = (a: FunctionComplexity, b: FunctionComplexity): number =>
  b.complexity - a.complexity ||
  a.line - b.line ||
  a.name.localeCompare(b.name, 'en');
