import {
  AST_NODE_TYPES as T,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { isFunction } from '../functions.ts';
import { defineMetric } from '../metric.ts';

/** A message sent only after asking whether the collaborator has it. */
export interface MessageProbe {
  /** The call that sends the probed message. */
  readonly node: TSESTree.CallExpression;
  /** The source text of the callee the code asked about, as `x.render` or `enter`. */
  readonly subject: string;
}

/**
 * The calls of a file that the code makes only after asking whether the callee is there: an optional call
 * (`x.render?.()`), or a call in the branch a guard opens when it finds the same callee present (`typeof x.render ===
 * 'function'`, `'render' in x`, `x.render`, `x.render !== undefined`, `x.render != null`). A guard reaches the `if`
 * branch, the ternary's first branch and the right side of `&&`, not into a function nested there. A call inside a
 * function that returns a type predicate does not count: that function parses a value of unknown shape.
 */
export const messageProbe = defineMetric({
  name: 'message-probe',
  needs: 'syntax',
  units: ['file'],
  open: (): MessageProbe[] => [],
  enter(node, probes, _at, { text }) {
    if (node.type === T.CallExpression && isCallee(node.callee)) {
      probes.push(...probeOf(node, node.callee, text));
    }
  },
  close: (probes): readonly MessageProbe[] | undefined =>
    probes.length === 0 ? undefined : probes,
});

type Callee = TSESTree.Identifier | TSESTree.MemberExpression;

function isCallee(callee: TSESTree.Node): callee is Callee {
  return (
    callee.type === T.Identifier ||
    (callee.type === T.MemberExpression && !callee.optional)
  );
}

/** The call as a probed send, or nothing when the code sends it without asking. */
function probeOf(
  call: TSESTree.CallExpression,
  callee: Callee,
  text: string,
): MessageProbe[] {
  const textOf = (part: TSESTree.Node): string =>
    text.slice(...part.range).replaceAll(/\s/gu, '');
  const subject = textOf(callee);
  const asked = call.optional || isGuarded(call, subject, textOf);

  return asked && !inTypePredicate(call) ? [{ node: call, subject }] : [];
}

/** Whether a guard on the path up to the nearest function asks whether `subject` is there. */
function isGuarded(
  call: TSESTree.Node,
  subject: string,
  textOf: (part: TSESTree.Node) => string,
): boolean {
  return stepsUp(call).some(({ parent, child }) =>
    guardOver(parent, child).some((test) =>
      probed(test, textOf).includes(subject),
    ),
  );
}

/** Each parent and child pair from the call up to the nearest function. */
function stepsUp(
  call: TSESTree.Node,
): { readonly parent: TSESTree.Node; readonly child: TSESTree.Node }[] {
  const steps = [];

  for (
    let child = call, parent = parentOf(call);
    parent !== undefined && !isFunction(child);
    child = parent, parent = parentOf(parent)
  ) {
    steps.push({ parent, child });
  }

  return steps;
}

/** The test that guards `child` when `parent` runs it only on that test passing; none for any other parent. */
function guardOver(
  parent: TSESTree.Node,
  child: TSESTree.Node,
): TSESTree.Node[] {
  const test = branchGuard(parent, child) ?? andGuard(parent, child);

  return test === undefined ? [] : [test];
}

/** The test of an `if` or a ternary whose first branch is `child`. */
function branchGuard(
  parent: TSESTree.Node,
  child: TSESTree.Node,
): TSESTree.Node | undefined {
  return (parent.type === T.IfStatement ||
    parent.type === T.ConditionalExpression) &&
    parent.consequent === child
    ? parent.test
    : undefined;
}

/** The left side of an `&&` whose right side is `child`. */
function andGuard(
  parent: TSESTree.Node,
  child: TSESTree.Node,
): TSESTree.Node | undefined {
  return parent.type === T.LogicalExpression &&
    parent.operator === '&&' &&
    parent.right === child
    ? parent.left
    : undefined;
}

/** The callee texts a test asks about, through every condition joined by `&&`. */
function probed(
  test: TSESTree.Node,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  return test.type === T.LogicalExpression && test.operator === '&&'
    ? [...probed(test.left, textOf), ...probed(test.right, textOf)]
    : asked(test, textOf);
}

// Stryker disable next-line ArrayDeclaration: a subject is source text without spaces, so no made-up entry matches one
const none: readonly string[] = [];

/** The callee texts one condition asks about. */
function asked(
  test: TSESTree.Node,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  if (test.type === T.BinaryExpression) {
    return compared(test, textOf);
  }

  return test.type === T.Identifier || test.type === T.MemberExpression
    ? [textOf(test)]
    : none;
}

/** The callee texts a comparison asks about. */
function compared(
  test: TSESTree.BinaryExpression,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  return [
    ...memberIn(test, textOf),
    ...typeofFunction(test.left, test.right, test.operator, textOf),
    ...typeofFunction(test.right, test.left, test.operator, textOf),
    ...presentComparison(test, textOf),
  ];
}

/** `'m' in x`, read as asking about `x.m`. */
function memberIn(
  test: TSESTree.BinaryExpression,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  return test.operator === 'in' &&
    test.left.type === T.Literal &&
    typeof test.left.value === 'string'
    ? [`${textOf(test.right)}.${test.left.value}`]
    : none;
}

/** `typeof x.m === 'function'`, read from either side. */
function typeofFunction(
  probe: TSESTree.Node,
  kind: TSESTree.Node,
  operator: string,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  return isEquality(operator) &&
    kind.type === T.Literal &&
    kind.value === 'function'
    ? typeofArgument(probe, textOf)
    : none;
}

const isEquality = (operator: string): boolean =>
  operator === '===' || operator === '==';

/** The text `typeof` asks about. */
function typeofArgument(
  probe: TSESTree.Node,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  return probe.type === T.UnaryExpression && probe.operator === 'typeof'
    ? [textOf(probe.argument)]
    : none;
}

/** `x.m !== undefined` and `x.m != null`. */
function presentComparison(
  test: TSESTree.BinaryExpression,
  textOf: (part: TSESTree.Node) => string,
): readonly string[] {
  const isAbsent = absentFor.get(test.operator) ?? isNever;

  return isAbsent(test.right) ? [textOf(test.left)] : none;
}

const isNever = (): boolean => false;

const isUndefined = (node: TSESTree.Node): boolean =>
  node.type === T.Identifier && node.name === 'undefined';

const isNull = (node: TSESTree.Node): boolean =>
  node.type === T.Literal && node.value === null;

/** For each inequality, which right-hand sides mean the left one is present. */
const absentFor: ReadonlyMap<string, (node: TSESTree.Node) => boolean> =
  new Map([
    ['!==', isUndefined],
    ['!=', (node: TSESTree.Node) => isUndefined(node) || isNull(node)],
  ]);

/** The node's parent; ESLint gives the root a parent of `null` where the parser leaves it out. */
function parentOf(node: TSESTree.Node): TSESTree.Node | undefined {
  return node.parent ?? undefined;
}

/** Whether the nearest function around `node` returns a type predicate. */
function inTypePredicate(node: TSESTree.Node): boolean {
  for (let at = parentOf(node); at !== undefined; at = parentOf(at)) {
    if (isFunction(at)) {
      return at.returnType?.typeAnnotation.type === T.TSTypePredicate;
    }
  }

  return false;
}
