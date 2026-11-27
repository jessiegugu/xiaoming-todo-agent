import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import { createAgent } from "./agent.ts";
import { createJsonTaskStore } from "./task-store.ts";
async function setup(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "todo-semantics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json"),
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
  return { tasks, filename, say, messages, reply };
}
for (const input of [
  "添加两个任务，分别是做饭和洗菜",
  "新增2个任务：做饭、洗菜",
  "帮我添加做饭和洗菜",
  "添加任务：做饭、洗菜",
  "添加做饭，洗菜",
  "添加两个不同的任务，分别是做饭和洗菜",
  "添加做饭，然后洗菜",
])
  test(`多项新增：${input}`, async (t) => {
    const { tasks, say } = await setup(t);
    const answer = await say(input);
    assert.deepEqual(
      tasks.list().map((task) => task.title),
      ["做饭", "洗菜"],
      answer,
    );
    assert.doesNotMatch(answer, /〔|[a-f0-9]{8}/);
  });
test("一个消息内新增、修改、完成、排序、查询按顺序执行", async (t) => {
  const { tasks, say, messages } = await setup(t);
  const answer = await say(
    "添加两个任务，分别是做饭和洗菜；把做饭设为高优先级；把洗菜标记为已完成；按优先级排序；看看清单",
  );
  assert.equal(tasks.list().length, 2, answer);
  assert.equal(tasks.list()[0].title, "做饭");
  assert.equal(tasks.list()[0].priority, "high");
  assert.equal(tasks.list()[1].done, true);
  assert.equal(messages.at(-1)?.taskRefs?.length, 2);
  assert.match(answer, /已处理 6 项操作/);
});
test("多轮对话支持单项指代，批次内支持刚新增的对象和列表序号", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加做饭，然后把它设为高优先级");
  assert.equal(tasks.list()[0].priority, "high");
  await say("把它的工作量设为小");
  assert.equal(tasks.list()[0].effort, "small");
  await say("添加两个任务，分别是买米和洗菜，然后完成第2条");
  assert.equal(tasks.list().find((task) => task.title === "洗菜")?.done, true);
});
test("批次最后一步有歧义时整组不保存，不产生半执行结果", async (t) => {
  const { tasks, filename, say } = await setup(t);
  tasks.create("洗青菜");
  tasks.create("洗白菜");
  const before = await readFile(filename, "utf8");
  const answer = await say("添加做饭；完成洗");
  assert.match(answer, /整组操作均未保存/);
  assert.match(answer, /找到多条/);
  assert.equal(await readFile(filename, "utf8"), before);
});
test("不存在对象和无效属性均不能留下先前的新增", async (t) => {
  const { tasks, say } = await setup(t);
  assert.match(await say("添加做饭；删除不存在的任务"), /整组操作均未保存/);
  assert.equal(tasks.list().length, 0);
  assert.match(await say("添加做饭；添加2026-02-30洗菜"), /没有修改|无效/);
  assert.equal(tasks.list().length, 0);
});
test("清单枚举数量不一致、未明确的连接词不会被当成单个标题", async (t) => {
  const { tasks, say } = await setup(t);
  assert.match(await say("添加三个任务，分别是做饭和洗菜"), /指定了 3 条任务/);
  assert.match(await say("添加学习英语和数学"), /‘和’/);
  assert.equal(tasks.list().length, 0);
});
test("引用标题包含连接词和命令时原样保留，不触发拆分", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加任务“沟通和协调，然后总结”");
  assert.equal(tasks.list()[0].title, "沟通和协调，然后总结");
  await say("添加两个任务，分别是“读书和运动”和“先准备，再开会”");
  assert.deepEqual(
    tasks.list().map((task) => task.title),
    ["沟通和协调，然后总结", "读书和运动", "先准备，再开会"],
  );
});
test("不同任务的日期与属性独立，明确的公共属性应用到每项", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加两个任务，分别是今天做饭和明天洗菜");
  assert.deepEqual(
    tasks.list().map((task) => task.dueDate),
    ["2026-11-27", "2026-11-28"],
  );
  await say("添加两个任务，分别是买米和取快递，都设为明天到期，高优先级，工作量小");
  assert.ok(
    tasks
      .list()
      .slice(2)
      .every(
        (task) =>
          task.dueDate === "2026-11-28" && task.priority === "high" && task.effort === "small",
      ),
  );
});
test("父任务和多个子任务可在同一条消息创建", async (t) => {
  const { tasks, say } = await setup(t);
  const answer = await say("添加准备晚饭；给准备晚饭添加两个子任务，分别是洗菜和做饭");
  assert.equal(tasks.list().length, 3, answer);
  assert.ok(
    tasks
      .list()
      .slice(1)
      .every((task) => task.parentId === tasks.list()[0].id),
  );
});
test("显式连接的多个删除和完成指令可执行，批量清空仍拒绝", async (t) => {
  const { tasks, say } = await setup(t);
  tasks.create("做饭");
  tasks.create("洗菜");
  tasks.create("取快递");
  await say("完成做饭，并删除洗菜");
  assert.deepEqual(
    tasks.list().map((task) => [task.title, task.done]),
    [
      ["做饭", true],
      ["取快递", false],
    ],
  );
  assert.match(await say("添加买米；清空清单"), /整组操作均未保存/);
  assert.equal(tasks.list().length, 2);
});
test("逗号连接的多个完成状态不会混为一个标题", async (t) => {
  const { tasks, say } = await setup(t);
  tasks.create("洗菜");
  tasks.create("做饭");
  const answer = await say("洗菜洗好了，做饭做完了");
  assert.ok(
    tasks.list().every((task) => task.done),
    answer,
  );
});
test("20项操作上限，无效模型批次不写入", async (t) => {
  const { tasks, say } = await setup(t);
  assert.match(
    await say(Array.from({ length: 21 }, (_, i) => `添加事项${i}`).join("；")),
    /最多处理 20/,
  );
  assert.equal(tasks.list().length, 0);
  const reply = createAgent(tasks, {
    parse: async () => ({
      actions: [
        { action: "create", title: "做饭" },
        { action: "update", target: "不存在", done: true },
      ],
    }),
  });
  assert.match(await reply([{ role: "user", content: "请安排好今天的事情" }]), /整组操作均未保存/);
  assert.equal(tasks.list().length, 0);
});

