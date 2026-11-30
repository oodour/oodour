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

/** The name a re-export takes `name` from, or undefined when it does not pass `name` on. */
function passedOnAs(
  originals: ModuleShape['reexports'][number]['originalNameByExportName'],
  name: string,
): string | undefined {
  if (originals !== 'all') {
    return originals.get(name);
  }

  return name === 'default' ? undefined : name;
}

/** Resolves every shape's specifiers once, through `resolve`, and follows re-exports to the concrete classes each file names. */
export function linkModules(
  shapes: ReadonlyMap<string, ModuleShape>,
  resolve: ResolveImport,
): ReadonlyMap<string, ModuleFacts> {
  const linked = linkReexports(shapes, resolve);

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

/** A shape with the files its re-exports resolve to. */
interface Linked {
  readonly shape: ModuleShape;
  readonly reexports: readonly {
    readonly from: string;
    readonly originalNameByExportName: ModuleShape['reexports'][number]['originalNameByExportName'];
  }[];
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
  return new ReexportSearch(linked).classExported(file, name);
}

/**
 * The concrete class a file exports under a name, through any re-exports. Each file and name is looked at once per
 * search, so files that re-export each other cost no more than a chain.
 */
class ReexportSearch {
  readonly #linked: ReadonlyMap<string, Linked>;
  readonly #seen = new Set<string>();

  constructor(linked: ReadonlyMap<string, Linked>) {
    this.#linked = linked;
  }

  classExported(at: string, wanted: string): string | undefined {
    const facts = this.#linked.get(at);
    const key = `${at}\n${wanted}`;

    if (facts === undefined || this.#seen.has(key)) {
      return undefined;
    }

    this.#seen.add(key);

    return (
      facts.shape.classNameByExportName.get(wanted) ??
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
    return original === undefined
      ? undefined
      : this.classExported(from, original);
  }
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
