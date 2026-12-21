import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abcSize, complexity, defineMetric, type Metric } from '@oodour/core';
import * as parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { defineMetricRule } from './define-metric-rule.ts';
import { sizeRemedy } from './remedy.ts';

const docs = {
  description: 'Report each unit with its value',
  concept: 'Long Function',
  cures: ['Extract Function'],
  remedy: sizeRemedy,
  tier: 'strict',
} as const;

/** A rule that reports every unit of its metric with the value it measured. */
function reportingEach<TValue>(name: string, metric: Metric<TValue>) {
  return defineMetricRule<[], 'found', TValue>({
    name,
    metric,
    meta: {
      type: 'suggestion',
      docs,
      messages: { found: '{{value}}' },
      schema: [],
      defaultOptions: [],
    },
    check({ unit, value }, context) {
      context.report({
        node: unit.node,
        messageId: 'found',
        data: { value: JSON.stringify(value) },
      });
    },
  });
}

const rules = {
  abc: reportingEach('abc', abcSize),
  paths: reportingEach('paths', complexity),
};
const registered = { meta: { name: 'metric-rules' }, rules };
// Typed without `rules`, as the plugin's own default export is, so ESLint's `Plugin` type accepts it.
const metricRules: { readonly meta: { readonly name: string } } = registered;

function lint(
  enabled: readonly (keyof typeof rules)[],
  code: string,
): string[] {
  return new Linter()
    .verify(code, [
      {
        files: ['**'],
        languageOptions: { parser },
        plugins: { m: metricRules },
        rules: Object.fromEntries(
          enabled.map((rule) => [`m/${rule}`, 'error']),
        ),
      },
    ])
    .map(
      ({ ruleId, message, line }) =>
        `${String(line)} ${String(ruleId)} ${message.split(' No automatic')[0] ?? ''}`,
    );
}

test('two metric rules on one file each report their own metric', () => {
  const code =
    'function f(p) {\n  return p ? g() : 2;\n}\nclass A { x = 1 ?? 2; }';

  assert.deepEqual(lint(['abc', 'paths'], code), [
    '1 m/abc {"assignments":0,"sends":1,"conditions":2}',
    '1 m/paths 2',
    '4 m/paths 2',
  ]);
});

/**
 * typescript-eslint's parser, with the file's first statement moved into a `Wrapper` node, as a template parser holds
 * script. Its visitor keys name `inner` only; `shadow` holds a function that is not part of the file's code.
 */
const wrappingParser = {
  parseForESLint(
    code: string,
    options: Parameters<typeof parser.parseForESLint>[1],
  ) {
    const result = parser.parseForESLint(code, options);
    const [statement] = result.ast.body;
    const shadow = parser.parseForESLint(
      'function g(b) { return b ?? 2; }',
      options,
    ).ast.body[0];
    const wrapper = {
      type: 'Wrapper',
      inner: statement,
      shadow,
      parent: result.ast,
      range: statement?.range,
      loc: statement?.loc,
    };

    Reflect.set(statement ?? {}, 'parent', wrapper);
    Reflect.set(result.ast.body, 0, wrapper);

    return {
      ...result,
      visitorKeys: { ...result.visitorKeys, Wrapper: ['inner'] },
    };
  },
};

test("a metric rule walks a parser's own node types by the parser's visitor keys", () => {
  const messages = new Linter()
    .verify('function f(a) { return a ?? 1; }', [
      {
        files: ['**'],
        languageOptions: { parser: wrappingParser },
        plugins: { m: metricRules },
        rules: { 'm/paths': 'error' },
      },
    ])
    .map(
      ({ line, message }) => `${String(line)} ${message.split(' No')[0] ?? ''}`,
    );

  assert.deepEqual(messages, ['1 2']);
});

test('linting the same source again with another metric rule measures that metric too', () => {
  const linter = new Linter();
  const config = (rule: keyof typeof rules) => [
    {
      files: ['**'],
      languageOptions: { parser },
      plugins: { m: metricRules },
      rules: { [`m/${rule}`]: 'error' as const },
    },
  ];

  linter.verify('function f(p) { return p ? 1 : 2; }', config('abc'));

  assert.deepEqual(
    linter
      .verify(linter.getSourceCode(), config('paths'))
      .map(({ message }) => message.split(' No automatic')[0]),
    ['2'],
  );
});

test('two metric rules on one file share one walk', () => {
  const visits: string[] = [];
  const tracing = (label: string): Metric<number> =>
    defineMetric({
      name: label,
      needs: 'syntax',
      units: ['function'],
      open: () => 0,
      enter: (node) => {
        visits.push(`${label} ${node.type}`);
      },
      close: (): number | undefined => undefined,
    });
  const registeredTracers = {
    meta: { name: 'tracers' },
    rules: {
      a: reportingEach('a', tracing('a')),
      b: reportingEach('b', tracing('b')),
    },
  };
  const tracers: { readonly meta: { readonly name: string } } =
    registeredTracers;

  new Linter().verify('function f() { g(); }', [
    {
      files: ['**'],
      languageOptions: { parser },
      plugins: { t: tracers },
      rules: { 't/a': 'error', 't/b': 'error' },
    },
  ]);

  assert.deepEqual(visits.slice(0, 4), [
    'a FunctionDeclaration',
    'b FunctionDeclaration',
    'a Identifier',
    'b Identifier',
  ]);
});

test('a metric rule alone reports what it reports beside another', () => {
  assert.deepEqual(lint(['paths'], 'function f(p) { return p ? 1 : 2; }'), [
    '1 m/paths 2',
  ]);
});

/** A rule whose metric needs types and reports nothing. */
const typed = reportingEach(
  'typed',
  defineMetric({
    name: 'typed',
    needs: 'types',
    units: ['function'],
    open: () => 0,
    close: (): number | undefined => undefined,
  }),
);

test('a metric rule requires type checking exactly when its metric needs types', () => {
  assert.deepEqual(
    [typed, rules.abc, rules.paths].map(
      ({ meta }) => meta.docs.requiresTypeChecking,
    ),
    [true, false, false],
  );
});

test('a metric rule whose metric needs types fails on a file without type information, saying so', () => {
  const registeredTyped = { meta: { name: 'typed-rules' }, rules: { typed } };
  const typedRules: { readonly meta: { readonly name: string } } =
    registeredTyped;

  assert.throws(
    () =>
      new Linter().verify('function f() {}', [
        {
          files: ['**'],
          languageOptions: { parser },
          plugins: { t: typedRules },
          rules: { 't/typed': 'error' },
        },
      ]),
    /requires type information/,
  );
});

test('a disable comment silences a metric rule for its line', () => {
  assert.deepEqual(
    lint(['paths'], '// eslint-disable-next-line m/paths\nfunction f() {}'),
    [],
  );
});
