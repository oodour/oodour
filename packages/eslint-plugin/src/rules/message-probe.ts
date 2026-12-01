import {
  type MessageProbe,
  messageProbe as messageProbeMetric,
} from '@oodour/core';
import { defineMetricRule } from '../define-metric-rule.ts';

export const messageProbe = defineMetricRule<
  [],
  'found',
  readonly MessageProbe[]
>({
  name: 'message-probe',
  metric: messageProbeMetric,
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Report a message sent only after asking whether the collaborator has it',
      concept: 'Manual Dispatch',
      cures: ['duck type', 'Null Object'],
      requiresTypeChecking: false,
      remedy: {
        kind: 'none',
        because:
          'which object should answer with nothing is a design decision no tool can make',
      },
      tier: 'strict',
      skipsTestFiles: true,
    },
    messages: {
      found:
        "Stop and look: Manual Dispatch, this code asks whether '{{subject}}' is there before sending it. Look for " +
        'what each collaborator should do when it has nothing to do here. Cure: define the duck type, a message every ' +
        'collaborator answers, one that does nothing where nothing is the behaviour (a Null Object or an empty hook), ' +
        'and keep any check ' +
        'that must stay in one wrapper at the edge or in the factory.',
    },
    schema: [],
    defaultOptions: [],
  },
  check({ value }, context) {
    for (const { node, subject } of value) {
      context.report({ node, messageId: 'found', data: { subject } });
    }
  },
});
