import process from 'node:process';
import { parseArguments } from '../src/arguments.mjs';
import { runCommand } from '../src/app.mjs';
import { TodoError } from '../src/errors.mjs';

try {
  const result = await runCommand(parseArguments(process.argv.slice(2), process.cwd()));
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  const failure =
    error instanceof TodoError ? error : new TodoError('IO_ERROR', 'The operation failed.');
  process.stderr.write(
    `${JSON.stringify({ error: { code: failure.code, message: failure.message } })}\n`,
  );
  process.exitCode = failure.exitCode;
}
