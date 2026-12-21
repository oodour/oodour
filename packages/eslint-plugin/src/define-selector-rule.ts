import { defineSelectorMetric } from '@oodour/core';
import type { TSESLint, TSESTree } from '@typescript-eslint/utils';
import type { OopRuleModule, Tier } from './create-rule.ts';
import type { Remedy } from './remedy.ts';
import { defineMetricRule } from './define-metric-rule.ts';

export type SelectorFix = (
  node: TSESTree.Node,
  fixer: TSESLint.RuleFixer,
  sourceCode: Readonly<TSESLint.SourceCode>,
) => TSESLint.RuleFix | readonly TSESLint.RuleFix[] | null;

/** The remedy is derived from which of these a row has: `fix`, `suggest`, or only the `because` of `none`. */
type SelectorRemedyFields =
  | {
      readonly fix: SelectorFix;
      readonly suggest?: never;
      readonly because?: never;
    }
  | {
      readonly suggest: {
        readonly message: string;
        readonly because: string;
        readonly fix: SelectorFix;
      };
      readonly fix?: never;
      readonly because?: never;
    }
  | {
      readonly because: string;
      readonly fix?: never;
      readonly suggest?: never;
    };

/** One measured esquery selector, or a few that find the same thing, as one rule of this plugin. */
export type SelectorRow = {
  readonly name: string;
  readonly description: string;
  readonly concept: string;
  readonly cures: readonly [string, ...string[]];
  readonly tier: Tier;
  readonly selectors: readonly [string, ...string[]];
  readonly message: string;
} & SelectorRemedyFields;

export type SelectorMessageId = 'found' | 'suggestion';

/** What a report adds to offer the remedy: a fix, a suggestion, or nothing. */
type RemedyOffer = (
  node: TSESTree.Node,
  sourceCode: Readonly<TSESLint.SourceCode>,
) => {
  readonly fix?: TSESLint.ReportFixFunction;
  readonly suggest?: TSESLint.ReportSuggestionArray<SelectorMessageId>;
};

/** The one place a row's remedy is decided: the remedy its docs declare, and what each report offers for it. */
function remedyOf(row: SelectorRemedyFields): {
  readonly remedy: Remedy;
  readonly offer: RemedyOffer;
} {
  if (row.because !== undefined) {
    return {
      remedy: { kind: 'none', because: row.because },
      offer: () => ({}),
    };
  }

  if (row.suggest !== undefined) {
    const { because, fix } = row.suggest;

    return {
      remedy: { kind: 'suggestion', because },
      offer: (node, sourceCode) => ({
        suggest: [
          {
            messageId: 'suggestion',
            fix: (fixer) => fix(node, fixer, sourceCode),
          },
        ],
      }),
    };
  }

  const { fix } = row;

  return {
    remedy: { kind: 'fix' },
    offer: (node, sourceCode) => ({
      fix: (fixer) => fix(node, fixer, sourceCode),
    }),
  };
}

export function defineSelectorRule(
  row: SelectorRow,
): OopRuleModule<SelectorMessageId, []> {
  const { remedy, offer } = remedyOf(row);

  return defineMetricRule<[], SelectorMessageId, readonly TSESTree.Node[]>({
    name: row.name,
    metric: defineSelectorMetric(row.name, row.selectors),
    meta: {
      type: 'suggestion',
      docs: {
        description: row.description,
        concept: row.concept,
        cures: row.cures,
        remedy,
        tier: row.tier,
        skipsTestFiles: true,
      },
      // A row without a suggestion never reports `suggestion`; the id exists so every row shares one message type.
      messages: {
        found: row.message,
        suggestion: row.suggest?.message ?? row.message,
      },
      schema: [],
      defaultOptions: [],
    },
    check({ value: nodes }, context) {
      for (const node of nodes) {
        context.report({
          node,
          messageId: 'found',
          ...offer(node, context.sourceCode),
        });
      }
    },
  });
}
