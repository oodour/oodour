import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { describe, it } from 'node:test';
import {
  dependentsThroughReexports,
  linkModules,
  measure,
  type ModuleFacts,
  type ModuleShape,
  moduleShape,
  parseSource,
} from './index.ts';

function shapeOf(file: string, text: string): ModuleShape {
  const source = parseSource(text, file);

  assert.ok(!('parseError' in source), `${file} parses`);
  const [measured] = measure(source, [moduleShape]).of(moduleShape);
  assert.ok(measured, `${file} has a shape`);

  return measured.value;
}

// Resolves a relative specifier to a file of the set as written, or with a .ts or .js extension added.
function modulesOf(
  files: Readonly<Record<string, string>>,
): ReadonlyMap<string, ModuleFacts> {
  const names = new Set(Object.keys(files));

  return linkModules(
    new Map(
      Object.entries(files).map(([file, text]) => [file, shapeOf(file, text)]),
    ),
    (specifier, fromFile) => {
      const path = posix.join(posix.dirname(fromFile), specifier);

      return [path, `${path}.ts`, `${path}.js`].find((candidate) =>
        names.has(candidate),
      );
    },
  );
}

describe('moduleShape', () => {
  it('lists every module a file names, in source order, as written', () => {
    const shape = shapeOf(
      'a.ts',
      [
        "import { b } from './b';",
        "import './side';",
        "export * from './c';",
        "export { d } from './d';",
        "import e = require('./e');",
        "const f = require('./f');",
        "const g = await import('./g');",
        "type H = typeof import('./h');",
        "const notRequire = other('./x');",
        "const twoArguments = require('./y', 1);",
        'const computed = require(name);',
      ].join('\n'),
    );

    assert.deepEqual(shape.importSpecifiers, [
      './b',
      './side',
      './c',
      './d',
      './e',
      './f',
      './g',
      './h',
    ]);
  });

  it('reads a template literal without substitutions as the module it names', () => {
    const shape = shapeOf(
      'a.ts',
      'const a = require(`./a`); const b = import(`./b`); const c = require(`./${name}`);',
    );

    assert.deepEqual(shape.importSpecifiers, ['./a', './b']);
  });

  it('names the module a module augments, and none that a script declares', () => {
    const augmenting = (moduleSyntax: string): readonly string[] =>
      shapeOf('a.ts', `${moduleSyntax}\ndeclare module './x' {}`)
        .importSpecifiers;

    assert.deepEqual(
      [
        "import './a';",
        "export * from './a';",
        'export {};',
        'export default 1;',
        'export = 1;',
        'const script = 1;',
      ].map(augmenting),
      [['./a', './x'], ['./a', './x'], ['./x'], ['./x'], ['./x'], []],
    );
  });

  it('is printed as module-shape', () => {
    assert.equal(moduleShape.name, 'module-shape');
  });

  it('passes on every name but the default with export *, and nothing with export * as', () => {
    const shape = shapeOf(
      'a.ts',
      "export * from './b'; export * as c from './c'; export { d as e, default as f } from './d';",
    );

    assert.deepEqual(shape.reexports, [
      { specifier: './b', originalNameByExportName: 'all' },
      {
        specifier: './d',
        originalNameByExportName: new Map([
          ['e', 'd'],
          ['f', 'default'],
        ]),
      },
    ]);
  });

  it('names a default import default, a named import by the name it has there, and a namespace import nothing', () => {
    const shape = shapeOf(
      'a.ts',
      "import A, { b as c, 'd e' as f } from './a'; import * as g from './g';",
    );

    assert.deepEqual(shape.importedNames, [
      { specifier: './a', name: 'default' },
      { specifier: './a', name: 'b' },
      { specifier: './a', name: 'd e' },
    ]);
    assert.deepEqual(shape.namespaceImports, ['./g']);
  });

  it('names what the file exports from its own scope, and not what it passes on from another module', () => {
    const shape = shapeOf(
      'a.ts',
      [
        "import { b } from './b';",
        'export const c = 1, d = 2;',
        'export function e() {}',
        'export class F {}',
        'export interface G {}',
        'export type H = string;',
        'export enum I {}',
        'export namespace J {}',
        'export declare function k(): void;',
        'const l = 3;',
        'export const { q } = { q: 4 };',
        'export { l as m, b };',
        'export default l;',
        "export { n } from './n';",
        "export * from './o';",
        "export * as p from './p';",
      ].join('\n'),
    );

    assert.deepEqual(shape.ownExportNames, [
      'c',
      'd',
      'e',
      'F',
      'G',
      'H',
      'I',
      'J',
      'k',
      'm',
      'b',
      'default',
    ]);
  });

  it('names a default class or function default', () => {
    assert.deepEqual(
      [
        'export default class {}',
        'export default function f() {}',
        'export default 1;',
      ].map((text) => shapeOf('a.ts', text).ownExportNames),
      [['default'], ['default'], ['default']],
    );
  });

  it('counts only the classes of its own top level that the file creates', () => {
    const shape = shapeOf(
      'a.ts',
      [
        'export class A {}',
        'abstract class B {}',
        'export default class C {}',
        'function f() { class D {} return [new A(), new B(), new C(), new D(), new Date(), new A()]; }',
      ].join('\n'),
    );

    assert.deepEqual(shape.createdClasses, ['A', 'B', 'C']);
  });
});

