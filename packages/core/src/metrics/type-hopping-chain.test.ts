import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTyped, measure, parseSource, typeHoppingChain } from '../index.ts';
import { typedSource } from '../testing/typed-source.ts';

/** Each chain the metric keeps, as its text and the number of types it steps through. */
function chains(text: string): [string, number][] {
  return measure(typedSource(text), [typeHoppingChain])
    .of(typeHoppingChain)
    .flatMap(({ value }) => value)
    .map(({ node, count }) => [text.slice(...node.range), count]);
}

const declarations = [
  'interface Address { city: string }',
  'interface Customer { address: Address; name: string; getAddress(): Address; getName(): string }',
  'interface Order { customer: Customer; maybe?: Customer }',
  'declare const order: Order;',
  'declare const names: Record<string, number>;',
].join('\n');

describe('typeHoppingChain', () => {
  it('refuses a source that came without the types of a program', () => {
    const source = parseSource('order.customer.address.city;', 'file.ts');

    assert.ok(!('parseError' in source));
    assert.equal(isTyped(source), false);
    assert.throws(
      // @ts-expect-error a source without types takes syntax metrics only
      () => measure(source, [typeHoppingChain]),
      /^Error: The metric 'type-hopping-chain' needs the types of a program, which file\.ts came without\.$/,
    );
  });

  it('says what it needs', () => {
    assert.equal(typeHoppingChain.needs, 'types');
    assert.equal(isTyped(typedSource('')), true);
  });

  it('goes by its name', () => {
    assert.equal(typeHoppingChain.name, 'type-hopping-chain');
  });

  it('keeps a chain that steps through two or more types, with their number', () => {
    assert.deepEqual(
      chains(
        `${declarations}\norder.customer.address.city;\norder.customer.name;`,
      ),
      [
        ['order.customer.address.city', 3],
        ['order.customer.name', 2],
      ],
    );
  });

  it('has no measurement for a file whose chains stay on one type', () => {
    const source = typedSource(`${declarations}\norder.customer;`);

    assert.deepEqual(
      measure(source, [typeHoppingChain]).of(typeHoppingChain),
      [],
    );
  });

  it('follows a chain through a method call', () => {
    assert.deepEqual(
      chains(`${declarations}\norder.customer.getAddress().city;`),
      [['order.customer.getAddress().city', 3]],
    );
  });

  it('ends a chain at a call nothing reads from', () => {
    assert.deepEqual(chains(`${declarations}\norder.customer.getAddress();`), [
      ['order.customer.getAddress', 2],
    ]);
  });

  it('starts a chain of its own at an argument of a call that is read from', () => {
    const text = `${declarations}\ndeclare function lookup(name: string): string;\nlookup(order.customer.name).length;`;

    assert.deepEqual(chains(text), [['order.customer.name', 2]]);
  });

  it('starts a chain of its own at a computed key', () => {
    assert.deepEqual(chains(`${declarations}\nnames[order.customer.name];`), [
      ['order.customer.name', 2],
    ]);
  });

  it('starts a chain of its own at a computed key that calls a method', () => {
    const text = `${declarations}\nnames[order.customer.getName()];`;

    assert.deepEqual(chains(text), [['order.customer.getName', 2]]);
  });

  it('follows a chain through non-null assertions', () => {
    assert.deepEqual(chains(`${declarations}\norder.maybe!.address!.city;`), [
      ['order.maybe!.address!.city', 3],
    ]);
  });

  it('follows a chain through an as assertion', () => {
    const text = `${declarations}\n(order.customer as Customer).address.city;`;

    assert.deepEqual(chains(text), [
      ['(order.customer as Customer).address.city', 3],
    ]);
  });

  it('follows a chain through a call read after a non-null assertion', () => {
    const text = `${declarations}\norder.customer.getAddress()!.city;`;

    assert.deepEqual(chains(text), [['order.customer.getAddress()!.city', 3]]);
  });
});
