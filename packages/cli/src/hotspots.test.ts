import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { rankHotSpots } from '@oodour/core';
import {
  fileMeasures as measures,
  folderWith,
  outsideAnyRepository,
  partialCloneOf,
  repositoryWith,
  writeFiles,
} from './fixtures.ts';
import { uncountedHistory } from './history.ts';
import { measureTrustedScope, measureUntrustedScope } from './hotspots.ts';
import { renderHotspots } from './hotspots-report.ts';
import { nodeHost } from './host.ts';

// A store with its tests, a file that uses it through a re-export, and a second commit that changes the store.
const storeCommits = [
  {
    'src/store.ts':
      'export class Store {\n  get(a: number) {\n    return a > 0 ? a : 0;\n  }\n}',
    'src/app.ts':
      "import { Store } from './index';\nexport const store = new Store();",
    'src/app.test.ts': "import { Store } from './store';",
    'src/store.test.ts': "import { Store } from './store';",
    'src/index.ts': "export * from './store';",
  },
  {
    'src/store.ts':
      'export class Store {\n  get(a: number) {\n    return a > 1 ? a : 1;\n  }\n}',
  },
];

test("measuring a scope joins each production file's commits, dependents, largest function and classes", (context) => {
  const root = repositoryWith(context, storeCommits);
  writeFiles(root, { 'src/draft.ts': 'export const draft = 1;' });

  const measured = measureTrustedScope(root, '12 months ago', nodeHost);

  assert.deepEqual(
    measured.files.toSorted((a, b) => a.file.localeCompare(b.file)),
    [
      measures('src/app.ts', { commits: 1, concreteClassesNamed: ['Store'] }),
      measures('src/draft.ts'),
      measures('src/store.ts', {
        commits: 2,
        dependents: { production: 1, test: 2 },
        largest: { name: "Method 'get'", line: 2, complexity: 2 },
        exportsConcreteClass: true,
      }),
    ],
  );
  assert.deepEqual(measured.reexportsOnly, ['src/index.ts']);
});

test('a trusted scope inside a repository counts only the importers inside the scope as dependents', (context) => {
  const root = repositoryWith(context, [
    {
      'src/lib/a.ts': 'export const a = 1;',
      'src/lib/c.ts': "import { a } from './a';\nexport const c = a;",
      'src/b.ts': "import { a } from './lib/a';\nexport const b = a;",
    },
  ]);

  const measured = measureTrustedScope(
    join(root, 'src', 'lib'),
    '12 months ago',
    nodeHost,
  );

  assert.deepEqual(
    measured.files.find(({ file }) => file === 'src/lib/a.ts')?.dependents,
    { production: 1, test: 0 },
  );
});

test('a scope that is a test folder holds no production file, trusted or not', (context) => {
  const root = repositoryWith(context, [
    {
      'tests/a.ts': 'export const a = 1;',
      'tests/b.ts': "import { a } from './a';\nexport const b = a;",
    },
  ]);
  const scope = join(root, 'tests');

  assert.deepEqual(
    [
      measureUntrustedScope(scope, nodeHost).files,
      measureTrustedScope(scope, '12 months ago', nodeHost).files,
    ],
    [[], []],
  );
});

test("a file's largest function is the first of its most complex ones", (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function one() {',
      '  return 1;',
      '}',
      'export function two(a: boolean) {',
      '  return a ? 1 : 0;',
      '}',
      'export function three(a: boolean) {',
      '  return a ? 1 : 0;',
      '}',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  assert.deepEqual(
    measureUntrustedScope(root, nodeHost).files.map(({ largest }) => largest),
    [{ name: "Function 'two'", line: 4, complexity: 2 }],
  );
});

test('of nested functions as complex as each other, the largest is the outer one, which starts first', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function outer(a: boolean) {',
      '  const inner = (b: boolean) => (b ? 1 : 0);',
      '  return a ? inner(a) : 0;',
      '}',
    ].join('\n'),
  });
  outsideAnyRepository(context);

  assert.deepEqual(
    measureUntrustedScope(root, nodeHost).files.map(({ largest }) => largest),
    [{ name: "Function 'outer'", line: 1, complexity: 2 }],
  );
});

test('of functions as complex as each other, the largest is the one that starts first, then the first by name', (context) => {
  const root = folderWith(context, {
    'a.ts': [
      'export function outer(a: boolean) {',
      '  const inner = (b: boolean) => (b ? 1 : 0);',
      '  return a ? inner(a) : 0;',
      '}',
    ].join('\n'),
    'b.ts':
      'export function b(x: boolean) { return x ? 1 : 0; } export function a(y: boolean) { return y ? 1 : 0; }',
  });
  outsideAnyRepository(context);

  assert.deepEqual(
    measureUntrustedScope(root, nodeHost).files.map(({ largest }) => largest),
    [
      { name: "Function 'outer'", line: 1, complexity: 2 },
      { name: "Function 'a'", line: 1, complexity: 2 },
    ],
  );
});

test('a file the parser cannot read is left out and named with where it stopped', (context) => {
  const root = repositoryWith(context, [
    { 'a.ts': 'export const a = 1;', 'broken.ts': 'function (\n' },
  ]);

  const { files, parseErrors } = measureTrustedScope(
    root,
    '12 months ago',
    nodeHost,
  );

  assert.deepEqual(
    files.map(({ file }) => file),
    ['a.ts'],
  );
  assert.match(parseErrors.join('\n'), /^broken\.ts:1:\d+ /);
});

