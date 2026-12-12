import { useEffect, useMemo, useState } from "react";
import { FileText, MessageSquare, Plus, RefreshCw, Search } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { sessionsApi, sessionSourceKey } from "@cc-switch/lib/api/sessions";
import { MemoryAgentSelect } from "./MemoryAgentSelect";
import type { SessionMessage } from "@cc-switch/types";

export const MEMORY_CATEGORIES = {
  preference: "偏好",
  personality: "表达与性格",
  work: "工作与项目",
  correction: "纠正与约定",
  other: "其他",
};
export type MemoryCategory = keyof typeof MEMORY_CATEGORIES;
export type MemorySource = { agent: string; title: string; path: string; message?: number };
export type MemoryDraft = { title: string; body: string; category: MemoryCategory; source: MemorySource };

const agentNames: Record<string, string> = {
  claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI",
  opencode: "OpenCode", openclaw: "OpenClaw", hermes: "Hermes",
  workbuddy: "WorkBuddy", dsh: "DeepSeek Harness",
};
export const agentName = (id: string) => agentNames[id] ?? id;

type SourceKind = "sessions" | "files";
type Source = { id: string; kind: SourceKind; agent: string; path: string; title: string; sessionId?: string; project?: string; location?: string };
type MemoryFile = { agent: string; name: string; path: string };
type LoadResult<T> = { value?: T; error?: string };
const PAGE_SIZE = 50;

function suggestedCategory(text: string): MemoryCategory | undefined {
  if (/以后(?:请|别|不要)|下次(?:请|别|不要)|你(?:刚才|之前).{0,14}(?:错|误)|请(?:始终|记住|不要)|\b(?:always|never|next time)\b/i.test(text)) return "correction";
  if (/我(?:更)?(?:喜欢|偏好|习惯|希望)|请用(?:中文|英文)|\bI (?:prefer|like|want responses)\b/i.test(text)) return "preference";
  if (/我的(?:性格|沟通风格)|我(?:是个|是一个|比较)|\bI (?:tend to|am a)\b/i.test(text)) return "personality";
  if (/我的(?:工作|项目|职责|团队)|我(?:负责|在做|正在开发)|\bI (?:work on|am working on|manage|maintain)\b/i.test(text)) return "work";
  return undefined;
}

