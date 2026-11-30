import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AST_NODE_TYPES as T,
  simpleTraverse,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { childrenOf } from './children.ts';
import { parseSource } from './source.ts';

/** The text of each child of each node of the given type in `text`, in source order. */
function childTexts(text: string, type: T): string[][] {
  const source = parseSource(text, 'file.ts');

  assert.ok(!('parseError' in source));

  const found: TSESTree.Node[] = [];

  simpleTraverse(source.ast, {
    enter(node) {
      if (node.type === type) {
        found.push(node);
      }
    },
  });

  return found.map((node) =>
    childrenOf(node, source).map((child) => text.slice(...child.range)),
  );
}

describe('childrenOf', () => {
  it('leaves out an absent child and the holes of a sparse array pattern', () => {
    const text = 'let [, a] = b; let c;';

    assert.deepEqual(
      [
        childTexts(text, T.VariableDeclarator),
        childTexts(text, T.ArrayPattern),
      ],
      [[['[, a]', 'b'], ['c']], [['a']]],
    );
  });
});
