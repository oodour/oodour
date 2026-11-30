# @oodour/flag-argument

📝 Report a parameter whose value the function branches on to pick which logic runs.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule looks at each plain parameter of a function, arrow function or method that the body tests to choose which
code runs: in the test of an `if`, `?:`, `while`, `do` or `for`, or as the value a `switch` chooses on, alone or inside
`===`, `!==`, `==`, `!=`, `!`, `&&` or `||`. It reports such a parameter when it can only hold a few constants, which it
learns from any one of these:

- its declared type is `boolean` or a union of literals, such as `'pdf' | 'csv'`; with type information, the checker's
  type counts too;
- its default value is a boolean or a string;
- a call in the same file, to a function or method of the same name, passes a boolean, string or number literal in
  its place.

It does not check a callback passed straight to a call or to `new`, since the callee decides its parameters; the
parameter of an assertion function (`asserts value`); or a factory whose every `return` creates an object with `new`,
since choosing a class is a factory's job.

A parameter that only picks a path is a Flag Argument. The caller has to know how the function works inside, and the
function does two jobs under one name. Cure: Remove Flag Argument, a named function for each value. When each value
stands for a kind of behaviour, pass in an object of that kind and send it a message instead.

### Examples

#### Incorrect

```ts
function exportOrders(orders: readonly Order[], asCsv: boolean): string {
  if (asCsv) {
    return orders.map((order) => `${order.number},${order.total}`).join('\n');
  }
  return JSON.stringify(orders);
}
```

```ts
function priceLabel(product: Product, audience = 'consumer'): string {
  return audience === 'business' ? `${product.netPrice} excl. VAT` : `${product.grossPrice} incl. VAT`;
}
```

#### Correct

```ts
function ordersAsCsv(orders: readonly Order[]): string {
  return orders.map((order) => `${order.number},${order.total}`).join('\n');
}

function ordersAsJson(orders: readonly Order[]): string {
  return JSON.stringify(orders);
}
```

```ts
function priceLabel(product: Product, pricing: Pricing): string {
  return pricing.label(product);
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A function that implements an interface you do not own, such as a framework callback that receives a boolean, cannot
drop the parameter. Turn the rule off on that line with a comment that names the interface.
