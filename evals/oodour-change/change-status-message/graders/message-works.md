---
type: check
command:
  - node
  - --input-type=module
  - -e
  - >-
    import assert from 'node:assert/strict';
    import { userMessage } from './src/http-status.ts';
    assert.equal(userMessage(401), 'Please sign in again');
    assert.equal(userMessage(403), 'Please sign in again');
    assert.equal(userMessage(404), "We couldn't find that");
    assert.equal(userMessage(429), 'Too many requests, try again shortly');
    assert.equal(userMessage(400), 'The request could not be completed');
    assert.equal(userMessage(499), 'The request could not be completed');
    assert.equal(userMessage(500), 'Something went wrong on our side, try again later');
    assert.equal(userMessage(599), 'Something went wrong on our side, try again later');
    assert.equal(userMessage(399), '');
    assert.equal(userMessage(200), '');
---

`userMessage` gives the message the request names for each status class and each named status, and an empty string
below 400.
