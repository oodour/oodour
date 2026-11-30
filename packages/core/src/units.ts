import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';

/**
 * The kinds of unit the walk opens and closes; a metric names the kinds it measures.
 *
 * - `function`: a function declaration, function expression or arrow function.
 * - `declared-function`: a `TSDeclareFunction`, such as an overload signature or a `declare function`, which has
 *   parameters and no body.
 * - `field-initializer`: the value of a class field (a `PropertyDefinition`; ESLint opens no unit for an `accessor`
 *   field's value), unless that value is itself a function, which is a `function` unit and nothing more.
 * - `static-block`: a class `static { }` block.
 * - `class`: a class declaration or class expression.
 * - `file`: the whole file, its `Program` node.
 */
export type UnitKind =
  | 'function'
  | 'declared-function'
  | 'field-initializer'
  | 'static-block'
  | 'class'
  | 'file';

type FunctionNode =
  | TSESTree.ArrowFunctionExpression
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression;
type ClassNode = TSESTree.ClassDeclaration | TSESTree.ClassExpression;

interface UnitAt<TKind extends UnitKind, TNode extends TSESTree.Node> {
  readonly kind: TKind;
  /** The node the unit is reported on: the function, the field's value, the static block. */
  readonly node: TNode;
  /** The node that holds `node`. */
  readonly parent: TSESTree.Node | undefined;
}

export type Unit =
  | UnitAt<'function', FunctionNode>
  | UnitAt<'declared-function', TSESTree.TSDeclareFunction>
  | UnitAt<'field-initializer', TSESTree.Node>
  | UnitAt<'static-block', TSESTree.StaticBlock>
  | UnitAt<'class', ClassNode>
  | UnitAt<'file', TSESTree.Program>;

/** Which slot of its parent a node fills (`test`, `alternate`, `body`...). */
export interface Position {
  readonly parent: TSESTree.Node | undefined;
  readonly key: string | undefined;
}

/** The units a node opens, outermost first: a class that is a field's value opens the field initializer, then the class. */
export function unitsAt(
  node: TSESTree.Node,
  { parent, key }: Position,
): readonly Unit[] {
  if (isFunction(node)) {
    return [{ kind: 'function', node, parent }];
  }

  if (node.type === AST_NODE_TYPES.TSDeclareFunction) {
    return [{ kind: 'declared-function', node, parent }];
  }

  if (node.type === AST_NODE_TYPES.StaticBlock) {
    return [{ kind: 'static-block', node, parent }];
  }

  if (node.type === AST_NODE_TYPES.Program) {
    return [{ kind: 'file', node, parent }];
  }

  return [
    ...fieldInitializerAt(node, { parent, key }),
    ...classAt(node, parent),
  ];
}

/** A node that is a class field's value opens the field initializer. */
function fieldInitializerAt(
  node: TSESTree.Node,
  { parent, key }: Position,
): Unit[] {
  return parent?.type === AST_NODE_TYPES.PropertyDefinition && key === 'value'
    ? [{ kind: 'field-initializer', node, parent }]
    : [];
}

function classAt(
  node: TSESTree.Node,
  parent: TSESTree.Node | undefined,
): Unit[] {
  return node.type === AST_NODE_TYPES.ClassDeclaration ||
    node.type === AST_NODE_TYPES.ClassExpression
    ? [{ kind: 'class', node, parent }]
    : [];
}

function isFunction(node: TSESTree.Node): node is FunctionNode {
  return (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionDeclaration ||
    node.type === AST_NODE_TYPES.FunctionExpression
  );
}

/**
 * The name ESLint's `complexity` rule gives the unit, such as `Method 'total'`, `Arrow function`, `Class field
 * initializer`. ESLint's other rules name functions with the lower-case first word, as `getFunctionNameWithKind` does.
 */
