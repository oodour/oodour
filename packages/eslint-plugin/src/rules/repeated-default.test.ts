import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testRule } from '../testing/rule-testers.ts';
import { repeatedDefault } from './repeated-default.ts';

test('repeated-default names the smell, the key, the first place and the cure', () => {
  assert.match(
    repeatedDefault.meta.messages.repeated,
    /^Stop and look: Duplicated Code, '\{\{key\}\}' of \{\{type\}\} gets a default here and on line \{\{first\}\}, so the two can drift apart and a change to the default means finding every copy\. Look for the one place that builds objects from \{\{type\}\}\. Cure: give the default that one home, the factory or constructor, or Split Phase: fill every default in once where the value enters, and let the rest of the code read the result\. No automatic change: which place should own the default/u,
  );
});

const spec = 'interface Spec { limit?: number; title?: string }';

testRule(repeatedDefault, {
  valid: [
    { code: `${spec} function a(spec: Spec) { return spec.limit ?? 10; }` },
    {
      code: `${spec} function a(spec: Spec) { return spec.limit ?? 10; } function b(spec: Spec) { return spec.title ?? 'x'; }`,
    },
    {
      code: 'function a(o: { limit?: number }) { return o.limit ?? 10; } function b(o: { limit?: number }) { return o.limit ?? 10; }',
    },
  ],
  invalid: [
    {
      name: 'a default in the factory and again where the spec is read',
      code: [
        spec,
        'function create(spec: Spec) { return { limit: spec.limit ?? 10 }; }',
        'function page({ limit = 10 }: Spec) { return limit; }',
        'function show(spec: Spec) { return spec.limit || 20; }',
      ].join('\n'),
      errors: [
        {
          messageId: 'repeated',
          line: 3,
          data: { type: 'Spec', key: 'limit', first: '2' },
        },
        {
          messageId: 'repeated',
          line: 4,
          data: { type: 'Spec', key: 'limit', first: '2' },
        },
      ],
    },
  ],
});
