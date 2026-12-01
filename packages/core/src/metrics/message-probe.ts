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
    if (node.type !== T.CallExpression || !isCallee(node.callee)) {
      return;
    }

    const textOf = (part: TSESTree.Node): string =>
      text.slice(...part.range).replaceAll(/\s/gu, '');
    const subject = textOf(node.callee);

    if (
      (node.optional || isGuarded(node, subject, textOf)) &&
      !inTypePredicate(node)
    ) {
      probes.push({ node, subject });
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

/** Whether a guard on the path up to the nearest function asks whether `subject` is there. */
function isGuarded(
  call: TSESTree.Node,
  subject: string,
  textOf: (part: TSESTree.Node) => string,
): boolean {
  for (
    let child = call, parent = parentOf(call);
    parent !== undefined && !isFunction(child);
    child = parent, parent = parentOf(parent)
  ) {
    const test = guardOver(parent, child);

    if (test !== undefined && probed(test, textOf).includes(subject)) {
      return true;
    }
  }

  return false;
}

/** The test that guards `child` when `parent` runs it only on that test passing. */
function guardOver(
  parent: TSESTree.Node,
  child: TSESTree.Node,
): TSESTree.Node | undefined {
  if (
    (parent.type === T.IfStatement ||
      parent.type === T.ConditionalExpression) &&
    parent.consequent === child
  ) {
    return parent.test;
  }

  if (
    parent.type === T.LogicalExpression &&
    parent.operator === '&&' &&
    parent.right === child
  ) {
    return parent.left;
  }

  return undefined;
}

/** The callee texts a test asks about, through every condition joined by `&&`. */
function probed(
  test: TSESTree.Node,
  textOf: (part: TSESTree.Node) => string,
): string[] {
  if (test.type === T.LogicalExpression && test.operator === '&&') {
    return [...probed(test.left, textOf), ...probed(test.right, textOf)];
  }

  if (test.type === T.Identifier || test.type === T.MemberExpression) {
    return [textOf(test)];
  }

  return test.type === T.BinaryExpression ? compared(test, textOf) : [];
}

/** The callee texts a comparison asks about. */
function compared(
  test: TSESTree.BinaryExpression,
  textOf: (part: TSESTree.Node) => string,
): string[] {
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
): string[] {
  return test.operator === 'in' &&
    test.left.type === T.Literal &&
    typeof test.left.value === 'string'
    ? [`${textOf(test.right)}.${test.left.value}`]
    : [];
}

/** `typeof x.m === 'function'`, read from either side. */
function typeofFunction(
  probe: TSESTree.Node,
  kind: TSESTree.Node,
  operator: string,
  textOf: (part: TSESTree.Node) => string,
): string[] {
  return (operator === '===' || operator === '==') &&
    probe.type === T.UnaryExpression &&
    probe.operator === 'typeof' &&
    kind.type === T.Literal &&
    kind.value === 'function'
    ? [textOf(probe.argument)]
    : [];
}

/** `x.m !== undefined` and `x.m != null`. */
function presentComparison(
  test: TSESTree.BinaryExpression,
  textOf: (part: TSESTree.Node) => string,
): string[] {
  const nothing =
    test.operator === '!=='
      ? isUndefined(test.right)
      : test.operator === '!=' &&
        (isUndefined(test.right) || isNull(test.right));

  return nothing ? [textOf(test.left)] : [];
}

const isUndefined = (node: TSESTree.Node): boolean =>
  node.type === T.Identifier && node.name === 'undefined';

const isNull = (node: TSESTree.Node): boolean =>
  node.type === T.Literal && node.value === null;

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
