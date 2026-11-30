import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FunctionSite, Position } from './functions.ts';
import { measuredFromNodeCoverage } from './node-coverage.ts';

const settle: FunctionSite = {
  name: "Function 'settle'",
  complexity: 2,
  start: { line: 1, column: 7 },
  bodyStart: { line: 1, column: 37 },
  end: { line: 4, column: 1 },
  publicMethod: false,
};

const at = (line: number, column: number): Position => ({ line, column });

/** `settle` moved to start and end where the given positions are. */
const settleFrom = (start: Position, end: Position): FunctionSite => ({
  ...settle,
  start,
  end,
});

/** One line entry for each count, numbered from line 1. */
const lineCounts = (counts: readonly number[]) =>
  counts.map((count, index) => ({ line: index + 1, count }));

/** `export const signs = (xs) => xs.map((x) => (x > 0 ? 1 : -1));` */
const signs: FunctionSite = {
  name: 'Arrow function',
  complexity: 1,
  start: at(1, 21),
  bodyStart: at(1, 29),
  end: at(1, 62),
  publicMethod: false,
};

/** The arrow function `signs` passes to `map`, on the same line. */
const signsCallback: FunctionSite = {
  ...signs,
  complexity: 2,
  start: at(1, 37),
  bodyStart: at(1, 44),
  end: at(1, 61),
};

/** `settle` over six lines, with an arrow function `pick` on lines 2 to 4. */
const outerOverPick = settleFrom(at(1, 7), at(6, 1));
const pick: FunctionSite = {
  name: 'Arrow function',
  complexity: 1,
  start: at(2, 15),
  bodyStart: at(2, 21),
  end: at(4, 3),
  publicMethod: false,
};

test("a function's coverage is the share of its lines that ran, joined to it by the line it starts on", () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 1 }],
    lines: [
      { line: 1, count: 1 },
      { line: 2, count: 1 },
      { line: 3, count: 0 },
      { line: 4, count: 1 },
    ],
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage),
    [
      {
        file: 'src/order.ts',
        line: 1,
        name: "Function 'settle'",
        complexity: 2,
        coverage: 0.75,
        called: true,
        publicMethod: false,
        untestedBranches: 0,
      },
    ],
  );
});

test('a called function counts each block on its lines that no test ran as an untested branch', () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 1 }],
    lines: [1, 1, 0, 1].map((count, index) => ({ line: index + 1, count })),
    branches: [
      { line: 2, count: 1 },
      { line: 3, count: 0 },
    ],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage)[0]
      ?.untestedBranches,
    1,
  );
});

test('a block whose first two lines the coverage leaves out, as a node:coverage ignore comment over it does, is untested for no function', () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 1 }],
    lines: [1, 2, 5].map((line) => ({ line, count: 1 })),
    branches: [{ line: 3, count: 0 }],
  };

  assert.equal(
    measuredFromNodeCoverage(
      'src/order.ts',
      [{ ...settle, end: { line: 5, column: 1 } }],
      coverage,
    )[0]?.untestedBranches,
    0,
  );
});

test('a block whose first line alone the coverage leaves out still counts as untested', () => {
  // export function settle(x) {
  //   /* node:coverage ignore next */
  //   if (x) {
  //     return 1;
  //   }
  //   return 2;
  // }
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 1 }],
    lines: [1, 2, 4, 5, 6, 7].map((line) => ({
      line,
      count: line === 4 || line === 5 ? 0 : 1,
    })),
    branches: [{ line: 3, count: 0 }],
  };

  assert.equal(
    measuredFromNodeCoverage(
      'src/order.ts',
      [{ ...settle, end: { line: 7, column: 1 } }],
      coverage,
    )[0]?.untestedBranches,
    1,
  );
});

test('a function the coverage lists no entry for is left out', () => {
  const coverage = {
    functions: [{ name: 'other', line: 9, count: 1 }],
    lines: [1, 2, 3, 4].map((line) => ({ line, count: 1 })),
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage),
    [],
  );
});

