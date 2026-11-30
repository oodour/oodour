# @oodour/core

Code metrics for object-oriented design in JavaScript and TypeScript, measured in one walk of a typescript-estree tree.
It measures:

- the size and complexity of a function: ABC size, Flog score, Halstead volume and the paths through it;
- the length of a class;
- `if` chains that pick what to do by testing which class an object is;
- long parameter lists, flag arguments, feature envy and data clumps;
- switches that repeat across a file;
- code that reaches into another object's private members;
- chains that step through several types;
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

`typeHoppingChain` needs the program's types, and `privateAccess` reports more with them. The core never builds a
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

`rankHotSpots` sorts measured files into the quadrants of complexity against change frequency and ranks them, the list
`oodour hotspots` prints. You supply each file's commit count, its production and test dependents, its most complex
function, and the concrete classes it exports and names.

## Your own metric

`defineMetric` makes a metric that runs in the same walk as the built-in ones, and `defineSelectorMetric` makes one
from esquery selectors.

## License

MIT
