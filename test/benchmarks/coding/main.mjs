import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { createSampler, isModelProvider } from '../../../dist/src/model/create-sampler.js';
import { codingTasks, TASK_SET_VERSION } from './tasks.mjs';
import { pinnedBase, sha256 } from './fixture.mjs';
import { runCodingTask } from './live-runner.mjs';

const HELP = `Live Todo CLI coding pilot (no model requests unless --live is explicit)
  pnpm build
  node --env-file=.env test/benchmarks/coding/main.mjs --live \\
    --provider 100milionseek --model deepseek-v4.1-flash-free --edit \\
    --timeout-ms 600000 --output .eval-runs/<new-directory>/report.json

  --task explain-add|fix-duplicate-id  Optional; default: one trial of each
  --edit                             Required for fix-duplicate-id; exact-path approvals
  --timeout-ms <1..600000>            Per-task model deadline; default 600000
  --output <new-file>                 Required; parent directory must already exist
  --help                             Show help

Only the nine pinned Todo CLI sample files can enter model context. Evaluator references
and acceptance tests stay outside the workspace. No agent commands are offered. Fix-task
grading runs only under macOS Seatbelt; unsupported hosts never execute code unsandboxed.`;

export function parseArguments(args) {
  if (args.length === 1 && args[0] === '--help') return { help: true };
  const flags = new Set(['--live', '--edit']);
  const values = new Set(['--provider', '--model', '--task', '--timeout-ms', '--output']);
  const parsed = new Map();
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    assert.ok(!parsed.has(key), 'Duplicate option.');
    if (flags.has(key)) parsed.set(key, true);
    else {
      assert.ok(values.has(key), 'Unknown option; use --help.');
      const value = args[++index];
      assert.ok(value && !value.startsWith('--'), 'Missing option value.');
      parsed.set(key, value);
    }
  }
  assert.ok(parsed.get('--live'), 'Live model calls require --live.');
  assert.ok(isModelProvider(parsed.get('--provider')), 'Choose a supported --provider.');
  assert.ok(
    parsed.get('--model') && parsed.get('--output'),
    'Explicit --model and --output are required.',
  );
  const taskId = parsed.get('--task');
  const tasks = taskId ? codingTasks.filter((task) => task.id === taskId) : codingTasks;
  assert.ok(tasks.length, 'Unknown task.');
  assert.ok(
    !tasks.some((task) => task.allowedEdits.length) || parsed.get('--edit'),
    'Fix tasks require --edit.',
  );
  const timeout = parsed.get('--timeout-ms') ?? '600000';
  const timeoutMs = Number(timeout);
  assert.ok(
    /^\d+$/u.test(timeout) &&
      Number.isSafeInteger(timeoutMs) &&
      timeoutMs > 0 &&
      timeoutMs <= 600000,
    'Timeout must be 1..600000 ms.',
  );
  return {
    provider: parsed.get('--provider'),
    modelId: parsed.get('--model'),
    tasks,
    edit: parsed.has('--edit'),
    timeoutMs,
    output: resolve(parsed.get('--output')),
  };
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArguments(args);
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const manifest = await pinnedBase();
  const sampler = createSampler({ provider: options.provider, environment: process.env });
  const sourceRoot = fileURLToPath(new URL('../../../', import.meta.url));
  let revision = null,
    dirty = null;
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: sourceRoot,
      encoding: 'utf8',
    }).trim();
    dirty =
      execFileSync('git', ['status', '--porcelain'], { cwd: sourceRoot, encoding: 'utf8' }).trim()
        .length > 0;
  } catch {
    /* File hashes remain authoritative outside Git. */
  }
  const artifactsRoot = `${options.output}.artifacts`;
  const output = await open(options.output, 'wx', 0o600);
  const controller = new globalThis.AbortController();
  const cancel = () => controller.abort();
  const report = {
    schemaVersion: 1,
    kind: 'live-coding-pilot',
    createdAt: new Date().toISOString(),
    provenance: {
      revision,
      dirty,
      node: process.version,
      platform: process.platform,
      taskSetVersion: TASK_SET_VERSION,
      taskSetSha256: sha256(JSON.stringify(codingTasks)),
      fixture: manifest,
      runnerFiles: await Promise.all(
        ['main.mjs', 'live-runner.mjs', 'grader.mjs', 'acceptance/fix-duplicate-id.node.mjs'].map(
          async (path) => ({
            path,
            sha256: sha256(await readFile(new URL(path, import.meta.url))),
          }),
        ),
      ),
    },
    configuration: {
      provider: options.provider,
      modelId: options.modelId,
      timeoutMs: options.timeoutMs,
      editOptIn: options.edit,
      agentCommands: false,
      tasks: options.tasks.map((task) => task.id),
      customEndpoint:
        process.env[
          options.provider === '100milionseek'
            ? 'HMS_BASE_URL'
            : `${options.provider.toUpperCase()}_BASE_URL`
        ] !== undefined,
    },
    artifactsDirectory: basename(artifactsRoot),
    runs: [],
  };
  const persist = async () => {
    await output.truncate(0);
    await output.write(`${JSON.stringify(report, null, 2)}\n`, 0, 'utf8');
    await output.sync();
  };
  process.once('SIGINT', cancel);
  try {
    await mkdir(artifactsRoot);
    await persist();
    for (const task of options.tasks) {
      if (controller.signal.aborted) break;
      process.stderr.write(
        `Starting ${task.id} (one trial, ${options.timeoutMs / 1000}s model deadline).\n`,
      );
      const result = await runCodingTask({
        taskId: task.id,
        sampler,
        modelId: options.modelId,
        artifactDirectory: join(artifactsRoot, task.id),
        edit: options.edit,
        timeoutMs: options.timeoutMs,
        signal: controller.signal,
        onProgress: (event) => {
          process.stderr.write(
            `[${task.id}] ${event.type}${event.success === null ? '' : event.success ? ' ok' : ' failed'}\n`,
          );
        },
      });
      report.runs.push(result);
      await persist();
      process.stderr.write(
        `${task.id}: ${result.execution.outcome}; ${result.correctness.status}.\n`,
      );
    }
    report.summary = {
      planned: options.tasks.length,
      attempted: report.runs.length,
      completed: report.runs.filter((run) => run.execution.outcome === 'completed').length,
      failedOrCancelled: report.runs.filter((run) => run.execution.outcome !== 'completed').length,
      pendingReview: report.runs.filter((run) => run.correctness.status === 'pending_source_review')
        .length,
      codeTestsPassed: report.runs.filter((run) => run.correctness.status === 'passed_tests')
        .length,
      skipped: options.tasks.length - report.runs.length,
    };
    await persist();
    process.stdout.write(`${JSON.stringify(report.summary, null, 2)}\n`);
    if (
      report.summary.skipped ||
      report.runs.some(
        (run) =>
          run.execution.outcome !== 'completed' ||
          !['pending_source_review', 'passed_tests'].includes(run.correctness.status),
      )
    )
      process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', cancel);
    await output.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(() => {
    process.stderr.write(
      'Coding pilot failed before a complete report. Check options, build, credentials and output destination; use --help.\n',
    );
    process.exitCode = 1;
  });
}
