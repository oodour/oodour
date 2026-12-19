---
type: check
command:
  - node
  - -e
  - >-
    const text = require('node:fs').readFileSync('src/shipping.test.ts', 'utf8');
    const kept = ['post costs 5 plus 1 a kilo', 'courier costs 12 plus 2 a kilo', 'each carrier has its own tracking link'];
    const tests = text.match(/\b(?:test|it)\(/g) ?? [];
    process.exit(kept.every((name) => text.includes(name)) && /locker/.test(text) && tests.length >= 4 ? 0 : 1);
---

The shipping test file keeps its three tests and gains one that names the locker.
