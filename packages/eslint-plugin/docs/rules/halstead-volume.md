# @oodour/halstead-volume

📝 Report a function whose Halstead volume is above the limit.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule measures each function, arrow function and method by its tokens, each one an operator or an operand: keywords,
punctuation, names, literals and JSX text. A closing bracket is not counted, since its opening bracket already is. The
length is the number of tokens used. The vocabulary is the number of distinct ones, told apart by kind and text. The
volume is the length times the base-2 logarithm of the vocabulary. Type annotations, type parameters, `as` and
`satisfies` types, interfaces and type aliases are left out, and so is every function nested inside, which is measured
on its own. The rule reports a function whose volume is above `max`.

A high volume points at a Long Function, where a reader has many steps to follow, or many names and operations to tell apart.
Cures: Extract Function for each step, Replace Temp with Query for temporaries, and Introduce Parameter Object for
values that always travel together.

### Examples

#### Incorrect

```ts
function packingSlip(order: Order): string {
  const header = `Order ${order.number} for ${order.customer.name}`;
  const address = [
    order.shipTo.street,
    `${order.shipTo.postalCode} ${order.shipTo.city}`,
    order.shipTo.country,
  ].join('\n');
  let lines = '';
  let weight = 0;
  for (const line of order.lines) {
    if (line.quantity === 0) {
      continue;
    }
    lines += `${line.sku.padEnd(12)} ${line.description.padEnd(30)} x${line.quantity}\n`;
    weight += line.unitWeightKg * line.quantity;
  }
  const carrier = weight > 20 ? 'freight' : weight > 2 ? 'parcel' : 'letter';
  const notes = order.giftWrap ? 'Gift wrap, no prices' : '';
  return [header, address, lines, `Weight: ${weight.toFixed(1)} kg via ${carrier}`, notes]
    .filter((part) => part !== '')
    .join('\n\n');
}
```

#### Correct

```ts
function packingSlip(order: Order): string {
  const parts = [
    headerOf(order),
    addressOf(order.shipTo),
    order.lines.filter((line) => line.quantity > 0).map(slipLine).join('\n'),
    shippingNote(order.lines),
  ];
  return (order.giftWrap ? [...parts, 'Gift wrap, no prices'] : parts).join('\n\n');
}

function headerOf(order: Order): string {
  return `Order ${order.number} for ${order.customer.name}`;
}

function addressOf(address: Address): string {
  return [address.street, `${address.postalCode} ${address.city}`, address.country].join('\n');
}

function slipLine(line: OrderLine): string {
  return `${line.sku.padEnd(12)} ${line.description.padEnd(30)} x${line.quantity}`;
}

function shippingNote(lines: readonly OrderLine[]): string {
  const weight = lines.reduce((sum, line) => sum + line.unitWeightKg * line.quantity, 0);
  return `Weight: ${weight.toFixed(1)} kg via ${carrierFor(weight)}`;
}

function carrierFor(weightKg: number): string {
  if (weightKg > 20) {
    return 'freight';
  }
  return weightKg > 2 ? 'parcel' : 'letter';
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name  | Type   | Default |
| :---- | :----- | :------ |
| `max` | Number | `750`   |

<!-- end auto-generated rule options list -->

`max` is the highest volume a function may have. The strict presets set it to `400`.

## Test files

The presets also run this rule on test files.

## When not to use it

Generated code, and a function that is one large table of literal data, can have a high volume without being hard to
follow. Leave such files out of the rule with a config object after the preset:

```ts
{ files: ['src/generated/**'], rules: { '@oodour/halstead-volume': 'off' } },
```
