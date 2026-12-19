---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

`runFile` on `MuirSirynNodeTestTestRunner` is public only because our tests call it, so it ends up in the published
`.d.ts`, and the tests shorten the held-open time through that `muirSirynNodeTestShortenHeldOpen` WeakMap thing.
Neither feels right. How would you restructure this so the tests stay easy to write? Don't change any code yet.
