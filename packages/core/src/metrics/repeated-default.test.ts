import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultSites, measure, repeatedDefault } from '../index.ts';
import { typedSource } from '../testing/typed-source.ts';

/** Each key given a default in more than one place, as `<type>.<key>: <lines>`. */
function repeated(text: string): string[] {
  return measure(typedSource(text), [repeatedDefault])
    .of(repeatedDefault)
    .flatMap(({ value }) => value)
    .map(
      ({ type, key, sites }) =>
        `${type}.${key}: ${sites.map(({ loc }) => String(loc.start.line)).join(', ')}`,
    );
}

const spec = 'interface Spec { limit?: number; title?: string }';

describe('repeatedDefault', () => {
  it('is named for the measuring command and needs the types of a program', () => {
    assert.deepEqual(
      [repeatedDefault.name, repeatedDefault.needs],
      ['repeated-default', 'types'],
    );
  });

  it('counts a fallback to a field of another object, or between this and a variable, and leaves this to this alone', () => {
    const text = [
      'class Result {',
      '  deny?: string;',
      '  text?: string;',
      '  a(r: Result) { return this.deny ?? r.text; }',
      '  b(r: Result) { return r.deny ?? this.text; }',
      '  c(r: Result, s: Result) { return r.text ?? s.deny; }',
      '  d(r: Result, s: Result) { return r.text ?? s.deny; }',
      '  e() { return this.text ?? this.deny; }',
      '}',
    ].join('\n');

    assert.deepEqual(repeated(text), [
      'Result.deny: 4, 5',
      'Result.text: 6, 7',
    ]);
  });

  it('leaves a destructured key without a default alone', () => {
    const text = [
      spec,
      'function a(spec: Spec) { const { limit } = spec; return limit; }',
      'function b(spec: Spec) { const { limit } = spec; return limit; }',
    ].join('\n');

    assert.deepEqual(repeated(text), []);
  });

  it('finds one key of a named type given a default in two places, by ?? or by a destructuring default', () => {
    const text = [
      spec,
      'function create(spec: Spec) { return { limit: spec.limit ?? 10 }; }',
      'function page({ limit = 10 }: Spec) { return limit; }',
    ].join('\n');

    assert.deepEqual(repeated(text), ['Spec.limit: 2, 3']);
  });

  it('counts a default given with ||, through an optional chain and on an optional parameter', () => {
    const text = [
      spec,
      "function create(spec: Spec) { return spec.title || 'Untitled'; }",
      "function show(spec?: Spec) { return spec?.title ?? 'Untitled'; }",
    ].join('\n');

    assert.deepEqual(repeated(text), ['Spec.title: 2, 3']);
  });

  it('leaves a fallback to another field of the same object alone', () => {
    const text = [
      'interface Result { deny?: string; text?: string }',
      'function a(r: Result) { return r.deny ?? r.text; }',
      'function b(r: Result) { return r.deny ?? r.text; }',
    ].join('\n');

    assert.deepEqual(repeated(text), []);
  });

  it('keeps each type and each key apart', () => {
    const text = [
      spec,
      'interface Page { limit?: number }',
      'function a(spec: Spec) { return spec.limit ?? 10; }',
      'function b(page: Page) { return page.limit ?? 10; }',
      "function c(spec: Spec) { return spec.title ?? 'x'; }",
    ].join('\n');

    assert.deepEqual(repeated(text), []);
  });

  it('leaves an object of an inline type, a type of the standard library and a default for a plain value alone', () => {
    const text = [
      'function a(o: { limit?: number }) { return o.limit ?? 10; }',
      'function b(o: { limit?: number }) { return (o.limit ?? 10) + (o.limit ?? 10); }',
      'function c(n?: number) { return n ?? 10; }',
      'function d(n?: number) { return n ?? 10; }',
      "function e(xs: string[]) { return xs[0] ?? ''; }",
      "function f(xs: string[]) { return xs[0] ?? ''; }",
      'function g(m: Map<string, number>) { return m.size || 1; }',
      'function h(m: Map<string, number>) { return m.size || 1; }',
    ].join('\n');

    assert.deepEqual(repeated(text), []);
  });

  it('has nothing to report for a key given a default once', () => {
    const text = [spec, 'function a(spec: Spec) { return spec.limit ?? 10; }'];

    assert.deepEqual(
      measure(typedSource(text.join('\n')), [repeatedDefault]).of(
        repeatedDefault,
      ),
      [],
    );
  });
});

describe('defaultSites', () => {
  /** Each place a key gets a default, as `<type>.<key> of <declaring file>:<line> at <line>`. */
  function sites(text: string): string[] {
    const source = typedSource(text);

    return measure(source, [defaultSites])
      .of(defaultSites)
      .flatMap(({ value }) => value)
      .map(
        ({ type, key, declaredIn, declaredOn, node }) =>
          `${type}.${key} of ${declaredIn === source.file ? 'this file' : declaredIn}:${String(declaredOn)} at ${String(node.loc.start.line)}`,
      );
  }

  it('is named apart from repeated-default and needs types', () => {
    assert.deepEqual(
      [defaultSites.name, defaultSites.needs],
      ['default-sites', 'types'],
    );
  });

  it('lists every place a key of a named type gets a default, once or more, with where the type is declared', () => {
    const text = [
      '',
      spec,
      'function a(spec: Spec) { return spec.limit ?? 10; }',
      "function b({ title = 'x' }: Spec) { return title; }",
      'function c(o: { limit?: number }) { return o.limit ?? 10; }',
    ].join('\n');

    assert.deepEqual(sites(text), [
      'Spec.limit of this file:2 at 3',
      'Spec.title of this file:2 at 4',
    ]);
  });

  it('has nothing to report for a file that gives no default', () => {
    assert.deepEqual(
      measure(typedSource(spec), [defaultSites]).of(defaultSites),
      [],
    );
  });
});