test('outside a repository there is no history and the report shows no commit counts', (context) => {
  const root = folderWith(context, { 'a.ts': 'export const a = 1;' });
  outsideAnyRepository(context);

  const measured = measureTrustedScope(root, '12 months ago', nodeHost);
  const report = renderHotspots(
    root,
    '12 months ago',
    measured,
    rankHotSpots(measured.files, 30),
  );

  assert.deepEqual(measured.history, uncountedHistory('no repository'));
  assert.deepEqual(
    measured.files.map(({ commits }) => commits),
    [0],
  );
  assert.match(
    report,
    /\nHistory: no Git repository, or git is not installed, so no commit counts, and no file counts as often changed\.\n/,
  );
  assert.match(report, /\n\| a\.ts \| - \| 0, 0 \|/);
});

test('a folder not trusted is still named as outside any repository when no .git is above it', (context) => {
  const root = folderWith(context, { 'lib/a.ts': 'export const a = 1;' });
  outsideAnyRepository(context);

  assert.deepEqual(
    [
      measureUntrustedScope(join(root, 'lib'), nodeHost).history,
      measureUntrustedScope(repositoryWith(context, []), nodeHost).history,
    ],
    [uncountedHistory('no repository'), uncountedHistory('untrusted')],
  );
});

test('the report names what the walk did not enter, so the reader leaves it unread', (context) => {
  const outside = folderWith(context, { 'x.ts': 'export const x = 1;' });
  const root = folderWith(context, { 'a.ts': 'export const a = 1;' });
  symlinkSync(outside, join(root, 'linked'), 'junction');
  outsideAnyRepository(context);

  const measured = measureUntrustedScope(root, nodeHost);

  assert.match(
    renderHotspots(
      root,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    /\nLeft out, not entered \(links, folders it may not list, names ending in a dot or a space, other repositories\): linked\.\n/,
  );
});

const ignoredBy =
  'Left out, ignored by \\.gitignore files and \\.git/info/exclude, committed files too \\(the global excludes file, ' +
  "core\\.excludesFile, and a linked work tree's exclude file are not read\\): ";

test('a listing that applied ignore files names the folders they left out, also when Git could not run on a trusted folder', (context) => {
  const root = folderWith(context, {
    '.gitignore': 'dist/\n',
    'dist/a.ts': 'export const a = 1;',
    'lib/.gitignore': 'out/\n',
    'lib/out/c.ts': 'export const c = 1;',
    'lib/b.ts': 'export const b = 1;',
  });
  mkdirSync(join(root, '.git'));

  const measured = measureTrustedScope(root, '12 months ago', nodeHost);

  assert.match(
    renderHotspots(
      root,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    new RegExp(
      `\\n${ignoredBy}the folders dist, lib/out, and the files they match\\.\\n`,
    ),
  );
});

test('one ignored folder is named as one folder', (context) => {
  const root = folderWith(context, {
    '.gitignore': 'gen/\n',
    'gen/a.ts': '',
    'b.ts': 'export const b = 1;',
  });
  mkdirSync(join(root, '.git'));

  const measured = measureUntrustedScope(root, nodeHost);

  assert.match(
    renderHotspots(
      root,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    new RegExp(`\\n${ignoredBy}the folder gen, and the files they match\\.\\n`),
  );
});

test('a listing in a repository with no ignore file still says what it does not read', (context) => {
  const root = folderWith(context, { 'a.ts': 'export const a = 1;' });
  mkdirSync(join(root, '.git'));

  const measured = measureUntrustedScope(root, nodeHost);

  assert.match(
    renderHotspots(
      root,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    new RegExp(`\\n${ignoredBy}the files they match\\.\\n`),
  );
});

test('a scope inside an ignored folder says so, since its table is empty', (context) => {
  const root = folderWith(context, {
    '.gitignore': 'vendor/\n',
    'vendor/x/a.ts': 'export const a = 1;',
  });
  mkdirSync(join(root, '.git'));
  const scope = join(root, 'vendor', 'x');

  const measured = measureUntrustedScope(scope, nodeHost);

  assert.match(
    renderHotspots(
      scope,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    /\nLeft out, ignored: the whole scope, which lies in a folder the repository's ignore files ignore\.\n/,
  );
});

test('a full history is stated as such', (context) => {
  const root = repositoryWith(context, [{ 'a.ts': 'export const a = 1;' }]);

  const measured = measureTrustedScope(root, '12 months ago', nodeHost);

  assert.match(
    renderHotspots(
      root,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    /\nHistory: the full history of the period\.\n/,
  );
});

test('a treeless clone shows no commit counts and says why', (context) => {
  const clone = partialCloneOf(
    context,
    repositoryWith(context, [
      { 'a.ts': 'export const a = 1;' },
      { 'a.ts': 'export const a = 2;' },
    ]),
    'tree:0',
  );

  const measured = measureTrustedScope(clone, '12 months ago', nodeHost);
  const report = renderHotspots(
    clone,
    '12 months ago',
    measured,
    rankHotSpots(measured.files, 30),
  );

  assert.match(
    report,
    /\nHistory: a treeless clone, whose older commits name no files without fetching, so no commit counts, and no file counts as often changed\.\n/,
  );
  assert.match(report, /\n\| a\.ts \| - \|/);
});

test("a partial clone's history says renames are not followed", (context) => {
  const clone = partialCloneOf(
    context,
    repositoryWith(context, [{ 'a.ts': 'export const a = 1;' }]),
  );

  const measured = measureTrustedScope(clone, '12 months ago', nodeHost);

  assert.match(
    renderHotspots(
      clone,
      '12 months ago',
      measured,
      rankHotSpots(measured.files, 30),
    ),
    /\nHistory: a partial clone, so renames are not followed and a renamed file's older commits count for its old path\.\n/,
  );
});
