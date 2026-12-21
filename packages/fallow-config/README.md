# @oodour/fallow-config

Two [Fallow](https://github.com/fallow-rs/fallow) config presets for OOdour. They set the few Fallow limits that
make `fallow health` point at the places the OOdour plugin's audit reads first: complex functions inside often-changed
files, files that change together without importing each other, and, in the strict preset, files too long to read.
They fail the run (severity `error`, not `warn`) on a function over the complexity limits, and the strict preset also
on a source file over the length limit. Checks that judge production code only (CRAP, duplication, file length) leave
test files out. Everything else stays at Fallow's defaults.

- `fallowrc.json`, the recommended preset: the complexity limits, CRAP and change coupling.
- `strict.json`: the recommended preset plus the file-length limit.

The limits exist so that code a person approves stays readable to that person, whoever wrote it, an agent or a human.

The presets were written for and measured with Fallow 3.43.2.

## Use it

Install it with Fallow as dev dependencies and extend it from your own `.fallowrc.json`:

```sh
npm install --save-dev fallow @oodour/fallow-config
```

The presets need Fallow 3.43.2 or later; an older Fallow stops with a message that names both versions.

```json
{
  "extends": "npm:@oodour/fallow-config"
}
```

For the strict preset, extend `"npm:@oodour/fallow-config/strict.json"` instead.

Fallow merges `extends` sources in order, object by object, and your own file's keys win. To use a stricter or looser
value than the preset, set the same key in your own file.

## What you must set yourself

The preset cannot know where your program starts, and without that every number Fallow reports is wrong.

- `entry`: the files that run in production: CLIs, servers, the module a package exports.
- `supportEntry`: tests, tooling and scripts that run outside production. List test utility modules too (for example
  `test-*.ts`) when their names do not match a test pattern. With `production: true`, Fallow then leaves all of them
  out, so the importer count (fan-in) of a module counts production importers only, as the OOdour plugin's audit
  counts them.
  Without `production: true`, tests and their utilities count as importers.
- `dynamicallyLoaded`: files loaded by a computed path or URL (for example a worker or a child process started from a
  `new URL(...)`), which Fallow cannot see as imports and would report as unused.

For a package with a command-line tool and a library entry point, whose tests start a worker script by URL:

```json
{
  "extends": "npm:@oodour/fallow-config",
  "entry": ["src/cli.ts", "src/index.ts"],
  "supportEntry": ["**/*.test.ts", "tools/**/*.ts", "src/test-*.ts"],
  "dynamicallyLoaded": ["src/worker.ts"],
  "production": true
}
```

How much this matters, measured on tometo-tub/tometo, a repository of 62 files with four command-line tools: an unconfigured
run found 3 entry points, called 58 of the 62 files unused, and scored the project 43 (D). With its four tools as
`entry`, its tests, tooling and test utilities as `supportEntry` and one script a test starts by URL as
`dynamicallyLoaded`, the same run found 1 unused file and scored 87.6. `fallow health --since 1y` then gave the importer
counts that an audit of that repository counted by hand for its five most-imported modules (12, 10, 8, 4 and 3), and
`fallow dead-code` run without `production` no longer reported the script as unused.

Two settings are command-line flags only, with no config key:

- `--since`: the history window for hot spots. The OOdour plugin's audit counts churn over the last year, so run
  `fallow health --since 1y` to match it; Fallow's own default window is 6 months.
- `--coverage`: Istanbul or V8 coverage data. Without it Fallow estimates coverage, and on tometo-tub/tometo it estimated none
  for all 66 functions it flagged, although every module there has tests. With no coverage the CRAP score is just
  cyclomatic² + cyclomatic, so every function of cyclomatic complexity 5 or more reaches the default CRAP limit of 30
  and gets an "add tests" report. Read CRAP reports only from a run with `--coverage`.

## Run it

Run Fallow twice, for two jobs:

- **The gate**, on every change: `fallow health --coverage <coverage> --changed-since <base>`. It reports only
  in files changed since `<base>` (a branch or commit, such as `origin/main`), scores CRAP from measured
  coverage, and exits 1 on any report at `error`. Write the coverage first, for example with
  `NODE_V8_COVERAGE=coverage/v8 node --test` (then pass `coverage/v8`) or your test runner's coverage option (pass its
  `coverage-final.json`). A function that no test in that coverage ran still gets the estimated CRAP score, so collect
  the coverage from the whole suite.
