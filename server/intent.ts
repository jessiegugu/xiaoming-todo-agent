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
export const planSchema = z.object({ actions: z.array(intentSchema).min(1).max(20) }).strict();
export type ActionPlan = z.infer<typeof planSchema>;
export type IntentParser = (text: string, today: string) => Promise<Intent | ActionPlan>;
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
      /^(?:把|将)?(.+?)(?:这条任务|这个任务|这条|这件事)?(?:标记为已完成|标为已完成|设为已完成|标记为完成|标为完成|设为完成|已经完成了|已经完成|已完成|完成了|做好了|做完了|买好了|洗好了|取好了|写好了|好了)$/,
    ) ?? value.match(/^(?:请)?(?:帮我)?(?:完成|标记完成)\s*(.+)$/);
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

// 先保护引号中的原样标题，再切分指令；不会把标题中的“和”“然后”或逗号当成操作。
function protectQuotes(text: string) {
  const quoted: string[] = [];
  const masked = text.replace(
    /“([^”]*)”|「([^」]*)」|"([^"\n]*)"|'([^'\n]*)'/g,
    (_match, ...groups: unknown[]) => {
      const title = groups.slice(0, 4).find((group) => typeof group === "string") as string;
      const token = `__TITLE_${quoted.length}__`;
      quoted.push(title);
      return token;
    },
  );
  function restore<T>(value: T): T {
    if (typeof value === "string")
      return value.replace(
        /__TITLE_(\d+)__/g,
        (token, index) => quoted[Number(index)] ?? token,
      ) as T;
    if (Array.isArray(value)) return value.map(restore) as T;
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, restore(item)]),
      ) as T;
    return value;
  }
  return { masked, restore };
}
const createPrefix =
  /^(?:请)?(?:帮我|给我)?(?:再)?(?:记一下|记一条|记下|记得|添加|新增|增加|创建|提醒我)/;
