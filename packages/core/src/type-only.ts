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

const assertions = new Set<string>([
  AST_NODE_TYPES.TSAsExpression,
  AST_NODE_TYPES.TSSatisfiesExpression,
  AST_NODE_TYPES.TSTypeAssertion,
]);

/** Syntax that exists only for the type checker: an annotation, a type declaration, the type an assertion names. */
export function isTypeOnly(node: TSESTree.Node): boolean {
  return typeOnly.has(node.type) || isAssertedType(node);
}

function isAssertedType(node: TSESTree.Node): boolean {
  const { parent } = node;

  return (
    parent !== undefined &&
    assertions.has(parent.type) &&
    'typeAnnotation' in parent &&
    parent.typeAnnotation === node
  );
}
