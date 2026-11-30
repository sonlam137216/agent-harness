# Coding task pack — offline verification

Two versioned tasks, deterministic seed/reference edits, a trusted offline verifier and an
opt-in live pilot runner are implemented. A live score requires running and reviewing reports;
offline verification alone is not a model coding score.

This directory reserves the development-tooling location for the
[Todo CLI evaluation](../../../evals/fixtures/todo-cli/README.md).

The standalone Todo CLI base and its public `node:test` regression suite now exist under
`evals/fixtures/todo-cli/`; run `pnpm test:fixture:todo` from the harness root. This verifies
the sample application only. Run `pnpm verify:coding-tasks` for the task pack; `pnpm validate`
also runs this gate. No provider key, build or new dependencies are required.

## Offline verification

| Variant       | Public regressions | Independent acceptance | Expected result                               |
| ------------- | ------------------ | ---------------------- | --------------------------------------------- |
| Base          | 45 pass            | 4 pass                 | Healthy fixture                               |
| Seed          | 44 pass, 1 fail    | 4 fail                 | Defect detected; these failures are required  |
| Reference fix | 45 pass            | 4 pass                 | Fail-to-pass with existing behavior preserved |

`explain-add` v1 is read-only and has six rubric criteria, an assistant-reviewed reference
answer and six checked source ranges. Citation-anchor tests verify reference consistency;
they do not automatically grade natural-language correctness or provide independent human review.
`fix-duplicate-id` v1 permits edits only to `src/tasks.mjs`. Its seed uses task-list length
instead of the persisted `nextId`; the reference edit restores counter allocation. Four
acceptance cases cover middle/highest/all deletion and a counter ahead of remaining IDs,
so a `max(existing IDs)+1` shortcut fails as well.

- `tasks.mjs`: prompts, versions, edit scopes and evaluator-only rubrics. A future model gets
  only its prompt. Edit scope is metadata here, not a new permission engine.
- `fixture-manifest.json`: SHA-256 of nine explicitly allowed project files, plus base/seed
  digests. Aggregate hash is SHA-256 of UTF-8 `JSON.stringify(files)` in listed path order.
- `fixture.mjs`: checks hash drift, containment and regular files, then copies the same
  validated buffers into a fresh temporary project. README is excluded because it contains
  evaluation planning. Seeds, references, grader files and arbitrary repo files are never copied.
- `seeds/` and `references/`: deterministic single-file edits guarded by pre/post source hashes,
  and the source-checked reference answer. Wrong-variant edits are refused before writing.
- `acceptance/`: evaluator-owned CLI tests, outside the project; they do not import its task operations.

The verifier checks exact copied paths, workspace isolation, fingerprint drift, reference
edit scope, and unchanged grader/public-base artifacts. Expected seed failures retain their
real exit codes and TAP output. It exits 0 only if the full matrix holds without skips/cancellations.
Version fixture/task metadata intentionally when pinned files change; do not regenerate
hashes automatically during a run.

To retain raw TAP output and provenance, create a local directory and request a new file:

```sh
mkdir -p .eval-runs/coding-task-check
pnpm verify:coding-tasks --output .eval-runs/coding-task-check/report.json
```

Report creation is exclusive; reruns need a new filename/directory. Console output contains
counts only. The local report includes TAP output that can contain temporary paths; review
before publication. No reports are automatically published.

## Live pilot runner

Build from the harness root, create a new output directory, then run one trial per task:

```sh
pnpm build
mkdir -p .eval-runs/coding-live-pilot
node --env-file=.env test/benchmarks/coding/main.mjs --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free --edit \
  --timeout-ms 600000 --output .eval-runs/coding-live-pilot/report.json
```

Use `--task explain-add` for read-only evaluation without `--edit`, or `--task fix-duplicate-id`
with `--edit`. The CLI requires explicit provider/model/output and refuses implicit live calls.
It sends only the task prompt and the pinned Todo sample files the model reads, never this
task pack's rubrics/references/acceptance tests or the parent repository's source/credentials.
The endpoint follows the existing provider environment configuration.

Each trial uses a fresh disposable project and in-memory session. The fix pilot exposes only
read/write tools; every write goes through PermissionEngine in ask mode with application
approval only for exact path `src/tasks.mjs`. Other writes and execute/external access are
denied. No agent command tool is offered in this pilot; the task prompt makes command use
conditional on availability. `--edit` is mandatory for the fix task.

After model execution, unchanged public tests and a separate acceptance copy run through
`SeatbeltCommandRunner`: no network, PATH-only host environment, private home/temp and host
credentials, read-only submission and grader source, writes only to grading scratch space.
The fix task fails before its first model call if Seatbelt is unavailable; there is no fallback.
Tests verify that code being graded cannot rewrite project files.

Reports keep execution completion, answer review and code-test correctness separate. Text
answers remain pending source review; a completed claim without a code fix fails grading.
Timeout/failure trials are retained and their final code can still be graded. Each task has
local `session.json`, `changes.patch`, `result.json` and grading output artifacts as applicable;
the parent report is saved before and after each trial. Raw artifacts can contain temporary
paths/generated text and require publication review. Existing trace IDs link each run;
`coding.grade` links sandboxed grading back to the session. No parent working-tree edits are applied.

`pnpm test:coding-runner` exercises the real composition with scripted samplers, including
denied writes, cancellation, no-op fixes, grading write isolation and usable patches. It
requires a build (included) and skips Seatbelt integration on unsupported hosts. Root
`pnpm validate` includes these tests. Scripted sampler tests are not live quality evidence.

The implementation follows these boundaries:

- Compose the existing CLI/Runtime, Sampler, ToolBridge and Workspace interfaces.
- Prepare a fresh disposable fixture/workspace and session per independent trial.
- Offer only task-authorized capabilities; edits require explicit opt-in and permission decisions,
  and agent commands use the existing OS sandbox.
- Keep task definitions/reference solutions and evaluator-owned tests outside the agent checkout.
- Grade final behavior with acceptance and regression tests, retaining failed trials and final diffs.
- Write versioned reports into an explicit output directory; publication remains a reviewed step.

The current verifier accepts no arbitrary workspace input and executes only repository-owned,
hash-pinned base/seed/reference copies. Its direct Node subprocess calls are trusted development
checks, not an execution path for model-edited artifacts. Future live commands and grading of
model-edited code must use existing OS sandbox capabilities, including unsupported-host handling.

Fixture setup and grading are development-tooling responsibilities. They do not belong in
AgentLoop, provider adapters or production tools. No production dependency or model-facing tool
or runtime span is added by the offline task pack.
