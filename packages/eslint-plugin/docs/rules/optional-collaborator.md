# @oodour/optional-collaborator

📝 Report optional chaining on a field of `this`.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports an optional member access whose object is a field of `this`, such as `this.logger?.info(...)` or
`this.#cache?.size`. Optional chaining on a parameter, a local variable or `this` itself is left alone.

Asking whether a collaborator is there before talking to it is a form of Conditional Complexity. The same check tends
to repeat in every method that uses the field, and each copy is one more path to test. Cure: Introduce Special Case, a
Null Object set when this object is built, which answers the same messages and does nothing, so the code just sends the
message.

### Examples

#### Incorrect

```ts
class CheckoutService {
  constructor(private readonly logger?: Logger) {}

  checkout(cart: Cart): Order {
    const order = cart.toOrder();
    this.logger?.info(`Order ${order.number} placed`);
    return order;
  }
}
```

#### Correct

```ts
const silentLogger: Logger = {
  info() {},
};

class CheckoutService {
  constructor(private readonly logger: Logger = silentLogger) {}

  checkout(cart: Cart): Order {
    const order = cart.toOrder();
    this.logger.info(`Order ${order.number} placed`);
    return order;
  }
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A field that is empty for part of the object's life on purpose, such as a connection opened later, cannot take a Null
Object without hiding a real state. There the cure is a different design, such as an object that exists only once the
connection is open, and a Null Object would be wrong.
