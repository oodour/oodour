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
