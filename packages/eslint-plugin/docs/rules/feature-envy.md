# @oodour/feature-envy

📝 Report a method that uses another object more than its own.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

For each class method, the rule counts two things. Uses of its own object are each `this` and `super`, and each member
access on a variable that holds `this` or one of its fields, or on a constructor parameter property. Uses of another
object are member accesses on a parameter or local variable of the method, such as `order.total`. A variable that
holds an object literal or a built-in collection the method creates for its own work does not count. The rule reports
the method when the most-used other variable is used at least two more times than its own object. A static method, and
a method that never uses its own object at all, are left to other rules. With type information, a variable whose type
comes only from the standard library or a dependency is left out, since behaviour cannot move there.

A method that works mostly with another object's data is Feature Envy. The behaviour sits away from the data it
needs, so a change to that data means a change here too. Cures: Move Function to the class of the object it envies,
with Extract Function first when only part of the method envies. When the method draws on several objects, move it
to the one whose data it uses most, after splitting it if its parts envy different objects. Leave it where it is when this object plays a role, such as a strategy or
a visitor, that the other object hands itself to.

### Examples

#### Incorrect

```ts
class ShippingCalculator {
  private readonly ratePerKg = 2.5;

  cost(parcel: Parcel): number {
    const weight = parcel.weightKg + parcel.packagingKg;
    const surcharge = parcel.fragile ? parcel.declaredValue * 0.01 : 0;
    return weight * this.ratePerKg + surcharge;
  }
}
```

#### Correct

```ts
class ShippingCalculator {
  private readonly ratePerKg = 2.5;

  cost(parcel: Parcel): number {
    return parcel.chargeableWeightKg() * this.ratePerKg + parcel.surcharge();
  }
}

class Parcel {
  constructor(
    private readonly weightKg: number,
    private readonly packagingKg: number,
    private readonly declaredValue: number,
    private readonly fragile: boolean,
  ) {}

  chargeableWeightKg(): number {
    return this.weightKg + this.packagingKg;
  }

  surcharge(): number {
    return this.fragile ? this.declaredValue * 0.01 : 0;
  }
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A mapper or presenter whose job is to read another object's fields and turn them into a view model envies by design.
When this object is the one place that translates between two shapes, turn the rule off for it with a comment that
says so.
