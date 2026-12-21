import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  folderWith,
  outsideAnyRepository,
  repositoryWith,
} from './fixtures.ts';
import {
  type MeasuredFile,
  measureTrustedFiles,
  measureUntrustedFiles,
} from './measure.ts';
import { nodeHost } from './host.ts';

test('measuring a scope that is a test folder measures no production file, trusted or not', (context) => {
  const root = repositoryWith(context, [
    { 'tests/a.ts': 'export const a = 1;' },
  ]);
  const scope = join(root, 'tests');

  assert.deepEqual(
    [
      measureUntrustedFiles(scope, nodeHost).files,
      measureTrustedFiles(scope, nodeHost).files,
    ],
    [[], []],
  );
});

const unitMetricNames = [
  'complexity',
  'abc-size',
  'flog-score',
  'halstead-volume',
  'max-params',
];

// The measures of a.ts with these lines, alone in a folder outside any repository.
function measuredLines(
  context: TestContext,
  lines: readonly string[],
): MeasuredFile | undefined {
  const root = folderWith(context, { 'a.ts': lines.join('\n') });
  outsideAnyRepository(context);

  return measureUntrustedFiles(root, nodeHost).files[0];
}

const functionAndClass = [
  'export function larger(a: number, b: number) {',
  '  return a > b ? a : b;',
  '}',
  'export class Box {',
  '  size = () => 1;',
  '}',
];

const boxRow = {
  name: "Class 'Box'",
  line: 4,
  'class-lines': { code: 3, comments: 0, blank: 0 },
};

test('each function gets a row with every unit metric that measures it, in source order', (context) => {
  const measured = measuredLines(context, functionAndClass);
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
  assert.deepEqual(measured.classes, [boxRow]);
});

test('an overload signature, which only some metrics measure, and a nested function keep their place in source order', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function outer() {',
      '  function inner() {}',
      '  return inner;',
      '}',
      'export function pick(a: string): string;',
      'export function pick(a: number): number;',
      'export function pick(a: unknown) {',
      '  return a;',
      '}',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  const [measured] = measureUntrustedFiles(root, nodeHost).files;

  assert.deepEqual(
    measured?.functions.map((row) => [row['name'], row['line']]),
    [
      ["Function 'outer'", 1],
      ["Function 'inner'", 2],
      ["Function 'pick'", 5],
      ["Function 'pick'", 6],
      ["Function 'pick'", 7],
    ],
  );
});

// One line for each file-wide metric to find something on.
const fileWideFindings = [
  'export const peek = (o: { _secret: number }) => o._secret;',
  'export function f(a: number, b: number) { return a + b; }',
  'export function g(a: number, b: number) { return a - b; }',
  'export function h(a: number, b: number) { return a * b; }',
  "export function k(x: string) { switch (x) { case 'a': return 1; case 'b': return 2; } return 0; }",
  "export function n(x: string) { switch (x) { case 'b': return 'B'; case 'a': return 'A'; } return ''; }",
  'export function draw(s: unknown) { if (s instanceof Dog) {} else if (s instanceof Cat) {} }',
  'export class Order { x = 1; total(o: Customer) { this.x; return o.a + o.b + o.c; } }',
  'export function show(on: boolean) { if (on) { return 1; } return 0; }',
  'export function walk(enter?: () => void) { enter?.(); }',
];

// What each file-wide metric finds in those lines, in line order.
const fileWideResults = [
  {
    metric: 'private-access',
    line: 1,
    member: '_secret',
    declared: 'underscored',
  },
  { metric: 'data-clumps', line: 2, names: ['a', 'b'], lines: [2, 3, 4] },
  { metric: 'repeated-switches', line: 5, cases: "'a', 'b'", lines: [5, 6] },
  { metric: 'manual-dispatch', line: 7, subject: 's' },
  { metric: 'feature-envy', line: 8, name: 'o', count: 3, own: 1 },
  { metric: 'flag-argument', line: 9, name: 'on' },
  { metric: 'message-probe', line: 10, subject: 'enter' },
];

test('the results of the file-wide metrics come with their lines, in line order', (context) => {
  const measured = measuredLines(context, fileWideFindings);

  assert.deepEqual(measured?.fileMetrics, fileWideResults);
});

test('an overload signature and a nested function take their place in source order', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function f(a: string): string;',
      'export function f(a: unknown) {',
      '  const g = () => a;',
      '  return g();',
      '}',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  const [measured] = measureUntrustedFiles(root, nodeHost).files;

  assert.deepEqual(
    measured?.functions.map((row) => [row['line'], Object.keys(row).length]),
    [
      [1, 3],
      [2, 7],
      [3, 7],
    ],
  );
});

test('test files are left out, and a file the parser cannot read is named with where it stopped', (context) => {
  const root = folderWith(context, {
    'a.ts': 'export const a = 1;',
    'a.test.ts': 'export const t = 1;',
    'broken.ts': 'export const = ;',
  });
  outsideAnyRepository(context);

  const measured = measureUntrustedFiles(root, nodeHost);

  assert.deepEqual(
    measured.files.map(({ file }) => file),
    ['a.ts'],
  );
  assert.deepEqual(measured.leftOut.notParsed, [
    'broken.ts:1:13 Variable declaration expected.',
  ]);
});

