import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  descendantIds,
  shiftDate,
  taskPath,
  todayInShanghai,
  type SortMode,
  type Task,
} from "../shared/task-utils.ts";
import { Calendar } from "./Calendar.tsx";
import { TaskEditor, type EditorState } from "./TaskEditor.tsx";
import { filteredIds, matchesView, movedSiblingIds, type View } from "./task-view.ts";
import type { useTasks } from "./task-client.ts";
const priorityLabels = { high: "高优先级", normal: "中优先级", low: "低优先级" };
const effortLabels = { small: "小", medium: "中", large: "大" };
const views: { key: View; label: string; icon: string; description: string }[] = [
  { key: "all", label: "所有待办", icon: "☷", description: "每一个小行动，都在让计划向前一步。" },
  { key: "today", label: "今天", icon: "◷", description: "专注今天，做好眼前的事。" },
  {
    key: "overdue",
    label: "逾期任务",
    icon: "!",
    description: "给尚未完成的事情，重新安排一个合适的时间。",
  },
  {
    key: "upcoming",
    label: "未来七天",
    icon: "▦",
    description: "提前看一眼，让接下来的日子从容一些。",
  },
  { key: "important", label: "优先处理", icon: "☆", description: "把精力留给重要的事情。" },
  { key: "done", label: "已完成", icon: "✓", description: "每一条完成的任务，都值得被看见。" },
];
export function TaskPanel({
  data,
  disabled,
  now,
  active = true,
}: {
  data: ReturnType<typeof useTasks>;
  disabled: boolean;
  now: Date;
  active?: boolean;
}) {
  const { tasks, loading, busy, error, notice, mutate, refresh } = data;
  const locked = busy || disabled;
  const today = todayInShanghai(now);
  const [view, setView] = useState<View>("all");
  const [layout, setLayout] = useState<"list" | "calendar">("list");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [sort, setSort] = useState("manual");
  const [quickTitle, setQuickTitle] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!active) return;
    function shortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
        target.isContentEditable ||
        editor
      )
        return;
      if (event.key === "/") {
        event.preventDefault();
        search.current?.focus();
      }
      if (event.key.toLowerCase() === "n" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setEditor({});
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [editor, active]);
  const pending = tasks.filter((task) => !task.done);
  const done = tasks.length - pending.length;
  const dueToday = pending.filter((task) => task.dueDate === today).length;
  const overdue = pending.filter((task) => task.dueDate && task.dueDate < today).length;
  const progress = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const visible = filteredIds(tasks, view, today, selected, query);
  const title =
    view === "date" ? `${selected} 的日程` : views.find((item) => item.key === view)!.label;
  function selectView(next: View) {
    setView(next);
    setLayout("list");
  }
  function selectDate(date: string) {
    setSelected(date);
    setView("date");
  }
  async function save(body: object, id?: string) {
    return mutate(
      id ? `/${encodeURIComponent(id)}` : "",
      id ? "PATCH" : "POST",
      body,
      id ? "任务已更新" : "任务已添加",
    );
  }
  async function reorder(fromId: string, toId: string, after = false) {
    const ids = movedSiblingIds(tasks, fromId, toId, after);
    const task = tasks.find((item) => item.id === fromId);
    if (!ids || !task || locked) return;
    if (
      await mutate(
        "/reorder",
        "POST",
        { ids, parentId: task.parentId || null },
        "新顺序已保存，刷新后仍保留",
      )
    )
      setSort("manual");
  }
  function move(task: Task, direction: -1 | 1) {
    const siblings = tasks.filter((item) => (item.parentId || null) === (task.parentId || null));
    const index = siblings.findIndex((item) => item.id === task.id);
    const target = siblings[index + direction];
    if (target) void reorder(task.id, target.id, direction === 1);
  }
  function drop(event: DragEvent, task: Task) {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData("application/x-xiaoming-task");
    const rect = event.currentTarget.getBoundingClientRect();
    if (id && !locked) void reorder(id, task.id, event.clientY > rect.top + rect.height / 2);
    setDragging(null);
    setDropTarget(null);
  }
  async function toggle(task: Task) {
    const children = tasks.filter((item) => descendantIds(tasks, task.id).has(item.id));
    if (
      !task.done &&
      children.some((item) => !item.done) &&
      !window.confirm(`完成“${task.title}”及其全部子任务？`)
    )
      return;
    await mutate(
      `/${encodeURIComponent(task.id)}`,
      "PATCH",
      { done: !task.done },
      task.done ? "已恢复为待办" : "又完成了一件事，做得不错！",
    );
  }
  async function remove(task: Task) {
    const count = descendantIds(tasks, task.id).size;
    if (!window.confirm(`确认删除“${task.title}”${count ? `及其 ${count} 条子任务` : ""}？`))
      return;
    await mutate(`/${encodeURIComponent(task.id)}`, "DELETE", undefined, "任务已删除");
  }
  function taskNode(task: Task, depth = 0): React.ReactNode {
    if (!visible.has(task.id)) return null;
    const children = tasks.filter((item) => item.parentId === task.id);
    const descendants = descendantIds(tasks, task.id);
    const completedChildren = tasks.filter((item) => descendants.has(item.id) && item.done).length;
    const open = !collapsed.has(task.id) || Boolean(query) || view !== "all";
    const contextual =
      !matchesView(task, view, today, selected) ||
      !`${task.title} ${task.notes || ""}`.toLowerCase().includes(query.toLowerCase());
    return (
      <li key={task.id} className={`task-node ${depth ? "child-node" : ""}`}>
        <div
          className={`task-card ${task.done ? "done" : ""} ${dragging === task.id ? "dragging" : ""} ${dropTarget === task.id ? "drop-target" : ""} ${contextual ? "contextual" : ""}`}
          draggable={!locked}
          onDragStart={(event) => {
            event.stopPropagation();
            if (locked) {
              event.preventDefault();
              return;
            }
            setDragging(task.id);
            event.dataTransfer.setData("application/x-xiaoming-task", task.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            setDragging(null);
            setDropTarget(null);
          }}
          onDragOver={(event) => {
            const source = tasks.find((item) => item.id === dragging);
            if (
              source &&
              source.id !== task.id &&
              (source.parentId || null) === (task.parentId || null) &&
              !locked
            ) {
              event.preventDefault();
              event.stopPropagation();
              setDropTarget(task.id);
            }
          }}
          onDragLeave={() => setDropTarget(null)}
          onDrop={(event) => drop(event, task)}
        >
          <button
            className="drag-handle"
            title="拖拽调整顺序，或用 Alt + 方向键移动"
            aria-label={`调整顺序：${task.title}`}
            disabled={locked}
            onKeyDown={(event) => {
              if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                event.preventDefault();
                move(task, event.key === "ArrowUp" ? -1 : 1);
              }
            }}
          >
            ⠿
          </button>
          <input
            className="task-checkbox"
            type="checkbox"
            checked={task.done}
            disabled={locked}
            aria-label={`完成状态：${task.title}`}
            onChange={() => void toggle(task)}
          />
          <div className="task-content">
            <div className="task-title-row">
              <button className="task-title" onClick={() => setEditor({ task })}>
                {task.title}
              </button>
              {contextual && <span className="context-label">所属任务</span>}
            </div>
            <div className="task-meta">
              {task.dueDate && (
                <span
                  className={`date-tag ${!task.done && task.dueDate < today ? "overdue-tag" : task.dueDate === today ? "today-tag" : ""}`}
                >
                  ◷{" "}
                  {task.dueDate === today
                    ? "今天"
                    : task.dueDate === shiftDate(today, 1)
                      ? "明天"
                      : task.dueDate}
                  {task.dueTime && ` ${task.dueTime}`}
                  {!task.done && task.dueDate < today ? " · 已逾期" : ""}
                </span>
              )}
              <span
                className={`priority-tag ${typeof task.priority === "string" ? task.priority : "normal"}`}
              >
                ⚑ {priorityLabels[typeof task.priority === "string" ? task.priority : "normal"]}
              </span>
              <span className="effort-tag">工作量 · {effortLabels[task.effort || "medium"]}</span>
            </div>
            {task.notes && <p className="task-note">{task.notes}</p>}
            {children.length > 0 && (
              <button
                className="subtask-progress"
                aria-expanded={open}
                aria-label={`${open ? "收起" : "展开"}${task.title}的子任务`}
                onClick={() =>
                  setCollapsed((current) => {
                    const next = new Set(current);
                    if (next.has(task.id)) next.delete(task.id);
                    else next.add(task.id);
                    return next;
                  })
                }
              >
                <span>
                  {open ? "▾" : "▸"} 子任务 {completedChildren}/{descendants.size}
                </span>
                <span className="mini-progress">
                  <i style={{ width: `${(completedChildren / descendants.size) * 100}%` }} />
                </span>
              </button>
            )}
          </div>
          <div className="task-actions">
            <button
              title="添加子任务"
              aria-label={`添加子任务：${task.title}`}
              disabled={locked}
              onClick={() => setEditor({ parentId: task.id })}
            >
              ＋
            </button>
            <button
              title="上移"
              aria-label={`上移：${task.title}`}
              disabled={locked}
              onClick={() => move(task, -1)}
            >
              ↑
            </button>
            <button
              title="下移"
              aria-label={`下移：${task.title}`}
              disabled={locked}
              onClick={() => move(task, 1)}
            >
              ↓
            </button>
            <button
              title="编辑"
              aria-label={`编辑：${task.title}`}
              disabled={locked}
              onClick={() => setEditor({ task })}
            >
              ✎
            </button>
            <button
              title="删除"
              aria-label={`删除：${task.title}`}
              disabled={locked}
              onClick={() => void remove(task)}
            >
              ×
            </button>
          </div>
        </div>
        {children.length > 0 && open && (
          <ul className="subtasks">{children.map((child) => taskNode(child, depth + 1))}</ul>
        )}
      </li>
    );
  }
  const daily = tasks
    .filter((task) => task.dueDate === selected)
    .toSorted((a, b) => (a.dueTime || "00:00").localeCompare(b.dueTime || "00:00"));
  return (
    <div className="planner">
      <nav className="planner-nav" aria-label="任务视图">
        <div className="nav-heading">我的空间</div>
        {views.map((item) => (
          <button
            key={item.key}
            className={view === item.key && layout === "list" ? "active" : ""}
            onClick={() => selectView(item.key)}
          >
            <span className="nav-icon">{item.icon}</span>
            <span>{item.label}</span>
            <small>
              {tasks.filter((task) => matchesView(task, item.key, today, selected)).length}
            </small>
          </button>
        ))}
        <div className="nav-heading second">安排日程</div>
        <button
          className={layout === "calendar" ? "active" : ""}
          onClick={() => {
            setLayout("calendar");
            setView("date");
          }}
        >
          <span className="nav-icon">▦</span>
          <span>月历与时间轴</span>
        </button>
        <div className="nav-bottom">
          <div className="save-dot" />
          <span>本机自动保存</span>
          <small>快捷键 N 新建 · / 搜索</small>
        </div>
      </nav>
      <main className="planner-main">
        <div className="planner-inner">
          <div className="page-heading">
            <div>
              <span className="eyebrow">
                {new Intl.DateTimeFormat("zh-CN", {
                  timeZone: "Asia/Shanghai",
                  month: "long",
                  day: "numeric",
                  weekday: "long",
                }).format(now)}
              </span>
              <h1>
                {layout === "calendar" ? "把时间安排好" : title}
                <span className="heading-dot">.</span>
              </h1>
              <p>
                {layout === "calendar"
                  ? "让每件事都有自己的时间，也给生活留一点空白。"
                  : view === "date"
                    ? "按日期规划，按自己的节奏完成。"
                    : views.find((item) => item.key === view)!.description}
              </p>
            </div>
            <button
              className="primary-button new-task"
              disabled={locked}
              onClick={() =>
                setEditor(
                  view === "date" ? { date: selected } : view === "today" ? { date: today } : {},
                )
              }
            >
              ＋ 新建任务
            </button>
          </div>
          <div className="overview-cards">
            <button onClick={() => selectView("today")}>
              <span>今天到期</span>
              <strong>
                {dueToday}
                <small> 项</small>
              </strong>
              <span className="stat-caption">今天值得关注的事</span>
            </button>
            <button className={overdue ? "has-overdue" : ""} onClick={() => selectView("overdue")}>
              <span>逾期未完成</span>
              <strong>
                {overdue}
                <small> 项</small>
              </strong>
              <span className="stat-caption">及时调整，轻装前进</span>
            </button>
            <button onClick={() => selectView("done")}>
              <span>清单完成度</span>
              <strong>
                {progress}
                <small>%</small>
              </strong>
              <span className="stat-progress">
                <i style={{ width: `${progress}%` }} />
              </span>
              <span className="stat-caption">
                {done} / {tasks.length} 项已完成（含子任务）
              </span>
            </button>
          </div>
          <div className="task-toolbar">
            <label className="search-box">
              <span>⌕</span>
              <input
                ref={search}
                aria-label="搜索任务和备注"
                placeholder="搜索任务或备注…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (layout === "calendar" && event.target.value) {
                    setLayout("list");
                    setView("all");
                  }
                }}
              />
              {query && (
                <button aria-label="清除搜索" onClick={() => setQuery("")}>
                  ×
                </button>
              )}
            </label>
            <div className="toolbar-actions">
              <label className="sort-control">
                <span>排序</span>
                <select
                  aria-label="任务排序"
                  value={sort}
                  disabled={locked}
                  onChange={async (event) => {
                    const mode = event.target.value;
                    if (mode === "manual") {
                      setSort(mode);
                      return;
                    }
                    if (
                      await mutate("/sort", "POST", { mode: mode as SortMode }, "排序已保存到清单")
                    )
                      setSort(mode);
                  }}
                >
                  <option value="manual">手动排序</option>
                  <option value="due">截止时间</option>
                  <option value="priority">优先级：高到低</option>
                  <option value="effort">工作量：小到大</option>
                  <option value="title">任务名称</option>
                </select>
              </label>
              <button
                className="icon-button"
                aria-label="刷新清单"
                disabled={locked}
                onClick={() => void refresh()}
              >
                ↻
              </button>
              <div className="layout-switch">
                <button
                  className={layout === "list" ? "active" : ""}
                  aria-label="列表视图"
                  onClick={() => setLayout("list")}
                >
                  ☷
                </button>
                <button
                  className={layout === "calendar" ? "active" : ""}
                  aria-label="日历视图"
                  onClick={() => {
                    setLayout("calendar");
                    setView("date");
                  }}
                >
                  ▦
                </button>
              </div>
            </div>
          </div>
          <div className="feedback" aria-live="polite">
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : (
              <p className="save-notice">
                {busy ? "正在保存…" : notice || "修改后自动保存，拖拽卡片可调整同级顺序。"}
              </p>
            )}
          </div>
          {loading ? (
            <div className="empty-state" role="status">
              正在打开你的清单…
            </div>
          ) : layout === "calendar" ? (
            <>
              <Calendar
                tasks={tasks}
                month={month}
                today={today}
                selected={selected}
                busy={locked}
                onMonth={setMonth}
                onSelect={selectDate}
                onEdit={(task) => setEditor({ task })}
                onSchedule={(id, date) => {
                  void mutate(
                    `/${encodeURIComponent(id)}`,
                    "PATCH",
                    { dueDate: date },
                    "已移动到新的日期",
                  );
                }}
              />
              <section className="agenda">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">DAY PLAN</span>
                    <h2>{selected} · 当天时间轴</h2>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={locked}
                    onClick={() => setEditor({ date: selected })}
                  >
                    ＋ 添加日程
                  </button>
                </div>
                <div className="agenda-items">
                  {daily.map((task) => (
                    <div className={`agenda-item ${task.done ? "done" : ""}`} key={task.id}>
                      <time>{task.dueTime || "全天"}</time>
                      <span className={`timeline-dot ${task.priority === "high" ? "high" : ""}`} />
                      <button onClick={() => setEditor({ task })}>
                        <strong>{taskPath(tasks, task)}</strong>
                        <small>
                          {task.done ? "已完成" : "待办"} ·{" "}
                          {
                            priorityLabels[
                              typeof task.priority === "string" ? task.priority : "normal"
                            ]
                          }{" "}
                          · 工作量{effortLabels[task.effort || "medium"]}
                        </small>
                      </button>
                      <input
                        type="checkbox"
                        checked={task.done}
                        disabled={locked}
                        aria-label={`时间轴完成状态：${task.title}`}
                        onChange={() => void toggle(task)}
                      />
                    </div>
                  ))}
                  {!daily.length && (
                    <p className="agenda-empty">
                      这一天还没有安排。可以添加任务，或把任务拖到这一天。
                    </p>
                  )}
                </div>
              </section>
              <section className="unscheduled">
                <h3>
                  尚未安排日期{" "}
                  <small>{tasks.filter((task) => !task.dueDate && !task.done).length}</small>
                </h3>
                <p className="muted">拖动到日历上的某一天，即可安排日期。</p>
                <div className="unscheduled-tasks">
                  {tasks
                    .filter((task) => !task.dueDate && !task.done)
                    .map((task) => (
                      <button
                        key={task.id}
                        draggable={!locked}
                        onDragStart={(event) => {
                          event.dataTransfer.setData("application/x-xiaoming-task", task.id);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => setEditor({ task })}
                      >
                        ⠿ {taskPath(tasks, task)}
                      </button>
                    ))}
                </div>
              </section>
            </>
          ) : (
            <>
              <form
                className="quick-add"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (!quickTitle.trim() || locked) return;
                  if (
                    await save({
                      title: quickTitle.trim(),
                      ...(view === "date"
                        ? { dueDate: selected }
                        : view === "today"
                          ? { dueDate: today }
                          : {}),
                    })
                  )
                    setQuickTitle("");
                }}
              >
                <span>＋</span>
                <input
                  aria-label="快速添加任务"
                  maxLength={200}
                  placeholder="添加一个小目标，按 Enter 保存…"
                  value={quickTitle}
                  onChange={(event) => setQuickTitle(event.target.value)}
                  disabled={locked}
                />
                <button className="secondary-button" disabled={locked || !quickTitle.trim()}>
                  添加
                </button>
              </form>
              <ul className="task-list" aria-label="任务清单">
                {tasks.filter((task) => !task.parentId).map((task) => taskNode(task))}
              </ul>
              {!visible.size && (
                <div className="empty-state">
                  <span className="empty-icon">{query ? "⌕" : "✓"}</span>
                  <h2>
                    {query
                      ? "没有找到匹配的任务"
                      : view === "done"
                        ? "每个完成，都从第一步开始"
                        : "这里暂时没有待办"}
                  </h2>
                  <p>
                    {query
                      ? "试试其他关键词，或切换到所有待办。"
                      : "对右侧的小明说一句话，或添加一个新的小目标。"}
                  </p>
                </div>
              )}
              <div className="list-footer">
                <span>⠿ 拖拽同级任务排序 · ↑ ↓ 也可调整</span>
                <span>所有更改保存在本机</span>
              </div>
            </>
          )}
        </div>
      </main>
      {editor && (
        <TaskEditor
          key={editor.task?.id || `${editor.parentId || "root"}-${editor.date || ""}`}
          state={editor}
          tasks={tasks}
          busy={locked}
          error={error}
          onClose={() => setEditor(null)}
          onSave={save}
        />
      )}
    </div>
  );
}
