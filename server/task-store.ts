import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import {
  compareTasks,
  createTaskSchema,
  descendantIds,
  storedTaskSchema,
  updateTaskSchema,
  type SortMode,
  type Task,
  type TaskChanges,
  type TaskDetails,
} from "../shared/task.ts";
const taskList = z.array(storedTaskSchema);
export class TaskStoreError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export interface TaskStore {
  list(): Task[];
  create(title: string, details?: TaskDetails): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  remove(id: string): boolean;
  reorder(ids: string[], parentId?: string | null): Task[];
  sort(mode: SortMode): Task[];
  transaction<T>(run: (draft: TaskStore) => T): T;
}
function validateTree(tasks: Task[]) {
  const map = new Map(tasks.map((task) => [task.id, task]));
  if (map.size !== tasks.length)
    throw new TaskStoreError("任务文件存在重复编号，请检查数据文件。", 500);
  for (const task of tasks) {
    const seen = new Set([task.id]);
    let parentId = task.parentId;
    while (parentId) {
      if (seen.has(parentId)) throw new TaskStoreError("任务不能移动到自己或自己的子任务中。");
      const parent = map.get(parentId);
      if (!parent) throw new TaskStoreError("父任务不存在，请刷新后重新选择。");
      seen.add(parentId);
      parentId = parent.parentId;
    }
    if (task.dueTime && !task.dueDate) throw new TaskStoreError("设置时间前请先选择日期。");
  }
}
function reopenParents(tasks: Task[], task: Task) {
  let parent = tasks.find((item) => item.id === task.parentId);
  while (parent) {
    parent.done = false;
    parent = tasks.find((item) => item.id === parent?.parentId);
  }
}
export function createJsonTaskStore(filename: string): TaskStore {
  return createTaskStore(
    () => (existsSync(filename) ? JSON.parse(readFileSync(filename, "utf8")) : []),
    (tasks) => {
      mkdirSync(dirname(filename), { recursive: true });
      const temporary = filename + ".tmp";
      writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
      renameSync(temporary, filename);
    },
  );
}
function createTaskStore(read: () => unknown, write: (tasks: Task[]) => void): TaskStore {
  function list(): Task[] {
    const tasks = taskList.parse(read());
    validateTree(tasks);
    return tasks;
  }
  function save(tasks: Task[]) {
    validateTree(tasks);
    write(tasks);
  }
  return {
    list,
    transaction(run) {
      let state = structuredClone(list());
      const draft = createTaskStore(
        () => structuredClone(state),
        (tasks) => {
          state = structuredClone(tasks);
        },
      );
      const result = run(draft);
      save(state);
      return result;
    },
    create(title, details = {}) {
      const task = {
        ...createTaskSchema.parse({ title, ...details }),
        id: randomUUID(),
        done: false,
      };
      const tasks = [...list(), task];
      validateTree(tasks);
      reopenParents(tasks, task);
      save(tasks);
      return task;
    },
    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;
      const input = updateTaskSchema.parse(changes);
      Object.assign(task, input);
      if (input.dueDate === null) task.dueTime = null;
      validateTree(tasks);
      if (input.done === true) {
        const children = descendantIds(tasks, id);
        for (const child of tasks) if (children.has(child.id)) child.done = true;
      }
      if (!task.done) reopenParents(tasks, task);
      save(tasks);
      return task;
    },
    remove(id) {
      const tasks = list();
      if (!tasks.some((task) => task.id === id)) return false;
      const ids = descendantIds(tasks, id);
      ids.add(id);
      save(tasks.filter((task) => !ids.has(task.id)));
      return true;
    },
    reorder(ids, parentId = null) {
      const tasks = list();
      const siblings = tasks.filter((task) => (task.parentId || null) === parentId);
      if (
        ids.length !== siblings.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !siblings.some((task) => task.id === id))
      )
        throw new TaskStoreError("清单已变化或排序包含不同父任务，请刷新后重试。", 409);
      const byId = new Map(siblings.map((task) => [task.id, task]));
      let index = 0;
      const ordered = tasks.map((task) =>
        (task.parentId || null) === parentId ? byId.get(ids[index++])! : task,
      );
      save(ordered);
      return ordered;
    },
    sort(mode) {
      const tasks = list();
      const groups = new Map<string | null, Task[]>();
      for (const task of tasks) {
        const parent = task.parentId || null;
        const group = groups.get(parent) || [];
        group.push(task);
        groups.set(parent, group);
      }
      for (const group of groups.values()) group.sort((a, b) => compareTasks(mode, a, b));
      const counters = new Map<string | null, number>();
      const ordered = tasks.map((task) => {
        const parent = task.parentId || null;
        const index = counters.get(parent) || 0;
        counters.set(parent, index + 1);
        return groups.get(parent)![index];
      });
      save(ordered);
      return ordered;
    },
  };
}
