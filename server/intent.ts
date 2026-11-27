import { z } from "zod";
import {
  taskDetailsSchema,
  sortModeSchema,
  shiftDate,
  todayInShanghai,
  type TaskDetails,
} from "../shared/task.ts";
export { todayInShanghai };
const details = taskDetailsSchema.omit({ parentId: true });
export const intentSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      title: z.string().trim().min(1).max(200),
      parent: z.string().min(1).optional(),
      ...details.shape,
    })
    .strict(),
  z
    .object({
      action: z.literal("list"),
      filter: z.enum(["all", "pending", "done", "today", "overdue", "upcoming"]),
      parent: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      target: z.string().trim().min(1),
      title: z.string().trim().min(1).max(200).optional(),
      done: z.boolean().optional(),
      parent: z.string().min(1).nullable().optional(),
      ...details.shape,
    })
    .strict()
    .refine((v) => Object.keys(v).length > 2),
  z.object({ action: z.literal("delete"), target: z.string().trim().min(1) }).strict(),
  z.object({ action: z.literal("sort"), mode: sortModeSchema }).strict(),
  z
    .object({
      action: z.literal("move"),
      target: z.string().min(1),
      before: z.string().min(1).optional(),
      position: z.enum(["top", "bottom", "up", "down"]).optional(),
    })
    .strict()
    .refine((v) => Boolean(v.before) !== Boolean(v.position)),
  z.object({ action: z.literal("clarify"), message: z.string().min(1).max(400) }).strict(),
]);
export type Intent = z.infer<typeof intentSchema>;
export type IntentParser = (text: string, today: string) => Promise<Intent>;
function clean(text: string): string {
  return text.replace(/^[\s，,：:「」“”"']+|[\s，,。！？!?「」“”"'吧呀啊]+$/g, "").trim();
}
function number(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "十") return 10;
  const values = "零一二三四五六七八九";
  if (value.includes("十")) {
    const [tens, units] = value.split("十");
    return (tens ? values.indexOf(tens) : 1) * 10 + (units ? values.indexOf(units) : 0);
  }
  return value === "两" ? 2 : values.indexOf(value);
}
const timePattern =
  /(?:上午|早上|下午|晚上|中午)?(?:\d{1,2}:\d{2}|(?:\d{1,2}|[一二两三四五六七八九十]{1,3})点(?:半|(?:\d{1,2}|[一二三四五六七八九十]{1,3})分)?)/;
function extractDetails(text: string, today: string): TaskDetails {
  const result: TaskDetails = {};
  const explicit = text.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (explicit) result.dueDate = explicit;
  else if (/后天|明天|今天/.test(text))
    result.dueDate = shiftDate(today, text.includes("后天") ? 2 : text.includes("明天") ? 1 : 0);
  const time = text.match(timePattern)?.[0];
  if (time) {
    const clock = time.match(/(\d{1,2}):(\d{1,2})/);
    const words = time.match(
      /(\d{1,2}|[一二两三四五六七八九十]{1,3})点(半|(\d{1,2}|[一二三四五六七八九十]{1,3})分)?/,
    );
    let hour = clock ? Number(clock[1]) : number(words![1]);
    const minute = clock
      ? Number(clock[2])
      : words?.[2] === "半"
        ? 30
        : words?.[3]
          ? number(words[3])
          : 0;
    if (/下午|晚上|中午/.test(time) && hour < 12) hour += 12;
    if (/上午|早上/.test(time) && hour === 12) hour = 0;
    result.dueTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    result.dueDate ||= today;
  }
  if (/高优先级|优先级(?:[设改为是：:\s])*高|很重要/.test(text)) result.priority = "high";
  else if (/低优先级|优先级(?:[设改为是：:\s])*低/.test(text)) result.priority = "low";
  else if (/普通优先级|中优先级|优先级(?:[设改为是：:\s])*(?:普通|中)/.test(text))
    result.priority = "normal";
  const effort = text.match(/工作量(?:[设改为是：:\s])*([小中大])/);
  if (effort)
    result.effort = ({ 小: "small", 中: "medium", 大: "large" } as const)[
      effort[1] as "小" | "中" | "大"
    ];
  return result;
}
function createIntent(raw: string, today: string, parent?: string): Intent {
  if (/[；;\n]|，再|然后|以及/.test(raw))
    return { action: "clarify", message: "请一次创建一条任务，例如“帮我记一下买牛奶”。" };
  const details = extractDetails(raw, today);
  const title = clean(
    raw
      .replace(timePattern, "")
      .replace(
        /\d{4}-\d{2}-\d{2}|今天|明天|后天|高优先级|优先级高|很重要|低优先级|优先级低|普通优先级|中优先级|工作量[为是：:]?\s*[小中大]|[，,]\s*/g,
        "",
      )
      .replace(/(?:到期|截止)$/, ""),
  );
  return title
    ? { action: "create", title, ...(parent ? { parent: clean(parent) } : {}), ...details }
    : { action: "clarify", message: "要记什么任务？例如“帮我记一下买牛奶”。" };
}
export function parseLocal(text: string, today: string): Intent | undefined {
  const value = clean(text);
  if (/^(你好|您好|嗨|hello|hi|帮助|怎么用)$/i.test(value))
    return {
      action: "clarify",
      message:
        "你好，我是小明。可以说“帮我记一下今天下午3点开会”“给开会添加子任务准备材料”“按优先级排序”或“今天有哪些任务到期？”。提醒仅记录待办，不推送通知。",
    };
  if (/^(取消|算了|不用了)$/.test(value))
    return { action: "clarify", message: "好的，本轮没有修改任务。" };
  if (/(全部|所有|清空).*(删除|删掉)|清空|删除(全部|所有)/.test(value))
    return { action: "clarify", message: "为避免误删，请提供要删除的具体任务标题，逐条删除。" };
  if (/(不要|别|不能|没有|还没|尚未|没)(.*)(完成|做好|洗好|买好|取好|删除|删掉)/.test(value))
    return {
      action: "clarify",
      message: "收到，尚未修改清单。需要恢复为待办时，请说“把洗衣服设为未完成”。",
    };
  if (/^(?:请)?(?:把任务|将任务|任务|清单)?(?:按|按照).*(?:排序|排列)$/.test(value)) {
    const mode = /优先级|重要/.test(value)
      ? "priority"
      : /日期|截止|时间|到期/.test(value)
        ? "due"
        : /工作量/.test(value)
          ? "effort"
          : /名称|标题/.test(value)
            ? "title"
            : undefined;
    if (mode) return { action: "sort", mode };
  }
  const move = value.match(
    /^(?:把|将)?(.+?)(?:移动到|移到|排到|放到)(最前面|最前|最上面|顶部|第一位|最后面|最后|底部|末尾)$/,
  );
  if (move)
    return {
      action: "move",
      target: clean(move[1]),
      position: /最后|底部|末尾/.test(move[2]) ? "bottom" : "top",
    };
  const before = value.match(/^(?:把|将)?(.+?)(?:移动到|移到|排到|放到)(.+?)前面$/);
  if (before) return { action: "move", target: clean(before[1]), before: clean(before[2]) };
  const step = value.match(/^(?:把|将)?(.+?)(上移|下移)(?:一位|一条|一格)?$/);
  if (step)
    return { action: "move", target: clean(step[1]), position: step[2] === "上移" ? "up" : "down" };
  const child = value.match(
    /^(?:请)?(?:给|为|在)(.+?)(?:下|下面|中)?(?:添加|新增|创建)(?:一个|一条)?子任务[：:\s]*(.*)$/,
  );
  if (child) return createIntent(child[2], today, child[1]);
  const children = value.match(/^(?:查看|看看|列出)(.+?)(?:的|下面的)子任务$/);
  if (children) return { action: "list", filter: "all", parent: clean(children[1]) };
  const create = value.match(
    /^(?:请)?(?:帮我|给我)?(?:再)?(?:记一下|记一条|记下|记得|添加|新增|增加|创建|提醒我)(?:一个|一条)?(?:待办|任务)?[：:\s]*(.*)$/,
  );
  if (create) return createIntent(create[1], today);
  const restore = value.match(/^(?:把|将)?(.+?)(?:设为|改为|标记为|恢复为)(未完成|待办)$/);
  if (restore) return { action: "update", target: clean(restore[1]), done: false };
  const promote = value.match(/^(?:把|将)?(.+?)(?:设为|改为|转为)独立任务$/);
  if (promote) return { action: "update", target: clean(promote[1]), parent: null };
  const reparent = value.match(/^(?:把|将)?(.+?)(?:设为|改为|移到)(.+?)的子任务$/);
  if (reparent) return { action: "update", target: clean(reparent[1]), parent: clean(reparent[2]) };
  const attribute = value.match(
    /^(?:把|将)?(.+?)的(优先级|工作量|截止日期|截止时间|时间)(?:设为|设置为|改为|调整为)(.*)$/,
  );
  if (attribute) {
    const detailText = /优先级|工作量/.test(attribute[2])
      ? attribute[2] + attribute[3]
      : attribute[3];
    const changes = extractDetails(detailText, today);
    if (Object.keys(changes).length)
      return { action: "update", target: clean(attribute[1]), ...changes };
  }
  const metadata = value.match(/^(?:把|将)?(.+?)(?:的)?(?:设为|设置为|调整为|设置|调整|改为)(.*)$/);
  if (metadata) {
    const details = extractDetails(metadata[2], today);
    if (/取消截止|取消到期|取消日期/.test(metadata[2])) {
      details.dueDate = null;
      details.dueTime = null;
    } else if (/取消时间/.test(metadata[2])) details.dueTime = null;
    if (Object.keys(details).length)
      return { action: "update", target: clean(metadata[1].replace(/的$/, "")), ...details };
  }
  const rename = value.match(/^(?:把|将)?(.+?)(?:改名为|重命名为|改成|改为)[「“"]?(.+)$/);
  if (rename && !/^(未完成|待办|已完成)$/.test(rename[2]))
    return { action: "update", target: clean(rename[1]), title: clean(rename[2]) };
  const remove =
    value.match(/^(?:请)?(?:帮我)?(?:把|将)?(?:删除|删掉|移除)\s*(.+)$/) ??
    value.match(/^(?:把|将)?(.+?)(?:这条任务|这个任务|这条|这件事|任务)?(?:删除|删掉|移除)$/);
  if (remove) return { action: "delete", target: clean(remove[1]) };
  const complete =
    value.match(
      /^(?:把|将)?(.+?)(?:这条任务|这个任务|这条|这件事)?(?:标记为已完成|标为已完成|设为已完成|已经完成了|已经完成|已完成|完成了|做好了|做完了|买好了|洗好了|取好了|写好了|好了)$/,
    ) ?? value.match(/^(?:完成|标记完成)\s*(.+)$/);
  if (complete) return { action: "update", target: clean(complete[1]), done: true };
  if (/清单|列表|哪些|看看.*待办|查看.*(任务|待办)|^(我的)?待办$/.test(value))
    return {
      action: "list",
      filter: /今天.*(到期|截止)|今天.*任务/.test(value)
        ? "today"
        : /逾期|过期/.test(value)
          ? "overdue"
          : /未来|接下来|七天|7天/.test(value)
            ? "upcoming"
            : /未完成|没完成|待处理/.test(value)
              ? "pending"
              : /已完成/.test(value)
                ? "done"
                : "all",
    };
  return undefined;
}
