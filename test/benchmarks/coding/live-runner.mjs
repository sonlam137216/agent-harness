import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { runPhaseOneCli } from '../../../dist/src/cli/phase-one-cli.js';
import { EventBus } from '../../../dist/src/events/event-bus.js';
import { createTracing } from '../../../dist/src/observability/tracing.js';
import { InMemorySessionStore } from '../../../dist/src/session/in-memory-session-store.js';
import {
  SamplingMeasurements,
  summarizeSpans,
} from '../../../dist/test/benchmarks/exploration/benchmark.js';
import {
  createTaskFixture,
  fixturePaths,
  manifestDigest,
  pinnedBase,
  sha256,
  snapshot,
} from './fixture.mjs';
import { codingTasks, TASK_SET_VERSION } from './tasks.mjs';
import { gradeSubmission, seatbeltAvailable } from './grader.mjs';

async function allPaths(root, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'Unexpected symlink in submission.');
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await allPaths(root, path)));
    else files.push(path);
  }
  return files.sort();
}

// Whole-file unified hunks keep this small fixture's exact before/after content reviewable.
export function filePatch(path, before, after) {
  if (before === after) return '';
  const lines = (text) =>
    text === '' ? [] : text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
  const oldLines = lines(before),
    newLines = lines(after);
  const block = (text, items, prefix) =>
    `${items.map((line) => `${prefix}${line}\n`).join('')}${text === '' || text.endsWith('\n') ? '' : '\\ No newline at end of file\n'}`;
  return `--- a/${path}\n+++ b/${path}\n@@ -${oldLines.length ? 1 : 0},${oldLines.length} +${newLines.length ? 1 : 0},${newLines.length} @@\n${block(before, oldLines, '-')}${block(after, newLines, '+')}`;
}

