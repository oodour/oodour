import {
  AST_NODE_TYPES,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import { defineMetric } from '../metric.ts';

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

/** What one file says about modules, read from its own tree. Specifiers are as written, not yet resolved. */
export interface ModuleShape {
  /**
   * Every module the file names: imports, exports from, `import x = require`, `require()`, `import()`, import types,
   * and in a module the modules it augments. A method named `require` names none.
   */
  readonly importSpecifiers: readonly string[];
  /** True when the file has an export statement and every statement imports or exports without declaring anything. */
  readonly reexportsOnly: boolean;
  /** The classes declared here that are not abstract, by the name each is exported under. */
  readonly classNameByExportName: ReadonlyMap<string, string>;
  /**
   * The names the file exports from its own scope, `default` included: what it declares and exports, and what
   * `export { … }` without `from` exports. Names passed on with `export … from` are in `reexports` only, a name
   * imported and then exported by `export { … }` is in both, and names bound by destructuring are left out.
   */
  readonly ownExportNames: readonly string[];
  /** What the file passes on from other modules, with `export … from` or by exporting a name an import bound. */
  readonly reexports: readonly {
    readonly specifier: string;
    readonly originalNameByExportName: ReexportedNames;
  }[];
  /** The names the file imports from each module, `default` for a default import; namespace imports name none. */
  readonly importedNames: readonly {
    readonly specifier: string;
    readonly name: string;
  }[];
  /** The modules the file imports as a namespace, `import * as`, which takes every name they export. */
  readonly namespaceImports: readonly string[];
  /** The classes declared here that the file creates with `new`. */
  readonly createdClasses: readonly string[];
}

interface Collected {
  readonly importSpecifiers: string[];
  /** The names of the classes created with `new`, each once, in the order first created. */
  readonly created: Set<string>;
}

type ModuleName = TSESTree.Identifier | TSESTree.StringLiteral;

const nameOf = (name: ModuleName): string =>
  name.type === AST_NODE_TYPES.Identifier ? name.name : name.value;

/** A string literal's value, or a template literal's when it has no substitutions. */
function stringOf(node: TSESTree.Node | null): string[] {
  if (node?.type === AST_NODE_TYPES.TemplateLiteral) {
    const [quasi] = node.quasis;

    return node.expressions.length === 0 && quasi?.value.cooked != null
      ? [quasi.value.cooked]
      : [];
  }

  return node?.type === AST_NODE_TYPES.Literal && typeof node.value === 'string'
    ? [node.value]
    : [];
}

const isModuleSyntax = (statement: TSESTree.ProgramStatement): boolean =>
  statement.type === AST_NODE_TYPES.ImportDeclaration ||
  statement.type === AST_NODE_TYPES.ExportAllDeclaration ||
  statement.type === AST_NODE_TYPES.ExportNamedDeclaration ||
  statement.type === AST_NODE_TYPES.ExportDefaultDeclaration ||
  statement.type === AST_NODE_TYPES.TSExportAssignment;

/** In a module, `declare module './x'` augments that module, so it depends on it; in a script it declares one. */
function augmentedModules(
  statements: readonly TSESTree.ProgramStatement[],
): string[] {
  return statements.some(isModuleSyntax)
    ? statements.flatMap((statement) =>
        statement.type === AST_NODE_TYPES.TSModuleDeclaration
          ? stringOf(statement.id)
          : [],
      )
    : [];
}

function specifiersNamedBy(node: TSESTree.Node): string[] {
  switch (node.type) {
    case AST_NODE_TYPES.ImportDeclaration:
    case AST_NODE_TYPES.ExportAllDeclaration:
    case AST_NODE_TYPES.ExportNamedDeclaration:
    case AST_NODE_TYPES.ImportExpression: {
      return stringOf(node.source);
    }

    case AST_NODE_TYPES.TSExternalModuleReference: {
      return stringOf(node.expression);
    }

    case AST_NODE_TYPES.TSImportType: {
      return stringOf(node.source);
    }

    case AST_NODE_TYPES.CallExpression: {
      return requiredSpecifier(node);
    }

    default: {
      return [];
    }
  }
}

/** The module a `require('…')` call names. */
function requiredSpecifier(call: TSESTree.CallExpression): string[] {
  const [argument] = call.arguments;

  return call.callee.type === AST_NODE_TYPES.Identifier &&
    call.callee.name === 'require' &&
    call.arguments.length === 1 &&
    argument !== undefined
    ? stringOf(argument)
    : [];
}

/** The class a statement declares, also behind `export` or `export default`. */
function classDeclaredBy(
  statement: TSESTree.ProgramStatement,
): TSESTree.ClassDeclaration | undefined {
  if (statement.type === AST_NODE_TYPES.ClassDeclaration) {
    return statement;
  }

  if (
    (statement.type === AST_NODE_TYPES.ExportNamedDeclaration ||
      statement.type === AST_NODE_TYPES.ExportDefaultDeclaration) &&
    statement.declaration?.type === AST_NODE_TYPES.ClassDeclaration
  ) {
    return statement.declaration;
  }

  return undefined;
}

const isExportOfNamesOrModule = (
  statement: TSESTree.ProgramStatement,
): boolean =>
  statement.type === AST_NODE_TYPES.ExportAllDeclaration ||
  (statement.type === AST_NODE_TYPES.ExportNamedDeclaration &&
    statement.declaration === null);

function classNamesByExportName(
  statements: readonly TSESTree.ProgramStatement[],
): ReadonlyMap<string, string> {
  const concrete = statements.flatMap((statement) => {
    const declared = classDeclaredBy(statement);

    return declared === undefined || declared.abstract
      ? []
      : [{ statement, declared }];
  });
  const declaredHere = new Set<string | undefined>(
    concrete.map(({ declared }) => declared.id?.name),
  );
  const exportedWhereDeclared = concrete.flatMap(({ statement, declared }) => {
    const name = declared.id?.name ?? 'default';

    // The statement declares a class, so only a plain ClassDeclaration reaches the default.
    switch (statement.type) {
      case AST_NODE_TYPES.ExportDefaultDeclaration: {
        return [['default', name] as const];
      }

      case AST_NODE_TYPES.ExportNamedDeclaration: {
        return [[name, name] as const];
      }

      default: {
        return [];
      }
    }
  });
  const exportedLater = statements
    .flatMap(localNameByExportName)
    .filter(([, name]) => declaredHere.has(name));

  return new Map([...exportedWhereDeclared, ...exportedLater]);
}

function localNameByExportName(
  statement: TSESTree.ProgramStatement,
): (readonly [string, string])[] {
  if (
    statement.type === AST_NODE_TYPES.ExportDefaultDeclaration &&
    statement.declaration.type === AST_NODE_TYPES.Identifier
  ) {
    return [['default', statement.declaration.name]];
  }

  return statement.type === AST_NODE_TYPES.ExportNamedDeclaration &&
    statement.source === null
    ? namesExportedBy(statement.specifiers)
    : [];
}

function namesExportedBy(
  specifiers: readonly TSESTree.ExportSpecifier[],
): (readonly [string, string])[] {
  return specifiers.map(({ exported, local }) => [
    nameOf(exported),
    nameOf(local),
  ]);
}

/** The name each import binds in the file, with the module and the name it takes there; namespace imports left out. */
type ImportBindings = ReadonlyMap<string, ModuleShape['importedNames'][number]>;

function importBindingsOf(
  statements: readonly TSESTree.ProgramStatement[],
): ImportBindings {
  return new Map(
    statements.flatMap((statement) =>
      statement.type === AST_NODE_TYPES.ImportDeclaration
        ? statement.specifiers.flatMap((specifier) =>
            specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier
              ? []
              : [
                  [
                    specifier.local.name,
                    {
                      specifier: statement.source.value,
                      name:
                        specifier.type === AST_NODE_TYPES.ImportSpecifier
                          ? nameOf(specifier.imported)
                          : 'default',
                    },
                  ] as const,
                ],
          )
        : [],
    ),
  );
}

function ownExportNamesOf(statement: TSESTree.ProgramStatement): string[] {
  if (statement.type === AST_NODE_TYPES.ExportDefaultDeclaration) {
    return ['default'];
  }

  return statement.type === AST_NODE_TYPES.ExportNamedDeclaration &&
    statement.source === null
    ? [
        ...declaredNames(statement.declaration),
        ...namesExportedBy(statement.specifiers).map(([exported]) => exported),
      ]
    : [];
}

const identifierNames = (node: TSESTree.Node | null): string[] =>
  node?.type === AST_NODE_TYPES.Identifier ? [node.name] : [];

function declaredNames(
  declaration: TSESTree.NamedExportDeclarations | null,
): string[] {
  if (declaration === null) {
    return [];
  }

  return declaration.type === AST_NODE_TYPES.VariableDeclaration
    ? declaration.declarations.flatMap(({ id }) => identifierNames(id))
    : identifierNames(declaration.id);
}

/** An `export { … }` of names an import bound passes them on from the module they were imported from. */
function reexportsOf(
  statement: TSESTree.ProgramStatement,
  imported: ImportBindings,
): ModuleShape['reexports'] {
  if (
    statement.type === AST_NODE_TYPES.ExportAllDeclaration &&
    statement.exported === null
  ) {
    return [
      { specifier: statement.source.value, originalNameByExportName: 'all' },
    ];
  }

  if (statement.type !== AST_NODE_TYPES.ExportNamedDeclaration) {
    return [];
  }

  if (statement.source !== null) {
    return [
      {
        specifier: statement.source.value,
        originalNameByExportName: new Map(
          namesExportedBy(statement.specifiers),
        ),
      },
    ];
  }

  return namesExportedBy(statement.specifiers).flatMap(([exported, local]) =>
    present(imported.get(local)).map(({ specifier, name }) => ({
      specifier,
      originalNameByExportName: new Map([[exported, name]]),
    })),
  );
}

const present = <TValue>(value: TValue | undefined): TValue[] =>
  value === undefined ? [] : [value];

function importedNamesOf(
  statement: TSESTree.ProgramStatement,
): ModuleShape['importedNames'] {
  if (statement.type !== AST_NODE_TYPES.ImportDeclaration) {
    return [];
  }

  return statement.specifiers.flatMap((specifier) => {
    switch (specifier.type) {
      case AST_NODE_TYPES.ImportDefaultSpecifier: {
        return [{ specifier: statement.source.value, name: 'default' }];
      }

      case AST_NODE_TYPES.ImportSpecifier: {
        return [
          {
            specifier: statement.source.value,
            name: nameOf(specifier.imported),
          },
        ];
      }

      case AST_NODE_TYPES.ImportNamespaceSpecifier: {
        return [];
      }
    }
  });
}

function namespaceImportsOf(statement: TSESTree.ProgramStatement): string[] {
  return statement.type === AST_NODE_TYPES.ImportDeclaration &&
    statement.specifiers.some(
      ({ type }) => type === AST_NODE_TYPES.ImportNamespaceSpecifier,
    )
    ? [statement.source.value]
    : [];
}

/**
 * What a file imports, passes on and exports, and which of its own classes it creates: one value per file, the module
 * facts a hot-spot ranking links into an import graph.
 */
export const moduleShape = defineMetric({
  name: 'module-shape',
  needs: 'syntax',
  units: ['file'],
  open: (): Collected => ({ importSpecifiers: [], created: new Set() }),
  enter(node, collected) {
    collected.importSpecifiers.push(...specifiersNamedBy(node));

    if (
      node.type === AST_NODE_TYPES.NewExpression &&
      node.callee.type === AST_NODE_TYPES.Identifier
    ) {
      collected.created.add(node.callee.name);
    }
  },
  close(
    { importSpecifiers, created },
    { node: { body: statements } },
  ): ModuleShape {
    const declared = new Set<string | undefined>(
      statements.map((statement) => classDeclaredBy(statement)?.id?.name),
    );
    const imported = importBindingsOf(statements);

    return {
      importSpecifiers: [...importSpecifiers, ...augmentedModules(statements)],
      reexportsOnly:
        statements.some(isExportOfNamesOrModule) &&
        statements.every(
          (statement) =>
            isExportOfNamesOrModule(statement) ||
            statement.type === AST_NODE_TYPES.ImportDeclaration,
        ),
      classNameByExportName: classNamesByExportName(statements),
      ownExportNames: statements.flatMap(ownExportNamesOf),
      reexports: statements.flatMap((statement) =>
        reexportsOf(statement, imported),
      ),
      importedNames: statements.flatMap(importedNamesOf),
      namespaceImports: statements.flatMap(namespaceImportsOf),
      createdClasses: [...created].filter((name) => declared.has(name)),
    };
  },
});