test("同一完成或删除指令中的多个明确对象可逐项操作", async (t) => {
  const { tasks, say } = await setup(t);
  tasks.create("做饭");
  tasks.create("洗菜");
  tasks.create("取快递");
  const answer = await say("完成做饭和洗菜，然后删除洗菜和取快递");
  assert.deepEqual(
    tasks.list().map((task) => [task.title, task.done]),
    [["做饭", true]],
    answer,
  );
});
test("批量修改属性以及带连接词的完整对象名称", async (t) => {
  const { tasks, say } = await setup(t);
  tasks.create("做饭");
  tasks.create("洗菜");
  tasks.create("沟通和协调");
  await say("把做饭和洗菜都设为高优先级");
  assert.ok(
    tasks
      .list()
      .slice(0, 2)
      .every((task) => task.priority === "high"),
  );
  await say("完成任务“沟通和协调”");
  assert.equal(tasks.list()[2].done, true);
});

test("连续序号操作引用同一列表，多项后的含糊单数指代需澄清", async (t) => {
  const { tasks, say } = await setup(t);
  await say("添加两个任务，分别是做饭和洗菜");
  const answer = await say("完成第1条和第2条");
  assert.ok(
    tasks.list().every((task) => task.done),
    answer,
  );
  await say("把做饭设为高优先级");
  assert.match(
    await say("添加两个任务，分别是买米和取快递，然后把它设为高优先级"),
    /整组操作均未保存/,
  );
  assert.equal(tasks.list().length, 2);
});
