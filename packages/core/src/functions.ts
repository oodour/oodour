import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';

export type FunctionNode =
  | TSESTree.ArrowFunctionExpression
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression;

export function isFunction(node: TSESTree.Node): node is FunctionNode {
  return (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionDeclaration ||
    node.type === AST_NODE_TYPES.FunctionExpression
  );
}

const calls = new Set<string>([
  AST_NODE_TYPES.CallExpression,
  AST_NODE_TYPES.NewExpression,
]);

/** A node handed straight to a call or `new` as an argument, such as a callback, whose parameters the callee decides. */
export function isCallArgument(node: TSESTree.Node): boolean {
  const { parent } = node;

  return (
    parent !== undefined &&
    calls.has(parent.type) &&
    'arguments' in parent &&
    parent.arguments.some((argument) => argument === node)
  );
}
