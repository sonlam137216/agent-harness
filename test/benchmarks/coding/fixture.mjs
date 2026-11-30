import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { codingTasks } from './tasks.mjs';

const sourceRoot = fileURLToPath(new URL('../../../evals/fixtures/todo-cli/', import.meta.url));
const evaluatorRoot = fileURLToPath(new URL('./', import.meta.url));
export const fixturePaths = [
  '.gitignore',
  'bin/todo.mjs',
  'package.json',
  'src/app.mjs',
  'src/arguments.mjs',
  'src/errors.mjs',
  'src/storage.mjs',
  'src/tasks.mjs',
  'test/regression.node.mjs',
];
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
export const manifestDigest = (files) => sha256(JSON.stringify(files));

export async function readEvaluatorJson(path) {
  assert.ok(!isAbsolute(path) && !path.split('/').includes('..'), 'Invalid evaluator path.');
  return JSON.parse(await readFile(join(evaluatorRoot, path), 'utf8'));
}

async function readProjectFile(root, path) {
  assert.ok(fixturePaths.includes(path), 'File is outside the fixture allowlist.');
  const canonicalRoot = await realpath(root);
  const destination = join(canonicalRoot, path);
  const canonicalFile = await realpath(destination);
  const within = relative(canonicalRoot, canonicalFile);
  assert.ok(
    within !== '..' && !within.startsWith('../') && !isAbsolute(within),
    'File escapes fixture root.',
  );
  const stat = await lstat(destination);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Expected a regular fixture file.');
  return readFile(destination, 'utf8');
}

export async function snapshot(root) {
  return Promise.all(
    fixturePaths.map(async (path) => ({ path, sha256: sha256(await readProjectFile(root, path)) })),
  );
}

export async function pinnedBase() {
  const manifest = await readEvaluatorJson('fixture-manifest.json');
  assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual(
    manifest.files.map((file) => file.path),
    fixturePaths,
  );
  assert.equal(manifestDigest(manifest.files), manifest.sha256, 'Pinned manifest digest mismatch.');
  assert.deepEqual(
    await snapshot(sourceRoot),
    manifest.files,
    'Base fixture drifted; version the task pack intentionally.',
  );
  return manifest;
}

async function applyEdit(root, edit) {
  assert.equal(edit.path, 'src/tasks.mjs', 'Seed/reference edit must stay in task operations.');
  const before = await readProjectFile(root, edit.path);
  assert.equal(sha256(before), edit.beforeSha256, 'Edit preimage differs from pinned variant.');
  assert.equal(before.split(edit.before).length, 2, 'Edit must match exactly once.');
  const after = before.replace(edit.before, edit.after);
  assert.equal(sha256(after), edit.afterSha256, 'Edit postimage differs from pinned variant.');
  await writeFile(join(root, edit.path), after);
}

export async function createTaskFixture(taskId) {
  const task = codingTasks.find((item) => item.id === taskId);
  assert.ok(task, 'Unknown coding task.');
  const manifest = await pinnedBase();
  // Read/hash the same buffers that will be copied, rather than rereading after validation.
  const files = await Promise.all(
    fixturePaths.map(async (path) => ({ path, content: await readProjectFile(sourceRoot, path) })),
  );
  assert.deepEqual(
    files.map(({ path, content }) => ({ path, sha256: sha256(content) })),
    manifest.files,
  );
  const root = await mkdtemp(join(tmpdir(), 'coding-task-'));
  const workspaceRoot = join(root, 'project');
  try {
    for (const file of files) {
      await mkdir(dirname(join(workspaceRoot, file.path)), { recursive: true });
      await writeFile(join(workspaceRoot, file.path), file.content, { flag: 'wx' });
    }
    if (task.seed !== undefined) await applyEdit(workspaceRoot, await readEvaluatorJson(task.seed));
    assert.equal(
      manifestDigest(await snapshot(workspaceRoot)),
      manifest.variants[task.startingVariant],
    );
    return {
      task,
      workspaceRoot,
      dispose: () => rm(root, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function applyReferenceFix(workspaceRoot) {
  await applyEdit(workspaceRoot, await readEvaluatorJson('references/fix-duplicate-id.json'));
}
