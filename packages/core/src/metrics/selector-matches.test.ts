import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defineSelectorMetric, measure, parseSource } from '../index.ts';

function matches(
  selectors: readonly [string, ...string[]],
  text: string,
): string[] {
  const metric = defineSelectorMetric('test-selectors', selectors);
  const source = parseSource(text, 'file.ts');

  assert.ok(!('parseError' in source));

  return measure(source, [metric])
    .of(metric)
    .flatMap(({ value }) => value)
    .map((node) => text.slice(...node.range));
}

/** `let a;` moved into a node of a type typescript-estree does not know, under the key `inner`, with the given keys. */
function wrappedMatches(
  visitorKeys: Readonly<Record<string, readonly string[]>> | undefined,
): number {
  const metric = defineSelectorMetric('test-selectors', [
    'Wrapper > VariableDeclaration',
  ]);
  const source = parseSource('let a;', 'file.ts');

  assert.ok(!('parseError' in source));

  const [statement] = source.ast.body;
  const wrapper = { type: 'Wrapper', inner: statement, parent: source.ast };

  Reflect.set(statement ?? {}, 'parent', wrapper);
  Reflect.set(source.ast.body, 0, wrapper);

  return measure(
    visitorKeys === undefined ? source : { ...source, visitorKeys },
    [metric],
  )
    .of(metric)
    .flatMap(({ value }) => value).length;
}

describe('defineSelectorMetric', () => {
  it("searches a node type of the parser's own by the source's visitor keys, else by its own keys", () => {
    assert.deepEqual(
      [
        wrappedMatches({ Wrapper: ['inner'] }),
        wrappedMatches({ Wrapper: [] }),
        wrappedMatches(undefined),
      ],
      [1, 0, 1],
    );
  });

  it('finds the nodes each selector matches, selector by selector, a node two of them match twice', () => {
    assert.deepEqual(
      matches(
        ["Program > VariableDeclaration[kind='let']", 'Identifier[name=b]'],
        'let a; let b;',
      ),
      ['let a;', 'let b;', 'b'],
    );
  });

  it('searches inside type annotations, as ESLint walks them', () => {
    assert.deepEqual(
      matches(
        ['TSTypeReference > Identifier', 'Identifier ~ Identifier'],
        'let a: Foo; function f(x: Bar, y) {}',
      ),
      ['Foo', 'Bar', 'y'],
    );
  });

  it('matches with ancestry and TypeScript nodes', () => {
    assert.deepEqual(
      matches(
        ['PropertyDefinition[optional=true] > PrivateIdentifier'],
        'class C { #a?: number; b = 1; }',
      ),
      ['#a'],
    );
  });

  it('has no measurement for a file it matches nothing in', () => {
    const metric = defineSelectorMetric('test-selectors', ['SwitchStatement']);
    const source = parseSource('f();', 'file.ts');

    assert.ok(!('parseError' in source));
    assert.deepEqual(measure(source, [metric]).of(metric), []);
  });

  it('refuses a child step inside :has, which esquery matches nothing for', () => {
    assert.throws(
      () => defineSelectorMetric('bad', ['A:has(> B > C)']),
      /^Error: bad: "A:has\(> B > C\)" puts a child step/,
    );
    assert.throws(
      () => defineSelectorMetric('bad', ['A:has( > B > C)']),
      /puts a child step/,
    );
    assert.doesNotThrow(() => defineSelectorMetric('fine', ['A:has(B > C)']));
  });
});
