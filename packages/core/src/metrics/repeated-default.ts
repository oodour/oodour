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

/** One place a file gives a key of a named type a default. */
export interface DefaultSite {
  /** The name of the type the key belongs to. */
  readonly type: string;
  readonly key: string;
  /** The file that declares the type, as the program names it, and the line its declaration starts on. */
  readonly declaredIn: string;
  readonly declaredOn: number;
  /** The read with `??` or `||`, or the destructured property. */
  readonly node: TSESTree.Node;
}

/**
 * Every place a file gives a key of a named type (an interface, a type alias or a class) a default: `spec.limit ??
 * 10` or `spec.limit || 10`, optional chains included, and `{ limit = 10 }` destructured from a value of that type.
 * Values of an inline object type and plain values do not count. Where the type is declared lets a caller group the
 * sites of many files. Needs the program's types, so only a typed source takes it.
 */
export const defaultSites = defineMetric({
  name: 'default-sites',
  needs: 'types',
  units: ['file'],
  open: (): DefaultSite[] => [],
  enter(node, sites, _at, { types }) {
    sites.push(...siteOf(node, types));
  },
  close: (sites): readonly DefaultSite[] | undefined =>
    sites.length === 0 ? undefined : sites,
});

/** The keys of a named type that a file gives a default in more than one place, read as `defaultSites` reads them. */
export const repeatedDefault = defineMetric({
  name: 'repeated-default',
  needs: 'types',
  units: ['file'],
  open: (): DefaultSite[] => [],
  enter(node, sites, _at, { types }) {
    sites.push(...siteOf(node, types));
  },
  close: (sites): readonly RepeatedDefault[] | undefined => {
    const repeats = [...groupDefaultSites(sites).values()].flatMap(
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

/** The node as a default given to a key of a named type, or nothing. */
function siteOf(node: TSESTree.Node, types: ExistingTypes): DefaultSite[] {
  const site = defaulted(node);
  const named = site === undefined ? undefined : namedType(site.object, types);

  return site === undefined || named === undefined
    ? []
    : [{ ...named, key: site.key, node }];
}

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

type NamedType = Pick<DefaultSite, 'type' | 'declaredIn' | 'declaredOn'>;

/** The named type of a value, `undefined` and `null` set aside, or undefined for an inline or plain type. */
function namedType(
  object: TSESTree.Node,
  types: ExistingTypes,
): NamedType | undefined {
  const { checker, type } = typeAt(types, object);
  const present = checker.getNonNullableType(type);
  const symbol = present.aliasSymbol ?? present.getSymbol();

  return symbol === undefined || symbol.name.startsWith('__')
    ? undefined
    : ownDeclaration(symbol, types.program);
}

/** The symbol's name and where it is first declared, when the program's own code declares it. */
function ownDeclaration(
  symbol: ts.Symbol,
  program: ts.Program,
): NamedType | undefined {
  const declaration = symbol.declarations?.[0];

  if (declaration === undefined || isLibrary(declaration, program)) {
    return undefined;
  }

  const file = declaration.getSourceFile();

  return {
    type: symbol.name,
    declaredIn: file.fileName,
    declaredOn:
      file.getLineAndCharacterOfPosition(declaration.getStart()).line + 1,
  };
}

/** Whether the program's own code declares it, not the standard library or an installed package. */
function isLibrary(declaration: ts.Declaration, program: ts.Program): boolean {
  const file = declaration.getSourceFile();

  return (
    program.isSourceFileDefaultLibrary(file) ||
    program.isSourceFileFromExternalLibrary(file)
  );
}

/**
 * The sites grouped by type and key. A type is its name with where it is declared, so two types of one name stay
 * apart; two declarations of one name on one line merge into one type.
 */
export function groupDefaultSites<TSite extends DefaultSite>(
  sites: readonly TSite[],
): Map<string, TSite[]> {
  const groups = new Map<string, TSite[]>();

  for (const site of sites) {
    const group = `${site.declaredIn}:${String(site.declaredOn)}:${site.type}.${site.key}`;

    groups.set(group, [...(groups.get(group) ?? []), site]);
  }

  return groups;
}
