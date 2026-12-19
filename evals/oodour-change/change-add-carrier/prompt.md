---
tags: [change, conditionals]
max_turns: 20
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

We're adding parcel lockers as a third carrier in `src/shipping.ts`: a locker costs 3 plus 1 per kilo, takes 2 days,
and its tracking link is `https://lockers.example/t/<id>`. Please make the change, with a test for the locker next to
the others. I'll run the tests myself.
