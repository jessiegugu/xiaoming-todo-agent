import { join } from "node:path";
import { createAgent } from "./agent.ts";
import { createApp } from "./app.ts";
import { createJsonTaskStore } from "./task-store.ts";

const tasks = createJsonTaskStore(process.env.TASKS_FILE || join("data", "tasks.json"));
const app = createApp({ reply: createAgent(tasks), tasks });
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, "127.0.0.1", () => {
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  console.log(`小明智能体已启动：http://127.0.0.1:${actualPort}`);
});
