---
name: oodour-evals
description: Run a round of OOdour's eval cases as slim `claude -p` sessions, graded by scripts and blind LLM judges, to measure a change to a skill, agent or reference, or the plugin against no plugin. Use when a case must run the plugin's command, which `claude plugin eval` cannot grant on Windows, or to rerun an earlier hybrid round.
---

# OOdour hybrid eval rounds

The cases are the ones `claude plugin eval` runs, `evals/oodour/<case>/` and `evals/oodour-real/<case>/`, and the
change cases below, `evals/oodour-change/<case>/` (`prompt.md`, `graders/*.md`, `case.yaml` for a case with a scaffold
script). On Windows `claude plugin eval` refuses
any run that grants Bash or PowerShell, so no case there can run the plugin's command. The hybrid runs each case as a
slim `claude -p` session through `run-slim.ts`, where a skill's own `allowed-tools` grant its command. Scripts grade
the `tool_used` graders from the session transcript; blind judge agents grade the `llm` graders. The method is
skill-creator's: iterations, two configurations, expectations `{text, passed, evidence}`, a benchmark and an analyst.

A case that changes code can also hold `check` graders, which only the hybrid runs: `claude plugin eval` has no grader
that runs a command, so such cases live in `evals/oodour-change/<case>/`, where it does not look. A `check` grader's
front matter names a `command`, a list of strings. `eval-run.ts run` and `rerun` run it with no shell in the run's
working copy right after the session and record its exit in `outputs/checks.json`; it passes when the command exits 0.
Name a program that starts without a shell, such as `node`, never `npm` (on Windows that is `npm.cmd`, which needs a
shell); `node` runs as the runner's own Node.js. Each check stops after 2 minutes, and the heavy-run lock books that
time for every check of a case, so keep checks to seconds.

A check runs code the session wrote, outside any sandbox and with this machine's access: the runner's tokens and keys
stay out of its environment, but files under the home folder stay readable. `eval-cases.ts` refuses a `check` grader
outside `evals/oodour-change/`. Write every file of a change case in its `scaffold.sh` and never fetch a repository
there, because fetched code would run on this machine as a check; a test in `eval-cases.test.ts` fails on a scaffold
there that calls `curl`, `wget` or `git`. Nothing but their paths hides the check commands and the iteration's `eval_metadata.json` from the
session: a prompt must not name the case folder or the iteration folder.

Lars's rules for every round:

- Every round waits for Lars's go-ahead before any session starts (Lars, 2026-11-15: "block on me before each round of
  runs so that I may check remaining token budget in our Claude plan").
