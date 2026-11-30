import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FunctionSite, Position, Range } from './functions.ts';
import {
  measuredFromIstanbul,
  parseCoverageMap,
  type IstanbulFileCoverage,
} from './istanbul.ts';

const at = (line: number, column: number): Position => ({ line, column });

const span = (
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
): Range => ({
  start: at(startLine, startColumn),
  end: at(endLine, endColumn),
});

const settle: FunctionSite = {
  name: "Function 'settle'",
  complexity: 2,
  start: at(1, 7),
  bodyStart: at(1, 37),
  end: at(4, 1),
  publicMethod: false,
};

const emptyCoverage: IstanbulFileCoverage = {
  fnMap: {},
  f: {},
  statementMap: {},
  s: {},
  branchMap: {},
  b: {},
};

/** The coverage of `settle`, whose body starts at line 1, column 37, with the given parts on top of its one function. */
const settleCoverage = (
  parts: Partial<IstanbulFileCoverage>,
): IstanbulFileCoverage => ({
  ...emptyCoverage,
  fnMap: { '0': { name: 'settle', loc: span(1, 37, 4, 1) } },
  ...parts,
});

test("a function's coverage is the share of its statements that ran, joined to it by where its body starts", () => {
  const coverage = settleCoverage({
    f: { '0': 1 },
    statementMap: { '0': span(2, 2, 2, 31), '1': span(3, 2, 3, 21) },
    s: { '0': 1, '1': 0 },
  });

  assert.deepEqual(measuredFromIstanbul('src/order.ts', [settle], coverage), [
    {
      file: 'src/order.ts',
      line: 1,
      name: "Function 'settle'",
      complexity: 2,
      coverage: 0.5,
      called: true,
      publicMethod: false,
      untestedBranches: 0,
    },
  ]);
});

test('a function with no statements of its own is covered when a test called it, and uncovered when none did', () => {
  const noop: FunctionSite = {
    name: "Method 'reset'",
    complexity: 1,
    start: at(2, 7),
    bodyStart: at(2, 10),
    end: at(2, 12),
    publicMethod: false,
  };
  const coverageWhenCalled = (calls: number): IstanbulFileCoverage => ({
    ...emptyCoverage,
    fnMap: { '0': { name: 'reset', loc: span(2, 10, 2, 12) } },
    f: { '0': calls },
  });

  assert.deepEqual(
    [1, 0].map(
      (calls) =>
        measuredFromIstanbul(
          'src/cart.ts',
          [noop],
          coverageWhenCalled(calls),
        )[0]?.coverage,
    ),
    [1, 0],
  );
});

test('a called function whose one statement never ran is uncovered', () => {
  const coverage = settleCoverage({
    f: { '0': 1 },
    statementMap: { '0': span(2, 2, 2, 31) },
    s: { '0': 0 },
  });

  assert.equal(
    measuredFromIstanbul('src/order.ts', [settle], coverage)[0]?.coverage,
    0,
  );
});

test('a function or statement the coverage gives no hit count counts as not run', () => {
  const coverage = settleCoverage({
    statementMap: { '0': span(2, 2, 2, 31), '1': span(3, 2, 3, 21) },
    s: { '0': 1 },
  });

  const [measured] = measuredFromIstanbul('src/order.ts', [settle], coverage);

  assert.deepEqual([measured?.called, measured?.coverage], [false, 0.5]);
});

test('a function joins the coverage entry that starts exactly where its body starts, by line and column', () => {
  const coverage: IstanbulFileCoverage = {
    ...emptyCoverage,
    fnMap: {
      '0': { name: 'other', loc: span(1, 10, 1, 20) },
      '1': { name: 'later', loc: span(5, 37, 6, 1) },
    },
    f: { '0': 1, '1': 1 },
  };

  assert.deepEqual(
    measuredFromIstanbul('src/order.ts', [settle], coverage),
    [],
  );
});

test('a function the coverage does not list, such as a class field initializer, gets no score', () => {
  const initializer: FunctionSite = {
    name: 'Class field initializer',
    complexity: 2,
    start: at(2, 10),
    bodyStart: at(2, 10),
    end: at(2, 39),
    publicMethod: false,
  };
  const coverage: IstanbulFileCoverage = {
    ...emptyCoverage,
    statementMap: { '0': span(2, 10, 2, 39) },
    s: { '0': 0 },
  };

  assert.deepEqual(
    measuredFromIstanbul('src/cart.ts', [initializer], coverage),
    [],
  );
});

/** `settle` with a nested arrow function on line 2; the arrow function never ran. */
const nestedSites: readonly FunctionSite[] = [
  { ...settle, end: at(5, 1) },
  {
    name: 'Arrow function',
    complexity: 1,
    start: at(2, 15),
    bodyStart: at(2, 22),
    end: at(2, 40),
    publicMethod: false,
  },
];

