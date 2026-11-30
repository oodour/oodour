# @oodour/data-clumps

📝 Report a group of parameters that travels together through three or more functions of one scope.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule compares the parameter names of the functions in one scope. A scope is a class, whose methods and
function-valued fields it compares, or a module, whose top-level functions it compares, exported or not, those held in
a `const` included. It looks for the largest groups of two or more names that three or more of those functions all
take, and reports each group once, on the first function that takes it. Only plain parameter names count. A destructured
parameter and `this` are left out, and a parameter with a default value counts by its name.

Values that always travel together are Data Clumps. They describe an object the code has not named yet, so every
function repeats them and the behaviour that belongs to them is spread over the callers. Cures: Introduce Parameter
Object, one object for the values and the behaviour that uses them, or Preserve Whole Object where a caller already
holds an object that carries them.

### Examples

#### Incorrect

```ts
export function shippingZone(street: string, postalCode: string, country: string): Zone {
  return zones.find(country, postalCode);
}

export function isDeliverable(street: string, postalCode: string, country: string): boolean {
  return street !== '' && shippingZone(street, postalCode, country) !== undefined;
}

export function addressLabel(name: string, street: string, postalCode: string, country: string): string {
  return [name, street, `${postalCode} ${country}`].join('\n');
}
```

#### Correct

```ts
export class Address {
  constructor(
    readonly street: string,
    readonly postalCode: string,
    readonly country: string,
  ) {}

  shippingZone(): Zone {
    return zones.find(this.country, this.postalCode);
  }

  isDeliverable(): boolean {
    return this.street !== '' && this.shippingZone() !== undefined;
  }

  label(name: string): string {
    return [name, this.street, `${this.postalCode} ${this.country}`].join('\n');
  }
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

Some names recur without describing one thing, such as `request` and `response` in route handlers whose signature a
framework sets. When the group has no meaning of its own, the report is not worth acting on.
