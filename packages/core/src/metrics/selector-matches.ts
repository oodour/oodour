import type { TSESTree } from '@typescript-eslint/typescript-estree';
import esquery from 'esquery';
import { childKeysOf } from '../children.ts';
import { defineMetric, type Metric } from '../metric.ts';

type EstreeNode = Parameters<typeof esquery.match>[0];

/**
 * A metric of the nodes in each file that any of the esquery selectors matches, as an ESLint rule with a listener per
 * selector reports them: selector by selector, each in the order of the walk, so a node two selectors match is there
 * twice. Throws for a selector that puts a child step in `:has(> ...)`, which esquery 1.7 silently matches nothing for
 * once the step is longer than one node.
 */
export function defineSelectorMetric(
  name: string,
  selectors: readonly [string, ...string[]],
): Metric<readonly TSESTree.Node[], 'file', 'syntax'> {
  const childStepInHas = selectors.find((selector) =>
    /:has\(\s*>/.test(selector),
  );

  if (childStepInHas !== undefined) {
    throw new Error(
      `${name}: "${childStepInHas}" puts a child step in :has(> ...), which esquery 1.7 silently matches nothing for once the step is longer than one node; use a descendant or sibling (~) form.`,
    );
  }

  const parsed = selectors.map((selector) => esquery.parse(selector));

  return defineMetric({
    name,
    needs: 'syntax',
    units: ['file'],
    open: () => undefined,
    close: (_state, { node }, source): readonly TSESTree.Node[] | undefined => {
      if (!isEstreeNode(node)) {
        return undefined;
      }

      const childKeys = (child: unknown): string[] =>
        isTreeNode(child) ? [...childKeysOf(child, source)] : [];
      const matches = parsed.flatMap((selector) =>
        esquery
          .match(node, selector, { fallback: childKeys })
          .flatMap((match: unknown) => (isTreeNode(match) ? [match] : [])),
      );

      return matches.length > 0 ? matches : undefined;
    },
  });
}

// esquery's types describe ESTree nodes and typescript-estree's describe its superset; at run time both are the same
// objects, which esquery reads only by their `type` and their child keys.
function isEstreeNode(value: object): value is EstreeNode {
  // Stryker disable next-line ConditionalExpression: true for every node of a parsed tree, the check only carries the type across; `false` matches nothing, which every test kills
  return 'type' in value && typeof value.type === 'string';
}

function isTreeNode(value: unknown): value is TSESTree.Node {
  // Stryker disable next-line ConditionalExpression: true for every node esquery hands over; the check carries the type across
  return typeof value === 'object' && value !== null && isEstreeNode(value);
}
