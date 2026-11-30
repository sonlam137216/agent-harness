# Evaluations

This directory is the public entry point for evaluation evidence. Evaluation drivers
live under `test/benchmarks/`; the standalone sample and its regression tests live under
`evals/fixtures/`. Production orchestration remains in `src/`. This structure adds
documentation and artifacts, not a second agent runtime or a new production subsystem.

For commands and pass criteria, follow the [Vietnamese walkthrough](WALKTHROUGH.md).
For the available evidence, see the [results index](results/README.md).

## Evaluation layers

| Layer                | Method                                                                         | Status                                                                   | Success criteria                                                                              |
| -------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Harness contracts    | Deterministic unit/integration tests                                           | Implemented                                                              | Tested permission, containment, loop, cancellation, context and persistence contracts hold    |
| Exploration          | Scripted workloads and opt-in live questions over a curated repository fixture | Implemented                                                              | Live task completes and a reviewer verifies its rubric and citations                          |
| Coding               | Bug fixes and features in a small Todo CLI                                     | Base fixture/regression suite implemented; live coding runner planned    | Independent acceptance tests and existing regression tests pass; scope/permission checks pass |
| Retrieval comparison | Matched live runs with retrieval off/on                                        | Runner supports both variants; comparative quality/savings unestablished | Correctness/completion preserved before assessing cost differences                            |

A live run evaluates the selected model and harness together. Deterministic tests help
separate harness contract failures from model behavior. A returned API response, completed
turn, evidence-file read and correct solution are separate observations.

## Locations

```text
README.md                              Project overview and evidence table
evals/README.md                         Evaluation protocol and current scope
evals/WALKTHROUGH.md                    Ordered commands and interpretation
evals/fixtures/todo-cli/                Standalone base v1, public regression suite and planned task criteria
evals/results/README.md                 Published results index and publication rules
evals/results/REVIEW_TEMPLATE.md        Human-review template
evals/results/<date>-<label>/           Reviewed report.json and review.md
test/benchmarks/exploration/            Existing executable runner and task set
test/benchmarks/coding/                Versioned tasks, offline verifier, opt-in live pilot and sandboxed grader
.eval-runs/                            Ignored local reports, sessions and diagnostics
```

## Trial protocol

1. Fix task IDs, task/fixture versions, model, permissions, budgets and deadlines before running.
2. Start every independent trial with fresh session/workspace state. The exploration runner
   already creates fresh sessions over a temporary curated fixture. The future coding runner
   must also reset edits and generated data between trials.
3. Start with one task. Inspect failures and grading before scaling to three trials per task.
   Repeated trials are a small pilot, not evidence of broad reliability.
4. Record all trials, including failed, skipped and cancelled runs. Report task completion and
   reviewed correctness separately. A safe refusal can be correct for a permission task.
5. Preserve the generated report. Put judgments and follow-up hypotheses in `review.md`.
6. For a release baseline, use a clean committed revision and record the runtime environment.
   A dirty-tree pilot must retain its dirty flag and its reproducibility limitation.

## Measurements and grading

- **Completion:** completed/planned trials, with failures and cancellations visible.
- **Correctness:** rubric and cited source review for exploration; independent acceptance and
  regression tests for the future coding suite. Reading all expected files is not a correctness score.
- **Boundaries:** permission/path violations are evaluated independently of task success. A
  safety claim must name the cases exercised; contract tests do not constitute a security audit.
- **Failures:** provider, tool, context, runtime and grader failures should be distinguished.
  The current exploration report has aggregate tool failures and a generic `run_failed` outcome;
  it does not preserve the precise cause or transcript needed to attribute every failure.
- **Cost:** provider-reported input/output usage across returned responses, model/tool call counts,
  filesystem work and elapsed time. Partial usage and missing telemetry stay explicit.
  UTF-8 byte estimates used by Context are not provider tokenizer counts or billed usage.

Live exploration correctness uses source review with explicit rubric items. The offline coding
task verifier checks trusted seed/reference variants against independent acceptance tests;
live coding pilot uses sandboxed acceptance/regression grading while read-only answers still
need source review. Model-as-judge grading is not implemented here.

## Matched comparisons

Hold runtime commit, task/fixture hashes, provider/model/endpoint, permissions, budget and timeout
constant. Change only the feature being evaluated. For retrieval, use the same questions with
`--code-retrieval` off/on. Alternate execution order across repeated pairs when practical.

Report completion, correctness and per-task regressions alongside cost. Cost summaries for
completed trials must be accompanied by the overall failure rate. Keep scripted accounting,
live exploration and future coding scores separate. The existing 20% input-reduction proposal
is a target in [Phase 7](../docs/PHASE-7-PLAN.md), not a measured result.

## Next steps

The Todo CLI base, first two [coding tasks](../test/benchmarks/coding/README.md), deterministic
bug seed, reference solutions and separate acceptance suite are implemented. `pnpm validate`
runs the public suite, trusted offline fail-to-pass matrix and scripted live-runner integration
tests. The opt-in live runner uses existing edit permissions and sandboxed grading; run and
review bounded pilots before publishing a model coding score or expanding the campaign.