const nestedCoverage: IstanbulFileCoverage = {
  ...emptyCoverage,
  fnMap: {
    '0': { name: 'settle', loc: span(1, 37, 5, 1) },
    '1': { name: 'pick', loc: span(2, 22, 2, 40) },
  },
  f: { '0': 1, '1': 0 },
  statementMap: {
    '0': span(2, 2, 2, 41),
    '1': span(2, 22, 2, 40),
    '2': span(3, 2, 3, 20),
  },
  s: { '0': 1, '1': 0, '2': 1 },
};

test('a statement inside a nested function counts for the nested function only', () => {
  assert.deepEqual(
    measuredFromIstanbul('src/order.ts', nestedSites, nestedCoverage).map(
      ({ coverage: share }) => share,
    ),
    [1, 0],
  );
});

/** A public `settle` called twice, with an arrow function on line 4 that never ran, and branches in both. */
const branchySites: readonly FunctionSite[] = [
  { ...settle, end: at(6, 1), publicMethod: true },
  {
    name: 'Arrow function',
    complexity: 2,
    start: at(4, 15),
    bodyStart: at(4, 22),
    end: at(4, 50),
    publicMethod: false,
  },
];

const branchyCoverage: IstanbulFileCoverage = {
  ...emptyCoverage,
  fnMap: {
    '0': { name: 'settle', loc: span(1, 37, 6, 1) },
    '1': { name: 'pick', loc: span(4, 22, 4, 50) },
  },
  f: { '0': 2, '1': 0 },
  statementMap: { '0': span(2, 2, 2, 31) },
  s: { '0': 2 },
  branchMap: {
    '0': { loc: { start: at(2, 2) } },
    '1': { loc: { start: at(3, 9) } },
    '2': { loc: { start: at(4, 22) } },
  },
  b: { '0': [2, 0], '1': [0, 0, 2], '2': [0, 0] },
};

test('a function counts the paths of its own branches no test took, and says whether a test called it', () => {
  assert.deepEqual(
    measuredFromIstanbul('src/order.ts', branchySites, branchyCoverage).map(
      ({ called, publicMethod, untestedBranches }) => ({
        called,
        publicMethod,
        untestedBranches,
      }),
    ),
    [
      { called: true, publicMethod: true, untestedBranches: 3 },
      { called: false, publicMethod: false, untestedBranches: 2 },
    ],
  );
});

test("Vitest's coverage map gives each file's coverage by its path, read through the map's own JSON form", () => {
  const branchEndingWithoutColumn = {
    loc: { start: at(2, 2), end: { line: 2, column: null } },
  };
  const order = {
    path: 'D:/app/src/order.ts',
    ...settleCoverage({
      f: { '0': 1 },
      statementMap: { '0': span(2, 2, 2, 31) },
      s: { '0': 1 },
      branchMap: { '0': branchEndingWithoutColumn },
      b: { '0': [1, 0] },
    }),
  };
  const coverageMap = { toJSON: () => ({ [order.path]: order }) };

  assert.deepEqual([...parseCoverageMap(coverageMap)], [[order.path, order]]);
});

test('a coverage map that is not files of Istanbul coverage stops the reporter, naming the file it could not read', () => {
  const statementWithoutEnd = {
    fnMap: {},
    f: {},
    statementMap: { '0': { start: at(2, 2) } },
    s: { '0': 1 },
  };

  assert.throws(
    () => parseCoverageMap({ 'D:/app/src/order.ts': statementWithoutEnd }),
    /D:\/app\/src\/order\.ts/u,
  );
  assert.throws(() => parseCoverageMap([]), /not an object of files/u);
});

const statement = span(2, 2, 2, 31);

const validFileCoverage = settleCoverage({
  f: { '0': 1 },
  statementMap: { '0': statement },
  s: { '0': 1 },
  branchMap: { '0': { loc: { start: at(2, 2) } } },
  b: { '0': [1, 0] },
});

/** File coverages that each differ from `validFileCoverage` in one field the join reads. */
function brokenFileCoverages(): readonly unknown[] {
  const valid = validFileCoverage;

  return [
    null,
    { ...valid, fnMap: { '0': { loc: span(1, 37, 4, 1) } } },
    { ...valid, branchMap: { '0': { loc: {} } } },
    { ...valid, b: { '0': [1, 'none'] } },
    {
      ...valid,
      statementMap: { '0': { ...statement, start: { line: '2', column: 2 } } },
    },
    {
      ...valid,
      statementMap: { '0': statement, '1': { start: statement.start } },
    },
  ];
}

test('a file coverage missing a field the join reads, or holding one of the wrong type, stops the reporter', () => {
  assert.deepEqual(
    [...parseCoverageMap({ 'src/order.ts': validFileCoverage })],
    [['src/order.ts', validFileCoverage]],
  );

  for (const file of brokenFileCoverages()) {
    assert.throws(
      () => parseCoverageMap({ 'src/order.ts': file }),
      /The coverage of src\/order\.ts is not/u,
    );
  }
});

test('a coverage map with a toJSON entry that is not a function is read as a plain object of files', () => {
  assert.throws(
    () => parseCoverageMap({ toJSON: 'src/order.ts' }),
    /The coverage of toJSON is not/u,
  );
});
