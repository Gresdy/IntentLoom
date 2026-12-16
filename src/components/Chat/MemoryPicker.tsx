import { useState } from "react";
import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { saveMemories, useWorkspaceStorage } from "@/lib/workspaceStorage";
import { inLayer, layerOf, useMemoryTime } from "@/lib/memoryLayers";

export function MemoryPicker({ insert }: { insert: (value: string) => void }) {
  const { t } = useWorkspaceTranslation();
  const records = useWorkspaceStorage((s) => s.memories);
  const now = useMemoryTime(records);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = records.filter(
    (m) =>
      inLayer(m, "active", now) &&
      words.every((word) =>
        [
          m.title,
          m.body,
          m.source?.title,
          t("memory.category." + (m.category ?? "other")),
        ].some((v) => v?.toLowerCase().includes(word)),
      ),
  );
  return (
    <div className="composer-add-panel composer-timer recall-menu">
      <input
        autoFocus
        placeholder={t("memory.search")}
        aria-label={t("memory.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <small>{t("layers.review")}</small>
      {!matches.length && <small>{t("memory.noMatches")}</small>}
      {matches.map((m) => (
        <button
          type="button"
          key={m.id}
          onClick={() => {
            if (!inLayer(m, "active", Date.now())) return;
            insert("【" + m.title + "】\n" + m.body);
            void saveMemories(useWorkspaceStorage.getState().memories.map(item =>
              item.id === m.id ? {...item, references:(item.references ?? 0)+1,lastReferencedAt:Date.now()} : item
            )).catch(() => { /* Workspace save failures surface in the global banner. */ });
          }}
        >
          <strong>{m.title}</strong>
          <small>
            {t("layers." + layerOf(m, now))} · {m.body.slice(0, 72)}
          </small>
        </button>
      ))}
    </div>
  );
}
