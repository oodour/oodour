import {
  passedOnAs,
  type ModuleShape,
  type ReexportedNames,
} from './metrics/module-shape.ts';

/** The caller's resolver, which may read the disk: a specifier from a file to a file in the set, or undefined. */
export type ResolveImport = (
  specifier: string,
  fromFile: string,
) => string | undefined;

/** A file's place in the import graph once its specifiers are resolved. */
export interface ModuleFacts {
  /**
   * The files of the set it imports, in the order it names them. Where a file that does more than re-export names a
   * file that only re-exports once, by names alone, that file stands in for the files the names come from.
   */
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
  const linked = linkReexports(shapes, resolve);
  const graph = {
    linked,
    throughBarrels: new Map(
      [...linked].map(([file, facts]) => [
        file,
        facts.shape.reexportsOnly ? facts : { ...facts, reexports: [] },
      ]),
    ),
  };

  return new Map(
    [...shapes].map(([file, shape]) => {
      const imported = shape.importedNames.flatMap(({ specifier, name }) =>
        present(resolve(specifier, file)).flatMap((from) =>
          present(classExported(linked, from, name)),
        ),
      );

      return [
        file,
        {
          imports: importsBehindReexports(graph, shape, file, resolve),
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

/** A shape with the files its re-exports resolve to. */
interface Linked {
  readonly shape: ModuleShape;
  readonly reexports: readonly {
    readonly from: string;
    readonly originalNameByExportName: ReexportedNames;
  }[];
}

/** The linked shapes, and the same with re-exports kept only for the files that only re-export. */
interface Graph {
  readonly linked: ReadonlyMap<string, Linked>;
  readonly throughBarrels: ReadonlyMap<string, Linked>;
}

function linkReexports(
  shapes: ReadonlyMap<string, ModuleShape>,
  resolve: ResolveImport,
): ReadonlyMap<string, Linked> {
  return new Map(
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
}

function classExported(
  linked: ReadonlyMap<string, Linked>,
  file: string,
  name: string,
): string | undefined {
  return new ReexportSearch(linked, (_at, wanted, shape) =>
    shape.classNameByExportName.get(wanted),
  ).find(file, name);
}

/** The files a file imports, a file that only re-exports and is named once, by names alone, replaced by the files behind the names. */
function importsBehindReexports(
  graph: Graph,
  shape: ModuleShape,
  file: string,
  resolve: ResolveImport,
): string[] {
  const imports = shape.importSpecifiers.flatMap((specifier) =>
    present(resolve(specifier, file)),
  );
  const taken = namesTaken(shape, file, resolve);
  const wholly = new Set(
    shape.namespaceImports.flatMap((specifier) =>
      present(resolve(specifier, file)),
    ),
  );
  const byNamesAlone = (imported: string): boolean =>
    imports.indexOf(imported) === imports.lastIndexOf(imported) &&
    !wholly.has(imported) &&
    graph.linked.get(imported)?.shape.reexportsOnly === true;
  const behindNames = (imported: string): string[] | undefined =>
    byNamesAlone(imported)
      ? taken
          .get(imported)
          ?.map((name) => fileExporting(graph, imported, name) ?? imported)
      : undefined;

  return shape.reexportsOnly
    ? imports
    : imports.flatMap((imported) => behindNames(imported) ?? [imported]);
}

/** The names a file imports or passes on by name, by the file of the set each comes from. */
function namesTaken(
  shape: ModuleShape,
  file: string,
  resolve: ResolveImport,
): ReadonlyMap<string, string[]> {
  const named = [
    ...shape.importedNames,
    ...shape.reexports.flatMap(({ specifier, originalNameByExportName }) =>
      originalNameByExportName === 'all'
        ? []
        : [...originalNameByExportName.values()].map((name) => ({
            specifier,
            name,
          })),
    ),
  ].flatMap(({ specifier, name }) =>
    present(resolve(specifier, file)).map((from) => ({ from, name })),
  );

  return new Map(
    [...Map.groupBy(named, ({ from }) => from)].map(([from, names]) => [
      from,
      [...new Set(names.map(({ name }) => name))],
    ]),
  );
}

/**
 * The first file on the way from `barrel` through files that only re-export which exports `name`, declared there or
 * passed on from elsewhere, or undefined when none does.
 */
function fileExporting(
  { linked, throughBarrels }: Graph,
  barrel: string,
  name: string,
): string | undefined {
  return new ReexportSearch(throughBarrels, (at, wanted, shape) =>
    !shape.reexportsOnly && exportsName(linked, at, wanted) ? at : undefined,
  ).find(barrel, name);
}

const exportsName = (
  linked: ReadonlyMap<string, Linked>,
  file: string,
  name: string,
): boolean =>
  new ReexportSearch(linked, (at, wanted, shape) =>
    shape.ownExportNames.includes(wanted) ? at : undefined,
  ).find(file, name) !== undefined;

/** What a search finds in one file itself under a name, before it follows the file's re-exports. */
type FoundHere = (
  at: string,
  wanted: string,
  shape: ModuleShape,
) => string | undefined;

/**
 * What a file exports under a name, through any re-exports. Each file and name is looked at once per search, so
 * files that re-export each other cost no more than a chain.
 */
class ReexportSearch {
  readonly #linked: ReadonlyMap<string, Linked>;
  readonly #foundHere: FoundHere;
  readonly #seen = new Set<string>();

  constructor(linked: ReadonlyMap<string, Linked>, foundHere: FoundHere) {
    this.#linked = linked;
    this.#foundHere = foundHere;
  }

  find(at: string, wanted: string): string | undefined {
    const facts = this.#linked.get(at);
    const key = `${at}\n${wanted}`;

    if (facts === undefined || this.#seen.has(key)) {
      return undefined;
    }

    this.#seen.add(key);

    return (
      this.#foundHere(at, wanted, facts.shape) ??
      this.#throughReexports(facts, wanted)
    );
  }

  #throughReexports({ reexports }: Linked, wanted: string): string | undefined {
    for (const { from, originalNameByExportName } of reexports) {
      const found = this.#passedOn(
        from,
        passedOnAs(originalNameByExportName, wanted),
      );

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }

  // A re-export that does not pass the name on leads nowhere.
  #passedOn(from: string, original: string | undefined): string | undefined {
    return original === undefined ? undefined : this.find(from, original);
  }
}

/**
 * Who imports each file, counting an import of a file that only re-exports as an import of what it passes on: of the
 * files the imported names come from, as `linkModules` lists them, and of everything it passes on for an import that
 * names nothing (a namespace import, an import for its side effects, `require()`, `import()`, an import type) or a
 * name no file of the set is found to export.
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
