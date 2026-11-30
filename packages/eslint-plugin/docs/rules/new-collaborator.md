# @oodour/new-collaborator

📝 Report a method or field initializer that creates its own collaborator.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a `new` expression in two places:

- in the body of a class's constructor or other instance method;
- as the initial value of a field, on an instance or on the class itself, such as `private ledger = new SqlLedger()`.

Inside a method it leaves out a `new` that is thrown, returned, the whole body of an arrow function, an argument to a
call other than `super(...)`, or the argument of another `new`, because those create a value to hand on rather than a
collaborator to keep. It also leaves out a class an object may create for its own state: the built-in value and collection classes,
such as `Map`, `Date` and `Error`, and the framework classes for form state and event streams, such as `FormControl`,
`EventEmitter` and the RxJS `Subject` classes. The body of a static method is not checked.

A class that creates its own collaborator depends on one concrete class instead of the role it needs, which breaks
Dependency Inversion. It cannot work with another implementation, and a test cannot hand it a stand-in. Cure:
Dependency Injection, the collaborator as a constructor or method parameter. Keep the concrete class as a default only
while existing callers still need it, and let a factory be the one place that creates it when it varies.

### Examples

#### Incorrect

```ts
class OrderConfirmation {
  private readonly mailer = new SmtpMailer('smtp.example.com');

  send(order: Order): void {
    this.mailer.send(order.customer.email, `Order ${order.number} is confirmed`);
  }
}
```

```ts
class StockReport {
  private readonly warehouse: Warehouse;

  constructor() {
    this.warehouse = new WarehouseApiClient();
  }

  lowStock(): readonly Item[] {
    return this.warehouse.items().filter((item) => item.quantity < 5);
  }
}
```

#### Correct

```ts
class OrderConfirmation {
  constructor(private readonly mailer: Mailer) {}

  send(order: Order): void {
    this.mailer.send(order.customer.email, `Order ${order.number} is confirmed`);
  }
}
```

```ts
class StockReport {
  constructor(private readonly warehouse: Warehouse) {}

  lowStock(): readonly Item[] {
    return this.warehouse.items().filter((item) => item.quantity < 5);
  }
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A class that creates small value objects of its own domain, such as a `Money` or a `DateRange` it keeps as state, is not
creating a collaborator. The rule cannot tell those from services; turn it off on that line with a comment that names
the value object.
