import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  folderWith,
  outsideAnyRepository,
  repositoryWith,
} from './fixtures.ts';
import { measureFiles } from './measure.ts';

const unitMetricNames = [
  'complexity',
  'abc-size',
  'flog-score',
  'halstead-volume',
  'max-params',
];

test('each function gets a row with every unit metric that measures it, in source order', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function larger(a: number, b: number) {',
      '  return a > b ? a : b;',
      '}',
      'export class Box {',
      '  size = () => 1;',
      '}',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  const [measured] = measureFiles(root, false).files;
  assert.ok(measured);
  const [larger] = measured.functions;
  assert.ok(larger);

  assert.deepEqual(
    measured.functions.map((row) => [row['name'], row['line']]),
    [
      ["Function 'larger'", 1],
      ["Method 'size'", 5],
    ],
  );
  assert.deepEqual(Object.keys(larger), ['name', 'line', ...unitMetricNames]);
  assert.deepEqual(larger['complexity'], 2);
  assert.deepEqual(larger['max-params'], { count: 2, keys: 0 });
  assert.deepEqual(measured.classes, [
    {
      name: "Class 'Box'",
      line: 4,
      'class-lines': { code: 3, comments: 0, blank: 0 },
    },
  ]);
});

test('the findings of the file-wide metrics come with their lines, in line order', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function f(a: number, b: number) { return a + b; }',
      'export function g(a: number, b: number) { return a - b; }',
      'export function h(a: number, b: number) { return a * b; }',
      "export function k(x: string) { switch (x) { case 'a': return 1; case 'b': return 2; } return 0; }",
      "export function n(x: string) { switch (x) { case 'b': return 'B'; case 'a': return 'A'; } return ''; }",
      'export function draw(s: unknown) { if (s instanceof Dog) {} else if (s instanceof Cat) {} }',
      'export class Order { x = 1; total(o: Customer) { this.x; return o.a + o.b + o.c; } }',
      'export function show(on: boolean) { if (on) { return 1; } return 0; }',
      'export const peek = (o: { _secret: number }) => o._secret;',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  const [measured] = measureFiles(root, false).files;

  assert.deepEqual(measured?.findings, [
    { metric: 'data-clumps', line: 1, names: ['a', 'b'], lines: [1, 2, 3] },
    { metric: 'repeated-switches', line: 4, cases: "'a', 'b'", lines: [4, 5] },
    { metric: 'manual-dispatch', line: 6, subject: 's' },
    { metric: 'feature-envy', line: 7, name: 'o', count: 3, own: 1 },
    { metric: 'flag-argument', line: 8, name: 'on' },
    {
      metric: 'private-access',
      line: 9,
      member: '_secret',
      declared: 'underscored',
    },
  ]);
});

test('test files are left out, and a file the parser cannot read is named with where it stopped', (context) => {
  const root = folderWith(context, {
    'a.ts': 'export const a = 1;',
    'a.test.ts': 'export const t = 1;',
    'broken.ts': 'export const = ;',
  });
  outsideAnyRepository(context);

  const measured = measureFiles(root, false);

  assert.deepEqual(
    measured.files.map(({ file }) => file),
    ['a.ts'],
  );
  assert.deepEqual(measured.leftOut.notParsed, [
    'broken.ts:1:13 Variable declaration expected.',
  ]);
});

test('a trusted repository adds the types, and names a file no project holds as measured without them', (context) => {
  const root = repositoryWith(context, [
    {
      'tsconfig.json': '{ "include": ["src"] }',
      'src/a.ts': [
        'interface Address { city: string }',
        'interface Customer { address: Address }',
        'interface Order { customer: Customer }',
        'export const city = (o: Order) => o.customer.address.city;',
      ].join('\n'),
      'other/b.ts': 'export const b = (o: { a: { b: 1 } }) => o.a.b;',
    },
  ]);

  const measured = measureFiles(root, true);

  assert.equal(measured.trusted, true);
  assert.deepEqual(measured.leftOut.untyped, ['other/b.ts']);
  assert.deepEqual(
    measured.files.map(({ file, findings }) => [
      file,
      findings.map(({ metric }) => metric),
    ]),
    [
      ['other/b.ts', []],
      ['src/a.ts', ['type-hopping-chain']],
    ],
  );
});

test('a repository not trusted gets no types, so no type-hopping chain, and reads no tsconfig.json', (context) => {
  const root = repositoryWith(context, [
    {
      'tsconfig.json': '{ "extends": "./missing.json" }',
      'a.ts': 'interface A { b: { c: 1 } }\nexport const c = (a: A) => a.b.c;',
    },
  ]);

  const measured = measureFiles(root, false);

  assert.deepEqual(
    [measured.trusted, measured.leftOut.untyped, measured.files[0]?.findings],
    [false, [], []],
  );
});
