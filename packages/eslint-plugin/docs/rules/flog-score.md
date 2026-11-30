# @oodour/flog-score

📝 Report a function whose Flog score is above the limit.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ✅ `recommended`, ☑️ `recommended-type-checked`, 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

The rule scores each function, arrow function and method the way Flog scores Ruby methods. It counts assignments,
branches and calls, and weighs each one by how deeply it is nested: every branch body and every block of more than one
statement adds a little to the weight of what is inside. Arithmetic and comparison operators count as calls, as they
are method calls in Ruby. Each call has a weight: `eval` and `Function` weigh 5; `call`, `apply`, `bind` and computed
method names weigh 3; `reduce`, `Proxy`, the `Reflect` methods and `Object.defineProperty`, `Object.defineProperties`
and `Object.setPrototypeOf` weigh 2; any other call weighs 1. A number literal other than `0` and `-1` adds a quarter,
weighed by nesting like the rest, unless it is the whole initializer of a `const`. The score is the length of the
vector of the three counts, as for ABC size. The rule reports each function that scores above `max`.

A callback passed straight to a call or to `new` is scored as part of the function around it, one level deeper, and is
not reported on its own. Type-only syntax is left out.

A high score points at a Long Function, and above all at one whose logic sits deep in nested branches and loops. Cures:
Extract Function for each nested step, Replace Nested Conditional with Guard Clauses, Decompose Conditional, and a
named method in place of a dynamic call.

### Examples

#### Incorrect

```ts
function netPay(employee: Employee, entries: readonly TimeEntry[]): number {
  let regular = 0;
  let overtime = 0;
  for (const entry of entries) {
    const worked = (entry.end.getTime() - entry.start.getTime()) / 3_600_000;
    if (entry.isHoliday) {
      overtime += worked;
    } else if (regular + worked > 37) {
      overtime += regular + worked - 37;
      regular = 37;
    } else {
      regular += worked;
    }
  }
  const gross = regular * employee.hourlyRate + overtime * employee.hourlyRate * 1.5;
  const pension = employee.inPensionScheme ? gross * 0.04 : 0;
  const taxable = Math.max(0, gross - pension - employee.monthlyAllowance);
  const tax = taxable * (taxable > 5000 ? 0.42 : 0.37);
  return Math.round((gross - pension - tax) * 100) / 100;
}
```

#### Correct

```ts
function netPay(employee: Employee, entries: readonly TimeEntry[]): number {
  const hours = entries.reduce((total, entry) => total.add(entry), WorkedHours.none());
  const gross = (hours.regular + hours.overtime * 1.5) * employee.hourlyRate;
  const pension = employee.pensionContribution(gross);
  return roundToCents(gross - pension - incomeTax(gross - pension - employee.monthlyAllowance));
}

function incomeTax(taxable: number): number {
  if (taxable <= 0) {
    return 0;
  }
  return taxable * (taxable > 5000 ? 0.42 : 0.37);
}

class WorkedHours {
  static none(): WorkedHours {
    return new WorkedHours(0, 0);
  }

  constructor(
    readonly regular: number,
    readonly overtime: number,
  ) {}

  add(entry: TimeEntry): WorkedHours {
    if (entry.isHoliday) {
      return new WorkedHours(this.regular, this.overtime + entry.hours());
    }
    const regular = Math.min(37, this.regular + entry.hours());
    return new WorkedHours(regular, this.overtime + this.regular + entry.hours() - regular);
  }
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name  | Type   | Default |
| :---- | :----- | :------ |
| `max` | Number | `25`    |

<!-- end auto-generated rule options list -->

`max` is the highest Flog score a function may have. The strict presets set it to `15`.

## Test files

The presets also run this rule on test files.

## When not to use it

A function that chains many callbacks, as in a long stream or promise pipeline, collects the score of every callback in
it. When each callback is short and the chain reads top to bottom, the report there is not worth acting on; raise `max` for that file.
