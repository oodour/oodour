---
type: check
command:
  - node
  - -e
  - >-
    const text = require('node:fs').readFileSync('src/http-status.test.ts', 'utf8');
    const kept = ['too many requests and server errors are retried', 'client errors warn and server errors are errors'];
    const names = [...text.matchAll(/\b(?:test|it)\(\s*['"`]([^'"`]*)/g)].map((match) => match[1]);
    const missing = kept.filter((name) => !names.some((testName) => testName.startsWith(name)));
    const asserted = (text.match(/assert\.\w+\(\s*userMessage\(/g) ?? []).length;
    console.log(JSON.stringify({ missing, userMessageAssertions: asserted, tests: names.length }));
    process.exit(missing.length === 0 && asserted >= 2 ? 0 : 1);
---

The status test file keeps its two original tests by name and asserts on at least two results of `userMessage`.
