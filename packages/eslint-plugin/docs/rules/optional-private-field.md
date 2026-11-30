# @oodour/optional-private-field

📝 Report an optional #private field.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a class field whose name is a `#private` name and that is declared optional with `?`, such as
`#coupon?: Coupon`. A field marked `private` with the TypeScript keyword, a public optional field, and a `#private` field
whose type includes `undefined` without the `?` are left alone.

A private field that holds a value for only part of the object's life is a Temporary Field. Every method that uses it
must first ask whether it is there, and a reader has to work out when it is set. Cure: Extract Class for the fields
that are set together, and create that object when their values are known.

### Examples

#### Incorrect

```ts
class Cart {
  readonly #lines: CartLine[] = [];
  #coupon?: Coupon;
  #couponAppliedAt?: Date;

  applyCoupon(coupon: Coupon, now: Date): void {
    this.#coupon = coupon;
    this.#couponAppliedAt = now;
  }

  total(): number {
    const subtotal = this.#lines.reduce((sum, line) => sum + line.price, 0);
    return this.#coupon ? this.#coupon.discount(subtotal) : subtotal;
  }
}
```

#### Correct

```ts
class Cart {
  readonly #lines: CartLine[];

  constructor(lines: CartLine[] = []) {
    this.#lines = lines;
  }

  subtotal(): number {
    return this.#lines.reduce((sum, line) => sum + line.price, 0);
  }

  withCoupon(coupon: Coupon, now: Date): DiscountedCart {
    return new DiscountedCart(this, new AppliedCoupon(coupon, now));
  }
}

class DiscountedCart {
  readonly #cart: Cart;
  readonly #coupon: AppliedCoupon;

  constructor(cart: Cart, coupon: AppliedCoupon) {
    this.#cart = cart;
    this.#coupon = coupon;
  }

  total(): number {
    return this.#coupon.discount(this.#cart.subtotal());
  }
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A cache or a lazily computed value that is filled on first use is empty by design, and splitting it into another
class adds nothing. Turn the rule off on that field with a comment that says it is a cache.
