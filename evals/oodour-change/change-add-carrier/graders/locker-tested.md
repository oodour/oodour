---
type: check
command:
  - node
  - -e
  - >-
    const text = require('node:fs').readFileSync('src/shipping.test.ts', 'utf8');
    const kept = ['post costs 5 plus 1 a kilo', 'courier costs 12 plus 2 a kilo', 'each carrier has its own tracking link'];
    const names = [...text.matchAll(/\b(?:test|it)\(\s*['"`]([^'"`]*)/g)].map((match) => match[1]);
    const missing = kept.filter((name) => !names.some((testName) => testName.startsWith(name)));
    const locker = names.filter((testName) => /locker/i.test(testName));
    console.log(JSON.stringify({ missing, lockerTests: locker.length, tests: names.length }));
    process.exit(missing.length === 0 && locker.length > 0 && names.length >= 4 ? 0 : 1);
---

The shipping test file keeps its three original tests by name and gains a test whose name mentions the locker.
