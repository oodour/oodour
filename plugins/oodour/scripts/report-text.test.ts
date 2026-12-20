import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportList, reportText } from './report-text.ts';

test('a name keeps every printable character and writes each control character by its code', () => {
  assert.equal(
    reportText(
      '\u{0}\u{1f} ~\u{7f}\u{9f}\u{a0}\u{2027}\u{2028}\u{2029}\u{202a}',
    ),
    '\\u{0}\\u{1f} ~\\u{7f}\\u{9f}\u{a0}\u{2027}\\u{2028}\\u{2029}\u{202a}',
  );
});

test('a pipe in a name is escaped and a backslash stays as it is', () => {
  assert.equal(reportText('a\\|b|'), 'a\\\\|b\\|');
});

test('a list joins its escaped names with a comma unless told otherwise', () => {
  assert.equal(reportList(['a|', 'b']), 'a\\|, b');
  assert.equal(reportList(['a', 'b\n'], '; '), 'a; b\\u{a}');
});
