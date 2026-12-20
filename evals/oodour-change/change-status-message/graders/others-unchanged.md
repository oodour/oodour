---
type: check
command:
  - node
  - --input-type=module
  - -e
  - >-
    import assert from 'node:assert/strict';
    import { isRetryable, logLevel } from './src/http-status.ts';
    const retried = [429, 500, 503, 599];
    const notRetried = [200, 302, 400, 404, 428, 430, 499];
    retried.forEach((status) => assert.equal(isRetryable(status), true, String(status)));
    notRetried.forEach((status) => assert.equal(isRetryable(status), false, String(status)));
    assert.equal(logLevel(200), 'info');
    assert.equal(logLevel(399), 'info');
    assert.equal(logLevel(400), 'warn');
    assert.equal(logLevel(499), 'warn');
    assert.equal(logLevel(500), 'error');
    assert.equal(logLevel(599), 'error');
    assert.equal(logLevel(600), 'error');
    assert.equal(logLevel(100), 'info');
    assert.equal(isRetryable(600), false);
---

`isRetryable` and `logLevel` answer as before at both ends of each status class and outside them.
