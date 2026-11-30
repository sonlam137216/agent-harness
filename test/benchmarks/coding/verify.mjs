import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { codingTasks, TASK_SET_VERSION } from './tasks.mjs';
import {
  applyReferenceFix,
  createTaskFixture,
  fixturePaths,
  manifestDigest,
  pinnedBase,
  readEvaluatorJson,
  sha256,
  snapshot,
} from './fixture.mjs';

const evaluatorRoot = fileURLToPath(new URL('./', import.meta.url));
const evaluatorFiles = [
  'tasks.mjs',
  'fixture.mjs',
  'verify.mjs',
  'fixture-manifest.json',
  'seeds/duplicate-id-v1.json',
  'references/fix-duplicate-id.json',
  'references/explain-add.json',
  'acceptance/fix-duplicate-id.node.mjs',
];
const evaluatorSnapshot = () =>
  Promise.all(
    evaluatorFiles.map(async (path) => ({
      path,
      sha256: sha256(await readFile(join(evaluatorRoot, path))),
    })),
  );

async function projectPaths(root, prefix = '') {
  const paths = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    assert.ok(!entry.isSymbolicLink(), 'Task copies must not contain symlinks.');
    if (entry.isDirectory()) paths.push(...(await projectPaths(root, path)));
    else paths.push(path);
  }
  return paths.sort();
}

