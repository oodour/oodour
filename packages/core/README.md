# @oodour/core

Code metrics for object-oriented design in JavaScript and TypeScript, measured in one walk of a typescript-estree tree.
It measures:

- the size and complexity of a function: ABC size, Flog score, Halstead volume and the paths through it;
- the length of a class;
- `if` chains that pick what to do by testing which class an object is;
- long parameter lists, flag arguments, feature envy and data clumps;
- switches that repeat across a file;
- code that reaches into another object's private members;
- calls made only after asking whether the collaborator has the method;
- chains that step through several types;
- defaults given to the same key of a type in more than one place;
- the shape of a module.

`@oodour/eslint-plugin`, `@oodour/cli` and `@oodour/test-metrics` all measure with this package, so a lint rule, the
hot-spot list and a test reporter count the same things. The core reads no files and no configuration, runs no
program, and needs no ESLint. Build a tool of your own on it to get the same counts.

It needs Node.js 22.18 or later. The package ships JavaScript with type declarations.

```sh
npm install @oodour/core typescript
```

## Measure a file

Parse the text, then pass every metric you want to one `measure` call. It walks the tree once for all of them.

```ts
import { flagArgument, maxParams, measure, parseSource, unitName } from '@oodour/core';
import fs from 'node:fs/promises';

const text = await fs.readFile('src/orders.ts', 'utf8');
const source = parseSource(text, 'src/orders.ts');

if ('parseError' in source) {
  throw new Error(source.parseError);
}

const measured = measure(source, [maxParams, flagArgument]);

for (const { unit, value } of measured.of(maxParams)) {
  console.log(`${unitName(unit)}: ${String(value.count)} parameters`);
}
```

`parseSource` parses as `@typescript-eslint/parser` does by default and returns `{ parseError }` for a file it cannot
parse, with the line and column ESLint gives for the same error. The extension of the file name decides whether the
parser reads JSX, and each parse error starts with the name. The core never opens the file.

Each measurement holds the unit it measured, such as a function, a class or a whole file, with the unit's kind and node,
and the metric's value. `measured.of(metric)` lists them in the order the units start in the file.

## Metrics that need types

`typeHoppingChain`, `defaultSites` and `repeatedDefault` need the program's types, and `privateAccess` reports more
with them. The core never builds a
program. Hand it the one you have, in the shape typescript-eslint's parser services give it. Inside an ESLint rule,
`context.sourceCode.parserServices` holds both `program` and `esTreeNodeToTSNodeMap` when the config turns on type
information:

```ts
const typed = { ...source, types: { program, esTreeNodeToTSNodeMap } };

measure(typed, [typeHoppingChain, privateAccess]);
```

A plain `Source` takes only the metrics that need no types, and TypeScript reports a type error if you pass one that
does.

## Hot spots

`rankHotSpots` sorts files by how often they change against how complex they are, and ranks them: the list
`oodour hotspots` prints. You supply one entry per file and the most rows to keep:

```ts
import { rankHotSpots } from '@oodour/core';

const { thresholds, rows } = rankHotSpots(
  [
    {
      file: 'src/orders.ts',
      commits: 14,
      dependents: { production: 6, test: 3 },
      largest: { name: "Method 'total'", line: 40, complexity: 9 },
      exportsConcreteClass: true,
      concreteClassesNamed: ['Invoice'],
    },
    // ...one entry for every other file
  ],
  20,
);

for (const { quadrant, file } of rows) {
  console.log(`${quadrant}: ${file}`);
}
```

`largest` is the file's most complex function, or `undefined` for a file with none. `concreteClassesNamed` lists the
concrete classes the file names; the ranking carries it through to each row. The thresholds come from the files
themselves: a file changes often at the 75th percentile of commits or above (2 at least), and is complex at the 75th
percentile of its most complex function or above (5 at least). Each file lands in one quadrant:

- `changed and complex`: changes often and is complex.
- `depended on`: enough production files depend on it (a tenth of the files, 2 at least), and it changes often or
  exports a concrete class.
- `complex, seldom changed`: complex, but changes seldom.
- `simple`: the rest.

`rows` holds every file of the first two quadrants, then the others by commits and complexity until it has the number
of rows you asked for.

## Your own metric

`defineMetric` makes a metric that runs in the same walk as the built-in ones. `open` starts a state for each unit,
`enter` sees each node of the unit (a nested function's nodes go to the nested function), and `close` turns the state
into the unit's value:

```ts
import { defineMetric, measure, parseSource, unitName } from '@oodour/core';

const nodeCount = defineMetric({
  name: 'node-count',
  needs: 'syntax',
  units: ['function'],
  open: () => ({ nodes: 0 }),
  enter: (_node, state) => {
    state.nodes += 1;
  },
  close: (state) => state.nodes,
});

const source = parseSource('function total(a, b) { return a + b; }', 'total.js');

if ('parseError' in source) {
  throw new Error(source.parseError);
}

for (const { unit, value } of measure(source, [nodeCount]).of(nodeCount)) {
  console.log(`${unitName(unit)}: ${String(value)} nodes`);
}
```

`defineSelectorMetric` makes a metric from esquery selectors, the selector syntax ESLint rules use. Its value for each
file is the list of nodes the selectors match, and a file with no match has no measurement:

```ts
import { defineSelectorMetric } from '@oodour/core';

const nestedTernaries = defineSelectorMetric('nested-ternaries', [
  'ConditionalExpression ConditionalExpression',
]);
```

## License

MIT
