# @oodour/max-lines-per-function

📝 Report a function with more lines than allowed, not counting blank lines and comments.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

⚙️ This rule is configurable.

<!-- end auto-generated rule header -->

## Rule details

This rule runs ESLint's `max-lines-per-function` rule under a message that names the design problem and its cure. It
counts the lines of each function from its first line to its last, the signature and the closing brace included, and
by default leaves out blank lines and lines that hold only a comment. It reports a function longer than `max`.

A long function is a Long Function. Steps that each do one thing sit side by side with no name, and a comment often
stands in for the name a function would have. Cure: Extract Function for each step, named for what it does.

### Examples

#### Incorrect

```ts
function closeMonth(ledger: Ledger, month: Month): MonthReport {
  const entries = ledger.entriesIn(month);
  // Revenue and costs
  const revenue = entries.filter((entry) => entry.isIncome()).reduce((sum, entry) => sum + entry.amount, 0);
  const costs = entries.filter((entry) => entry.isExpense()).reduce((sum, entry) => sum + entry.amount, 0);
  // Lock the month so nobody books into it
  ledger.lock(month);
  const report = new MonthReport(month, revenue, costs);
  report.markFinal();
  return report;
}
```

#### Correct

```ts
function closeMonth(ledger: Ledger, month: Month): MonthReport {
  const entries = ledger.entriesIn(month);
  ledger.lock(month);
  return MonthReport.final(month, totalOf(entries, 'income'), totalOf(entries, 'expense'));
}

function totalOf(entries: readonly Entry[], kind: EntryKind): number {
  return entries.filter((entry) => entry.kind === kind).reduce((sum, entry) => sum + entry.amount, 0);
}
```

## Options

<!-- begin auto-generated rule options list -->

| Name             | Type    | Default |
| :--------------- | :------ | :------ |
| `IIFEs`          | Boolean |         |
| `max`            | Integer | `7`     |
| `skipBlankLines` | Boolean | `true`  |
| `skipComments`   | Boolean | `true`  |

<!-- end auto-generated rule options list -->

`max` is the most lines a function may have. `skipBlankLines` and `skipComments` leave out blank lines and comment-only
lines; set either to `false` to count them. `IIFEs: true` also measures a function that is called where it is defined.
The options are those of ESLint's `max-lines-per-function` rule, and the strict presets keep the defaults.

## Test files

The presets turn this rule off in test files and declaration files.

## When not to use it

A function that builds one large literal, such as a configuration object or a lookup table, is long without holding
any steps. The report there is not worth acting on; turn the rule off on that function with a comment that says why.
