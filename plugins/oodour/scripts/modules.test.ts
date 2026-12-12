import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { folderWith, writeFiles } from './fixtures.ts';
import {
  boundedTo,
  dependentsThroughReexports,
  readModules,
} from './modules.ts';
import { nodeHost } from './host.ts';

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

// What the file system answers about a file and a folder: whether each exists, the file's text, and what the folder
// `listed` holds.
const answersAbout = (
  files: ReturnType<typeof boundedTo>,
  file: string,
  folder: string,
  listed: string,
): readonly unknown[] => [
  files.fileExists(file),
  files.readFile(file),
  files.directoryExists(folder),
  files.getDirectories(listed),
];

test('configs and imports are read through a file system that has nothing outside the root', (context) => {
  const outside = folderWith(context, { 'x.json': '{}', 'sub/w.json': '{}' });
  const root = folderWith(context, { 'y.json': '{}', 'lib/z.json': '{}' });
  const files = boundedTo(root, nodeHost);

  assert.deepEqual(
    answersAbout(files, join(outside, 'x.json'), outside, outside),
    [false, undefined, false, []],
  );
  assert.deepEqual(
    answersAbout(files, join(root, 'y.json'), join(root, 'lib'), root),
    [true, '{}', true, ['lib']],
  );
});

test('a link inside the root that leads outside it leads nowhere', (context) => {
  const outside = folderWith(context, { 'x.json': '{}' });
  const root = folderWith(context, {});
  symlinkSync(outside, join(root, 'linked'), 'junction');
  const files = boundedTo(root, nodeHost);
  const through = join(root, 'linked', 'x.json');

  assert.deepEqual(
    [
      files.fileExists(through),
      files.readFile(through),
      files.directoryExists(join(root, 'linked')),
      files.realpath(through),
    ],
    [false, undefined, false, through],
  );
});

test('reading a config lists no folders, since only its compiler options count', (context) => {
  const root = folderWith(context, { 'y.json': '{}' });

  assert.deepEqual(
    boundedTo(root, nodeHost).readDirectory(root, ['.json'], undefined, [
      '**/*',
    ]),
    [],
  );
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
