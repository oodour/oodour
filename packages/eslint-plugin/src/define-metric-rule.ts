import {
  measure,
  type Measurement,
  type Measurements,
  type Metric,
  type UnitKind,
} from '@oodour/core';
import { ESLintUtils } from '@typescript-eslint/utils';
import type {
  RuleContext,
  SourceCode,
} from '@typescript-eslint/utils/ts-eslint';
import {
  createRule,
  type OopRuleDefinition,
  type OopRuleModule,
} from './create-rule.ts';

/** The metrics the enabled rules asked for on one file, and their one walk once it ran. */
interface Batch {
  readonly metrics: Set<Metric<unknown>>;
  measured?: Measurements;
}

const batches = new WeakMap<SourceCode, Batch>();

function needsSyntaxOnly(
  metric: Metric<unknown>,
): metric is Metric<unknown, UnitKind, 'syntax'> {
  // Stryker disable next-line ConditionalExpression: `true` sends a metric that needs types down the syntax path only from a rule that does not require type checking, whose run fails with or without it; `false` measures no syntax rule without types, which every syntax rule's tests kill
  return metric.needs === 'syntax';
}

type RuleMeta<
  TOptions extends readonly unknown[],
  TMessageIds extends string,
> = OopRuleDefinition<TOptions, TMessageIds>['meta'];

export interface MetricRuleDefinition<
  TOptions extends readonly unknown[],
  TMessageIds extends string,
  TValue,
  TKind extends UnitKind = UnitKind,
> extends Omit<OopRuleDefinition<TOptions, TMessageIds>, 'create' | 'meta'> {
  /** The rule's meta without `requiresTypeChecking`, which comes from whether the metric needs types. */
  readonly meta: Omit<RuleMeta<TOptions, TMessageIds>, 'docs'> & {
    readonly docs: Omit<
      RuleMeta<TOptions, TMessageIds>['docs'],
      'requiresTypeChecking'
    >;
  };
  readonly metric: Metric<TValue, TKind>;
  /** Called once per measured unit, in source order; reports through `context` or passes. */
  readonly check: (
    measurement: Measurement<TValue, TKind>,
    context: Readonly<RuleContext<TMessageIds, TOptions>>,
    options: Readonly<TOptions>,
  ) => void;
}

/**
 * A rule that reports from a core metric. Every metric rule enabled on a file joins one batch, and the first of them to
 * reach `Program:exit` walks the file once for the whole batch: every rule has registered by then, since ESLint creates
 * all rules before it walks.
 */
export function defineMetricRule<
  TOptions extends readonly unknown[],
  TMessageIds extends string,
  TValue,
  TKind extends UnitKind = UnitKind,
>(
  definition: MetricRuleDefinition<TOptions, TMessageIds, TValue, TKind>,
): OopRuleModule<TMessageIds, TOptions> {
  const { metric, check, ...rule } = definition;
  const requiresTypeChecking = metric.needs === 'types';

  return createRule({
    ...rule,
    meta: {
      ...rule.meta,
      docs: { ...rule.meta.docs, requiresTypeChecking },
    },
    create(context, options) {
      const { sourceCode } = context;

      if (requiresTypeChecking) {
        // Throws typescript-eslint's own error, which says how to turn type information on, when the file has none.
        ESLintUtils.getParserServices(context);
      }

      const earlier = batches.get(sourceCode);
      // A batch that has walked belongs to an earlier run over the same source, which may have asked for other metrics.
      const batch =
        earlier === undefined || earlier.measured !== undefined
          ? { metrics: new Set<Metric<unknown>>() }
          : earlier;

      batches.set(sourceCode, batch);
      batch.metrics.add(metric);

      return {
        'Program:exit'() {
          const { scopeManager, parserServices } = sourceCode;
          const program = parserServices?.program;
          const esTreeNodeToTSNodeMap = parserServices?.esTreeNodeToTSNodeMap;

          const source = {
            file: context.filename,
            text: sourceCode.text,
            ast: sourceCode.ast,
            visitorKeys: sourceCode.visitorKeys,
            ...(scopeManager === null ? {} : { scopes: scopeManager }),
          };

          // Without a program only the syntax metrics run; a rule whose metric needs types requires type checking, so it threw above.
          batch.measured ??=
            program && esTreeNodeToTSNodeMap
              ? measure(
                  { ...source, types: { program, esTreeNodeToTSNodeMap } },
                  [...batch.metrics],
                )
              : measure(source, [...batch.metrics].filter(needsSyntaxOnly));

          for (const measurement of batch.measured.of(metric)) {
            check(measurement, context, options);
          }
        },
      };
    },
  });
}
