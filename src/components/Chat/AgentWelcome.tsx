import { ArrowUpRight, Bot, FolderOpen, History } from "lucide-react";
import { AGENT_TAB_ICON } from "../Topbar/AgentTabIcon";
import { useAgentStore } from "@/lib/useAgents";
import { useConversationStore } from "@/stores/conversationStore";
import type { AppId } from "@/shared/types";
import { getAgentMeta } from "./AgentBadge";

const tasks: Record<string, string[]> = {
  claude: ["梳理项目架构，画出核心模块的依赖关系", "审查最近的变更，按影响列出风险", "找出重复逻辑，给出分步重构方案"],
  codex: ["复现最近的测试失败并定位原因", "为当前模块补充边界条件测试", "检查未提交的改动，建议提交说明"],
  gemini: ["阅读项目文档，整理新成员上手指南", "对比两种实现，解释性能差异", "把需求文档整理成可验收的任务清单"],
  opencode: ["检查本地开发环境和启动配置", "追踪一次请求经过的文件与函数", "分析构建日志，列出最小修复步骤"],
  openclaw: ["设计每天早上九点的工作简报", "把日常巡检整理成自动化步骤", "整理本周待办，按截止时间排序"],
  hermes: ["把这次任务整理成可复用的技能", "复盘上次工作，提炼常见错误与修正", "拆解复杂目标，列出每一步的验收条件"],
};

export function AgentWelcome({ id, label, onPrompt, onPickWorkspace, onResume }: {
  id: string;
  label: string;
  onPrompt: (text: string) => void;
  onPickWorkspace: () => void;
  onResume: (id: string) => void;
}) {
  const Icon = AGENT_TAB_ICON[id as AppId] ?? Bot;
  const { color } = getAgentMeta(id);
  const available = useAgentStore(s => s.agents.find(a => a.id === id)?.available ??
    (s.lastLoadedAt === null ? undefined : false));
  const chats = useConversationStore(s => s.conversations);
  const recent = chats.filter(c => (c.metadata?.agentId ?? "claude") === id && c.messages.length)
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  return (
    <section className="welcome" aria-label={label + " 新对话"}>
      <div className="welcome__body">
        <div className="welcome__logo" style={{ background: color + "16", color }}><Icon size={34} /></div>
        <h1>{label}</h1>
        <div className="welcome__status">
          <span style={{ background: available == null ? "var(--fg-faint)" : available ? "var(--ok)" : "var(--err)" }} />
          {available == null ? "正在检测本地引擎" : available ? "已安装" : "未安装或不可用"}
          <button type="button" onClick={onPickWorkspace}><FolderOpen size={14} />打开项目</button>
        </div>
        <div className="welcome__list">
          <h2>开始新任务</h2>
          {(tasks[id] ?? ["梳理当前项目的主要功能"]).map(prompt =>
            <button key={prompt} type="button" title="填入输入框" onClick={() => onPrompt(prompt)}>
              <span>{prompt}</span><ArrowUpRight size={15} />
            </button>)}
        </div>
        {recent.length > 0 && <div className="welcome__list welcome__recent">
          <h2>最近的 {label} 对话</h2>
          {recent.map(chat => <button key={chat.id} type="button" onClick={() => onResume(chat.id)}>
            <History size={14} /><span>{chat.name}</span>
            <time>{new Date(chat.updatedAt).toLocaleDateString("zh-CN")}</time>
          </button>)}
        </div>}
      </div>
    </section>
  );
}
