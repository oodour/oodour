import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  commitsPerCurrentPath,
  type FileMeasures,
  isTest,
  quadrantWithoutHistory,
  rankHotSpots,
} from './index.ts';

function measures(
  file: string,
  values: Partial<FileMeasures> = {},
): FileMeasures {
  return {
    file,
    commits: 0,
    dependents: { production: 0, test: 0 },
    largest: undefined,
    exportsConcreteClass: false,
    concreteClassesNamed: [],
    ...values,
  };
}

const largest = (complexity: number) => ({
  name: "Function 'f'",
  line: 1,
  complexity,
});

describe('rankHotSpots', () => {
  it('puts a file at or above the thresholds of commits and complexity in changed and complex', () => {
    const { rows } = rankHotSpots(
      [measures('a.ts', { commits: 3, largest: largest(6) })],
      30,
    );

    assert.deepEqual(
      rows.map(({ file, quadrant }) => [file, quadrant]),
      [['a.ts', 'changed and complex']],
    );
  });

  it('counts as often changed the 75th percentile of commits among files with one, and at least 2', () => {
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

  it("counts as complex a largest function at least the 75th percentile of the files', and at least 5", () => {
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

  it('does not let files with no commits lower the threshold of often changed', () => {
    const files = [0, 0, 0, 0, 0, 4, 8].map((commits, index) =>
      measures(`${String(index)}.ts`, { commits }),
    );

    assert.equal(rankHotSpots(files, 30).thresholds.commits, 8);
  });

  it('takes the value at the rank counted up from the smallest, whatever order the files come in', () => {
    const files = Array.from({ length: 35 }, (_, index) =>
      measures(`${String(index)}.ts`, { commits: ((index * 13) % 35) + 1 }),
    );

    assert.equal(rankHotSpots(files, 30).thresholds.commits, 27);
  });

  it('lists the more complex of files with the same commits first, and a file with no function last', () => {
    const files = [
      measures('none.ts', { commits: 1 }),
      measures('simple.ts', { commits: 1, largest: largest(1) }),
    ];

    assert.deepEqual(
      rankHotSpots(files, 30).rows.map(({ file }) => file),
      ['simple.ts', 'none.ts'],
    );
  });

  it('puts a complex file that is not often changed in complex, seldom changed', () => {
    const files = [
      measures('changed.ts', { commits: 4, largest: largest(9) }),
      measures('kept.ts', { largest: largest(9) }),
    ];

    assert.deepEqual(
      rankHotSpots(files, 30).rows.map(({ file, quadrant }) => [
        file,
        quadrant,
      ]),
      [
        ['changed.ts', 'changed and complex'],
        ['kept.ts', 'complex, seldom changed'],
      ],
    );
  });

  it('puts a file a tenth of the files depend on in depended on when it changes often or holds a concrete class', () => {
    const others = Array.from({ length: 17 }, (_, index) =>
      measures(`other-${String(index)}.ts`),
    );
    const files = [
      measures('store.ts', {
        dependents: { production: 2, test: 9 },
        exportsConcreteClass: true,
      }),
      measures('util.ts', {
        dependents: { production: 2, test: 0 },
        commits: 4,
      }),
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

  it('counts as many dependents one in ten of the files, and at least 2', () => {
    const filesOf = (count: number): FileMeasures[] =>
      Array.from({ length: count }, (_, index) =>
        measures(`${String(index)}.ts`),
      );

    assert.deepEqual(
      [35, 5].map(
        (count) => rankHotSpots(filesOf(count), 30).thresholds.dependents,
      ),
      [4, 2],
    );
  });

  it('lists the files to audit first by quadrant, then the rest by commits, up to the limit', () => {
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
});

describe('quadrantWithoutHistory', () => {
  it('shows complex, seldom changed as complex, and every other quadrant as it is', () => {
    assert.deepEqual(
      (
        [
          'changed and complex',
          'depended on',
          'complex, seldom changed',
          'simple',
        ] as const
      ).map(quadrantWithoutHistory),
      ['changed and complex', 'depended on', 'complex', 'simple'],
    );
  });
});

describe('isTest', () => {
  it('knows a file in a test, tests, spec or e2e folder as a test file, the folders the lint presets treat as tests', () => {
    const files = [
      'tests/setup.ts',
      'test/a.ts',
      'spec/b.ts',
      'src/e2e/c.ts',
      'src/contest/d.ts',
      'latest/e.ts',
      'src/specs/f.ts',
    ];

    assert.deepEqual(files.map(isTest), [
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('knows a test file by .test or .spec, or a __tests__ folder', () => {
    const files = [
      'src/a.test.ts',
      'src/b.spec.jsx',
      'src/__tests__/c.ts',
      'src/f.test.mjs',
      '__tests__/g.ts',
      'src/d.ts',
      'src/testing.ts',
      'latest.ts',
      'src/e.test.json',
    ];

    assert.deepEqual(files.map(isTest), [
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('commitsPerCurrentPath', () => {
  const hash = (digit: string): string => digit.repeat(40);

  it('counts one commit for a file one commit changed', () => {
    const log = [hash('a'), '', 'M\tsrc/a.ts', ''].join('\n');

    assert.deepEqual(commitsPerCurrentPath(log), new Map([['src/a.ts', 1]]));
  });

  it('adds one for each commit that changes a file', () => {
    const log = [
      hash('b'),
      '',
      'M\tsrc/a.ts',
      'A\tsrc/b.ts',
      '',
      hash('a'),
      '',
      'A\tsrc/a.ts',
      '',
    ].join('\n');

    assert.deepEqual(
      commitsPerCurrentPath(log),
      new Map([
        ['src/a.ts', 2],
        ['src/b.ts', 1],
      ]),
    );
  });

  it('counts the commits before a rename for the path the file has now', () => {
    const log = [
      hash('c'),
      '',
      'R100\tsrc/b.ts\tsrc/c.ts',
      '',
      hash('b'),
      '',
      'R087\tsrc/a.ts\tsrc/b.ts',
      '',
      hash('a'),
      '',
      'A\tsrc/a.ts',
      '',
    ].join('\n');

    assert.deepEqual(commitsPerCurrentPath(log), new Map([['src/c.ts', 3]]));
  });
});
