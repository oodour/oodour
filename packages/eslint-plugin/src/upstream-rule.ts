import { createRequire } from 'node:module';
import { builtinRules } from 'eslint/use-at-your-own-risk';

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
  const loaded = loadedPlugin(packageName, load);
  // `require` of an ES module plugin returns its namespace, which holds the plugin as `default`.
  const plugin =
    isObject(loaded) && !('rules' in loaded) && 'default' in loaded
      ? loaded.default
      : loaded;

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
    if (isPackageNotFound(error, packageName)) {
      return undefined;
    }

    throw error;
  }
}

// A missing dependency of the package raises the same code, under that dependency's name.
function isPackageNotFound(error: unknown, packageName: string): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'MODULE_NOT_FOUND' &&
    error.message.startsWith(`Cannot find module '${packageName}'`)
  );
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function hasRules(value: unknown): value is { readonly rules: unknown } {
  return isObject(value) && 'rules' in value;
}

// An inherited property has no own descriptor, so only the plugin's own rules are found.
function ownRule(rules: unknown, ruleName: string): unknown {
  return isObject(rules)
    ? Object.getOwnPropertyDescriptor(rules, ruleName)?.value
    : undefined;
}
