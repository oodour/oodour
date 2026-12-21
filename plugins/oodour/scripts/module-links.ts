import { type ModuleShape, passedOnAs } from './module-shape.ts';

export interface ModuleFacts {
  /**
   * The files it imports. Where a file that does more than re-export names a file that only re-exports once, by names
   * alone, that file stands in for the files the names come from.
   */
  readonly imports: readonly string[];
  readonly reexportsOnly: boolean;
  readonly concreteClasses: readonly string[];
  readonly concreteClassesNamed: readonly string[];
}

const present = <T>(value: T | undefined): T[] =>
  value === undefined ? [] : [value];

/** What a search finds in one file itself under a name, before it follows the file's re-exports. */
type FoundHere = (
  at: string,
  wanted: string,
  shape: ModuleShape,
) => string | undefined;

/**
 * What a file exports under a name, through any re-exports. Each file and name is looked at once per search, so files
 * that re-export each other cost no more than a chain.
 */
function reexportSearch(
  shapes: ReadonlyMap<string, ModuleShape>,
  foundHere: FoundHere,
): (file: string, name: string) => string | undefined {
  const seen = new Set<string>();
  const search = (at: string, wanted: string): string | undefined => {
    const facts = shapes.get(at);
    const key = `${at}\n${wanted}`;

    if (facts === undefined || seen.has(key)) {
      return undefined;
    }

    seen.add(key);

    const own = foundHere(at, wanted, facts);

    if (own !== undefined) {
      return own;
    }

    for (const { from, originalNameByExportName } of facts.reexports) {
      const original = passedOnAs(originalNameByExportName, wanted);
      const found = original === undefined ? undefined : search(from, original);

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  };

  return search;
}

/**
 * The first file on the way from a file that only re-exports, through files that only re-export, which exports the
 * name, declared there or passed on from elsewhere.
 */
function fileExporting(
  shapes: ReadonlyMap<string, ModuleShape>,
): (barrel: string, name: string) => string | undefined {
  const throughBarrels = new Map(
    [...shapes].map(([file, shape]) => [
      file,
      shape.reexportsOnly ? shape : { ...shape, reexports: [] },
    ]),
  );
  const exportsName = (file: string, name: string): boolean =>
    reexportSearch(shapes, (at, wanted, shape) =>
      shape.ownExportNames.includes(wanted) ? at : undefined,
    )(file, name) !== undefined;

  return (barrel, name) =>
    reexportSearch(throughBarrels, (at, wanted, shape) =>
      !shape.reexportsOnly && exportsName(at, wanted) ? at : undefined,
    )(barrel, name);
}

/** The files a file imports, a file that only re-exports and is named once, by names alone, replaced by the files behind the names. */
function importsBehindReexports(
  shapes: ReadonlyMap<string, ModuleShape>,
  {
    imports,
    reexportsOnly,
    importedNames,
    reexports,
    namespaceImports,
  }: ModuleShape,
  behind: (barrel: string, name: string) => string | undefined,
): readonly string[] {
  const taken = Map.groupBy(
    [
      ...importedNames,
      ...reexports.flatMap(({ from, originalNameByExportName }) =>
        originalNameByExportName === 'all'
          ? []
          : [...originalNameByExportName.values()].map((name) => ({
              from,
              name,
            })),
      ),
    ],
    ({ from }) => from,
  );
  const namesFrom = (imported: string): string[] | undefined => {
    const names = taken.get(imported);

    return names && [...new Set(names.map(({ name }) => name))];
  };
  const byNamesAlone = (imported: string): boolean =>
    imports.indexOf(imported) === imports.lastIndexOf(imported) &&
    !namespaceImports.includes(imported) &&
    shapes.get(imported)?.reexportsOnly === true;
  const behindNames = (imported: string): string[] | undefined =>
    byNamesAlone(imported)
      ? namesFrom(imported)?.map((name) => behind(imported, name) ?? imported)
      : undefined;

  return reexportsOnly
    ? imports
    : imports.flatMap((imported) => behindNames(imported) ?? [imported]);
}

/** Follows re-exports to the concrete classes each file names. */
export function linkModules(
  shapes: ReadonlyMap<string, ModuleShape>,
): ReadonlyMap<string, ModuleFacts> {
  const classExported = (file: string, name: string): string | undefined =>
    reexportSearch(shapes, (_at, wanted, shape) =>
      shape.classNameByExportName.get(wanted),
    )(file, name);
  const behind = fileExporting(shapes);

  return new Map(
    [...shapes].map(([file, shape]) => {
      const imported = shape.importedNames.flatMap(({ from, name }) =>
        present(classExported(from, name)),
      );
      const concreteClassesNamed = [
        ...new Set([...imported, ...shape.createdClasses]),
      ].sort();

      return [
        file,
        {
          imports: importsBehindReexports(shapes, shape, behind),
          reexportsOnly: shape.reexportsOnly,
          concreteClasses: [...new Set(shape.classNameByExportName.values())],
          concreteClassesNamed,
        },
      ];
    }),
  );
}

/**
 * Who imports each file, counting an import of a file that only re-exports as an import of what it passes on: of the
 * files the imported names come from, as `linkModules` lists them, and of everything it passes on for an import that
 * names nothing (a namespace import, an import for its side effects, `require()`, `import()`) or a name no file of
 * the set is found to export.
 */
export function dependentsThroughReexports(
  modules: ReadonlyMap<string, ModuleFacts>,
): ReadonlyMap<string, readonly string[]> {
  const importers = Map.groupBy(
    [...modules].flatMap(([file, { imports }]) =>
      [...new Set(imports)].map((imported) => ({ file, imported })),
    ),
    ({ imported }) => imported,
  );

  // A breadth-first walk through the files that only re-export, each entered once.
  const dependents = (file: string): string[] => {
    const found = new Set<string>();
    const passedThrough = new Set([file]);
    const waiting = [file];

    for (const reached of waiting) {
      for (const { file: importer } of importers.get(reached) ?? []) {
        if (passedThrough.has(importer)) {
          continue;
        }

        if (modules.get(importer)?.reexportsOnly === true) {
          passedThrough.add(importer);
          waiting.push(importer);
        } else {
          found.add(importer);
        }
      }
    }

    return [...found].sort();
  };

  return new Map([...modules.keys()].map((file) => [file, dependents(file)]));
}
