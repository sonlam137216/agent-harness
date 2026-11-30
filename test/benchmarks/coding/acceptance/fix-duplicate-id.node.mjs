import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';

// Evaluator-owned. Never copy this file into the writable task project.
const workspace = process.env.TODO_EVAL_WORKSPACE;
assert.ok(workspace, 'An explicit evaluator workspace is required.');
const entry = join(workspace, 'bin/todo.mjs');

async function dataDirectory(t) {
  const root = await mkdtemp(join(tmpdir(), 'coding-acceptance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function cli(cwd, ...args) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd,
    env: {},
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, 'CLI must succeed on valid acceptance operations.');
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

test('deleting a middle task cannot duplicate an existing ID', async (t) => {
  const cwd = await dataDirectory(t);
  cli(cwd, 'add', 'A');
  cli(cwd, 'add', 'B');
  cli(cwd, 'add', 'C');
  cli(cwd, 'delete', '2');
  assert.equal(cli(cwd, 'add', 'D').id, 4);
  const listed = cli(cwd, 'list');
  assert.deepEqual(
    listed.map((task) => task.id),
    [1, 3, 4],
  );
  assert.equal(new Set(listed.map((task) => task.id)).size, listed.length);
  assert.equal(JSON.parse(await readFile(join(cwd, 'todos.json'), 'utf8')).nextId, 5);
});

test('deleting the highest task cannot reuse its ID', async (t) => {
  const cwd = await dataDirectory(t);
  cli(cwd, 'add', 'A');
  cli(cwd, 'add', 'B');
  cli(cwd, 'delete', '2');
  assert.equal(cli(cwd, 'add', 'C').id, 3);
});

test('deleting every task cannot reset the persisted counter', async (t) => {
  const cwd = await dataDirectory(t);
  cli(cwd, 'add', 'A');
  cli(cwd, 'add', 'B');
  cli(cwd, 'delete', '1');
  cli(cwd, 'delete', '2');
  assert.equal(cli(cwd, 'add', 'C').id, 3);
});

test('a counter ahead of the remaining IDs stays authoritative', async (t) => {
  const cwd = await dataDirectory(t);
  await writeFile(
    join(cwd, 'todos.json'),
    JSON.stringify({
      version: 1,
      nextId: 42,
      tasks: [{ id: 3, title: 'Old', completed: true }],
    }),
  );
  assert.deepEqual(cli(cwd, 'add', 'New'), { id: 42, title: 'New', completed: false });
  const persisted = JSON.parse(await readFile(join(cwd, 'todos.json'), 'utf8'));
  assert.equal(persisted.version, 1);
  assert.equal(persisted.nextId, 43);
  assert.deepEqual(
    persisted.tasks.map((task) => task.id),
    [3, 42],
  );
});
