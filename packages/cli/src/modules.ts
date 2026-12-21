import { join } from 'node:path';
import {
  linkModules,
  type ModuleFacts,
  type ModuleShape,
  type ResolveImport,
} from '@oodour/core';
import type { Host } from './host.ts';
import { importResolver } from './module-resolution.ts';

/** Links the shapes of the files that parsed; an import resolves to any of `files`, parsed or not. */
export function readModules(
  root: string,
  files: readonly string[],
  shapes: ReadonlyMap<string, ModuleShape>,
  host: Host,
): ReadonlyMap<string, ModuleFacts> {
  return linkModules(shapes, resolverByFile(root, files, host));
}

function resolverByFile(
  root: string,
  files: readonly string[],
  host: Host,
): ResolveImport {
  const resolverFor = importResolver(root, files, host);
  const byFile = new Map<string, ReturnType<typeof resolverFor>>();

  return (specifier, fromFile) => {
    const resolve = byFile.get(fromFile) ?? resolverFor(join(root, fromFile));
    // Stryker disable next-line CallExpression: the resolver built again resolves the same way; keeping it only saves time
    byFile.set(fromFile, resolve);

    return resolve(specifier);
  };
}
