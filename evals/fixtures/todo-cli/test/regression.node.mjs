import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { saveData } from '../src/storage.mjs';

const entry = fileURLToPath(new URL('../bin/todo.mjs', import.meta.url));

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'todo-fixture-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}

function invoke(cwd, args, status = 0) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 1_048_576,
    env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.signal, null);
  if (status === 0) {
    assert.equal(result.stderr, '');
    assert.equal(result.stdout.trim().split('\n').length, 1);
    return JSON.parse(result.stdout);
  }
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim().split('\n').length, 1);
  const error = JSON.parse(result.stderr).error;
  assert.equal(typeof error.message, 'string');
  assert.ok(!result.stderr.includes(cwd), 'Raw data-file paths must not leak in errors.');
  return error;
}

test('listing a missing data file is empty and does not create it', async (t) => {
  const cwd = await workspace(t);
  assert.deepEqual(invoke(cwd, ['list']), []);
  assert.deepEqual(await readdir(cwd), []);
});

test('add trims a title, persists it and lists it from another process', async (t) => {
  const cwd = await workspace(t);
  const task = { id: 1, title: 'Viết tests ✓', completed: false };
  assert.deepEqual(invoke(cwd, ['add', '  Viết tests ✓  ']), task);
  assert.deepEqual(invoke(cwd, ['list']), [task]);
  assert.deepEqual(JSON.parse(await readFile(join(cwd, 'todos.json'), 'utf8')), {
    version: 1,
    nextId: 2,
    tasks: [task],
  });
  assert.deepEqual(await readdir(cwd), ['todos.json']);
});

test('custom relative and absolute data files remain independent', async (t) => {
  const cwd = await workspace(t);
  const selected = join(cwd, 'nested', 'tasks.json');
  assert.deepEqual(invoke(cwd, ['--data', 'nested/tasks.json', 'list']), []);
  assert.deepEqual(await readdir(cwd), []);
  const task = invoke(cwd, ['--data', 'nested/tasks.json', 'add', 'Custom']);
  assert.deepEqual(invoke(cwd, ['--data', selected, 'list']), [task]);
  assert.deepEqual(invoke(cwd, ['list']), []);
  await assert.rejects(access(join(cwd, 'todos.json')), { code: 'ENOENT' });
});

test('duplicate titles have distinct IDs and retain insertion order', async (t) => {
  const cwd = await workspace(t);
  const first = invoke(cwd, ['add', 'Same']);
  const second = invoke(cwd, ['add', 'Same']);
  assert.deepEqual([first.id, second.id], [1, 2]);
  assert.deepEqual(invoke(cwd, ['list']), [first, second]);
});

test('complete persists, is idempotent and leaves other tasks unchanged', async (t) => {
  const cwd = await workspace(t);
  const first = invoke(cwd, ['add', 'First']);
  const second = invoke(cwd, ['add', 'Second']);
  const done = { ...first, completed: true };
  assert.deepEqual(invoke(cwd, ['complete', '1']), done);
  assert.deepEqual(invoke(cwd, ['complete', '1']), done);
  assert.deepEqual(invoke(cwd, ['list']), [done, second]);
});

test('delete persists without changing remaining task IDs', async (t) => {
  const cwd = await workspace(t);
  const first = invoke(cwd, ['add', 'First']);
  invoke(cwd, ['add', 'Second']);
  const third = invoke(cwd, ['add', 'Third']);
  assert.deepEqual(invoke(cwd, ['delete', '2']), { id: 2, title: 'Second', completed: false });
  assert.deepEqual(invoke(cwd, ['list']), [first, third]);
});

test('IDs are not reused after deleting the largest ID or all tasks', async (t) => {
  const cwd = await workspace(t);
  invoke(cwd, ['add', 'First']);
  invoke(cwd, ['add', 'Second']);
  invoke(cwd, ['delete', '2']);
  assert.equal(invoke(cwd, ['add', 'Third']).id, 3);
  invoke(cwd, ['delete', '1']);
  invoke(cwd, ['delete', '3']);
  assert.deepEqual(invoke(cwd, ['list']), []);
  assert.equal(invoke(cwd, ['add', 'Fourth']).id, 4);
});

for (const command of ['complete', 'delete']) {
  test(`${command} of a missing ID preserves existing data and an absent file`, async (t) => {
    const cwd = await workspace(t);
    assert.equal(invoke(cwd, [command, '1'], 1).code, 'NOT_FOUND');
    assert.deepEqual(await readdir(cwd), []);
    invoke(cwd, ['add', 'Keep']);
    const before = await readFile(join(cwd, 'todos.json'));
    assert.equal(invoke(cwd, [command, '99'], 1).code, 'NOT_FOUND');
    assert.deepEqual(await readFile(join(cwd, 'todos.json')), before);
  });
}

