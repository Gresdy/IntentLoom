import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useEffect, useMemo, useState } from "react";
import { FileText, MessageSquare, Plus, RefreshCw, Search } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { sessionsApi, sessionSourceKey } from "@cc-switch/lib/api/sessions";
import { MemoryAgentSelect } from "./MemoryAgentSelect";
import type { SessionMessage } from "@cc-switch/types";

export const MEMORY_CATEGORY_IDS = ["preference", "personality", "work", "correction", "other", "task", "decision", "procedure", "knowledge"] as const;
export type MemoryCategory = typeof MEMORY_CATEGORY_IDS[number];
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

export function suggestedCategory(text: string): MemoryCategory | undefined {
  if (/以后(?:请|别|不要)|下次(?:请|别|不要)|你(?:刚才|之前).{0,14}(?:错|误)|请(?:始终|记住|不要)|\b(?:always|never|next time)\b/i.test(text)) return "correction";
  if (/我们决定|最终确定|已决定|确认采用|we decided/i.test(text)) return "decision";
  if (/操作流程|标准流程|执行步骤|每次都要|工作流是|\bSOP\b/i.test(text)) return "procedure";
  if (/待办|提醒我|本周要|今天要|明天要|下周要|临时任务|remind me|\btodo\b/i.test(text)) return "task";
  if (/知识点|术语定义|业务定义|经验总结|复盘结论/i.test(text)) return "knowledge";
  if (/我(?:更)?(?:喜欢|偏好|习惯|希望)|请用(?:中文|英文)|\bI (?:prefer|like|want responses)\b/i.test(text)) return "preference";
  if (/我的(?:性格|沟通风格)|我(?:是个|是一个|比较)|\bI (?:tend to|am a)\b/i.test(text)) return "personality";
  if (/我的(?:工作|项目|职责|团队)|我(?:负责|在做|正在开发)|\bI (?:work on|am working on|manage|maintain)\b/i.test(text)) return "work";
  return undefined;
}

export function AgentMemorySources({ onCapture, initialSession }: { initialSession?: string; onCapture: (draft: MemoryDraft) => void }) {
  const { t } = useWorkspaceTranslation();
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
      title, body: text, category: category==="other" ? suggestedCategory(text)??category : category,
      source: { agent: selected.agent, title: selected.title, path: selected.path, message: index === undefined ? undefined : index + 1 },
    });
  }

  return <div className="memory-panel memory-source-panel">
    <section className="memory-list" aria-label={t("sources.list")}>
      <div className="memory-toolbar" role="group" aria-label={t("sources.types")}>
        <button type="button" aria-pressed={kind === "sessions"} onClick={() => changeKind("sessions")}><MessageSquare size={15} /> {t("sources.sessions")}</button>
        <button type="button" aria-pressed={kind === "files"} onClick={() => changeKind("files")}><FileText size={15} /> {t("sources.files")}</button>
        <button type="button" aria-label={t("sources.refresh")} title={t("sources.refresh")} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></button>
      </div>
      <div className="memory-source-filters">
        <label className="memory-search"><Search size={15} aria-hidden="true" /><input aria-label={t("sources.search")} placeholder={kind === "sessions" ? t("sources.searchSessions") : t("sources.searchFiles")} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); clearSelection(); }} /></label>
        <MemoryAgentSelect value={agent} onChange={(value) => { setAgent(value); setPage(1); clearSelection(); }} agents={agentNames} counts={counts} />
      </div>
      {items.value && <p className="memory-list-count">{t(kind === "files" ? "sources.fileCount" : "sources.sessionCount", { count: filtered.length })}{query && ` · ${t("sources.total", { count: agent ? counts?.get(agent) ?? 0 : items.value.length })}`}</p>}
      {items.error ? <p role="alert">{items.error}</p> : !items.value ? <p role="status">{t("sources.loading")}</p> :
        !filtered.length ? <p>{t("sources.empty")}</p> : <ul>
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
      {filtered.length > page * PAGE_SIZE && <button type="button" onClick={() => setPage((value) => value + 1)}>{t("sources.more")}</button>}
    </section>
    {selected ? <section className="memory-editor memory-source-detail" aria-label={t("sources.detail")}>
      <header className="memory-reader-heading">
        <span className="memory-reader-agent">{agentName(selected.agent)}</span>
        <h2>{selected.title}</h2>
        <p title={selected.path}>{selected.project || selected.path}</p>
      </header>
      {detail.error ? <p role="alert">{detail.error}</p> : detail.value === undefined ? <p role="status">{t("sources.loadingContent")}</p> :
        typeof detail.value === "string" ? <>
          {detail.value.trim() && <button type="button" onClick={() => {
            if (typeof detail.value === "string") capture(detail.value);
          }}><Plus size={14} /> {t("sources.saveDraft")}</button>}
          <pre>{detail.value || t("sources.emptyFile")}</pre>
        </> : <>
          {candidates.length > 0 && <button type="button" aria-pressed={suggestionsOnly} onClick={() => { setSuggestionsOnly(!suggestionsOnly); setMessagePage(1); }}>
            {suggestionsOnly ? t("sources.allMessages") : t("sources.suggestions", { count: candidates.length })}
          </button>}
          {!indexedMessages.length && <p>{t("sources.noMessages")}</p>}
          {visibleMessages.slice(0, messagePage * PAGE_SIZE).map(({ message, index, category }) => <article className="memory-message" key={index}>
            <header><strong>{message.role === "user" ? t("sources.user") : message.role === "assistant" ? t("sources.assistant") : message.role} · {index + 1}</strong>
              {category && <small>{t(`memory.category.${category}`)}</small>}
              {message.content.trim() && <button type="button" onClick={() => capture(message.content, category, index)}><Plus size={14} /> {t("sources.capture")}</button>}
            </header>
            <pre>{message.content}</pre>
          </article>)}
          {visibleMessages.length > messagePage * PAGE_SIZE && <button type="button" onClick={() => setMessagePage((value) => value + 1)}>{t("sources.moreMessages")}</button>}
        </>}
    </section> : <div className="memory-empty">
      <span className="memory-empty-icon"><FileText size={24} aria-hidden="true" /></span>
      <h2>{pendingSession && sessionList.value ? t("sources.notFound") : t("sources.choose")}</h2>
      <p>{t("sources.hint")}</p>
    </div>}
  </div>;
}
