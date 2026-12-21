import eslintCommentsPlugin from '@eslint-community/eslint-plugin-eslint-comments';
import tseslintPlugin from '@typescript-eslint/eslint-plugin';
import type { Companion, OopRuleModule, Tier } from './create-rule.ts';
import { listCues, listTurnedOff, type CatalogRow } from './existing-rules.ts';
import { optionalPluginRule } from './upstream-rule.ts';

/** The prefix of this plugin's rule IDs: `@oodour/type-hopping-chain`. */
export const pluginNamespace = '@oodour';

/**
 * A flat config object, typed wider than ESLint's own `Linter.Config` on purpose: a rule built with typescript-eslint's
 * types does not type-check as an ESLint rule, so a plugin object holding one cannot be typed as `ESLint.Plugin`. This
 * shape is assignable to `Linter.Config` and accepted by `defineConfig`, the route typescript-eslint itself takes.
 * A plugin is any object, since eslint-plugin-eslint-comments has no `meta`.
 * The arrays stay mutable because `defineConfig` does not accept readonly ones.
 */
export interface OopConfig {
  readonly name: string;
  readonly plugins?: Readonly<Record<string, object>>;
  readonly ignores?: string[];
  readonly rules?: Readonly<
    Record<string, 'error' | 'off' | ['error', ...unknown[]]>
  >;
}

/**
 * Where a rule with `skipsTestFiles` stays off: test files by the naming conventions and test folders RuboCop and Qlty
 * treat as tests, and declaration files. fallow-config uses the same test globs, without the declaration-file one.
 */
export const testFileGlobs = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/__tests__/**',
  '**/test/**',
  '**/tests/**',
  '**/spec/**',
  '**/e2e/**',
  '**/*.d.ts',
];

// A type literal, not an interface: ESLint's `Plugin.configs` is a string-keyed record, and only a type literal is
// assignable to one without an index signature of its own.
export type OopConfigs = {
  readonly recommended: OopConfig[];
  readonly 'recommended-type-checked': OopConfig[];
  readonly strict: OopConfig[];
  readonly 'strict-type-checked': OopConfig[];
  readonly recommendedTypeChecked: OopConfig[];
  readonly strictTypeChecked: OopConfig[];
  /** Only the conflicts turned off, for a consumer who wants their own setup to stop working against OOdour. */
  readonly conflicts: OopConfig[];
  /** The unicorn cues, for a consumer who registers eslint-plugin-unicorn under `unicorn`. */
  readonly unicorn: OopConfig[];
  /** The sonarjs cues, for a consumer who registers eslint-plugin-sonarjs under `sonarjs`. */
  readonly sonarjs: OopConfig[];
  /** The functional cues, for a consumer who registers eslint-plugin-functional under `functional`. Needs type information. */
  readonly functional: OopConfig[];
};

/** What a preset registers under `pluginNamespace`: the plugin object itself. */
export interface RegisteredPlugin {
  readonly meta: {
    readonly name: string;
    readonly version: string;
    readonly namespace: string;
  };
  readonly rules: Readonly<Record<string, OopRuleModule>>;
}

/** Derives every preset from the rule registry; there is no list of rule names here. */
export function buildConfigs(plugin: RegisteredPlugin): OopConfigs {
  const presets = new PresetBuilder(plugin);
  const untyped = (entry: PresetEntry): boolean => !entry.typed;
  const recommendedTier = (entry: PresetEntry): boolean =>
    entry.tier === 'recommended';
  const recommendedTypeChecked = presets.preset(
    'oodour/recommended-type-checked',
    recommendedTier,
    rulesOf,
  );
  const strictTypeChecked = presets.preset(
    'oodour/strict-type-checked',
    () => true,
    strictRulesOf,
  );

  return {
    recommended: presets.preset(
      'oodour/recommended',
      (entry) =>
        recommendedTier(entry) && untyped(entry) && !entry.defaultsNeedTypes,
      rulesOf,
    ),
    'recommended-type-checked': recommendedTypeChecked,
    strict: presets.preset('oodour/strict', untyped, strictRulesOf),
    'strict-type-checked': strictTypeChecked,
    recommendedTypeChecked,
    strictTypeChecked,
    conflicts: [presets.conflicts],
    unicorn: presets.companion('unicorn'),
    sonarjs: presets.companion('sonarjs'),
    functional: presets.companion('functional'),
  };
}

/** How a preset turns its entries into rule settings: the regular settings, or the strict ones. */
type RulesOf = (
  entries: readonly PresetEntry[],
) => NonNullable<OopConfig['rules']>;

/** The configs one plugin's rule registry and the existing-rule catalog make up. */
class PresetBuilder {
  readonly conflicts: OopConfig = {
    name: 'oodour/conflicts',
    rules: Object.fromEntries(
      listTurnedOff('conflict').map(({ id }) => [id, 'off']),
    ),
  };
  readonly #plugin: RegisteredPlugin;
  readonly #plugins: OopConfig;
  readonly #allEntries: readonly PresetEntry[];

