# @oodour/class-methods-use-this

📝 Report a class method that uses no state of its object.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs typescript-eslint's `class-methods-use-this` rule under a message of its own. It reports an instance
method, getter, setter or function-valued field that never uses `this` or `super`. Constructors and static members are
not checked. By default it also skips a method marked `override` and every member of a class that `implements` an
interface, since their shape is set elsewhere.

The rule needs typescript-eslint's parser for a file that holds a class, JavaScript files too. On a class in a file
another parser reads, it stops the run with an error that says so. A file without a class, such as `eslint.config.js`,
lints with any parser.

The upstream message suggests making such a method `static`, which leaves it on a class whose state it never touches.
This rule names the design problem instead. A method that uses none of its own object's data is a sign of Feature Envy,
because the behaviour belongs with the data it does use. Cure: Move Function to the object whose data it reads, or to a
plain module function when it is a pure calculation. Keep `static` for a method that builds an instance.

### Examples

#### Incorrect

```ts
class InvoicePrinter {
  constructor(private readonly invoice: Invoice) {}

  print(): string {
    return `${this.invoice.number}: ${this.formatAmount(this.invoice.total)}`;
  }

  formatAmount(amount: Money): string {
    return `${amount.currency} ${amount.value.toFixed(2)}`;
  }
}
```

#### Correct

```ts
class InvoicePrinter {
  constructor(private readonly invoice: Invoice) {}

  print(): string {
    return `${this.invoice.number}: ${this.invoice.total.format()}`;
  }
}

class Money {
  constructor(
    readonly currency: string,
    readonly value: number,
  ) {}

  format(): string {
    return `${this.currency} ${this.value.toFixed(2)}`;
  }
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name                                    | Description                                                                               | Type     | Default |
| :-------------------------------------- | :---------------------------------------------------------------------------------------- | :------- | :------ |
| `enforceForClassFields`                 | Enforces that functions used as instance field initializers utilize `this`.               | Boolean  |         |
| `exceptMethods`                         | Allows specified method names to be ignored with this rule.                               | String[] |         |
| `ignoreClassesThatImplementAnInterface` | Whether to ignore class members that are defined within a class that `implements` a type. |          | `true`  |
| `ignoreOverrideMethods`                 | Whether to ignore members marked with the `override` modifier.                            | Boolean  | `true`  |

<!-- end auto-generated rule options list -->

The options are those of typescript-eslint's `class-methods-use-this` rule. `exceptMethods` lists method names to skip.
`enforceForClassFields` checks a field that holds a function, and is on unless you set it to `false`.
`ignoreOverrideMethods` and `ignoreClassesThatImplementAnInterface` default to `true` here, where upstream they default
to `false`; `ignoreClassesThatImplementAnInterface: 'public-fields'` skips only the public members of such a class. The
strict presets keep the defaults.

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A class that groups callbacks a framework calls by name, such as lifecycle hooks or route handlers, may hold methods
that need no state. Add their names to `exceptMethods`.
