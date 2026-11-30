# @oodour/max-depth

📝 Report blocks nested deeper than allowed.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs ESLint's `max-depth` rule under a message that names the design problem and its cures. Each `if`,
`switch`, `try`, loop and `with` inside a function opens one more level of nesting; an `else if` stays on the level of
its `if`, and a nested function starts again from zero. The rule reports a block nested deeper than `max`.

Deep nesting is a sign of Conditional Complexity. To understand the innermost line, a reader keeps every condition
around it in mind. Cures: Replace Nested Conditional with Guard Clauses, so the special cases leave early, and Extract
Function for an inner block that does a job of its own.

### Examples

#### Incorrect

```ts
function remindOverdue(invoices: readonly Invoice[], today: Date): void {
  for (const invoice of invoices) {
    if (!invoice.paid) {
      if (invoice.dueDate < today) {
        invoice.customer.sendReminder(invoice);
      }
    }
  }
}
```

#### Correct

```ts
function remindOverdue(invoices: readonly Invoice[], today: Date): void {
  for (const invoice of invoices) {
    if (isOverdue(invoice, today)) {
      invoice.customer.sendReminder(invoice);
    }
  }
}

function isOverdue(invoice: Invoice, today: Date): boolean {
  return !invoice.paid && invoice.dueDate < today;
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name      | Type    | Default |
| :-------- | :------ | :------ |
| `max`     | Integer | `2`     |
| `maximum` | Integer |         |

<!-- end auto-generated rule options list -->

`max` is the deepest level a block may sit at; `maximum` is another name for it. The options are those of ESLint's
`max-depth` rule, and the strict presets keep the default.

## Test files

The presets also run this rule on test files.

## When not to use it

A loop over a grid or a matrix needs two loop levels before any logic starts. Where the third level is the one small
step the loops exist for, turn the rule off on that line with a comment that says why.
