import { z } from "zod";

export function isDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.valueOf()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export const taskDetailsSchema = z.object({
  dueDate: z.string().refine(isDate, "请使用有效的 YYYY-MM-DD 日期").nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  effort: z.enum(["small", "medium", "large"]).optional(),
});
export const createTaskSchema = taskDetailsSchema
  .extend({ title: z.string().trim().min(1).max(200) })
  .strict();
export const updateTaskSchema = createTaskSchema
  .partial()
  .extend({ done: z.boolean().optional() })
  .refine((changes) => Object.keys(changes).length > 0);
export const storedTaskSchema = createTaskSchema
  .extend({
    id: z.string(),
    done: z.boolean(),
    priority: z.union([z.enum(["low", "normal", "high"]), z.number()]).optional(),
  })
  .loose();
export type Task = z.infer<typeof storedTaskSchema>;
export type TaskDetails = z.infer<typeof taskDetailsSchema>;
export type TaskChanges = z.infer<typeof updateTaskSchema>;
