import { useState } from "react";
import { Brain, Plus, Search, Trash2 } from "lucide-react";
import { safeStorageGet, safeStorageSet } from "@/lib/safeLocalStorage";
import "./memoryPanel.css";

const STORAGE_KEY = "intentloom.memories";
type Memory = { id: string; title: string; body: string };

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

export function MemoryPanel() {
  const [memories, setMemories] = useState(loadMemories);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Memory | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [writeFailed, setWriteFailed] = useState(false);
  const search = query.trim().toLowerCase();
  const visible = memories.filter(({ title, body }) => `${title}\n${body}`.toLowerCase().includes(search));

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
    setFeedback(success ? message : "无法写入本机存储，记忆未更改。");
    if (success) setMemories(next);
    return success;
  }

  return <div className="memory-panel">
    <section className="memory-list" aria-label="记忆列表">
      <div className="memory-toolbar">
        <label><Search size={15} /><input aria-label="搜索记忆" placeholder="搜索记忆" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <button type="button" onClick={() => select({ id: crypto.randomUUID(), title: "", body: "" })}><Plus size={15} /> 新建</button>
      </div>
      <ul>
        {visible.map((memory) => <li key={memory.id}>
          <button type="button" aria-pressed={draft?.id === memory.id} onClick={() => select(memory)}>
            <strong>{memory.title}</strong><small>{memory.body}</small>
          </button>
        </li>)}
      </ul>
      {!visible.length && <p>{search ? "没有匹配的记忆" : "还没有记忆"}</p>}
    </section>
    {draft ? <form className="memory-editor" onSubmit={(event) => {
      event.preventDefault();
      const memory = { ...draft, title: draft.title.trim(), body: draft.body.trim() };
      if (!memory.title || !memory.body) return;
      if (persist([memory, ...memories.filter(({ id }) => id !== memory.id)], "已保存到本机")) {
        setDraft(memory);
        setConfirmDelete(false);
      }
    }}>
      <label>标题<input required maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>内容<textarea required value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label>
      <div className="memory-actions">
        <button type="submit" disabled={!draft.title.trim() || !draft.body.trim()}>保存记忆</button>
        {memories.some(({ id }) => id === draft.id) && (
          <button type="button" onClick={() => {
            if (!confirmDelete) return setConfirmDelete(true);
            if (persist(memories.filter(({ id }) => id !== draft.id), "已删除")) {
              setDraft(null);
              setConfirmDelete(false);
            }
          }}><Trash2 size={14} /> {confirmDelete ? "确认删除" : "删除"}</button>
        )}
      </div>
      {feedback && <p role={writeFailed ? "alert" : "status"}>{feedback}</p>}
    </form> : <div className="memory-empty">
      <Brain size={28} aria-hidden="true" />
      <p>保存常用偏好、项目约定或需要长期保留的笔记。</p>
      {feedback && <p role="status">{feedback}</p>}
    </div>}
  </div>;
}
