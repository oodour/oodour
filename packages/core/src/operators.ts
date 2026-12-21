const logicalAssignmentOperators: ReadonlySet<string> = new Set([
  '&&=',
  '||=',
  '??=',
]);

/** An assignment that writes only on one outcome of its target's own value, so it branches. */
export const isLogicalAssignment = (operator: string): boolean =>
  logicalAssignmentOperators.has(operator);
