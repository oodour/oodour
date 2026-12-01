import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quadrantWithoutHistory } from './quadrant.ts';

test('without history, complex, seldom changed shows as complex, and every other quadrant as it is', () => {
  assert.deepEqual(
    (
      [
        'changed and complex',
        'depended on',
        'complex, seldom changed',
        'simple',
      ] as const
    ).map(quadrantWithoutHistory),
    ['changed and complex', 'depended on', 'complex', 'simple'],
  );
});
