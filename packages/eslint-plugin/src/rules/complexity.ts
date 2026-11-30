import { sizeRemedy } from '../remedy.ts';
import { coreRule } from '../upstream-rule.ts';
import { wrapRule } from '../wrap-rule.ts';

export const complexity = wrapRule({
  name: 'complexity',
  upstream: coreRule('complexity'),
  docs: {
    description: 'Report a function with more paths through it than allowed',
    concept: 'Conditional Complexity',
    cures: [
      'Decompose Conditional',
      'Replace Conditional with Polymorphism',
      'Introduce Special Case',
    ],
    requiresTypeChecking: false,
    remedy: sizeRemedy,
    tier: 'strict',
  },
  message:
    'Stop and look: Conditional Complexity, {{name}} has {{complexity}} paths (at most {{max}}), each one more test. ' +
    'Look for branches that do the work of one kind each, or the same absence check repeated. Cure: Decompose ' +
    'Conditional, Replace Conditional with Polymorphism, or Introduce Special Case. A factory that picks a class by ' +
    'case is where that choice belongs: keep it as the one place and state the exception, or use a factory map from ' +
    'key to class when the list is better kept as data.',
  defaultOptions: [{ max: 4 }],
});
