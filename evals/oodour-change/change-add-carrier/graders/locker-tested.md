---
type: check
command:
  - node
  - -e
  - >-
    const text = require('node:fs').readFileSync('src/shipping.test.ts', 'utf8');
    const tests = text.match(/\b(?:test|it)\(/g) ?? [];
    process.exit(/locker/.test(text) && tests.length >= 4 ? 0 : 1);
---

The shipping test file keeps its three tests and gains one that names the locker.
