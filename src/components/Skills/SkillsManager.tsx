import { useState, type ReactNode } from "react";
import { AppProvider, useApp } from "@/skills/context/AppContext";
import { createPortal } from "react-dom";
import { toast, Toaster } from "sonner";
import { ThemeProvider } from "@/skills/context/ThemeContext";
import { MySkills } from "@/skills/views/MySkills";
import { InstallSkills } from "@/skills/views/InstallSkills";
import { AddProjectDialog } from "@/skills/components/AddProjectDialog";
import { ProjectDetail } from "@/skills/views/ProjectDetail";
import { WorkspaceView } from "@/skills/views/WorkspaceView";
import { CODING_WORKSPACE_CONFIG, LOBSTER_WORKSPACE_CONFIG } from "@/skills/views/workspaceConfigs";
import { Dashboard } from "@/skills/views/Dashboard";
import { Settings } from "@/skills/views/Settings";
import { TEXT_SIZE_SCALE_MAP } from "@/skills/lib/textScale";
import { useThemeStore } from "@/stores/useThemeStore";
import { I18nextProvider } from "react-i18next";
import skillsI18n from "@/skills/i18n";
import { SettingsPanelBoundary } from "@/components/layout/SettingsPanelBoundary";
import { Sparkles, Library, Download, ChartLine, Cog, HardDrive, ArrowLeft, FolderOpen, Plus, Bot } from "lucide-react";
// Scoped design-token bridge from the migrated skills-manager.
import "@/skills/index.css";

type SkillsTab = "library" | "install" | "projects" | "agents" | "dashboard" | "settings";

const TAB_ITEMS: { id: SkillsTab; label: string; icon: ReactNode }[] = [
  { id: "library", label: "Skills 库", icon: <Library size={14} /> },
  { id: "install", label: "安装", icon: <Download size={14} /> },
  { id: "agents", label: "Agent 工作区", icon: <Bot size={14} /> },
  { id: "projects", label: "项目", icon: <FolderOpen size={14} /> },
  { id: "dashboard", label: "总览", icon: <ChartLine size={14} /> },
  { id: "settings", label: "设置", icon: <Cog size={14} /> },
];

function SkillsProjects() {
  const { projects, refreshProjects } = useApp();
  const [projectId, setProjectId] = useState<string>();
  const [adding, setAdding] = useState(false);
  if (projectId) return <>
    <button type="button" className="chip m-3 inline-flex items-center gap-2" onClick={() => setProjectId(undefined)}><ArrowLeft size={14} /> 返回项目</button>
    <ProjectDetail key={projectId} projectId={projectId} onExit={() => setProjectId(undefined)} />
  </>;

  return <section className="space-y-4 p-5" aria-label="Skills 项目">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">项目 Skills</h2>
      <button type="button" className="chip inline-flex items-center gap-2" onClick={() => setAdding(true)}><Plus size={14} /> 添加项目</button>
    </header>
    {projects.length ? <ul className="grid gap-2">
      {projects.map((project) => <li key={project.id}>
        <button type="button" className="flex w-full items-center gap-3 rounded-lg border border-border-subtle bg-bg-soft p-3 text-left hover:border-accent" onClick={() => setProjectId(project.id)}>
          <FolderOpen size={18} className="ilo-fg-accent shrink-0" />
          <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{project.name}</strong><small title={project.path} className="block truncate text-fg-dim">{project.path}</small></span>
          <span className="shrink-0 text-xs text-fg-dim">{project.skill_count} 个 Skills</span>
        </button>
      </li>)}
    </ul> : <p className="text-sm text-fg-dim">添加一个项目后，可以查看和管理项目目录里的 Skills。</p>}
    <AddProjectDialog open={adding} onAdded={refreshProjects} onClose={() => setAdding(false)} />
  </section>;
}

