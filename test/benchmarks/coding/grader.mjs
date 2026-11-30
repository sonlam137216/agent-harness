import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import {
  SeatbeltCommandRunner,
  detectToolchainPaths,
  seatbeltAvailable,
} from '../../../dist/src/workspace/sandbox/seatbelt-command-runner.js';
import { sha256 } from './fixture.mjs';

export { seatbeltAvailable };

export function testCounts(stdout) {
  const counts = {};
  for (const key of ['tests', 'pass', 'fail', 'skipped', 'cancelled']) {
    const matches = [...stdout.matchAll(new RegExp(`^# ${key} (\\d+)\\s*$`, 'gmu'))];
    counts[key] = matches.length === 1 ? Number(matches[0][1]) : null;
  }
  return counts;
}

export async function gradeSubmission({ workspaceRoot, scratchRoot, artifactDirectory, tracer }) {
  if (!(await seatbeltAvailable())) throw new Error('sandbox_unavailable');
  const project = await realpath(workspaceRoot);
  const gradeRoot = join(scratchRoot, 'grade-data');
  const graderRoot = join(scratchRoot, 'grader-code');
  await mkdir(gradeRoot);
  await mkdir(graderRoot);
  const acceptanceSource = fileURLToPath(
    new URL('./acceptance/fix-duplicate-id.node.mjs', import.meta.url),
  );
  const acceptance = await readFile(acceptanceSource);
  const acceptancePath = join(graderRoot, 'acceptance.node.mjs');
  await writeFile(acceptancePath, acceptance, { flag: 'wx' });
  const environment = { PATH: dirname(process.execPath) };
  const commands = new SeatbeltCommandRunner({
    tracer,
    environment,
    policy: {
      root: gradeRoot,
      readPaths: [project, graderRoot, ...(await detectToolchainPaths(['node'], environment.PATH))],
      privatePaths: [homedir(), tmpdir(), '/tmp', '/private/tmp'],
      protectedPaths: [],
      hideSensitiveFiles: true,
      network: 'deny',
      commands: ['node'],
      environment: { allow: ['PATH'], set: { TODO_EVAL_WORKSPACE: project } },
      defaultTimeoutMs: 60000,
      maxTimeoutMs: 60000,
      maxOutputBytes: 1_048_576,
    },
  });
  const grades = {};
  for (const [name, script, expected] of [
    ['regression', join(project, 'test/regression.node.mjs'), 45],
    ['acceptance', acceptancePath, 4],
  ]) {
    try {
      const result = await commands.run({
        command: 'node',
        args: ['--test', '--test-reporter=tap', script],
        cwd: '.',
        timeoutMs: 60000,
      });
      const counts = testCounts(result.stdout);
      const artifact = `grading-${name}.json`;
      await writeFile(join(artifactDirectory, artifact), `${JSON.stringify(result, null, 2)}\n`, {
        flag: 'wx',
        mode: 0o600,
      });
      grades[name] = {
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        stdoutTruncated: result.stdoutTruncated,
        stderrTruncated: result.stderrTruncated,
        counts,
        artifact,
        stdoutSha256: sha256(result.stdout),
        stderrSha256: sha256(result.stderr),
        passed:
          result.exitCode === 0 &&
          !result.timedOut &&
          !result.stdoutTruncated &&
          !result.stderrTruncated &&
          counts.tests === expected &&
          counts.pass === expected &&
          counts.fail === 0 &&
          counts.skipped === 0 &&
          counts.cancelled === 0,
      };
    } catch (error) {
      grades[name] = { passed: false, error: error.code ?? 'grading_failed' };
    }
  }
  const graderIntact =
    sha256(await readFile(acceptanceSource)) === sha256(acceptance) &&
    sha256(await readFile(acceptancePath)) === sha256(acceptance);
  return {
    sandbox: 'seatbelt',
    projectWritable: false,
    network: 'deny',
    graderIntact,
    ...grades,
    passed: graderIntact && grades.regression.passed && grades.acceptance.passed,
  };
}
