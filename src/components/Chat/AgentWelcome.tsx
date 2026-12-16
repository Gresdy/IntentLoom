import { useEffect, useRef, useState } from "react";
import { ChevronDown, Bot, FolderOpen, History, Check } from "lucide-react";
import { AGENT_TAB_ICON } from "../Topbar/AgentTabIcon";
import { useAgentStore } from "@/lib/useAgents";
import { useConversationStore } from "@/stores/conversationStore";
import type { AppId } from "@/shared/types";
import "./agentWelcome.css";

const tasks: Record<string, string[]> = {
  claude: [
    "梳理项目架构，画出核心模块的依赖关系",
    "审查最近的变更，按影响列出风险",
    "找出重复逻辑，给出分步重构方案",
  ],
  codex: [
    "复现最近的测试失败并定位原因",
    "为当前模块补充边界条件测试",
    "检查未提交的改动，建议提交说明",
  ],
  gemini: [
    "阅读项目文档，整理新成员上手指南",
    "对比两种实现，解释性能差异",
    "把需求文档整理成可验收的任务清单",
  ],
  opencode: [
    "检查本地开发环境和启动配置",
    "追踪一次请求经过的文件与函数",
    "分析构建日志，列出最小修复步骤",
  ],
  openclaw: [
    "设计每天早上九点的工作简报",
    "把日常巡检整理成自动化步骤",
    "整理本周待办，按截止时间排序",
  ],
  hermes: [
    "把这次任务整理成可复用的技能",
    "复盘上次工作，提炼常见错误与修正",
    "拆解复杂目标，列出每一步的验收条件",
  ],
};

type AgentOption = { id: AppId; label: string; disabled?: boolean };
export function AgentWelcome({
  id,
  label,
  agents,
  onSwitch,
  onPrompt,
  onPickWorkspace,
  onResume,
  cwd,
  children,
}: {
  id: string;
  label: string;
  agents: AgentOption[];
  onSwitch: (id: AppId) => void;
  onPrompt: (text: string) => void;
  onPickWorkspace: () => void;
  onResume: (id: string) => void;
  cwd?: string | null;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const registry = useAgentStore((s) => s.agents);
  const loaded = useAgentStore((s) => s.lastLoadedAt !== null);
  const chats = useConversationStore((s) => s.conversations);
  const recent = chats
    .filter(
      (c) => (c.metadata?.agentId ?? "claude") === id && c.messages.length,
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 3);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const active = agents.find((a) => a.id === id);
  const pinned = agents.slice(0, 3);
  if (active && !pinned.includes(active)) pinned.push(active);
  function option(agent: AgentOption, extra = false) {
    const Icon = AGENT_TAB_ICON[agent.id] ?? Bot;
    const missing =
      loaded && !registry.find((a) => a.id === agent.id)?.available;
    const status = missing ? "未安装" : loaded ? "已安装" : "正在检测";
    return (
      <button
        type="button"
        key={agent.id}
        aria-pressed={agent.id === id}
        disabled={agent.disabled || missing}
        title={agent.label + " · " + status}
        onClick={() => {
          onSwitch(agent.id);
          setOpen(false);
        }}
      >
        <Icon size={18} />
        <span>{agent.label}</span>
        {(missing || extra) && <small>{status}</small>}
        {extra && agent.id === id && <Check size={13} />}
      </button>
    );
  }
  return (
    <section className="welcome" aria-label={label + " 新对话"}>
      <div className="welcome__body">
        <h1>Hi，今天有什么安排？</h1>
        <div className="welcome-agents" role="group" aria-label="选择 Agent">
          {pinned.map((a) => option(a))}
          <div className="welcome-more" ref={menu}>
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
            >
              更多 <ChevronDown size={13} />
            </button>
            {open && (
              <div className="welcome-options">
                {agents.slice(3).map((a) => option(a, true))}
              </div>
            )}
          </div>
        </div>
        <div className="welcome-composer">
          {children}
          <button
            type="button"
            className="welcome-folder"
            title={cwd || "打开项目"}
            aria-label={cwd ? "工作目录 " + cwd : "打开项目"}
            onClick={onPickWorkspace}
          >
            <FolderOpen size={14} />
            <span>
              {cwd?.split(/[\\/]/).filter(Boolean).pop() ||
                cwd ||
                "在项目中工作"}
            </span>
            <ChevronDown size={12} />
          </button>
        </div>
        <div className="welcome__list">
          <h2>试试这些指令</h2>
          {(tasks[id] ?? ["梳理当前项目的主要功能"]).map((prompt) => (
            <button
              key={prompt}
              type="button"
              title="填入输入框"
              onClick={() => onPrompt(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
        {recent.length > 0 && (
          <details key={id} className="welcome__recent">
            <summary>
              <History size={14} />
              最近的 {label} 对话
              <ChevronDown size={12} />
            </summary>
            {recent.map((chat) => (
              <button
                type="button"
                key={chat.id}
                onClick={() => onResume(chat.id)}
              >
                <span>{chat.name}</span>
                <time>
                  {new Date(chat.updatedAt).toLocaleDateString("zh-CN")}
                </time>
              </button>
            ))}
          </details>
        )}
      </div>
    </section>
  );
}
