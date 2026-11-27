import type { ChatMessage } from "../shared/chat.ts";
import { isDate, type Task, type TaskChanges } from "../shared/task.ts";
import {
  intentSchema,
  parseLocal,
  todayInShanghai,
  type Intent,
  type IntentParser,
} from "./intent.ts";
import { parseWithModel } from "./model.ts";
import type { TaskStore } from "./task-store.ts";
export type { ChatMessage } from "../shared/chat.ts";

const help = "我还不确定你的意思。可以说“帮我记一下洗衣服”“衣服洗好了”“看看清单”或“删除洗衣服”。";
const priorityNames = { high: "高", normal: "普通", low: "低" };
const effortNames = { small: "小", medium: "中", large: "大" };

export function taskLine(task: Task, index: number): string {
  const extra = [
    task.dueDate && `截止 ${task.dueDate}`,
    task.priority !== undefined &&
      `${typeof task.priority === "number" ? `旧优先级 ${task.priority}` : `${priorityNames[task.priority]}优先级`}`,
    task.effort && `工作量${effortNames[task.effort]}`,
  ].filter(Boolean);
  return `${index + 1}. ${task.done ? "[已完成]" : "[待办]"} ${task.title}〔${task.id.slice(0, 8)}〕${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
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
    const previous =
      messages.slice(0, -1).findLast((message) => message.role === "assistant")?.content || "";
    const id = previous.match(new RegExp(`^${index}\\. .*?〔([a-f0-9-]+)〕`, "m"))?.[1];
    return id ? tasks.filter((task) => task.id.startsWith(id)) : [];
  }
  const needle = normalize(target);
  if (!needle || /^(它|那个|这个|全部|所有)$/.test(needle)) return [];
  const id = target.replace(/^#/, "");
  const exact = tasks.filter(
    (task) =>
      task.id === id ||
      (/^[a-f0-9-]{8,36}$/.test(id) && task.id.startsWith(id)) ||
      normalize(task.title) === needle,
  );
  if (exact.length) return exact;
  return tasks.filter((task) => normalize(task.title).includes(needle));
}

function execute(intent: Intent, tasks: TaskStore, messages: ChatMessage[], today: string): string {
  if (intent.action === "clarify") return intent.message;
  if (intent.action === "list") {
    const list = tasks
      .list()
      .filter((task) =>
        intent.filter === "pending"
          ? !task.done
          : intent.filter === "done"
            ? task.done
            : intent.filter === "today"
              ? task.dueDate === today && !task.done
              : true,
      );
    if (!list.length)
      return intent.filter === "today"
        ? `今天（${today}）没有尚未完成的到期任务。`
        : "当前没有符合条件的任务。可以说“帮我记一下洗衣服”。";
    return `${intent.filter === "today" ? `今天（${today}）到期的未完成任务` : "你的任务清单"}：\n${list.map(taskLine).join("\n")}\n共 ${list.length} 条，${list.filter((task) => !task.done).length} 条待办。`;
  }
  if ("dueDate" in intent && intent.dueDate && !isDate(intent.dueDate))
    return "这个日期无效，请使用有效的 YYYY-MM-DD 日期。";
  if (intent.action === "create") {
    const existing = tasks
      .list()
      .filter((task) => normalize(task.title) === normalize(intent.title) && !task.done);
    if (existing.length)
      return `已有同名待办，没有重复添加：\n${existing.map(taskLine).join("\n")}`;
    const { action: _action, title, ...details } = intent;
    return `已添加：\n${taskLine(tasks.create(title, details), 0)}`;
  }
  const found = findTasks(intent.target, tasks.list(), messages);
  if (!found.length)
    return `没有找到“${intent.target}”对应的任务。请查看清单后提供完整标题或编号。`;
  if (found.length > 1)
    return `找到多条任务，尚未修改。请使用完整标题、编号，或说“${intent.action === "delete" ? "删除" : "完成"}第1条”：\n${found.map(taskLine).join("\n")}`;
  const task = found[0];
  if (intent.action === "delete")
    return tasks.remove(task.id) ? `已删除“${task.title}”。` : "任务已不存在，请重新查看清单。";
  const { action: _action, target: _target, ...changes } = intent;
  const same = Object.entries(changes).every(([key, value]) => task[key] === value);
  if (same)
    return `“${task.title}”已经是${intent.done === true ? "已完成" : intent.done === false ? "待办" : "所需"}状态，无需重复修改。`;
  const updated = tasks.update(task.id, changes as TaskChanges);
  return updated
    ? `已${intent.done === true ? "完成" : intent.done === false ? "恢复为待办" : "更新"}：\n${taskLine(updated, 0)}`
    : "任务已不存在，请重新查看清单。";
}

export function createAgent(
  tasks: TaskStore,
  options: { parse?: IntentParser; now?: () => Date; useModel?: boolean } = {},
) {
  return async function reply(messages: ChatMessage[]): Promise<string> {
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
    if (!validated.success)
      return "任务内容无效。标题需要 1 至 200 字，日期请使用有效的 YYYY-MM-DD 格式。";
    return execute(validated.data, tasks, messages, today);
  };
}
