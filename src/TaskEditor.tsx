import { useEffect, useRef, useState } from "react";
import { descendantIds, taskPath, type Task } from "../shared/task-utils.ts";
export interface EditorState {
  task?: Task;
  parentId?: string;
  date?: string;
}
export function TaskEditor({
  state,
  tasks,
  busy,
  error,
  onClose,
  onSave,
}: {
  state: EditorState;
  tasks: Task[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (body: object, id?: string) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const task = state.task;
  const [title, setTitle] = useState(task?.title || "");
  const [date, setDate] = useState(task?.dueDate || state.date || "");
  const [time, setTime] = useState(task?.dueTime || "");
  const [priority, setPriority] = useState(
    typeof task?.priority === "string" ? task.priority : "normal",
  );
  const [effort, setEffort] = useState(task?.effort || "medium");
  const [parentId, setParentId] = useState(task?.parentId || state.parentId || "");
  const [notes, setNotes] = useState(task?.notes || "");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const excluded = task ? descendantIds(tasks, task.id) : new Set<string>();
  if (task) excluded.add(task.id);
  return (
    <dialog
      ref={dialog}
      className="task-dialog"
      aria-labelledby="editor-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!title.trim() || busy) return;
          const saved = await onSave(
            {
              title: title.trim(),
              dueDate: date || null,
              dueTime: date && time ? time : null,
              priority,
              effort,
              parentId: parentId || null,
              notes,
            },
            task?.id,
          );
          if (saved) onClose();
        }}
      >
        <div className="dialog-heading">
          <div>
            <span className="eyebrow">把事情安排得井井有条</span>
            <h2 id="editor-title">
              {task ? "编辑任务" : state.parentId ? "添加子任务" : "新建任务"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭任务编辑"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <label>
          任务名称
          <input
            autoFocus
            required
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例如：准备下周的面试"
          />
        </label>
        <div className="form-grid">
          <label>
            截止日期
            <input
              type="date"
              value={date}
              min="0001-01-01"
              max="9999-12-31"
              onChange={(event) => {
                setDate(event.target.value);
                if (!event.target.value) setTime("");
              }}
            />
          </label>
          <label>
            具体时间
            <input
              type="time"
              value={time}
              disabled={!date}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
          <label>
            优先级
            <select
              value={priority}
              onChange={(event) => setPriority(event.target.value as typeof priority)}
            >
              <option value="high">高 · 优先处理</option>
              <option value="normal">中 · 正常安排</option>
              <option value="low">低 · 可以稍后</option>
            </select>
          </label>
          <label>
            工作量
            <select
              value={effort}
              onChange={(event) => setEffort(event.target.value as typeof effort)}
            >
              <option value="small">小</option>
              <option value="medium">中</option>
              <option value="large">大</option>
            </select>
          </label>
        </div>
        <label>
          所属任务
          <select value={parentId} onChange={(event) => setParentId(event.target.value)}>
            <option value="">独立任务</option>
            {tasks
              .filter((item) => !excluded.has(item.id))
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {taskPath(tasks, item)}
                </option>
              ))}
          </select>
        </label>
        <label>
          备注
          <textarea
            rows={3}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="补充链接、准备材料或下一步行动…"
          />
        </label>
        <p className="muted">
          设置日期和时间后可在日历、当天时间轴中查看。提醒仅记录日程，不发送系统通知。
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="primary-button" disabled={busy || !title.trim()}>
            {busy ? "保存中…" : "保存任务"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
