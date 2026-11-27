import { z } from "zod";
import { taskDetailsSchema, type TaskDetails } from "../shared/task.ts";

export const intentSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      title: z.string().trim().min(1).max(200),
      ...taskDetailsSchema.shape,
    })
    .strict(),
  z
    .object({ action: z.literal("list"), filter: z.enum(["all", "pending", "done", "today"]) })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      target: z.string().trim().min(1),
      title: z.string().trim().min(1).max(200).optional(),
      done: z.boolean().optional(),
      ...taskDetailsSchema.shape,
    })
    .strict()
    .refine((v) => Object.keys(v).length > 2),
  z.object({ action: z.literal("delete"), target: z.string().trim().min(1) }).strict(),
  z.object({ action: z.literal("clarify"), message: z.string().min(1).max(400) }).strict(),
]);
export type Intent = z.infer<typeof intentSchema>;
export type IntentParser = (text: string, today: string) => Promise<Intent>;

export function todayInShanghai(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function dateFrom(text: string, today: string): string | undefined {
  const explicit = text.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (explicit) return explicit;
  const delta = text.includes("后天")
    ? 2
    : text.includes("明天")
      ? 1
      : text.includes("今天")
        ? 0
        : undefined;
  if (delta === undefined) return undefined;
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function extractDetails(text: string, today: string): TaskDetails {
  const details: TaskDetails = {};
  const dueDate = dateFrom(text, today);
  if (dueDate) details.dueDate = dueDate;
  if (/高优先级|优先级高|很重要/.test(text)) details.priority = "high";
  else if (/低优先级|优先级低/.test(text)) details.priority = "low";
  else if (/普通优先级|中优先级/.test(text)) details.priority = "normal";
  if (/工作量[为是：:]?\s*小/.test(text)) details.effort = "small";
  else if (/工作量[为是：:]?\s*中/.test(text)) details.effort = "medium";
  else if (/工作量[为是：:]?\s*大/.test(text)) details.effort = "large";
  return details;
}

function clean(text: string): string {
  return text.replace(/^[\s，,：:「」“”"']+|[\s，,。！？!?「」“”"'吧呀啊]+$/g, "").trim();
}

// 高频句式在本地处理，未知表达才交给模型；不会用猜测的任务编号直接写入存储。
export function parseLocal(text: string, today: string): Intent | undefined {
  const value = clean(text);
  if (/^(你好|您好|嗨|hello|hi|帮助|怎么用)$/i.test(value))
    return {
      action: "clarify",
      message:
        "你好，我是小明。试试“帮我记一下洗衣服”“衣服洗好了”“看看清单”或“删除洗衣服”。提醒仅表示记录待办，不会推送通知。",
    };
  if (/^(取消|算了|不用了)$/.test(value))
    return { action: "clarify", message: "好的，本轮没有修改任务。" };
  if (/(全部|所有|清空).*(删除|删掉)|清空|删除(全部|所有)/.test(value))
    return {
      action: "clarify",
      message: "为避免误删，请提供要删除的具体任务标题或编号，逐条删除。",
    };
  if (/(不要|别|不能|没有|还没|尚未|没)(.*)(完成|做好|洗好|买好|取好|删除|删掉)/.test(value))
    return {
      action: "clarify",
      message: "收到，尚未修改清单。需要恢复为待办时，请说“把洗衣服设为未完成”。",
    };
  const create = value.match(
    /^(?:请)?(?:帮我|给我)?(?:再)?(?:记一下|记一条|记下|记得|添加|新增|增加|创建|提醒我)(?:一个|一条)?(?:待办|任务)?[：:\s]*(.*)$/,
  );
  if (create) {
    const raw = create[1];
    if (/[；;\n]|，再|然后|以及/.test(raw))
      return { action: "clarify", message: "请一次创建一条任务，例如“帮我记一下买牛奶”。" };
    const details = extractDetails(raw, today);
    const title = clean(
      raw
        .replace(
          /\d{4}-\d{2}-\d{2}|今天|明天|后天|高优先级|优先级高|很重要|低优先级|优先级低|普通优先级|中优先级|工作量[为是：:]?\s*[小中大]|[，,]\s*/g,
          "",
        )
        .replace(/(?:到期|截止)$/, ""),
    );
    return title
      ? { action: "create", title, ...details }
      : { action: "clarify", message: "要记什么任务？例如“帮我记一下买牛奶”。" };
  }
  const rename = value.match(/^(?:把|将)?(.+?)(?:改名为|重命名为|改成|改为)[「“"]?(.+)$/);
  if (rename && !/^(未完成|待办|已完成)$/.test(rename[2]))
    return { action: "update", target: clean(rename[1]), title: clean(rename[2]) };
  const restore = value.match(/^(?:把|将)?(.+?)(?:设为|改为|标记为|恢复为)(未完成|待办)$/);
  if (restore) return { action: "update", target: clean(restore[1]), done: false };
  const metadata = value.match(/^(?:把|将)?(.+?)(?:的)?(?:设为|设置为|调整为|设置|调整)(.*)$/);
  if (metadata) {
    const details = extractDetails(metadata[2], today);
    if (/取消截止|取消到期/.test(metadata[2])) details.dueDate = null;
    if (Object.keys(details).length)
      return { action: "update", target: clean(metadata[1].replace(/的$/, "")), ...details };
  }
  const remove =
    value.match(/^(?:请)?(?:帮我)?(?:把|将)?(?:删除|删掉|移除)\s*(.+)$/) ??
    value.match(/^(?:把|将)?(.+?)(?:这条任务|这个任务|这条|这件事|任务)?(?:删除|删掉|移除)$/);
  if (remove) return { action: "delete", target: clean(remove[1]) };
  const complete =
    value.match(
      /^(?:把|将)?(.+?)(?:这条任务|这个任务|这条|这件事)?(?:标记为已完成|标为已完成|设为已完成|已经完成了|已经完成|已完成|完成了|做好了|做完了|买好了|洗好了|取好了|写好了|好了)$/,
    ) ?? value.match(/^(?:完成|标记完成)\s*(.+)$/);
  if (complete) return { action: "update", target: clean(complete[1]), done: true };
  if (/清单|列表|哪些|看看.*待办|查看.*(任务|待办)|^(我的)?待办$/.test(value)) {
    return {
      action: "list",
      filter: /今天.*(到期|截止)|今天.*任务/.test(value)
        ? "today"
        : /未完成|没完成|待处理/.test(value)
          ? "pending"
          : /已完成/.test(value)
            ? "done"
            : "all",
    };
  }
  return undefined;
}
