import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import * as Select from "@radix-ui/react-select";
import { Bot, Check, ChevronDown, Layers3 } from "lucide-react";
import { AGENT_TAB_ICON } from "@/components/Topbar/AgentTabIcon";

export function MemoryAgentSelect({
  value,
  onChange,
  agents,
  counts,
}: {
  value: string;
  onChange: (agent: string) => void;
  agents: Record<string, string>;
  counts?: ReadonlyMap<string, number>;
}) {
  const { t } = useWorkspaceTranslation();
  const countFor = (id: string) => id === "all"
    ? Array.from(counts?.values() ?? []).reduce((sum, count) => sum + count, 0)
    : counts?.get(id) ?? 0;
  const ids = new Set([...Object.keys(agents), ...(counts?.keys() ?? [])]);
  const options = [...ids].map((id) => [id, agents[id] ?? id]);
  if (counts) options.sort(([a, aLabel], [b, bLabel]) => countFor(b) - countFor(a) || aLabel.localeCompare(bLabel));
  options.unshift(["all", t("sources.all")]);
  return <Select.Root value={value || "all"} onValueChange={(id) => onChange(id === "all" ? "" : id)}>
    <Select.Trigger className="memory-agent-trigger" aria-label={t("sources.filter")}>
      <Select.Value />
      <Select.Icon><ChevronDown size={14} /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="memory-agent-menu" position="popper" sideOffset={6} collisionPadding={12}>
        <Select.Viewport className="memory-agent-options">
          {options.map(([id, label]) => {
            const Icon = id === "all" ? Layers3 : AGENT_TAB_ICON[id as keyof typeof AGENT_TAB_ICON] ?? Bot;
            return <Select.Item key={id} value={id} className="memory-agent-option" textValue={label}>
              <Select.ItemText><span className="memory-agent-label"><Icon size={16} /><span>{label}</span>{counts && <span className="memory-agent-count">{countFor(id)}</span>}</span></Select.ItemText>
              <Select.ItemIndicator className="memory-agent-check"><Check size={15} /></Select.ItemIndicator>
            </Select.Item>;
          })}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
