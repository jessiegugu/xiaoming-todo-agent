import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChatMessage } from "../shared/chat.ts";

const directory = await mkdtemp(join(tmpdir(), "xiaoming-verify-"));
const cwd = fileURLToPath(new URL("..", import.meta.url));
async function start() {
  const child = spawn(process.execPath, ["server/index.ts"], {
    cwd,
    env: {
      ...process.env,
      PORT: "0",
      TASKS_FILE: join(directory, "tasks.json"),
      DEEPSEEK_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("服务启动超时")), 10000);
      let output = "";
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once("exit", (code) => {
        clearTimeout(timeout);
        reject(new Error(`服务意外退出：${code}`));
      });
      child.stdout.on("data", (data) => {
        output += String(data);
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) {
          clearTimeout(timeout);
          resolve(match[0]);
        }
      });
    });
    return {
      url,
      async stop() {
        const stopped = once(child, "exit");
        child.kill();
        await stopped;
      },
    };
  } catch (error) {
    child.kill();
    throw error;
  }
}
let server: Awaited<ReturnType<typeof start>> | undefined;
try {
  server = await start();
  const messages: ChatMessage[] = [];
  for (const content of [
    "帮我记一下买牛奶",
    "再记一条取快递",
    "我有哪些任务？",
    "牛奶买好了",
    "取快递这条删掉吧",
    "再给我看看清单",
  ]) {
    messages.push({ role: "user", content });
    const response: Response = await fetch(`${server.url}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
    });
    assert.equal(response.status, 200);
    const { reply, taskRefs } = await response.json();
    messages.push({ role: "assistant", content: reply, ...(taskRefs ? { taskRefs } : {}) });
    console.log(`你：${content}\n小明：${reply}\n`);
  }
  const before = await (await fetch(`${server.url}/api/tasks`)).json();
  assert.equal(before.length, 1);
  assert.equal(before[0].title, "买牛奶");
  assert.equal(before[0].done, true);
  await server.stop();
  server = undefined;
  server = await start();
  const after = await (await fetch(`${server.url}/api/tasks`)).json();
  assert.deepEqual(after, before);
  console.log("验收通过：六轮真实 HTTP 对话 + 服务进程重启后任务保持一致。测试数据已隔离。");
} finally {
  if (server) await server.stop();
  await rm(directory, { recursive: true, force: true });
}
