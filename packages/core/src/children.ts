import type { TSESTree } from '@typescript-eslint/typescript-estree';
import { visitorKeys as typescriptKeys } from '@typescript-eslint/visitor-keys';
import type { Source } from './source.ts';

/** The keys under which each node type holds its children, as a parser declares them for ESLint. */
export type VisitorKeys = Readonly<
  Record<string, readonly string[] | undefined>
>;

// The keys ESLint leaves out when it falls back to a node's own keys.
const notChildren = new Set(['parent', 'leadingComments', 'trailingComments']);

/**
 * The keys of a node's children, in the order ESLint visits them: the source's visitor keys, else typescript-eslint's,
 * else, for a node type neither names, the node's own keys but its parent, its comments and those starting with `_`.
 */
export function childKeysOf(
  node: TSESTree.Node,
  { visitorKeys }: Source,
): readonly string[] {
  return (
    visitorKeys?.[node.type] ??
    typescriptKeys[node.type] ??
    Object.keys(node).filter(
      (key) => !notChildren.has(key) && !key.startsWith('_'),
    )
  );
}

/** The nodes under a node's child keys, in order; `null` and the holes of a sparse array pattern are left out. */
export function childrenOf(
  node: TSESTree.Node,
  source: Source,
): TSESTree.Node[] {
  return childKeysOf(node, source).flatMap((key) =>
    [Reflect.get(node, key)].flat().filter(isNode),
  );
}

export function isNode(value: unknown): value is TSESTree.Node {
  return typeof value === 'object' && value !== null && 'type' in value;
}
