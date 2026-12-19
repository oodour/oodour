---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Our React mutation runs are full of surviving mutants on `console.log` and `console.debug` lines, since none of our DOM
tests look at console output. I'd like an opt-in way to have Stryker ignore those, with an option to pick which console
methods count. Where would that go in `packages/stryker-jsx-mutators`, and how would you shape it? Don't change any code
yet.
