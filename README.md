# Agent Harness

A learning-oriented coding agent harness in TypeScript. It separates the model/tool loop,
context selection, provider adapters, permission decisions, workspace capabilities and durable
sessions so their behavior can be tested independently.

```text
SessionRuntime → AgentLoop → ContextBuilder → Sampler
                          → ToolBridge → Permissions → Workspace
```

The CLI supports read-only exploration, opt-in edits, sandboxed commands on macOS, session
resume, lexical retrieval, Markdown memory, MCP tools and isolated subagents. See the
[architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md) and
[practical-use guide](docs/PHASE-13.md) for implemented behavior and limits.

## Evaluation evidence

Start with the [evaluation guide](evals/README.md) and the
[step-by-step walkthrough in Vietnamese](evals/WALKTHROUGH.md).

| Area                   | Available evidence                                                                 | What it establishes                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Harness contracts      | Unit/integration tests; `pnpm validate`                                            | Behavior exercised by deterministic tests; inspect skips and environment restrictions                                    |
| Exploration accounting | [Historical scripted baseline](docs/PHASE-7-BASELINE.md)                           | Fixed workloads and retrieval overhead; model quality is unevaluated                                                     |
| Live exploration       | [100milionseek pilot: 0/1 completed](evals/results/2026-11-29-hms-pilot/review.md) | Real responses and evidence reads; the task failed before a final answer                                                 |
| Latest live pilot      | [600 s pilot: 1/1 completed](evals/results/2026-11-29-hms-600s-pilot/review.md)    | About 199 s; 3/3 rubric criteria pass assistant source review; human review and retrieval comparison pending             |
| Coding tasks           | [Todo CLI task pack](test/benchmarks/coding/README.md)                             | Two defined tasks; seed/reference verified with independent acceptance and public regressions; live model trials pending |

The live pilots used an uncommitted working tree. They are diagnostic evidence, not a reproducible
release baseline. No live coding success rate or retrieval token savings is claimed.

## Run locally

Requires Node.js 22+ and pnpm 10.13.1. Read-only use does not require the macOS command sandbox;
`--commands` requires macOS with a working Seatbelt backend.

```sh
pnpm install --frozen-lockfile
pnpm validate
pnpm build
node dist/src/cli/main.js --help
```

Provider configuration is documented in [Model Providers](docs/MODEL-PROVIDERS.md). For
100milionseek, put `HMS_API_KEY` in a local `.env`, then explicitly load it with Node:

```sh
node --env-file=.env dist/src/cli/main.js \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  "Read package.json and explain the available validation commands."
```

This sends the prompt and files read by the agent to the configured provider. The CLI does
not load `.env` automatically. Credential files are hidden from model-facing tools by default.

## Repository map

- `src/`: production harness and CLI.
- `test/`: deterministic tests and benchmark runners.
- `evals/`: evaluation protocol, fixture plans and reviewed result artifacts.
- `.eval-runs/`: ignored local outputs, session data and diagnostic logs.
- `docs/`: architecture, capability contracts and historical development evidence.

Public results are indexed in [evals/results](evals/results/README.md). Each result links a
machine-generated report to a human review, with configuration, provenance and limitations.