// A project that holds src/a.ts, with a chain only types can see and a private member read from outside, and leaves
// out other/b.ts.
const typedProject = {
  'tsconfig.json': '{ "include": ["src"] }',
  'src/a.ts': [
    'interface Address { city: string }',
    'interface Customer { address: Address }',
    'interface Order { customer: Customer }',
    'export const city = (o: Order) => o.customer.address.city;',
    'export class Account {',
    '  // the balance',
    '  private balance = 0;',
    '}',
    'export const peek = (a: Account) => a.balance;',
    'interface Spec { limit?: number }',
    'export const first = (s: Spec) => s.limit ?? 1;',
    'export const again = (s: Spec) => s.limit ?? 1;',
  ].join('\n'),
  'other/b.ts': 'export const b = (o: { a: { b: 1 } }) => o.a.b;',
};

// The typed src/a.ts sees that Account's balance is private, and counts its comment line.
function assertTypedAccount(typed: MeasuredFile): void {
  const [account] = typed.classes;
  assert.ok(account);
  assert.deepEqual(typed.fileMetrics[1], {
    metric: 'private-access',
    line: 9,
    member: 'balance',
    declared: 'non-public',
  });
  assert.deepEqual(account['class-lines'], {
    code: 3,
    comments: 1,
    blank: 0,
  });
}

test('a trusted repository adds the types, and names a file no project holds as measured without them', (context) => {
  const root = repositoryWith(context, [typedProject]);

  const measured = measureTrustedFiles(root, nodeHost);
  const typed = measured.files.find(({ file }) => file === 'src/a.ts');
  assert.ok(typed);

  assert.equal(measured.trusted, true);
  assert.deepEqual(measured.leftOut.ignored, undefined);
  assert.deepEqual(measured.leftOut.untyped, [
    {
      file: 'other/b.ts',
      reason: `${join(root, 'other', 'b.ts')} was not found by the project service. Consider either including it in the tsconfig.json or including it in allowDefaultProject.`,
    },
  ]);
  assert.deepEqual(
    measured.files.map(({ file, fileMetrics }) => [
      file,
      fileMetrics.map(({ metric }) => metric),
    ]),
    [
      ['other/b.ts', []],
      [
        'src/a.ts',
        ['type-hopping-chain', 'private-access', 'repeated-default'],
      ],
    ],
  );
  assertTypedAccount(typed);
  assertTypedSpec(typed);
});

// The typed src/a.ts sees that both defaults belong to Spec's limit.
function assertTypedSpec(typed: MeasuredFile): void {
  assert.deepEqual(typed.fileMetrics[2], {
    metric: 'repeated-default',
    line: 11,
    type: 'Spec',
    key: 'limit',
    lines: [11, 12],
  });
}

test('a trusted repository lists a key of one type given a default in two files, not one given it twice in one file', (context) => {
  const root = repositoryWith(context, [
    {
      'tsconfig.json': '{ "include": ["src"] }',
      'src/spec.ts': [
        '// the options',
        'export interface Spec { limit?: number; size?: number }',
      ].join('\n'),
      'src/a.ts': [
        "import type { Spec } from './spec.ts';",
        'export const first = (s: Spec) => s.limit ?? 1;',
        'export const sized = (s: Spec) => s.size ?? 2;',
        'export const resized = (s: Spec) => s.size ?? 2;',
      ].join('\n'),
      'src/b.ts': [
        "import type { Spec } from './spec.ts';",
        '',
        'export const again = ({ limit = 1 }: Spec) => limit;',
      ].join('\n'),
    },
  ]);

  assert.deepEqual(measureTrustedFiles(root, nodeHost).acrossFiles, [
    {
      metric: 'repeated-default',
      type: 'Spec',
      key: 'limit',
      declared: 'src/spec.ts:2',
      sites: [
        { file: 'src/a.ts', line: 2 },
        { file: 'src/b.ts', line: 3 },
      ],
    },
  ]);
});

test('a key given a default twice in one file and once in another is listed with all three sites', (context) => {
  const root = repositoryWith(context, [
    {
      'tsconfig.json': '{ "include": ["src"] }',
      'src/spec.ts': 'export interface Spec { size?: number }',
      'src/a.ts': [
        "import type { Spec } from './spec.ts';",
        'export const sized = (s: Spec) => s.size ?? 2;',
        'export const resized = (s: Spec) => s.size ?? 2;',
      ].join('\n'),
      'src/b.ts': [
        "import type { Spec } from './spec.ts';",
        'export const again = ({ size = 2 }: Spec) => size;',
      ].join('\n'),
    },
  ]);

  assert.deepEqual(
    measureTrustedFiles(root, nodeHost).acrossFiles.map(({ key, sites }) => [
      key,
      sites.map(({ file }) => file),
    ]),
    [['size', ['src/a.ts', 'src/a.ts', 'src/b.ts']]],
  );
});

test('a repository not trusted gets no types, so no type-hopping chain, and reads no tsconfig.json', (context) => {
  const root = repositoryWith(context, [
    {
      'tsconfig.json': '{ "extends": "./missing.json" }',
      'a.ts': 'interface A { b: { c: 1 } }\nexport const c = (a: A) => a.b.c;',
    },
  ]);

  const measured = measureUntrustedFiles(root, nodeHost);

  assert.deepEqual(
    [
      measured.trusted,
      measured.leftOut.untyped,
      measured.files[0]?.fileMetrics,
      measured.acrossFiles,
    ],
    [false, [], [], []],
  );
});
