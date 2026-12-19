import { join } from 'node:path';
import type { Host } from './host.ts';
import { linkModules, type ModuleFacts } from './module-links.ts';
import { importResolver } from './module-resolution.ts';
import { moduleShape } from './module-shape.ts';

/** Reads each file's shape, its imports resolved to `files`, and links the shapes. */
export function readModules(
  root: string,
  files: readonly string[],
  host: Host,
): ReadonlyMap<string, ModuleFacts> {
  const resolverFor = importResolver(root, files, host);

  return linkModules(
    new Map(
      files.map((file) => {
        const path = join(root, file);

        return [file, moduleShape(path, resolverFor(path))] as const;
      }),
    ),
  );
}
