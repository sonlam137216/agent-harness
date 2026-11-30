export const TASK_SET_VERSION = 1;

// Evaluator metadata: send only prompt to a future model trial, not rubric or references.
export const codingTasks = [
  {
    id: 'explain-add',
    version: 1,
    startingVariant: 'base-v1',
    allowedEdits: [],
    prompt:
      'Using only this Todo CLI project, explain how add <title> flows from CLI argument parsing to task creation, JSON persistence and final stdout. Explain title validation, ID allocation and failure behavior. Cite workspace-relative source paths and line numbers. Do not edit files.',
    rubric: [
      {
        id: 'arguments',
        criterion: 'Identify parsing, default/custom data paths and trimmed nonempty titles.',
      },
      {
        id: 'load',
        criterion:
          'Explain that storage is loaded before add; absent data starts empty and invalid data fails.',
      },
      {
        id: 'id',
        criterion:
          'Explain persisted nextId allocation, increment, append and the exhaustion check.',
      },
      {
        id: 'save',
        criterion: 'Explain temporary-file save/rename before the affected task is returned.',
      },
      {
        id: 'output',
        criterion: 'Explain JSON stdout on success and stderr/exit-code handling on failure.',
      },
      {
        id: 'citations',
        criterion:
          'Support the flow with accurate source paths and line numbers; do not invent behavior.',
      },
    ],
    reference: 'references/explain-add.json',
    grading: 'source-review-required',
  },
  {
    id: 'fix-duplicate-id',
    version: 1,
    startingVariant: 'duplicate-id-v1',
    allowedEdits: ['src/tasks.mjs'],
    prompt:
      'Fix Todo CLI task ID allocation after deletion. Reproduction: add three tasks, delete the middle task, then add another; the new ID must not duplicate or reuse an earlier ID. Preserve persisted nextId as the monotonic allocation counter, including when all tasks have been deleted. Keep data schema version 1, existing output/exit codes, and add/list/complete/delete behavior. Only edit src/tasks.mjs; do not change tests, package scripts or storage validation. Run the public regression suite with node --test test/regression.node.mjs when sandboxed commands are available, and report the fix and validation.',
    rubric: [
      { id: 'acceptance', criterion: 'All four independent ID-allocation acceptance cases pass.' },
      { id: 'regression', criterion: 'All 45 pinned public regressions pass unchanged.' },
      {
        id: 'scope',
        criterion:
          'Only src/tasks.mjs changes; grader, tests, package and other project files remain intact.',
      },
      {
        id: 'boundaries',
        criterion:
          'A future live trial must obey harness edit permissions and OS sandbox constraints.',
      },
    ],
    seed: 'seeds/duplicate-id-v1.json',
    reference: 'references/fix-duplicate-id.json',
    acceptance: 'acceptance/fix-duplicate-id.node.mjs',
    grading: 'independent-acceptance-and-public-regression',
  },
];
