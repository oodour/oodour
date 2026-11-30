# @oodour/manual-dispatch

📝 Report an if chain that picks what to do by testing which class an object is.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule looks at each chain of an `if` and the `else if` branches after it. It reports the chain, on its first `if`,
when two or more of its tests check the same subject with `instanceof`, the subject compared by its source text. A test
against a class whose name ends in `Error`, or against a built-in class such as `Date`, `Map` or `Array`, does not
count, because narrowing a caught error by its class, or telling built-in values apart at a boundary, is not a choice among the
program's own classes.

Asking an object which class it is before deciding what to do is Manual Dispatch. Every new class means another branch
here, and the knowledge of what each class does sits outside it. Cure: define the duck type, one message that every one
of these classes answers, so the code sends it without asking.

### Examples

#### Incorrect

```ts
function authorize(payment: Payment, amount: number): Authorization {
  if (payment instanceof CardPayment) {
    return cardGateway.authorize(payment.cardToken, amount);
  } else if (payment instanceof InvoicePayment) {
    return creditCheck.approve(payment.customerId, amount);
  } else {
    return Authorization.declined('Unknown payment method');
  }
}
```

#### Correct

```ts
interface PaymentMethod {
  authorize(amount: number): Authorization;
}

class CardPayment implements PaymentMethod {
  constructor(
    private readonly cardToken: string,
    private readonly gateway: CardGateway,
  ) {}

  authorize(amount: number): Authorization {
    return this.gateway.authorize(this.cardToken, amount);
  }
}

class InvoicePayment implements PaymentMethod {
  constructor(
    private readonly customerId: string,
    private readonly creditCheck: CreditCheck,
  ) {}

  authorize(amount: number): Authorization {
    return this.creditCheck.approve(this.customerId, amount);
  }
}

function authorize(payment: PaymentMethod, amount: number): Authorization {
  return payment.authorize(amount);
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

Code at the edge of a program that tells apart classes it does not own, such as the node types of a parser library,
cannot add a message to them. There a chain of `instanceof` tests may be the clearest form; turn the rule off for it
with a comment that says why.