- **The hot-spot list**, when you look for what to refactor first:
  `fallow health --hotspots --since 1y --report-only`. It lists files that are both complex and often changed over the
  year the OOdour plugin's audit counts, and never fails the run.

### On a codebase that already breaks the limits

At a limit of 4, an existing codebase usually starts with many functions over it: the four repositories the limit was
measured on had 2.4% to 8.8% of their functions above it, and this preset's own repository adopted it through a
baseline too. Adopt the preset that way instead of raising the limit:

1. Save what exists once: `fallow health --save-baseline fallow-baselines/health-baseline.json --baseline-mode identity`.
   Keep the file outside Fallow's cache folder `.fallow/`, and commit it.
2. Gate every change against it: add `--baseline fallow-baselines/health-baseline.json --baseline-mode identity` to the
   gate's command. Only a function that is not in the baseline fails the run.
3. Fix a new report rather than saving the baseline again. Save it again only after renaming or moving functions that
   are in it, since `identity` matches each report by its file and function name.


## The recommended preset

The table lists every key `fallowrc.json` sets, the OOdour guidance it serves, and the reason for its value. The test
suite checks that this table and `fallowrc.json` hold the same keys and values.

<!-- preset-values:start -->

| Key | Value | Serves | Why this number |
| --- | --- | --- | --- |
| `minimumVersion` | `"3.43.2"` | All of the below | The version every value was measured on. An older Fallow stops with a message naming both versions instead of failing on an unknown key. |
| `rules.complexity-cyclomatic` | `"error"` | The cyclomatic limit below. | Fallow's default is already `error`; stating it keeps the gate failing if that default changes. A function over the limit fails the run. |
| `rules.complexity-cognitive` | `"error"` | The cognitive limit below. | Stated for the same reason. |
| `rules.complexity-crap` | `"error"` | Complex functions that no test covers. | Stays at `error`. CRAP is cyclomatic² × (1 − coverage)³ + cyclomatic, so with the cyclomatic limit at 4 a function within that limit scores at most 20, below Fallow's CRAP limit of 30. CRAP therefore fails no function the cyclomatic limit passes; it marks which flagged functions tests leave uncovered. Read that only from a run with `--coverage`. The `overrides` row below turns it off in test files. |
| `health.maxCyclomatic` | `4` | The hot-spot step of the OOdour plugin's audit: cyclomatic complexity is the least number of tests that covers a function's paths, and the complex functions inside hot spots are where the audit reads first. The same limit as the `complexity` rule of `@oodour/eslint-plugin` in its strict presets. | A factory method that picks among three classes with a default sits at 4, the most any function reaches in the well-factored reference code the limit was measured on (measured with ESLint and Fallow 3.43.2). Fallow and ESLint count the same on 97% of 25,034 functions in four repositories, and where they differ ESLint is higher (it also counts default values and every `?.`), so one number serves both and the two flagged sets overlap most (90.5%). At 4, Fallow flags 8.0 to 8.8% of source functions in the siryn-node-test and siryn-playwright packages of muirjs/muir and in tometo-tub/tometo, and 2.4% in ts-morph. Fallow's default of 20 flags under 0.2%. Each flag asks for a fix or a stated exception. A legacy repository adopts the preset through a Fallow baseline, not a raised limit. |
| `health.maxCognitive` | `4` | Cognitive complexity, the second reading of how hard a function is to follow: nesting and runs of boolean operators weigh more than a flat branch. The same limit as the `cognitive-complexity` rule of `@oodour/eslint-plugin`, and the same number as the cyclomatic limit. | The same reference code never goes above 2. Fallow and sonarjs count the same on 82% of functions; Fallow is almost always the higher, because it also counts runs of `\|\|` and `??`, and at 4 the flagged sets overlap 82.0%. At 4, Fallow flags 4.3 to 5.7% of source functions in siryn-node-test, siryn-playwright and tometo-tub/tometo, and 1.8% in ts-morph; nearly all of them are over the cyclomatic limit too, so the cognitive limit adds few reports of its own (1 or 2 functions per repository, 37 in ts-morph). |
| `health.changeCoupling.minDegree` | `0.4` | Shotgun Surgery: files that change together with no import between them, so one change needs edits in each. | Change coupling is advisory: no rule exists for it, so it never fails the run. Measured on pairs with at least 5 shared commits, 0.25 sits below the median degree in siryn-node-test (0.34) and siryn-playwright (0.32) and lists most pairs, mostly a file and its own test. 0.4 keeps the strongest third: 32 of 102 pairs in siryn-playwright, 5 of 18 in siryn-node-test, 4 in ts-morph (all source files, among them the two runtime adapters that change together), and 10 in tometo-tub/tometo, none of them two source files. tldraw still gets 143, mostly release lockstep and sibling tools. Fallow has no setting that leaves out only the pairs of a source file and its test; see "Test files" below. |
| `duplicates.ignore` | `["**/*.test.*","**/*.spec.*","**/__tests__/**","**/test/**","**/tests/**","**/spec/**","**/e2e/**"]` | Duplication in production code only: removing duplication pays much less in tests, where each test reads best on its own. | Fallow's own duplication ignores already skip `*.test.*`, `*.spec.*`, `__tests__` and `__mocks__`; this list adds the test folders. Fallow adds `duplicates.ignore` to its own ignores (`ignoreDefaults` stays `true`). |
| `overrides` | `[{"files":["**/*.test.*","**/*.spec.*","**/__tests__/**","**/test/**","**/tests/**","**/spec/**","**/e2e/**"],"rules":{"complexity-crap":"off"}}]` | CRAP for production code only. | CRAP asks for tests of risky code, a question that has no answer for a test file. An `off` rule drops a report only when every limit it exceeds is off, so a test function over the cyclomatic or cognitive limit is still reported. |

