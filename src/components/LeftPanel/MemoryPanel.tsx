import { conflictingMemories } from "@/lib/memoryLayers";
import { useProjectStore } from "@/stores/useProjectStore";
import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useEffect, useMemo, useState } from "react";
import { Brain, Plus, Search, Trash2 } from "lucide-react";
import {
  useWorkspaceStorage,
  saveMemories,
  type Memory,
} from "@/lib/workspaceStorage";
import {
  AgentMemorySources,
  MEMORY_CATEGORY_IDS,
  agentName,
  type MemoryCategory,
} from "./AgentMemorySources";
import "./memoryPanel.css";
import { useConversationStore } from "@/stores/conversationStore";
import { candidateMemories, MemoryGraph, memoryColor } from "./MemoryGraph";

import {
  DAY,
  layers,
  inLayer,
  layerOf,
  suggestedDays,
  useMemoryTime,
  type Layer,
} from "@/lib/memoryLayers";

export type MemoryView = "brain" | "sources";

export function MemoryPanel({
  initialSession,
  view,
  onViewChange,
}: {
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
  const memories = useWorkspaceStorage((state) => state.memories);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Memory | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [writeFailed, setWriteFailed] = useState(false);
  const search = query.trim().toLowerCase();
  const chats = useConversationStore((s) => s.conversations);
  const [candidate, setCandidate] = useState(false);
  const [highlight, setHighlight] = useState<string>();
  const suggestions = useMemo(
    () => (candidate ? candidateMemories(chats, memories) : []),
    [candidate, chats, memories],
  );
  const now = useMemoryTime(memories);
  const [layer, setLayer] = useState<Layer>("active");
  const [days, setDays] = useState<number | null>(null);
  const [initialDays, setInitialDays] = useState<number | null>(null);
  const projects = useProjectStore(s=>s.projects);
  const conflicts = draft ? conflictingMemories(draft, memories, now) : [];
  const collection = useMemo(
    () =>
      candidate ? suggestions : memories.filter((m) => inLayer(m, layer, now)),
    [candidate, suggestions, memories, layer, now],
  );
  const visible = useMemo(
    () =>
      collection.filter(
        (memory) =>
          (!category || (memory.category ?? "other") === category) &&
          [memory.title, memory.body, memory.source?.title].some((value) =>
            value?.toLowerCase().includes(search),
          ),
      ),
    [collection, category, search],
  );

  function select(memory: Memory | null) {
    if (busy) return;
    const saved = memories.find((m) => m.id === draft?.id);
    if (
      draft &&
      (days !== initialDays ||
        draft.title !== (saved?.title ?? "") ||
        draft.body !== (saved?.body ?? "") ||
        (saved &&
          (draft.category ?? "other") !== (saved.category ?? "other"))) &&
      !window.confirm(t("graph.discard"))
    )
      return;
    setHighlight(undefined);
    const period =
      memory && !memories.some((m) => m.id === memory.id)
        ? !memory.source && layer === "short"
          ? 7
          : suggestedDays(memory)
        : null;
    setInitialDays(period);
    setDays(period);
    setDraft(memory);
    setFeedback("");
    setConfirmDelete(false);
    return true;
  }

  function open(memory: Memory) {
    select(candidate ? { ...memory, id: crypto.randomUUID() } : memory);
  }
  function create(id: MemoryCategory | "") {
    select({
      id: crypto.randomUUID(),
      title: "",
      body: "",
      category: id || "other",
    });
  }

  async function persist(next: Memory[], message: string) {
    setBusy(true);
    try {
      await saveMemories(next);
      setWriteFailed(false);
      setFeedback(message);
      setCandidate(false);
      setCategory("");
      setQuery("");
    } catch {
      setWriteFailed(true);
      setFeedback(t("memory.failedWrite"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="memory-workspace">
      <div
        className="memory-view-switch"
        role="group"
        aria-label={t("memory.views")}
      >
        <button
          type="button"
          aria-pressed={view === "brain"}
          onClick={() => onViewChange("brain")}
        >
          <Brain size={16} /> {t("memory.brain")}
        </button>
        <button
          type="button"
          aria-pressed={view === "sources"}
          onClick={() => onViewChange("sources")}
        >
          {t("memory.local")}
        </button>
      </div>
      {(sourcesOpened || view === "sources") && (
        <div hidden={view !== "sources"}>
          <AgentMemorySources
            initialSession={initialSession}
            onCapture={(capture) => {
              if (select({ id: crypto.randomUUID(), ...capture }))
                onViewChange("brain");
            }}
          />
        </div>
      )}
      <div hidden={view !== "brain"}>
        <div className="memory-panel">
          <section className="memory-list" aria-label={t("memory.list")}>
            <div className="memory-toolbar memory-modes">
              <button
                type="button"
                aria-pressed={!candidate}
                onClick={() => {
                  setCandidate(false);
                  setCategory("");
                  setQuery("");
                }}
              >
                {t("graph.library")} · {memories.length}
              </button>
              <button
                type="button"
                aria-pressed={candidate}
                onClick={() => {
                  setCandidate(true);
                  setCategory("");
                  setQuery("");
                }}
              >
                {t("graph.candidates")}
              </button>
            </div>
            {!candidate && (
              <div className="layer-tabs">
                {layers.map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={layer === key}
                    onClick={() => {
                      setLayer(key);
                      setCategory("");
                      setQuery("");
                    }}
                  >
                    {t("layers." + key)}
                    <b>{memories.filter((m) => inLayer(m, key, now)).length}</b>
                  </button>
                ))}
              </div>
            )}
            <div className="memory-toolbar">
              <label className="memory-search">
                <Search size={15} aria-hidden="true" />
                <input
                  aria-label={t("memory.search")}
                  placeholder={t("memory.search")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <button type="button" onClick={() => create(category)}>
                <Plus size={15} /> {t("memory.new")}
              </button>
            </div>
            <select
              className="memory-category-filter"
              aria-label={t("memory.filter")}
              value={category}
              onChange={(event) =>
                setCategory(event.target.value as MemoryCategory | "")
              }
            >
              <option value="">{t("memory.allCategories")}</option>
              {MEMORY_CATEGORY_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(`memory.category.${id}`)}
                </option>
              ))}
            </select>
            <ul>
              {visible.map((memory) => (
                <li key={memory.id}>
                  <button
                    type="button"
                    aria-pressed={draft?.id === memory.id}
                    onMouseEnter={() => setHighlight(memory.id)}
                    onMouseLeave={() => setHighlight(undefined)}
                    onClick={() => open(memory)}
                  >
                    <span
                      className="memory-row-icon"
                      style={{
                        color: memoryColor(memory.category),
                        background: memoryColor(memory.category) + "1a",
                      }}
                      aria-hidden="true"
                    >
                      <Brain size={16} />
                    </span>
                    <span className="memory-row-text">
                      <strong>{memory.title}</strong>
                      <small>
                        {!candidate && (
                          <>{t("layers." + layerOf(memory, now))} · </>
                        )}
                        {t(`memory.category.${memory.category ?? "other"}`)} ·{" "}
                        {memory.body}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!draft && feedback && <p role="status">{feedback}</p>}
            {!visible.length && (
              <p>
                {search || candidate || category || memories.length > 0
                  ? t("memory.noMatches")
                  : t("memory.empty")}
              </p>
            )}
          </section>
          {draft ? (
            <form
              className="memory-editor"
              onSubmit={(event) => {
                event.preventDefault();
                const memory = {
                  ...draft,
                  correctedAt:memories.some(m=>m.id===draft.id && m.body!==draft.body.trim()) ? Date.now() : draft.correctedAt,
                  expiresAt:
                    days === null
                      ? draft.expiresAt
                      : days === 0
                        ? undefined
                        : days < 0
                          ? Date.now()
                          : Date.now() + days * DAY,
                  title: draft.title.trim(),
                  body: draft.body.trim(),
                };
                if (!memory.title || !memory.body) return;
                setDays(null);
                setInitialDays(null);
                setLayer(
                  layerOf(memory, Date.now()) === "archive"
                    ? "archive"
                    : "active",
                );
                setDraft(memory);
                setConfirmDelete(false);
                void persist(
                  [memory, ...memories.filter(({ id }) => id !== memory.id)],
                  t("memory.saved"),
                );
              }}
            >
              <button
                type="button"
                className="memory-back"
                disabled={busy}
                onClick={() => select(null)}
              >
                ← {t("graph.back")}
              </button>
              <label>
                {t("memory.title")}
                <input
                  required
                  maxLength={120}
                  value={draft.title}
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </label>
              <label>
                {t("memory.categoryLabel")}
                <select
                  value={draft.category ?? "other"}
                  onChange={(event) => {
                    const changed = {
                      ...draft,
                      category: event.target.value as MemoryCategory,
                    };
                    if (
                      !memories.some((m) => m.id === draft.id) &&
                      days === initialDays
                    ) {
                      const next =
                        layer === "short" && !changed.source
                          ? 7
                          : suggestedDays(changed);
                      setDays(next);
                      setInitialDays(next);
                    }
                    setDraft(changed);
                  }}
                >
                  {MEMORY_CATEGORY_IDS.map((id) => (
                    <option key={id} value={id}>
                      {t(`memory.category.${id}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("layers.period")}
                <select
                  value={days ?? (draft.expiresAt != null ? "keep" : 0)}
                  onChange={(e) =>
                    setDays(
                      e.target.value === "keep" ? null : Number(e.target.value),
                    )
                  }
                >
                  {draft.expiresAt != null && (
                    <option value="keep">
                      {t("layers." + layerOf(draft, now))} ·{" "}
                      {new Date(draft.expiresAt).toLocaleString()}
                    </option>
                  )}
                  <option value="0">{t("layers.long")}</option>
                  {[1, 7, 30, 90].map((n) => (
                    <option key={n} value={n}>
                      {t("layers.days", { count: n })}
                    </option>
                  ))}
                  <option value="-1">{t("layers.archive")}</option>
                </select>
                <small>{t("layers.hint")}</small>
              </label>
              <label>关联项目<select value={draft.projectPath??""} onChange={e=>setDraft({...draft,projectPath:e.target.value||undefined})}>
                <option value="">未关联</option>{projects.map(p=><option key={p.id} value={p.path}>{p.name}</option>)}
              </select></label>
              <p className="memory-origin">{draft.source ? draft.source.path : "手动记录"} · 引用 {draft.references??0} 次
                {draft.lastReferencedAt && " · 最近引用 "+new Date(draft.lastReferencedAt).toLocaleString()}
                {draft.correctedAt && " · 最近纠正 "+new Date(draft.correctedAt).toLocaleString()}</p>
              {!!conflicts.length && <details open><summary>可能冲突 · {conflicts.length} 条同名记忆内容不同</summary>
                {conflicts.map(m=><p key={m.id} className="memory-origin">{m.body}</p>)}</details>}
              {draft.source && (
                <p className="memory-origin" title={draft.source.path}>
                  {t("memory.origin", {
                    agent: agentName(draft.source.agent),
                    title: draft.source.title,
                  })}
                  {draft.source.message &&
                    ` · ${t("memory.sourceMessage", { number: draft.source.message })}`}
                </p>
              )}
              <label>
                {t("memory.content")}
                <textarea
                  required
                  value={draft.body}
                  onChange={(event) =>
                    setDraft({ ...draft, body: event.target.value })
                  }
                />
              </label>
              <div className="memory-actions">
                <button
                  type="submit"
                  disabled={busy || !draft.title.trim() || !draft.body.trim()}
                >
                  {t("memory.save")}
                </button>
                {memories.some(({ id }) => id === draft.id) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!confirmDelete) return setConfirmDelete(true);
                      setDraft(null);
                      setConfirmDelete(false);
                      void persist(
                        memories.filter(({ id }) => id !== draft.id),
                        t("memory.deleted"),
                      );
                    }}
                  >
                    <Trash2 size={14} />{" "}
                    {confirmDelete
                      ? t("common.confirmDelete")
                      : t("common.delete")}
                  </button>
                )}
              </div>
              {memories.some(m=>m.id===draft.id) && inLayer(draft,"active",now) && <button className="chip" type="button" disabled={busy} onClick={()=>{setDays(-1);setFeedback("保存后归档，将不再参与引用。")}}>遗忘并归档</button>}
              {feedback && (
                <p role={writeFailed ? "alert" : "status"}>{feedback}</p>
              )}
            </form>
          ) : (
            view === "brain" && (
              <MemoryGraph
                memories={visible}
                collection={collection}
                category={category}
                candidate={candidate}
                highlight={highlight}
                open={open}
                filter={(id) =>
                  !memories.length && !candidate && id
                    ? create(id)
                    : setCategory(id)
                }
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}
