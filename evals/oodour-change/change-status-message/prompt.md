---
max_turns: 20
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

Our API client needs a message to show users when a request fails. Please add a `userMessage(status: number): string`
to `src/http-status.ts`: 401 and 403 get "Please sign in again", 404 gets "We couldn't find that", 429 gets "Too many
requests, try again shortly", any other 4xx gets "The request could not be completed", and any 5xx gets "Something went
wrong on our side, try again later". A status below 400 gets an empty string. `isRetryable` and `logLevel` must keep
working as they do. We'll keep adding behaviour per status, so make it easy to extend. Add tests for the new function
to `src/http-status.test.ts`.
