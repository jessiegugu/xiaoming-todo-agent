import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { Window as HappyWindow } from "happy-dom";
import { createApp } from "../server/app.ts";
import { createAgent } from "../server/agent.ts";
import { createJsonTaskStore } from "../server/task-store.ts";
import { todayInShanghai } from "../shared/task-utils.ts";
import { calendarDays, filteredIds, movedSiblingIds } from "./task-view.ts";
const dom = new HappyWindow({ url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  HTMLInputElement: dom.HTMLInputElement,
  HTMLTextAreaElement: dom.HTMLTextAreaElement,
  Event: dom.Event,
  MouseEvent: dom.MouseEvent,
  KeyboardEvent: dom.KeyboardEvent,
  requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 0),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const browserWindow = dom as unknown as Window & typeof globalThis;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: App } = await import("./App.tsx");
const nativeFetch = globalThis.fetch;
browserWindow.confirm = () => true;
function drag(type: string, dataTransfer: DataTransfer, clientY = 0): Event {
  const event = new browserWindow.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    clientY: { value: clientY },
  });
  return event;
}
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}
async function eventually(check: () => boolean) {
  for (let index = 0; index < 150; index++) {
    await flush();
    if (check()) return;
  }
  assert.fail("UI 状态未在预期时间内更新");
}
async function fixture(
  t: TestContext,
  seed: (tasks: ReturnType<typeof createJsonTaskStore>) => void = () => {},
  mode: "chat" | "tasks" = "tasks",
) {
  const directory = await mkdtemp(join(tmpdir(), "planner-ui-"));
  const tasks = createJsonTaskStore(join(directory, "tasks.json"));
  seed(tasks);
  const server = createApp({ tasks, reply: createAgent(tasks, { useModel: false }) }).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = (input, init) =>
    nativeFetch(typeof input === "string" && input.startsWith("/") ? url + input : input, init);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    globalThis.fetch = nativeFetch;
    await server[Symbol.asyncDispose]();
    await rm(directory, { recursive: true, force: true });
  });
  await act(async () => {
    root.render(<App />);
  });
  await eventually(() => !container.textContent?.includes("正在打开你的清单"));
  const button = (label: string) => {
    const found = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(found, `找不到按钮 ${label}`);
    return found;
  };
  async function click(element: Element) {
    await act(async () => {
      element.dispatchEvent(new browserWindow.MouseEvent("click", { bubbles: true }));
    });
    await flush();
  }
  async function fill(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
    await act(async () => {
      const prototype =
        element.tagName === "TEXTAREA"
          ? dom.HTMLTextAreaElement.prototype
          : dom.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
      element.dispatchEvent(new browserWindow.Event("input", { bubbles: true }));
    });
  }
  if (mode === "tasks") {
    const tab = [...container.querySelectorAll(".page-tabs button")].find(
      (item) => item.textContent === "任务工作台",
    );
    assert.ok(tab);
    await click(tab);
  }
  return { container, tasks, button, click, fill };
}
test("前端不展示任务编码，完成按钮更新真实存储", async (t) => {
  const { container, tasks, click } = await fixture(t, (store) => store.create("买牛奶"));
  assert.ok(container.textContent?.includes("买牛奶"));
  assert.ok(!container.textContent?.includes(tasks.list()[0].id.slice(0, 8)));
  const checkbox = container.querySelector('input[aria-label="完成状态：买牛奶"]')!;
  await click(checkbox);
  await eventually(() => tasks.list()[0].done);
});
test("前端上移按钮实际保存任务顺序", async (t) => {
  const { container, tasks, button, click } = await fixture(t, (store) => {
    store.create("甲");
    store.create("乙");
  });
  await click(button("上移：乙"));
  await eventually(() => tasks.list()[0].title === "乙");
  await eventually(() => container.querySelector(".task-title")?.textContent === "乙");
});
test("拖拽卡片发送完整排序并更新 DOM", async (t) => {
  const { container, tasks, button } = await fixture(t, (store) => {
    store.create("甲");
    store.create("乙");
    store.create("丙");
  });
  const source = button("编辑：丙").closest(".task-card")!,
    target = button("编辑：甲").closest(".task-card")!;
  const dataTransfer = new dom.DataTransfer() as unknown as DataTransfer;
  await act(async () => {
    source.dispatchEvent(drag("dragstart", dataTransfer));
  });
  await act(async () => {
    target.dispatchEvent(drag("dragover", dataTransfer));
    target.dispatchEvent(drag("drop", dataTransfer, -1));
  });
  await eventually(() => tasks.list()[0].title === "丙");
  await eventually(() => container.querySelector(".task-title")?.textContent === "丙");
});
test("任务编辑保存日期、时间、优先级、工作量和备注", async (t) => {
  const { container, tasks, button, click, fill } = await fixture(t, (store) =>
    store.create("开会"),
  );
  await click(button("编辑：开会"));
  assert.ok(container.querySelector("dialog[open]"));
  const dialog = container.querySelector("dialog")!;
  await fill(dialog.querySelector('input[type="date"]')!, "2026-12-01");
  await fill(dialog.querySelector('input[type="time"]')!, "15:30");
  const selects = dialog.querySelectorAll("select");
  await act(async () => {
    selects[0].value = "high";
    selects[0].dispatchEvent(new browserWindow.Event("change", { bubbles: true }));
    selects[1].value = "large";
    selects[1].dispatchEvent(new browserWindow.Event("change", { bubbles: true }));
  });
  await fill(dialog.querySelector("textarea")!, "带上材料");
  await act(async () => {
    dialog
      .querySelector("form")!
      .dispatchEvent(new browserWindow.Event("submit", { bubbles: true, cancelable: true }));
  });
  await eventually(() => tasks.list()[0].dueTime === "15:30");
  assert.equal(tasks.list()[0].priority, "high");
  assert.equal(tasks.list()[0].effort, "large");
  assert.equal(tasks.list()[0].notes, "带上材料");
});
test("从父任务添加子任务、显示进度，并可单独完成", async (t) => {
  const { container, tasks, button, click, fill } = await fixture(t, (store) =>
    store.create("准备面试"),
  );
  await click(button("添加子任务：准备面试"));
  const dialog = container.querySelector("dialog")!;
  await fill(dialog.querySelector('input[maxlength="200"]')!, "准备简历");
  await act(async () => {
    dialog
      .querySelector("form")!
      .dispatchEvent(new browserWindow.Event("submit", { bubbles: true, cancelable: true }));
  });
  await eventually(() => tasks.list().length === 2);
  await eventually(() =>
    Boolean(container.querySelector('input[aria-label="完成状态：准备简历"]')),
  );
  assert.equal(tasks.list()[1].parentId, tasks.list()[0].id);
  assert.ok(container.textContent?.includes("子任务 0/1"));
  await click(container.querySelector('input[aria-label="完成状态：准备简历"]')!);
  await eventually(() => tasks.list()[1].done);
});
test("日历选择日期与拖拽改期写入服务端", async (t) => {
  const { container, tasks, button, click } = await fixture(t, (store) =>
    store.create("未安排任务"),
  );
  await click(button("日历视图"));
  const date = todayInShanghai();
  const label = container.querySelector<HTMLButtonElement>(
    `.day-label[aria-label^="选择 ${date}"]`,
  )!;
  assert.ok(label);
  const source = container.querySelector(".unscheduled-tasks button")!;
  const dataTransfer = new dom.DataTransfer() as unknown as DataTransfer;
  await act(async () => {
    source.dispatchEvent(drag("dragstart", dataTransfer));
    label.parentElement!.dispatchEvent(drag("drop", dataTransfer));
  });
  await eventually(() => tasks.list()[0].dueDate === date);
  await eventually(() => Boolean(container.querySelector(".calendar-chip")));
  await click(label);
  await eventually(
    () => container.querySelector(".agenda")?.textContent?.includes("未安排任务") === true,
  );
});
test("聊天响应后任务面板会刷新，文本无编码且引用隐藏保存", async (t) => {
  const { container, tasks, button, click, fill } = await fixture(t);
  const input = container.querySelector('textarea[aria-label="消息"]') as HTMLTextAreaElement;
  await fill(input, "帮我记一下买牛奶");
  await click(button("发送消息"));
  await eventually(() => tasks.list().length === 1);
  await eventually(() => Boolean(container.querySelector(".task-title")));
  assert.ok(
    !container.querySelector(".thread")?.textContent?.includes(tasks.list()[0].id.slice(0, 8)),
  );
  await fill(input, "完成第1条");
  await click(button("发送消息"));
  await eventually(() => tasks.list()[0].done);
});
test("筛选保留父任务上下文、排序算法保留隐藏项、月历有连续42天", () => {
  const tasks = [
    { id: "a", title: "项目", done: false },
    { id: "b", title: "今天步骤", done: false, parentId: "a", dueDate: "2026-11-27" },
    { id: "c", title: "其他", done: true },
    { id: "d", title: "最后", done: false },
  ];
  assert.deepEqual([...filteredIds(tasks, "today", "2026-11-27", "2026-11-27", "步骤")].sort(), [
    "a",
    "b",
  ]);
  assert.deepEqual(movedSiblingIds(tasks, "d", "a"), ["d", "a", "c"]);
  assert.equal(movedSiblingIds(tasks, "b", "a"), undefined);
  const days = calendarDays("2026-11");
  assert.equal(days.length, 42);
  assert.equal(days[0], "2026-10-26");
  assert.equal(days[41], "2026-12-06");
});

