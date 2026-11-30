import { resolve } from 'node:path';
import { TodoError } from './errors.mjs';

function usage() {
  return new TodoError(
    'USAGE',
    'Expected [--data <file>] add <title> | list | complete <id> | delete <id>.',
    2,
  );
}

export function parseArguments(input, cwd) {
  const args = [...input];
  let file = 'todos.json';
  if (args[0] === '--data') {
    args.shift();
    file = args.shift();
    if (file === undefined || file.trim() === '') throw usage();
  }
  const [command, value, ...extra] = args;
  if (extra.length > 0) throw usage();
  const dataFile = resolve(cwd, file);
  if (command === 'list' && value === undefined) return { command, dataFile };
  if (command === 'add' && value !== undefined && value.trim() !== '')
    return { command, dataFile, title: value.trim() };
  if (
    (command === 'complete' || command === 'delete') &&
    value !== undefined &&
    /^[1-9]\d*$/u.test(value) &&
    Number.isSafeInteger(Number(value))
  ) {
    return { command, dataFile, id: Number(value) };
  }
  throw usage();
}
