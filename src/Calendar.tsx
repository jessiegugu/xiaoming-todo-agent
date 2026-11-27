import { calendarDays } from "./task-view.ts";
import { taskPath, type Task } from "../shared/task-utils.ts";
export function Calendar({
  tasks,
  month,
  today,
  selected,
  busy,
  onMonth,
  onSelect,
  onEdit,
  onSchedule,
}: {
  tasks: Task[];
  month: string;
  today: string;
  selected: string;
  busy: boolean;
  onMonth: (month: string) => void;
  onSelect: (date: string) => void;
  onEdit: (task: Task) => void;
  onSchedule: (id: string, date: string) => void;
}) {
  function move(delta: number) {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + delta);
    onMonth(date.toISOString().slice(0, 7));
  }
  return (
    <section className="calendar-view" aria-label="任务月历">
      <div className="calendar-toolbar">
        <div>
          <h2>
            {month.slice(0, 4)} 年 {Number(month.slice(5))} 月
          </h2>
          <p className="muted">点击日期查看时间轴，也可以把任务拖到某一天来改期。</p>
        </div>
        <div className="calendar-controls">
          <button
            className="secondary-button"
            onClick={() => {
              onMonth(today.slice(0, 7));
              onSelect(today);
            }}
          >
            今天
          </button>
          <button className="icon-button" aria-label="上个月" onClick={() => move(-1)}>
            ‹
          </button>
          <button className="icon-button" aria-label="下个月" onClick={() => move(1)}>
            ›
          </button>
        </div>
      </div>
      <div className="calendar-weekdays">
        {["一", "二", "三", "四", "五", "六", "日"].map((day) => (
          <span key={day}>周{day}</span>
        ))}
      </div>
      <div className="calendar-grid">
        {calendarDays(month).map((date) => {
          const daily = tasks.filter((task) => task.dueDate === date);
          return (
            <div
              key={date}
              className={`calendar-day ${date.startsWith(month) ? "" : "outside"} ${date === selected ? "selected" : ""} ${date === today ? "is-today" : ""}`}
              onDragOver={(event) => {
                if (!busy) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const id = event.dataTransfer.getData("application/x-xiaoming-task");
                if (id && !busy && tasks.some((task) => task.id === id)) onSchedule(id, date);
              }}
            >
              <button
                className="day-label"
                aria-label={`选择 ${date}，${daily.filter((task) => !task.done).length} 条待办`}
                aria-pressed={date === selected}
                onClick={() => onSelect(date)}
              >
                <span>{Number(date.slice(-2))}</span>
                {daily.length > 0 && <small>{daily.filter((task) => !task.done).length}</small>}
              </button>
              {daily.slice(0, 3).map((task) => (
                <button
                  key={task.id}
                  draggable={!busy}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/x-xiaoming-task", task.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className={`calendar-chip ${task.done ? "done" : typeof task.priority === "string" ? task.priority : "normal"}`}
                  title={taskPath(tasks, task)}
                  onClick={() => onEdit(task)}
                >
                  {task.dueTime && <span>{task.dueTime} </span>}
                  {task.title}
                </button>
              ))}
              {daily.length > 3 && (
                <button className="more-tasks" onClick={() => onSelect(date)}>
                  还有 {daily.length - 3} 项
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
