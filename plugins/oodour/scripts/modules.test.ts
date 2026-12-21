import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { folderWith, writeFiles } from './fixtures.ts';
import { nodeHost } from './host.ts';
import { dependentsThroughReexports } from './module-links.ts';
import { moduleShape } from './module-shape.ts';
import { readModules } from './modules.ts';

function modulesOf(
  context: TestContext,
  files: Readonly<Record<string, string>>,
  prepare?: (root: string) => void,
) {
  const root = folderWith(context, files);
  prepare?.(root);

  return readModules(
    root,
    Object.keys(files).filter((file) => /(?<!\.d)\.[cm]?[jt]sx?$/.test(file)),
    nodeHost,
  );
}

function linkPackage(root: string, name: string, folder: string): void {
  mkdirSync(dirname(join(root, 'node_modules', name)), { recursive: true });
  symlinkSync(join(root, folder), join(root, 'node_modules', name), 'junction');
}

test('a relative import names the file it resolves to', (context) => {
  const modules = modulesOf(context, {
    'src/a.ts': "import { b } from './b';",
    'src/b.ts': 'export const b = 1;',
  });

  assert.deepEqual(modules.get('src/a.ts')?.imports, ['src/b.ts']);
});

test('a file that does more than re-export is listed once, whatever names are taken from it', (context) => {
  const modules = modulesOf(context, {
    'a.ts': "import { b, c } from './b';",
    'b.ts': 'export const b = 1, c = 2;',
  });

  assert.deepEqual(modules.get('a.ts')?.imports, ['b.ts']);
});

test('a file lists the files it imports as a namespace, and no other import', (context) => {
  const root = folderWith(context, {
    'a.ts':
      "import A, { b } from './b'; import * as c from './c'; import './d'; import e, * as f from './e';",
  });

  assert.deepEqual(
    moduleShape(join(root, 'a.ts'), (specifier) => specifier).namespaceImports,
    ['./c', './e'],
  );
});

test('a dynamic import, a require call and an export from a file each name the file', (context) => {
  const modules = modulesOf(context, {
    'a.js':
      "export * from './b.js'; const c = require('./c'); const d = await import('./d.mjs');",
    'b.js': '',
    'c.js': '',
    'd.mjs': '',
  });

  assert.deepEqual(modules.get('a.js')?.imports, ['b.js', 'c.js', 'd.mjs']);
});

test('an import through a path the nearest tsconfig.json maps names the file it maps to', (context) => {
  const modules = modulesOf(context, {
    'tsconfig.json':
      '{ "compilerOptions": { "paths": { "@lib/*": ["./lib/*"] } } }',
    'app/a.ts': "import { b } from '@lib/b';",
    'lib/b.ts': 'export const b = 1;',
  });

  assert.deepEqual(modules.get('app/a.ts')?.imports, ['lib/b.ts']);
});

test('an import the nearest tsconfig.json cannot resolve resolves through a config it references', (context) => {
  const modules = modulesOf(context, {
    'src/a.ts': "import { b } from '@lib/b';",
    'lib/b.ts': 'export const b = 1;',
    'tsconfig.json': JSON.stringify({
      files: [],
      references: [
        { path: './tsconfig.spec.json' },
        { path: './tsconfig.app.json' },
      ],
    }),
    'tsconfig.spec.json': JSON.stringify({ include: ['test'] }),
    'tsconfig.app.json': JSON.stringify({
      compilerOptions: { paths: { '@lib/*': ['./lib/*'] } },
      include: ['src'],
    }),
  });

  assert.deepEqual(modules.get('src/a.ts')?.imports, ['lib/b.ts']);
});

test('a tsconfig.json that extends a file outside the root is read without it', (context) => {
  const outside = folderWith(context, {});
  const modules = modulesOf(
    context,
    {
      'src/a.ts': "import { b } from '@lib/b';",
      'lib/b.ts': 'export const b = 1;',
      'tsconfig.json': JSON.stringify({ extends: join(outside, 'base.json') }),
    },
    (root) => {
      writeFiles(outside, {
        'base.json': JSON.stringify({
          compilerOptions: { paths: { '@lib/*': [join(root, 'lib/*')] } },
        }),
      });
    },
  );

  assert.deepEqual(modules.get('src/a.ts')?.imports, []);
});

