import { readFileSync } from 'node:fs';
import ts from 'typescript';

/** The names one re-export passes on: some names, each by its original name, or with `export *` every name but the default. */
export type ReexportedNames = ReadonlyMap<string, string> | 'all';

/** The name a re-export takes `name` from, or undefined when it does not pass `name` on. */
export function passedOnAs(
  originals: ReexportedNames,
  name: string,
): string | undefined {
  if (originals !== 'all') {
    return originals.get(name);
  }

  return name === 'default' ? undefined : name;
}

/** What one file says about modules, with each module it names resolved to a scanned file. */
export interface ModuleShape {
  readonly imports: readonly string[];
  readonly reexportsOnly: boolean;
  readonly classNameByExportName: ReadonlyMap<string, string>;
  /** The names exported from the file's own scope, `default` included; names bound by destructuring are left out. */
  readonly ownExportNames: readonly string[];
  readonly reexports: readonly {
    readonly from: string;
    readonly originalNameByExportName: ReexportedNames;
  }[];
  readonly importedNames: readonly {
    readonly from: string;
    readonly name: string;
  }[];
  /** The files imported as a namespace, `import * as`, which takes every name they export. */
  readonly namespaceImports: readonly string[];
  readonly createdClasses: readonly string[];
}

const present = <T>(value: T | undefined): T[] =>
  value === undefined ? [] : [value];

export function moduleShape(
  path: string,
  resolve: (specifier: string) => string | undefined,
): ModuleShape {
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const { statements } = source;

  return {
    imports: ts
      .preProcessFile(text, true, true)
      .importedFiles.flatMap(({ fileName }) => present(resolve(fileName))),
    reexportsOnly:
      statements.some(ts.isExportDeclaration) &&
      statements.every(
        (statement) =>
          ts.isExportDeclaration(statement) ||
          ts.isImportDeclaration(statement),
      ),
    classNameByExportName: concreteClassesByExportName(statements),
    ownExportNames: statements.flatMap(ownExportNamesOf),
    reexports: reexportsOf(statements, resolve),
    importedNames: importedNamesOf(statements, resolve),
    namespaceImports: namespaceImportsOf(statements, resolve),
    createdClasses: createdClassesOf(source),
  };
}

const defaultExportNames = (statement: ts.ExportAssignment): string[] =>
  statement.isExportEquals === true ? [] : ['default'];

function ownExportNamesOf(statement: ts.Statement): string[] {
  if (ts.isExportAssignment(statement)) {
    return defaultExportNames(statement);
  }

  return ts.isExportDeclaration(statement)
    ? localNameByExportName(statement).map(([exported]) => exported)
    : exportedDeclarationNames(statement);
}

function exportedDeclarationNames(statement: ts.Statement): string[] {
  if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
    return [];
  }

  return hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
    ? ['default']
    : declaredNames(statement);
}

const identifierNames = (node: ts.Node | undefined): string[] =>
  node !== undefined && ts.isIdentifier(node) ? [node.text] : [];

function declaredNames(statement: ts.Statement): string[] {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap(({ name }) =>
      identifierNames(name),
    );
  }

  return identifierNames(
    ts.isDeclarationStatement(statement) ? statement.name : undefined,
  );
}

function reexportsOf(
  statements: readonly ts.Statement[],
  resolve: (specifier: string) => string | undefined,
): ModuleShape['reexports'] {
  return [
    ...statements
      .filter(ts.isExportDeclaration)
      .flatMap((declaration) => reexportFrom(declaration, resolve)),
    ...importsExported(statements, resolve),
  ];
}

/** An `export { … }` of names an import bound passes them on from the file they were imported from. */
function importsExported(
  statements: readonly ts.Statement[],
  resolve: (specifier: string) => string | undefined,
): ModuleShape['reexports'] {
  const imported = importBindingsOf(statements, resolve);

  return statements
    .filter(ts.isExportDeclaration)
    .flatMap(localNameByExportName)
    .flatMap(([exported, local]) =>
      present(imported.get(local)).map(({ from, name }) => ({
        from,
        originalNameByExportName: new Map([[exported, name]]),
      })),
    );
}

function reexportFrom(
  { moduleSpecifier, exportClause }: ts.ExportDeclaration,
  resolve: (specifier: string) => string | undefined,
): ModuleShape['reexports'] {
  const from =
    moduleSpecifier && ts.isStringLiteral(moduleSpecifier)
      ? resolve(moduleSpecifier.text)
      : undefined;

  if (
    from === undefined ||
    (exportClause !== undefined && !ts.isNamedExports(exportClause))
  ) {
    return [];
  }

  const originalNameByExportName =
    exportClause === undefined
      ? ('all' as const)
      : new Map(namesExportedBy(exportClause));

  return [{ from, originalNameByExportName }];
}

