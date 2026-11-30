# @oodour/complexity

📝 Report a function with more paths through it than allowed.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs ESLint's `complexity` rule under a message that names the design problem and its cures. It counts the
paths through each function: one for the function, and one more for each `if`, `?:`, loop, `case`, `catch`, `&&`,
`||`, `??`, logical assignment, `?.` and default parameter value. It reports a function with more paths than `max`.

Many paths point at Conditional Complexity. Every path is one more case a reader must follow and one more test to write.
Cures: Decompose Conditional to name each test, Replace Conditional with Polymorphism when the branches each do the work
of one kind, and Introduce Special Case when the same check for a missing value repeats. A factory that picks a class
per case is the one place such a choice belongs; keep it there, or turn it into a map from key to class.

### Examples

#### Incorrect

```ts
function shippingCost(order: Order): number {
  if (order.total >= 100) {
    return 0;
  }
  if (order.method === 'express') {
    return order.weightKg > 5 ? 25 : 15;
  }
  if (order.method === 'pickup') {
    return 0;
  }
  return order.weightKg > 5 ? 9 : 5;
}
```

#### Correct

```ts
const shippingMethods: Record<ShippingMethodName, ShippingMethod> = {
  standard: new WeightBandShipping(5, 9),
  express: new WeightBandShipping(15, 25),
  pickup: new FreeShipping(),
};

function shippingCost(order: Order): number {
  if (order.total >= 100) {
    return 0;
  }
  return shippingMethods[order.method].costFor(order.weightKg);
}

class WeightBandShipping implements ShippingMethod {
  constructor(
    private readonly light: number,
    private readonly heavy: number,
  ) {}

  costFor(weightKg: number): number {
    return weightKg > 5 ? this.heavy : this.light;
  }
}

class FreeShipping implements ShippingMethod {
  costFor(): number {
    return 0;
  }
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name      | Type    | Choices               | Default |
| :-------- | :------ | :-------------------- | :------ |
| `max`     | Integer |                       | `4`     |
| `maximum` | Integer |                       |         |
| `variant` |         | `classic`, `modified` |         |

<!-- end auto-generated rule options list -->

`max` is the most paths a function may have; `maximum` is another name for it. `variant: 'modified'` counts a whole
`switch` as one path instead of one per `case`. The options are those of ESLint's `complexity` rule, and the strict
presets keep the defaults.

## Test files

The presets also run this rule on test files.

## When not to use it

A function that validates input field by field, with one guard per field, has many paths that are each simple. When the
guards read as a flat list, the report there is not worth acting on.
