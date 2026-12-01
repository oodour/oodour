import type { TSESTree } from '@typescript-eslint/typescript-estree';
import { visitorKeys as typescriptKeys } from '@typescript-eslint/visitor-keys';
import esquery from 'esquery';
import { childKeysOf, isNode } from '../children.ts';
import { defineMetric, type Metric } from '../metric.ts';
import type { Source } from '../source.ts';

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
    open: (_unit, source): Matching => ({
      ancestry: [],
      matches: parsed.map(() => []),
      options: {
        visitorKeys: knownKeys(source),
        fallback: (child: unknown): string[] => fallbackKeys(child, source),
      },
    }),
    enter(node, { ancestry, matches, options }) {
      // Stryker disable next-line ConditionalExpression: true for every node of a parsed tree; the check carries the type across
      if (!isEstreeNode(node)) {
        return;
      }

      parsed.forEach((selector, index) => {
        if (esquery.matches(node, selector, ancestry, options)) {
          matches[index]?.push(node);
        }
      });
      ancestry.unshift(node);
    },
    leave(node, { ancestry }) {
      // Stryker disable next-line ConditionalExpression: true for every node of a parsed tree; it keeps leave in step with enter
      if (isEstreeNode(node)) {
        ancestry.shift();
      }
    },
    close: ({ matches }): readonly TSESTree.Node[] | undefined => {
      const found = matches.flat();

      return found.length > 0 ? found : undefined;
    },
  });
}

/**
 * The nodes around the current one, its parent first, as esquery takes them, and each selector's matches so far.
 * One walk tests every selector at each node, as ESLint does for its listeners.
 */
interface Matching {
  readonly ancestry: EstreeNode[];
  readonly matches: TSESTree.Node[][];
  readonly options: {
    readonly visitorKeys: Record<string, string[]>;
    readonly fallback: (child: unknown) => string[];
  };
}

// esquery's types describe ESTree nodes and typescript-estree's describe its superset; at run time both are the same
// objects, which esquery reads only by their `type` and their child keys.
function isEstreeNode(value: object): value is EstreeNode {
  // Stryker disable next-line ConditionalExpression: true for every node of a parsed tree, the check only carries the type across; `false` matches nothing, which every test kills
  return 'type' in value && typeof value.type === 'string';
}

/**
 * The child keys of each node type the source's parser or typescript-eslint names, the parser's first, as ESLint hands
 * them to esquery. Without them esquery reads its own keys for a standard node, which leave out type annotations and
 * decorators.
 */
function knownKeys({ visitorKeys }: Source): Record<string, string[]> {
  return Object.fromEntries(
    [
      ...Object.entries(typescriptKeys),
      ...Object.entries(visitorKeys ?? {}),
    ].flatMap(([type, keys]) =>
      keys === undefined ? [] : [[type, [...keys]] as const],
    ),
  );
}

/** The child keys esquery reads for a node type it does not know, such as one of typescript-estree's own. */
function fallbackKeys(child: unknown, source: Source): string[] {
  if (!isNode(child)) {
    // Stryker disable next-line ArrayDeclaration: esquery hands the fallback only nodes; the check carries the type across
    return [];
  }

  return [...childKeysOf(child, source)];
}
