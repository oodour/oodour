# @oodour/max-statements

📝 Report a function with more statements than allowed.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs ESLint's `max-statements` rule under a message that names the design problem and its cure. It counts the
statements in each function, those inside its nested blocks included, and leaves the statements of a nested function to
that function. It reports a function with more statements than `max`.

Many statements point at a Long Function. It holds runs of statements that together make one step, with no name to say what the
step is. Cure: Extract Function for each step, named for what it does.

### Examples

#### Incorrect

```ts
function registerCustomer(form: SignupForm, customers: CustomerRepository): Customer {
  const email = form.email.trim().toLowerCase();
  if (customers.existsWithEmail(email)) {
    throw new DuplicateEmailError(email);
  }
  const customer = new Customer(email, form.name.trim());
  customer.acceptTerms(form.termsVersion);
  customers.add(customer);
  return customer;
}
```

#### Correct

```ts
function registerCustomer(form: SignupForm, customers: CustomerRepository): Customer {
  const customer = customerFrom(form, customers);
  customers.add(customer);
  return customer;
}

function customerFrom(form: SignupForm, customers: CustomerRepository): Customer {
  const email = uniqueEmail(form.email, customers);
  const customer = new Customer(email, form.name.trim());
  customer.acceptTerms(form.termsVersion);
  return customer;
}

function uniqueEmail(entered: string, customers: CustomerRepository): string {
  const email = entered.trim().toLowerCase();
  if (customers.existsWithEmail(email)) {
    throw new DuplicateEmailError(email);
  }
  return email;
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name                      | Type    | Default |
| :------------------------ | :------ | :------ |
| `ignoreTopLevelFunctions` | Boolean |         |
| `max`                     | Integer | `5`     |
| `maximum`                 | Integer |         |

<!-- end auto-generated rule options list -->

`max` is the most statements a function may have; `maximum` is another name for it. `ignoreTopLevelFunctions`, given in
a second options object, skips functions that are not nested in another function. The options are those of ESLint's
`max-statements` rule, and the strict presets keep the default.

## Test files

The presets also run this rule on test files.

## When not to use it

A test that arranges several objects and checks several results can need more than five statements. When the extra
statements are plain setup that reads in order, the report there is not worth acting on.
