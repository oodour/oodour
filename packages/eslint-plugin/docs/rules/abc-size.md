# @oodour/abc-size

📝 Report a function whose ABC size is above the limit.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule scores each function, arrow function and method by three counts:

- **Assignments**: a variable declared with a value, an assignment (`=`, `+=` and the rest), and `++` or `--`.
- **Sends**: each call and each `new`.
- **Conditions**: each comparison; each test of an `if`, `?:`, `while`, `do` or `for` that is not itself a comparison;
  each `else` branch that is not an `else if`, and the `:` branch of each `?:`; each `case` and `default`; each `&&`, `||` and `??`; each `for...in` and `for...of`; each
  `catch`; each `&&=`, `||=` and `??=`; and each `?.`.

The ABC size is the length of that vector: square each of the three counts, add them, and take the root. The rule reports a function
whose size is above `max`. A function nested inside another is scored on its own, and its counts do not add to the
outer one.

A high score points at a Long Function, one with more temporaries, steps and choices than a reader can keep in mind at
once. The
message shows the three counts so you can see which one drives the score. Cures: Extract Function for each step,
Replace Temp with Query or Inline Variable for the temporaries, Decompose Conditional for a complex test, and Replace
Conditional with Polymorphism for choices made by type.

### Examples

#### Incorrect

```ts
function invoiceSummary(order: Order): InvoiceSummary {
  let subtotal = 0;
  let discount = 0;
  for (const line of order.lines) {
    subtotal += line.unitPrice * line.quantity;
    if (line.quantity >= 10) {
      discount += line.unitPrice * line.quantity * 0.05;
    }
  }
  const net = subtotal - discount;
  const shipping = net > 100 ? 0 : 7.5;
  const taxRate = order.customer.country === 'DK' ? 0.25 : 0;
  const tax = net * taxRate;
  const total = net + shipping + tax;
  const dueDate = new Date(order.placedAt);
  dueDate.setDate(dueDate.getDate() + (order.customer.isBusiness ? 30 : 14));
  return {
    subtotal: roundToCents(subtotal),
    discount: roundToCents(discount),
    tax: roundToCents(tax),
    total: roundToCents(total),
    dueDate: dueDate.toISOString(),
  };
}
```

#### Correct

```ts
function invoiceSummary(order: Order): InvoiceSummary {
  const subtotal = subtotalOf(order.lines);
  const net = subtotal - bulkDiscountOf(order.lines);
  const tax = net * taxRateFor(order.customer);
  return {
    subtotal: roundToCents(subtotal),
    discount: roundToCents(subtotal - net),
    tax: roundToCents(tax),
    total: roundToCents(net + shippingFor(net) + tax),
    dueDate: dueDateFor(order).toISOString(),
  };
}

function subtotalOf(lines: readonly OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

function bulkDiscountOf(lines: readonly OrderLine[]): number {
  return lines
    .filter((line) => line.quantity >= 10)
    .reduce((sum, line) => sum + line.unitPrice * line.quantity * 0.05, 0);
}

function shippingFor(net: number): number {
  return net > 100 ? 0 : 7.5;
}

function taxRateFor(customer: Customer): number {
  return customer.country === 'DK' ? 0.25 : 0;
}

function dueDateFor(order: Order): Date {
  const dueDate = new Date(order.placedAt);
  dueDate.setDate(dueDate.getDate() + (order.customer.isBusiness ? 30 : 14));
  return dueDate;
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name  | Type   | Default |
| :---- | :----- | :------ |
| `max` | Number | `15`    |

<!-- end auto-generated rule options list -->

`max` is the highest ABC size a function may have. The strict presets set it to `10`.

## Test files

The presets also run this rule on test files.

## When not to use it

A function that maps many fields one to one, such as a serializer or a long object literal of calls, can score high
while staying easy to read. Raise `max` for such a file, or turn the rule off on that function with a comment that says
why.
