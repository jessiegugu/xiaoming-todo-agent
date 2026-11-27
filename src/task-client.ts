import { useCallback, useEffect, useRef, useState } from "react";
import type { Task } from "../shared/task-utils.ts";
export async function taskRequest(
  path = "",
  method = "GET",
  body?: unknown,
): Promise<Task[] | Task | undefined> {
  const response = await fetch(`/api/tasks${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作失败，请重试。");
  return data;
}
export function useTasks(revision: number) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const result = (await taskRequest()) as Task[];
      if (version === generation.current) {
        setTasks(result);
        setError("");
      }
    } catch (cause) {
      if (version === generation.current)
        setError(cause instanceof Error ? cause.message : "读取清单失败。");
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      generation.current++;
    };
  }, [revision, refresh]);
  async function mutate(path: string, method: string, body?: unknown, message = "已保存") {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await taskRequest(path, method, body);
      setNotice(message);
      await refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { tasks, loading, busy, error, notice, mutate, refresh };
}