function importedNamesOf(
  statements: readonly ts.Statement[],
  resolve: (specifier: string) => string | undefined,
): ModuleShape['importedNames'] {
  return statements
    .filter(ts.isImportDeclaration)
    .flatMap(({ moduleSpecifier, importClause }) => {
      const from = ts.isStringLiteral(moduleSpecifier)
        ? resolve(moduleSpecifier.text)
        : undefined;

      return from === undefined
        ? []
        : exportedNamesImportedBy(importClause).map((name) => ({
            from,
            name,
          }));
    });
}

/** The name each import binds in the file, with the file and the name it takes there; namespace imports left out. */
function importBindingsOf(
  statements: readonly ts.Statement[],
  resolve: (specifier: string) => string | undefined,
): ReadonlyMap<string, ModuleShape['importedNames'][number]> {
  return new Map(
    statements
      .filter(ts.isImportDeclaration)
      .flatMap(({ moduleSpecifier, importClause }) => {
        const from = ts.isStringLiteral(moduleSpecifier)
          ? resolve(moduleSpecifier.text)
          : undefined;
        const bindings = [
          ...present(importClause?.name).map(
            ({ text }) => [text, 'default'] as const,
          ),
          ...present(importClause?.namedBindings)
            .filter(ts.isNamedImports)
            .flatMap(({ elements }) =>
              elements.map(
                ({ name, propertyName }) =>
                  [name.text, (propertyName ?? name).text] as const,
              ),
            ),
        ];

        return from === undefined
          ? []
          : bindings.map(([local, name]) => [local, { from, name }] as const);
      }),
  );
}

function namespaceImportsOf(
  statements: readonly ts.Statement[],
  resolve: (specifier: string) => string | undefined,
): string[] {
  return statements
    .filter(ts.isImportDeclaration)
    .filter(({ importClause }) =>
      present(importClause?.namedBindings).some(ts.isNamespaceImport),
    )
    .map(({ moduleSpecifier }) => moduleSpecifier)
    .filter(ts.isStringLiteral)
    .flatMap(({ text }) => present(resolve(text)));
}

function concreteClassesByExportName(
  statements: readonly ts.Statement[],
): ReadonlyMap<string, string> {
  const concrete = statements
    .filter(ts.isClassDeclaration)
    .filter(
      (declaration) => !hasModifier(declaration, ts.SyntaxKind.AbstractKeyword),
    );
  const declaredHere = new Set(
    concrete.flatMap(({ name }) => present(name?.text)),
  );
  const exportedWhereDeclared = concrete
    .filter((declaration) =>
      hasModifier(declaration, ts.SyntaxKind.ExportKeyword),
    )
    .map((declaration) => {
      const name = declaration.name?.text ?? 'default';

      return [
        hasModifier(declaration, ts.SyntaxKind.DefaultKeyword)
          ? 'default'
          : name,
        name,
      ] as const;
    });
  const exportedLater = statements
    .flatMap(localNameByExportName)
    .filter(([, name]) => declaredHere.has(name));

  return new Map([...exportedWhereDeclared, ...exportedLater]);
}

function localNameByExportName(
  statement: ts.Statement,
): (readonly [string, string])[] {
  if (
    ts.isExportAssignment(statement) &&
    !statement.isExportEquals &&
    ts.isIdentifier(statement.expression)
  ) {
    return [['default', statement.expression.text]];
  }

  const clause =
    ts.isExportDeclaration(statement) && statement.moduleSpecifier === undefined
      ? statement.exportClause
      : undefined;

  return clause !== undefined && ts.isNamedExports(clause)
    ? namesExportedBy(clause)
    : [];
}

function namesExportedBy(
  clause: ts.NamedExports,
): (readonly [string, string])[] {
  return clause.elements.map(({ name, propertyName }) => [
    name.text,
    (propertyName ?? name).text,
  ]);
}

function exportedNamesImportedBy(
  clause: ts.ImportClause | undefined,
): string[] {
  return [
    ...present(clause?.name).map(() => 'default'),
    ...present(clause?.namedBindings)
      .filter(ts.isNamedImports)
      .flatMap(({ elements }) =>
        elements.map((element) => (element.propertyName ?? element.name).text),
      ),
  ];
}

function createdClassesOf(source: ts.SourceFile): string[] {
  const declared = new Set(
    source.statements
      .filter(ts.isClassDeclaration)
      .flatMap(({ name }) => present(name?.text)),
  );
  const created = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      declared.has(node.expression.text)
    ) {
      created.add(node.expression.text);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return [...created];
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    (ts.canHaveModifiers(node) &&
      ts.getModifiers(node)?.some((modifier) => modifier.kind === kind)) ??
    false
  );
}
