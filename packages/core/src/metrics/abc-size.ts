import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { defineMetric } from '../metric.ts';
import type { Position } from '../units.ts';

/** The three counts of one function. The size is their vector length, `Math.hypot(a, b, c)`. */
export interface AbcCounts {
  readonly assignments: number;
  readonly sends: number;
  readonly conditions: number;
}

const comparisons = new Set(['==', '===', '!=', '!==', '<', '>', '<=', '>=']);
const logicalAssignment = new Set(['&&=', '||=', '??=']);
const tested = new Set<string>([
  AST_NODE_TYPES.IfStatement,
  AST_NODE_TYPES.ConditionalExpression,
  AST_NODE_TYPES.WhileStatement,
  AST_NODE_TYPES.DoWhileStatement,
  AST_NODE_TYPES.ForStatement,
]);
const branching = new Set<string>([
  AST_NODE_TYPES.IfStatement,
  AST_NODE_TYPES.ConditionalExpression,
]);

/**
 * ABC size: assignments, sends (calls and `new`) and conditions, per function; a nested function's counts are its own.
 * Conditions are comparisons, the tests of branches and loops that are not comparisons, and `else` branches, plus the
 * constructs RuboCop's Metrics/AbcSize also counts as conditions, counted as it does. A node that is two kinds of condition (`p && q` as an `if` test) counts twice.
 */
export const abcSize = defineMetric({
  name: 'abc-size',
  needs: 'syntax',
  units: ['function'],
  open: () => ({ assignments: 0, sends: 0, conditions: 0 }),
  // eslint-disable-next-line @oodour/max-params -- `counts` is the mutable tally this hook adds to, not an options object; the three parameters are fixed by defineMetric for every metric
  enter: (node, counts, at) => {
    counts.assignments += isAssignment(node) ? 1 : 0;
    counts.sends +=
      node.type === AST_NODE_TYPES.CallExpression ||
      node.type === AST_NODE_TYPES.NewExpression
        ? 1
        : 0;
    counts.conditions += conditionsOf(node, at);
  },
  close: (counts): AbcCounts => counts,
});

function isAssignment(node: TSESTree.Node): boolean {
  switch (node.type) {
    case AST_NODE_TYPES.VariableDeclarator: {
      return node.init !== null;
    }

    case AST_NODE_TYPES.AssignmentExpression:
    case AST_NODE_TYPES.UpdateExpression: {
      return true;
    }

    default: {
      return false;
    }
  }
}

/** A comparison, or a bare test of an `if`, `?:` or loop, counts once. */
function conditionsOf(node: TSESTree.Node, at: Position): number {
  const tests = isComparison(node) || isTestPosition(at);

  return (tests ? 1 : 0) + (isElse(node, at) ? 1 : 0) + conditionsOfType(node);
}

function isTestPosition({ parent, key }: Position): boolean {
  return key === 'test' && parent !== undefined && tested.has(parent.type);
}

/** The `else` of an `if` or `?:`; an `else if` counts as the `if` it is. */
function isElse(node: TSESTree.Node, { parent, key }: Position): boolean {
  return (
    key === 'alternate' &&
    parent !== undefined &&
    branching.has(parent.type) &&
    node.type !== AST_NODE_TYPES.IfStatement
  );
}

function isComparison(node: TSESTree.Node): boolean {
  return (
    node.type === AST_NODE_TYPES.BinaryExpression &&
    comparisons.has(node.operator)
  );
}

function conditionsOfType(node: TSESTree.Node): number {
  switch (node.type) {
    case AST_NODE_TYPES.SwitchCase:
    case AST_NODE_TYPES.LogicalExpression:
    case AST_NODE_TYPES.ForInStatement:
    case AST_NODE_TYPES.ForOfStatement:
    case AST_NODE_TYPES.CatchClause: {
      return 1;
    }

    case AST_NODE_TYPES.AssignmentExpression: {
      return logicalAssignment.has(node.operator) ? 1 : 0;
    }

    case AST_NODE_TYPES.MemberExpression:
    case AST_NODE_TYPES.CallExpression: {
      return node.optional ? 1 : 0;
    }

    default: {
      return 0;
    }
  }
}
