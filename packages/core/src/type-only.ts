import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';

const typeOnly = new Set<string>([
  AST_NODE_TYPES.TSTypeAnnotation,
  AST_NODE_TYPES.TSTypeParameterDeclaration,
  AST_NODE_TYPES.TSTypeParameterInstantiation,
  AST_NODE_TYPES.TSTypeAliasDeclaration,
  AST_NODE_TYPES.TSInterfaceDeclaration,
]);

/** Syntax that exists only for the type checker: an annotation, a type declaration, the type an assertion names. */
export function isTypeOnly(node: TSESTree.Node): boolean {
  const { parent } = node;
  const asserted =
    parent?.type === AST_NODE_TYPES.TSAsExpression ||
    parent?.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    parent?.type === AST_NODE_TYPES.TSTypeAssertion;

  return (
    typeOnly.has(node.type) || (asserted && parent.typeAnnotation === node)
  );
}
