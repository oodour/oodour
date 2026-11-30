# @oodour/module-let

📝 Report a let in the body of a module.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a `let` statement placed directly in the body of a module or script. A `let` inside a function, a
block or a class is left alone, and so is a `const`, even one that holds a mutable object. An `export let` is reported
too.

A module-level variable that any function in the module may reassign is Mutable Data. Every reader depends on who wrote
it last, and the order in which functions run becomes part of the design. Cure: Encapsulate Variable, so the state is
read and written in one place. A further step this plugin suggests: move that state into an object and hand the object
to the code that needs it.

### Examples

#### Incorrect

```ts
let nextInvoiceNumber = 1000;

export function issueInvoice(order: Order): Invoice {
  const invoice = new Invoice(nextInvoiceNumber, order);
  nextInvoiceNumber += 1;
  return invoice;
}
```

#### Correct

```ts
export class InvoiceNumbers {
  constructor(private next: number) {}

  take(): number {
    const number = this.next;
    this.next += 1;
    return number;
  }
}

export function issueInvoice(order: Order, numbers: InvoiceNumbers): Invoice {
  return new Invoice(numbers.take(), order);
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A script that runs once from top to bottom, such as a build or migration script, may keep a counter at the top level
without the order of calls ever being in doubt. The report there is not worth acting on.
