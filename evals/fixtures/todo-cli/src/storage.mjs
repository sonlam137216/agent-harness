import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { TodoError } from './errors.mjs';

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validData(data) {
  if (data === null || typeof data !== 'object' || data.version !== 1 || !validId(data.nextId))
    return false;
  if (!Array.isArray(data.tasks)) return false;
  const ids = new Set();
  for (const task of data.tasks) {
    if (
      task === null ||
      typeof task !== 'object' ||
      !validId(task.id) ||
      ids.has(task.id) ||
      task.id >= data.nextId ||
      typeof task.title !== 'string' ||
      task.title.trim() === '' ||
      task.title !== task.title.trim() ||
      typeof task.completed !== 'boolean'
    )
      return false;
    ids.add(task.id);
  }
  return true;
}

export async function loadData(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, nextId: 1, tasks: [] };
    throw new TodoError('IO_ERROR', 'Could not read the data file.');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new TodoError('INVALID_DATA', 'Data file is not valid Todo CLI v1 data.');
  }
  if (!validData(data))
    throw new TodoError('INVALID_DATA', 'Data file is not valid Todo CLI v1 data.');
  return data;
}

export async function saveData(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch {
    await unlink(temporary).catch(() => undefined);
    throw new TodoError('IO_ERROR', 'Could not save the data file.');
  }
}
