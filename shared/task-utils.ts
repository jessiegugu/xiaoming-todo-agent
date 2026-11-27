import type { Task, SortMode } from "./task.ts";
export type { Task, SortMode } from "./task.ts";
export function todayInShanghai(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function descendantIds(tasks: Task[], id: string): Set<string> {
  const result = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const parent = queue.pop();
    for (const task of tasks)
      if (task.parentId === parent && !result.has(task.id) && task.id !== id) {
        result.add(task.id);
        queue.push(task.id);
      }
  }
  return result;
}
export function taskPath(tasks: Task[], task: Task): string {
  const titles = [task.title];
  const seen = new Set([task.id]);
  let parent = tasks.find((item) => item.id === task.parentId);
  while (parent && !seen.has(parent.id)) {
    titles.unshift(parent.title);
    seen.add(parent.id);
    parent = tasks.find((item) => item.id === parent?.parentId);
  }
  return titles.join(" / ");
}
export function compareTasks(mode: SortMode, a: Task, b: Task): number {
  if (mode === "title") return a.title.localeCompare(b.title, "zh-CN");
  if (mode === "due")
    return `${a.dueDate || "9999-99-99"}T${a.dueTime || "23:59"}`.localeCompare(
      `${b.dueDate || "9999-99-99"}T${b.dueTime || "23:59"}`,
    );
  if (mode === "priority") {
    const score = (task: Task) => (task.priority === "high" ? 0 : task.priority === "low" ? 2 : 1);
    return score(a) - score(b);
  }
  const score = (task: Task) => (task.effort === "small" ? 0 : task.effort === "large" ? 2 : 1);
  return score(a) - score(b);
}

export function orderedTree(tasks: Task[]): Task[] {
  const groups = new Map<string | null, Task[]>();
  for (const task of tasks) {
    const key = task.parentId || null;
    const group = groups.get(key) || [];
    group.push(task);
    groups.set(key, group);
  }
  const result: Task[] = [];
  function visit(parent: string | null) {
    for (const task of groups.get(parent) || []) {
      result.push(task);
      visit(task.id);
    }
  }
  visit(null);
  return result;
}
