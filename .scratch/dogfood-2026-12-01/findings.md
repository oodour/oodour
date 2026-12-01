# Dogfood round, 2026-12-01

Lars, 2026-11-30: "When you're done, dogfood OOdour packages and plugin on the repo itself. Audit and triage all issues
then resolve survivors. Use the dogfooding as a feedback signal for package and plugin."

Inputs: the repository's own lint with OOdour's `recommended-type-checked` preset and Fallow health with the OOdour
preset (both run by `npm run check`), and five plugin audits (slim `claude -p`, Opus, the CLI copy of the plugin from
`nx run oodour:cli-copy`) on a clone of 086abf7 with `.claude/` removed: `packages/core/src`, `packages/cli/src`,
`packages/eslint-plugin/src`, `plugins/oodour/scripts`, `tools`. Each session cost $0.81 to $1.19 and took 2 to 3
minutes. Verdicts are Claude's; each claim marked measured was checked against the code at 086abf7.

## Package and plugin feedback

| Id | Finding | Verdict |
| --- | --- | --- |
| D1 | `@oodour/max-params` counts a destructured parameter of a named type per key, while the same parameter read as `event.a` counts one (found on Flog's `count`, a8d03f7). The rule page states both rules, so the behaviour is documented, but the two spellings of one dependency score differently. | For Lars: a change to a published rule's counting. Lars, 2026-12-01: "I'm fine with D1 but should the `f(o: Options)`, reading `o.a` and `o.b` count then also be 2 like `f(o)` with no type (or an inline object type), reading `o.a` and `o.b`?" Counting the named type per key in both spellings was tried and flagged 27 of the repository's functions, mostly factories taking a spec object; oracle answers on that shape (POODR Ch.3 and Ch.8, Refactoring 2e Ch.3, Ch.6, Ch.7, Ch.11) found it healthy. Lars, 2026-12-01, "1: OK" to the reverse: a named type counts as one, destructured or read; per key only for an untyped or inline-typed object. Fixed with ADR 0002's update of that date. Sources: POODR (Ch.3, keyword arguments trade an order dependency for one on names, one per key) and Refactoring 2e (Ch.3 and Ch.6, a parameter object cures the list's length, the gain comes when behaviour moves onto it), by oracle answers; ESLint and typescript-eslint count one per parameter, RuboCop and Reek one per keyword. |
| D2 | Fallow's health gate failed on six new functions over the preset's limit of 4 (42b33e5, c149411). The gate did its job. | Fixed in a8d03f7, 086abf7. |
| D3 | Two audit replies name the plugin's own reference files to the user (`variants-and-conditionals.md`, `changing-in-steps.md`); measured in the cli and scripts replies. Eval iteration 2 found the same; grader c4 now catches it, but no skill text tells the agent not to. | Fixed in dd407d5: the audit, review and explain skills state each cure in the reply and name no plugin file. The eval round for grader c4 waits for Lars's go-ahead. |
| D4 | Every audit ran untrusted although the prompt said "I trust it": the trusted command needs the user's approval, and a headless run cannot give it. Each reply said so and how to rerun. | Declined: the trust gate is meant to need the user's own approval, and the replies handled it. |
| D5 | The complex threshold moves with the scope (5 in the ESLint package, 7 in tools, 8 elsewhere), as the command's percentile rule intends; each reply stated it. | No change. |

## Code findings

| Id | Scope | Finding | Verdict |
| --- | --- | --- | --- |
| C1 | core | `['&&=', '||=', '??=']` written in abc-size, complexity and flog-score. | Declined: a language fact that cannot drift; the audit itself says not worth a change. |
| C2 | core | flag-argument and feature-envy keep their own unit stacks. | Declined: decided on 2026-11-30 (plan, 22:45Z); the audit also says wait for a third case. |
| C3 | core | `hotspots.ts` parses git log beside ranking. | Declined: one function with its own doc; the audit says leave it. |
| C4 | core | `thisOwner` (private-access) and `isFunctionExpression` (data-clumps) beside `functions.ts`. | Half fixed in 303a72e: data-clumps uses `isFunction`. `thisOwner` declined: it finds the function that owns `this`, which no shared check does. |
| C5 | cli, scripts | `hotspots.ts` asks whether history was counted in six places (Repeated Switches), and measures beside rendering. Both audits rank it first; 6 checks measured in each copy. | Fixed in 442c772: `history.ts` holds a counted and an uncounted history, identical in both copies. |
| C6 | cli | The metadata checks pass Git's folders under three names with the walked set and reader (Data Clump). | Deferred: one dependent, heavily mutation-tested; do it with the next change there. |
| C7 | cli | The error-code guard written three times. | Declined: the scripts audit found the sets differ by purpose. |
| C8 | cli | `command.ts` branches on the command name twice. | Declined until a third command. |
| C9 | eslint-plugin | `Remedy` has no home: create-rule, define-selector-rule and rule-testers each decide per kind; `sizeRemedy` lives in `wrap-rule.ts`, imported by 10 rules (measured). | Fixed in af6f6c6: `remedy.ts`. |
| C10 | eslint-plugin | `wrap-rule.ts` holds the remedy constant, upstream rule loading and wrapping. | Fixed in af6f6c6: `upstream-rule.ts`. |
| C11 | eslint-plugin | `Program:exit` in define-metric-rule mixes two levels. | Declined: contained and tested; the audit ranks it last. |
| C12 | scripts | `modules.ts` holds import resolution beside parsing; `readModules` is long. | Deferred: three copies (core, cli, scripts) until the plugin calls the CLI; do it once then. |
| C13 | tools | Run-file names and `eval_metadata.json` parsing spread over four eval scripts (Shotgun Surgery); 23 sites measured. | Fixed in df3743a: `eval-layout.ts` names every run file and holds `EvalMetadata` with one writer and one parser. |
| C14 | tools | `isRecord` beside the layout; a second copy in eval-summary. | Fixed in df3743a: `json-values.ts`. |
| C15 | repository | Fallow's health baseline holds 157 moderate-complexity findings. | Deferred: a backlog the baseline already gates against growth; the audits rank none of them first. |