test('an import by the name of a package linked into node_modules names its source file', (context) => {
  const files = {
    'packages/lib/package.json':
      '{ "name": "@demo/lib", "exports": "./src/index.ts" }',
    'packages/lib/src/index.ts': 'export const b = 1;',
    'packages/app/src/a.ts': "import { b } from '@demo/lib';",
  };
  const modules = modulesOf(context, files, (root) => {
    linkPackage(root, '@demo/lib', 'packages/lib');
  });

  assert.deepEqual(modules.get('packages/app/src/a.ts')?.imports, [
    'packages/lib/src/index.ts',
  ]);
});

test('an import resolves with the conditions of the importing file, an ES module here', (context) => {
  const files = {
    'tsconfig.json':
      '{ "compilerOptions": { "module": "nodenext", "moduleResolution": "nodenext" } }',
    'package.json': '{ "type": "module" }',
    'packages/lib/package.json':
      '{ "name": "@demo/lib", "type": "module", "exports": { ".": { "import": "./src/index.ts" } } }',
    'packages/lib/src/index.ts': 'export const b = 1;',
    'packages/app/src/a.ts': "import { b } from '@demo/lib';",
  };
  const modules = modulesOf(context, files, (root) => {
    linkPackage(root, '@demo/lib', 'packages/lib');
  });

  assert.deepEqual(modules.get('packages/app/src/a.ts')?.imports, [
    'packages/lib/src/index.ts',
  ]);
});

test('an import of a JavaScript file with a declaration file beside it names the JavaScript file', (context) => {
  const modules = modulesOf(context, {
    'a.js': "import { b } from './lib.js'; import { c } from './other.mjs';",
    'lib.js': 'export const b = 1;',
    'lib.d.ts': 'export declare const b: number;',
    'other.mjs': 'export const c = 1;',
    'other.d.mts': 'export declare const c: number;',
  });

  assert.deepEqual(modules.get('a.js')?.imports, ['lib.js', 'other.mjs']);
});

test('a folder whose name ends in .d.ts does not change which JavaScript file a declaration file stands for', (context) => {
  const modules = modulesOf(context, {
    'a.js': "import { b } from './types.d.ts/lib.js';",
    'types.d.ts/lib.js': 'export const b = 1;',
    'types.d.ts/lib.d.ts': 'export declare const b: number;',
  });

  assert.deepEqual(modules.get('a.js')?.imports, ['types.d.ts/lib.js']);
});

