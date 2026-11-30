# Published results

Only reviewed artifacts belong here. Use ignored `.eval-runs/` for scratch runs and diagnostic
logs. Generated result directories are immutable snapshots: publish a new directory for a
rerun rather than replacing an earlier failure.

Published `report.json` files are excluded from Prettier to preserve their original bytes
and recorded SHA-256; format the surrounding review documents normally.

| Date       | Suite                                                        | Model                                        | Outcome                                              | Evidence                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------ | -------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-29 | Live exploration pilot; `deny-precedence`, one trial         | `100milionseek` / `deepseek-v4.1-flash-free` | 0/1 completed; no final answer; dirty-tree pilot     | [Report](2026-11-29-hms-pilot/report.json), [review](2026-11-29-hms-pilot/review.md)                                                                                       |
| 2026-11-29 | Live exploration timeout pilot; `deny-precedence`, one trial | `100milionseek` / `deepseek-v4.1-flash-free` | 0/1 completed; 300 s timeout; comparison not started | [Report](2026-11-29-hms-timeout-pilot/report.json), [review](2026-11-29-hms-timeout-pilot/review.md), [diagnostics](2026-11-29-hms-timeout-pilot/diagnostics-summary.json) |

Latest rerun: [600-second pilot report](2026-11-29-hms-600s-pilot/report.json),
[review](2026-11-29-hms-600s-pilot/review.md), and
[diagnostics](2026-11-29-hms-600s-pilot/diagnostics-summary.json). One trial completed in
about 199 seconds; all three rubric criteria pass assistant source review. Independent
human review and retrieval comparison remain pending. The earlier failed reports are retained.

Earlier scripted accounting and retrieval-overhead measurements are documented in the
[historical baseline](../../docs/PHASE-7-BASELINE.md). Their raw JSON is not archived here.
No coding benchmark or reviewed live retrieval comparison has been published.

## Publication procedure

1. Prefer a clean committed harness revision for an official baseline. Record Node/pnpm/OS
   versions, the task/fixture hashes and the exact command. Label uncommitted runs as pilots.
2. Run into `.eval-runs/<run-id>/`. Retain every planned trial and its outcome; define the set
   of trials before drawing a comparison.
3. Review the report for credentials, personal paths, generated sensitive answers and other
   payloads before copying it here. Store raw sessions/transcripts locally. If redaction is
   necessary, describe the removed fields in the review and identify the published file as redacted.
4. Create `evals/results/<YYYY-MM-DD>-<label>/`, copy the reviewed `report.json`, and calculate
   its SHA-256. Do not change generated measurements or replace failure values with zeros.
5. Copy [REVIEW_TEMPLATE.md](REVIEW_TEMPLATE.md) to `review.md`. Mark each rubric item and
   distinguish observations from hypotheses. A missing final answer has no answer-quality grade.
6. For future coding results, also include the final patch and independent acceptance/regression
   test output. Record the grader version and verify that the evaluator's tests were unchanged.
7. Add the result to this index. Update the root evidence table only with claims supported by
   the report and review. State sample size, completion, reviewed correctness and limitations.

Run timestamps in JSON are UTC. The directory uses the run's date in Asia/Ho_Chi_Minh;
record both in the review if the distinction matters.
