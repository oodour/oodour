import type { Variable } from '@typescript-eslint/scope-manager';
import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { isCallArgument } from '../functions.ts';
import { defineMetric } from '../metric.ts';
import { propertyName } from '../property-name.ts';
import { scopesOf } from '../source.ts';
import { withTypeAssertions } from '../without-type-assertions.ts';

/** The values a function depends on through its parameters, and how many of them are keys read from an options object. */
export interface ParameterCount {
  readonly count: number;
  readonly keys: number;
}

/**
 * Counts parameters as values the function depends on: each element of an array pattern, and each key of an anonymous
 * object, a parameter with no type or an inline object type, that the signature destructures or the body only reads
 * data from. A parameter of a named type (the result of Introduce Parameter Object) counts as one, destructured or not,
 * and so does one the body sends a message to, passes on whole or writes a key of. A function passed straight to a call
 * or `new` as a callback has nothing to report, since the callee decides its parameters.
 */
export const maxParams = defineMetric({
  name: 'max-params',
  needs: 'syntax',
  units: ['function', 'declared-function'],
  open: () => undefined,
  close: (_state, unit, source): ParameterCount | undefined => {
    if (isCallArgument(unit.node)) {
      return undefined;
    }

    const { node } = unit;
    const declared = scopesOf(source).getDeclaredVariables(node);
    const weights = node.params
      .filter((param) => !isThisParameter(param))
      .map((param) => weightOf(param, declared));

    return {
      count: weights.reduce((sum, weight) => sum + weight.count, 0),
      keys: weights.reduce((sum, weight) => sum + weight.keys, 0),
    };
  },
});

function isThisParameter(param: TSESTree.Parameter): boolean {
  return param.type === AST_NODE_TYPES.Identifier && param.name === 'this';
}

function weightOf(
  param: TSESTree.Parameter,
  declared: readonly Variable[],
): ParameterCount {
  const binding =
    param.type === AST_NODE_TYPES.AssignmentPattern ? param.left : param;

  if (binding.type === AST_NODE_TYPES.ArrayPattern) {
    return { count: binding.elements.length, keys: 0 };
  }

  if (!isAnonymousObject(binding)) {
    return { count: 1, keys: 0 };
  }

  const keys =
    binding.type === AST_NODE_TYPES.ObjectPattern
      ? binding.properties.length
      : keysReadFrom(binding, declared);

  return { count: keys || 1, keys };
}

/**
 * An identifier or object pattern with no type, or an inline object type: a bag of values rather than a named parameter
 * object, which declares its shape once for every function that takes it.
 */
function isAnonymousObject(
  binding: TSESTree.Node,
): binding is TSESTree.Identifier | TSESTree.ObjectPattern {
  return (
    (binding.type === AST_NODE_TYPES.Identifier ||
      binding.type === AST_NODE_TYPES.ObjectPattern) &&
    (binding.typeAnnotation === undefined ||
      binding.typeAnnotation.typeAnnotation.type ===
        AST_NODE_TYPES.TSTypeLiteral)
  );
}

/** How many distinct keys the body reads from the parameter, or 0 when it uses the parameter in any other way. */
function keysReadFrom(
  binding: TSESTree.Node,
  declared: readonly Variable[],
): number {
  const keys = declared
    .filter(({ identifiers }) =>
      identifiers.some((identifier) => identifier === binding),
    )
    .flatMap(({ references }) => references)
    // A default value writes the parameter itself, which reads no key.
    .filter(({ identifier }) => identifier !== binding)
    .flatMap(({ identifier }) => keysReadBy(identifier) ?? [null]);

  return keys.includes(null) ? 0 : new Set(keys).size;
}

/** The keys a reference reads (`null` for a key computed at run time), or `undefined` when it uses the object otherwise. */
function keysReadBy(
  reference: TSESTree.Node,
): readonly (string | null)[] | undefined {
  const { parent } = reference;
  const target = destructuringTarget(reference);

  if (target?.type === AST_NODE_TYPES.ObjectPattern) {
    return target.properties.map((property) =>
      property.type === AST_NODE_TYPES.Property
        ? propertyName(property)
        : // Stryker disable next-line StringLiteral: any marker that is not a key the body reads counts the rest once
          '...',
    );
  }

  // A reference used as a computed key (`x[options]`) has no static name, so it counts the object whole.
  if (
    parent?.type !== AST_NODE_TYPES.MemberExpression ||
    isCallee(parent) ||
    isWrittenTo(parent)
  ) {
    return undefined;
  }

  return [propertyName(parent)];
}

type WriteTest = (parent: TSESTree.Node, member: TSESTree.Node) => boolean;

const onTheLeft: WriteTest = (parent, member) =>
  'left' in parent && parent.left === member;
const unpacked: WriteTest = (parent, member) =>
  parent.parent?.type === AST_NODE_TYPES.ObjectPattern &&
  'value' in parent &&
  parent.value === member;
const always: WriteTest = () => true;
const deleted: WriteTest = (parent) =>
  parent.type === AST_NODE_TYPES.UnaryExpression &&
  parent.operator === 'delete';

// For each parent that can write its child, whether it writes this one.
const writes = new Map<string, WriteTest>([
  [AST_NODE_TYPES.AssignmentExpression, onTheLeft],
  [AST_NODE_TYPES.AssignmentPattern, onTheLeft],
  [AST_NODE_TYPES.ForInStatement, onTheLeft],
  [AST_NODE_TYPES.ForOfStatement, onTheLeft],
  [AST_NODE_TYPES.Property, unpacked],
  [AST_NODE_TYPES.UpdateExpression, always],
  [AST_NODE_TYPES.ArrayPattern, always],
  [AST_NODE_TYPES.RestElement, always],
  [AST_NODE_TYPES.UnaryExpression, deleted],
]);

/** A key the body assigns or deletes, through any assertions: the parameter is then state the function keeps. */
function isWrittenTo(member: TSESTree.MemberExpression): boolean {
  const written = withTypeAssertions(member);
  const { parent } = written;

  return (
    parent !== undefined &&
    (writes.get(parent.type)?.(parent, written) ?? false)
  );
}

/** The pattern a declaration or an assignment unpacks the reference into, if any. */
function destructuringTarget(
  reference: TSESTree.Node,
): TSESTree.Node | undefined {
  const { parent } = reference;

  if (parent?.type === AST_NODE_TYPES.VariableDeclarator) {
    return parent.id;
  }

  // When the reference is the left side, the target is the reference itself, which unpacks nothing.
  return parent?.type === AST_NODE_TYPES.AssignmentExpression
    ? parent.left
    : undefined;
}

function isCallee(member: TSESTree.MemberExpression): boolean {
  return (
    member.parent.type === AST_NODE_TYPES.CallExpression &&
    member.parent.callee === member
  );
}
