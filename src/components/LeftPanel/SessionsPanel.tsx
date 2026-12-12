import { useState } from "react";
import { ArrowUpRight, MessageSquare, Pencil, Search, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/common/Dialog";
import { useConversationStore } from "@/stores/conversationStore";
import type { Conversation } from "@/types/message";
import { agentName } from "./AgentMemorySources";

interface SessionsPanelProps {
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onBrowseLocal?: () => void;
  running?: boolean;
}

const updatedLabel = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const sessionTitle = (session: Conversation) => session.name || "未命名对话";

export function SessionsPanel({ onResume, onDelete, onRename, onBrowseLocal, running }: SessionsPanelProps) {
  const conversations = useConversationStore((state) => state.conversations);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ id: string; title: string }>();
  const [pendingDelete, setPendingDelete] = useState<Conversation>();
  const query = search.trim().toLowerCase();
  const filtered = conversations.filter((session) => {
    const agent = agentName(session.metadata?.agentId ?? "claude");
    return !query || [sessionTitle(session), session.messages[0]?.content, session.metadata?.workspace, agent]
      .some((value) => value?.toLowerCase().includes(query));
  }).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <section className="session-manager" aria-label="应用内会话">
      <header className="session-manager__heading">
        <div>
          <h2>应用内会话</h2>
          <p>{query ? `${filtered.length} / ${conversations.length}` : conversations.length} 条会话</p>
        </div>
        {onBrowseLocal && <button type="button" className="chip" onClick={onBrowseLocal}>本地 Agent 记录 <ArrowUpRight size={14} /></button>}
      </header>
      <label className="session-manager__search">
        <Search size={15} aria-hidden="true" />
        <input aria-label="搜索会话" placeholder="搜索标题、Agent、项目或首条消息" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {running && <p className="session-manager__note" role="status">当前会话运行中，结束后可管理历史会话。</p>}
      {filtered.length === 0 ? (
        <p className="session-manager__note">{query ? "没有匹配的会话" : "暂无应用内会话"}</p>
      ) : (
        <ul className="session-list" aria-label="会话列表">
          {filtered.map((session) => {
            const title = sessionTitle(session);
            const agent = session.metadata?.agentId ?? "claude";
            const workspace = session.metadata?.workspace;
            const updated = new Date(session.updatedAt || session.createdAt);
            return (
              <li key={session.id} className="session-row">
                {editing?.id === session.id ? (
                  <form className="session-row__edit" onSubmit={(event) => {
                    event.preventDefault();
                    if (running || !editing.title.trim()) return;
                    onRename(session.id, editing.title.trim());
                    setEditing(undefined);
                  }}>
                    <input aria-label="会话名称" autoFocus value={editing.title} onChange={(event) => setEditing({ id: session.id, title: event.target.value })} onKeyDown={(event) => {
                      if (event.key !== "Escape") return;
                      event.preventDefault();
                      setEditing(undefined);
                    }} />
                    <button type="submit" className="chip" disabled={running || !editing.title.trim()}>保存</button>
                    <button type="button" className="chip" onClick={() => setEditing(undefined)}>取消</button>
                  </form>
                ) : (
                  <button type="button" className="session-row__open" onClick={() => onResume(session.id)} disabled={running}>
                    <MessageSquare size={16} className="ilo-fg-dim session-row__icon" />
                    <span className="session-row__body">
                      <strong className="session-row__title" title={title}>{title}</strong>
                      <small className="session-row__preview" title={workspace}>{agentName(agent)} · {session.messages.length} 条消息{workspace && ` · ${workspace}`}</small>
                      {Number.isFinite(updated.getTime()) && <time className="session-row__preview" dateTime={updated.toISOString()}>{updatedLabel.format(updated)}</time>}
                    </span>
                  </button>
                )}
                <button type="button" className="chip chip--icon" title="重命名会话" aria-label={`重命名 ${title}`} disabled={running} onClick={() => setEditing({ id: session.id, title })}><Pencil size={14} /></button>
                <button type="button" className="chip chip--icon session-row__delete" title="删除会话" aria-label={`删除 ${title}`} disabled={running} onClick={() => setPendingDelete(session)}><Trash2 size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        isOpen={!!pendingDelete}
        title="删除会话"
        message={pendingDelete ? `确定删除“${sessionTitle(pendingDelete)}”及其消息？此操作无法撤销。` : ""}
        confirmText="删除"
        variant="danger"
        onClose={() => setPendingDelete(undefined)}
        onConfirm={() => { if (pendingDelete && !running) onDelete(pendingDelete.id); }}
      />
    </section>
  );
}
