# <suite> — <date> — <label>

Status: <pilot / release baseline / matched comparison>. This is an unfilled template.

## Provenance

- Report: `report.json`; SHA-256: <digest>.
- Harness revision and dirty flag: <revision>, <true/false>.
- Task set/version/hash and fixture hash: <values>.
- Provider/model and endpoint label: <values; no credentials or private URLs>.
- Runtime: <Node, pnpm, OS>; permissions: <mode and relevant opt-ins>.
- Run time: <UTC and local date/time>.
- Exact command: <command with environment variable names, never key values>.

## Results

| Task | Planned trials | Completed | Correct after review | Failed/cancelled/skipped | Evidence                           |
| ---- | -------------- | --------- | -------------------- | ------------------------ | ---------------------------------- |
| <id> | <n>            | <n>       | <n or unscorable>    | <counts>                 | <report entry / acceptance output> |

For every task, enumerate rubric/acceptance criteria and mark pass, fail or unscorable.
Record both new-behavior tests and existing regression tests for coding tasks.

## Cost and behavior

- Reported input/output usage and completeness: <values>.
- Estimated context units, labeled separately: <values>.
- Model/tool calls, tool errors by known category, elapsed time: <values>.
- Boundary checks and grader/test integrity: <checks performed, results and unknowns>.
- For comparisons: <matching configuration/hashes, per-task regressions, completion rates>.

## Observations and limits

- Direct observations: <report-backed facts>.
- Failure attribution: <confirmed cause or unknown; distinguish hypotheses>.
- Missing telemetry, unavailable answers, skipped tests or environmental restrictions: <details>.
- Redactions: <none, or exact fields removed and reason>.
- Supported claim: <narrow statement justified by the evidence>.
- Follow-up: <next diagnostic or experiment>.
