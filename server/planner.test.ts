import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import { createJsonTaskStore } from "./task-store.ts";
async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "planner-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filename = join(dir, "tasks.json"),
    tasks = createJsonTaskStore(filename);
  const reply = createAgent(tasks, {
    useModel: false,
    now: () => new Date("2026-11-27T08:00:00Z"),
  });
  const messages: ChatMessage[] = [];
  async function say(content: string) {
    messages.push({ role: "user", content });
    const context = { taskRefs: [] as string[] };
    const answer = await reply(messages, context);
    messages.push({ role: "assistant", content: answer, taskRefs: context.taskRefs });
    return answer;
  }
  return { filename, tasks, say, messages };
}
test("新回复不暴露编码，隐藏引用在清单变化后仍准确选择", async (t) => {
  const { tasks, say, messages } = await setup(t);
  const a = tasks.create("买牛奶"),
    b = tasks.create("取快递");
  const answer = await say("看看清单");
  assert.doesNotMatch(answer, /〔|[a-f0-9]{8}/);
  assert.deepEqual(messages.at(-1)?.taskRefs, [a.id, b.id]);
  tasks.reorder([b.id, a.id]);
  await say("完成第1条");
  assert.equal(tasks.list().find((task) => task.id === a.id)?.done, true);
  assert.equal(tasks.list().find((task) => task.id === b.id)?.done, false);
});
test("聊天创建、查询、编辑、完成和删除嵌套子任务", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加准备面试");
  await say("给准备面试添加子任务练习自我介绍");
  await say("给练习自我介绍添加子任务计时练习");
  const list = tasks.list();
  assert.equal(list[1].parentId, list[0].id);
  assert.equal(list[2].parentId, list[1].id);
  assert.match(await say("查看准备面试的子任务"), /准备面试 \/ 练习自我介绍 \/ 计时练习/);
  await say("把计时练习改名为练习两分钟");
  assert.equal(tasks.list()[2].title, "练习两分钟");
  await say("完成准备面试");
  assert.ok(tasks.list().every((task) => task.done));
  await say("把练习两分钟设为未完成");
  assert.ok(tasks.list().every((task) => !task.done));
  await say("删除准备面试");
  assert.equal(tasks.list().length, 0);
});
test("完成父任务、创建新子任务、移动子任务和循环拒绝", async (t) => {
  const { tasks, filename } = await setup(t);
  const a = tasks.create("父任务"),
    b = tasks.create("另一个父任务");
  tasks.update(a.id, { done: true });
  const child = tasks.create("步骤", { parentId: a.id });
  assert.equal(tasks.list()[0].done, false);
  const before = await readFile(filename, "utf8");
  assert.throws(() => tasks.update(a.id, { parentId: child.id }), /自己/);
  assert.equal(await readFile(filename, "utf8"), before);
  tasks.update(child.id, { parentId: b.id });
  assert.equal(tasks.list().find((task) => task.id === child.id)?.parentId, b.id);
  tasks.remove(a.id);
  assert.ok(tasks.list().some((task) => task.id === child.id));
  tasks.update(child.id, { parentId: null });
  tasks.remove(b.id);
  assert.equal(tasks.list().length, 1);
});
test("子任务不存在父项时不写文件", async (t) => {
  const { tasks } = await setup(t);
  assert.throws(() => tasks.create("步骤", { parentId: "missing" }), /父任务不存在/);
  assert.equal(tasks.list().length, 0);
});
test("不同父项允许同名子任务，同父项重复新增会提醒", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加项目甲");
  await say("添加项目乙");
  await say("给项目甲添加子任务检查");
  await say("给项目乙添加子任务检查");
  assert.equal(tasks.list().length, 4);
  assert.match(await say("给项目甲添加子任务检查"), /没有重复添加/);
  assert.equal(tasks.list().length, 4);
  assert.match(await say("完成检查"), /找到多条/);
  await say("完成项目甲 / 检查");
  assert.equal(tasks.list().filter((task) => task.done).length, 1);
});
test("聊天指定父项与转为独立任务", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加项目甲");
  await say("添加检查");
  await say("把检查设为项目甲的子任务");
  assert.equal(tasks.list()[1].parentId, tasks.list()[0].id);
  await say("把检查转为独立任务");
  assert.equal(tasks.list()[1].parentId, null);
});
test("同级拖拽排序持久化，跨父项或过期请求不能改变文件", async (t) => {
  const { tasks, filename } = await setup(t);
  const a = tasks.create("甲"),
    b = tasks.create("乙"),
    c = tasks.create("丙");
  const child = tasks.create("子任务", { parentId: a.id });
  tasks.reorder([c.id, a.id, b.id]);
  assert.deepEqual(
    createJsonTaskStore(filename)
      .list()
      .filter((task) => !task.parentId)
      .map((task) => task.title),
    ["丙", "甲", "乙"],
  );
  const before = await readFile(filename, "utf8");
  for (const ids of [
    [a.id, b.id],
    [a.id, a.id, c.id],
    [a.id, b.id, child.id],
    ["unknown", b.id, c.id],
  ])
    assert.throws(() => tasks.reorder(ids), /清单已变化/);
  assert.equal(await readFile(filename, "utf8"), before);
});
test("对父任务和子任务分别排序，保留扩展字段和关系", async (t) => {
  const { tasks, filename } = await setup(t);
  const low = tasks.create("低", { priority: "low", notes: "保留备注" }),
    high = tasks.create("高", { priority: "high" });
  tasks.create("晚步骤", { parentId: low.id, dueDate: "2026-12-01" });
  tasks.create("早步骤", { parentId: low.id, dueDate: "2026-11-28" });
  tasks.sort("priority");
  assert.deepEqual(
    tasks
      .list()
      .filter((task) => !task.parentId)
      .map((task) => task.id),
    [high.id, low.id],
  );
  tasks.sort("due");
  assert.deepEqual(
    tasks
      .list()
      .filter((task) => task.parentId === low.id)
      .map((task) => task.title),
    ["早步骤", "晚步骤"],
  );
  assert.equal(
    createJsonTaskStore(filename)
      .list()
      .find((task) => task.id === low.id)?.notes,
    "保留备注",
  );
});
test("聊天排序、置顶、下移、指定任务之前真正写入顺序", async (t) => {
  const { tasks, say } = await setup(t);
  tasks.create("甲", { priority: "low" });
  tasks.create("乙", { priority: "high" });
  tasks.create("丙", { priority: "normal" });
  assert.match(await say("按优先级排序"), /保存/);
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["乙", "丙", "甲"],
  );
  await say("把甲移到最前面");
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["甲", "乙", "丙"],
  );
  await say("把甲下移一位");
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["乙", "甲", "丙"],
  );
  await say("把丙移到乙前面");
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["丙", "乙", "甲"],
  );
});
test("中文具体时间、半点、今日查询、过期与未来七天", async (t) => {
  const { tasks, say } = await setup(t);
  await say("帮我记一下今天下午三点半开会，高优先级，工作量中");
  assert.equal(tasks.list()[0].title, "开会");
  assert.equal(tasks.list()[0].dueDate, "2026-11-27");
  assert.equal(tasks.list()[0].dueTime, "15:30");
  await say("帮我记一下明天09:30交报告");
  assert.equal(tasks.list()[1].dueTime, "09:30");
  tasks.create("逾期事项", { dueDate: "2026-11-26" });
  tasks.create("很远的事", { dueDate: "2027-01-01" });
  assert.match(await say("今天有哪些任务到期？"), /开会.*15:30/);
  assert.doesNotMatch(await say("今天有哪些任务到期？"), /交报告/);
  assert.match(await say("查看逾期任务列表"), /逾期事项/);
  assert.doesNotMatch(await say("未来七天有哪些任务？"), /很远的事|逾期事项/);
});
test("时间依赖日期，取消日期会同时移除时间", async (t) => {
  const { tasks } = await setup(t);
  assert.throws(() => tasks.create("开会", { dueTime: "15:00" }), /先选择日期/);
  const task = tasks.create("开会", { dueDate: "2026-11-28", dueTime: "15:00" });
  tasks.update(task.id, { dueDate: null });
  assert.equal(tasks.list()[0].dueTime, null);
  assert.throws(() => tasks.update(task.id, { dueTime: "25:00" }));
});
test("旧版数据的扩展字段无需迁移，排序后仍保留", async (t) => {
  const { filename, tasks } = await setup(t);
  await writeFile(
    filename,
    JSON.stringify([{ id: "a", title: "旧任务", done: false, priority: 1, custom: "keep" }]),
  );
  tasks.sort("priority");
  assert.equal(tasks.list()[0].custom, "keep");
  assert.equal(tasks.list()[0].priority, 1);
});

test("自然表达修改优先级工作量与非法时间", async (t) => {
  const { tasks, say } = await setup(t);
  await say("新增开会");
  await say("把开会的优先级改为高");
  await say("把开会的工作量设为小");
  assert.equal(tasks.list()[0].priority, "high");
  assert.equal(tasks.list()[0].effort, "small");
  assert.match(await say("帮我记一下今天09:99交报告"), /无效|有效/);
  assert.equal(tasks.list().length, 1);
});