for (const args of [['list'], ['add', 'New'], ['complete', '1'], ['delete', '1']]) {
  test(`corrupt JSON is preserved byte-for-byte by ${args[0]}`, async (t) => {
    const cwd = await workspace(t);
    const bytes = ' { "private-title": "keep these original bytes",\n';
    await writeFile(join(cwd, 'todos.json'), bytes);
    assert.deepEqual(invoke(cwd, args, 1), {
      code: 'INVALID_DATA',
      message: 'Data file is not valid Todo CLI v1 data.',
    });
    assert.equal(await readFile(join(cwd, 'todos.json'), 'utf8'), bytes);
    assert.deepEqual(await readdir(cwd), ['todos.json']);
  });
}

const task = { id: 1, title: 'Existing', completed: false };
const invalidStates = {
  null: null,
  array: [],
  'unsupported version': { version: 2, nextId: 2, tasks: [task] },
  'non-array tasks': { version: 1, nextId: 2, tasks: {} },
  'duplicate IDs': { version: 1, nextId: 2, tasks: [task, task] },
  'stale counter': { version: 1, nextId: 1, tasks: [task] },
  'unsafe counter': { version: 1, nextId: Number.MAX_SAFE_INTEGER + 1, tasks: [] },
  'invalid ID': { version: 1, nextId: 2, tasks: [{ ...task, id: 0 }] },
  'null task': { version: 1, nextId: 2, tasks: [null] },
  'blank title': { version: 1, nextId: 2, tasks: [{ ...task, title: '  ' }] },
  'untrimmed title': { version: 1, nextId: 2, tasks: [{ ...task, title: ' Existing ' }] },
  'invalid completion': { version: 1, nextId: 2, tasks: [{ ...task, completed: 'no' }] },
};
for (const [label, data] of Object.entries(invalidStates)) {
  test(`invalid schema (${label}) fails before saving`, async (t) => {
    const cwd = await workspace(t);
    const bytes = JSON.stringify(data);
    await writeFile(join(cwd, 'todos.json'), bytes);
    assert.equal(invoke(cwd, ['add', 'New'], 1).code, 'INVALID_DATA');
    assert.equal(await readFile(join(cwd, 'todos.json'), 'utf8'), bytes);
  });
}

const invalidArguments = [
  [],
  ['unknown'],
  ['add'],
  ['add', '  '],
  ['add', 'one', 'two'],
  ['list', 'extra'],
  ['complete'],
  ['complete', '0'],
  ['complete', '-1'],
  ['complete', '1.5'],
  ['complete', '01'],
  ['complete', String(Number.MAX_SAFE_INTEGER + 1)],
  ['delete', 'no'],
  ['delete', '1', 'extra'],
  ['--data'],
  ['--data', '', 'list'],
  ['--data', 'some.json'],
];
for (const args of invalidArguments) {
  test(`invalid arguments ${JSON.stringify(args)} exit 2 without creating data`, async (t) => {
    const cwd = await workspace(t);
    assert.equal(invoke(cwd, args, 2).code, 'USAGE');
    assert.deepEqual(await readdir(cwd), []);
  });
}

test('filesystem read failures are normalized instead of exposing raw paths', async (t) => {
  const cwd = await workspace(t);
  await mkdir(join(cwd, 'directory'));
  assert.deepEqual(invoke(cwd, ['--data', 'directory', 'list'], 1), {
    code: 'IO_ERROR',
    message: 'Could not read the data file.',
  });
});

test('storage save failure preserves the destination and cleans temporary files', async (t) => {
  const cwd = await workspace(t);
  const destination = join(cwd, 'existing-directory');
  await mkdir(destination);
  await writeFile(join(destination, 'keep.txt'), 'Keep these bytes');
  await assert.rejects(saveData(destination, { version: 1, nextId: 2, tasks: [task] }), {
    code: 'IO_ERROR',
    message: 'Could not save the data file.',
  });
  assert.equal(await readFile(join(destination, 'keep.txt'), 'utf8'), 'Keep these bytes');
  assert.deepEqual(await readdir(cwd), ['existing-directory']);
});

test('an exhausted ID counter fails without overwriting the file', async (t) => {
  const cwd = await workspace(t);
  const bytes = JSON.stringify({ version: 1, nextId: Number.MAX_SAFE_INTEGER, tasks: [] });
  await writeFile(join(cwd, 'todos.json'), bytes);
  assert.equal(invoke(cwd, ['add', 'New'], 1).code, 'ID_LIMIT');
  assert.equal(await readFile(join(cwd, 'todos.json'), 'utf8'), bytes);
});