function cleanClause(text: string) {
  return clean(text.replace(/^(?:(?:然后|接着|之后|最后|同时|顺便|并且|再|先)[，,\s]*)+/, ""));
}
function splitClauses(value: string): string[] {
  // 逗号也用于时间和属性，不直接全量切开；只在明确的新操作开始处切开。
  const pieces = value.split(
    /[；;。\n]+|(?:[，,]?\s*)(?:然后|接着|之后|最后|同时|顺便|并且)(?:[，,]?\s*)|(?:并|再|和)(?=(?:把|将|添加|新增|创建|删除|删掉|完成|查看|看看|按))/,
  );
  const clauses: string[] = [];
  for (const piece of pieces) {
    const parts = piece.split(
      /[，,]\s*(?=(?:再|先)?(?:请)?(?:帮我|给我)?(?:把|将|添加|新增|增加|创建|记一下|记一条|提醒我|删除|删掉|移除|完成|标记|查看|看看|列出|给|为|按|按照|今天有哪些|我有哪些|不要|别))/,
    );
    clauses.push(...parts.map(cleanClause).filter(Boolean));
  }
  return clauses;
}
function creationParts(
  clause: string,
): { body: string; count?: number; parent?: string; explicit: boolean } | undefined {
  const child = clause.match(/^(?:请)?(?:给|为|在)(.+?)(?:下|下面|中)?(?:添加|新增|创建)(.*)$/);
  let parent: string | undefined;
  let raw: string;
  if (child && /子任务/.test(child[2])) {
    parent = child[1];
    raw = child[2].replace("子任务", "任务");
  } else {
    const prefix = clause.match(createPrefix);
    if (!prefix) return undefined;
    raw = clause.slice(prefix[0].length);
  }
  const quantity = raw.match(
    /^([零一二两三四五六七八九十\d]+)(?:(?:个|条|项)(?:不同的?)?(?:待办|任务)?|(?:待办|任务))/,
  );
  const count = quantity ? number(quantity[1]) : undefined;
  if (quantity) raw = raw.slice(quantity[0].length);
  else raw = raw.replace(/^(?:一个|一条|一项)?(?:待办|任务)?/, "");
  const explicit = /分别|包括/.test(raw) || (count !== undefined && count > 1);
  raw = raw.replace(/^[，,:：\s]*(?:分别(?:是|为)?|包括)?[，,:：\s]*/, "");
  return { body: raw, count, ...(parent ? { parent: clean(parent) } : {}), explicit };
}
function enumerateCreates(
  parts: NonNullable<ReturnType<typeof creationParts>>,
  today: string,
): Intent[] {
  let body = parts.body;
  // “都/统一”明确表示公共属性，其余属性属于各自的分项。
  const common = body.match(
    /[，,]\s*(?:都(?:是|设为|设置为)?|均(?:为|设为)?|统一(?:设为|设置为)?|它们都)(.+)$/,
  );
  const commonDetails = common ? extractDetails(common[1], today) : {};
  if (common) body = body.slice(0, common.index);
  const separators = parts.explicit
    ? /[、，,]+|以及|还有|和|及/
    : /[、]+|[，,]\s*(?=(?:洗|做|买|取|写|准备|整理|打扫|交|提交|开|练习|跑步|学习|阅读))|以及|还有|和(?=(?:洗|做|买|取|写|准备|整理|打扫|交|提交|开|练习|跑步|学习|阅读))/;
  const items = body.split(separators).map(clean).filter(Boolean);
  if (
    !items.length ||
    (parts.count !== undefined && (parts.count < 1 || parts.count !== items.length))
  )
    return [
      {
        action: "clarify",
        message: `你指定了 ${parts.count ?? 0} 条任务，但我识别到 ${items.length} 个名称。请明确列出每项，例如“添加两个任务，分别是做饭和洗菜”。`,
      },
    ];
  if (items.length > 20)
    return [{ action: "clarify", message: "一次最多处理 20 项操作，请分几次发送。" }];
  return items.map((item) => {
    // 裸逗号若未被明确列表标记，不会吞并另一个指令。
    if (/(?:设为|设置为|调整为|标记为|改名为|改为)/.test(item)) {
      const operation = parseLocal(item, today);
      if (
        !parts.explicit &&
        parts.count === undefined &&
        operation &&
        operation.action !== "clarify"
      )
        return operation;
      return {
        action: "clarify",
        message: "任务名称中包含修改指令。请用分号分开新增和修改，或用引号保留整个任务标题。",
      };
    }
    if (/和/.test(item) && !parts.explicit)
      return {
        action: "clarify",
        message:
          "这里的‘和’可能连接一个完整标题，也可能是两项任务。请说‘添加两个任务，分别是…和…’，或用引号包住一个完整标题。",
      };
    const intent = createIntent(item, today, parts.parent);
    return intent.action === "create" ? { ...intent, ...commonDetails } : intent;
  });
}
function expandTargets(intent: Intent): Intent[] {
  if (intent.action !== "update" && intent.action !== "delete") return [intent];
  const parts = creationParts(`添加${intent.target.replace(/(?:都|一并)$/, "")}`)!;
  const names = parts.body
    .split(/[、，,]+|以及|还有|和/)
    .map(clean)
    .filter(Boolean);
  if (names.length === 1 && parts.count === undefined) return [intent];
  if (!names.length || (parts.count !== undefined && parts.count !== names.length))
    return [{ action: "clarify", message: "任务数量与名称不一致，请明确列出要操作的任务。" }];
  if (intent.action === "update" && intent.title && names.length > 1)
    return [{ action: "clarify", message: "请分别指定每条任务的新名称，避免把多条任务改成同名。" }];
  return names.map((target) => ({ ...intent, target }));
}
export function parseLocalPlan(text: string, today: string): ActionPlan | undefined {
  const { masked, restore } = protectQuotes(text);
  const clauses = splitClauses(masked).flatMap((clause) => {
    const pieces = clause.split(/[，,]/).map(cleanClause).filter(Boolean);
    return pieces.length > 1 &&
      pieces.every((piece) => {
        const item = parseLocal(piece, today);
        return item && item.action !== "clarify";
      })
      ? pieces
      : [clause];
  });
  if (!clauses.length) return undefined;
  const actions: Intent[] = [];
  let previousCreate: Extract<Intent, { action: "create" }> | undefined;
  for (const clause of clauses) {
    if (clauses.length > 1 && /^(你好|您好|嗨|hello|hi|谢谢)$/i.test(clause)) continue;
    const creation = creationParts(clause);
    let next: Intent[];
    if (creation) next = enumerateCreates(creation, today);
    else {
      let single = parseLocal(clause, today);
      // “添加做饭，然后洗菜”承接同一个新增意图；未知句子不会任意改成已有任务。
      if (
        !single &&
        previousCreate &&
        /^(?:洗|做|买|取|写|准备|整理|打扫|交|提交|开|练习|跑步|学习|阅读)/.test(clause)
      )
        single = createIntent(clause, today, previousCreate.parent);
      if (!single) return undefined;
      next = [single];
    }
    next = next.flatMap(expandTargets);
    actions.push(...next);
    const last = next.at(-1);
    previousCreate = last?.action === "create" ? last : undefined;
    if (actions.length > 20)
      return {
        actions: [{ action: "clarify", message: "一次最多处理 20 项操作，请分几次发送。" }],
      };
  }
  return restore({ actions });
}
