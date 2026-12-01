import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';

type TypeAssertion =
  | TSESTree.TSAsExpression
  | TSESTree.TSSatisfiesExpression
  | TSESTree.TSTypeAssertion;

/** An assertion that names a type for its expression: `as`, `satisfies` or the angle-bracket form. */
export function isTypeAssertion(node: TSESTree.Node): node is TypeAssertion {
  return (
    node.type === AST_NODE_TYPES.TSAsExpression ||
    node.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    node.type === AST_NODE_TYPES.TSTypeAssertion
  );
}

/** A type assertion or a non-null assertion, which changes only its expression's static type. */
function isAssertion(
  node: TSESTree.Node,
): node is TypeAssertion | TSESTree.TSNonNullExpression {
  return (
    isTypeAssertion(node) || node.type === AST_NODE_TYPES.TSNonNullExpression
  );
}

/** The expression without the type assertions around it, which change only its static type. */
export function withoutTypeAssertions(
  expression: TSESTree.Expression,
): TSESTree.Expression {
  return isAssertion(expression)
    ? withoutTypeAssertions(expression.expression)
    : expression;
}

/** The outermost of the assertions around a node, or the node itself when none is. */
export function withTypeAssertions(node: TSESTree.Node): TSESTree.Node {
  const { parent } = node;

  return parent !== undefined && isAssertion(parent)
    ? withTypeAssertions(parent)
    : node;
}
