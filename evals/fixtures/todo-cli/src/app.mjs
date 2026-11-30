import { loadData, saveData } from './storage.mjs';
import { addTask, completeTask, deleteTask, listTasks } from './tasks.mjs';

export async function runCommand(options) {
  const data = await loadData(options.dataFile);
  if (options.command === 'list') return listTasks(data);
  const result =
    options.command === 'add'
      ? addTask(data, options.title)
      : options.command === 'complete'
        ? completeTask(data, options.id)
        : deleteTask(data, options.id);
  await saveData(options.dataFile, result.data);
  return result.task;
}
