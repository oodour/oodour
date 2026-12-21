import type { AST_NODE_TYPES } from '@typescript-eslint/utils';
import type { JSONSchema4 } from '@typescript-eslint/utils/json-schema';
import type {
  ReportDescriptor,
  RuleContext,
  RuleListener,
} from '@typescript-eslint/utils/ts-eslint';
import {
  createRule,
  type OopRuleDocs,
  type OopRuleModule,
} from './create-rule.ts';
import type { WrappedRule } from './upstream-rule.ts';

/** What a wrapper uses of the rule it wraps, in typescript-eslint's types whichever package the rule comes from. */
interface UpstreamRule {
  readonly meta: { readonly schema: JSONSchema4 | readonly JSONSchema4[] };
  readonly create: (
    context: Readonly<RuleContext<string, unknown[]>>,
  ) => RuleListener;
}

function hasTypeScriptParserServices(
  sourceCode: RuleContext<string, unknown[]>['sourceCode'],
): boolean {
  return (
    sourceCode.parserServices !== undefined &&
    'esTreeNodeToTSNodeMap' in sourceCode.parserServices
  );
}

export interface WrappedRuleDefinition<TOptions extends readonly unknown[]> {
  readonly name: string;
  /** The rule it wraps; its module is `undefined` when its package is not installed. */
  readonly upstream: WrappedRule;
  readonly docs: OopRuleDocs & { readonly description: string };
  readonly message: string;
  readonly defaultOptions: TOptions;
  /**
   * The nodes on which the wrapped rule reads fields only typescript-eslint's parser sets; it crashes on such a node of
   * a tree another parser built, and a file without one lints as usual.
   */
  readonly needsTypeScriptParserOn?: readonly `${AST_NODE_TYPES}`[];
}

/**
 * An existing rule under a message of ours: it keeps the wrapped rule's checks, options schema and message data (such
 * as `{{max}}`), and gives every report the one message `found`. When the wrapped rule is missing, the wrapper
 * still loads, and throws only when a config turns it on.
 */
export function wrapRule<TOptions extends readonly unknown[]>(
  definition: WrappedRuleDefinition<TOptions>,
): OopRuleModule<'found', TOptions> {
  const { name, docs, message, defaultOptions } = definition;
  const { id: wraps, module } = definition.upstream;
  const upstream = isUpstreamRule(module) ? module : undefined;

  return createRule<TOptions, 'found'>({
    name,
    meta: {
      type: 'suggestion',
      docs: { ...docs, wraps },
      messages: { found: message },
      // Without the wrapped rule there is no schema to check options against; `create` throws before they matter.
      schema: upstream?.meta.schema ?? { type: 'array' },
      defaultOptions,
    },
    create(context, options) {
      if (upstream === undefined) {
        throw new Error(
          `@oodour/${name} wraps ${wraps}, which could not be loaded: install its plugin.`,
        );
      }

      const { needsTypeScriptParserOn: nodes = [] } = definition;

      if (
        nodes.length > 0 &&
        !hasTypeScriptParserServices(context.sourceCode)
      ) {
        return refusingListener(name, nodes);
      }

      return upstream.create(forwardingContext(context, options));
    },
  });
}

/** A listener that throws on each of `nodes`, so a file another parser built fails only where the wrapped rule would crash. */
function refusingListener(
  name: string,
  nodes: readonly `${AST_NODE_TYPES}`[],
): RuleListener {
  const refuse = (): never => {
    throw new Error(
      `@oodour/${name} needs typescript-eslint's parser, which reads JavaScript too: set ` +
        '`languageOptions.parser` for the files it lints.',
    );
  };

  return Object.fromEntries(nodes.map((node) => [node, refuse]));
}

/**
 * The context the wrapped rule runs with: it reads `options`, and every report it makes goes out under the one message
 * `found`, without the wrapped rule's suggestions.
 */
function forwardingContext(
  context: Readonly<RuleContext<'found', readonly unknown[]>>,
  options: readonly unknown[],
): Readonly<RuleContext<string, unknown[]>> {
  // ESLint freezes the context, so a Proxy may not change `options` or `report`; an object that inherits from the
  // context and shadows both may.
  const forwarding: unknown = Object.create(context, {
    options: { value: options },
    report: {
      value: (descriptor: ReportDescriptor<string>) => {
        context.report({
          ...descriptor,
          messageId: 'found',
          suggest: null,
        });
      },
    },
  });

  if (!isRuleContext(forwarding)) {
    throw new Error(
      // Stryker disable next-line StringLiteral: never thrown, as the forwarding object inherits from a rule context
      'The forwarding context lost the rule context it inherits from.',
    );
  }

  return forwarding;
}

function isRuleContext(
  value: unknown,
): value is Readonly<RuleContext<string, unknown[]>> {
  // Stryker disable ConditionalExpression: `true` holds for its one argument, which inherits from a rule context; `false` throws for every wrapped rule, which every wrapper test kills
  return (
    typeof value === 'object' &&
    value !== null &&
    'report' in value &&
    typeof value.report === 'function' &&
    'sourceCode' in value &&
    typeof value.sourceCode === 'object'
  );
}

// Stryker restore ConditionalExpression
function isUpstreamRule(value: unknown): value is UpstreamRule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'create' in value &&
    typeof value.create === 'function' &&
    'meta' in value &&
    hasSchema(value.meta)
  );
}

function hasSchema(meta: unknown): boolean {
  return (
    typeof meta === 'object' &&
    meta !== null &&
    'schema' in meta &&
    typeof meta.schema === 'object' &&
    meta.schema !== null
  );
}
