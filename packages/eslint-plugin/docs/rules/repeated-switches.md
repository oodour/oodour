# @oodour/repeated-switches

📝 Report switches in one file that choose among the same cases.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule groups the `switch` statements of a file by their case labels, compared as source text, in any order and
without `default`. It reports every switch in a group of two or more. A switch with only a `default` is left out. ESLint
checks one file at a time, so the same switch repeated across files goes unreported.

The same choice made in several places is Repeated Switches. Adding a case means finding and changing every copy, and
missing one is a bug no compiler catches. Cure: Replace Conditional with Polymorphism, an object for each case chosen
once by a factory, so each switch becomes a message to that object.

### Examples

#### Incorrect

```ts
function monthlyFee(plan: PlanName): number {
  switch (plan) {
    case 'basic':
      return 0;
    case 'team':
      return 49;
    case 'enterprise':
      return 299;
  }
}

function seatLimit(plan: PlanName): number {
  switch (plan) {
    case 'basic':
      return 1;
    case 'team':
      return 25;
    case 'enterprise':
      return Infinity;
  }
}
```

#### Correct

```ts
class Plan {
  constructor(
    readonly monthlyFee: number,
    readonly seatLimit: number,
  ) {}
}

const plans: Record<PlanName, Plan> = {
  basic: new Plan(0, 1),
  team: new Plan(49, 25),
  enterprise: new Plan(299, Infinity),
};

function planNamed(name: PlanName): Plan {
  return plans[name];
}
```

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

Two switches on the same cases that convert between two representations, such as parsing a code and printing it again,
can be clearer side by side than spread over objects. When the file is that one boundary, the report is not worth acting on.