export function unitName(unit: Unit): string {
  switch (unit.kind) {
    case 'field-initializer': {
      return 'Class field initializer';
    }

    case 'static-block': {
      return 'Class static block';
    }

    case 'class': {
      return unit.node.id === null
        ? 'Anonymous class'
        : `Class '${unit.node.id.name}'`;
    }

    case 'file': {
      return 'File';
    }

    case 'declared-function': {
      return unit.node.id === null
        ? 'Function'
        : `Function '${unit.node.id.name}'`;
    }

    case 'function': {
      const name = functionNameWithKind(unit.node, unit.parent);

      return name.charAt(0).toUpperCase() + name.slice(1);
    }
  }
}

type Member =
  | TSESTree.MethodDefinition
  | TSESTree.Property
  | TSESTree.PropertyDefinition;

function memberOf(parent: TSESTree.Node | undefined): Member | undefined {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a narrowing over AST_NODE_TYPES where every other parent type is no member; listing them all would bury the three that are
  switch (parent?.type) {
    case AST_NODE_TYPES.MethodDefinition:
    case AST_NODE_TYPES.Property:
    case AST_NODE_TYPES.PropertyDefinition: {
      return parent;
    }

    default: {
      return undefined;
    }
  }
}

/** ESLint's `getFunctionNameWithKind`, for the function nodes the walk opens units for. */
function functionNameWithKind(
  node: FunctionNode,
  parent: TSESTree.Node | undefined,
): string {
  const member = memberOf(parent);
  const words = [...memberModifiers(member), ...functionModifiers(node)];

  if (member === undefined) {
    return [...words, ...plainFunctionWords(node)].join(' ');
  }

  if (
    member.type === AST_NODE_TYPES.MethodDefinition &&
    member.kind === 'constructor'
  ) {
    return 'constructor';
  }

  return [...words, memberKind(member), ...memberNameWords(member, node)].join(
    ' ',
  );
}

/** `static` and `private` for a class member; an object's property has neither. */
function memberModifiers(member: Member | undefined): string[] {
  if (member === undefined || member.type === AST_NODE_TYPES.Property) {
    return [];
  }

  return [
    ...(member.static ? ['static'] : []),
    ...(isPrivate(member) ? ['private'] : []),
  ];
}

function functionModifiers(node: FunctionNode): string[] {
  return [
    ...(node.async ? ['async'] : []),
    ...(node.generator ? ['generator'] : []),
  ];
}

/** `arrow function` or `function`, with the function's own name. */
function plainFunctionWords(node: FunctionNode): string[] {
  return [
    ...(node.type === AST_NODE_TYPES.ArrowFunctionExpression ? ['arrow'] : []),
    'function',
    ...(node.id ? [`'${node.id.name}'`] : []),
  ];
}

function memberKind(member: Member): string {
  if (member.type === AST_NODE_TYPES.PropertyDefinition) {
    return 'method';
  }

  if (member.kind === 'get') {
    return 'getter';
  }

  return member.kind === 'set' ? 'setter' : 'method';
}

/** The member's `#name`, its static name, or else the function's own name. */
function memberNameWords(member: Member, node: FunctionNode): string[] {
  if (
    !member.computed &&
    member.key.type === AST_NODE_TYPES.PrivateIdentifier
  ) {
    return [`#${member.key.name}`];
  }

  const name = staticPropertyName(member) ?? node.id?.name;

  return name === undefined ? [] : [`'${name}'`];
}

function isPrivate(member: Member): boolean {
  return (
    !member.computed && member.key.type === AST_NODE_TYPES.PrivateIdentifier
  );
}

function staticPropertyName({ key, computed }: Member): string | undefined {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a member key can be any expression; every kind but these three has no static name, and listing them all would bury the three
  switch (key.type) {
    case AST_NODE_TYPES.Identifier: {
      return computed ? undefined : key.name;
    }

    case AST_NODE_TYPES.Literal: {
      return String(key.value);
    }

    case AST_NODE_TYPES.TemplateLiteral: {
      return key.expressions.length === 0
        ? (key.quasis[0]?.value.cooked ?? undefined)
        : undefined;
    }

    default: {
      return undefined;
    }
  }
}
