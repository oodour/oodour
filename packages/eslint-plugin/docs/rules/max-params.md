# @oodour/max-params

📝 Report a function that depends on more values than allowed, counting the keys read from an untyped or inline-typed options object.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule counts the values each function, method and function declaration (`declare function` and overloads included)
depends on through its parameters, and reports a function with more than `max`:

- A plain parameter counts as one.
- An array pattern counts one for each element.
- A parameter with no type, or with an inline object type such as `{ id: string; total: number }`, counts one for each
  key its object pattern destructures, or for each distinct key the body reads from it when the body only reads keys
  from it. If the body passes it on whole, calls a method on it, reads a computed key, or assigns one of its keys, it
  counts as one.
- A parameter of a named type, such as an interface or a class, counts as one, whether the signature destructures it or
  the body reads its keys. A named type declares the shape once for every function that takes it, which is what
  Introduce Parameter Object produces; a factory that builds an object from such a spec is the healthy case.
- A `this` parameter does not count.

A function passed straight to a call or to `new` as a callback is not checked, because the callee decides its
parameters.

Many parameters are a Long Parameter List. Each call site has to supply every value in the right order, and values
that always travel together hide the object they describe. Moving the same values into an options object does not
shorten the list, which is why the rule counts the keys read from one. Cures: Introduce Parameter Object for values
that travel together, Preserve Whole Object when a caller already holds an object that carries them, and Remove Flag
Argument when one parameter only picks the behaviour. Once the values have a named type, what can still go wrong is
elsewhere: a function that computes with the object's parts, which [`feature-envy`](feature-envy.md) reports, and the
same values passed together through many signatures, which [`data-clumps`](data-clumps.md) reports.

### Examples

#### Incorrect

```ts
function createInvoice(
  customerId: string,
  issueDate: Date,
  dueDate: Date,
  currency: string,
  lines: readonly InvoiceLine[],
): Invoice {
  return new Invoice(customerId, { issueDate, dueDate }, currency, lines);
}
```

```ts
function createInvoice(options: {
  customerId: string;
  issueDate: Date;
  dueDate: Date;
  currency: string;
  lines: readonly InvoiceLine[];
}): Invoice {
  const terms = { issueDate: options.issueDate, dueDate: options.dueDate };
  return new Invoice(options.customerId, terms, options.currency, options.lines);
}
```

#### Correct

```ts
interface PaymentTerms {
  readonly issueDate: Date;
  readonly dueDate: Date;
  readonly currency: string;
}

function createInvoice(customer: Customer, terms: PaymentTerms, lines: readonly InvoiceLine[]): Invoice {
  return new Invoice(customer.id, terms, lines);
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name  | Type    | Default |
| :---- | :------ | :------ |
| `max` | Integer | `4`     |

<!-- end auto-generated rule options list -->

`max` is the most values a function may depend on. The strict presets set it to `3`.

## Test files

The presets also run this rule on test files.

## When not to use it

A function whose signature a framework or an interface you do not own fixes, such as a callback registered by name or a
method that implements a third-party contract, cannot shorten its list. Turn the rule off on that function with a
comment that names the contract.
