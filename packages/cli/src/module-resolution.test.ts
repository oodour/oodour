import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folderWith } from './fixtures.ts';
import { nodeHost } from './host.ts';
import { boundedTo } from './module-resolution.ts';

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

test('a path holding a NUL byte names nothing, so an import that holds one resolves to nothing', (context) => {
  const root = folderWith(context, { 'b.ts': '' });
  const files = boundedTo(root, nodeHost);
  const withNul = join(root, 'b\0c');

  assert.deepEqual(
    [
      ...answersAbout(files, withNul, withNul, withNul),
      files.realpath(withNul),
    ],
    [false, undefined, false, [], withNul],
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
