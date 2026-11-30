import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Linter } from 'eslint';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import plugin, { oodourRules } from './index.ts';

const packageRoot = join(import.meta.dirname, '..');
const typedFixture = join(packageRoot, 'tests', 'typed-fixture');

/**
 * The `ts` code blocks under a heading of a rule page, up to the next heading. The examples hold no line that starts
 * with `#` and a space, so a heading search cannot stop inside one.
 */
function blocksUnder(page: string, heading: string): readonly string[] {
  const start = page.indexOf(`\n${heading}\n`);

  if (start === -1) {
    return [];
  }

  const rest = page.slice(start + heading.length + 2);
  const end = rest.search(/^#{1,4} /m);

  return [
    ...(end === -1 ? rest : rest.slice(0, end)).matchAll(
      /^```ts\n([\s\S]*?)^```$/gm,
    ),
  ].map(([, code = '']) => code);
}

function ruleId(name: string): string {
  return `${plugin.meta.namespace}/${name}`;
}

/** The rule alone at its default options, with type information when its defaults need it to report. */
function configFor(name: string): ReturnType<typeof defineConfig> {
  const docs = oodourRules[name]?.meta.docs;
  const typed =
    docs?.requiresTypeChecking === true || docs?.defaultsNeedTypes === true;

  return defineConfig({
    files: ['**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: typed
        ? { projectService: true, tsconfigRootDir: typedFixture }
        : {},
    },
    plugins: { [plugin.meta.namespace]: plugin },
    rules: { [ruleId(name)]: 'error' },
  });
}

/** What the rule reports on the code with its default options, after checking that the code parses. */
function reportsOf(name: string, code: string): readonly string[] {
  const id = ruleId(name);
  const config = configFor(name);
  const messages = new Linter({ cwd: packageRoot }).verify(
    code,
    config,
    join(typedFixture, 'file.ts'),
  );

  assert.deepEqual(
    messages
      .filter(({ fatal }) => fatal === true)
      .map(({ message }) => message),
    [],
    `the example does not parse:\n${code}`,
  );

  return messages
    .filter(({ ruleId }) => ruleId === id)
    .map(({ message }) => message);
}

function testFilesSentence(
  skipsTestFiles: boolean,
  companion: string | undefined,
): string {
  if (companion !== undefined) {
    return `The \`${companion}\` config runs this rule on test files too.`;
  }

  return skipsTestFiles
    ? 'The presets turn this rule off in test files and declaration files.'
    : 'The presets also run this rule on test files.';
}

for (const [name, rule] of Object.entries(oodourRules)) {
  const page = readFileSync(
    join(packageRoot, 'docs', 'rules', `${name}.md`),
    'utf8',
  ).replaceAll('\r\n', '\n');
  const incorrect = blocksUnder(page, '#### Incorrect');
  const correct = blocksUnder(page, '#### Correct');

  describe(`the ${name} page`, () => {
    test('names the concept and says whether the presets check test files', () => {
      const { concept, skipsTestFiles = false, companion } = rule.meta.docs;

      assert.ok(page.includes(concept), `it does not mention ${concept}`);
      assert.ok(
        page.includes(
          `## Test files\n\n${testFilesSentence(skipsTestFiles, companion)}`,
        ),
        'its Test files section does not match skipsTestFiles',
      );
    });

    test('shows both incorrect and correct code', () => {
      assert.ok(incorrect.length > 0, 'no Incorrect example');
      assert.ok(correct.length > 0, 'no Correct example');
    });

    incorrect.forEach((code, index) => {
      test(`incorrect example ${String(index + 1)} is reported`, () => {
        assert.notDeepEqual(reportsOf(name, code), [], code);
      });
    });

    correct.forEach((code, index) => {
      test(`correct example ${String(index + 1)} is not reported`, () => {
        assert.deepEqual(reportsOf(name, code), [], code);
      });
    });
  });
}
