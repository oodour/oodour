# @oodour/eslint-plugin

ESLint rules and presets that point at object-oriented design problems in JavaScript and TypeScript, such as long
functions, long parameter lists, flag arguments, switches that repeat and code that reaches into another object. Each rule
reports with a stop-and-look message on one line that names the concept, what it found and the cure. Every rule the
presets turn on reports at `error`, so a person or a coding agent must decide: change the code, or turn the rule off
with a comment that says why.

A report reads like this:

```text
Stop and look: Feature Envy, the method 'rate' uses no state of its object. Look at whose data it reads. Cure: Move
Function to that object, or to a module function for a pure calculation; keep `static` only for a method that builds
an instance. No automatic change: the method's new home is a design choice.
```

It names the design problem (here the Feature Envy smell), says what to look at, and names the cure. A cure is
most often a named refactoring, such as Move Function or Extract Function, from the refactoring catalogue
([refactoring.com/catalog](https://refactoring.com/catalog/)); a few are design practices instead, such as
Dependency Injection. The last sentence says whether ESLint can fix it for you.

The other OOdour packages: `@oodour/cli` lists the files of a project to look at first, `@oodour/fallow-config` holds
Fallow presets with the same complexity limits, `@oodour/test-metrics` reports untested code from a Vitest or
`node:test` run, and `@oodour/core` holds the metrics for a tool of your own.

The rules measure with the OOdour metrics core (`@oodour/core`), the same code the OOdour plugin's audit uses, so a
lint run and an audit count the same things.

## Install

```sh
npm install --save-dev @oodour/eslint-plugin eslint typescript typescript-eslint @typescript-eslint/eslint-plugin @eslint-community/eslint-plugin-eslint-comments
```

The plugin needs ESLint 10, TypeScript 4.8.4 up to 6.0, typescript-eslint 8.72.1 or later within 8, and Node.js 22.18 or
later. The presets register the `@typescript-eslint` and `@eslint-community/eslint-comments` plugins themselves, from
the copies you install.

## Use a preset

```ts
// eslint.config.ts
import oodour from '@oodour/eslint-plugin';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { files: ['**/*.ts'], extends: [tseslint.configs.base] },
  oodour.configs.recommended,
);
```

The presets set no parser and no `files`. ESLint lints only `.js`, `.mjs` and `.cjs` files unless a config names other
files. For TypeScript, name the files and use the typescript-eslint parser, as above. For JavaScript alone,
`defineConfig(oodour.configs.recommended)` is enough. The strict presets turn on `class-methods-use-this`, which needs
the typescript-eslint parser for JavaScript files too, so name `**/*.js` in the first config object as well.

There are four presets, in two tiers, each with and without type information:

| Preset | What it turns on |
| --- | --- |
| `recommended` | The rules whose reports are worth acting on in most code, that report without type information |
| `recommended-type-checked` | `recommended` plus the recommended rules that need type information, or report fully only with it |
| `strict` | Every rule that reports without type information, with the tighter limits |
| `strict-type-checked` | Every rule, with the tighter limits |

"Every rule" leaves out `cognitive-complexity`, which only the `sonarjs` config turns on.

Start with `recommended`, or `recommended-type-checked` when your ESLint setup already has type information. On an
existing codebase the first run reports at `error` in many places. To adopt a preset there, record the current reports
with ESLint's bulk suppressions (`eslint --suppress-all`) and fix them over time; new code is held to the rules at once.

`recommendedTypeChecked` and `strictTypeChecked` are the same presets under camelCase names. A type-checked preset needs
the typescript-eslint parser with type information, for example:

```ts
import oodour from '@oodour/eslint-plugin';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  tseslint.configs.base,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  oodour.configs['recommended-type-checked'],
);
```

Every preset also:

- turns on, at `error`, some existing rules of ESLint and typescript-eslint that point at the same problems;
- turns off each existing rule that one of the rules it turns on replaces, so one problem is reported once. A limit
  of your own, such as `complexity: ['error', 10]`, stays on under a preset that does not turn on this plugin's
  `complexity`;
- turns off the existing rules whose advice works against these rules, such as one that tells you to make a method
  `static` where moving it to the object whose data it uses is the cure;
- requires a description on every comment that turns a rule off.

The rules that judge a design choice of production code, such as a flag argument or a switch repeated across a file,
stay off in test files (`*.test.*`, `*.spec.*`, `__tests__/`, `test/`, `tests/`, `spec/`, `e2e/`) and in declaration
files. The size and complexity limits stay on there, since a test is code a person reads. The exception is
`max-lines-per-function`, because a test writes its expected values out in full and so is long by design. Each rule's
page says which of the two it is.

### Other configs

- `conflicts`: only the existing rules turned off because they work against these rules, for a setup of your own.
- `unicorn`, `functional`: rules of eslint-plugin-unicorn and eslint-plugin-functional that point at the same
  problems. Register that plugin under its usual name first; `functional` needs type information.
- `sonarjs`: this plugin's `cognitive-complexity` rule, which runs eslint-plugin-sonarjs's rule under its own message.
  Install eslint-plugin-sonarjs; it need not be registered.

These three configs do not follow the tiers: each turns on every rule it holds, those of the strict tier included.
Beside `recommended` they add `unicorn/no-array-splice`, `functional/immutable-data` and `cognitive-complexity` at
its strict limit of 4. Turn off any of them you do not want after the config.

```ts
import oodour from '@oodour/eslint-plugin';
import { defineConfig } from 'eslint/config';
import unicorn from 'eslint-plugin-unicorn';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { files: ['**/*.ts'], extends: [tseslint.configs.base], plugins: { unicorn } },
  oodour.configs.recommended,
  oodour.configs.unicorn,
  oodour.configs.sonarjs,
);
```

To change a limit, set the rule again after the preset:

```ts
export default defineConfig(
  { files: ['**/*.ts'], extends: [tseslint.configs.base] },
  oodour.configs.recommended,
  { rules: { '@oodour/max-params': ['error', { max: 5 }] } },
);
```

## Rules

Each rule ID starts with `@oodour/`. Each rule's page names the design problem it points at, shows code it reports and
code it accepts, and says whether it checks test files.

<!-- begin auto-generated rules list -->

💼 [Configurations](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset) enabled in.\
✅ Set in the `recommended` [configuration](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset).\
☑️ Set in the `recommended-type-checked` [configuration](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset).\
🔒 Set in the `strict` [configuration](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset).\
🔐 Set in the `strict-type-checked` [configuration](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset).\
💭 Requires [type information](https://typescript-eslint.io/linting/typed-linting).\
⚙️ Has configuration options.

| Name                                                                                                                             | Description                                                                                                                       | 💼         | 💭 | ⚙️ |
| :------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :--------- | :- | :- |
| [abc-size](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/abc-size.md)                             | Report a function whose ABC size is above the limit                                                                               | ✅ ☑️ 🔒 🔐 |    | ⚙️ |
| [class-methods-use-this](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/class-methods-use-this.md) | Report a class method that uses no state of its object                                                                            | 🔒 🔐      |    | ⚙️ |
| [cognitive-complexity](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/cognitive-complexity.md)     | Report a function that is harder to follow than allowed, by its cognitive complexity                                              |            |    | ⚙️ |
| [complexity](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/complexity.md)                         | Report a function with more paths through it than allowed                                                                         | 🔒 🔐      |    | ⚙️ |
| [data-clumps](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/data-clumps.md)                       | Report a group of parameters that travels together through three or more functions of one scope                                   | 🔒 🔐      |    |    |
| [feature-envy](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/feature-envy.md)                     | Report a method that uses another object more than its own                                                                        | 🔒 🔐      |    |    |
| [flag-argument](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/flag-argument.md)                   | Report a parameter whose value the function branches on to pick which logic runs                                                  | ✅ ☑️ 🔒 🔐 |    |    |
| [flog-score](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/flog-score.md)                         | Report a function whose Flog score is above the limit                                                                             | ✅ ☑️ 🔒 🔐 |    | ⚙️ |
| [halstead-volume](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/halstead-volume.md)               | Report a function whose Halstead volume is above the limit                                                                        | ✅ ☑️ 🔒 🔐 |    | ⚙️ |
| [manual-dispatch](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/manual-dispatch.md)               | Report an if chain that picks what to do by testing which class an object is                                                      | 🔒 🔐      |    |    |
| [max-class-lines](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/max-class-lines.md)               | Report a class with more lines than allowed, not counting blank lines and comments                                                | 🔒 🔐      |    | ⚙️ |
| [max-depth](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/max-depth.md)                           | Report blocks nested deeper than allowed                                                                                          | 🔒 🔐      |    | ⚙️ |
| [max-lines-per-function](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/max-lines-per-function.md) | Report a function with more lines than allowed, not counting blank lines and comments                                             | 🔒 🔐      |    | ⚙️ |
| [max-params](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/max-params.md)                         | Report a function that depends on more values than allowed, counting the keys read from an untyped or inline-typed options object | ✅ ☑️ 🔒 🔐 |    | ⚙️ |
| [max-statements](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/max-statements.md)                 | Report a function with more statements than allowed                                                                               | 🔒 🔐      |    | ⚙️ |
| [message-probe](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/message-probe.md)                   | Report a message sent only after asking whether the collaborator has it                                                           | 🔒 🔐      |    |    |
| [module-let](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/module-let.md)                         | Report a let in the body of a module                                                                                              | 🔒 🔐      |    |    |
| [new-collaborator](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/new-collaborator.md)             | Report a method or field initializer that creates its own collaborator                                                            | 🔒 🔐      |    |    |
| [optional-collaborator](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/optional-collaborator.md)   | Report optional chaining on a field of `this`                                                                                     | 🔒 🔐      |    |    |
| [optional-private-field](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/optional-private-field.md) | Report an optional #private field                                                                                                 | 🔒 🔐      |    |    |
| [private-access](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/private-access.md)                 | Report code that reaches into another object's private member                                                                     | ☑️ 🔒 🔐   |    | ⚙️ |
| [repeated-default](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/repeated-default.md)             | Report a key of a named type given a default in more than one place of a file                                                     | ☑️ 🔐      | 💭 |    |
| [repeated-switches](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/repeated-switches.md)           | Report switches in one file that choose among the same cases                                                                      | ✅ ☑️ 🔒 🔐 |    |    |
| [switch-on-kind](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/switch-on-kind.md)                 | Report a switch on an object's kind tag                                                                                           | 🔒 🔐      |    |    |
| [type-hopping-chain](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/docs/rules/type-hopping-chain.md)         | Report a chain that steps through more distinct types than allowed                                                                | 🔐         | 💭 | ⚙️ |

<!-- end auto-generated rules list -->

A rule that needs no type information still uses it when the parser has it: `private-access`, for example, then also
reports members TypeScript declares `private` or `protected`.

## License

MIT
