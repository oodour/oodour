import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  abcSize,
  classLines,
  complexity,
  dataClumps,
  type DefaultSite,
  defaultSites,
  featureEnvy,
  flagArgument,
  flogScore,
  groupDefaultSites,
  halsteadVolume,
  isTest,
  isTyped,
  manualDispatch,
  maxParams,
  measure,
  type Measurements,
  messageProbe,
  repeatedDefault,
  type Metric,
  type Needs,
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
import { type Ignored, type Sources, sources } from './files.ts';
import { gitIn } from './git.ts';
import type { Host } from './host.ts';

type Row = Record<string, unknown>;

type FileMetricRow = { readonly metric: string; readonly line: number } & Row;

export interface MeasuredFile {
  readonly file: string;
  /**
   * Each function, function signature, field initializer and static block, with the value of each metric that
   * measures it.
   */
  readonly functions: readonly Row[];
  readonly classes: readonly Row[];
  /** What the file-wide metrics found, each with the metric's name and the line it starts on. */
  readonly fileMetrics: readonly FileMetricRow[];
}

/** A key of one type given a default in two or more files, with every place that gives it. */
export interface AcrossFilesRow {
  readonly metric: 'repeated-default';
  readonly type: string;
  readonly key: string;
  /** The file that declares the type and the line its declaration starts on, as `<file>:<line>`. */
  readonly declared: string;
  readonly sites: readonly { readonly file: string; readonly line: number }[];
}

export interface MeasuredScope {
  /** True when the files were measured with their program's types, so `type-hopping-chain` ran. */
  readonly trusted: boolean;
  readonly files: readonly MeasuredFile[];
  /** What the metrics that compare files found; empty without types. */
  readonly acrossFiles: readonly AcrossFilesRow[];
  readonly leftOut: {
    readonly notParsed: readonly string[];
    /** Files measured without types in a trusted repository, each with why the types could not be had. */
    readonly untyped: readonly {
      readonly file: string;
      readonly reason: string;
    }[];
    readonly skipped: readonly string[];
    /** Undefined, so left out of the JSON, when no ignore file was read: outside a repository, or Git listed the files. */
    readonly ignored: Ignored;
  };
}

/** A file-wide metric with the row each of its results prints as. */
interface FileMetric<TNeeds extends Needs> {
  readonly metric: Metric<unknown, UnitKind, TNeeds>;
  readonly rows: (measured: Measurements) => FileMetricRow[];
}

function fileMetric<TResult, TKind extends UnitKind, TNeeds extends Needs>(
  metric: Metric<readonly TResult[], TKind, TNeeds>,
  row: (result: TResult) => { readonly line: number } & Row,
): FileMetric<TNeeds> {
  return {
    metric,
    rows: (measured) =>
      measured
        .of(metric)
        .flatMap(({ value }) =>
          value.map((result) => ({ metric: metric.name, ...row(result) })),
        ),
  };
}

const lineOf = (node: TSESTree.Node): number => node.loc.start.line;

const functionMetrics = [
  complexity,
  abcSize,
  flogScore,
  halsteadVolume,
  maxParams,
] as const;

const classMetrics = [classLines] as const;

const syntaxFileMetrics = [
  fileMetric(dataClumps, ({ names, holders }) => ({
    line: lineOf(holders[0].node),
    names,
    lines: holders.map(({ node }) => lineOf(node)),
  })),
  fileMetric(repeatedSwitches, ({ cases, switches }) => ({
    line: lineOf(switches[0]),
    cases,
    lines: switches.map(lineOf),
  })),
  fileMetric(manualDispatch, ({ node, subject }) => ({
    line: lineOf(node),
    subject,
  })),
  fileMetric(messageProbe, ({ node, subject }) => ({
    line: lineOf(node),
    subject,
  })),
  fileMetric(featureEnvy, ({ method, name, count, own }) => ({
    line: lineOf(method),
    name,
    count,
    own,
  })),
  fileMetric(flagArgument, ({ param, name }) => ({
    line: lineOf(param),
    name,
  })),
  fileMetric(privateAccess, ({ node, nonPublic, underscored }) => ({
    line: lineOf(node),
    member: nonPublic ?? underscored,
    declared: nonPublic === undefined ? 'underscored' : 'non-public',
  })),
];

const typedFileMetrics = [
  fileMetric(typeHoppingChain, ({ node, count }) => ({
    line: lineOf(node),
    count,
  })),
  fileMetric(repeatedDefault, ({ type, key, sites }) => ({
    line: lineOf(sites[0]),
    type,
    key,
    lines: sites.map(lineOf),
  })),
];

/** Every metric of the core on the production files of a scope, with the program's types where the parser has them. */
export function measureTrustedFiles(scope: string, host: Host): MeasuredScope {
  return {
    trusted: true,
    ...measureSources(
      sources(scope, gitIn(scope, host), host),
      typedWherePossible,
    ),
  };
}

/** Every metric of the core that needs no types on the production files of a scope. */
export function measureUntrustedFiles(
  scope: string,
  host: Host,
): MeasuredScope {
  return {
    trusted: false,
    ...measureSources(sources(scope, undefined, host), parsedWithoutTypes),
  };
}

