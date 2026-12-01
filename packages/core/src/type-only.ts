import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { isTypeAssertion } from './without-type-assertions.ts';

const typeOnly = new Set<string>([
  AST_NODE_TYPES.TSTypeAnnotation,
  AST_NODE_TYPES.TSTypeParameterDeclaration,
  AST_NODE_TYPES.TSTypeParameterInstantiation,
  AST_NODE_TYPES.TSTypeAliasDeclaration,
  AST_NODE_TYPES.TSInterfaceDeclaration,
]);

/** Syntax that exists only for the type checker: an annotation, a type declaration, the type an assertion names. */
export function isTypeOnly(node: TSESTree.Node): boolean {
  return typeOnly.has(node.type) || isAssertedType(node);
}

function isAssertedType(node: TSESTree.Node): boolean {
  const { parent } = node;

  return (
    parent !== undefined &&
    isTypeAssertion(parent) &&
    parent.typeAnnotation === node
  );
}
