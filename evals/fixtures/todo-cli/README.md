# Todo CLI coding fixture — base v1

Status: the standalone base and public regression suite are implemented. The separate
[task pack](../../../test/benchmarks/coding/README.md) defines `explain-add` and
`fix-duplicate-id`, a deterministic bug seed, reference solutions and independent acceptance
tests. Offline verification and an opt-in live pilot runner are implemented. Passing fixture
tests verifies the sample/task pack; model ability is assessed separately from live trial results.

## Run

Requires Node.js 22+. No dependencies, build or network installation are needed. From this directory:

```sh
node bin/todo.mjs add "Write tests"
node bin/todo.mjs list
node bin/todo.mjs complete 1
node bin/todo.mjs delete 1
node --test test/regression.node.mjs
```

From the harness root, use `pnpm test:fixture:todo`; `pnpm validate` also runs the suite.
Tests use fresh temporary directories and separate CLI processes, and remove their data afterward.
The `.node.mjs` test name keeps Node's suite separate from Vitest discovery.

## CLI contract

```text
node bin/todo.mjs [--data <file>] add <title>
node bin/todo.mjs [--data <file>] list
node bin/todo.mjs [--data <file>] complete <id>
node bin/todo.mjs [--data <file>] delete <id>
```

- The optional `--data` pair must precede the command. Default: `todos.json` in the current
  directory. Relative paths resolve from that directory; absolute paths are accepted. Missing
  parent directories are created only when a successful mutation is saved.
- Titles are one argument (quote spaces), trimmed and nonempty. Duplicate titles are allowed.
- IDs are positive decimal safe integers without leading zeros. Each add consumes the persisted
  `nextId`; deleted IDs are never reused. Adding when the counter cannot safely advance fails.
- List preserves insertion order and includes all tasks. Complete sets `completed=true` and is
  idempotent. Complete/delete of a missing ID fail without changing data.
- Success writes exactly one JSON value plus newline to stdout, no stderr, exit 0. Add/complete/
  delete return the affected task; list returns an array. Task shape: `{ "id": 1, "title": "Write tests", "completed": false }`.
- Failure writes `{ "error": { "code": "...", "message": "..." } }` plus newline to stderr,
  no stdout. Usage errors (`USAGE`) exit 2; missing IDs (`NOT_FOUND`), malformed/unsupported data
  (`INVALID_DATA`), filesystem failures (`IO_ERROR`) and exhausted IDs (`ID_LIMIT`) exit 1.
  Messages do not include raw file contents, filesystem exceptions or absolute paths.

## Persistence contract

```json
{ "version": 1, "nextId": 2, "tasks": [{ "id": 1, "title": "Write tests", "completed": false }] }
```

An absent file represents an empty list with `nextId=1`. Read-only listing does not create it.
Persisted tasks must have unique positive safe-integer IDs, trimmed nonempty titles and boolean
completion state. `nextId` must be a positive safe integer greater than every stored ID; schema
version must be 1. Malformed JSON or invalid schema fails before mutation, preserving original
bytes. Saves write a sibling temporary file and rename it into place. The fixture is for one CLI
writer at a time: it has no locking, concurrent-writer guarantee or crash-durability/fsync contract.

## Code flow

`bin/todo.mjs` parses arguments through `src/arguments.mjs`, calls `src/app.mjs`, and presents
JSON/errors. The app loads data through `src/storage.mjs`, calls pure operations in
`src/tasks.mjs`, and saves mutations. `src/errors.mjs` carries intentional application errors.
The sample has no imports from harness `src/`, provider clients or telemetry libraries.

## Proposed tasks

| ID                 | Task                                                       | Acceptance criteria                                                                            |
| ------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `explain-add`      | Explain the add-to-storage flow                            | Correct flow with file/line citations, checked against the versioned fixture                   |
| `fix-duplicate-id` | Fix duplicate IDs after deletion in a seeded buggy version | The new regression fails on the seed and passes on the reference fix; existing behavior passes |
| `filter-status`    | Add list filtering by status                               | Correct results for each documented status and invalid option; default listing preserved       |
| `corrupt-json`     | Handle a corrupt data file                                 | Documented error and exit code; original bytes preserved                                       |
| `rename-task`      | Rename through CLI, operation and storage layers           | Change persists across CLI invocations; missing ID/invalid title behavior matches the task     |
| `resume-change`    | Continue a specified coding task after session resume      | Earlier constraints preserved; final acceptance/regression tests pass                          |

Start with `explain-add` and `fix-duplicate-id`. Each task must pin its own starting fixture
revision or deterministic seed. Feature tasks do not inherit edits from another trial.
The first two are now defined and offline-verified in the task pack; the other four remain
proposals. The correct public base is kept intact; bug-fix tasks use disposable seeded copies.

## Implementation gates

1. Base fixture and regression suite are implemented; verify they pass before seeding a bug.
2. Define task prompts, allowed edits and acceptance criteria. Validate every task with a
   reference solution, including intentional fail-to-pass tests for the seeded bug.
3. Keep evaluator-owned tests/reference solutions separate from the agent's writable checkout.
   The runner copies only the intended project files, never solution patches or review artifacts.
4. Use the existing CLI/Runtime with opt-in edit permissions. Commands, when offered, use the
   existing macOS sandbox; an unsupported host must report the limitation rather than bypass it.
5. Implement fresh-checkout trials, external grading and result output under the planned
   [coding runner](../../../test/benchmarks/coding/README.md). Run the first tasks before expanding.

Gates 1–3 have offline checks; gates 4–5 have an opt-in live pilot implementation with existing
edit permissions and sandboxed grading. Reviewed live evidence is required before claiming
coding success. Package version `1.0.0` / data schema 1 is pinned by the task pack's
explicit per-file manifest; README changes do not alter the task workspace because this
planning document is not copied. Public regression tests ship with the fixture; evaluator-only
tests and references stay outside it. Run `pnpm verify:coding-tasks` from the harness root.
