import { useEffect, useState } from "react";
import type { Task } from "../shared/task.ts";

export function TaskPanel({ revision, disabled }: { revision: number; disabled: boolean }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/tasks", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("读取任务失败");
        setTasks(await response.json());
        setError("");
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "读取任务失败");
      });
    return () => controller.abort();
  }, [revision, reload]);

  async function change(task: Task, remove = false) {
    if (busy || disabled) return;
    if (remove && !window.confirm(`确认删除“${task.title}”？`)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: remove ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: remove ? undefined : JSON.stringify({ done: !task.done }),
      });
      if (!response.ok) throw new Error("更新失败，请刷新清单后重试。");
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "更新失败");
    } finally {
      setBusy(false);
    }
  }

  const visible = tasks.filter((task) =>
    filter === "pending" ? !task.done : filter === "done" ? task.done : true,
  );
  return (
    <aside className="task-panel" aria-label="任务清单">
      <div className="panel-heading">
        <div>
          <h2>我的清单</h2>
          <p>
            {tasks.filter((task) => !task.done).length} 条待办 ·{" "}
            {tasks.filter((task) => task.done).length} 条已完成
          </p>
        </div>
        <button aria-label="刷新清单" onClick={() => setReload((value) => value + 1)}>
          ↻
        </button>
      </div>
      <div className="task-filters" aria-label="任务筛选">
        {[
          ["all", "全部"],
          ["pending", "待办"],
          ["done", "已完成"],
        ].map(([value, label]) => (
          <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {label}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ul className="task-list">
        {visible.map((task) => (
          <li key={task.id} className={task.done ? "task done" : "task"}>
            <input
              aria-label={`完成状态：${task.title}`}
              type="checkbox"
              checked={task.done}
              disabled={disabled || busy}
              onChange={() => void change(task)}
            />
            <div className="task-content">
              <strong>{task.title}</strong>
              <small>
                #{task.id.slice(0, 8)}
                {task.dueDate && ` · 截止 ${task.dueDate}`}
              </small>
              <div className="badges">
                {typeof task.priority === "string" && (
                  <span className={task.priority}>
                    {{ high: "高", normal: "普通", low: "低" }[task.priority]}优先级
                  </span>
                )}
                {task.effort && (
                  <span>工作量{{ small: "小", medium: "中", large: "大" }[task.effort]}</span>
                )}
              </div>
            </div>
            <button
              className="delete-task"
              aria-label={`删除：${task.title}`}
              disabled={disabled || busy}
              onClick={() => void change(task, true)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {!visible.length && (
        <p className="empty-tasks">
          这里还没有任务。
          <br />
          对小明说“帮我记一下洗衣服”吧。
        </p>
      )}
      <p className="panel-note">任务自动保存 · 提醒仅记录待办，无推送通知</p>
    </aside>
  );
}