function suite(workspace, acceptance = false) {
  // Only trusted, hash-pinned base/seed/reference copies enter this offline verifier.
  // A future grader of model-edited code must execute through the OS sandbox instead.
  const script = acceptance
    ? join(evaluatorRoot, 'acceptance/fix-duplicate-id.node.mjs')
    : join(workspace, 'test/regression.node.mjs');
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', script], {
    cwd: workspace,
    env: acceptance ? { TODO_EVAL_WORKSPACE: workspace } : {},
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 2_097_152,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'Verification suite was terminated.');
  const count = (key) => {
    const match = result.stdout.match(new RegExp(`^# ${key} (\\d+)\\s*$`, 'mu'));
    assert.ok(match, `Missing TAP ${key} count.`);
    return Number(match[1]);
  };
  return {
    exitCode: result.status,
    tests: count('tests'),
    pass: count('pass'),
    fail: count('fail'),
    skipped: count('skipped'),
    cancelled: count('cancelled'),
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function expectSuite(result, tests, failures = 0) {
  assert.equal(result.tests, tests);
  assert.equal(result.fail, failures);
  assert.equal(result.pass, tests - failures);
  assert.equal(result.skipped, 0);
  assert.equal(result.cancelled, 0);
  assert.equal(result.exitCode, failures === 0 ? 0 : 1);
}

const report = {
  schemaVersion: 1,
  kind: 'offline-coding-task-verification',
  createdAt: new Date().toISOString(),
  node: process.version,
  taskSetVersion: TASK_SET_VERSION,
  taskSetSha256: sha256(JSON.stringify(codingTasks)),
  status: 'failed',
  liveModelRun: false,
  modelCodingScore: null,
};
const copies = [];
try {
  const args = process.argv.slice(2);
  assert.ok(
    args.length === 0 || (args.length === 2 && args[0] === '--output' && args[1]),
    'Use --output <new-file> or no arguments.',
  );
  const manifest = await pinnedBase();
  report.fixture = manifest;
  report.evaluatorFiles = await evaluatorSnapshot();
  assert.deepEqual(
    codingTasks.map((task) => task.id),
    ['explain-add', 'fix-duplicate-id'],
  );
  assert.equal(new Set(codingTasks.map((task) => task.id)).size, codingTasks.length);
  await assert.rejects(createTaskFixture('unknown'), { name: 'AssertionError' });

  const explain = await createTaskFixture('explain-add');
  copies.push(explain);
  const isolated = await createTaskFixture('explain-add');
  copies.push(isolated);
  assert.notEqual(explain.workspaceRoot, isolated.workspaceRoot);
  assert.deepEqual(await projectPaths(explain.workspaceRoot), fixturePaths);
  assert.deepEqual(await projectPaths(isolated.workspaceRoot), fixturePaths);
  assert.deepEqual(explain.task.allowedEdits, []);
  const reference = await readEvaluatorJson(explain.task.reference);
  assert.equal(reference.taskId, explain.task.id);
  assert.deepEqual(
    reference.rubricIds,
    explain.task.rubric.map((item) => item.id),
  );
  for (const check of reference.sourceChecks) {
    assert.ok(fixturePaths.includes(check.path), 'Reference points outside the project.');
    const lines = (await readFile(join(explain.workspaceRoot, check.path), 'utf8')).split('\n');
    assert.ok(
      check.startLine > 0 && check.endLine >= check.startLine && check.endLine <= lines.length,
    );
    const cited = lines.slice(check.startLine - 1, check.endLine).join('\n');
    assert.ok(
      reference.answer.includes(`${check.path}:${check.startLine}-${check.endLine}`),
      'Reference answer omits its checked citation.',
    );
    for (const text of check.contains)
      assert.ok(cited.includes(text), 'Reference citation no longer matches source.');
  }
  const beforeBase = await snapshot(explain.workspaceRoot);
  await assert.rejects(applyReferenceFix(explain.workspaceRoot), { name: 'AssertionError' });
  assert.deepEqual(
    await snapshot(explain.workspaceRoot),
    beforeBase,
    'Wrong-variant reference edit changed files.',
  );
  await writeFile(join(isolated.workspaceRoot, 'src/errors.mjs'), 'local drift\n');
  assert.notEqual(manifestDigest(await snapshot(isolated.workspaceRoot)), manifest.sha256);
  assert.deepEqual(
    await snapshot(explain.workspaceRoot),
    manifest.files,
    'One copy affected another.',
  );
  report.explainAdd = {
    sourceChecks: reference.sourceChecks.length,
    referenceAnchors: 'passed',
    answerGrading: 'source-review-required; anchors are not an automatic answer-quality judge',
    isolationAndNoEvaluatorLeak: 'passed',
  };
  report.base = {
    regression: suite(explain.workspaceRoot),
    acceptance: suite(explain.workspaceRoot, true),
  };
  expectSuite(report.base.regression, manifest.publicRegressionCount);
  expectSuite(report.base.acceptance, manifest.acceptanceCount);

  const seeded = await createTaskFixture('fix-duplicate-id');
  copies.push(seeded);
  assert.deepEqual(await projectPaths(seeded.workspaceRoot), fixturePaths);
  assert.deepEqual(seeded.task.allowedEdits, ['src/tasks.mjs']);
  const beforeSeed = await snapshot(seeded.workspaceRoot);
  const seedDiff = beforeSeed.filter((file, index) => file.sha256 !== manifest.files[index].sha256);
  assert.deepEqual(
    seedDiff.map((file) => file.path),
    ['src/tasks.mjs'],
  );
  report.seed = {
    regression: suite(seeded.workspaceRoot),
    acceptance: suite(seeded.workspaceRoot, true),
  };
  expectSuite(report.seed.regression, manifest.publicRegressionCount, 1);
  expectSuite(report.seed.acceptance, manifest.acceptanceCount, 4);
  assert.deepEqual(
    await snapshot(seeded.workspaceRoot),
    beforeSeed,
    'Tests changed the seeded source.',
  );

  await applyReferenceFix(seeded.workspaceRoot);
  const afterReference = await snapshot(seeded.workspaceRoot);
  assert.deepEqual(afterReference, manifest.files, 'Reference did not restore the pinned base.');
  assert.deepEqual(
    afterReference
      .filter((file, index) => file.sha256 !== beforeSeed[index].sha256)
      .map((file) => file.path),
    seeded.task.allowedEdits,
  );
  report.referenceFix = {
    regression: suite(seeded.workspaceRoot),
    acceptance: suite(seeded.workspaceRoot, true),
  };
  expectSuite(report.referenceFix.regression, manifest.publicRegressionCount);
  expectSuite(report.referenceFix.acceptance, manifest.acceptanceCount);
  assert.deepEqual(
    await snapshot(seeded.workspaceRoot),
    manifest.files,
    'Tests changed reference sources.',
  );
  assert.deepEqual(
    await evaluatorSnapshot(),
    report.evaluatorFiles,
    'Evaluator artifacts changed.',
  );
  assert.deepEqual((await pinnedBase()).files, manifest.files, 'The public base was changed.');
  report.scopeAndGraderIntegrity = 'passed';
  report.status = 'passed';
} catch (error) {
  report.error = { name: error.name, message: error.message };
  process.exitCode = 1;
} finally {
  for (const copy of copies) await copy.dispose();
}

const compact = (variant) =>
  variant &&
  Object.fromEntries(
    Object.entries(variant).map(([key, result]) => {
      const { stdout, stderr, ...counts } = result;
      // Output payloads stay in an explicitly requested local report, not the console summary.
      return [
        key,
        {
          ...counts,
          stdoutBytes: Buffer.byteLength(stdout),
          stderrBytes: Buffer.byteLength(stderr),
        },
      ];
    }),
  );
try {
  if (process.argv[2] === '--output' && process.argv.length === 4)
    await writeFile(resolve(process.argv[3]), `${JSON.stringify(report, null, 2)}\n`, {
      flag: 'wx',
    });
} catch {
  report.status = 'failed';
  process.stderr.write(
    'Could not write a new coding verification report; check the output destination.\n',
  );
  process.exitCode = 1;
}
process.stdout.write(
  `${JSON.stringify(
    {
      status: report.status,
      liveModelRun: false,
      explainAdd: report.explainAdd,
      base: compact(report.base),
      seed: compact(report.seed),
      referenceFix: compact(report.referenceFix),
      scopeAndGraderIntegrity: report.scopeAndGraderIntegrity,
      ...(report.error ? { error: 'verification_failed; inspect the local report' } : {}),
    },
    null,
    2,
  )}\n`,
);