test('a called function whose one line of coverage did not run is 0% covered', () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 1 }],
    lines: [{ line: 1, count: 0 }],
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage)[0]?.coverage,
    0,
  );
});

test('a function whose lines the coverage leaves out, as a node:coverage ignore comment does, is left out', () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 0 }],
    lines: [5, 6].map((line) => ({ line, count: 1 })),
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage),
    [],
  );
});

test('a function counts only the lines from the one it starts on to the one it ends on', () => {
  const later: FunctionSite = {
    ...settle,
    start: { line: 3, column: 7 },
    end: { line: 4, column: 1 },
  };
  const coverage = {
    functions: [{ name: 'settle', line: 3, count: 1 }],
    lines: [0, 0, 1, 1, 0, 0].map((count, index) => ({
      line: index + 1,
      count,
    })),
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [later], coverage)[0]?.coverage,
    1,
  );
});

test('a function joins only the coverage entries of the line it starts on', () => {
  const first: FunctionSite = { ...settle, end: { line: 2, column: 1 } };
  const second: FunctionSite = {
    ...settle,
    start: { line: 4, column: 7 },
    end: { line: 5, column: 1 },
  };
  const coverage = {
    functions: [
      { name: 'settle', line: 1, count: 0 },
      { name: 'settle', line: 4, count: 1 },
    ],
    lines: [0, 0, 1, 1, 1].map((count, index) => ({ line: index + 1, count })),
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage('src/order.ts', [first, second], coverage).map(
      ({ called }) => called,
    ),
    [false, true],
  );
});

test('a function on a line with more coverage entries than functions counts as called when any of them ran', () => {
  const coverage = {
    functions: [
      { name: '', line: 1, count: 0 },
      { name: 'settle', line: 1, count: 1 },
    ],
    lines: [1, 1, 1, 1].map((count, index) => ({ line: index + 1, count })),
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage)[0]?.called,
    true,
  );
});

test("V8's entries for a class's member initializers, which cover all its fields at once, join no function", () => {
  // class Panel { handle = (kind) => ...; static rate = 1; }, constructed by a test that never calls handle
  const coverage = {
    functions: [
      { name: '<instance_members_initializer>', line: 1, count: 1 },
      { name: '<static_initializer>', line: 1, count: 1 },
      { name: 'handle', line: 1, count: 0 },
    ],
    lines: [1, 0, 0, 0].map((count, index) => ({ line: index + 1, count })),
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/panel.ts', [settle], coverage)[0]?.called,
    false,
  );
});

test('a function no test called is uncovered, though its first line ran when the module loaded', () => {
  const coverage = {
    functions: [{ name: 'settle', line: 1, count: 0 }],
    lines: [1, 0, 0, 0].map((count, index) => ({ line: index + 1, count })),
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [settle], coverage)[0]?.coverage,
    0,
  );
});

test('the lines of a nested function count for the nested function only', () => {
  const coverage = {
    functions: [
      { name: 'settle', line: 1, count: 1 },
      { name: 'pick', line: 2, count: 0 },
    ],
    lines: lineCounts([1, 0, 0, 0, 1, 1]),
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [outerOverPick, pick],
      coverage,
    ).map(({ coverage: share }) => share),
    [1, 0],
  );
});

test('a block no test ran inside a nested function is untested for the nested function only', () => {
  const coverage = {
    functions: [
      { name: 'settle', line: 1, count: 1 },
      { name: 'pick', line: 2, count: 1 },
    ],
    lines: lineCounts([1, 1, 0, 1, 1, 1]),
    branches: [{ line: 3, count: 0 }],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [outerOverPick, { ...pick, complexity: 2 }],
      coverage,
    ).map(({ untestedBranches }) => untestedBranches),
    [0, 1],
  );
});

test('functions that start on one line join the entries of that line in source order', () => {
  const coverage = {
    functions: [
      { name: 'signs', line: 1, count: 1 },
      { name: '', line: 1, count: 0 },
    ],
    lines: [{ line: 1, count: 1 }],
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [signsCallback, signs],
      coverage,
    ).map(({ coverage: share }) => share),
    [0, 1],
  );
});

