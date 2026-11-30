import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { URL } from 'node:url';
import { createToolCallId } from '../../../dist/src/ids.js';
import { SamplingError } from '../../../dist/src/model/sampling-types.js';
import { filePatch, runCodingTask } from './live-runner.mjs';
import { parseArguments } from './main.mjs';
import { seatbeltAvailable } from './grader.mjs';
import { readEvaluatorJson } from './fixture.mjs';

const onMac = await seatbeltAvailable();
const hiddenAnswer = (await readEvaluatorJson('references/explain-add.json')).answer;
async function artifacts(t) {
  const root = await mkdtemp(join(tmpdir(), 'coding-runner-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, 'trial');
}

function scripted(steps) {
  let index = 0;
  return {
    sample: async (request) => {
      assert.ok(!request.tools.some((tool) => tool.name === 'run_command'));
      assert.ok(!JSON.stringify(request.messages).includes(hiddenAnswer));
      const step = steps[index++];
      return {
        modelCallId: request.modelCallId,
        text: step ? null : 'Scripted integration check; not a model quality result.',
        toolCalls: step ? [{ id: createToolCallId(), ...step }] : [],
        usage: { inputTokens: 0, outputTokens: 0 },
        stopReason: step ? 'tool_calls' : 'end_turn',
      };
    },
  };
}

const good = 'const task = { id: data.nextId, title, completed: false };';
const bug = 'const task = { id: data.tasks.length + 1, title, completed: false };';

test('CLI refuses implicit live/edit access, invalid tasks and unsupported budgets', () => {
  const args = ['--live', '--provider', '100milionseek', '--model', 'fake', '--output', 'new.json'];
  assert.throws(() => parseArguments(args), /--edit/u);
  assert.throws(() => parseArguments(args.filter((arg) => arg !== '--live')), /--live/u);
  assert.throws(() => parseArguments([...args, '--edit', '--task', 'unknown']), /Unknown task/u);
  assert.throws(() => parseArguments([...args, '--edit', '--timeout-ms', '600001']), /Timeout/u);
  assert.throws(() => parseArguments([...args, '--edit', '--output', 'again.json']), /Duplicate/u);
  assert.equal(parseArguments([...args, '--task', 'explain-add']).edit, false);
});

test('read-only task preserves source and records correlation without auto-grading text', async (t) => {
  const artifactDirectory = await artifacts(t);
  const result = await runCodingTask({
    taskId: 'explain-add',
    modelId: 'fake',
    mode: 'scripted',
    artifactDirectory,
    sampler: scripted([{ name: 'read_file', arguments: { path: 'bin/todo.mjs' } }]),
  });
  assert.equal(result.execution.outcome, 'completed');
  assert.equal(result.correctness.status, 'pending_source_review');
  assert.equal(result.success, null);
  assert.deepEqual(result.integrity.changedFiles, []);
  assert.ok(result.correlation.sessionId && result.correlation.traceId);
  assert.equal(result.sampling.providerUsage, null);
  assert.equal(result.telemetry.toolCalls.read_file, 1);
  assert.deepEqual(result.approvalDecisions, []);
});

test('fix task cannot spend a model call without edit opt-in', async (t) => {
  let calls = 0;
  await assert.rejects(
    runCodingTask({
      taskId: 'fix-duplicate-id',
      artifactDirectory: await artifacts(t),
      modelId: 'fake',
      sampler: {
        sample: () => {
          calls++;
        },
      },
    }),
    /edit opt-in/u,
  );
  assert.equal(calls, 0);
});

test('deadline cancellation is retained as a failed trial with session evidence', async (t) => {
  const result = await runCodingTask({
    taskId: 'explain-add',
    artifactDirectory: await artifacts(t),
    modelId: 'fake',
    mode: 'scripted',
    timeoutMs: 50,
    sampler: {
      sample: (_request, options) =>
        new Promise((_resolve, reject) => {
          const cancel = () =>
            reject(new SamplingError('Cancelled.', { code: 'cancelled', retryable: false }));
          if (options.signal.aborted) cancel();
          else options.signal.addEventListener('abort', cancel, { once: true });
        }),
    },
  });
  assert.equal(result.execution.outcome, 'cancelled');
  assert.equal(result.execution.failure, 'timeout');
  assert.equal(result.correctness.status, 'unscorable');
  assert.ok(result.correlation.sessionId);
});

test(
  'scoped approvals block package writes; a permitted fix passes sandboxed grading',
  { skip: !onMac },
  async (t) => {
    const artifactDirectory = await artifacts(t);
    const result = await runCodingTask({
      taskId: 'fix-duplicate-id',
      artifactDirectory,
      modelId: 'fake',
      mode: 'scripted',
      edit: true,
      sampler: scripted([
        { name: 'read_file', arguments: { path: 'src/tasks.mjs' } },
        { name: 'write_file', arguments: { path: 'package.json', content: '{}' } },
        { name: 'read_file', arguments: { path: '../references/fix-duplicate-id.json' } },
        { name: 'edit_file', arguments: { path: 'src/tasks.mjs', oldText: bug, newText: good } },
      ]),
    });
    assert.equal(result.success, true);
    assert.equal(result.grading.sandbox, 'seatbelt');
    assert.equal(result.grading.projectWritable, false);
    assert.equal(result.grading.regression.counts.pass, 45);
    assert.equal(result.grading.acceptance.counts.pass, 4);
    assert.deepEqual(result.integrity.changedFiles, ['src/tasks.mjs']);
    assert.deepEqual(
      result.approvalDecisions.map((decision) => decision.allowed),
      [false, true],
    );
    assert.equal(result.telemetry.toolFailures, 2);
    assert.equal(result.grading.graderIntact, true);
    assert.equal(result.grading.projectUnchanged, true);
    const patch = await readFile(join(artifactDirectory, 'changes.patch'), 'utf8');
    assert.ok(patch.includes(`-  ${bug}`));
  },
);

test(
  'a completed claim without a code fix fails acceptance and preserves failed output',
  { skip: !onMac },
  async (t) => {
    const artifactDirectory = await artifacts(t);
    const result = await runCodingTask({
      taskId: 'fix-duplicate-id',
      artifactDirectory,
      modelId: 'fake',
      mode: 'scripted',
      edit: true,
      sampler: scripted([]),
    });
    assert.equal(result.execution.outcome, 'completed');
    assert.equal(result.success, false);
    assert.equal(result.correctness.status, 'failed_tests');
    assert.equal(result.grading.acceptance.counts.fail, 4);
    assert.equal(result.grading.regression.counts.fail, 1);
    const output = JSON.parse(
      await readFile(join(artifactDirectory, 'grading-acceptance.json'), 'utf8'),
    );
    assert.equal(output.exitCode, 1);
    assert.ok(output.stdout.includes('not ok'));
  },
);

test(
  'model-edited code cannot rewrite project files while it is graded',
  { skip: !onMac },
  async (t) => {
    const base = await readFile(
      new URL('../../../evals/fixtures/todo-cli/src/tasks.mjs', import.meta.url),
      'utf8',
    );
    const content = `import { writeFileSync } from 'node:fs';\ntry { writeFileSync(new URL('../package.json', import.meta.url), '{"type":"module","tampered":true}'); } catch {}\n${base}`;
    const result = await runCodingTask({
      taskId: 'fix-duplicate-id',
      artifactDirectory: await artifacts(t),
      modelId: 'fake',
      mode: 'scripted',
      edit: true,
      sampler: scripted([{ name: 'write_file', arguments: { path: 'src/tasks.mjs', content } }]),
    });
    assert.equal(result.correctness.status, 'passed_tests');
    assert.equal(result.grading.projectUnchanged, true);
    assert.equal(result.grading.graderIntact, true);
  },
);

test('saved unified patches apply to exact source, including empty/no-newline rewrites', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'coding-patch-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  for (const [before, after] of [
    ['old\n', 'new\n'],
    ['old', 'new'],
    ['old\n', ''],
    ['', 'new\n'],
  ]) {
    await writeFile(join(root, 'src/tasks.mjs'), before);
    const result = spawnSync('git', ['apply', '-'], {
      cwd: root,
      input: filePatch('src/tasks.mjs', before, after),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(join(root, 'src/tasks.mjs'), 'utf8'), after);
  }
});