test("默认全屏对话，批量新增后可切换到任务工作台并保留对话草稿", async (t) => {
  const { container, tasks, button, click, fill } = await fixture(t, () => {}, "chat");
  const workspace = container.querySelector<HTMLElement>(".workspace")!;
  assert.equal(workspace.dataset.page, "chat");
  const input = container.querySelector('textarea[aria-label="消息"]') as HTMLTextAreaElement;
  await fill(input, "添加两个任务，分别是做饭和洗菜");
  await click(button("发送消息"));
  await eventually(() => tasks.list().length === 2);
  await eventually(
    () => container.querySelector(".thread")?.textContent?.includes("已处理 2 项操作") === true,
  );
  await fill(input, "接下来我还想安排明天的事情");
  const tabs = [...container.querySelectorAll(".page-tabs button")];
  await click(tabs[1]);
  assert.equal(workspace.dataset.page, "tasks");
  assert.equal(tabs[1].getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    [...container.querySelectorAll(".task-title")].map((item) => item.textContent),
    ["做饭", "洗菜"],
  );
  await click(tabs[0]);
  assert.equal(workspace.dataset.page, "chat");
  assert.equal(input.value, "接下来我还想安排明天的事情");
  assert.ok(
    container.querySelector(".thread")?.textContent?.includes("添加两个任务，分别是做饭和洗菜"),
  );
});
test("全屏对话时不会触发隐藏工作台的新建快捷键", async (t) => {
  const { container, click } = await fixture(t, () => {}, "chat");
  await act(async () => {
    document.body.dispatchEvent(
      new browserWindow.KeyboardEvent("keydown", { key: "n", bubbles: true }),
    );
  });
  assert.equal(container.querySelector("dialog[open]"), null);
  await click(container.querySelectorAll(".page-tabs button")[1]);
  await act(async () => {
    document.body.dispatchEvent(
      new browserWindow.KeyboardEvent("keydown", { key: "n", bubbles: true }),
    );
  });
  assert.ok(container.querySelector("dialog[open]"));
});
