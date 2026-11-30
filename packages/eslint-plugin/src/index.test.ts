import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import plugin, { oodourRules } from './index.ts';

test('require returns the plugin itself, as a CommonJS config and eslint-doc-generator load it', () => {
  const loaded: unknown = createRequire(import.meta.url)('./index.ts');

  assert.equal(loaded, plugin);
});

test('oodourRules holds every rule of this plugin that a config turns on', () => {
  const prefix = `${plugin.meta.namespace}/`;
  const turnedOn = Object.values(plugin.configs)
    .flat()
    .flatMap(({ rules = {} }) => Object.entries(rules))
    .flatMap(([id, setting]) =>
      id.startsWith(prefix) && setting !== 'off'
        ? [id.slice(prefix.length)]
        : [],
    );

  assert.deepEqual(
    [...new Set(turnedOn)].filter((name) => !Object.hasOwn(oodourRules, name)),
    [],
  );
  assert.ok(turnedOn.length > 0);
});
