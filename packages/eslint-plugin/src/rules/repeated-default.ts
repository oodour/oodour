import {
  type RepeatedDefault,
  repeatedDefault as repeatedDefaultMetric,
} from '@oodour/core';
import { defineMetricRule } from '../define-metric-rule.ts';

export const repeatedDefault = defineMetricRule<
  [],
  'repeated',
  readonly RepeatedDefault[]
>({
  name: 'repeated-default',
  metric: repeatedDefaultMetric,
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Report a key of a named type given a default in more than one place of a file',
      concept: 'Duplicated Code',
      cures: ['Split Phase'],
      requiresTypeChecking: true,
      remedy: {
        kind: 'none',
        because:
          'which place should own the default, the factory or a phase that fills defaults in, is a design decision no tool can make',
      },
      tier: 'recommended',
    },
    messages: {
      repeated:
        "Stop and look: Duplicated Code, '{{key}}' of {{type}} gets a default here and on line {{first}}, so the two " +
        'can drift apart and a change to the default means finding every copy. Look for the one place that builds ' +
        'objects from {{type}}. Cure: give the default that one home, the factory or constructor, or Split Phase: fill ' +
        'every default in once where the value enters, and let the rest of the code read the result.',
    },
    schema: [],
    defaultOptions: [],
  },
  check({ value }, context) {
    for (const { type, key, sites } of value) {
      const [first, ...rest] = sites;

      for (const node of rest) {
        context.report({
          node,
          messageId: 'repeated',
          data: { type, key, first: String(first.loc.start.line) },
        });
      }
    }
  },
});
