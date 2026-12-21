import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileMeasures as measures } from './fixtures.ts';
import { countedHistory, uncountedHistory } from './history.ts';
import { rankHotSpots } from './hotspots-ranking.ts';

const largest = (complexity: number) => ({
  name: "Function 'f'",
  line: 1,
  complexity,
});

test('a file at or above the thresholds of commits and complexity is changed and complex', () => {
  const { rows } = rankHotSpots(
    [measures('a.ts', { commits: 3, largest: largest(6) })],
    30,
  );

  assert.deepEqual(
    rows.map(({ file, quadrant }) => [file, quadrant]),
    [['a.ts', 'changed and complex']],
  );
});

test('often changed means at least the 75th percentile of commits among files with one, and at least 2', () => {
  const files = [1, 2, 3, 4, 0].map((commits, index) =>
    measures(`${String(index)}.ts`, { commits, largest: largest(9) }),
  );

  const { thresholds, rows } = rankHotSpots(files, 30);

  assert.equal(thresholds.commits, 3);
  assert.deepEqual(
    rows
      .filter(({ quadrant }) => quadrant === 'changed and complex')
      .map(({ file }) => file),
    ['3.ts', '2.ts'],
  );
});

test("complex means a largest function at least the 75th percentile of the files', and at least 5", () => {
  const complexities = [2, 4, 6, 8, undefined];
  const files = complexities.map((complexity, index) =>
    measures(`${String(index)}.ts`, {
      commits: 5,
      largest: complexity === undefined ? undefined : largest(complexity),
    }),
  );

  const { thresholds, rows } = rankHotSpots(files, 30);

  assert.equal(thresholds.complexity, 6);
  assert.deepEqual(
    rows
      .filter(({ quadrant }) => quadrant === 'changed and complex')
      .map(({ file }) => file),
    ['3.ts', '2.ts'],
  );
  assert.equal(
    rankHotSpots([measures('a.ts', { largest: largest(3) })], 30).thresholds
      .complexity,
    5,
  );
});

test('files with no commits do not lower the threshold of often changed', () => {
  const files = [0, 0, 0, 0, 0, 4, 8].map((commits, index) =>
    measures(`${String(index)}.ts`, { commits }),
  );

  assert.equal(rankHotSpots(files, 30).thresholds.commits, 8);
});

test('the percentile is the value at the rank counted up from the smallest, whatever order the files come in', () => {
  const files = Array.from({ length: 35 }, (_, index) =>
    measures(`${String(index)}.ts`, { commits: ((index * 13) % 35) + 1 }),
  );

  assert.equal(rankHotSpots(files, 30).thresholds.commits, 27);
});

test('files with the same commits list the more complex first, and a file with no function last', () => {
  const files = [
    measures('none.ts', { commits: 1 }),
    measures('simple.ts', { commits: 1, largest: largest(1) }),
  ];

  assert.deepEqual(
    rankHotSpots(files, 30).rows.map(({ file }) => file),
    ['simple.ts', 'none.ts'],
  );
});

test('a complex file that is not often changed is complex, seldom changed', () => {
  const files = [
    measures('changed.ts', { commits: 4, largest: largest(9) }),
    measures('kept.ts', { largest: largest(9) }),
  ];

  assert.deepEqual(
    rankHotSpots(files, 30).rows.map(({ file, quadrant }) => [file, quadrant]),
    [
      ['changed.ts', 'changed and complex'],
      ['kept.ts', 'complex, seldom changed'],
    ],
  );
});

test('a file a tenth of the files depend on is depended on when it changes often or holds a concrete class', () => {
  const others = Array.from({ length: 17 }, (_, index) =>
    measures(`other-${String(index)}.ts`),
  );
  const files = [
    measures('store.ts', {
      dependents: { production: 2, test: 9 },
      exportsConcreteClass: true,
    }),
    measures('util.ts', { dependents: { production: 2, test: 0 }, commits: 4 }),
    measures('port.ts', { dependents: { production: 5, test: 0 } }),
    ...others,
  ];

  const { thresholds, rows } = rankHotSpots(files, 30);

  assert.equal(thresholds.dependents, 2);
  assert.deepEqual(
    rows
      .filter(({ quadrant }) => quadrant === 'depended on')
      .map(({ file }) => file),
    ['util.ts', 'store.ts'],
  );
});

test('the rows list the files to audit first by quadrant, then the rest by commits, up to the limit', () => {
  const files = [
    measures('busy.ts', { commits: 9, largest: largest(1) }),
    measures('kept.ts', { commits: 1, largest: largest(9) }),
    measures('hot.ts', { commits: 4, largest: largest(9) }),
    measures('store.ts', {
      commits: 1,
      dependents: { production: 2, test: 0 },
      exportsConcreteClass: true,
    }),
    measures('quiet.ts', { commits: 1 }),
  ];

  assert.deepEqual(
    rankHotSpots(files, 4).rows.map(({ file }) => file),
    ['hot.ts', 'store.ts', 'busy.ts', 'kept.ts'],
  );
  assert.deepEqual(
    rankHotSpots(files, 1).rows.map(({ file }) => file),
    ['hot.ts', 'store.ts'],
  );
});

test('the thresholds describe their values and how they were set, leaving out often changed when the history says so', () => {
  const { thresholds } = rankHotSpots(
    [measures('a.ts', { commits: 3, largest: largest(7) })],
    30,
  );
  const rest =
    'complex at a largest function of 7 or more (the 75th percentile, at least 5); ' +
    'many dependents at 2 production files or more (one in 10, at least 2).';

  assert.deepEqual(
    [
      thresholds.line(countedHistory({ commits: new Map(), limits: [] })),
      thresholds.line(uncountedHistory('untrusted')),
    ],
    [
      `often changed at 3 commits or more (the 75th percentile, at least 2); ${rest}`,
      rest,
    ],
  );
});
