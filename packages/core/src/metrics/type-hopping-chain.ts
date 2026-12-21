import {
  AST_NODE_TYPES as T,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { defineMetric } from '../metric.ts';
import { type ExistingTypes, typeAt } from '../source.ts';
import {
  withoutTypeAssertions,
  withTypeAssertions,
} from '../without-type-assertions.ts';

/** A chain of member accesses and the number of distinct types it steps through. */
export interface TypeHoppingChain {
  readonly node: TSESTree.MemberExpression;
  readonly count: number;
}

/**
 * The chains in each file that step through two or more distinct types: the Law of Demeter by types rather than dots,
 * so a fluent pipeline on one array type has nothing to report, while a walk from an order through its customer to an
 * address does. Needs the program's types, so only a typed source takes it.
 */
export const typeHoppingChain = defineMetric({
  name: 'type-hopping-chain',
  needs: 'types',
  units: ['file'],
  open: (): TypeHoppingChain[] => [],
  enter(node, chains, _at, { types }) {
    if (node.type !== T.MemberExpression || !isOutermost(node)) {
      return;
    }

    const count = new Set(
      receiversOf(node).map((receiver) => typeName(receiver, types)),
    ).size;

    if (count > 1) {
      chains.push({ node, count });
    }
  },
  close: (chains): readonly TypeHoppingChain[] | undefined =>
    chains.length > 0 ? chains : undefined,
});

function typeName(receiver: TSESTree.Node, types: ExistingTypes): string {
  const { checker, type } = typeAt(types, receiver);

  return checker.typeToString(checker.getApparentType(type));
}

/** True unless the access continues the chain: as the object of a member access, or as a called method that does. */
function isOutermost(node: TSESTree.MemberExpression): boolean {
  const asserted = withTypeAssertions(node);
  const { parent } = asserted;

  if (parent?.type === T.MemberExpression && parent.object === asserted) {
    return false;
  }

  if (parent?.type !== T.CallExpression || parent.callee !== asserted) {
    return true;
  }

  const call = withTypeAssertions(parent);

  return !(
    call.parent?.type === T.MemberExpression && call.parent.object === call
  );
}

/** The object of each member access along the chain, outermost first, leaving out `this`. */
function receiversOf(
  chain: TSESTree.MemberExpression,
): readonly TSESTree.Node[] {
  const receivers: TSESTree.Node[] = [];
  let current: TSESTree.Node = chain;

  while (
    current.type === T.MemberExpression ||
    current.type === T.CallExpression
  ) {
    const inner =
      current.type === T.MemberExpression ? current.object : current.callee;
    const bare = withoutTypeAssertions(inner);

    if (current.type === T.MemberExpression && bare.type !== T.ThisExpression) {
      receivers.push(inner);
    }

    current = bare;
  }

  return receivers;
}