<!-- preset-values:end -->

## The strict preset

`strict.json` extends the recommended preset and adds the file-length limit. It sets these keys, which the test suite
checks against `strict.json` the same way:

<!-- strict-preset-values:start -->

| Key | Value | Serves | Why this number |
| --- | --- | --- | --- |
| `extends` | `"./fallowrc.json"` | Everything in the recommended preset. | The strict preset adds to the recommended one and changes none of its values. |
| `rules.complexity-file-lines` | `"error"` | The file-length limit below. | Fallow turns the file-length check off until `maxFileLines` is set; with the limit set, an error fails the run like the other complexity rules. |
| `health.maxFileLines` | `250` | The size limits: a module that holds several jobs is long, and a person who approves code must be able to read it, whoever wrote it. | A file longer than 250 physical lines is flagged. Measured with Fallow 3.43.2 on source files: 250 flags 5.6% of siryn-node-test, 4.0% of ts-morph, 14.5% of siryn-playwright and 16.0% of tldraw, and 30% of tometo-tub/tometo, where the long script modules are the ones that do several jobs. At 150 to 200 the share rises to 18 to 48% and the extra files are mostly single-purpose; at 300 only one multi-job file in the four established repositories drops out. |
| `health.thresholdOverrides` | `[{"files":["**/*.test.*","**/*.spec.*","**/__tests__/**","**/test/**","**/tests/**","**/spec/**","**/e2e/**"],"maxFileLines":0}]` | The file-length limit above, for production code only. | Test files run long for ordinary reasons: 11 to 64% of them exceed 250 lines in the same repositories. `0` turns the file-length check off for matching files; Fallow requires an override that sets `maxFileLines` to leave `functions` empty, and the cyclomatic and cognitive limits still apply to test files. |

<!-- strict-preset-values:end -->

The size limit OOdour follows is per class, not per file, and `@oodour/eslint-plugin`
checks it with its `max-class-lines` rule, at 110 lines of code in its strict presets only. A file can hold several
small classes and module functions that each stay within their limits, so file length is a looser backstop. It catches
a module that has taken on several jobs, and only the strict preset sets it.

## Test files

Every test glob above is the same list: the test files and test folders RuboCop and Qlty treat as tests (`*.test.*`,
`*.spec.*`, `__tests__`, `test`, `tests`, `spec` and `e2e`). They are the test-file globs of `@oodour/eslint-plugin`,
without its declaration-file glob, and the tests of both packages pin the same list.

Only the checks that judge production code leave test files out: CRAP, duplication and file length. The cyclomatic and
cognitive limits hold test code to the same bar as production code.

Change coupling cannot leave test files out on its own. Fallow reports only pairs with no import between the two files,
so a test that imports its subject never pairs with it. The one setting that drops a file from change coupling,
`health.ignore`, also drops it from the complexity checks and the health score, so the preset does not set it.

Fallow's `extends` merges objects key by key but replaces arrays. If your own config sets `duplicates.ignore`,
`overrides` or, with the strict preset, `health.thresholdOverrides`, repeat the preset's test-file entry in it.

