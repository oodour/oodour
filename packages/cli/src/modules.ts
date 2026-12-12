import { dirname, join, relative } from 'node:path';
import {
  linkModules,
  type ModuleFacts,
  type ModuleShape,
  type ResolveImport,
} from '@oodour/core';
import ts from 'typescript';
import { placeBelow } from './below.ts';
import type { Host } from './host.ts';

// TypeScript's own defaults resolve an import as a bundler does, to a JavaScript file too.
const withoutConfig: ts.CompilerOptions = {};

/** Links the shapes of the files that parsed; an import resolves to any of `files`, parsed or not. */
export function readModules(
  root: string,
  files: readonly string[],
  shapes: ReadonlyMap<string, ModuleShape>,
  host: Host,
): ReadonlyMap<string, ModuleFacts> {
  return linkModules(shapes, importResolver(root, files, host));
}

const present = <T>(value: T | undefined): T[] =>
  value === undefined ? [] : [value];

interface BoundedFiles extends ts.ParseConfigFileHost {
  directoryExists(path: string): boolean;
  getDirectories(path: string): string[];
  realpath(path: string): string;
}

// On Windows, reading a path such as \\host\share\x.json sends the user's credentials to that host.
export function boundedTo(root: string, host: Host): BoundedFiles {
  const place = placeBelow(root, host);
  const inside = (path: string): boolean => place(path) !== undefined;

  return {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    getCurrentDirectory: () => root,
    fileExists: (path) => inside(path) && ts.sys.fileExists(path),
    readFile: (path) => (inside(path) ? ts.sys.readFile(path) : undefined),
    directoryExists: (path) => inside(path) && ts.sys.directoryExists(path),
    getDirectories: (path) => (inside(path) ? ts.sys.getDirectories(path) : []),
    realpath: (path) =>
      inside(path) && ts.sys.realpath ? ts.sys.realpath(path) : path,
    readDirectory: () => [],
    onUnRecoverableConfigFileDiagnostic: () => undefined,
  };
}

// Imports resolve as TypeScript resolves them, through a file system that ends at the root, to scanned files only.
function importResolver(
  root: string,
  files: readonly string[],
  host: Host,
): ResolveImport {
  const scanned = new Set(files);
  const system = boundedTo(root, host);
  const optionsFor = compilerOptions(system);
  // One cache per set of compiler options: without it TypeScript probes the same folders again for every import.
  const caches = new Map<ts.CompilerOptions, ts.ModuleResolutionCache>();
  const cacheFor = (options: ts.CompilerOptions): ts.ModuleResolutionCache => {
    const known =
      caches.get(options) ??
      ts.createModuleResolutionCache(root, (name) => name, options);
    // Stryker disable next-line CallExpression: a new cache resolves the same imports; keeping it only saves time
    caches.set(options, known);

    return known;
  };
  const resolversFor = (
    path: string,
  ): ((specifier: string) => string | undefined)[] =>
    optionsFor(path).map((options) => {
      const format = ts.getImpliedNodeFormatForFile(
        path,
        undefined,
        system,
        options,
      );
      const cache = cacheFor(options);

      return (specifier) => {
        const resolved = ts.resolveModuleName(
          specifier,
          path,
          options,
          system,
          cache,
          undefined,
          format,
        );
        const imported =
          resolved.resolvedModule &&
          relative(root, resolved.resolvedModule.resolvedFileName).replaceAll(
            '\\',
            '/',
          );

        return [imported, imported?.replace(/\.d\.([cm]?)ts$/, '.$1js')].find(
          (file) => file !== undefined && scanned.has(file),
        );
      };
    });
  const byFile = new Map<string, ReturnType<typeof resolversFor>>();

  return (specifier, fromFile) => {
    const resolvers =
      byFile.get(fromFile) ?? resolversFor(join(root, fromFile));
    // Stryker disable next-line CallExpression: the resolvers built again resolve the same way; keeping them only saves time
    byFile.set(fromFile, resolvers);

    return resolvers
      .values()
      .map((resolveWith) => resolveWith(specifier))
      .find((found) => found !== undefined);
  };
}

interface Config {
  readonly options: ts.CompilerOptions;
  readonly references: readonly string[];
}

// A config that only references others (one per app, library or test set) holds no options of its own, so a file's
// imports may resolve only through one of the configs it references.
function compilerOptions(
  system: BoundedFiles,
): (path: string) => readonly ts.CompilerOptions[] {
  const read = new Map<string, Config | undefined>();
  const configAt = (path: string): Config | undefined => {
    // Stryker disable next-line ConditionalExpression: `true` reads the config again, which holds the same options and only costs time; `false` reads none, which "an import through a path the nearest tsconfig.json maps names the file it maps to" kills
    if (!read.has(path)) {
      const parsed = ts.getParsedCommandLineOfConfigFile(path, {}, system);
      read.set(
        path,
        parsed && {
          options: parsed.options,
          references: (parsed.projectReferences ?? []).map((reference) =>
            ts.resolveProjectReferencePath(reference),
          ),
        },
      );
    }

    return read.get(path);
  };

  return (path) => {
    const nearest = ts.findConfigFile(dirname(path), (file) =>
      system.fileExists(file),
    );
    const config = nearest === undefined ? undefined : configAt(nearest);

    if (config === undefined) {
      return [withoutConfig];
    }

    return [
      config.options,
      ...config.references.flatMap((reference) =>
        present(configAt(reference)?.options),
      ),
    ];
  };
}
