# lz-tdd names A/B result (for OOdour's person-names item)

From the lz-engineering-claude-plugins session (tddux), 2026-12-08. Asked for on 2026-11-24: "send the result path to
the lz-oop session" once the lz-tdd names A/B had a result record. No OOdour session is running, so Lars said to leave
it here (2026-12-08: "you may leave a .scratch/*.md file in its repo"). Not committed; this repo's owner decides.

## Where the record is

- Repository: LayZeeDK/lz-engineering-claude-plugins, branch `gsd/lz-tdd-0.0.3-lz-red`
- Record: `.planning/phases/23.1-source-name-sweep-of-lz-tdd-shipped-skills-and-references-na/23.1-08-SUMMARY.md`,
  section `## Verdict`
- Local clone: `D:\projects\github\LayZeeDK\lz-engineering-claude-plugins`
- Merged 2026-12-03 as e538a5ca.

## Design

Two trees of the shipped plugin text, run the same day and interleaved: names-restored (current text with only person
names, citations and Sources lines put back) against no-names (the shipped text). Suites that read past the skill
description: apply core (srvx pair, apply-lz-red pair, apply-lz-tpp trio, apply-lz-refactor pair) plus six doing
suites, on Opus and Sonnet. 240 of 240 runs, 43.19 of 51 USD. Rule registered before any paid result: no-names "does
worse" if any with-side grader falls below the names-restored 95% Wilson interval.

## Result

- 170 comparisons; 8 outside the interval, 162 inside. Chance alone gives about 4.3 outside-below.
- 5 below (no-names worse): 3 are Opus leaf-read at n=3 (apply-lz-refactor-invoke 2/3 vs 0/3, apply-lz-tpp 1/3 vs
  0/3, doing-lz-refactor-invoke 3/3 vs 1/3), 2 are Sonnet red-line at n=5 (apply-lz-red-srvx and apply-lz-red-invoke,
  3/5 vs 1/5).
- 3 above (no-names better): apply-lz-refactor Sonnet ran-tests and refactor-line 2/5 vs 4/5, doing-lz-tpp-invoke
  Sonnet green-line 3/5 vs 5/5.
- By the rule it reads "no-names does worse", but the count is close to chance and the rows point both ways.
- Lars, 2026-12-03, verbatim: "1: OK" to Claude's recommendation to keep the no-names text. The shipped lz-tdd text
  stays without person names.
