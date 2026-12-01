import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presetMessages } from '../testing/rule-messages.ts';
import { testRule } from '../testing/rule-testers.ts';
import { messageProbe } from './message-probe.ts';

test('the strict preset reports a probed message with a message that names the smell, the subject and the cure', () => {
  const messages = presetMessages(
    'strict',
    'message-probe',
    'export function draw(shape) { shape.render?.(); }',
    'draw.ts',
  );

  assert.deepEqual(messages, [
    "Stop and look: Manual Dispatch, this code asks whether 'shape.render' is there before sending it. Look for what " +
      'each collaborator should do when it has nothing to do here. Cure: define the duck type, a message every ' +
      'collaborator answers, one that does nothing where nothing is the behaviour (a Null Object or an empty hook), ' +
      'and keep any check that must stay in one wrapper at the edge or in the factory. No automatic change: which ' +
      'object should answer with nothing is a design decision no tool can make.',
  ]);
});

testRule(messageProbe, {
  valid: [
    {
      name: 'a message sent without asking',
      code: 'function draw(shape) { shape.render(); }',
    },
    {
      name: 'a message sent at the top of a file, where the walk up reaches the root',
      code: 'shape.render();',
    },
    {
      name: 'a probe followed by reading the member as data',
      code: "function show(result) { if ('parseError' in result) { log(result.parseError); } }",
    },
    {
      name: 'a check on whether the receiver is there',
      code: 'function draw(shape) { shape?.render(); }',
    },
    {
      name: 'a probe in a function that parses a value of unknown shape',
      code: "function isRule(value: any): value is Rule { return typeof value.create === 'function' && value.create(); }",
    },
  ],
  invalid: [
    {
      name: 'an optional call of an optional hook',
      code: 'function walk(node, enter) { enter?.(node); }',
      errors: [{ messageId: 'found', line: 1, data: { subject: 'enter' } }],
    },
    {
      name: 'a send guarded by asking whether the member is a function',
      code: `
        function draw(shape) {
          if (typeof shape.render === 'function') {
            shape.render();
          }
        }
      `,
      errors: [
        { messageId: 'found', line: 4, data: { subject: 'shape.render' } },
      ],
    },
  ],
});