export function AgentMemorySources({ onCapture, initialSession }: { initialSession?: string; onCapture: (draft: MemoryDraft) => void }) {
  const [kind, setKind] = useState<SourceKind>("sessions");
  const [sessionList, setSessionList] = useState<LoadResult<Source[]>>({});
  const [fileList, setFileList] = useState<LoadResult<Source[]>>({});
  const [agent, setAgent] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [pendingSession, setPendingSession] = useState(initialSession);
  const [selectedId, setSelectedId] = useState<string>();
  const [messagePage, setMessagePage] = useState(1);
  const [detail, setDetail] = useState<LoadResult<SessionMessage[] | string>>({});
  const [suggestionsOnly, setSuggestionsOnly] = useState(false);

  useEffect(() => {
    let current = true;
    setSessionList({});
    setFileList({});
    sessionsApi.list().then(
      (sessions) => {
        if (!current) return;
        const sources = new Map<string, Source>();
        for (const session of sessions) {
          const id = sessionSourceKey(session);
          if (!id || !session.sourcePath || sources.has(id)) continue;
          sources.set(id, {
            id, kind: "sessions", agent: session.providerId, path: session.sourcePath,
            title: session.title || session.summary || session.sessionId,
            sessionId: session.sessionId,
            project: session.projectDir ?? undefined,
          });
        }
        setSessionList({ value: [...sources.values()] });
      },
      (error) => { if (current) setSessionList({ error: String(error) }); },
    );
    invoke<MemoryFile[]>("list_agent_memory_files").then(
      (files) => {
        if (current) setFileList({ value: files.map((file) => ({
          id: JSON.stringify([file.agent, file.path]), kind: "files", agent: file.agent,
          title: file.name.split(/[\\/]/).pop() || file.name,
          location: file.name.split(/[\\/]/).slice(0, -1).join("/"), path: file.path,
        })) });
      },
      (error) => { if (current) setFileList({ error: String(error) }); },
    );
    return () => { current = false; };
  }, [revision]);

  useEffect(() => {
    if (!initialSession) return;
    setKind("sessions");
    setAgent("");
    setSearch("");
    setSelectedId(undefined);
    setMessagePage(1);
    setSuggestionsOnly(false);
    setPendingSession(initialSession);
  }, [initialSession]);

  useEffect(() => {
    if (!sessionList.value || !pendingSession) return;
    const index = sessionList.value.findIndex((session) => session.id === pendingSession);
    if (index >= 0) {
      setSelectedId(sessionList.value[index].id);
      setPage(Math.ceil((index + 1) / PAGE_SIZE));
      setPendingSession(undefined);
    }
  }, [pendingSession, sessionList.value]);

  const items = kind === "sessions" ? sessionList : fileList;
  const counts = items.value?.reduce((result, source) => {
    result.set(source.agent, (result.get(source.agent) ?? 0) + 1);
    return result;
  }, new Map<string, number>());
  const query = search.trim().toLowerCase();
  const filtered = (items.value ?? []).filter((source) =>
    (!agent || source.agent === agent) &&
    (!query || [source.title, source.project, source.path, source.sessionId].some((value) => value?.toLowerCase().includes(query))),
  );
  const selected = filtered.find((source) => source.id === selectedId);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    setDetail({});
    const request = selected.kind === "sessions"
      ? sessionsApi.getMessages(selected.agent, selected.path)
      : invoke<string>("read_agent_memory_file", { agent: selected.agent, path: selected.path });
    request.then(
      (value) => { if (current) setDetail({ value }); },
      (error) => { if (current) setDetail({ error: String(error) }); },
    );
    return () => { current = false; };
  }, [selected]);

  const indexedMessages = useMemo(() => {
    const messages = Array.isArray(detail.value) ? detail.value : [];
    return messages.map((message, index) => ({
      message, index,
      category: message.role === "user" ? suggestedCategory(message.content) : undefined,
    }));
  }, [detail.value]);
  const candidates = indexedMessages.filter(({ category }) => category !== undefined);
  const visibleMessages = suggestionsOnly ? candidates : indexedMessages;

  function changeKind(next: SourceKind) {
    if (kind === next) return;
    setKind(next);
    setAgent("");
    setSearch("");
    setPage(1);
    clearSelection();
  }

  function clearSelection() {
    setPendingSession(undefined);
    setSelectedId(undefined);
    setDetail({});
    setMessagePage(1);
    setSuggestionsOnly(false);
  }

  function capture(text: string, category: MemoryCategory = "other", index?: number) {
    if (!selected || !text.trim()) return;
    const title = text.trim().split(/\r?\n/, 1)[0].slice(0, 80);
    onCapture({
      title, body: text, category,
      source: { agent: selected.agent, title: selected.title, path: selected.path, message: index === undefined ? undefined : index + 1 },
    });
  }

  return <div className="memory-panel memory-source-panel">
    <section className="memory-list" aria-label="Agent 来源列表">
      <div className="memory-toolbar" role="group" aria-label="来源类型">
        <button type="button" aria-pressed={kind === "sessions"} onClick={() => changeKind("sessions")}><MessageSquare size={15} /> 会话</button>
        <button type="button" aria-pressed={kind === "files"} onClick={() => changeKind("files")}><FileText size={15} /> 记忆文件</button>
        <button type="button" aria-label="刷新来源" title="刷新来源" onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></button>
      </div>
      <div className="memory-source-filters">
        <label className="memory-search"><Search size={15} aria-hidden="true" /><input aria-label="搜索 Agent 来源" placeholder={kind === "sessions" ? "搜索标题、项目或会话 ID" : "搜索文件名或路径"} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); clearSelection(); }} /></label>
        <MemoryAgentSelect value={agent} onChange={(value) => { setAgent(value); setPage(1); clearSelection(); }} agents={agentNames} counts={counts} />
      </div>
      {items.value && <p className="memory-list-count">{filtered.length} {kind === "files" ? "个文件" : "条会话"}{query && ` · 共 ${agent ? counts?.get(agent) ?? 0 : items.value.length} 条来源`}</p>}
      {items.error ? <p role="alert">{items.error}</p> : !items.value ? <p role="status">正在读取本机来源…</p> :
        !filtered.length ? <p>没有匹配的来源</p> : <ul>
          {filtered.slice(0, page * PAGE_SIZE).map((source) => <li key={source.id}>
            <button type="button" aria-pressed={selected?.id === source.id} title={source.path} onClick={() => {
              if (source.id === selected?.id) return;
              clearSelection();
              setSelectedId(source.id);
            }}>
              <span className="memory-row-icon" aria-hidden="true">{source.kind === "files" ? <FileText size={16} /> : <MessageSquare size={16} />}</span>
              <span className="memory-row-text"><strong>{source.title}</strong><small>{[agentName(source.agent), source.location || source.project].filter(Boolean).join(" · ")}</small></span>
            </button>
          </li>)}
        </ul>}
      {filtered.length > page * PAGE_SIZE && <button type="button" onClick={() => setPage((value) => value + 1)}>加载更多来源</button>}
    </section>
    {selected ? <section className="memory-editor memory-source-detail" aria-label="来源内容">
      <header className="memory-reader-heading">
        <span className="memory-reader-agent">{agentName(selected.agent)}</span>
        <h2>{selected.title}</h2>
        <p title={selected.path}>{selected.project || selected.path}</p>
      </header>
      {detail.error ? <p role="alert">{detail.error}</p> : detail.value === undefined ? <p role="status">正在读取内容…</p> :
        typeof detail.value === "string" ? <>
          {detail.value.trim() && <button type="button" onClick={() => {
            if (typeof detail.value === "string") capture(detail.value);
          }}><Plus size={14} /> 保存为记忆草稿</button>}
          <pre>{detail.value || "文件为空"}</pre>
        </> : <>
          {candidates.length > 0 && <button type="button" aria-pressed={suggestionsOnly} onClick={() => { setSuggestionsOnly(!suggestionsOnly); setMessagePage(1); }}>
            {suggestionsOnly ? "显示全部消息" : `查看 ${candidates.length} 条记忆候选`}
          </button>}
          {!indexedMessages.length && <p>这条会话没有可读取的消息</p>}
          {visibleMessages.slice(0, messagePage * PAGE_SIZE).map(({ message, index, category }) => <article className="memory-message" key={index}>
            <header><strong>{message.role === "user" ? "用户" : message.role === "assistant" ? "助手" : message.role} · {index + 1}</strong>
              {category && <small>{MEMORY_CATEGORIES[category]}</small>}
              {message.content.trim() && <button type="button" onClick={() => capture(message.content, category, index)}><Plus size={14} /> 提取记忆</button>}
            </header>
            <pre>{message.content}</pre>
          </article>)}
          {visibleMessages.length > messagePage * PAGE_SIZE && <button type="button" onClick={() => setMessagePage((value) => value + 1)}>加载更多消息</button>}
        </>}
    </section> : <div className="memory-empty">
      <span className="memory-empty-icon"><FileText size={24} aria-hidden="true" /></span>
      <h2>{pendingSession && sessionList.value ? "找不到这条会话" : "选择一个来源"}</h2>
      <p>打开左侧的会话或文件，再把有用的内容保存为记忆。</p>
    </div>}
  </div>;
}
