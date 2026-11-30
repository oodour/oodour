# @oodour/cognitive-complexity

📝 Report a function that is harder to follow than allowed, by its cognitive complexity.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs the `cognitive-complexity` rule of eslint-plugin-sonarjs under a message that names the design problem
and its cures. Cognitive complexity adds a point for each break in the straight flow of a function: an `if`, `else if`
or `else`, a `?:`, a `switch`, a loop, a `catch`, each run of the same logical operator (`a && b && c` is one run,
`a && b || c` two), and a jump to a label. An `if`, `?:`, `switch`, loop or `catch` adds one more point for each level
of nesting it sits in. The rule reports a function whose total is above the threshold.

It is in none of the four presets, because it needs eslint-plugin-sonarjs installed. Install that package and add the
`sonarjs` config, which turns this rule on:

```js
export default defineConfig(oodour.configs.recommended, oodour.configs.sonarjs);
```

Without eslint-plugin-sonarjs the rule still loads, and throws when a config turns it on.

A high score points at a Long Function whose logic is nested. To follow the innermost line, a reader has to hold every
enclosing condition in mind. Cures: Replace Nested Conditional with Guard Clauses, and Extract Function for each nested
block.

### Examples

#### Incorrect

```ts
function approveRefund(refund: Refund, order: Order): boolean {
  if (order.status === 'delivered') {
    if (refund.amount <= order.total) {
      for (const line of refund.lines) {
        if (!order.contains(line.sku)) {
          return false;
        }
      }
      return true;
    }
  }
  return false;
}
```

#### Correct

```ts
function approveRefund(refund: Refund, order: Order): boolean {
  if (order.status !== 'delivered' || refund.amount > order.total) {
    return false;
  }
  return refund.lines.every((line) => order.contains(line.sku));
}
```

## Options

<!-- begin auto-generated rule options list -->



<!-- end auto-generated rule options list -->

The first option is the highest cognitive complexity a function may have, `4` by default, which is far below the
default of eslint-plugin-sonarjs. The rule takes the same options as the eslint-plugin-sonarjs rule it runs, given as a
list rather than an object, which is why the table above is empty. The `sonarjs` config sets the default. To allow 6,
set the rule again after the config: `{ rules: { '@oodour/cognitive-complexity': ['error', 6] } }`.

## Test files

The `sonarjs` config runs this rule on test files too.

## When not to use it

A function written as a flat sequence of guard clauses can still score above a low threshold. When nothing in it is
nested, raise the threshold rather than split the guards apart.