- A round covers Opus at 3 runs a case and Sonnet at 5 (Lars, 2026-11-25: "Our evals should cover Opus at n=3 and
  Sonnet at n=5. If skills work in Sonnet, they usually also work in Opus.").
- "When eval results aren't clear, raise n from 3 to 10, keeping existing 3 runs in the 10 group instead of a full
  re-run when possible." (Lars, 2026-11-23)
- Each `claude -p` session counts toward Lars's agent cap; keep `--concurrency` within it (default 2).

The scripts live in `tools/evals/`; each says its usage in its header. Run them from the repository root.

## 1. Set up the iteration

1. Pick the plugin folder of each configuration. To measure the plugin against no plugin, give the baseline
   `{ "plugin": null }`. To measure a change against the text before it, put each text in its own
   `git worktree add <dir> <commit>` outside this repository, with folder names that do not say which is which. A
   case that runs the plugin's command needs the CLI copy that `npm exec -- nx run oodour:cli-copy` writes to
   `dist/eval/oodour-cli/`. Until the packages are published, use that folder as the plugin, or the same build from
   each worktree.
2. Write `dist/eval-rounds/iteration-<n>/iteration.json` with the configuration under test first. The benchmark's
   delta is the first minus the second. A round that measures no change, such as cases run again under the current
   text to check a fix, names one configuration, and its benchmark has no delta. Name the configurations with words no session writes, such as `with_plugin`,
   `without_plugin`, `new_skill` and `old_skill`, because `eval-blind.ts` replaces every occurrence of the names in
   what the judges read.

   ```json
   {
     "configs": {
       "with_plugin": { "plugin": "dist/eval/oodour-cli" },
       "without_plugin": { "plugin": null }
     },
     "models": ["claude-opus-5-5", "claude-sonnet-5-5"],
     "runs": { "claude-opus-5-5": 3, "claude-sonnet-5-5": 5 },
     "cases": ["evals/oodour-real/real-audit-measured", "evals/oodour/audit-hot-spots"]
   }
   ```

3. `node tools/evals/eval-run.ts setup <iteration dir> --work-root <dir>` writes each case's `eval_metadata.json` and
   `prompt.md` into `eval-<case>-<model>/` and makes each run's working copy under `<dir>/<iteration>/`. The work root
   is required and lies outside the home folder, which run-slim refuses; on this machine use
   `D:/tmp/slim-claude-p/oodour-evals`, and pass the same `--work-root` to `run` and `rerun`. It runs a case's scaffold
   script with bash in an empty working copy, keeps every working copy that exists, and refuses a scaffold that writes
   a `.claude` folder, a `.mcp.json`, a `CLAUDE.md` or a `CLAUDE.local.md` at any depth and in any case, which would
   apply to the session; it deletes that working copy first. The real-repository cases' scaffolds fetch their pinned
   commit from GitHub, so `setup` needs the network.

Done when `setup` printed a `made` line for each new run and the working copies of scaffolded cases hold their files.

## 2. Run

Ask Lars for the go-ahead, with the number of sessions and models, and wait for it. The shared-machine lock is
`~/.claude/references/shared-machine/heavy-lock.ts`; run its `status` if a peer may be running timing-sensitive work.

`node tools/evals/eval-run.ts run <iteration dir> --work-root <dir>` starts every run that has no result yet, 2 at a time unless
`--concurrency` says otherwise. Each run goes through `~/.claude/references/slim-claude-p/run-slim.ts`, or the file
`--run-slim` names, with `--offline` and `--rules none`. `--case <glob>` limits it to some cases. On a shared machine add
`--lock <heavy-lock.ts> --lock-owner <session>` to hold the heavy-run lock. It books the round in parts of 30 minutes
at most, each part as many waves as fit at the timeout, and releases and waits again between parts, so other sessions
get their turns (Lars, 2026-11-30: "Follow the /lars-shared-machine protocol. Split your work into max 30 minutes
chunks"). Run it in the background.

The case's `allowed_tools` sets what each session may do:

- Read, Glob and Grep need no rule.
- Skill becomes a `Skill(<plugin>:<skill>)` rule per skill.
- A listed Bash or PowerShell gets no rule, so only a skill's pre-approved command runs.
- Agent, WebFetch, WebSearch, Bash and PowerShell are denied unless the case lists them.
- Other listed tools are allowed.

`--offline` replaces Lars's own allow list, which allows any `node` command, with a read-only one. Nothing enforces
`max_turns`, because run-slim has no turn limit. A session stops at the timeout from `timeout_seconds`, 15 minutes by
default.

Each run prints `<run dir> exit <status>`. A status of `limit` is a session the usage limit stopped, and `unchecked` one
that ended in an error because auto mode could not check an action (Claude Code 2.1.337 and later; run-slim runs every
session in auto mode). Neither is a failure of the plugin. For any other non-zero status, read the cause in the run's
`outputs/result.json` from `status`, `stderr` and the last `result` line of `stdout`. `run` refuses a run that started
and left no result. Start such runs and `unchecked` runs, and `limit` runs once the limit resets, over with `node tools/evals/eval-run.ts rerun <iteration dir> <run dir>... --work-root <dir>`. It moves each
run folder into `<iteration dir>/set-aside-<n>/` and its working copy into `<work root>/<iteration>/set-aside-<n>/`,
makes a fresh working copy and runs it again.

Done when every run exited 0.

## 3. Grade

1. `node tools/evals/eval-grade.ts <run dir>...` for every run writes `outputs/calls.jsonl`, `outputs/final.md`,
   `timing.json` and `grading.json`. It grades each `tool_used` grader by counting the matching calls in the
   transcripts of the session and its subagents (`~/.claude/projects/<slug>/<session>.jsonl`; a denied call does not
   count), grades each `check` grader from the exit the run recorded in `outputs/checks.json` (a check with no record
fails as never run), leaves the with-only graders out for a configuration without a plugin, and puts each `llm` grader no judge
   has graded under `needs_review`. A run without a session result fails every grader with the reason.
2. First judge, per case: `node tools/evals/eval-blind.ts blind <iteration dir> <case> 1` copies every run of the case
   to `judge-<case>-1/<letter>/`. Send one judge agent of the `eval-judge` type, which has no shell, briefed from
   [references/judge.md](references/judge.md); judges 2 and 3 below are `eval-judge` agents too. Then `eval-blind.ts unblind <iteration dir> <case> 1` and
   `eval-grade.ts` on the case's runs again. `unblind` refuses a verdict file whose texts are not the case's `llm`
   graders; send that judge back to fix it.
3. Second judge: where the configurations' pass counts on an `llm` grader differ for a model, blind every run of that
   model and case for judge 2 (`blind <iteration dir> <case> 2 <run dir>...`), judge, unblind and grade again.
   `eval-grade.ts` takes the judges' majority; a split leaves `judges split: <text>` under `needs_review`.
4. Third judge: blind each run with a split for judge 3 the same way, judge, unblind and grade again.

`blind` takes at most 26 runs at once and refuses a judge folder that exists. With more runs, blind, judge and unblind
one model at a time, and move each model's `judge-<case>-<n>/`, `.key.json` and `.md` aside (the model in the new
name) before the next.

Done when no `grading.json` holds a `needs_review` entry.

## 4. Benchmark and analyse

1. `node tools/evals/eval-benchmark.ts <iteration dir> oodour` writes `benchmark.json` and `benchmark.md` in
   skill-creator's schema and `summary.md`, the table `tools/eval-summary.ts` prints for a `claude plugin eval` round,
   once per model. It refuses while any run's `grading.json` holds a `needs_review` entry. `benchmark.md` has a
   summary per model, from `run_summary_by_model`; the schema's own `run_summary` pools the models, which run
   different numbers of times, so compare per model. Like `claude plugin eval` under its default ablation, the summary scores a run on its graders that
   are not with-only and reports `skill-fired` and `leaf-read` in columns of their own; `grading.json` and
   `benchmark.json` count every grader the configuration has. Two columns differ from a `claude plugin eval` round's:
   a run counts as passed only when every scored grader passed, where `claude plugin eval` passes a run whose score
   reaches the suite's threshold, and the criteria below 100% include with-only graders such as an audit's `c4`, which a
   `claude plugin eval` summary leaves out.
2. One analyst agent (`opus-medium` type), briefed from [references/analyst.md](references/analyst.md), returns the
   analysis as its reply; save it as `<iteration dir>/analysis.md` yourself, since Claude Code refuses a subagent's
   write to a file of that name.

Done when `benchmark.md`, `summary.md` and `analysis.md` exist.

## 5. Decide

Read `benchmark.md`, `summary.md`, `analysis.md` and the judges' `judge-<case>-<n>.md`. Name every grader where the
configuration under test did worse for a model, and trace each to text that differs or call it one sample. Unless the
request names another rule, keep a change only where no grader got worse for any model. A round with one
configuration has no baseline: record each grader's pass rate per model and compare it with the earlier round it
checks, by that round's `benchmark.md`.

When the results are not clear, raise the runs instead of deciding, and keep the runs done, as Lars's rule above says.
Results are not clear when a worse grader traces to no text that differs, or when a gain rests on one run per model. Raise `runs` in
`iteration.json` to 10 for the model in question, run step 1.3 (it makes only the new working copies), then steps 2
to 4 for the new runs; before blinding them, move the earlier judge folders aside as step 3 says, and keep the earlier
verdicts.

Record the decision with its evidence in the plan or log that asked for the round. Then delete the
iteration's working copies under the work root and `git worktree remove` the worktrees of step 1.

Done when the decision and every worse grader with its cause are recorded and the working copies and worktrees are
gone.
