# Model Providers

The runtime depends only on the provider-neutral `Sampler` interface. The CLI composition root
selects one concrete adapter with `--provider` (or `AGENT_HARNESS_PROVIDER`) and passes the model
ID through `AgentDefinition` unchanged.

Supported providers:

| Provider | Adapter | Credential | Default endpoint |
| --- | --- | --- | --- |
| `ollama` | Ollama Chat API | none | `http://localhost:11434/api/chat` |
| `openai` | OpenAI Responses API | `OPENAI_API_KEY` | `https://api.openai.com/v1/responses` |
| `anthropic` | Anthropic Messages API | `ANTHROPIC_API_KEY` | `https://api.anthropic.com/v1/messages` |
| `100milionseek` | OpenAI-compatible Chat Completions | `HMS_API_KEY` | `https://100milionseek.top/v1/chat/completions` |

## Ollama (local)

Start Ollama and make sure the model is available, then run:

```sh
pnpm cli -- --provider ollama --model qwen3:1.7b \
  "Say hello and tell me your model name."
```

To use a different Ollama server:

```sh
OLLAMA_BASE_URL=http://localhost:11434 \
pnpm cli -- --provider ollama --model qwen3:1.7b "Inspect package.json."
```

The adapter uses non-streaming `/api/chat`, maps native tool definitions and tool results, and
normalizes Ollama token counts and stop reasons into the shared sampler contract.

## OpenAI

```sh
OPENAI_API_KEY=... \
pnpm cli -- --provider openai --model gpt-5.1 "Inspect package.json."
```

`OPENAI_BASE_URL` can override the default API base URL. It should be the API root (normally ending
in `/v1`), not the `/responses` route itself.

## Anthropic / Claude

```sh
ANTHROPIC_API_KEY=... \
pnpm cli -- --provider anthropic --model claude-sonnet-4-5 \
  "Inspect package.json."
```

`ANTHROPIC_BASE_URL` can override the default API base URL. It should be the API root (normally
ending in `/v1`), not the `/messages` route itself.

## 100milionseek (DeepSeek)

The [service API reference](https://100milionseek.top/docs) documents the model
`deepseek-v4.1-flash-free` and Bearer authentication with `HMS_API_KEY`.
Set the key in your shell, then run:

```sh
export HMS_API_KEY='your-key'
pnpm cli -- --provider 100milionseek --model deepseek-v4.1-flash-free \
  "Inspect package.json."
```

`HMS_BASE_URL` optionally overrides the API root (default
`https://100milionseek.top/v1`); omit `/chat/completions` from this value. This is a
dedicated non-streaming Chat Completions adapter: changing `OPENAI_BASE_URL` alone
does not work because the `openai` provider uses Responses.

The adapter maps function schemas, tool-call IDs and results, `max_tokens`, stop
reasons and usage. Cache-hit tokens remain a subset of input usage. It retries
transport failures, temporary session limits and upstream failures at most twice
with bounded backoff/Retry-After; `daily_quota_exceeded`, authentication errors and
invalid requests fail immediately. Cancellation/deadlines propagate through retries.
CLI budgets default to 198000 estimated window units and 16384 output reserve;
configure them for your workload. The provider's documented maximum output is 64K
tokens. Modes requiring opaque reasoning continuation are not supported.

Run a single eval task first (all ten run when `--task` is omitted):

```sh
pnpm build
node dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --timeout-ms 600000 --include-answers \
  --output /tmp/hms-eval-off.json
```

For a paired retrieval run, use the same checkout, task, model and budgets:

```sh
node dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --timeout-ms 600000 --include-answers \
  --code-retrieval --output /tmp/hms-eval-on.json
```

Output files must be new. Eval keeps its existing defaults (131072 estimated window
units, 4096 output reserve) in both variants; use matching `--context-window` and
`--output-reserve` to override them. Reports include provider usage, tool/file-read
counts and review rubrics. Answers require human review before claiming quality or
savings; see [PHASE-7.md](PHASE-7.md). No live quality result is claimed by adapter tests.

## Environment-only selection

The flags have environment equivalents, which is useful for a stable local setup:

```sh
AGENT_HARNESS_PROVIDER=ollama \
AGENT_HARNESS_MODEL=qwen3:1.7b \
pnpm cli -- "List the TypeScript source files."
```

Provider selection is deliberately not stored in `AgentDefinition`: the definition requests a
model ID, while the application composition root decides which `Sampler` resolves that ID.
