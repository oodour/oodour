import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  abcSize,
  classLines,
  complexity,
  dataClumps,
  featureEnvy,
  flagArgument,
  flogScore,
  halsteadVolume,
  isTest,
  isTyped,
  manualDispatch,
  maxParams,
  measure,
  type Measurements,
  type Metric,
  parseSource,
  privateAccess,
  repeatedSwitches,
  type Source,
  type TypedSource,
  typeHoppingChain,
  type Unit,
  type UnitKind,
  unitName,
} from '@oodour/core';
import {
  parseAndGenerateServices,
  simpleTraverse,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { type Ignored, sources } from './files.ts';
import { gitIn } from './git.ts';

type Row = Record<string, unknown>;

export interface MeasuredFile {
  readonly file: string;
  /** Each function, field initializer and static block, with the value of each metric that measures it. */
  readonly functions: readonly Row[];
  readonly classes: readonly Row[];
  /** What the file-wide metrics found, each with the metric's name and the line it starts on. */
  readonly findings: readonly Row[];
}

export interface MeasuredScope {
  /** True when the files were measured with their program's types, so `type-hopping-chain` ran. */
  readonly trusted: boolean;
  readonly files: readonly MeasuredFile[];
  readonly leftOut: {
    readonly notParsed: readonly string[];
    /** Files measured without types in a trusted repository, as no project of theirs holds them. */
    readonly untyped: readonly string[];
    readonly skipped: readonly string[];
    readonly ignored: Ignored;
  };
}

const unitMetrics = [
  complexity,
  abcSize,
  flogScore,
  halsteadVolume,
  maxParams,
  classLines,
] as const;

const fileMetrics = [
  dataClumps,
  repeatedSwitches,
  manualDispatch,
  featureEnvy,
  flagArgument,
  privateAccess,
] as const;

const lineOf = (node: TSESTree.Node): number => node.loc.start.line;

/** Every metric of the core on the production files of a scope. A trusted repository adds the program's types. */
export function measureFiles(scope: string, trusted: boolean): MeasuredScope {
  const repository = trusted ? gitIn(scope) : undefined;
  const { root, inScope, skipped, ignored } = sources(scope, repository);
  const notParsed: string[] = [];
  const untyped: string[] = [];
  const files = inScope
    .filter((file) => !isTest(file))
    .flatMap((file) => {
      const text = readFileSync(join(root, file), 'utf8');
      const typed = trusted ? typedSource(root, file, text) : undefined;
      const source = typed ?? parseSource(text, file);

      if ('parseError' in source) {
        notParsed.push(source.parseError);

        return [];
      }

      if (trusted && typed === undefined) {
        untyped.push(file);
      }

      return [measuredFile(file, source)];
    });

  return {
    trusted,
    files,
    // Git applies the ignore files itself in a trusted repository, so the listing names no ignored folder there.
    leftOut: { notParsed, untyped, skipped, ignored: ignored ?? [] },
  };
}

function typedSource(
  root: string,
  file: string,
  text: string,
): TypedSource | undefined {
  try {
    const { ast, services } = parseAndGenerateServices(text, {
      filePath: join(root, file),
      tsconfigRootDir: root,
      projectService: true,
      loc: true,
      range: true,
      tokens: true,
      comment: true,
    });

    if (services.program === null) {
      return undefined;
    }

    simpleTraverse(ast, { enter() {} }, true);

    return {
      file,
      text,
      ast,
      types: {
        program: services.program,
        esTreeNodeToTSNodeMap: services.esTreeNodeToTSNodeMap,
      },
    };
  } catch {
    // A file no project holds, or one the parser cannot read, which the untyped parse then reports.
    return undefined;
  }
}

function measuredFile(file: string, source: Source): MeasuredFile {
  const measured: Measurements = isTyped(source)
    ? measure(source, [...unitMetrics, ...fileMetrics, typeHoppingChain])
    : measure(source, [...unitMetrics, ...fileMetrics]);

  return {
    file,
    functions: unitRows(
      measured,
      [complexity, abcSize, flogScore, halsteadVolume, maxParams],
      (kind) => kind !== 'class' && kind !== 'file',
    ),
    classes: unitRows(measured, [classLines], (kind) => kind === 'class'),
    findings: [
      ...measured.of(dataClumps).flatMap(({ value }) =>
        value.map(({ names, holders }) => ({
          metric: dataClumps.name,
          line: lineOf(holders[0].node),
          names,
          lines: holders.map(({ node }) => lineOf(node)),
        })),
      ),
      ...measured.of(repeatedSwitches).flatMap(({ value }) =>
        value.map(({ cases, switches }) => ({
          metric: repeatedSwitches.name,
          line: lineOf(switches[0] ?? source.ast),
          cases,
          lines: switches.map(lineOf),
        })),
      ),
      ...measured.of(manualDispatch).flatMap(({ value }) =>
        value.map(({ node, subject }) => ({
          metric: manualDispatch.name,
          line: lineOf(node),
          subject,
        })),
      ),
      ...measured.of(featureEnvy).flatMap(({ value }) =>
        value.map(({ method, name, count, own }) => ({
          metric: featureEnvy.name,
          line: lineOf(method),
          name,
          count,
          own,
        })),
      ),
      ...measured.of(flagArgument).flatMap(({ value }) =>
        value.map(({ param, name }) => ({
          metric: flagArgument.name,
          line: lineOf(param),
          name,
        })),
      ),
      ...measured.of(privateAccess).flatMap(({ value }) =>
        value.map(({ node, nonPublic, underscored }) => ({
          metric: privateAccess.name,
          line: lineOf(node),
          member: nonPublic ?? underscored,
          declared: nonPublic === undefined ? 'underscored' : 'non-public',
        })),
      ),
      ...(isTyped(source)
        ? measured.of(typeHoppingChain).flatMap(({ value }) =>
            value.map(({ node, count }) => ({
              metric: typeHoppingChain.name,
              line: lineOf(node),
              count,
            })),
          )
        : []),
    ].sort((a, b) => a.line - b.line),
  };
}

// One row per unit, in source order, with a key per metric that measured it.
function unitRows(
  measured: Measurements,
  metrics: readonly Metric<unknown>[],
  isKept: (kind: UnitKind) => boolean,
): Row[] {
  const rows = new Map<TSESTree.Node, { unit: Unit; values: Row }>();

  for (const metric of metrics) {
    for (const { unit, value } of measured.of(metric)) {
      const row = rows.get(unit.node) ?? { unit, values: {} };
      row.values[metric.name] = value;
      rows.set(unit.node, row);
    }
  }

  return [...rows.values()]
    .filter(({ unit }) => isKept(unit.kind))
    .sort((a, b) => a.unit.node.range[0] - b.unit.node.range[0])
    .map(({ unit, values }) => ({
      name: unitName(unit),
      line: lineOf(unit.node),
      ...values,
    }));
}
