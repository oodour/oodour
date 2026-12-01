import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TSESTree } from '@typescript-eslint/typescript-estree';
import { defineSelectorMetric, measure, parseSource } from '../index.ts';

function matches(
  selectors: readonly [string, ...string[]],
  text: string,
  visitorKeys?: Readonly<Record<string, readonly string[] | undefined>>,
): string[] {
  const metric = defineSelectorMetric('test-selectors', selectors);
  const source = parseSource(text, 'file.ts');

  assert.ok(!('parseError' in source));

  return measure(
    visitorKeys === undefined ? source : { ...source, visitorKeys },
    [metric],
  )
    .of(metric)
    .flatMap(({ value }) => value)
    .map((node) => text.slice(...node.range));
}

/** Moves the program's statements into a node of a type typescript-estree does not know, under the key `inner`. */
function wrapStatements(program: TSESTree.Program): void {
  const statements = program.body.splice(0);
  const wrapper = { type: 'Wrapper', inner: statements, parent: program };

  for (const statement of statements) {
    Reflect.set(statement, 'parent', wrapper);
  }

  Reflect.set(program.body, 0, wrapper);
}

/** The matches of `selector` once the statements of `text` sit under a `Wrapper` node, with the given keys. */
function wrappedMatches(
  visitorKeys: Readonly<Record<string, readonly string[]>> | undefined,
  selector = 'Wrapper > VariableDeclaration',
  text = 'let a;',
): number {
  const metric = defineSelectorMetric('test-selectors', [selector]);
  const source = parseSource(text, 'file.ts');

  assert.ok(!('parseError' in source));
  wrapStatements(source.ast);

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

  it("finds the siblings of a node under a type of the parser's own by that node's own keys", () => {
    assert.equal(
      wrappedMatches(
        undefined,
        'VariableDeclaration ~ VariableDeclaration',
        'let a; let b;',
      ),
      1,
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

  it('looks into the TypeScript children of a standard node for a descendant or a sibling, as ESLint does', () => {
    assert.deepEqual(
      matches(
        ['FunctionDeclaration:has(TSAnyKeyword)', 'Decorator ~ Decorator'],
        'function f(a: any) {} @a @b class C {}',
      ),
      ['function f(a: any) {}', '@b'],
    );
  });

  it("takes the source's keys of a standard node over typescript-eslint's, and typescript-eslint's where the source names none", () => {
    assert.deepEqual(
      matches(
        ['FunctionDeclaration:has(TSAnyKeyword)', 'Decorator ~ Decorator'],
        'function f(a: any) {} @a @b class C {}',
        { FunctionDeclaration: ['id', 'body'], ClassDeclaration: undefined },
      ),
      ['@b'],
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
