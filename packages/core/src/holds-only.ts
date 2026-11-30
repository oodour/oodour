import type { Variable } from '@typescript-eslint/scope-manager';
import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { withoutTypeAssertions } from './without-type-assertions.ts';

/**
 * One value a variable is given. `expressions` are those that hold it, as `this.c` and `make()` both do in
 * `a = this.c = make()`, without the type assertions that change only their static type. `part` is set when a
 * destructuring pattern takes the variable's value out of them, so the variable holds a field or an element of theirs.
 */
export interface HeldValue {
  readonly expressions: readonly TSESTree.Expression[];
  readonly part: boolean;
}

/**
 * Whether the variable is given at least one value and every value passes the test. The values are those its
 * declarations, plain `=` assignments and logical assignments (`||=`, `&&=`, `??=`) give it. A variable whose value
 * comes from outside the function, as a parameter or a loop variable does, or that is written any other way, holds
 * values the source does not show, so it fails. It does not check which function declares the variable or gives it each
 * value; a caller that cares checks that itself.
 */
export function holdsOnly(
  variable: Pick<Variable, 'defs' | 'references'>,
  test: (value: HeldValue) => boolean,
): boolean {
  const declared = declaredValues(variable.defs);
  const assigned = assignedValues(variable.references);

  if (declared === undefined || assigned === undefined) {
    return false;
  }

  const values = [...declared, ...assigned];

  return values.length > 0 && values.every(test);
}

/** The values the declarations give, or `undefined` when one of them gives a value the source does not show. */
function declaredValues(defs: Variable['defs']): HeldValue[] | undefined {
  const values: HeldValue[] = [];

  for (const { node } of defs) {
    if (
      node.type !== AST_NODE_TYPES.VariableDeclarator ||
      isLoopVariable(node)
    ) {
      return undefined;
    }

    if (node.init) {
      values.push({
        expressions: sameValue(node.init),
        part: node.id.type !== AST_NODE_TYPES.Identifier,
      });
    }
  }

  return values;
}

/** The values the writes after the declaration give, or `undefined` when one is written any way other than assigned. */
function assignedValues(
  references: Variable['references'],
): HeldValue[] | undefined {
  const values: HeldValue[] = [];

  for (const reference of references) {
    if (reference.isWrite() && reference.init !== true) {
      const { parent } = reference.identifier;

      if (
        parent.type !== AST_NODE_TYPES.AssignmentExpression ||
        !givesItsValue(parent.operator)
      ) {
        return undefined;
      }

      values.push({ expressions: sameValue(parent.right), part: false });
    }
  }

  return values;
}

function isLoopVariable({ parent }: TSESTree.VariableDeclarator): boolean {
  return (
    parent.parent.type === AST_NODE_TYPES.ForOfStatement ||
    parent.parent.type === AST_NODE_TYPES.ForInStatement
  );
}

/** Whether the assignment leaves its target holding the right-hand value or the one it held. */
function givesItsValue(
  operator: TSESTree.AssignmentExpression['operator'],
): boolean {
  return (
    operator === '=' ||
    operator === '||=' ||
    operator === '&&=' ||
    operator === '??='
  );
}

/** The expressions that hold the value: an assignment's target holds it too, and a plain `=` also its right side. */
function sameValue(expression: TSESTree.Expression): TSESTree.Expression[] {
  const bare = withoutTypeAssertions(expression);

  if (bare.type !== AST_NODE_TYPES.AssignmentExpression) {
    return [bare];
  }

  return bare.operator === '='
    ? [bare.left, ...sameValue(bare.right)]
    : [bare.left];
}
