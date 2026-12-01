import {
  AST_NODE_TYPES as T,
  type TSESTree,
} from '@typescript-eslint/typescript-estree';
import type ts from 'typescript';
import { defineMetric } from '../metric.ts';
import { propertyName } from '../property-name.ts';
import { type ExistingTypes, typeAt } from '../source.ts';

/** One key of one named type given a default in more than one place of a file. */
export interface RepeatedDefault {
  /** The name of the type the key belongs to. */
  readonly type: string;
  readonly key: string;
  /** Each place that supplies the default, in source order: the read with `??` or `||`, or the destructured property. */
  readonly sites: readonly [TSESTree.Node, TSESTree.Node, ...TSESTree.Node[]];
}

interface Site {
  readonly type: string;
  /** The declaration that names the type, so two types of one name stay apart. */
  readonly declaration: ts.Declaration;
  readonly key: string;
  readonly node: TSESTree.Node;
}

/**
 * The keys of a named type (an interface, a type alias or a class) that a file gives a default in more than one
 * place: `spec.limit ?? 10` or `spec.limit || 10`, optional chains included, and `{ limit = 10 }` destructured from a
 * value of that type. Values of an inline object type and plain values do not count. Needs the program's types, so
 * only a typed source takes it.
 */
export const repeatedDefault = defineMetric({
  name: 'repeated-default',
  needs: 'types',
  units: ['file'],
  open: (): Site[] => [],
  enter(node, sites, _at, { types }) {
    const site = defaulted(node);

    if (site === undefined) {
      return;
    }

    const named = namedType(site.object, types);

    if (named !== undefined) {
      sites.push({ ...named, key: site.key, node });
    }
  },
  close: (sites): readonly RepeatedDefault[] | undefined => {
    const repeats = [...groupBy(sites).values()].flatMap(
      ([first, second, ...rest]): RepeatedDefault[] =>
        first === undefined || second === undefined
          ? []
          : [
              {
                type: first.type,
                key: first.key,
                sites: [
                  first.node,
                  second.node,
                  ...rest.map(({ node }) => node),
                ],
              },
            ],
    );

    return repeats.length === 0 ? undefined : repeats;
  },
});

/** The object and key a default is given for, or undefined when the node gives none. */
function defaulted(node: TSESTree.Node): KeyRead | undefined {
  if (node.type === T.LogicalExpression) {
    return fallbackOperators.has(node.operator)
      ? readWithFallback(node)
      : undefined;
  }

  return node.type === T.Property ? destructuredWithDefault(node) : undefined;
}

const fallbackOperators: ReadonlySet<string> = new Set(['??', '||']);

interface KeyRead {
  readonly object: TSESTree.Node;
  readonly key: string;
}

/** `spec.limit ?? 10`, unless the fallback reads another field of the same object. */
function readWithFallback(
  node: TSESTree.LogicalExpression,
): KeyRead | undefined {
  const read = memberRead(node.left);
  const fallback = memberRead(node.right);

  return read !== undefined &&
    fallback !== undefined &&
    isSameObject(read.object, fallback.object)
    ? undefined
    : read;
}

/** `{ limit = 10 }` in an object pattern. */
function destructuredWithDefault(node: TSESTree.Property): KeyRead | undefined {
  if (
    node.value.type !== T.AssignmentPattern ||
    node.parent.type !== T.ObjectPattern
  ) {
    return undefined;
  }

  const key = propertyName(node);

  return key === null ? undefined : { object: node.parent, key };
}

/** Whether two reads name the same variable or both `this`: a fallback to another field, not a default. */
function isSameObject(a: TSESTree.Node, b: TSESTree.Node): boolean {
  return a.type === T.Identifier && b.type === T.Identifier
    ? a.name === b.name
    : a.type === T.ThisExpression && b.type === T.ThisExpression;
}

function memberRead(read: TSESTree.Node): KeyRead | undefined {
  const member = read.type === T.ChainExpression ? read.expression : read;

  if (member.type !== T.MemberExpression) {
    return undefined;
  }

  const key = propertyName(member);

  return key === null ? undefined : { object: member.object, key };
}

/** The named type of a value, `undefined` and `null` set aside, or undefined for an inline or plain type. */
function namedType(
  object: TSESTree.Node,
  types: ExistingTypes,
): { readonly type: string; readonly declaration: ts.Declaration } | undefined {
  const { checker, type } = typeAt(types, object);
  const present = checker.getNonNullableType(type);
  const symbol = present.aliasSymbol ?? present.getSymbol();

  return symbol === undefined || symbol.name.startsWith('__')
    ? undefined
    : ownDeclaration(symbol, types.program);
}

/** The symbol's name and first declaration, when the program's own code declares it. */
function ownDeclaration(
  symbol: ts.Symbol,
  program: ts.Program,
): { readonly type: string; readonly declaration: ts.Declaration } | undefined {
  const declaration = symbol.declarations?.[0];

  return declaration === undefined || isLibrary(declaration, program)
    ? undefined
    : { type: symbol.name, declaration };
}

/** Whether the program's own code declares it, not the standard library or an installed package. */
function isLibrary(declaration: ts.Declaration, program: ts.Program): boolean {
  const file = declaration.getSourceFile();

  return (
    program.isSourceFileDefaultLibrary(file) ||
    program.isSourceFileFromExternalLibrary(file)
  );
}

function groupBy(sites: readonly Site[]): Map<string, Site[]> {
  const declarations = new Map<ts.Declaration, number>();
  const groups = new Map<string, Site[]>();

  for (const site of sites) {
    const id = declarations.get(site.declaration) ?? declarations.size;

    declarations.set(site.declaration, id);
    const group = `${String(id)}.${site.key}`;

    groups.set(group, [...(groups.get(group) ?? []), site]);
  }

  return groups;
}
