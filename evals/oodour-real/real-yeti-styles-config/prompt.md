---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

In `packages/ngx-yeti/styles`, `provideYetiStyles()` has a check that compares the `EnvironmentInjector` with the
`ApplicationRef` injector, so that a route-level call doesn't preload anything. It works, but it bugs me every time I
read it. Is there a cleaner way to structure the preloading between `provideYetiStyles` and the `YetiStyles` loader?
Don't change any code yet, just tell me what you'd do.
