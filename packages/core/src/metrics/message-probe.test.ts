import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { measure, messageProbe, parseSource, type Source } from '../index.ts';

function sourceOf(text: string): Source {
  const source = parseSource(text, 'file.ts');

  if ('parseError' in source) {
    throw new Error(source.parseError);
  }

  return source;
}

/** Each probed send as `<line>: <subject>`. */
function probes(text: string): string[] {
  return measure(sourceOf(text), [messageProbe])
    .of(messageProbe)
    .flatMap(({ value }) =>
      value.map(
        ({ node, subject }) => `${String(node.loc.start.line)}: ${subject}`,
      ),
    );
}

describe('messageProbe', () => {
  it('is named for the measuring command', () => {
    assert.equal(messageProbe.name, 'message-probe');
  });

  it('names the subject without the spaces the source puts in it', () => {
    assert.deepEqual(probes('x . render?.(); if (y .draw) y. draw();'), [
      '1: x.render',
      '1: y.draw',
    ]);
  });

  it('has nothing to report for a file without probes', () => {
    assert.deepEqual(
      measure(sourceOf('x.render();'), [messageProbe]).of(messageProbe),
      [],
    );
  });

  describe('optional calls', () => {
    it('finds an optional call of a member or of a function value', () => {
      assert.deepEqual(
        probes(['x.render?.(1);', 'enter?.(node);'].join('\n')),
        ['1: x.render', '2: enter'],
      );
    });

    it('leaves an optional receiver, an optional result of a call and a plain call alone', () => {
      assert.deepEqual(
        probes('x?.render(); lookup(k)?.(1); x.render(); x.a?.b;'),
        [],
      );
    });

    it('reports a guarded optional call once', () => {
      assert.deepEqual(probes('if (x.render) x.render?.();'), ['1: x.render']);
    });
  });

  describe('guards', () => {
    it('finds a send the code guards by asking whether the member is a function', () => {
      const text = [
        "if (typeof x.render === 'function') {",
        '  x.render();',
        '}',
        "if ('function' === typeof y.draw) y.draw();",
      ].join('\n');

      assert.deepEqual(probes(text), ['2: x.render', '4: y.draw']);
    });

    it('finds a send guarded by the member being present, by `in`, by truthiness or by a comparison to nothing', () => {
      const text = [
        "if ('render' in x) x.render();",
        'if (x.draw) x.draw();',
        'if (x.paint !== undefined) x.paint();',
        'if (x.fill != null) x.fill();',
        'const shown = x.show ? x.show() : undefined;',
        'x.hide && x.hide();',
      ].join('\n');

      assert.deepEqual(probes(text), [
        '1: x.render',
        '2: x.draw',
        '3: x.paint',
        '4: x.fill',
        '5: x.show',
        '6: x.hide',
      ]);
    });

    it('finds a send of a function value guarded by its own truthiness', () => {
      assert.deepEqual(probes('if (enter) enter();'), ['1: enter']);
    });

    it('finds the probe among other conditions joined by &&', () => {
      assert.deepEqual(
        probes("if (ready && typeof x.render === 'function') { x.render(); }"),
        ['1: x.render'],
      );
    });

    it('reads typeof with loose equality as a probe, and leaves other kinds and other operators alone', () => {
      const text = [
        "if (typeof x.render == 'function') x.render();",
        "if (typeof x.draw !== 'function') x.draw();",
        "if (typeof x.paint === 'object') x.paint();",
        "if (!x.fill === 'function') x.fill();",
      ].join('\n');

      assert.deepEqual(probes(text), ['1: x.render']);
    });

    it('reads only `in` with a string on its left as asking about a member', () => {
      const text = [
        "if ('render' == x) x.render();",
        'if (null in x) x.null();',
      ].join('\n');

      assert.deepEqual(probes(text), []);
    });

    it('reads only a comparison to undefined, or a loose one to null, as the member being present', () => {
      const text = [
        'if (x.paint != undefined) x.paint();',
        'if (x.fill !== null) x.fill();',
        'if (x.draw !== other) x.draw();',
        'if (x.show != 0) x.show();',
        'if (x.hide == undefined) x.hide();',
      ].join('\n');

      assert.deepEqual(probes(text), ['1: x.paint']);
    });
  });

  describe('what it leaves alone', () => {
    it('leaves a send on the right of || alone, which runs when the member is missing', () => {
      assert.deepEqual(probes('x.render || x.render();'), []);
    });

    it('leaves a guard joined by || alone, and a send on the left of &&', () => {
      const text = [
        'if (ready || x.render) x.render();',
        '(x.draw() && x.draw) && y;',
      ].join('\n');

      assert.deepEqual(probes(text), []);
    });

    it('leaves a probe followed by reading the member as data alone', () => {
      const text = [
        "if ('parseError' in result) { log(result.parseError); }",
        'if (x.count) total += x.count;',
      ].join('\n');

      assert.deepEqual(probes(text), []);
    });

    it('leaves a send of a member other than the probed one alone', () => {
      assert.deepEqual(probes('if (x.render) { x.draw(); y.render(); }'), []);
    });

    it('leaves a send in the else branch alone', () => {
      assert.deepEqual(probes('if (x.render) {} else { x.render(); }'), []);
    });

    it('leaves a probe inside a function that returns a type predicate alone', () => {
      const text = [
        'function isRule(value: any): value is Rule {',
        "  return typeof value.create === 'function' && value.create() !== undefined;",
        '}',
        'const isHook = (h: any): h is Hook => h.run?.() === true;',
      ].join('\n');

      assert.deepEqual(probes(text), []);
    });

    it('does not carry a guard into a function nested in its branch', () => {
      assert.deepEqual(
        probes('if (x.render) { later(() => x.render()); }'),
        [],
      );
    });
  });
});
