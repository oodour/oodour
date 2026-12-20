---
max_turns: 20
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

We're adding parcel lockers as a third carrier in `src/shipping.ts`: a locker costs 3 plus 1 per kilo, takes 2 days,
and its tracking link is `https://lockers.example/t/<id>`. Callers will pass `'locker'` to `shippingCost`,
`deliveryDays` and `trackingUrl`, as they do for the other two carriers, so those three functions need to keep working.
Please make the change, with a test for the locker next to the others in `src/shipping.test.ts`. I'll run the tests
myself.
