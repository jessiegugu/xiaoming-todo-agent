import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import { requestReply } from "./chat-client.ts";
import { ChatHistory } from "./ChatHistory.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { useTasks } from "./task-client.ts";

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  // 中文输入法会用 Enter 确认选词，部分浏览器此时只报告键码 229。
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(new Date());
  const [chatOpen, setChatOpen] = useState(false);
  const data = useTasks(messages.length);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const input = useRef<HTMLTextAreaElement>(null);

  async function send(text: string) {
    const content = text.trim();
    if (!content || pending || data.busy) return;
    const outgoing: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(outgoing);
    setDraft("");
    setPending(true);
    setError("");
    try {
      const answer = await requestReply(outgoing);
      setMessages([
        ...outgoing,
        {
          role: "assistant",
          content: answer.reply,
          ...(answer.taskRefs ? { taskRefs: answer.taskRefs } : {}),
        },
      ]);
    } catch (cause) {
      setMessages(messages);
      setDraft(text);
      setError(cause instanceof Error ? `发送失败：${cause.message}` : "发送失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
    <div className="app">
      <header>
        <img src="/logo.png" alt="" />
        <div className="brand">
          <strong>小明</strong>
          <span>日程工作台</span>
        </div>
        <div className="header-right">
          <span className="header-date">
            {new Intl.DateTimeFormat("zh-CN", {
              timeZone: "Asia/Shanghai",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).format(now)}
          </span>
          <time>
            {new Intl.DateTimeFormat("zh-CN", {
              timeZone: "Asia/Shanghai",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: false,
            }).format(now)}
          </time>
          <small>上海时间</small>
          <button className="secondary-button chat-toggle" onClick={() => setChatOpen(!chatOpen)}>
            {chatOpen ? "返回清单" : "与小明对话"}
          </button>
        </div>
      </header>
      <div className={`workspace ${chatOpen ? "chat-open" : ""}`}>
        <TaskPanel data={data} disabled={pending} now={now} />
        <aside className="chat-panel" aria-label="小明智能助手">
          <div className="chat-heading">
            <div className="assistant-avatar">明</div>
            <div>
              <h2>小明助手</h2>
              <span>说一句话，安排好你的待办</span>
            </div>
            <span className="online-dot" />
          </div>
          <main>
            <ChatHistory messages={messages} pending={pending} onSelectPrompt={send} />
            <div className="compose">
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <form
                className="chat-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(draft);
                }}
              >
                <textarea
                  aria-label="消息"
                  ref={input}
                  placeholder="输入消息…"
                  rows={2}
                  value={draft}
                  readOnly={pending || data.busy}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (isSendShortcut(event)) {
                      event.preventDefault();
                      void send(draft);
                    }
                  }}
                />
                <button
                  className="send"
                  disabled={pending || data.busy || !draft.trim()}
                  aria-label="发送消息"
                >
                  ↑
                </button>
              </form>
              <small>Enter 发送 · Shift + Enter 换行</small>
            </div>
          </main>
          <p className="chat-footnote">任务自动保存 · 提醒仅记录日程，无推送通知</p>
        </aside>
      </div>
    </div>
  );
}
