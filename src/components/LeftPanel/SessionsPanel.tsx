import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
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

export function SessionsPanel({ onResume, onDelete, onRename, onBrowseLocal, running }: SessionsPanelProps) {
  const { t, i18n } = useWorkspaceTranslation();
  const updatedLabel = new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const sessionTitle = (session: Conversation) => session.name || t("sessions.untitled");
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
    <section className="session-manager" aria-label={t("sessions.title")}>
      <header className="session-manager__heading">
        <div>
          <h2>{t("sessions.title")}</h2>
          <p>{t("sessions.count", { amount: query ? `${filtered.length} / ${conversations.length}` : conversations.length })}</p>
        </div>
        {onBrowseLocal && <button type="button" className="chip" onClick={onBrowseLocal}>{t("sessions.local")} <ArrowUpRight size={14} /></button>}
      </header>
      <label className="session-manager__search">
        <Search size={15} aria-hidden="true" />
        <input aria-label={t("sessions.search")} placeholder={t("sessions.placeholder")} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {running && <p className="session-manager__note" role="status">{t("sessions.running")}</p>}
      {filtered.length === 0 ? (
        <p className="session-manager__note">{query ? t("sessions.noMatches") : t("sessions.empty")}</p>
      ) : (
        <ul className="session-list" aria-label={t("sessions.list")}>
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
                    <input aria-label={t("sessions.name")} autoFocus value={editing.title} onChange={(event) => setEditing({ id: session.id, title: event.target.value })} onKeyDown={(event) => {
                      if (event.key !== "Escape") return;
                      event.preventDefault();
                      setEditing(undefined);
                    }} />
                    <button type="submit" className="chip" disabled={running || !editing.title.trim()}>{t("common.save")}</button>
                    <button type="button" className="chip" onClick={() => setEditing(undefined)}>{t("common.cancel")}</button>
                  </form>
                ) : (
                  <button type="button" className="session-row__open" onClick={() => onResume(session.id)} disabled={running}>
                    <MessageSquare size={16} className="ilo-fg-dim session-row__icon" />
                    <span className="session-row__body">
                      <strong className="session-row__title" title={title}>{title}</strong>
                      <small className="session-row__preview" title={workspace}>{agentName(agent)} · {t("sessions.messages", { count: session.messages.length })}{workspace && ` · ${workspace}`}</small>
                      {Number.isFinite(updated.getTime()) && <time className="session-row__preview" dateTime={updated.toISOString()}>{updatedLabel.format(updated)}</time>}
                    </span>
                  </button>
                )}
                <button type="button" className="chip chip--icon" title={t("sessions.renameTitle")} aria-label={t("sessions.rename", { title })} disabled={running} onClick={() => setEditing({ id: session.id, title })}><Pencil size={14} /></button>
                <button type="button" className="chip chip--icon session-row__delete" title={t("sessions.deleteTitle")} aria-label={t("sessions.delete", { title })} disabled={running} onClick={() => setPendingDelete(session)}><Trash2 size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        isOpen={!!pendingDelete}
        title={t("sessions.deleteTitle")}
        message={pendingDelete ? t("sessions.deleteDescription", { title: sessionTitle(pendingDelete) }) : ""}
        confirmText={t("common.delete")}
        variant="danger"
        onClose={() => setPendingDelete(undefined)}
        onConfirm={() => { if (pendingDelete && !running) onDelete(pendingDelete.id); }}
      />
    </section>
  );
}
