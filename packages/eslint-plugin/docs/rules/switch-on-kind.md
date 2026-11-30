# @oodour/switch-on-kind

📝 Report a switch on an object's kind tag.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a `switch` whose value is a property named `kind` on some object, written with a dot, such as
`switch (shipment.kind)` or `switch (this.kind)`; `shipment?.kind` and `shipment['kind']` are not reported. It looks
only at that name. A switch on `type`, `status` or a plain variable is left alone, and so is an `if` chain that tests
`kind`.

Choosing behaviour by a tag on the object is the Switch Statements smell. The knowledge of what each kind does sits in
the switch instead of in the kinds, and every new kind means another case wherever the tag is tested. Cure: Replace
Conditional with Polymorphism, an object for each kind, chosen once by a factory.

### Examples

#### Incorrect

```ts
function deliveryDays(shipment: Shipment): number {
  switch (shipment.kind) {
    case 'standard':
      return 5;
    case 'express':
      return 1;
    case 'freight':
      return shipment.pallets > 10 ? 14 : 10;
  }
}
```

#### Correct

```ts
interface Delivery {
  days(): number;
}

class StandardDelivery implements Delivery {
  days(): number {
    return 5;
  }
}

class ExpressDelivery implements Delivery {
  days(): number {
    return 1;
  }
}

class FreightDelivery implements Delivery {
  constructor(private readonly pallets: number) {}

  days(): number {
    return this.pallets > 10 ? 14 : 10;
  }
}

const deliveries: Record<ShipmentKind, (shipment: Shipment) => Delivery> = {
  standard: () => new StandardDelivery(),
  express: () => new ExpressDelivery(),
  freight: (shipment) => new FreightDelivery(shipment.pallets),
};

function deliveryFor(shipment: Shipment): Delivery {
  return deliveries[shipment.kind](shipment);
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A switch that only picks which object to create, from a kind found in incoming data, is the factory itself, the one
place that choice belongs. When the switch does nothing but construct, turn the rule off on it with a comment that says
so.
