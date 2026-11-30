# @oodour/type-hopping-chain

📝 Report a chain that steps through more distinct types than allowed.

💼 This rule is enabled in the 🔐 `strict-type-checked` [config](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset).

💭 This rule requires [type information](https://typescript-eslint.io/linting/typed-linting).

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule follows each chain of property accesses and method calls, such as `order.customer.address.city`, and asks the
type checker for the type of each object the chain steps through: `order`, `order.customer` and
`order.customer.address`. A `this` at the start of the chain is not counted. It reports the chain when the number of
distinct types is above `maxInterfaces`. Counting types instead of dots means a fluent pipeline on one type, such as
`items.filter(...).map(...).slice(0, 5)` on an array, passes, while a walk through an order to its customer and on to
an address does not.

A chain that walks through several objects is the Message Chains smell, a breach of the Law of Demeter. The caller
depends on how each object in the chain is built, so a change to any of them breaks it. Cure: Hide Delegate, a method
on the nearest object, named for what the chain is after.

### Examples

#### Incorrect

```ts
interface Address {
  readonly city: string;
}

interface Customer {
  readonly address: Address;
}

interface Order {
  readonly customer: Customer;
}

function deliveryCity(order: Order): string {
  return order.customer.address.city;
}
```

#### Correct

```ts
class Customer {
  constructor(private readonly address: { readonly city: string }) {}

  deliveryCity(): string {
    return this.address.city;
  }
}

class Order {
  constructor(private readonly customer: Customer) {}

  deliveryCity(): string {
    return this.customer.deliveryCity();
  }
}

function deliveryCity(order: Order): string {
  return order.deliveryCity();
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name            | Type    | Default |
| :-------------- | :------ | :------ |
| `maxInterfaces` | Integer | `2`     |

<!-- end auto-generated rule options list -->

`maxInterfaces` is the most distinct types a chain may step through, at least `1`. Despite its name it counts every
type by the name the type checker gives it, not only interfaces. The strict-type-checked preset keeps
the default of `2`, so a chain through two types, such as `order.customer.address`, passes.

## Test files

The presets also run this rule on test files.

## When not to use it

Code that reads a plain data structure, such as a parsed configuration file or an API response, follows its shape on
purpose and has no objects to add methods to. The report there is not worth acting on.
