import {
  AST_NODE_TYPES as T,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { visitorKeys } from '@typescript-eslint/visitor-keys';
import { defineMetric } from '../metric.ts';

/** Flog's weighted counts of a function: assignments, branches and calls, each weighing more the deeper it sits. */
export interface FlogCounts {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

type FunctionNode =
  | TSESTree.ArrowFunctionExpression
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression;

/** A child and the depth it adds to the multiplier. */
type Part = readonly [TSESTree.Node | null | undefined, number];

/** What one node adds, before its multiplier, and where its children sit; no parts means every child at its depth. */
interface Event {
  readonly a?: number;
  readonly b?: number;
  readonly c?: number;
  readonly parts?: readonly Part[];
}

/**
 * The Flog score of each function: Flog's weighted ABC, where an event deeper in the function weighs more, translated
 * from Ruby to JavaScript and TypeScript. A callback passed to a call counts toward the function around it and has
 * nothing to report of its own.
 */
export const flogScore = defineMetric({
  name: 'flog-score',
  needs: 'syntax',
  units: ['function'],
  open: () => undefined,
  close: (_state, { node }): FlogCounts | undefined =>
    isCallback(node) ? undefined : score(node),
});

const isNode = (value: unknown): value is TSESTree.Node =>
  typeof value === 'object' && value !== null && 'type' in value;

function childrenOf(node: TSESTree.Node): TSESTree.Node[] {
  // Stryker disable next-line ArrayDeclaration: a key no node has yields no children, so a seeded fallback walks nothing
  return (visitorKeys[node.type] ?? []).flatMap((key) => {
    const value: unknown = Reflect.get(node, key);

    return [value].flat().filter(isNode);
  });
}

const isFunction = (node: TSESTree.Node): node is FunctionNode =>
  node.type === T.ArrowFunctionExpression ||
  node.type === T.FunctionDeclaration ||
  node.type === T.FunctionExpression;

/** A function passed straight to a call or `new`, which is scored into the function around it. */
function isCallback(
  node: TSESTree.Node,
): node is TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression {
  const { parent } = node;

  return (
    isFunction(node) &&
    (parent?.type === T.CallExpression || parent?.type === T.NewExpression) &&
    parent.arguments.some((argument) => argument === node)
  );
}

const typeOnly = new Set<string>([
  T.TSTypeAnnotation,
  T.TSTypeParameterDeclaration,
  T.TSTypeParameterInstantiation,
  T.TSTypeAliasDeclaration,
  T.TSInterfaceDeclaration,
]);

function isTypeOnly(node: TSESTree.Node): boolean {
  const { parent } = node;
  const asserted =
    parent?.type === T.TSAsExpression ||
    parent?.type === T.TSSatisfiesExpression ||
    parent?.type === T.TSTypeAssertion;

  return (
    typeOnly.has(node.type) || (asserted && parent.typeAnnotation === node)
  );
}

const sends = new Set(['call', 'apply', 'bind']);
const reflection = new Set([
  'defineProperty',
  'defineProperties',
  'setPrototypeOf',
]);

/** Weights by name: dynamic evaluation 5, dynamic dispatch 3, reflection and `reduce` 2, any other call 1. */
function callWeight({
  callee,
}: TSESTree.CallExpression | TSESTree.NewExpression): number {
  if (callee.type === T.Identifier) {
    return functionCallWeight(callee.name);
  }

  return callee.type === T.MemberExpression ? methodCallWeight(callee) : 1;
}

function functionCallWeight(name: string): number {
  if (name === 'eval' || name === 'Function') {
    return 5;
  }

  return name === 'Proxy' ? 2 : 1;
}

function methodCallWeight(callee: TSESTree.MemberExpression): number {
  const name = callee.computed ? undefined : callee.property.name;

  if (name === undefined || sends.has(name)) {
    return 3;
  }

  return name === 'reduce' || isReflection(callee.object, name) ? 2 : 1;
}

/** A call on `Reflect`, or one of `Object`'s methods that define properties or set a prototype. */
function isReflection(object: TSESTree.Expression, name: string): boolean {
  const owner = object.type === T.Identifier ? object.name : undefined;

  return owner === 'Reflect' || (owner === 'Object' && reflection.has(name));
}

/** A number literal other than 0 and -1, outside a `const` initializer. */
function isMagicNumber(node: TSESTree.Literal): boolean {
  const { parent } = node;

  if (typeof node.value !== 'number' || node.value === 0) {
    return false;
  }

  if (
    node.value === 1 &&
    parent.type === T.UnaryExpression &&
    parent.operator === '-'
  ) {
    return false;
  }

  // A literal right under a declarator is its initializer, since a declarator's name is never a literal.
  return !(
    parent.type === T.VariableDeclarator && parent.parent.kind === 'const'
  );
}

/** Compound assignments that branch; every other compound assignment is arithmetic or bitwise. */
const logicalAssignment = new Set(['||=', '&&=', '??=']);

function callEvent(
  node: TSESTree.CallExpression | TSESTree.NewExpression,
): Event {
  const { callee } = node;
  const receiver: readonly Part[] =
    callee.type === T.MemberExpression
      ? [
          [callee.object, callee.optional ? 0.3 : 0.2],
          [callee.property, 0.2],
        ]
      : [[callee, 0]];
  const callbacks = node.arguments.filter(isCallback);
  const parts = node.arguments.map(
    (argument): Part =>
      isCallback(argument) ? [argument.body, 0.1] : [argument, 0.2],
  );

  return {
    b: callbacks.length,
    c: callWeight(node),
    parts: [...receiver, ...parts],
  };
}

/** The Flog event of one node: its A, B and C weights and where its children sit. */
function eventOf(node: TSESTree.Node): Event {
  if (isFunction(node) || isTypeOnly(node)) {
    return { parts: [] };
  }

  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a dispatch over AST_NODE_TYPES whose default hands every other node type to branchEvent; listing them all would bury the few scored here
  switch (node.type) {
    case T.CallExpression:
    case T.NewExpression: {
      return callEvent(node);
    }
    case T.BlockStatement: {
      return blockEvent(node);
    }
    case T.AssignmentExpression: {
      return assignmentEvent(node);
    }
    case T.BinaryExpression: {
      return binaryEvent(node);
    }
    default: {
      return leafEvent(node);
    }
  }
}

/** A declaration or an update assigns, and a magic number costs a little; any other node may be a branch. */
function leafEvent(node: TSESTree.Node): Event {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a dispatch over AST_NODE_TYPES whose default hands every other node type to branchEvent; listing them all would bury the few scored here
  switch (node.type) {
    case T.VariableDeclarator: {
      return { a: node.init === null ? 0 : 1 };
    }
    case T.UpdateExpression: {
      return { a: 1 };
    }
    case T.Literal: {
      return { c: isMagicNumber(node) ? 0.25 : 0 };
    }
    default: {
      return branchEvent(node);
    }
  }
}

/** A block of two or more statements, other than a function's body, puts them one step deeper. */
function blockEvent(node: TSESTree.BlockStatement): Event {
  const deeper = node.body.length > 1 && !isFunction(node.parent) ? 0.1 : 0;

  return { parts: node.body.map((statement): Part => [statement, deeper]) };
}

/** A compound assignment other than a logical one is also an operation; a logical one branches. */
function assignmentEvent(node: TSESTree.AssignmentExpression): Event {
  if (node.operator !== '=' && !logicalAssignment.has(node.operator)) {
    return {
      a: 1,
      c: 1,
      parts: [
        [node.left, 0],
        [node.right, 0.2],
      ],
    };
  }

  return { a: 1, b: logicalAssignment.has(node.operator) ? 1 : 0 };
}

function binaryEvent(node: TSESTree.BinaryExpression): Event {
  return {
    c: 1,
    parts: [
      [node.left, 0.2],
      [node.right, 0.2],
    ],
  };
}

const branch = (
  level: readonly Part[0][],
  deeper: readonly Part[0][],
): Event => ({
  b: 1,
  parts: [
    ...level.map((child): Part => [child, 0]),
    ...deeper.map((child): Part => [child, 0.1]),
  ],
});

/** A branch counts B 1 and puts its bodies one step deeper; Flog's `else` of a `case` stays at the case's depth. */
function branchEvent(node: TSESTree.Node): Event {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a dispatch over AST_NODE_TYPES whose default hands every other node type to loopEvent; listing them all would bury the branches scored here
  switch (node.type) {
    case T.IfStatement:
    case T.ConditionalExpression: {
      return branch([node.test], [node.consequent, node.alternate]);
    }
    case T.LogicalExpression: {
      return branch([], [node.left, node.right]);
    }
    case T.SwitchStatement: {
      return branch([node.discriminant], node.cases);
    }
    case T.SwitchCase: {
      return node.test === null ? {} : branch([node.test], node.consequent);
    }
    default: {
      return loopEvent(node);
    }
  }
}

/** A loop, or a `catch`, counts B 1 and puts its body one step deeper. */
function loopEvent(node: TSESTree.Node): Event {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a dispatch over AST_NODE_TYPES where every other node type is no event; listing them all would bury the loops scored here
  switch (node.type) {
    case T.WhileStatement:
    case T.DoWhileStatement: {
      return branch([], [node.test, node.body]);
    }
    case T.ForStatement: {
      return branch([node.init], [node.test, node.update, node.body]);
    }
    case T.ForInStatement:
    case T.ForOfStatement: {
      return branch([node.left, node.right], [node.body]);
    }
    case T.CatchClause: {
      return branch([node.param], [node.body]);
    }
    default: {
      return {};
    }
  }
}

function score(fn: FunctionNode): FlogCounts {
  const tally = { a: 0, b: 0, c: 0 };
  const walk = (node: TSESTree.Node, multiplier: number): void => {
    const { a = 0, b = 0, c = 0, parts } = eventOf(node);
    tally.a += a * multiplier;
    tally.b += b * multiplier;
    tally.c += c * multiplier;

    for (const [child, deeper] of parts ??
      childrenOf(node).map((child): Part => [child, 0])) {
      if (isNode(child)) {
        walk(child, multiplier + deeper);
      }
    }
  };

  for (const child of childrenOf(fn)) {
    walk(child, 1);
  }

  return tally;
}
