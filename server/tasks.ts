import { z } from "zod";
import { Router } from "express";
import { createTaskSchema, updateTaskSchema, sortModeSchema } from "../shared/task.ts";
import type { TaskStore } from "./task-store.ts";

const taskNotFound = { error: "找不到这条任务。" };

export function taskRouter(tasks: TaskStore) {
  const router = Router();

  router.get("/", (_req, res) => {
    res.json(tasks.list());
  });

  router.post("/reorder", (req, res) => {
    const input = z
      .strictObject({ ids: z.array(z.string().min(1)), parentId: z.string().nullable().optional() })
      .safeParse(req.body);
    if (!input.success)
      return res.status(400).json({ error: "请提供同一父任务下完整且不重复的任务编号列表。" });
    res.json(tasks.reorder(input.data.ids, input.data.parentId));
  });
  router.post("/sort", (req, res) => {
    const input = z.strictObject({ mode: sortModeSchema }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "排序方式无效。" });
    res.json(tasks.sort(input.data.mode));
  });

  router.post("/", (req, res) => {
    const input = createTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res
        .status(400)
        .json({ error: "请提供 1 至 200 个字符的标题、有效日期、优先级或工作量。" });
    }
    const { title, ...details } = input.data;
    res.status(201).json(tasks.create(title, details));
  });

  router.patch("/:id", (req, res) => {
    const input = updateTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供有效的任务字段。" });
    }

    const updated = tasks.update(req.params.id, input.data);
    if (!updated) return res.status(404).json(taskNotFound);
    res.json(updated);
  });

  router.delete("/:id", (req, res) => {
    if (!tasks.remove(req.params.id)) return res.status(404).json(taskNotFound);
    res.sendStatus(204);
  });

  return router;
}