test('a file whose statements only pass on what other files export only re-exports', (context) => {
  const modules = modulesOf(context, {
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

test('a file names a concrete class that another file imports and then exports by name', (context) => {
  const modules = modulesOf(context, {
    'store.ts': 'export class Store {}',
    'barrel.ts':
      "import { Store as Kept } from './store';\nexport { Kept as Shelf };",
    'a.ts': "import { Shelf } from './barrel';",
  });

  assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, ['Store']);
});

test('the file behind a name is listed once when a file imports it from a file that only re-exports and exports it again', (context) => {
  const modules = modulesOf(context, {
    'store.ts': 'export class Store {}',
    'index.ts': "export * from './store';",
    'a.ts':
      "import { Store } from './index';\nexport { Store };\nexport const a = 1;",
  });

  assert.deepEqual(modules.get('a.ts')?.imports, ['store.ts']);
});

test('a named import from a file that imports names and exports them counts as an import of only the file the name comes from', (context) => {
  const modules = modulesOf(context, {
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

test('the concrete classes of a file are the classes it exports that are not abstract', (context) => {
  const modules = modulesOf(context, {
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

test('an exported default class without a name is named default', (context) => {
  const modules = modulesOf(context, {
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

test('a class another file exports under the name of a class declared here is not one of this file', (context) => {
  const modules = modulesOf(context, {
    'a.ts': "class Store {}\nexport { Store } from './b';",
    'b.ts': 'export class Store {}',
  });

  assert.deepEqual(modules.get('a.ts')?.concreteClasses, []);
});

test('a class declared first and exported later by name or as the default is exported', (context) => {
  const modules = modulesOf(context, {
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

test('a file names the concrete classes it imports from other files and the classes of its own it creates', (context) => {
  const modules = modulesOf(context, {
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

test('a concrete class imported through files that re-export it is named', (context) => {
  const modules = modulesOf(context, {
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

test('export * passes on every name but the default', (context) => {
  const modules = modulesOf(context, {
    'clock.ts': 'export default class SystemClock {}',
    'index.ts': "export * from './clock';",
    'a.ts': "import Clock from './index';",
  });

  assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, []);
});

test('a class is found through whichever re-export has it, also when files re-export each other', (context) => {
  const modules = modulesOf(context, {
    'store.ts': 'export class Store {}',
    'other.ts': "export * from './index';",
    'index.ts': "export * from './other'; export * from './store';",
    'a.ts': "import { Store } from './index';",
  });

  assert.deepEqual(modules.get('a.ts')?.concreteClassesNamed, ['Store']);
});

test(
  'a ring of files that each re-export all the others is followed once per file',
  { timeout: 10000 },
  (context) => {
    const ring = Array.from({ length: 12 }, (_, index) => `r${String(index)}`);
    const modules = modulesOf(context, {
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
    });

    assert.deepEqual(
      [
        modules.get('a.ts')?.concreteClassesNamed,
        dependentsThroughReexports(modules).get('store.ts'),
      ],
      [['Store'], ['a.ts']],
    );
  },
);

test('a file is not its own dependent, and files that re-export each other are passed through once', (context) => {
  const modules = modulesOf(context, {
    'lib.ts': "import { other } from './index';\nexport const lib = 1;",
    'index.ts': "export * from './lib'; export * from './barrel';",
    'barrel.ts': "export * from './index';",
    'a.ts': "import { lib } from './barrel';",
  });

  assert.deepEqual(dependentsThroughReexports(modules).get('lib.ts'), ['a.ts']);
});

test('the dependents of a file are the files that import it, directly or through files that only re-export it, by name', (context) => {
  const modules = modulesOf(context, {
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

test('a file names what it exports from its own scope, and not what it passes on from another module', (context) => {
  const root = folderWith(context, {
    'a.ts': [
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
    'default-class.ts': 'export default class {}',
    'default-function.ts': 'export default function f() {}',
    'equals.ts': 'const x = 1;\nexport = x;',
  });
  const ownExportNames = (file: string): readonly string[] =>
    moduleShape(join(root, file), () => undefined).ownExportNames;

  assert.deepEqual(
    ['a.ts', 'default-class.ts', 'default-function.ts', 'equals.ts'].map(
      ownExportNames,
    ),
    [
      ['c', 'd', 'e', 'F', 'G', 'H', 'I', 'J', 'k', 'm', 'b', 'default'],
      ['default'],
      ['default'],
      [],
    ],
  );
});

test('a named import from a file that only re-exports counts as an import of only the file that exports the name', (context) => {
  const modules = modulesOf(context, {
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

test('a name is followed through chains of re-exporting files, renames, export * and the default', (context) => {
  const modules = modulesOf(context, {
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

test('a name is followed only to the first file on the way that does more than re-export', (context) => {
  const modules = modulesOf(context, {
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

test('an import that names nothing counts as an import of everything the file passes on', (context) => {
  const modules = modulesOf(context, {
    'index.ts': "export * from './a'; export * from './b';",
    'a.ts': 'export const a = 1;',
    'b.ts': 'export const b = 2;',
    'namespace.ts': "import * as all from './index';",
    'side.ts': "import './index';",
    'required.ts': "const all = require('./index');",
    'dynamic.ts': "const all = await import('./index');",
    'twice.ts': "import { a } from './index';\nimport './index';",
  });

  assert.deepEqual(dependentsThroughReexports(modules).get('b.ts'), [
    'dynamic.ts',
    'namespace.ts',
    'required.ts',
    'side.ts',
    'twice.ts',
  ]);
});

test('a namespace import beside a default import counts as an import of everything the file passes on', (context) => {
  const modules = modulesOf(context, {
    'index.ts': "export { default } from './a'; export * from './b';",
    'a.ts': 'export default 1;',
    'b.ts': 'export const b = 2;',
    'user.ts': "import a, * as all from './index';",
  });

  assert.deepEqual(dependentsThroughReexports(modules).get('b.ts'), [
    'user.ts',
  ]);
});

test('a name no file is found to export counts as an import of everything the file passes on', (context) => {
  const modules = modulesOf(context, {
    'index.ts': "export * from './a'; export * from 'outside';",
    'a.ts': 'export const a = 1;',
    'user.ts': "import { fromOutside } from './index';",
  });

  assert.deepEqual(dependentsThroughReexports(modules).get('a.ts'), [
    'user.ts',
  ]);
});
