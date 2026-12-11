import type { TSESTree } from '@typescript-eslint/typescript-estree';
import { isFunction } from '../functions.ts';
import { defineMetric } from '../metric.ts';
import type { Source } from '../source.ts';
import { isTypeOnly } from '../type-only.ts';

/** A function's Halstead counts: the operators and operands it uses, and how many of them are distinct. */
export interface HalsteadCounts {
  readonly length: number;
  readonly vocabulary: number;
  /** `length` times the base-2 logarithm of `vocabulary`. */
  readonly volume: number;
}

type Range = TSESTree.Range;

interface Ranged {
  readonly range: Range;
}

/** A function, and what it leaves out of its counts: the functions nested in it and its type-only syntax. */
interface Counting {
  readonly node: TSESTree.Node;
  readonly skipped: Ranged[];
}

// A closing bracket belongs to its opening one, which is counted.
const closingBrackets = new Set([
  'Punctuator )',
  'Punctuator ]',
  'Punctuator }',
]);

/**
 * The Halstead volume of each function: its length (operators and operands used, as tokens) times the base-2 logarithm
 * of its vocabulary (distinct tokens, told apart by their type and text). A nested function and type-only syntax are
 * left out of the count.
 */
export const halsteadVolume = defineMetric({
  name: 'halstead-volume',
  needs: 'syntax',
  units: ['function'],
  reach: 'every',
  open: ({ node }): Counting => ({ node, skipped: [] }),
  enter(node, { node: own, skipped }) {
    // Stryker disable next-line UnaryOperator,MuirProteusJsNumericLiteral: isWithin only keeps the skip list short
    if (isLeftOut(node, own) && !isWithin(node, skipped.at(-1))) {
      skipped.push(node);
    }
  },
  close: ({ skipped }, { node }, source): HalsteadCounts =>
    countsOf(node.range, skipped, source),
});

/** A nested function, or syntax that exists only for the type checker. */
function isLeftOut(node: TSESTree.Node, own: TSESTree.Node): boolean {
  return (node !== own && isFunction(node)) || isTypeOnly(node);
}

// Stryker disable ConditionalExpression,EqualityOperator,MuirProteusJsNumericLiteral: the surviving mutants of these only change how many nodes inside a skipped one join the skip list, and such a node is skipped either way
function isWithin(node: Ranged, outer: Ranged | undefined): boolean {
  return (
    outer !== undefined &&
    node.range[0] >= outer.range[0] &&
    node.range[1] <= outer.range[1]
  );
}

// Stryker restore ConditionalExpression,EqualityOperator,MuirProteusJsNumericLiteral
function countsOf(
  range: Range,
  skip: readonly Ranged[],
  source: Source,
): HalsteadCounts {
  const tokens = tokensOf(source);
  // A token's type keeps an operand apart from an operator of the same text, such as a property named delete.
  const used = within(tokens, range)
    .filter(
      ({ range: [start, end] }) =>
        !skip.some(({ range: [from, to] }) => start >= from && end <= to),
    )
    .map((token) => `${token.type} ${token.value}`)
    .filter((token) => !closingBrackets.has(token));
  const length = used.length;
  const vocabulary = new Set(used).size;

  return { length, vocabulary, volume: length * Math.log2(vocabulary) };
}

function tokensOf({ ast, file }: Source): NonNullable<Source['ast']['tokens']> {
  if (ast.tokens === undefined) {
    throw new Error(
      `halstead-volume needs the tokens of ${file}, which its parse left out.`,
    );
  }

  return ast.tokens;
}

/**
 * The tokens inside `range`, which are in source order: one that starts inside the range of a function ends inside it
 * too, so the first that ends past it is past it.
 */
function within<TItem extends Ranged>(
  items: readonly TItem[],
  [start, end]: Range,
): TItem[] {
  const inside: TItem[] = [];

  for (
    let index = firstAtOrAfter(items, start);
    // Stryker disable next-line EqualityOperator: past the last item the index reads undefined, which ends the loop too
    index < items.length;
    index += 1
  ) {
    const item = items[index];

    if (item === undefined || item.range[1] > end) {
      break;
    }

    inside.push(item);
  }

  return inside;
}

/** The index of the first item that starts at `offset` or later; the items are in source order. */
function firstAtOrAfter(items: readonly Ranged[], offset: number): number {
  let low = 0;
  let high = items.length;

  while (low < high) {
    const middle = (low + high) >>> 1;

    if ((items[middle]?.range[0] ?? offset) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}
