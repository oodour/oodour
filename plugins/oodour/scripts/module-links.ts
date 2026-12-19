import { type ModuleShape, passedOnAs } from './module-shape.ts';

export interface ModuleFacts {
  readonly imports: readonly string[];
  readonly reexportsOnly: boolean;
  readonly concreteClasses: readonly string[];
  readonly concreteClassesNamed: readonly string[];
}

const present = <T>(value: T | undefined): T[] =>
  value === undefined ? [] : [value];

/** Follows re-exports to the concrete classes each file names. */
export function linkModules(
  shapes: ReadonlyMap<string, ModuleShape>,
): ReadonlyMap<string, ModuleFacts> {
  // Each file and name is looked at once per search, so files that re-export each other cost no more than a chain.
  const classExported = (file: string, name: string): string | undefined => {
    const seen = new Set<string>();
    const search = (at: string, wanted: string): string | undefined => {
      const facts = shapes.get(at);
      const key = `${at}\n${wanted}`;

      if (facts === undefined || seen.has(key)) {
        return undefined;
      }

      seen.add(key);

      const own = facts.classNameByExportName.get(wanted);

      if (own !== undefined) {
        return own;
      }

      for (const { from, originalNameByExportName } of facts.reexports) {
        const original = passedOnAs(originalNameByExportName, wanted);
        const found =
          original === undefined ? undefined : search(from, original);

        if (found !== undefined) {
          return found;
        }
      }

      return undefined;
    };

    return search(file, name);
  };

  return new Map(
    [...shapes].map(
      ([
        file,
        {
          imports,
          reexportsOnly,
          classNameByExportName,
          importedNames,
          createdClasses,
        },
      ]) => {
        const imported = importedNames.flatMap(({ from, name }) =>
          present(classExported(from, name)),
        );
        const concreteClassesNamed = [
          ...new Set([...imported, ...createdClasses]),
        ].sort();

        return [
          file,
          {
            imports,
            reexportsOnly,
            concreteClasses: [...new Set(classNameByExportName.values())],
            concreteClassesNamed,
          },
        ];
      },
    ),
  );
}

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
