import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useEffect, useState } from "react";
import { Brain, Plus, Search, Trash2 } from "lucide-react";
import { safeStorageGet, safeStorageSet } from "@/lib/safeLocalStorage";
import { AgentMemorySources, MEMORY_CATEGORY_IDS, agentName, type MemoryCategory, type MemorySource } from "./AgentMemorySources";
import "./memoryPanel.css";

const STORAGE_KEY = "intentloom.memories";
type Memory = { id: string; title: string; body: string; category?: MemoryCategory; source?: MemorySource };

function loadMemories(): Memory[] {
  try {
    const data: unknown = JSON.parse(safeStorageGet(STORAGE_KEY) ?? "[]");
    return Array.isArray(data) ? data.filter((entry): entry is Memory =>
      entry != null && typeof entry.id === "string" &&
      typeof entry.title === "string" && typeof entry.body === "string",
    ) : [];
  } catch {
    return [];
  }
}

export type MemoryView = "brain" | "sources";

export function MemoryPanel({ initialSession, view, onViewChange }: {
  initialSession?: string;
  view: MemoryView;
  onViewChange: (view: MemoryView) => void;
}) {
  const { t } = useWorkspaceTranslation();
  const [sourcesOpened, setSourcesOpened] = useState(view === "sources");
  useEffect(() => {
    if (view === "sources") setSourcesOpened(true);
  }, [view]);
  const [category, setCategory] = useState<MemoryCategory | "">("");
  const [memories, setMemories] = useState(loadMemories);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Memory | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [writeFailed, setWriteFailed] = useState(false);
  const search = query.trim().toLowerCase();
  const visible = memories.filter((memory) =>
    (!category || (memory.category ?? "other") === category) &&
    [memory.title, memory.body, memory.source?.title].some((value) => value?.toLowerCase().includes(search)),
  );

  function select(memory: Memory | null) {
    setDraft(memory);
    setFeedback("");
    setConfirmDelete(false);
  }

  function persist(next: Memory[], message: string) {
    let success = false;
    try {
      success = safeStorageSet(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // The WebView can disable local storage entirely.
    }
    setWriteFailed(!success);
    setFeedback(success ? message : t("memory.failedWrite"));
    if (success) setMemories(next);
    return success;
  }

  return <div className="memory-workspace">
    <div className="memory-view-switch" role="group" aria-label={t("memory.views")}>
      <button type="button" aria-pressed={view === "brain"} onClick={() => onViewChange("brain")}><Brain size={16} /> {t("memory.brain")}</button>
      <button type="button" aria-pressed={view === "sources"} onClick={() => onViewChange("sources")}>{t("memory.local")}</button>
    </div>
    {(sourcesOpened || view === "sources") && <div hidden={view !== "sources"}><AgentMemorySources initialSession={initialSession} onCapture={(capture) => {
      select({ id: crypto.randomUUID(), ...capture });
      onViewChange("brain");
    }} /></div>}
    <div hidden={view !== "brain"}><div className="memory-panel">
    <section className="memory-list" aria-label={t("memory.list")}>
      <div className="memory-toolbar">
        <label className="memory-search"><Search size={15} aria-hidden="true" /><input aria-label={t("memory.search")} placeholder={t("memory.search")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <button type="button" onClick={() => select({ id: crypto.randomUUID(), title: "", body: "" })}><Plus size={15} /> {t("memory.new")}</button>
      </div>
      <select className="memory-category-filter" aria-label={t("memory.filter")} value={category} onChange={(event) => setCategory(event.target.value as MemoryCategory | "")}>
        <option value="">{t("memory.allCategories")}</option>
        {MEMORY_CATEGORY_IDS.map((id) => <option key={id} value={id}>{t(`memory.category.${id}`)}</option>)}
      </select>
      <ul>
        {visible.map((memory) => <li key={memory.id}>
          <button type="button" aria-pressed={draft?.id === memory.id} onClick={() => select(memory)}>
            <span className="memory-row-icon" aria-hidden="true"><Brain size={16} /></span>
            <span className="memory-row-text"><strong>{memory.title}</strong><small>{t(`memory.category.${memory.category ?? "other"}`)} · {memory.body}</small></span>
          </button>
        </li>)}
      </ul>
      {!visible.length && <p>{search ? t("memory.noMatches") : t("memory.empty")}</p>}
    </section>
    {draft ? <form className="memory-editor" onSubmit={(event) => {
      event.preventDefault();
      const memory = { ...draft, title: draft.title.trim(), body: draft.body.trim() };
      if (!memory.title || !memory.body) return;
      if (persist([memory, ...memories.filter(({ id }) => id !== memory.id)], t("memory.saved"))) {
        setDraft(memory);
        setConfirmDelete(false);
      }
    }}>
      <label>{t("memory.title")}<input required maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>{t("memory.categoryLabel")}<select value={draft.category ?? "other"} onChange={(event) => setDraft({ ...draft, category: event.target.value as MemoryCategory })}>
        {MEMORY_CATEGORY_IDS.map((id) => <option key={id} value={id}>{t(`memory.category.${id}`)}</option>)}
      </select></label>
      {draft.source && <p className="memory-origin" title={draft.source.path}>{t("memory.origin", { agent: agentName(draft.source.agent), title: draft.source.title })}{draft.source.message && ` · ${t("memory.sourceMessage", { number: draft.source.message })}`}</p>}
      <label>{t("memory.content")}<textarea required value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label>
      <div className="memory-actions">
        <button type="submit" disabled={!draft.title.trim() || !draft.body.trim()}>{t("memory.save")}</button>
        {memories.some(({ id }) => id === draft.id) && (
          <button type="button" onClick={() => {
            if (!confirmDelete) return setConfirmDelete(true);
            if (persist(memories.filter(({ id }) => id !== draft.id), t("memory.deleted"))) {
              setDraft(null);
              setConfirmDelete(false);
            }
          }}><Trash2 size={14} /> {confirmDelete ? t("common.confirmDelete") : t("common.delete")}</button>
        )}
      </div>
      {feedback && <p role={writeFailed ? "alert" : "status"}>{feedback}</p>}
    </form> : <div className="memory-empty">
      <span className="memory-empty-icon"><Brain size={24} aria-hidden="true" /></span>
      <h2>{memories.length ? t("memory.choose") : t("memory.first")}</h2>
      <p>{memories.length ? t("memory.edit") : t("memory.firstHint")}</p>
      {feedback && <p role="status">{feedback}</p>}
    </div>}
    </div></div>
  </div>;
}
