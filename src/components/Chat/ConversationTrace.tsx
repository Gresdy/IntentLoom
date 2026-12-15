import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Clock3,
  Copy,
  Layers,
  ListTree,
  Search,
  Workflow,
  X,
} from "lucide-react";
import type { ReasonixItem } from "@/lib/reasonixAdapter";
import type { TraceCall } from "@/lib/turnTrace";
import type { ToolCall } from "@/types/message";
import "./conversationTrace.css";

const lanes = { input: "输入", model: "模型", tool: "工具" };
type Lane = keyof typeof lanes;
type Row = {
  id: string;
  lane: Lane;
  role: string;
  title: string;
  preview: string;
  turn: number;
  agent?: string;
  time?: number;
  end?: number;
  first?: number;
  status?: string;
  input?: unknown;
  output?: unknown;
  parent?: string;
  call?: string;
  children?: number;
};
const format = (v: unknown): string =>
  typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? "");
const duration = (n: number) =>
  n < 1000 ? n + " ms" : (n / 1000).toFixed(2) + " s";
const elapsed = (r: Row) =>
  r.end != null && r.time != null && r.end >= r.time
    ? r.end - r.time
    : undefined;

function toEvents(items: ReasonixItem[]) {
  const rows: Row[] = [];
  let turn = 0,
    request = 0;
  function append(item: ReasonixItem) {
    const base = {
      id: item.id,
      agent: item.agentId,
      turn,
      time: "createdAt" in item ? item.createdAt : undefined,
    };
    switch (item.kind) {
      case "user":
        rows.push({
          ...base,
          turn: ++turn,
          lane: "input",
          role: "用户",
          title: "用户消息",
          preview: item.text,
        });
        break;
      case "assistant": {
        const tools = item.toolCalls ?? [];
        const trace =
          item.trace &&
          Array.isArray(item.trace.calls) &&
          item.trace.calls.length &&
          item.trace.calls.every(
            (c) =>
              Array.isArray(c?.tools) &&
              typeof c.startedAt === "number" &&
              (c.text == null || typeof c.text === "string"),
          )
            ? item.trace
            : undefined;
        const pending = new Map(tools.map((t) => [t.id, t]));
        if (trace?.availableTools?.length)
          rows.push({
            ...base,
            id: item.id + "/init",
            lane: "input",
            role: "系统",
            title: "引擎初始化",
            preview: "可用工具 · " + trace.availableTools.length,
            output: trace.availableTools,
          });
        if (trace?.workspace || trace?.model)
          rows.push({
            ...base,
            id: item.id + "/context",
            lane: "input",
            role: "上下文",
            title: "运行上下文",
            preview: [trace.model, trace.workspace].filter(Boolean).join(" · "),
          });
        function toolRow(t: ToolCall, call: string) {
          if (!pending.delete(t.id)) return;
          const input = t.arguments ?? t.rawInput;
          rows.push({
            ...base,
            id: item.id + "/tool/" + t.id,
            lane: "tool",
            role: "工具",
            title: t.name || t.title || "工具",
            time: t.startedAt,
            end: t.endedAt,
            status: t.status,
            call,
            parent: t.parentId,
            input,
            output: t.result,
            preview: [
              format(input).slice(0, 220),
              format(t.result).slice(0, 220),
            ]
              .filter(Boolean)
              .join(" → "),
          });
        }
        const calls: (Omit<TraceCall, "startedAt"> & { startedAt?: number })[] =
          trace?.calls?.length
            ? trace.calls
            : [{ startedAt: item.createdAt, tools: tools.map((t) => t.id) }];
        calls.forEach((c, i) => {
          const last = i === calls.length - 1;
          const call = item.id + "/call/" + i;
          const preview =
            (last && !c.tools.length ? item.text : c.text) ||
            (last && !trace ? item.text : "") ||
            "";
          const row: Row = {
            ...base,
            id: call,
            lane: "model",
            role: "助手",
            title: trace ? "调用 #" + ++request : "模型回复",
            children: c.tools.length,
            time: c.startedAt,
            end: c.endedAt ?? (last ? trace?.endedAt : undefined),
            first: c.firstTextAt,
            preview:
              preview ||
              (c.tools.length
                ? "调用工具"
                : item.streaming
                  ? "生成中"
                  : "模型回复"),
            status: last && item.streaming ? "in_progress" : undefined,
          };
          if (trace) rows.push(row);
          for (const id of c.tools) {
            const tool = pending.get(id);
            if (tool) toolRow(tool, call);
          }
          if (last) {
            for (const t of pending.values()) toolRow(t, call);
            if (!trace) rows.push(row);
            else if (c.tools.length && item.text && item.text !== c.text)
              rows.push({
                ...base,
                id: item.id + "/reply",
                lane: "model",
                role: "助手",
                title: "模型回复",
                preview: item.text,
                time: trace.endedAt,
              });
          }
        });
        break;
      }
      case "tool":
        rows.push({
          ...base,
          lane: "tool",
          role: "工具",
          title: item.name,
          preview: format(item.args),
          input: item.args,
          output: item.result,
          status: item.status,
        });
        break;
      case "tool_group":
        item.tools.forEach(append);
        break;
      case "permission":
        rows.push({
          ...base,
          lane: "input",
          role: "权限",
          title: "权限请求",
          preview: item.toolName,
          input: item.args,
          output: item.reason,
          status: item.status,
        });
        break;
      case "phase":
      case "notice":
      case "tips":
        rows.push({
          ...base,
          lane: "input",
          role: "系统",
          title: "会话事件",
          preview: item.text,
        });
        break;
      case "agent_status":
        rows.push({
          ...base,
          lane: "input",
          role: "系统",
          title: "引擎状态",
          preview: item.agentName ?? item.backend,
          status: item.status,
        });
        break;
      case "plan":
        rows.push({
          ...base,
          lane: "input",
          role: "计划",
          title: "执行计划",
          preview: item.title ?? "",
          output: item.entries,
        });
        break;
    }
  }
  items.forEach(append);
  return rows;
}
const statuses: Record<string, string> = {
  pending: "等待中",
  in_progress: "进行中",
  completed: "已完成",
  error: "失败",
  approved: "已批准",
  denied: "已拒绝",
  connected: "已连接",
  connecting: "正在连接",
};
const folds = [
  ["turn", "轮次", Layers],
  ["call", "调用", Workflow],
  ["child", "子调用", ListTree],
] as const;
type Level = (typeof folds)[number][0];
export function ConversationTrace({ items }: { items: ReasonixItem[] }) {
  const rows = useMemo(() => toEvents(items), [items]);
  const [query, setQuery] = useState("");
  const [lane, setLane] = useState<Lane>();
  const [timed, setTimed] = useState(true);
  const [fold, setFold] = useState<Record<Level, boolean>>({
    turn: false,
    call: false,
    child: false,
  });
  const [selectedId, setSelectedId] = useState<string>();
  const [unix, setUnix] = useState(false);
  const [copied, setCopied] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const search = query.trim().toLowerCase();
  const turns = rows.filter((r) => r.role === "用户").length;
  const tools = rows.filter((r) => r.lane === "tool").length;
  const unavailable = {
    turn: turns ? "" : "没有可折叠的轮次",
    call: rows.some((r) => r.call) ? "" : "没有可折叠的工具调用",
    child: rows.some((r) => r.parent) ? "" : "本次会话没有记录父子调用关系",
  };
  const matched = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!lane || lane === r.lane) &&
          (!search ||
            [
              r.role,
              r.title,
              r.preview,
              r.agent,
              r.parent,
              format(r.input),
              format(r.output),
              r.status && statuses[r.status],
            ].some((s) => s?.toLowerCase().includes(search))),
      ),
    [rows, lane, search],
  );
  const [exceptions, setExceptions] = useState(new Set<string>());
  const folded = (key: Level, id: string) => fold[key] !== exceptions.has(id);
  const visible = matched.filter(
    (r) =>
      search ||
      lane ||
      ((!r.turn || r.role === "用户" || !folded("turn", "turn-" + r.turn)) &&
        (!r.call || !folded("call", r.call)) &&
        (!fold.child || !r.parent)),
  );
  const selected = visible.find((r) => r.id === selectedId) ?? visible[0];
  useEffect(() => {
    setCopied("");
    if (search || lane) {
      list.current
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [selected?.id, search, lane]);
  function choose(row: Row) {
    setSelectedId(row.id);
    setCopied("");
    requestAnimationFrame(() => {
      for (const node of [list.current, track.current])
        node
          ?.querySelector('[aria-pressed="true"]')
          ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
  }
  function move(offset: number) {
    if (visible.length)
      choose(
        visible[
          (visible.indexOf(selected) + offset + visible.length) % visible.length
        ],
      );
  }
  const max = visible.reduce((n, r) => Math.max(n, elapsed(r) ?? 0), 0);
  const info = () =>
    selected &&
    [
      selected.title,
      selected.lane !== "tool" ? selected.preview : "",
      format(selected.input),
      format(selected.output),
    ]
      .filter(Boolean)
      .join("\n");
  return (
    <section className="conversation-trace" aria-label="会话轨迹">
      <header className="trace-bar" aria-label="轨迹工具栏">
        <button
          aria-pressed={timed && !!max}
          disabled={!max}
          title={
            !max
              ? "缺少耗时记录，当前等宽显示"
              : timed
                ? "使用等宽操作"
                : "使用实际时长"
          }
          onClick={() => setTimed(!timed)}
        >
          <Clock3 />
          时长
        </button>
        {folds.map(([key, label, Icon]) => (
          <button
            key={key}
            aria-pressed={fold[key]}
            disabled={!!unavailable[key]}
            title={
              unavailable[key] || (fold[key] ? "展开所有" : "收起所有") + label
            }
            onClick={() => {
              setExceptions(new Set());
              setLane(undefined);
              setQuery("");
              setFold({
                ...fold,
                [key]: !fold[key],
                ...(key !== "turn" ? { turn: false } : {}),
                ...(key === "child" ? { call: false } : {}),
              });
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
        <span className="trace-count">
          {turns} 轮对话 · {tools} 次工具调用
        </span>
        <label className="trace-search">
          <Search />
          <input
            aria-label="搜索轨迹"
            placeholder="搜索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") move(e.shiftKey ? -1 : 1);
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query && (
            <>
              <small>{matched.length}</small>
              <button aria-label="清空搜索" onClick={() => setQuery("")}>
                <X />
              </button>
            </>
          )}
        </label>
      </header>
      <div className="trace-chart">
        <div className="trace-axis">
          {(Object.keys(lanes) as Lane[]).map((key) => (
            <button
              key={key}
              aria-pressed={lane === key}
              onClick={() => setLane(lane === key ? undefined : key)}
            >
              {lanes[key]}
            </button>
          ))}
        </div>
        <div
          className="trace-track"
          ref={track}
          role="group"
          aria-label="事件顺序"
        >
          {visible.map((r) => {
            const ms = elapsed(r);
            return (
              <button
                key={r.id}
                aria-label={r.title}
                data-lane={r.lane}
                aria-pressed={selected === r}
                title={
                  r.title + " · " + (ms == null ? "时长未记录" : duration(ms))
                }
                style={{ flexGrow: timed && max ? (ms ?? 0) / max : 1 }}
                onClick={() => choose(r)}
              >
                <i />
              </button>
            );
          })}
        </div>
      </div>
      {!visible.length ? (
        <p className="trace-empty">
          {rows.length
            ? "没有匹配的事件"
            : "发起对话后，消息和工具调用会出现在这里。"}
        </p>
      ) : (
        <div className="trace-body">
          <ol
            className="trace-events"
            ref={list}
            aria-label="事件列表"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
                requestAnimationFrame(() =>
                  list.current
                    ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
                    ?.focus(),
                );
              }
            }}
          >
            {visible.map((r, i) => {
              const isTurn = r.role === "用户";
              const group = isTurn ? "turn-" + r.turn : r.id;
              const closed = folded(isTurn ? "turn" : "call", group);
              return (
                <li key={r.id}>
                  {!search && !lane && (isTurn || !!r.children) && (
                    <button
                      className="trace-disclosure"
                      aria-label={
                        (closed ? "展开" : "收起") +
                        (isTurn ? "第 " + r.turn + " 轮" : r.title)
                      }
                      aria-expanded={!closed}
                      onClick={() => {
                        const next = new Set(exceptions);
                        if (next.has(group)) next.delete(group);
                        else next.add(group);
                        setExceptions(next);
                        setSelectedId(r.id);
                      }}
                    >
                      <ChevronRight size={11} />
                    </button>
                  )}
                  <button
                    data-lane={r.lane}
                    aria-pressed={selected === r}
                    onClick={() => choose(r)}
                  >
                    <small>
                      {r.turn && visible[i - 1]?.turn !== r.turn
                        ? "第 " + r.turn + " 轮"
                        : "·"}
                    </small>
                    {r.parent && <ChevronRight size={12} />}
                    <b data-role={r.role}>{r.role}</b>
                    {r.lane === "tool" && <code>{r.title}</code>}
                    <span>{r.preview}</span>
                    {closed && !search && !lane && !!r.children && (
                      <time>{r.children} 个工具</time>
                    )}
                    {r.status === "error" && <em>失败</em>}
                    {elapsed(r) != null && <time>{duration(elapsed(r)!)}</time>}
                  </button>
                </li>
              );
            })}
          </ol>
          {selected && (
            <article
              className="trace-detail"
              key={selected.id}
              aria-label="事件详情"
              data-lane={selected.lane}
            >
              <header>
                <b data-role={selected.role}>{selected.role}</b>
                <strong>{selected.title}</strong>
                <button
                  title="复制事件详情"
                  aria-label="复制事件详情"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(info());
                      setCopied("已复制");
                    } catch {
                      setCopied("复制失败");
                    }
                  }}
                >
                  {copied || <Copy size={14} />}
                </button>
              </header>
              <div className="trace-meta">
                {[
                  selected.agent,
                  selected.status &&
                    (statuses[selected.status] ?? selected.status),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {selected.lane === "model" && (
                <div className="trace-meta">按本地接收事件分段</div>
              )}
              {selected.parent && <p>父调用 · {selected.parent}</p>}
              {selected.time != null && (
                <button
                  className="trace-time"
                  title={unix ? "显示本地时间" : "显示 Unix 时间戳"}
                  onClick={() => setUnix(!unix)}
                >
                  {unix
                    ? selected.time
                    : new Date(selected.time).toLocaleString()}
                </button>
              )}
              {selected.lane !== "input" && (
                <div
                  className="trace-meta"
                  title="按本地接收事件计时，模型段包含等待时间"
                >
                  时长 ·{" "}
                  {elapsed(selected) == null
                    ? "未记录"
                    : duration(elapsed(selected)!)}
                  {selected.first != null &&
                    selected.time != null &&
                    " · 首段文本 " +
                      duration(Math.max(0, selected.first - selected.time))}
                </div>
              )}
              {selected.lane !== "tool" && <pre>{selected.preview}</pre>}
              {selected.input !== undefined && (
                <>
                  <h4>输入参数</h4>
                  <pre>{format(selected.input)}</pre>
                </>
              )}
              {selected.output !== undefined && (
                <>
                  <h4>返回结果</h4>
                  <pre>{format(selected.output)}</pre>
                </>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}
