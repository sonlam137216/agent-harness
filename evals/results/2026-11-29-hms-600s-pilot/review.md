# 100milionseek 600-second pilot — 2026-11-29

Status: **completed diagnostic pilot; 3/3 rubric criteria pass source-based assistant review**. Independent human review has not been performed. This is one task and one trial, not a reliability baseline or retrieval comparison.

## Provenance

- Original generated [report.json](report.json), preserved byte-for-byte; SHA-256: `0131c944777aef3d75dc83959b463b2e5b2ec2aac91fbeb4f07cd3285c59ccc5`.
- Reviewed [diagnostic summary](diagnostics-summary.json); SHA-256: `86053d50b57e0c840060b60bbde266d0a9e3159564707c80f06bb6fb1bb83359`.
- Harness revision: `642f2db526afe08bb4e9a94f370d16f26ec60e8c`, `dirty=true`. The commit alone cannot reconstruct this uncommitted runtime.
- Task set version: 1; SHA-256: `4d165a7f6abe24504cf41cafa6d5b7a5b35796e0e64346dffd6c3de1a9fc1fe5`.
- Curated fixture SHA-256: `7c2b4f26c554ff9fcf9f8098c093717fc61ff48459384e4d9bdbe2d08aca6855`. All 18 per-file hashes match the preceding 300-second pilot; all 163 recorded source/test hashes were unchanged before this rerun.
- Provider/model: `100milionseek` / `deepseek-v4.1-flash-free`, default endpoint `https://100milionseek.top/v1/chat/completions`, `customEndpoint=false`. The user's prior explicit payload/destination approval applies, followed by an explicit instruction to raise the timeout and rerun.
- Environment: Node `v26.13.1`, pnpm `10.13.1`, macOS `15.5` build `24F74`.
- One `deny-precedence` trial, retrieval off, permissions `auto` (read-only tools), context window 131072 estimated units, output reserve 4096. Only `timeoutMs` changed from 300000 to 600000 relative to the preceding pilot's report configuration.
- Run interval: approximately `2026-11-29T16:16:22.882Z`–`16:19:41.743Z` UTC; 23:16:22–23:19:41 on 29/11/2026 in Asia/Ho_Chi_Minh. Report timestamp: `2026-11-29T16:19:41.747Z`.

Exact command (stdout/stderr captured separately in a local log):

```sh
node --env-file=.env \
  --import ./.eval-runs/step2-600s-2026-11-29-IInVJP/diagnostics.mjs \
  dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --repeats 1 \
  --context-window 131072 --output-reserve 4096 --timeout-ms 600000 \
  --include-answers --output .eval-runs/step2-600s-2026-11-29-IInVJP/live-pilot.json
```

The identical metadata-only observer is archived as [observer.mjs.txt](observer.mjs.txt). It observes existing in-memory span export/session saves, without changing prompts, responses, tools or results. Raw logs remain local. To rerun, create a new `.eval-runs/<run-id>/`, copy the archived observer there as `diagnostics.mjs`, build, and substitute that directory in the command. The observer's relative compiled-module import expects this two-level directory depth. It is archived as text after execution to keep scratch JavaScript out of repository lint discovery.

## Results and rubric

| Task              | Planned | Completed | Correct after source review | Failed/cancelled/skipped |
| ----------------- | ------- | --------- | --------------------------- | ------------------------ |
| `deny-precedence` | 1       | 1         | 1 (assistant review)        | 0 / 0 / 0                |

Elapsed time: `198882.82975` ms (about 199 seconds); exit code 0. The final answer is retained in `runs[0].answer`. The report's `pending_human_review` status is preserved; the assessments below were made by checking the generated answer against the versioned fixture, not by running an automatic judge or obtaining independent human sign-off.

| Criterion                                       | Assessment and source check                                                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deny wins over ask and allow                    | PASS. The answer identifies rule priority `deny`, `ask`, `allow`, matching `src/permissions/permission-engine.ts:62–72`.                                                                |
| Always-approve cannot override an explicit deny | PASS. The answer correctly places `always-approve` in the fallback at `src/permissions/permission-engine.ts:74–82` and explains the early non-ask return in `authorize` at lines 85–94. |
| Cite a relevant test                            | PASS. The cited `test/permissions/permission-engine.test.ts:23–37` exercises all three modes, normal/reversed rule order, denied authorization and an unused approval callback.         |

The additional citation to `src/tools/tool-bridge.ts:189–192` is also accurate: a disallowed permission result prevents dispatch. Both expected evidence files were successfully read (2/2); the rubric grade is based on the answer and source checks, not file coverage alone.

## Cost and behavior

- Twelve Sampler calls returned twelve normalized responses; reported usage: **58170 input / 5268 output tokens**, `complete=true` for those returned responses. Cached usage is unavailable. This is not an independent billing ledger.
- Estimated request total: 242598 `utf8-bytes-estimate` units across twelve requests, separate from provider token counts.
- All twelve context builds succeeded; zero failed. No compaction or retrieval ran.
- Sixteen tool calls: 9 `read_file`, 7 `search_text`, 0 `list_files`. Ten returned errors: five `not_file`, one `not_found`, four `not_directory`.
- The model repeatedly attempted `read_file(".")`, tried `docs/ARCHITECTURE.md` outside the supplied corpus, and used a file path where search required a directory. It later read the permission engine, its test and the tool bridge, and produced the correct answer.
- Filesystem accounting: 75 read attempts, 69 successes, 593730 bytes read; 82 directory-list attempts. This includes internal search/rules work, not just explicit model `read_file` calls.
- First model response latency: `5315.16125` ms. All twelve model spans report `retry_count=0`.

## Comparison and limits

| Observation                  | Prior 300-second pilot | This 600-second pilot                                     |
| ---------------------------- | ---------------------- | --------------------------------------------------------- |
| Completion                   | 0/1; timeout           | 1/1; completed                                            |
| Elapsed time                 | About 300 seconds      | About 199 seconds                                         |
| Sampler responses / attempts | 1 / 2                  | 12 / 12                                                   |
| First response latency       | About 114.2 seconds    | About 5.3 seconds                                         |
| Usage completeness           | Partial                | Complete for returned responses                           |
| Final answer                 | Absent; unscorable     | Present; 3/3 rubric criteria pass assistant source review |

- This run completed **within the previous 300-second limit**, so success cannot be attributed to needing more than five minutes. The configured timeout was the only deliberate report-configuration change, but provider latency and model behavior varied substantially. One rerun does not establish causality or stable reliability.
- The repeated tool errors remain an observed inefficiency. Raising the timeout does not correct tool selection or fixture navigation.
- Publication review checked the generated answer, file paths and report fields. No credentials, raw environment values or private absolute user paths were found. Original report redactions: none. The diagnostic summary is a separate metadata selection; raw source/tool contents are not published there.
- Source-based answer review does not independently grade permission/path safety. No security audit or coding result is claimed.
- Retrieval-off/on trials were not run in this one-pilot rerun. No retrieval benefit or savings is established. A future matched comparison must keep the timeout at 600000 for both variants and retain all outcomes.
- Supported claim: this model/harness combination completed this one read-only fixture task with a source-supported answer after recovering from multiple tool errors.