## With @oodour/eslint-plugin

Each tool works alone, and both can run fully enabled. They share the cyclomatic and cognitive limits, but they count
differently, so a function near a limit can fail one and pass the other. ESLint counts cyclomatic complexity a little
higher, since it also counts default values and every `?.`. Fallow counts cognitive complexity higher, since it also
counts runs of `||` and `??`. The `health.maxCyclomatic` and `health.maxCognitive` rows above give the measured overlap.
In ESLint, cognitive complexity comes only from the plugin's `sonarjs` companion config.

With both enabled, a function over a limit is reported twice, and an exception needs two entries: an `eslint-disable`
comment with its reason, and a `fallow-ignore` comment or a `health.thresholdOverrides` entry. To report each function
once, turn one tool's complexity limits off:

- **Keep ESLint's.** In your Fallow config, set `"complexity-cyclomatic": "off"` and `"complexity-cognitive": "off"`
  under `rules`. ESLint reports while code is written, and its messages name the concept and the cure. Fallow keeps the
  CRAP score, the strict preset's file-length limit, hot spots and change coupling. Fallow's template complexity goes
  too, since its `<template>` reports (Angular components, Vue, Svelte, Astro) come under the same two rules; in
  Angular, angular-eslint's `@angular-eslint/template/cyclomatic-complexity` and
  `@angular-eslint/template/conditional-complexity` rules measure templates instead.
- **Keep Fallow's.** In your ESLint config, set `@oodour/complexity` and `@oodour/cognitive-complexity`
  to `"off"`. Fallow then also covers templates and counts cognitive complexity without sonarjs, but it reports only
  when it runs, and its messages cannot be changed.

## Kept at Fallow's defaults, and why

- `health.maxCrap` (30): only meaningful with `--coverage` (see above). With the cyclomatic limit at 4 it never fails a
  function on its own; a lower value would fail functions within the cyclomatic limit for missing coverage alone.
- Generated code: the preset cannot list it. Set `health.ignore` in your own config for generated files (ts-morph's
  generated type guards were 27 of its 61 functions over the limit) and for vendored or fixture trees.
- `health.maxUnitSize`: OOdour's class and method length limits and its parameter limit stay in ESLint. Fallow cannot hold them: it has no parameter limit, and it lists functions
  over `maxUnitSize` only when at least 3% of all functions are over 60 lines, a list that never fails a run. Only the
  file-length limit, which counts a whole file, is set here, in the strict preset.
- `health.changeCoupling.maxFilesPerCommit`, `minRevisions` and `minSharedRevisions` (30, 5, 5): on tometo-tub/tometo at
  degree 0.25, lowering the two revision counts to 3 found 5 pairs instead of 3, and both added pairs were test
  utility modules.
- `duplicates`, apart from `ignore`: the default run found one 6-line clone and the `semantic` mode three more, two of
  them in test utilities; none matched an audit finding. OOdour treats duplication as a fact to judge, not a defect
  to remove, and Fallow's default `threshold` of 0 never fails a run on
  the duplication percentage.
- Further `health.thresholdOverrides` and `overrides`: exceptions beyond the test-file ones belong to the repository
  that has them.

## What the presets do not change

- `fallow health` exits 1 on any report at `error`. To read the reports without a failing exit code, run it with
  `--report-only`, or set the `complexity-*` rules to `"warn"` in your own config. The presets keep them at `error`.
- Fallow counts commits per path and does not follow renames, so a file renamed in the window shows less churn than
  `git log --follow` gives. On tometo-tub/tometo the three most-changed files showed 68, 66 and 40 commits against 112, 77
  and 58.
- The importer counts (fan-in and fan-out) that mark a file as costly to change are percentiles of your own project;
  no config key sets them.

## Why two presets

The complexity limits match those of `@oodour/eslint-plugin`'s strict presets and its `sonarjs` config, so both tools hold a
function to the same numbers there; `@oodour/eslint-plugin`'s recommended presets set no cyclomatic or cognitive limit. There is no
measured second set of complexity limits to back a lenient preset. The presets differ in one check instead, the
file-length limit. It is strict only because the limit OOdour takes from its sources is per class, not per file. The
recommended preset sets no length limit; pair it with ESLint's strict preset for the class limit. The strict preset adds
the 250-line backstop, which holds in four of the five repositories measured.
