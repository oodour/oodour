# @oodour/max-class-lines

📝 Report a class with more lines than allowed, not counting blank lines and comments.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule counts the lines of each class declaration and class expression, from the line of `class` to the closing
brace. A line with any code on it counts, and a token that spans lines, such as a template literal, counts on each of
them. By default it leaves out blank lines and lines that hold only a comment. It reports a class with more lines than
`max`. Lines that a base class or a mixin from another module brings in are not counted, since they are not in the
class's own text.

A long class is a Large Class. It usually holds several groups of fields and methods that serve different jobs, and
each change to one job means reading past the others. Cure: Extract Class for each group.

### Examples

A class above the default of 110 lines is too long to show here, so these examples lower the limit to 12 with a
configuration comment.

#### Incorrect

```ts
/* eslint @oodour/max-class-lines: ["error", { "max": 12 }] */
class Subscription {
  constructor(
    private readonly plan: Plan,
    private readonly card: PaymentCard,
    private readonly startedAt: Date,
  ) {}

  monthlyPrice(): number {
    return this.plan.price * (1 - this.plan.discountRate);
  }

  renewsOn(): Date {
    return addMonths(this.startedAt, this.plan.termMonths);
  }

  cardExpiresBeforeRenewal(): boolean {
    return this.card.expiresOn < this.renewsOn();
  }

  maskedCardNumber(): string {
    return `**** **** **** ${this.card.lastFour}`;
  }
}
```

#### Correct

```ts
/* eslint @oodour/max-class-lines: ["error", { "max": 12 }] */
class Subscription {
  constructor(
    private readonly plan: Plan,
    private readonly card: PaymentCard,
  ) {}

  monthlyPrice(): number {
    return this.plan.monthlyPrice();
  }

  cardExpiresBeforeRenewal(): boolean {
    return this.card.expiresBefore(this.plan.renewsOn());
  }
}

class PaymentCard {
  constructor(
    readonly lastFour: string,
    readonly expiresOn: Date,
  ) {}

  expiresBefore(date: Date): boolean {
    return this.expiresOn < date;
  }

  masked(): string {
    return `**** **** **** ${this.lastFour}`;
  }
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name             | Type    | Default |
| :--------------- | :------ | :------ |
| `max`            | Integer | `110`   |
| `skipBlankLines` | Boolean | `true`  |
| `skipComments`   | Boolean | `true`  |

<!-- end auto-generated rule options list -->

`max` is the most lines a class may have. `skipBlankLines` and `skipComments` leave out blank lines and comment-only
lines; set either to `false` to count them. The options work as in ESLint's `max-lines` rule, and the strict
presets keep the defaults.

## Test files

The presets also run this rule on test files.

## When not to use it

A class generated from a schema or an interface definition, or one that only lists many simple fields, can be long
without mixing jobs. Leave generated files out of the rule with a config object after the preset:

```ts
{ files: ['src/generated/**'], rules: { '@oodour/max-class-lines': 'off' } },
```
