# @oodour/repeated-default

📝 Report a key of a named type given a default in more than one place of a file.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): ☑️ `recommended-type-checked`, 🔐 `strict-type-checked`.

💭 This rule requires [type information](https://typescript-eslint.io/linting/typed-linting).

<!-- end auto-generated rule header -->

## Rule details

The rule groups the places in a file that give a key of a named type (an interface, a type alias or a class) a
default, and reports each place after the first one for that key:

- a read with `??` or `||`, `spec.limit ?? 10`, optional chains included (`spec?.limit ?? 10`);
- a destructuring default, `{ limit = 10 }` taken from a value of that type.

The values do not have to match; two defaults for one key that differ are the copies already drifting. A value of an
inline object type, such as `{ limit?: number }`, and a plain value do not count. The rule sees one file; the
measuring command of the OOdour CLI lists these defaults per file and also the keys whose defaults repeat across files.

Knowing a spec's default is part of knowing how to build objects from it. With that knowledge in two places, the
copies can drift apart, and a change to the default means finding every copy: Duplicated Code that turns into Shotgun
Surgery on the next change. Code may read a spec's named fields freely; the trouble is a second place deciding what
a missing field means. Cures: give the default one home, the factory or constructor that builds objects from the
spec, so the rest of the code receives what it built; or Split Phase, a first step that fills every default in once
where the value enters and hands on a complete value for the rest of the code to read.

### Examples

#### Incorrect

```ts
interface ReportSpec {
  readonly title?: string;
  readonly pageSize?: number;
}

function createReport(spec: ReportSpec): Report {
  return new Report(spec.title ?? 'Untitled', spec.pageSize ?? 50);
}

function pageCount(spec: ReportSpec, rows: number): number {
  return Math.ceil(rows / (spec.pageSize ?? 50));
}
```

#### Correct

```ts
interface ReportSpec {
  readonly title?: string;
  readonly pageSize?: number;
}

type ReportSettings = Required<ReportSpec>;

function settingsFrom({ title = 'Untitled', pageSize = 50 }: ReportSpec): ReportSettings {
  return { title, pageSize };
}

function createReport(settings: ReportSettings): Report {
  return new Report(settings.title, settings.pageSize);
}

function pageCount(settings: ReportSettings, rows: number): number {
  return Math.ceil(rows / settings.pageSize);
}
```

## Test files

The presets also run this rule on test files.

## When not to use it

A default that a framework or a schema you do not own applies again, such as a configuration loader that fills the
same key, is its contract to keep. Turn the rule off on that line with a comment that names the contract.
