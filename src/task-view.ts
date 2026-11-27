import { shiftDate, type Task } from "../shared/task-utils.ts";
export type View = "all" | "today" | "overdue" | "upcoming" | "important" | "done" | "date";
export function matchesView(task: Task, view: View, today: string, selected: string): boolean {
  if (view === "done") return task.done;
  if (task.done) return false;
  if (view === "today") return task.dueDate === today;
  if (view === "overdue") return Boolean(task.dueDate && task.dueDate < today);
  if (view === "upcoming")
    return Boolean(task.dueDate && task.dueDate >= today && task.dueDate <= shiftDate(today, 6));
  if (view === "important") return task.priority === "high";
  if (view === "date") return task.dueDate === selected;
  return true;
}
export function filteredIds(
  tasks: Task[],
  view: View,
  today: string,
  selected: string,
  search: string,
): Set<string> {
  const ids = new Set<string>();
  for (const task of tasks) {
    if (
      !matchesView(task, view, today, selected) ||
      !`${task.title} ${task.notes || ""}`.toLowerCase().includes(search.trim().toLowerCase())
    )
      continue;
    ids.add(task.id);
    let parent = tasks.find((item) => item.id === task.parentId);
    while (parent && !ids.has(parent.id)) {
      ids.add(parent.id);
      parent = tasks.find((item) => item.id === parent?.parentId);
    }
  }
  return ids;
}
// 只改变同级顺序；隐藏的任务也包含在请求内，避免筛选后丢失数据。
export function movedSiblingIds(
  tasks: Task[],
  fromId: string,
  toId: string,
  after = false,
): string[] | undefined {
  const source = tasks.find((task) => task.id === fromId),
    target = tasks.find((task) => task.id === toId);
  if (
    !source ||
    !target ||
    fromId === toId ||
    (source.parentId || null) !== (target.parentId || null)
  )
    return undefined;
  const ids = tasks
    .filter((task) => (task.parentId || null) === (source.parentId || null))
    .map((task) => task.id);
  ids.splice(ids.indexOf(fromId), 1);
  ids.splice(ids.indexOf(toId) + Number(after), 0, fromId);
  return ids;
}
export function calendarDays(month: string): string[] {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => shiftDate(first, index - offset));
}