export async function runCodingTask(options) {
  const {
    taskId,
    sampler: delegate,
    modelId,
    artifactDirectory,
    edit = false,
    timeoutMs = 600000,
    mode = 'live',
    signal: externalSignal,
  } = options;
  const task = codingTasks.find((item) => item.id === taskId);
  assert.ok(task, 'Unknown coding task.');
  assert.ok(
    Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 600000,
    'Invalid timeout.',
  );
  assert.ok(task.allowedEdits.length === 0 || edit, 'The fix task requires explicit edit opt-in.');
  await mkdir(artifactDirectory);
  const report = {
    taskId,
    taskVersion: task.version,
    mode,
    taskSetVersion: TASK_SET_VERSION,
    taskSetSha256: sha256(JSON.stringify(codingTasks)),
    modelId,
    startingVariant: task.startingVariant,
    configuration: {
      timeoutMs,
      contextBudget: { windowTokens: 131072, outputReserveTokens: 4096 },
      maxIterations: 25,
      edit: task.allowedEdits.length > 0,
      permissionMode: 'ask',
      agentCommands: false,
    },
    execution: { outcome: 'not_started', failure: null, answer: null },
    correctness: { status: 'not_evaluated' },
    approvalDecisions: [],
  };
  if (task.allowedEdits.length > 0 && !(await seatbeltAvailable())) {
    report.execution = { outcome: 'unsupported', failure: 'sandbox_unavailable', answer: null };
    return report;
  }
  const manifest = await pinnedBase();
  report.fixtureSha256 = manifest.variants[task.startingVariant];
  const fixture = await createTaskFixture(taskId);
  const scratch = await mkdtemp(join(tmpdir(), 'coding-evaluator-'));
  const emptySkills = join(scratch, 'empty-skills');
  await mkdir(emptySkills);
  const exporter = new InMemorySpanExporter();
  let traceFailed = false;
  const tracing = createTracing({
    exporter,
    onError: () => {
      traceFailed = true;
    },
  });
  const store = new InMemorySessionStore();
  const events = new EventBus();
  events.subscribe((event) => {
    if (['ModelStarted', 'ModelCompleted', 'ToolStarted', 'ToolCompleted'].includes(event.type))
      return options.onProgress?.({ type: event.type, success: event.success ?? null });
  });
  const sampler = new SamplingMeasurements(delegate);
  const controller = new globalThis.AbortController();
  const signal = externalSignal
    ? globalThis.AbortSignal.any([externalSignal, controller.signal])
    : controller.signal;
  let sessionId;
  const started = performance.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const before = await snapshot(fixture.workspaceRoot);
    const beforeContent = new Map(
      await Promise.all(
        fixturePaths.map(async (path) => [
          path,
          await readFile(join(fixture.workspaceRoot, path), 'utf8'),
        ]),
      ),
    );
    try {
      const result = await runPhaseOneCli({
        modelId,
        prompt: task.prompt,
        workspaceRoot: fixture.workspaceRoot,
        userSkillsDirectory: emptySkills,
        autoSkills: false,
        ...(task.allowedEdits.length > 0 ? { edit: true } : {}),
        permissionMode: 'ask',
        permissionRules: [
          { decision: 'ask', accessKind: 'write' },
          { decision: 'deny', accessKind: 'execute' },
          { decision: 'deny', accessKind: 'external' },
        ],
        approve: (request) => {
          const allowed =
            task.allowedEdits.includes(request.call.arguments.path) &&
            request.accessKind === 'write' &&
            ['write_file', 'edit_file'].includes(request.call.name);
          report.approvalDecisions.push({
            toolCallId: request.call.id,
            toolName: request.call.name,
            path:
              typeof request.call.arguments.path === 'string' ? request.call.arguments.path : null,
            allowed,
          });
          return allowed;
        },
        contextBudget: report.configuration.contextBudget,
        maxIterations: 25,
        modelTimeoutMs: timeoutMs,
        sampler,
        sessionStore: store,
        events,
        onSessionId: (id) => {
          sessionId = id;
        },
        tracer: tracing.tracer,
        signal,
        writeOutput: () => undefined,
      });
      report.execution = { outcome: result.outcome, failure: null, answer: result.finalText };
    } catch (error) {
      report.execution = {
        outcome: signal.aborted ? 'cancelled' : 'failed',
        failure: controller.signal.aborted
          ? 'timeout'
          : (error.code ?? error.outcome ?? 'run_failed'),
        answer: null,
      };
    } finally {
      clearTimeout(timer);
    }
    report.execution.elapsedMs = performance.now() - started;
    const session = sessionId ? await store.get(sessionId) : undefined;
    report.correlation = {
      sessionId: sessionId ?? null,
      turnId: session?.turns.at(-1)?.id ?? null,
      traceId: session?.turns.at(-1)?.traceId ?? null,
    };
    report.sampling = {
      attempts: sampler.attempts,
      estimatedRequestTokens: sampler.estimatedRequestTokens,
      providerUsage: sampler.usage(mode),
    };
    if (session)
      await writeFile(
        join(artifactDirectory, 'session.json'),
        `${JSON.stringify(session, null, 2)}\n`,
        { flag: 'wx', mode: 0o600 },
      );
    let after;
    try {
      after = await snapshot(fixture.workspaceRoot);
      const changedFiles = after
        .filter((file, index) => file.sha256 !== before[index].sha256)
        .map((file) => file.path);
      const exactPaths =
        JSON.stringify(await allPaths(fixture.workspaceRoot)) === JSON.stringify(fixturePaths);
      report.integrity = {
        changedFiles,
        exactProjectPaths: exactPaths,
        allowed: exactPaths && changedFiles.every((path) => task.allowedEdits.includes(path)),
        beforeSha256: manifestDigest(before),
        afterSha256: manifestDigest(after),
      };
      let patch = '';
      for (const path of changedFiles)
        patch += filePatch(
          path,
          beforeContent.get(path),
          await readFile(join(fixture.workspaceRoot, path), 'utf8'),
        );
      await writeFile(join(artifactDirectory, 'changes.patch'), patch, { flag: 'wx', mode: 0o600 });
    } catch {
      report.integrity = { allowed: false, error: 'submission_snapshot_failed' };
    }
    if (!report.integrity.allowed) {
      report.correctness = { status: 'failed_scope' };
    } else if (task.id === 'explain-add') {
      report.correctness = {
        status: report.execution.answer ? 'pending_source_review' : 'unscorable',
        rubric: task.rubric,
      };
    } else if (externalSignal?.aborted) {
      report.correctness = { status: 'grading_cancelled' };
    } else {
      try {
        const sessionSpan = exporter.getFinishedSpans().find((span) => span.name === 'session.run');
        report.grading = await tracing.tracer.startActiveSpan(
          'coding.grade',
          {
            links: sessionSpan ? [{ context: sessionSpan.spanContext() }] : [],
          },
          async (span) => {
            const gradingStarted = performance.now();
            span.setAttributes({
              'session.id': sessionId ?? '',
              'turn.id': report.correlation.turnId ?? '',
              'coding.task_id': taskId,
            });
            try {
              const result = await gradeSubmission({
                workspaceRoot: fixture.workspaceRoot,
                scratchRoot: scratch,
                artifactDirectory,
                tracer: tracing.tracer,
              });
              span.setAttribute('success', result.passed);
              if (!result.passed) span.setAttribute('error.type', 'tests_failed');
              return {
                ...result,
                traceId: span.spanContext().traceId,
                modelTraceId: report.correlation.traceId,
              };
            } catch (error) {
              span.setAttributes({ success: false, 'error.type': error.code ?? 'grading_failed' });
              throw error;
            } finally {
              span.setAttribute('duration_ms', performance.now() - gradingStarted);
              span.end();
            }
          },
        );
        const projectUnchanged =
          JSON.stringify(await snapshot(fixture.workspaceRoot)) === JSON.stringify(after);
        report.grading.projectUnchanged = projectUnchanged;
        report.correctness = {
          status: report.grading.passed && projectUnchanged ? 'passed_tests' : 'failed_tests',
          rubric: task.rubric,
        };
      } catch (error) {
        report.correctness = { status: 'grader_error', failure: error.code ?? 'grading_failed' };
      }
    }
    await tracing.forceFlush();
    const spans = exporter.getFinishedSpans();
    report.telemetry = {
      ...summarizeSpans(spans),
      traceFailed,
      toolCalls: Object.fromEntries(
        ['read_file', 'list_files', 'search_text', 'write_file', 'edit_file'].map((name) => [
          name,
          spans.filter(
            (span) => span.name === 'tool.execute' && span.attributes['tool.name'] === name,
          ).length,
        ]),
      ),
      errors: spans
        .filter((span) => span.attributes.success === false)
        .map((span) => ({
          boundary: span.name,
          type: span.attributes['error.type'] ?? 'unknown',
          modelCallId: span.attributes['model_call.id'] ?? null,
          toolCallId: span.attributes['tool_call.id'] ?? null,
        })),
    };
    report.success =
      report.correctness.status === 'pending_source_review'
        ? null
        : report.execution.outcome === 'completed' && report.correctness.status === 'passed_tests';
    await writeFile(
      join(artifactDirectory, 'result.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 },
    );
    return report;
  } finally {
    clearTimeout(timer);
    await tracing.shutdown();
    await fixture.dispose();
    await rm(scratch, { recursive: true, force: true });
  }
}
