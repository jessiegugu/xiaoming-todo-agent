import type { ChatMessage } from "../shared/chat.ts";
import {
  descendantIds,
  orderedTree,
  isDate,
  shiftDate,
  taskPath,
  todayInShanghai,
  type Task,
  type TaskChanges,
} from "../shared/task.ts";
import { intentSchema, parseLocal, type Intent, type IntentParser } from "./intent.ts";
import { parseWithModel } from "./model.ts";
import { TaskStoreError, type TaskStore } from "./task-store.ts";
export type { ChatMessage } from "../shared/chat.ts";
const help = "我还不确定你的意思。可以说“帮我记一下洗衣服”“衣服洗好了”“看看清单”或“删除洗衣服”。";
const priorityNames = { high: "高", normal: "普通", low: "低" };
const effortNames = { small: "小", medium: "中", large: "大" };
export function taskLine(task: Task, index: number, all: Task[] = []): string {
  const extra = [
    task.dueDate && `截止 ${task.dueDate}${task.dueTime ? ` ${task.dueTime}` : ""}`,
    typeof task.priority === "string" && `${priorityNames[task.priority]}优先级`,
    task.effort && `工作量${effortNames[task.effort]}`,
  ].filter(Boolean);
  return `${index + 1}. ${task.done ? "[已完成]" : "[待办]"} ${taskPath(all, task)}${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
}
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .replace(/^(?:请|帮我|我把|把|将|我|任务)/, "")
    .replace(/(?:这条任务|这个任务|这条|这件事|任务)$/, "");
}
function findTasks(target: string, tasks: Task[], messages: ChatMessage[]): Task[] {
  const number = target.match(/^(?:第)?([一二三四五六七八九十\d]+)(?:个|条|项)?$/);
  if (number) {
    const index = /^\d+$/.test(number[1])
      ? Number(number[1])
      : "一二三四五六七八九十".indexOf(number[1]) + 1;
    const previous = messages.slice(0, -1).findLast((message) => message.role === "assistant");
    const id = previous?.taskRefs?.[index - 1];
    if (id) return tasks.filter((task) => task.id === id);
    // 兼容旧版已经存在的聊天历史；新回复从不输出此编码。
    const oldId = previous?.content.match(new RegExp(`^${index}\\. .*?〔([a-f0-9-]+)〕`, "m"))?.[1];
    return oldId ? tasks.filter((task) => task.id.startsWith(oldId)) : [];
  }
  const needle = normalize(target);
  if (!needle || /^(它|那个|这个|全部|所有)$/.test(needle)) return [];
  const id = target.replace(/^#/, "");
  const exact = tasks.filter(
    (task) =>
      task.id === id ||
      (/^[a-f0-9-]{8,36}$/.test(id) && task.id.startsWith(id)) ||
      normalize(task.title) === needle ||
      normalize(taskPath(tasks, task)) === needle,
  );
  return exact.length ? exact : tasks.filter((task) => normalize(task.title).includes(needle));
}
function execute(
  intent: Intent,
  tasks: TaskStore,
  messages: ChatMessage[],
  today: string,
  context: { taskRefs: string[] },
): string {
  const render = (list: Task[]) => {
    const all = tasks.list();
    const ids = new Set(list.map((task) => task.id));
    const display = orderedTree(all).filter((task) => ids.has(task.id));
    context.taskRefs = display.map((task) => task.id);
    return display.map((task, i) => taskLine(task, i, all)).join("\n");
  };
  const match = (target: string): Task | string => {
    const found = findTasks(target, tasks.list(), messages);
    if (!found.length) return `没有找到“${target}”对应的任务。请查看清单后提供完整标题或列表序号。`;
    if (found.length > 1)
      return `找到多条任务，尚未修改。请提供完整路径，或说“${intent.action === "delete" ? "删除" : "完成"}第1条”：\n${render(found)}`;
    return found[0];
  };
  if (intent.action === "clarify") return intent.message;
  if (intent.action === "list") {
    let all = tasks.list();
    if (intent.parent) {
      const parent = match(intent.parent);
      if (typeof parent === "string") return parent;
      const ids = descendantIds(all, parent.id);
      all = all.filter((task) => ids.has(task.id));
    }
    const list = all.filter((task) =>
      intent.filter === "pending"
        ? !task.done
        : intent.filter === "done"
          ? task.done
          : intent.filter === "today"
            ? task.dueDate === today && !task.done
            : intent.filter === "overdue"
              ? Boolean(task.dueDate && task.dueDate < today && !task.done)
              : intent.filter === "upcoming"
                ? Boolean(
                    task.dueDate &&
                    task.dueDate >= today &&
                    task.dueDate <= shiftDate(today, 6) &&
                    !task.done,
                  )
                : true,
    );
    if (!list.length)
      return intent.filter === "today"
        ? `今天（${today}）没有尚未完成的到期任务。`
        : "当前没有符合条件的任务。可以说“帮我记一下洗衣服”。";
    const labels = {
      all: "你的任务清单",
      pending: "尚未完成的任务",
      done: "已完成的任务",
      today: `今天（${today}）到期的未完成任务`,
      overdue: "逾期未完成的任务",
      upcoming: "未来七天的未完成任务",
    };
    return `${intent.parent ? `${intent.parent}的子任务` : labels[intent.filter]}：\n${render(list)}\n共 ${list.length} 条，${list.filter((task) => !task.done).length} 条待办。`;
  }
  if ("dueDate" in intent && intent.dueDate && !isDate(intent.dueDate))
    return "这个日期无效，请使用有效的 YYYY-MM-DD 日期。";
  if (intent.action === "sort") {
    const ordered = tasks.sort(intent.mode);
    return `已按${{ due: "截止日期", priority: "优先级（高到低）", effort: "工作量（小到大）", title: "标题" }[intent.mode]}排序并保存，界面会同步更新。\n${render(ordered)}`;
  }
  if (intent.action === "create") {
    let parentId: string | undefined;
    if (intent.parent) {
      const parent = match(intent.parent);
      if (typeof parent === "string") return parent;
      parentId = parent.id;
    }
    const existing = tasks
      .list()
      .filter(
        (task) =>
          normalize(task.title) === normalize(intent.title) &&
          !task.done &&
          (task.parentId || undefined) === parentId,
      );
    if (existing.length) return `已有同名待办，没有重复添加：\n${render(existing)}`;
    const { action: _action, parent: _parent, title, ...details } = intent;
    return `已添加${parentId ? "子任务" : ""}：\n${render([tasks.create(title, { ...details, ...(parentId ? { parentId } : {}) })])}`;
  }
  const task = match(intent.target);
  if (typeof task === "string") return task;
  if (intent.action === "move") {
    const siblings = tasks
      .list()
      .filter((item) => (item.parentId || null) === (task.parentId || null));
    const ids = siblings.map((item) => item.id);
    const from = ids.indexOf(task.id);
    let to = from;
    if (intent.before) {
      const before = match(intent.before);
      if (typeof before === "string") return before;
      if ((before.parentId || null) !== (task.parentId || null))
        return "只能在同一父任务下调整顺序。请在任务详情中更换父任务。";
      if (before.id === task.id) return "任务已经在这个位置，无需移动。";
      ids.splice(from, 1);
      to = ids.indexOf(before.id);
    } else {
      to =
        intent.position === "top"
          ? 0
          : intent.position === "bottom"
            ? ids.length - 1
            : intent.position === "up"
              ? Math.max(0, from - 1)
              : Math.min(ids.length - 1, from + 1);
      ids.splice(from, 1);
    }
    ids.splice(to, 0, task.id);
    const ordered = tasks.reorder(ids, task.parentId || null);
    return `已调整“${task.title}”的位置并保存。\n${render(ordered.filter((item) => (item.parentId || null) === (task.parentId || null)))}`;
  }
  if (intent.action === "delete") {
    const count = descendantIds(tasks.list(), task.id).size;
    return tasks.remove(task.id)
      ? `已删除“${task.title}”${count ? `及其 ${count} 条子任务` : ""}。`
      : "任务已不存在，请重新查看清单。";
  }
  const { action: _action, target: _target, parent, ...changes } = intent;
  const input: TaskChanges = { ...changes };
  if (parent === null) input.parentId = null;
  else if (parent) {
    const resolved = match(parent);
    if (typeof resolved === "string") return resolved;
    input.parentId = resolved.id;
  }
  if (Object.entries(input).every(([key, value]) => task[key] === value))
    return `“${task.title}”已经是${intent.done === true ? "已完成" : intent.done === false ? "待办" : "所需"}状态，无需重复修改。`;
  const updated = tasks.update(task.id, input);
  return updated
    ? `已${intent.done === true ? (descendantIds(tasks.list(), task.id).size ? "完成（包含其子任务）" : "完成") : intent.done === false ? "恢复为待办" : "更新"}：\n${render([updated])}`
    : "任务已不存在，请重新查看清单。";
}
export function createAgent(
  tasks: TaskStore,
  options: { parse?: IntentParser; now?: () => Date; useModel?: boolean } = {},
) {
  return async function reply(
    messages: ChatMessage[],
    context: { taskRefs: string[] } = { taskRefs: [] },
  ): Promise<string> {
    const text = messages.at(-1)?.content.trim();
    if (!text) return help;
    if (text.length > 1000) return "消息过长，请用简短的一句话描述一项任务（标题最多 200 字）。";
    const today = todayInShanghai(options.now?.());
    let intent = parseLocal(text, today);
    if (!intent && (options.parse || (options.useModel ?? Boolean(process.env.DEEPSEEK_API_KEY)))) {
      try {
        intent = intentSchema.parse(await (options.parse || parseWithModel)(text, today));
      } catch {
        return "暂时无法理解这句话，清单没有修改。请稍后重试，或使用“帮我记一下买牛奶”等明确句式。";
      }
    }
    if (!intent) return help;
    const validated = intentSchema.safeParse(intent);
    if (!validated.success) return "任务内容无效。标题需要 1 至 200 字，日期和时间请使用有效格式。";
    try {
      return execute(validated.data, tasks, messages, today, context);
    } catch (error) {
      if (error instanceof TaskStoreError) return `${error.message}本轮没有修改清单。`;
      throw error;
    }
  };
}
