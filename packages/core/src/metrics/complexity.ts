import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { defineMetric } from '../metric.ts';

const logicalAssignment = new Set(['&&=', '||=', '??=']);

/** Cyclomatic complexity as ESLint's `complexity` rule counts it (the classic variant), held there by a differential test. */
export const complexity = defineMetric({
  name: 'complexity',
  needs: 'syntax',
  units: ['function', 'field-initializer', 'static-block'],
  open: () => ({ paths: 1 }),
  enter: (node, state) => {
    state.paths += pathsAdded(node);
  },
  close: ({ paths }) => paths,
});

/** The node types that always add one path. */
const alwaysBranching = new Set<string>([
  AST_NODE_TYPES.CatchClause,
  AST_NODE_TYPES.ConditionalExpression,
  AST_NODE_TYPES.LogicalExpression,
  AST_NODE_TYPES.ForStatement,
  AST_NODE_TYPES.ForInStatement,
  AST_NODE_TYPES.ForOfStatement,
  AST_NODE_TYPES.IfStatement,
  AST_NODE_TYPES.WhileStatement,
  AST_NODE_TYPES.DoWhileStatement,
  AST_NODE_TYPES.AssignmentPattern,
]);

function pathsAdded(node: TSESTree.Node): number {
  if (alwaysBranching.has(node.type)) {
    return 1;
  }

  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- a count over AST_NODE_TYPES where every other node type adds no path; listing them all would bury the few that do
  switch (node.type) {
    case AST_NODE_TYPES.SwitchCase: {
      return node.test === null ? 0 : 1;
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
