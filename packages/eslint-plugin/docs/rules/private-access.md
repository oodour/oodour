# @oodour/private-access

📝 Report code that reaches into another object's private member.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a member access on another object that names a member its owner keeps private. It finds such a member
in two ways:

- **By the types**, when the parser has type information: a member declared `private` or `protected`. TypeScript still
  lets another instance of the same class read one through a dot, and any code read one through brackets with a string
  key, such as `account['balance']`.
- **By the naming convention**, when `underscore` is on: a name that starts with one underscore, such as `_balance`. A
  name that starts with two underscores is left alone.

An access through the object's own `this` or `super`, through a variable that holds `this`, or through the name of a
class around the access (its own static members) is not reported.

With the default options the rule reports only with type information, so the plain `recommended` preset leaves it out
and `recommended-type-checked` turns it on. The `strict` preset turns on `underscore`, which works without types.

Reaching into another object's private state is Inappropriate Intimacy. The two classes now change together, and the
owner can no longer change its own representation safely. Cure: ask the owner for a public message named for what this
code needs. Only when no such message can exist, keep the access in one place. A test should send public messages too;
test private code only while its design is unsettled, and move settled private code that needs its own tests into a
collaborator.

### Examples

#### Incorrect

```ts
class Account {
  private balance = 0;

  transferTo(other: Account, amount: number): void {
    this.balance -= amount;
    other.balance += amount;
  }
}
```

```ts
function auditTrail(account: Account): readonly Entry[] {
  return account['entries'];
}

class Account {
  private entries: Entry[] = [];
}
```

#### Correct

```ts
class Account {
  private balance = 0;

  transferTo(other: Account, amount: number): void {
    this.balance -= amount;
    other.deposit(amount);
  }

  deposit(amount: number): void {
    this.balance += amount;
  }
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name         | Type    | Default |
| :----------- | :------ | :------ |
| `underscore` | Boolean | `false` |

<!-- end auto-generated rule options list -->

`underscore: true` also reports a name that starts with one underscore, the convention for a private member in code
without `private` or `#`. The strict presets set it to `true`.

## Test files

The presets also run this rule on test files.

## When not to use it

Serialization code and framework adapters sometimes have to read private state that the owner cannot expose, such as an
ORM that maps fields by name. Keep that code in one module and turn the rule off there with a comment that says why.
