import { useEffect, useState } from "react";
import type { Memory } from "./workspaceStorage";

export const DAY = 86400000;
export const layers = ["active", "short", "long", "archive"] as const;
export type Layer = (typeof layers)[number];

export function layerOf(m: Memory, now: number): Exclude<Layer, "active"> {
  if (m.expiresAt == null) return "long";
  return Number.isFinite(m.expiresAt) && m.expiresAt > now
    ? "short"
    : "archive";
}
export function inLayer(m: Memory, layer: Layer, now: number) {
  const actual = layerOf(m, now);
  return layer === "active" ? actual !== "archive" : actual === layer;
}
export function suggestedDays(m: Memory) {
  if (/(?:长期|今后都|始终|永久|always|permanent)/i.test(m.body)) return 0;
  if (/(?:今天|本次|这次|临时|仅限本轮|today|this time)/i.test(m.body))
    return 1;
  if (m.category === "task" || /(?:本周|下周|近期|this week)/i.test(m.body))
    return 7;
  return 0;
}
export function useMemoryTime(records: Memory[]) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const next = records.reduce(
      (min, m) =>
        m.expiresAt && m.expiresAt > now ? Math.min(min, m.expiresAt) : min,
      Infinity,
    );
    const timer = Number.isFinite(next)
      ? window.setTimeout(
          refresh,
          Math.min(2147483647, Math.max(1, next - Date.now())),
        )
      : undefined;
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [records, now]);
  return now;
}

export function conflictingMemories(draft:Memory, records: Memory[], now:number) {
  const key=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
  return records.filter(m=>m.id!==draft.id && inLayer(m,"active",now) &&
    m.projectPath===draft.projectPath && key(m.title)===key(draft.title) && key(m.body)!==key(draft.body));
}