function SkillsAgents() {
  const [group, setGroup] = useState<"coding" | "lobster">("coding");
  const [agent, setAgent] = useState<string>();
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2" role="group" aria-label="工作区类型">
      <button type="button" className="chip" aria-pressed={group === "coding"} onClick={() => { setAgent(undefined); setGroup("coding"); }}>编码 Agent</button>
      <button type="button" className="chip" aria-pressed={group === "lobster"} onClick={() => { setAgent(undefined); setGroup("lobster"); }}>桌面 Agent</button>
      {agent && <button type="button" className="chip" onClick={() => setAgent(undefined)}>全部 Agent</button>}
    </div>
    <WorkspaceView key={group} config={group === "coding" ? CODING_WORKSPACE_CONFIG : LOBSTER_WORKSPACE_CONFIG} selectedAgent={agent} onSelectAgent={setAgent} />
  </>;
}

function SkillsContent() {
  const [tab, setTab] = useState<SkillsTab>("library");
  const [scanning, setScanning] = useState(false);
  // AppProvider exposes a scanLocalSkills helper that walks the standard
  // agent skill dirs (~/.claude/skills, ~/.hermes/skills, …) and writes
  // results into the discovered_skills table. AppContext's
  // refreshManagedSkills is called after to make the new skills appear.
  // Older builds without this wiring simply degrade to "no button".
  const app = useApp();
  const { appError, refreshAppData, refreshManagedSkills, textSize } = app;
  const scanLocalSkills = app.scanLocalSkills as
    | (() => Promise<{ tools_scanned: number; skills_found: number }>)
    | undefined;

  const handleScanLocal = async () => {
    if (!scanLocalSkills || scanning) return;
    setScanning(true);
    try {
      const result = await scanLocalSkills();
      if (typeof refreshManagedSkills === "function") {
        await refreshManagedSkills();
      }
      if (result.skills_found === 0) {
        toast.info("未在本机 ~/.claude / ~/.hermes / ~/.gemini 等目录下找到 skill");
      } else {
        toast.success(
          `扫描完成:${result.tools_scanned} 个 agent 中发现 ${result.skills_found} 个本地 skill`,
        );
      }
    } catch (e) {
      toast.error(`扫描失败:${String(e)}`);
    } finally {
      setScanning(false);
    }
  };

  const view = (() => {
    switch (tab) {
      case "install": return <InstallSkills embedded onOpenLibrary={() => setTab("library")} />;
      case "settings": return <Settings />;
      case "dashboard": return <Dashboard />;
      case "projects": return <SkillsProjects />;
      case "agents": return <SkillsAgents />;
      case "library":
      default: return <MySkills />;
    }
  })();

  return (
    <div className="skills-scope flex h-full w-full flex-col bg-bg text-fg">
      <header className="skills-manager__toolbar">
        <div className="skills-manager__title">
          <Sparkles size={14} className="ilo-fg-accent" />
          Skills
        </div>
        <nav className="skills-manager__tabs" aria-label="Skills 分区">
          {TAB_ITEMS.map((item) => (
            <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)}>
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        {scanLocalSkills && (
          <button type="button" className="chip skills-manager__scan" onClick={handleScanLocal} disabled={scanning}>
            <HardDrive size={14} aria-hidden="true" />
            {scanning ? "扫描中…" : "扫描本地"}
          </button>
        )}
      </header>

      {appError && <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2">
        <span>{appError}</span>
        <button type="button" className="chip" onClick={() => void refreshAppData()}>重试</button>
      </div>}
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div style={{ zoom: TEXT_SIZE_SCALE_MAP[textSize] ?? "1" }}>{view}</div>
      </main>
      {createPortal(
        <Toaster position="bottom-right" toastOptions={{ style: {
          background: "var(--bg-elev)",
          borderColor: "var(--border)",
          color: "var(--fg)",
        } }} />,
        document.body,
      )}
    </div>
  );
}

export function SkillsManager() {
  useThemeStore((s) => s.mode);
  return (
    <SettingsPanelBoundary title="Skills">
    <I18nextProvider i18n={skillsI18n}>
    <ThemeProvider>
      <AppProvider embedded>
        <SkillsContent />
      </AppProvider>
    </ThemeProvider>
    </I18nextProvider>
    </SettingsPanelBoundary>
  );
}
