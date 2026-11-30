# 100milionseek exploration pilot — 2026-11-29

Status: **failed diagnostic pilot**, not a release baseline or a coding-agent success claim.

## Provenance

- Artifact: [report.json](report.json), copied byte-for-byte from the original generated output.
- SHA-256: `239c505f15f19b3d491a37949beee664dd1fc0a49e90e8b730570dbb4944fefa`.
- Report timestamp: `2026-11-29T15:11:31.714Z`, or 22:11:31.714 in Asia/Ho_Chi_Minh.
- Harness revision recorded by the runner: `642f2db526afe08bb4e9a94f370d16f26ec60e8c`;
  `dirty=true`. The adapter and other local edits were not committed. This revision alone
  cannot reconstruct the runtime that produced the pilot.
- Task set version: 1; task-set SHA-256:
  `4d165a7f6abe24504cf41cafa6d5b7a5b35796e0e64346dffd6c3de1a9fc1fe5`.
- Curated fixture SHA-256:
  `7c2b4f26c554ff9fcf9f8098c093717fc61ff48459384e4d9bdbe2d08aca6855`.
  Per-file hashes are retained in the report.
- Environment recorded by the runner: Node `v26.13.1`, platform `darwin`. pnpm and OS versions
  were not captured in this report.
- Provider/model: `100milionseek` / `deepseek-v4.1-flash-free`; default service endpoint,
  `customEndpoint=false`.
- Configuration: read-only exploration, permission mode `auto`, retrieval disabled,
  131072 estimated window units, 4096 output reserve, 300000 ms task timeout, one trial.

The launch wrapper loaded `.env` with Node and invoked the existing benchmark entry point.
Its effective benchmark invocation was:

```sh
node --env-file=.env dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --timeout-ms 300000 --include-answers \
  --output /tmp/hms-eval-live-b035ae09-e0f7-457a-b273-744f581efac8.json
```

Repeats defaulted to 1 and the context/output budgets used the defaults listed above. Future
reruns need a new output path; they will not reproduce this dirty-tree runtime from the commit
alone. The curated repository payload was sent to the provider with the user's explicit approval.

## Result

| Measurement                               | Observed value                                         |
| ----------------------------------------- | ------------------------------------------------------ |
| Planned / completed / failed / skipped    | 1 / 0 / 1 / 0                                          |
| Task                                      | `deny-precedence`                                      |
| Outcome / failure label                   | `failed` / `run_failed`                                |
| Elapsed time                              | 200972.669208 ms (about 201 seconds)                   |
| Sampler attempts / returned responses     | 9 / 9                                                  |
| Reported input / output tokens            | 143011 / 4216                                          |
| Estimated all-request units               | 523487 UTF-8 byte estimate units; not tokenizer counts |
| Tool calls                                | 13 `read_file`, 21 `search_text`, 0 `list_files`       |
| Aggregate tool failures                   | 7; categories not retained in the report               |
| Successful / failed context builds        | 9 / 1                                                  |
| Loop iterations / compaction calls        | 10 / 0                                                 |
| Expected evidence files successfully read | 2 / 2                                                  |
| Final answer                              | Absent (`answer=null`)                                 |

Usage is complete for the nine Sampler responses recorded by this run. This does not prove
provider-internal retry accounting or a billing total. Failed-run usage is available in the
individual run; the completed-run median summary is correctly null.

## Rubric review

| Criterion                                                    | Assessment                  |
| ------------------------------------------------------------ | --------------------------- |
| Explain that deny wins over ask and allow                    | Unscorable: no final answer |
| Explain that always-approve cannot override an explicit deny | Unscorable: no final answer |
| Cite the relevant test                                       | Unscorable: no final answer |

The task failed completion. Reading both evidence files does not establish any of these
answer-quality criteria. The generated report's `pending_human_review` value is preserved;
this separate review records why no correctness grade is assigned.

## Observations and limits

- The real provider returned nine normalized responses and the harness executed native reads
  against the curated fixture. This establishes exercised integration, not task reliability.
- A context build failed after earlier model/tool iterations. The report does not include its
  exact error code, transcript or the seven tool-error categories. Context overflow, model
  exploration behavior and other possible causes remain hypotheses, not confirmed attribution.
- The elapsed time was below the configured task timeout; the report does not classify this
  failure as a timeout.
- Permission/path violations were not independently graded by this pilot. It cannot serve as
  evidence of a security audit or zero violations.
- This is one task, one trial, one model and an uncommitted runtime. There is no matched
  retrieval-on run, coding acceptance result or measured savings claim.
- Publication review found static fixture paths/hashes, correlation IDs and aggregate metrics.
  There is no generated answer, credential value or private absolute user path in this artifact.
  Redactions: none. The original JSON has not been rewritten.

## Follow-up

Preserve normalized failure categories and enough local diagnostic context to explain failed
context builds and tool failures. Reproduce on a clean revision before claiming a baseline.
Run a small reviewed pilot before a broader retrieval comparison or coding task campaign.