describe('linkModules', () => {
  it('resolves each import through the caller and leaves out what does not resolve', () => {
    const modules = modulesOf({
      'src/a.ts': "import { b } from './b'; import { x } from 'x';",
      'src/b.ts': 'export const b = 1;',
    });

    assert.deepEqual(modules.get('src/a.ts')?.imports, ['src/b.ts']);
  });

  it('lists a file that does more than re-export once, whatever names are taken from it', () => {
    const modules = modulesOf({
      'a.ts': "import { b, c } from './b';",
      'b.ts': 'export const b = 1, c = 2;',
    });

    assert.deepEqual(modules.get('a.ts')?.imports, ['b.ts']);
  });

  it('names the file of a dynamic import, a require call and an export from a file', () => {
    const modules = modulesOf({
      'a.js':
        "export * from './b.js'; const c = require('./c'); const d = await import('./d.js');",
      'b.js': '',
      'c.js': '',
      'd.js': '',
    });

    assert.deepEqual(modules.get('a.js')?.imports, ['b.js', 'c.js', 'd.js']);
  });

  it('knows a file whose statements only pass on what other files export', () => {
    const modules = modulesOf({
      'index.ts':
        "export * from './a'; export { b } from './b'; import { c } from './c'; export { c };",
      'a.ts': 'export const a = 1;',
      'b.ts': "export { a } from './a'; export const b = 2;",
      'c.ts': '',
    });

    assert.deepEqual(
      ['index.ts', 'a.ts', 'b.ts', 'c.ts'].map(
        (file) => modules.get(file)?.reexportsOnly,
      ),
      [true, false, false, false],
    );
  });

  it('takes as concrete classes the classes a file exports that are not abstract', () => {
    const modules = modulesOf({
      'a.ts': [
        'export class A {}',
        'export abstract class B {}',
        'class C {}',
        'export default class D {}',
        'export interface E {}',
      ].join('\n'),
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClasses, ['A', 'D']);
  });

  it('names an exported default class without a name default', () => {
    const modules = modulesOf({
      'a.ts': 'export default class {}',
      'b.ts': "import A from './a';",
    });

    assert.deepEqual(
      [
        modules.get('a.ts')?.concreteClasses,
        modules.get('b.ts')?.concreteClassesNamed,
      ],
      [['default'], ['default']],
    );
  });

  it('does not count a class another file exports under the name of a class declared here', () => {
    const modules = modulesOf({
      'a.ts': "class Store {}\nexport { Store } from './b';",
      'b.ts': 'export class Store {}',
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClasses, []);
  });

  it('counts a class declared first and exported later by name or as the default', () => {
    const modules = modulesOf({
      'a.ts': [
        'class A {}',
        'abstract class B {}',
        'class C {}',
        'class D {}',
        'export { A, B, C as E };',
        'export default D;',
      ].join('\n'),
      'b.ts': "import D, { E } from './a';",
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClasses, ['A', 'C', 'D']);
    assert.deepEqual(modules.get('b.ts')?.concreteClassesNamed, ['C', 'D']);
  });

  it('names the concrete classes a file imports and the classes of its own it creates', () => {
    const modules = modulesOf({
      'a.ts': [
        "import { Store as Shelf, type Port } from './store';",
        "import Clock from './clock';",
        "import { format } from './format';",
        'class Local {}',
        'class Unused {}',
        'const local = new Local();',
        'const date = new Date();',
      ].join('\n'),
      'store.ts': 'export class Store {}\nexport interface Port {}',
      'clock.ts': 'export default class SystemClock {}',
      'format.ts': 'export function format() {}',
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, [
      'Local',
      'Store',
      'SystemClock',
    ]);
  });

  it('names a concrete class imported through files that re-export it', () => {
    const modules = modulesOf({
      'store.ts': 'export class Store {}',
      'index.ts': "export * from './store';",
      'barrel.ts': "export { Store as Shelf } from './index';",
      'a.ts': "import { Store } from './index';",
      'b.ts': "import { Shelf } from './barrel';",
    });

    assert.deepEqual(
      ['a.ts', 'b.ts'].map((file) => modules.get(file)?.concreteClassesNamed),
      [['Store'], ['Store']],
    );
  });

  it('passes on no default through export *', () => {
    const modules = modulesOf({
      'clock.ts': 'export default class SystemClock {}',
      'index.ts': "export * from './clock';",
      'a.ts': "import Clock from './index';",
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, []);
  });

  it('finds a class through whichever re-export has it, also when files re-export each other', () => {
    const modules = modulesOf({
      'store.ts': 'export class Store {}',
      'other.ts': "export * from './index';",
      'index.ts': "export * from './other'; export * from './store';",
      'a.ts': "import { Store } from './index';",
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, ['Store']);
  });

  it('lists the file behind a name once when a file imports it from a file that only re-exports and exports it again', () => {
    const modules = modulesOf({
      'store.ts': 'export class Store {}',
      'index.ts': "export * from './store';",
      'a.ts':
        "import { Store } from './index';\nexport { Store };\nexport const a = 1;",
    });

    assert.deepEqual(modules.get('a.ts')?.imports, ['store.ts']);
  });

  it('names a concrete class that a file imports and then exports by name', () => {
    const modules = modulesOf({
      'store.ts': 'export class Store {}',
      'barrel.ts':
        "import { Store as Kept } from './store';\nexport { Kept as Shelf };",
      'a.ts': "import { Shelf } from './barrel';",
    });

    assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, ['Store']);
  });
});

describe('dependentsThroughReexports', () => {
  it('does not make a file its own dependent, and passes through files that re-export each other once', () => {
    const modules = modulesOf({
      'lib.ts': "import { other } from './index';\nexport const lib = 1;",
      'index.ts': "export * from './lib'; export * from './barrel';",
      'barrel.ts': "export * from './index';",
      'a.ts': "import { lib } from './barrel';",
    });

    assert.deepEqual(dependentsThroughReexports(modules).get('lib.ts'), [
      'a.ts',
    ]);
  });

  it('lists by name the files that import a file, directly or through files that only re-export it', () => {
    const modules = modulesOf({
      'lib.ts': 'export const lib = 1;',
      'index.ts': "export * from './lib';",
      'barrel.ts': "export * from './index';",
      'z.ts': "import { lib } from './lib';",
      'b.ts': "import { lib } from './barrel';",
      'c.ts': "import { z } from './z';",
    });

    assert.deepEqual(dependentsThroughReexports(modules).get('lib.ts'), [
      'b.ts',
      'z.ts',
    ]);
  });

  it('counts a named import from a file that only re-exports as an import of only the file that exports the name', () => {
    const modules = modulesOf({
      'index.ts': "export { flag } from './flag'; export * from './other';",
      'flag.ts': 'export const flag = 1;',
      'other.ts': 'export const other = 2;',
      'flag.test.ts': "import { flag } from './index';",
      'other.test.ts': "import { other } from './index';",
    });
    const dependents = dependentsThroughReexports(modules);

    assert.deepEqual(
      [dependents.get('flag.ts'), dependents.get('other.ts')],
      [['flag.test.ts'], ['other.test.ts']],
    );
  });

  it('counts a named import from a file that imports names and exports them as an import of only the file the name comes from', () => {
    const modules = modulesOf({
      'barrel.ts':
        "import { flag } from './flag';\nimport other from './other';\nexport { flag, other };",
      'flag.ts': 'export const flag = 1;',
      'other.ts': 'export default 2;',
      'flag.test.ts': "import { flag } from './barrel';",
      'other.test.ts': "import { other } from './barrel';",
    });
    const dependents = dependentsThroughReexports(modules);

    assert.deepEqual(
      [dependents.get('flag.ts'), dependents.get('other.ts')],
      [['flag.test.ts'], ['other.test.ts']],
    );
  });

  it('follows a name through chains of re-exporting files, renames, export * and the default', () => {
    const modules = modulesOf({
      'index.ts':
        "export * from './inner'; export { Clock } from './clock-index';",
      'inner.ts': "export { a as b } from './a'; export * from './c';",
      'clock-index.ts': "export { default as Clock } from './clock';",
      'a.ts': 'export const a = 1;',
      'c.ts': 'export class C {}',
      'clock.ts': 'export default class SystemClock {}',
      'user.ts': "import { b, Clock } from './index';",
      'passer.ts': "export { C } from './index';\nexport const passer = 1;",
    });
    const dependents = dependentsThroughReexports(modules);

    assert.deepEqual(
      ['a.ts', 'c.ts', 'clock.ts'].map((file) => dependents.get(file)),
      [['user.ts'], ['passer.ts'], ['user.ts']],
    );
  });

  it('stops at the first file on the way that does more than re-export', () => {
    const modules = modulesOf({
      'index.ts': "export * from './mixed';",
      'mixed.ts': "export * from './a';\nexport const mixed = 1;",
      'a.ts': 'export const a = 1;',
      'user.ts': "import { a } from './index';",
    });
    const dependents = dependentsThroughReexports(modules);

    assert.deepEqual(
      [dependents.get('mixed.ts'), dependents.get('a.ts')],
      [['user.ts'], ['mixed.ts']],
    );
  });

  it('counts an import that names nothing as an import of everything the file passes on', () => {
    const modules = modulesOf({
      'index.ts': "export * from './a'; export * from './b';",
      'a.ts': 'export const a = 1;',
      'b.ts': 'export const b = 2;',
      'namespace.ts': "import * as all from './index';",
      'side.ts': "import './index';",
      'required.ts': "const all = require('./index');",
      'dynamic.ts': "const all = await import('./index');",
      'typed.ts': "type All = typeof import('./index');",
      'twice.ts': "import { a } from './index';\nimport './index';",
    });

    assert.deepEqual(dependentsThroughReexports(modules).get('b.ts'), [
      'dynamic.ts',
      'namespace.ts',
      'required.ts',
      'side.ts',
      'twice.ts',
      'typed.ts',
    ]);
  });

  it('counts a namespace import beside a default import as an import of everything the file passes on', () => {
    const modules = modulesOf({
      'index.ts': "export { default } from './a'; export * from './b';",
      'a.ts': 'export default 1;',
      'b.ts': 'export const b = 2;',
      'user.ts': "import a, * as all from './index';",
    });

    assert.deepEqual(dependentsThroughReexports(modules).get('b.ts'), [
      'user.ts',
    ]);
  });

  it('counts a name it cannot trace as an import of everything the file passes on', () => {
    const modules = modulesOf({
      'index.ts': "export * from './a'; export * from 'outside';",
      'a.ts': 'export const a = 1;',
      'user.ts': "import { fromOutside } from './index';",
    });

    assert.deepEqual(dependentsThroughReexports(modules).get('a.ts'), [
      'user.ts',
    ]);
  });
});

describe('a ring of files that each re-export all the others', () => {
  const ring = Array.from({ length: 12 }, (_, index) => `r${String(index)}`);
  const files = {
    ...Object.fromEntries(
      ring.map((name) => [
        `${name}.ts`,
        [...ring.filter((other) => other !== name), 'store']
          .map((other) => `export * from './${other}';`)
          .join('\n'),
      ]),
    ),
    'store.ts': 'export class Store {}',
    'a.ts': "import { Store } from './r0';",
  };

  it(
    'is followed once per file, so the class and the dependents come out at once',
    { timeout: 5000 },
    () => {
      const modules = modulesOf(files);

      assert.deepEqual(
        [
          modules.get('a.ts')?.concreteClassesNamed,
          dependentsThroughReexports(modules).get('store.ts'),
        ],
        [['Store'], ['a.ts']],
      );
    },
  );
});
