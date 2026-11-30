import { TodoError } from './errors.mjs';

export function addTask(data, title) {
  if (data.nextId === Number.MAX_SAFE_INTEGER)
    throw new TodoError('ID_LIMIT', 'No more task IDs are available.');
  const task = { id: data.nextId, title, completed: false };
  return {
    data: { ...data, nextId: data.nextId + 1, tasks: [...data.tasks, task] },
    task,
  };
}

export function listTasks(data) {
  return data.tasks;
}

function findTask(data, id) {
  const task = data.tasks.find((candidate) => candidate.id === id);
  if (task === undefined) throw new TodoError('NOT_FOUND', 'Task ID was not found.');
  return task;
}

export function completeTask(data, id) {
  const task = { ...findTask(data, id), completed: true };
  return {
    data: {
      ...data,
      tasks: data.tasks.map((candidate) => (candidate.id === id ? task : candidate)),
    },
    task,
  };
}

export function deleteTask(data, id) {
  const task = findTask(data, id);
  return { data: { ...data, tasks: data.tasks.filter((candidate) => candidate.id !== id) }, task };
}
