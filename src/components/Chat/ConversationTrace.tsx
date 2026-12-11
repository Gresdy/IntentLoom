import { useMemo, useState } from "react";
import { Activity, Search } from "lucide-react";
import type { ReasonixItem } from "@/lib/reasonixAdapter";
import "./conversationTrace.css";

const lanes = { input: "输入", model: "模型", tool: "工具", system: "会话" };
type Lane = keyof typeof lanes;
type TraceEvent = {
  id: string;
  lane: Lane;
  title: string;
  preview: string;
  turn: number;
  agent?: string;
  time?: number;
  details?: unknown;
  status?: string;
};

function toEvents(items: ReasonixItem[]): TraceEvent[] {
  const events: TraceEvent[] = [];
  let turn = 0;

  function append(item: ReasonixItem) {
    const base = { id: item.id, agent: item.agentId, turn, time: "createdAt" in item ? item.createdAt : undefined };
    switch (item.kind) {
      case "user":
        turn += 1;
        events.push({ ...base, turn, lane: "input", title: "用户消息", preview: item.text });
        break;
      case "assistant":
        for (const tool of item.toolCalls ?? []) {
          events.push({
            ...base, id: `${item.id}/${tool.id}`, time: undefined, lane: "tool",
            title: tool.title || tool.name, preview: tool.name, status: tool.status,
            details: { 输入: tool.arguments ?? tool.rawInput, 输出: tool.result },
          });
        }
        if (item.text || item.streaming) {
          events.push({ ...base, lane: "model", title: "模型回复", preview: item.text, status: item.streaming ? "in_progress" : undefined });
        }
        break;
      case "tool":
        events.push({ ...base, lane: "tool", title: item.name, preview: "", status: item.status, details: { 输入: item.args, 输出: item.result } });
        break;
      case "tool_group":
        item.tools.forEach(append);
        break;
      case "permission":
        events.push({ ...base, lane: "system", title: "权限请求", preview: item.toolName, status: item.status, details: { 原因: item.reason, 输入: item.args } });
        break;
      case "notice":
      case "tips":
      case "phase":
        events.push({ ...base, lane: "system", title: "会话事件", preview: item.text });
        break;
      case "agent_status":
        events.push({ ...base, lane: "system", title: "引擎状态", preview: item.agentName ?? item.backend, status: item.status });
        break;
      case "plan":
        events.push({ ...base, lane: "system", title: "执行计划", preview: item.title ?? "", details: item.entries });
        break;
    }
  }

  items.forEach(append);
  return events;
}

const statusNames: Record<string, string> = {
  pending: "等待中", in_progress: "进行中", completed: "已完成", error: "失败",
  approved: "已批准", denied: "已拒绝", connecting: "正在连接", connected: "已连接",
  authenticated: "已认证", session_active: "会话已启动",
};

export function ConversationTrace({ items }: { items: ReasonixItem[] }) {
  const [lane, setLane] = useState<Lane | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  const events = useMemo(() => toEvents(items), [items]);
  const search = query.trim().toLowerCase();
  const visible = events.filter((event) =>
    (lane === "all" || event.lane === lane) &&
    (!search || [event.title, event.preview, event.agent].some((value) => value?.toLowerCase().includes(search))),
  );
  const selected = visible.find((event) => event.id === selectedId) ?? visible[0];
  const toolCount = events.filter((event) => event.lane === "tool").length;
  const turnCount = events.filter((event) => event.lane === "input").length;

  return <section className="conversation-trace" aria-label="会话轨迹">
    <header className="trace-heading">
      <div><h2><Activity size={18} /> 会话轨迹</h2><p>{turnCount} 轮对话 · {toolCount} 次工具调用</p></div>
      <label className="trace-search"><Search size={15} /><input aria-label="搜索轨迹" placeholder="搜索事件或消息" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    </header>
    <div className="trace-filters" role="group" aria-label="筛选事件">
      <button type="button" aria-pressed={lane === "all"} onClick={() => setLane("all")}>全部</button>
      {(Object.keys(lanes) as Lane[]).map((key) => <button type="button" key={key} aria-pressed={lane === key} onClick={() => setLane(key)}><i data-lane={key} />{lanes[key]}</button>)}
    </div>
    {visible.length > 0 ? <>
      <div className="trace-timeline" role="group" aria-label="事件顺序">
        {visible.map((event) => <button type="button" key={event.id} data-lane={event.lane} aria-label={event.title} title={event.title} aria-pressed={event.id === selected?.id} onClick={() => setSelectedId(event.id)} />)}
      </div>
      <div className="trace-body">
        <ol className="trace-events" aria-label="事件列表">
          {visible.map((event) => <li key={event.id}><button type="button" aria-pressed={event.id === selected?.id} onClick={() => setSelectedId(event.id)}>
            <i data-lane={event.lane} />
            <span><strong>{event.title}</strong><small>{event.preview || lanes[event.lane]}</small></span>
            {event.turn > 0 && <small className="trace-turn">#{event.turn}</small>}
          </button></li>)}
        </ol>
        {selected && <article className="trace-detail" aria-label="事件详情">
          <div className="trace-meta"><i data-lane={selected.lane} />{lanes[selected.lane]}{selected.agent && ` · ${selected.agent}`}{selected.status && ` · ${statusNames[selected.status] ?? selected.status}`}</div>
          <h3>{selected.title}</h3>
          {selected.time !== undefined && <p className="trace-meta">{new Date(selected.time).toLocaleString()}</p>}
          {selected.preview && <pre>{selected.preview}</pre>}
          {selected.details !== undefined && <pre>{JSON.stringify(selected.details, null, 2)}</pre>}
        </article>}
      </div>
    </> : <p className="trace-empty">{events.length ? "没有匹配的事件" : "发起对话后，消息和工具调用会出现在这里。"}</p>}
  </section>;
}