// The file's source, and why it is not typed if it could have been.
type SourceReader = (
  root: string,
  file: string,
) => {
  readonly source: TypedSource | ReturnType<typeof parseSource>;
  readonly untypedReason: string | undefined;
};

function measureSources(
  found: Sources,
  sourceOf: SourceReader,
): Omit<MeasuredScope, 'trusted'> {
  const { root, inScope, skipped, ignored } = found;
  const notParsed: string[] = [];
  const untyped: { file: string; reason: string }[] = [];
  const sites: FileSite[] = [];
  const files = inScope
    .filter((file) => !isTest(file))
    .flatMap((file) => {
      const { source, untypedReason } = sourceOf(root, file);

      if ('parseError' in source) {
        notParsed.push(source.parseError);

        return [];
      }

      if (untypedReason !== undefined) {
        untyped.push({ file, reason: untypedReason });
      }

      const { measuredFile, defaults } = measuredFileOf(file, source);

      sites.push(...defaults.map((site) => ({ ...site, file })));

      return [measuredFile];
    });

  return {
    files,
    acrossFiles: repeatedAcrossFiles(root, sites),
    leftOut: { notParsed, untyped, skipped, ignored },
  };
}

interface FileSite extends DefaultSite {
  readonly file: string;
}

// Each key of one type given a default in two or more files.
function repeatedAcrossFiles(
  root: string,
  sites: readonly FileSite[],
): AcrossFilesRow[] {
  return [...groupDefaultSites(sites).values()].flatMap(
    ([first, ...rest]): AcrossFilesRow[] =>
      first === undefined || rest.every(({ file }) => file === first.file)
        ? []
        : [
            {
              metric: 'repeated-default',
              type: first.type,
              key: first.key,
              declared: `${relative(root, first.declaredIn).replaceAll('\\', '/')}:${String(first.declaredOn)}`,
              sites: [first, ...rest].map(({ file, node }) => ({
                file,
                line: lineOf(node),
              })),
            },
          ],
  );
}

const parsedWithoutTypes: SourceReader = (root, file) => ({
  source: parseSource(readFileSync(join(root, file), 'utf8'), file),
  untypedReason: undefined,
});

const typedWherePossible: SourceReader = (root, file) => {
  const text = readFileSync(join(root, file), 'utf8');
  const typed = typedSource(root, file, text);

  if ('reason' in typed) {
    return { source: parseSource(text, file), untypedReason: typed.reason };
  }

  return { source: typed, untypedReason: undefined };
};

function typedSource(
  root: string,
  file: string,
  text: string,
): TypedSource | { readonly reason: string } {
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
      // Stryker disable next-line StringLiteral: the project service either gives a program or throws, so nothing reaches this message
      return { reason: 'The parser built no program for the file.' };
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
  } catch (error) {
    // A file no project holds, or one the parser cannot read, which the untyped parse then reports.
    return { reason: error instanceof Error ? error.message : String(error) };
  }
}

function measured(source: Source): {
  readonly measurements: Measurements;
  readonly fileMetrics: readonly FileMetric<Needs>[];
  readonly defaults: readonly DefaultSite[];
} {
  if (isTyped(source)) {
    const fileMetrics = [...syntaxFileMetrics, ...typedFileMetrics];
    const measurements = measure(source, [
      ...functionMetrics,
      ...classMetrics,
      ...fileMetrics.map(({ metric }) => metric),
      defaultSites,
    ]);

    return {
      measurements,
      fileMetrics,
      defaults: measurements.of(defaultSites).flatMap(({ value }) => value),
    };
  }

  return {
    measurements: measure(source, [
      ...functionMetrics,
      ...classMetrics,
      ...syntaxFileMetrics.map(({ metric }) => metric),
    ]),
    fileMetrics: syntaxFileMetrics,
    defaults: [],
  };
}

function measuredFileOf(
  file: string,
  source: Source,
): {
  readonly measuredFile: MeasuredFile;
  readonly defaults: readonly DefaultSite[];
} {
  const { measurements, fileMetrics, defaults } = measured(source);

  return {
    measuredFile: {
      file,
      functions: unitRows(measurements, functionMetrics),
      classes: unitRows(measurements, classMetrics),
      fileMetrics: fileMetrics
        .flatMap(({ rows }) => rows(measurements))
        .sort((a, b) => a.line - b.line),
    },
    defaults,
  };
}

// One row per unit, in source order, with a key per metric that measured it. A unit only some metrics measure, such as
// an overload signature, joins the rows after the others, so the rows are sorted.
function unitRows(
  measurements: Measurements,
  metrics: readonly Metric<unknown>[],
): Row[] {
  const rows = new Map<TSESTree.Node, { unit: Unit; values: Row }>();

  for (const metric of metrics) {
    for (const { unit, value } of measurements.of(metric)) {
      const row = rows.get(unit.node) ?? { unit, values: {} };
      row.values[metric.name] = value;
      rows.set(unit.node, row);
    }
  }

  const start = ({ unit }: { unit: Unit }): number => unit.node.range[0];

  return [...rows.values()]
    .sort((a, b) => start(a) - start(b))
    .map(({ unit, values }) => ({
      name: unitName(unit),
      line: lineOf(unit.node),
      ...values,
    }));
}
