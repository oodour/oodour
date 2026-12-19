---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Can you review the design of `packages/proteus-react/src/mutator.ts` and how `mutators.ts` uses it? There's a fair
amount of checking on `kind` across the package, and I want a second opinion on whether the structure is right before
we add more mutators. Don't change anything, just tell me what you'd change, if anything.