test('a called function whose first line the coverage leaves out, with every other line in a function inside it, is covered', () => {
  // export const doubled = (xs) =>   <- left out by a node:coverage ignore comment
  //   xs.map((x) => {
  //     return x * 2;
  //   });
  const doubled: FunctionSite = {
    ...settle,
    start: { line: 1, column: 22 },
    end: { line: 4, column: 4 },
  };
  const callback: FunctionSite = {
    ...settle,
    start: { line: 2, column: 9 },
    end: { line: 4, column: 3 },
  };
  const coverage = {
    functions: [
      { name: 'doubled', line: 1, count: 1 },
      { name: '', line: 2, count: 1 },
    ],
    lines: [2, 3, 4].map((line) => ({ line, count: 1 })),
    branches: [],
  };

  assert.equal(
    measuredFromNodeCoverage('src/order.ts', [doubled, callback], coverage)[0]
      ?.coverage,
    1,
  );
});

test('a callback that starts on the first line of the function around it keeps its later lines and branches to itself', () => {
  // export const signs = (xs) => xs.map((x) => {
  //   if (x > 0) { return 1; }
  //   return -1;
  // });
  const multiLineSigns = settleFrom(at(1, 21), at(4, 2));
  const callback = settleFrom(at(1, 37), at(4, 1));
  const coverage = {
    functions: [
      { name: 'signs', line: 1, count: 1 },
      { name: '', line: 1, count: 1 },
    ],
    lines: lineCounts([1, 1, 0, 1]),
    branches: [{ line: 3, count: 0 }],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [multiLineSigns, callback],
      coverage,
    ).map(({ coverage: share, untestedBranches }) => [share, untestedBranches]),
    [
      [1, 0],
      [0.75, 1],
    ],
  );
});

test('an untaken block on the line a callback starts on, when it is also the first line of the function around it, counts for both', () => {
  // export const pick = (xs, a) => (a ? [] : xs.map((x) => {
  //   return x;
  // }));
  const pickOrMap = settleFrom(at(1, 20), at(3, 3));
  const callback = settleFrom(at(1, 48), at(3, 1));
  const coverage = {
    functions: [
      { name: 'pick', line: 1, count: 1 },
      { name: '', line: 1, count: 1 },
    ],
    lines: lineCounts([1, 1, 1]),
    branches: [{ line: 1, count: 0 }],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [pickOrMap, callback],
      coverage,
    ).map(({ untestedBranches }) => untestedBranches),
    [1, 1],
  );
});

test('a block on the lines of a callback no test called counts for the function around it, not for the callback', () => {
  // export const doubled = (xs) =>
  //   xs.length > 0 ? xs.map((x) => {
  //     return x * 2;
  //   }) : [];
  const doubled = settleFrom(at(1, 23), at(4, 9));
  const callback = settleFrom(at(2, 25), at(4, 3));
  const coverage = {
    functions: [
      { name: 'doubled', line: 1, count: 1 },
      { name: '', line: 2, count: 0 },
    ],
    lines: lineCounts([1, 1, 0, 1]),
    branches: [{ line: 2, count: 0 }],
  };

  assert.deepEqual(
    measuredFromNodeCoverage('src/order.ts', [doubled, callback], coverage).map(
      ({ called, coverage: share, untestedBranches }) => [
        called,
        share,
        untestedBranches,
      ],
    ),
    [
      [true, 1, 1],
      [false, 0, 0],
    ],
  );
});

test('functions that start on one line join its entries in source order, whatever starts on other lines', () => {
  const later = settleFrom(at(3, 1), at(3, 20));
  const coverage = {
    functions: [
      { name: 'signs', line: 1, count: 1 },
      { name: '', line: 1, count: 0 },
      { name: 'later', line: 3, count: 1 },
    ],
    lines: lineCounts([1, 1, 1]),
    branches: [],
  };

  assert.deepEqual(
    measuredFromNodeCoverage(
      'src/order.ts',
      [signsCallback, signs, later],
      coverage,
    ).map(({ called }) => called),
    [false, true, true],
  );
});
