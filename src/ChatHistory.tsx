import { useEffect, useRef } from "react";
import type { ChatMessage } from "../shared/chat.ts";

const examplePrompts = [
  "添加两个任务，分别是做饭和洗菜",
  "今天有哪些任务到期？",
  "添加开会，然后把它设为高优先级",
  "按截止日期排序，然后看看清单",
];

interface ChatHistoryProps {
  messages: ChatMessage[];
  pending: boolean;
  onSelectPrompt: (prompt: string) => void;
}

export function ChatHistory({ messages, pending, onSelectPrompt }: ChatHistoryProps) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, pending]);

  return (
    <div className="scroll" ref={viewport}>
      {messages.length === 0 ? (
        <section className="welcome">
          <img src="/logo.png" alt="" />
          <h2>嗨，我是小明</h2>
          <p>一件事，或一整天的计划，都可以慢慢告诉我。</p>
          <div className="examples">
            {examplePrompts.map((prompt) => (
              <button key={prompt} onClick={() => onSelectPrompt(prompt)}>
                {prompt}
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`message ${message.role}`}>
              <small>{message.role === "user" ? "你" : "小明智能体"}</small>
              <div>
                {message.role === "assistant"
                  ? message.content.replace(/〔[a-f0-9-]{8,36}〕/g, "")
                  : message.content}
              </div>
            </div>
          ))}
          {pending && <p role="status">正在回复…</p>}
        </div>
      )}
    </div>
  );
}
