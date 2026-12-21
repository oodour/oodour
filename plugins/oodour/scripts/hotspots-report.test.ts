import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileMeasures as measures } from './fixtures.ts';
import { countedHistory, uncountedHistory } from './history.ts';
import type { Measured } from './hotspots.ts';
import { rankHotSpots } from './hotspots-ranking.ts';
import { renderHotspots } from './hotspots-report.ts';

const reportFiles = [
  measures('src/store.ts', {
    commits: 3,
    dependents: { production: 1, test: 2 },
    largest: { name: "Method 'get'", line: 2, complexity: 7 },
    exportsConcreteClass: true,
    concreteClassesNamed: ['Clock', 'Ledger'],
  }),
  measures('src/port.ts', { concreteClassesNamed: ['Clock'] }),
];

const reportMeasured = {
  files: reportFiles,
  history: countedHistory({
    commits: new Map(),
    limits: ['shallow', 'partial'],
  }),
  reexportsOnly: ['src/index.ts', 'src/api.ts'],
  parseErrors: ['src/x.ts:1:9 Oops.', 'src/y.ts:2:1 Oops.'],
  skipped: ['linked', 'other'],
  ignored: undefined,
};

const expectedReport = [
  'Hot spots in src: 2 production files, commits since 12 months ago.',
  'History: a shallow clone, so the commit counts are too low; ' +
    "a partial clone, so renames are not followed and a renamed file's older commits count for its old path.",
  'Thresholds: often changed at 3 commits or more (the 75th percentile, at least 2); ' +
    'complex at a largest function of 7 or more (the 75th percentile, at least 5); ' +
    'many dependents at 2 production files or more (one in 10, at least 2).',
  'Left out, only re-exporting: src/index.ts, src/api.ts.',
  'Left out, not parsed: src/x.ts:1:9 Oops.; src/y.ts:2:1 Oops.',
  'Left out, not entered (links, folders it may not list, names ending in a dot or a space, other repositories): linked, other.',
  '',
  '| File | Commits | Dependents in scope (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
  '| --- | ---: | --- | --- | --- | --- | --- |',
  "| src/store.ts | 3 | 1, 2 | Method 'get', line 2: 7 | yes | Clock, Ledger | changed and complex |",
  '| src/port.ts | 0 | 0, 0 | none | no | Clock | simple |',
  '',
].join('\n');

test('the report states the period, the history, the thresholds and what was left out above the table', () => {
  assert.equal(
    renderHotspots(
      'src',
      '12 months ago',
      reportMeasured,
      rankHotSpots(reportFiles, 30),
    ),
    expectedReport,
  );
});

test('without counted history the report names no period, no commit threshold and no seldom-changed file', () => {
  const files = [
    measures('src/store.ts', {
      largest: { name: "Method 'get'", line: 2, complexity: 7 },
    }),
  ];
  const measured = {
    files,
    history: uncountedHistory('untrusted'),
    reexportsOnly: [],
    parseErrors: [],
    skipped: [],
    ignored: undefined,
  };

  assert.equal(
    renderHotspots('src', '12 months ago', measured, rankHotSpots(files, 30)),
    [
      'Hot spots in src: 1 production files, no commits counted.',
      'History: a repository not trusted with --trusted-repository, so no commit counts, and no file counts as often changed.',
      'Thresholds: complex at a largest function of 7 or more (the 75th percentile, at least 5); ' +
        'many dependents at 2 production files or more (one in 10, at least 2).',
      '',
      '| File | Commits | Dependents in scope (production, test) | Largest function | Exports a concrete class | Concrete classes it names | Quadrant |',
      '| --- | ---: | --- | --- | --- | --- | --- |',
      "| src/store.ts | - | 0, 0 | Method 'get', line 2: 7 | no | none | complex |",
      '',
    ].join('\n'),
  );
});

test('the report adds a left-out line only for a list with entries, and names a single entry', () => {
  const aboveTable = (
    lists: Pick<Measured, 'reexportsOnly' | 'parseErrors'>,
  ): string[] | undefined =>
    renderHotspots(
      'src',
      '12 months ago',
      {
        files: [],
        history: countedHistory({ commits: new Map(), limits: [] }),
        skipped: [],
        ignored: undefined,
        ...lists,
      },
      rankHotSpots([], 30),
    )
      .split('\n\n')[0]
      ?.split('\n')
      .slice(3);

  assert.deepEqual(aboveTable({ reexportsOnly: [], parseErrors: [] }), []);
  assert.deepEqual(
    aboveTable({
      reexportsOnly: ['src/index.ts'],
      parseErrors: ['src/x.ts:1:9 Oops.'],
    }),
    [
      'Left out, only re-exporting: src/index.ts.',
      'Left out, not parsed: src/x.ts:1:9 Oops.',
    ],
  );
});

test('a name from the repository cannot add a line or a cell to the report', () => {
  const files = [
    measures('src/a|b.ts', {
      largest: { name: "Method 'x\nHistory: forged'", line: 2, complexity: 7 },
      concreteClassesNamed: ['Clock\u{2028}Ledger'],
    }),
  ];
  const report = renderHotspots(
    'src\nforged',
    '12 months ago',
    {
      files,
      history: uncountedHistory('untrusted'),
      reexportsOnly: ['src/\u{85}index.ts'],
      parseErrors: ['src/x.ts:1:9 Oops.\r| forged |'],
      skipped: ['linked\u{2029}'],
      ignored: ['gen\u{1b}[2J'],
    },
    rankHotSpots(files, 30),
  );

  assert.deepEqual(
    report.split('\n').filter((line) => line.includes('forged')),
    [
      'Hot spots in src\\u{a}forged: 1 production files, no commits counted.',
      'Left out, not parsed: src/x.ts:1:9 Oops.\\u{d}\\| forged \\|',
      "| src/a\\|b.ts | - | 0, 0 | Method 'x\\u{a}History: forged', line 2: 7 | no | Clock\\u{2028}Ledger | complex |",
    ],
  );
  assert.match(report, /only re-exporting: src\/\\u\{85\}index\.ts\./);
  assert.match(report, /other repositories\): linked\\u\{2029\}\./);
  assert.match(report, /the folder gen\\u\{1b\}\[2J, and/);
});