  constructor(plugin: RegisteredPlugin) {
    this.#plugin = plugin;
    this.#plugins = {
      name: 'oodour/plugins',
      plugins: {
        [pluginNamespace]: plugin,
        '@typescript-eslint': tseslintPlugin,
        '@eslint-community/eslint-comments': eslintCommentsPlugin,
      },
    };
    this.#allEntries = [...ownRuleEntries(plugin), ...cueEntries()];
  }

  // A rule that needs an optional plugin goes in that plugin's companion config, since turning on a rule of an
  // unregistered plugin throws, and a wrapper of a missing rule throws too.
  companion(source: Companion): OopConfig[] {
    const entries = this.#allEntries.filter(
      (entry) => entry.companion === source,
    );

    return [
      {
        name: `oodour/${source}`,
        plugins: { [pluginNamespace]: this.#plugin },
        rules: { ...duplicatesOf(entries), ...rulesOf(entries) },
      },
    ];
  }

  preset(
    name: string,
    keep: (entry: PresetEntry) => boolean,
    rulesFor: RulesOf,
  ): OopConfig[] {
    const entries = this.#allEntries.filter(
      (entry) => entry.companion === undefined && keep(entry),
    );

    return [
      this.#plugins,
      {
        name,
        rules: rulesFor(entries.filter((entry) => !entry.skipsTestFiles)),
      },
      {
        name: `${name}/outside-test-files`,
        ignores: testFileGlobs,
        rules: rulesFor(entries.filter((entry) => entry.skipsTestFiles)),
      },
      { name: 'oodour/duplicates', rules: duplicatesOf(entries) },
      this.conflicts,
    ];
  }
}

/** Turns off each existing rule whose replacement `entries` turn on, so one problem is reported once. */
function duplicatesOf(
  entries: readonly PresetEntry[],
): NonNullable<OopConfig['rules']> {
  const turnedOn = new Set(entries.map(({ id }) => id));

  return Object.fromEntries(
    listTurnedOff('duplicateOf').flatMap(({ id, stance }) =>
      'duplicateOf' in stance && turnedOn.has(stance.duplicateOf)
        ? [[id, 'off']]
        : [],
    ),
  );
}

const rulesOf: RulesOf = (entries) =>
  Object.fromEntries(entries.map(({ id, setting }) => [id, setting]));

const strictRulesOf: RulesOf = (entries) =>
  Object.fromEntries(
    entries.map(({ id, setting, strictSetting }) => [
      id,
      strictSetting ?? setting,
    ]),
  );

/** A rule a preset turns on: one of this plugin's own, or a cue from the catalog. */
export interface PresetEntry {
  readonly id: string;
  readonly setting: 'error' | ['error', ...unknown[]];
  /** The setting in the strict presets, when it differs from `setting`. */
  readonly strictSetting?: ['error', ...unknown[]];
  readonly tier: Tier;
  readonly typed: boolean;
  readonly defaultsNeedTypes: boolean;
  readonly skipsTestFiles: boolean;
  /** The companion config the rule goes in instead of the presets, when it needs an optional plugin. */
  readonly companion: Companion | undefined;
}

// The catalog sources a consumer may lack: their cues go in their companion config.
const companions: readonly Companion[] = ['unicorn', 'sonarjs', 'functional'];

function ownRuleEntries(plugin: RegisteredPlugin): readonly PresetEntry[] {
  return Object.entries(plugin.rules).map(([name, rule]) => ({
    id: `${pluginNamespace}/${name}`,
    setting: 'error',
    ...(rule.meta.docs.strictOptions === undefined
      ? {}
      : {
          strictSetting: [
            'error',
            ...rule.meta.docs.strictOptions,
          ] satisfies PresetEntry['setting'],
        }),
    tier: rule.meta.docs.tier,
    typed: rule.meta.docs.requiresTypeChecking,
    defaultsNeedTypes: rule.meta.docs.defaultsNeedTypes === true,
    skipsTestFiles: rule.meta.docs.skipsTestFiles === true,
    companion: rule.meta.docs.companion,
  }));
}

export function cueEntries(): readonly PresetEntry[] {
  return listCues().map((row) => {
    const { id, source, stance } = row;

    return {
      id,
      setting: ['error', ...(stance.options ?? [])],
      tier: stance.tier,
      typed: requiresTypeChecking(row),
      defaultsNeedTypes: false,
      skipsTestFiles: false,
      companion: companions.find((name) => name === source),
    };
  });
}

// Core rules never need type information. A companion's rule is read from its plugin when installed.
function requiresTypeChecking({ source, name }: CatalogRow): boolean {
  const companion = companions.find((candidate) => candidate === source);
  const rule: unknown =
    companion === undefined
      ? source === '@typescript-eslint'
        ? tseslintPlugin.rules[name]
        : undefined
      : optionalPluginRule('', `eslint-plugin-${companion}`, name).module;

  return hasTypedDocs(rule);
}

function hasTypedDocs(rule: unknown): boolean {
  const meta = isObject(rule) && 'meta' in rule ? rule.meta : undefined;
  const docs = isObject(meta) && 'docs' in meta ? meta.docs : undefined;

  return (
    isObject(docs) &&
    'requiresTypeChecking' in docs &&
    docs.requiresTypeChecking === true
  );
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}
