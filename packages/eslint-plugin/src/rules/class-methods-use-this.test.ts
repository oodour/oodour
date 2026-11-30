import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  presetMessages,
  presetMessagesParsingJsAsTypeScript,
} from '../testing/rule-messages.ts';
import { testRule } from '../testing/rule-testers.ts';
import { classMethodsUseThis } from './class-methods-use-this.ts';

test('the strict preset reports a method that uses no state with a message that names the smell, the cure and why no change is automatic', () => {
  const messages = presetMessages(
    'strict',
    'class-methods-use-this',
    'class NoDiscount { rate() { return 0; } }',
    'discount.ts',
  );

  assert.deepEqual(messages, [
    "Stop and look: Feature Envy, the method 'rate' uses no state of its object. Look at whose data it reads. Cure: " +
      'Move Function to that object, or to a module function for a pure calculation; keep `static` only for a method ' +
      "that builds an instance. No automatic change: the method's new home is a design choice.",
  ]);
});

test("the rule fails on a class in a file ESLint's own parser read, naming the parser it needs", () => {
  assert.throws(
    () =>
      presetMessages(
        'strict',
        'class-methods-use-this',
        'class NoDiscount { rate() { return 0; } }',
        'discount.js',
      ),
    {
      message:
        "@oodour/class-methods-use-this needs typescript-eslint's parser, which reads JavaScript too: set " +
        '`languageOptions.parser` for the files it lints.\nOccurred while linting discount.js:1\n' +
        'Rule: "@oodour/class-methods-use-this"',
    },
  );
});

test("the rule fails on a class expression in a file ESLint's own parser read", () => {
  assert.throws(
    () =>
      presetMessages(
        'strict',
        'class-methods-use-this',
        'export const NoDiscount = class { rate() { return 0; } };',
        'discount.js',
      ),
    /needs typescript-eslint's parser/,
  );
});

test("the strict preset lints a file without a class that ESLint's own parser read, as an eslint.config.js", () => {
  const messages = presetMessages(
    'strict',
    'class-methods-use-this',
    'const discount = { rate: () => 0 };\nexport default discount;',
    'eslint.config.js',
  );

  assert.deepEqual(messages, []);
});

test("the strict preset reports in a JavaScript file that typescript-eslint's parser reads", () => {
  const messages = presetMessagesParsingJsAsTypeScript(
    'strict',
    'class-methods-use-this',
    'class NoDiscount { rate() { return 0; } }',
    'discount.js',
  );

  assert.equal(messages.length, 1);
});

testRule(classMethodsUseThis, {
  valid: [
    'interface Discount { rate(): number }\nclass NoDiscount implements Discount { rate() { return 0; } }',
    'class Discount { factor = 1; rate() { return this.factor; } }\nclass NoDiscount extends Discount { override rate() { return 0; } }',
    'class Money { constructor(cents) { this.cents = cents; } static zero() { return new Money(0); } }',
  ],
  invalid: [
    {
      code: 'class Invoice { format(total: number) { return `$${String(total)}`; } }',
      errors: [{ messageId: 'found', data: { name: "method 'format'" } }],
    },
    // The documented limit: a Null Object that plays its role without declaring `implements` is reported.
    {
      code: 'class NoDiscount { rate() { return 0; } }',
      errors: [{ messageId: 'found', data: { name: "method 'rate'" } }],
    },
  ],
});
