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
import {
  planSchema,
  parseLocalPlan,
  type ActionPlan,
  type Intent,
  type IntentParser,
} from "./intent.ts";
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
interface ExecutionContext {
  taskRefs: string[];
  recentTaskId?: string;
  planRefs?: string[];
}
class CommandBlocked extends Error {
  taskRefs: string[];
  constructor(message: string, taskRefs: string[] = []) {
    super(message);
    this.taskRefs = taskRefs;
  }
}
function findTasks(
  target: string,
  tasks: Task[],
  messages: ChatMessage[],
  context: ExecutionContext,
): Task[] {
  const number = target.match(/^(?:第)?([一二三四五六七八九十\d]+)(?:个|条|项)?$/);
  if (number) {
    const index = /^\d+$/.test(number[1])
      ? Number(number[1])
      : "一二三四五六七八九十".indexOf(number[1]) + 1;
    const previous = messages.slice(0, -1).findLast((message) => message.role === "assistant");
    const id = (context.planRefs || previous?.taskRefs)?.[index - 1];
    if (id) return tasks.filter((task) => task.id === id);
    // 兼容旧版已经存在的聊天历史；新回复从不输出此编码。
    const oldId = previous?.content.match(new RegExp(`^${index}\\. .*?〔([a-f0-9-]+)〕`, "m"))?.[1];
    return oldId ? tasks.filter((task) => task.id.startsWith(oldId)) : [];
  }
  const needle = normalize(target);
  if (/^(它|这个任务|那个任务|刚才的任务|刚添加的任务|刚才那个任务)$/.test(target)) {
    const previous = messages.slice(0, -1).findLast((message) => message.role === "assistant");
    const scope = context.planRefs || previous?.taskRefs;
    const id = context.recentTaskId || (scope?.length === 1 ? scope[0] : undefined);
    return id ? tasks.filter((task) => task.id === id) : [];
  }
  if (!needle || /^(那个|这个|全部|所有)$/.test(needle)) return [];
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
  context: ExecutionContext,
): string {
  const render = (list: Task[]) => {
    const all = tasks.list();
    const ids = new Set(list.map((task) => task.id));
    const display = orderedTree(all).filter((task) => ids.has(task.id));
    context.taskRefs = display.map((task) => task.id);
    return display.map((task, i) => taskLine(task, i, all)).join("\n");
  };
  const match = (target: string): Task => {
    const found = findTasks(target, tasks.list(), messages, context);
    if (!found.length)
      throw new CommandBlocked(
        `没有找到“${target}”对应的任务。请查看清单后提供完整标题或列表序号。`,
      );
    if (found.length > 1)
      throw new CommandBlocked(
        `找到多条任务，尚未修改。请提供完整路径，或用列表序号替换原指令中的任务名称：\n${render(found)}`,
        context.taskRefs,
      );
    return found[0];
  };
  if (intent.action === "clarify") throw new CommandBlocked(intent.message);
  if (intent.action === "list") {
    let all = tasks.list();
    if (intent.parent) {
      const parent = match(intent.parent);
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
    throw new CommandBlocked("这个日期无效，请使用有效的 YYYY-MM-DD 日期。");
  if (intent.action === "sort") {
    const ordered = tasks.sort(intent.mode);
    return `已按${{ due: "截止日期", priority: "优先级（高到低）", effort: "工作量（小到大）", title: "标题" }[intent.mode]}排序并保存，界面会同步更新。\n${render(ordered)}`;
  }
  if (intent.action === "create") {
    let parentId: string | undefined;
    if (intent.parent) {
      const parent = match(intent.parent);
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
  if (intent.action === "move") {
    const siblings = tasks
      .list()
      .filter((item) => (item.parentId || null) === (task.parentId || null));
    const ids = siblings.map((item) => item.id);
    const from = ids.indexOf(task.id);
    let to = from;
    if (intent.before) {
      const before = match(intent.before);
      if ((before.parentId || null) !== (task.parentId || null))
        throw new CommandBlocked("只能在同一父任务下调整顺序。请在任务详情中更换父任务。");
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
    input.parentId = resolved.id;
  }
  if (Object.entries(input).every(([key, value]) => task[key] === value))
    return `“${task.title}”已经是${intent.done === true ? "已完成" : intent.done === false ? "待办" : "所需"}状态，无需重复修改。`;
  const updated = tasks.update(task.id, input);
  return updated
    ? `已${intent.done === true ? (descendantIds(tasks.list(), task.id).size ? "完成（包含其子任务）" : "完成") : intent.done === false ? "恢复为待办" : "更新"}：\n${render([updated])}`
    : "任务已不存在，请重新查看清单。";
}
function batchReply(
  plan: ActionPlan,
  draft: TaskStore,
  messages: ChatMessage[],
  today: string,
  context: ExecutionContext,
): string {
  const summaries: string[] = [];
  const related = new Set<string>();
  let lastContext: ExecutionContext = { taskRefs: [] };
  let previous: Intent | undefined;
  let lastListing: string[] | undefined;
  for (let i = 0; i < plan.actions.length; i++) {
    const action = plan.actions[i];
    const local: ExecutionContext = {
      taskRefs: [],
      recentTaskId: lastContext.recentTaskId,
      planRefs: lastContext.planRefs,
    };
    let answer: string;
    try {
      answer = execute(action, draft, messages, today, local);
    } catch (error) {
      if (error instanceof CommandBlocked)
        throw new CommandBlocked(`第 ${i + 1} 项操作需要澄清：${error.message}`, error.taskRefs);
      throw error;
    }
    if (action.action === "create")
      summaries.push(
        answer.startsWith("已有")
          ? `“${action.title}”已有同名待办，未重复添加。`
          : `已添加${action.parent ? "子任务" : "任务"}“${action.title}”。`,
      );
    else if (action.action === "update")
      summaries.push(`${answer.split("\n")[0].replace(/[：:]$/, "")}“${action.target}”。`);
    else summaries.push(answer.split("\n")[0]);
    for (const id of local.taskRefs) related.add(id);
    local.planRefs =
      action.action === "create"
        ? previous?.action === "create"
          ? [...(lastContext.planRefs || []), ...local.taskRefs]
          : local.taskRefs
        : action.action === "list" || action.action === "sort"
          ? local.taskRefs
          : lastContext.planRefs;
    local.recentTaskId =
      action.action === "create" && (local.planRefs?.length || 0) > 1
        ? undefined
        : local.taskRefs.length === 1
          ? local.taskRefs[0]
          : action.action === "list" || action.action === "sort" || action.action === "delete"
            ? undefined
            : lastContext.recentTaskId;
    if (action.action === "list") lastListing = local.taskRefs;
    else lastListing = undefined;
    lastContext = local;
    previous = action;
  }
  const all = draft.list();
  const ids = lastListing === undefined ? related : new Set(lastListing);
  const display = orderedTree(all).filter((task) => ids.has(task.id));
  context.taskRefs = display.map((task) => task.id);
  return `已处理 ${plan.actions.length} 项操作：\n${summaries.map((summary) => `✓ ${summary}`).join("\n")}${display.length ? `\n\n${lastListing === undefined ? "相关任务当前状态" : "查询结果"}：\n${display.map((task, index) => taskLine(task, index, all)).join("\n")}` : ""}`;
}
export function createAgent(
  tasks: TaskStore,
  options: { parse?: IntentParser; now?: () => Date; useModel?: boolean } = {},
) {
  return async function reply(
    messages: ChatMessage[],
    context: ExecutionContext = { taskRefs: [] },
  ): Promise<string> {
    const text = messages.at(-1)?.content.trim();
    if (!text) return help;
    if (text.length > 6000) return "消息过长，一次最多处理 20 项操作，任务标题最多 200 字。";
    const today = todayInShanghai(options.now?.());
    let plan = parseLocalPlan(text, today);
    if (!plan && (options.parse || (options.useModel ?? Boolean(process.env.DEEPSEEK_API_KEY)))) {
      try {
        const result = await (options.parse || parseWithModel)(text, today);
        plan = planSchema.parse("actions" in result ? result : { actions: [result] });
      } catch {
        return "暂时无法理解这句话，清单没有修改。请稍后重试，或把任务名称用引号标明。";
      }
    }
    if (!plan) return `${help} 支持一次添加多条任务，也可用“然后”或分号连接多个操作。`;
    const validated = planSchema.safeParse(plan);
    if (!validated.success)
      return "任务内容无效，本轮没有修改清单。一次最多 20 项操作；标题需要 1 至 200 字，日期和时间请使用有效格式。";
    const batch = validated.data.actions.length > 1;
    try {
      if (!batch) return execute(validated.data.actions[0], tasks, messages, today, context);
      return tasks.transaction((draft) =>
        batchReply(validated.data, draft, messages, today, context),
      );
    } catch (error) {
      if (error instanceof CommandBlocked) {
        context.taskRefs = batch ? [] : error.taskRefs;
        return `${batch ? "本轮整组操作均未保存。请澄清后重新发送整条指令。\n" : ""}${error.message}`;
      }
      if (error instanceof TaskStoreError) {
        context.taskRefs = [];
        return `${error.message}本轮没有修改清单。`;
      }
      throw error;
    }
  };
}
