import type { AST_NODE_TYPES } from '@typescript-eslint/utils';
import type { JSONSchema4 } from '@typescript-eslint/utils/json-schema';
import type {
  ReportDescriptor,
  RuleContext,
  RuleListener,
} from '@typescript-eslint/utils/ts-eslint';
import { createRequire } from 'node:module';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import {
  createRule,
  type OopRuleDocs,
  type OopRuleModule,
  type Remedy,
} from './create-rule.ts';

/** The remedy of every size limit: a limit says where to look, and the cure is a split only a person can name. */
export const sizeRemedy: Remedy = {
  kind: 'none',
  because:
    'which pieces to split out, and their names, are for a person to choose',
};

/** What a wrapper uses of the rule it wraps, in typescript-eslint's types whichever package the rule comes from. */
interface UpstreamRule {
  readonly meta: { readonly schema: JSONSchema4 | readonly JSONSchema4[] };
  readonly create: (
    context: Readonly<RuleContext<string, unknown[]>>,
  ) => RuleListener;
}

/** A rule to wrap: its ID, which the error names when it cannot be loaded, and its module as loaded, if it was. */
export interface WrappedRule {
  readonly id: string;
  readonly module: unknown;
}

/** An ESLint core rule, to hand to `wrapRule`. */
export function coreRule(name: string): WrappedRule {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- ESLint 10 has no other route to a core rule's module
  return { id: name, module: builtinRules.get(name) };
}

/** A rule of a plugin this package depends on, under the prefix its rule IDs take, such as `'unicorn/'`. */
export function pluginRule(
  prefix: string,
  rules: Readonly<Record<string, unknown>>,
  ruleName: string,
): WrappedRule {
  return { id: `${prefix}${ruleName}`, module: rules[ruleName] };
}

const require = createRequire(import.meta.url);

/** A rule of a plugin package the consumer may not have installed, under the prefix its rule IDs take, such as `'unicorn/'`. */
export function optionalPluginRule(
  prefix: string,
  packageName: string,
  ruleName: string,
  load: (id: string) => unknown = require,
): WrappedRule {
  return {
    id: `${prefix}${ruleName}`,
    module: loadedRule(packageName, ruleName, load),
  };
}

function loadedRule(
  packageName: string,
  ruleName: string,
  load: (id: string) => unknown,
): unknown {
  const plugin = loadedPlugin(packageName, load);

  return hasRules(plugin) ? ownRule(plugin.rules, ruleName) : undefined;
}

/** The plugin package as loaded, or `undefined` when it is not installed. */
function loadedPlugin(
  packageName: string,
  load: (id: string) => unknown,
): unknown {
  try {
    return load(packageName);
  } catch (error) {
    if (isModuleNotFound(error)) {
      return undefined;
    }

    throw error;
  }
}

function isModuleNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'MODULE_NOT_FOUND'
  );
}

function hasRules(value: unknown): value is { readonly rules: unknown } {
  return typeof value === 'object' && value !== null && 'rules' in value;
}

function ownRule(rules: unknown, ruleName: string): unknown {
  return typeof rules === 'object' &&
    rules !== null &&
    Object.hasOwn(rules, ruleName)
    ? Object.getOwnPropertyDescriptor(rules, ruleName)?.value
    : undefined;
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
      docs,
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
        const refuse = (): never => {
          throw new Error(
            `@oodour/${name} needs typescript-eslint's parser, which reads JavaScript too: set ` +
              '`languageOptions.parser` for the files it lints.',
          );
        };

        return Object.fromEntries(nodes.map((node) => [node, refuse]));
      }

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

      return upstream.create(forwarding);
    },
  });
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
