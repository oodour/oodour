import type { ModuleShape } from './metrics/module-shape.ts';

/** The caller's resolver, which may read the disk: a specifier from a file to a file in the set, or undefined. */
export type ResolveImport = (
  specifier: string,
  fromFile: string,
) => string | undefined;

/** A file's place in the import graph once its specifiers are resolved. */
export interface ModuleFacts {
  /** The files of the set it imports, in the order it names them. */
  readonly imports: readonly string[];
  readonly reexportsOnly: boolean;
  /** The classes it declares and exports that are not abstract. */
  readonly concreteClasses: readonly string[];
  /** The concrete classes it imports, through any re-exports, and those of its own it creates, sorted. */
  readonly concreteClassesNamed: readonly string[];
}

const present = <TValue>(value: TValue | undefined): TValue[] =>
  value === undefined ? [] : [value];

/** Resolves every shape's specifiers once, through `resolve`, and follows re-exports to the concrete classes each file names. */
export function linkModules(
  shapes: ReadonlyMap<string, ModuleShape>,
  resolve: ResolveImport,
): ReadonlyMap<string, ModuleFacts> {
  const linked = new Map(
    [...shapes].map(([file, shape]) => [
      file,
      {
        shape,
        reexports: shape.reexports.flatMap(
          ({ specifier, originalNameByExportName }) =>
            present(resolve(specifier, file)).map((from) => ({
              from,
              originalNameByExportName,
            })),
        ),
      },
    ]),
  );

  const classExported = (
    file: string,
    name: string,
    passed: ReadonlySet<string>,
  ): string | undefined => {
    const facts = linked.get(file);
    const own = facts?.shape.classNameByExportName.get(name);

    if (own !== undefined || facts === undefined || passed.has(file)) {
      return own;
    }

    return facts.reexports
      .map(({ from, originalNameByExportName: originals }) => {
        const original =
          originals === 'all'
            ? name === 'default'
              ? undefined
              : name
            : originals.get(name);

        return original === undefined
          ? undefined
          : classExported(from, original, new Set([...passed, file]));
      })
      .find((found) => found !== undefined);
  };

  return new Map(
    [...shapes].map(([file, shape]) => {
      const imported = shape.importedNames.flatMap(({ specifier, name }) =>
        present(resolve(specifier, file)).flatMap((from) =>
          present(classExported(from, name, new Set())),
        ),
      );

      return [
        file,
        {
          imports: shape.importSpecifiers.flatMap((specifier) =>
            present(resolve(specifier, file)),
          ),
          reexportsOnly: shape.reexportsOnly,
          concreteClasses: [...new Set(shape.classNameByExportName.values())],
          concreteClassesNamed: [
            ...new Set([...imported, ...shape.createdClasses]),
          ].sort(),
        },
      ];
    }),
  );
}

/** Who imports each file, counting an import of a file that only re-exports as an import of what it re-exports. */
export function dependentsThroughReexports(
  modules: ReadonlyMap<string, ModuleFacts>,
): ReadonlyMap<string, readonly string[]> {
  const importers = Map.groupBy(
    [...modules].flatMap(([file, { imports }]) =>
      [...new Set(imports)].map((imported) => ({ file, imported })),
    ),
    ({ imported }) => imported,
  );

  const dependents = (
    file: string,
    passedThrough: ReadonlySet<string>,
  ): string[] =>
    (importers.get(file) ?? [])
      .map((edge) => edge.file)
      .filter((importer) => !passedThrough.has(importer))
      .flatMap((importer) =>
        modules.get(importer)?.reexportsOnly === true
          ? dependents(importer, new Set([...passedThrough, importer]))
          : [importer],
      );

  return new Map(
    [...modules.keys()].map((file) => [
      file,
      [...new Set(dependents(file, new Set([file])))].sort(),
    ]),
  );
}
