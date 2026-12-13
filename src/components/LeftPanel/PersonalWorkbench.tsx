import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, BookOpen, Brain, CalendarDays, ChevronLeft, ChevronRight, Clock3, FolderOpen, GitBranch, History, MessageSquare, RefreshCw, Sparkles, Users } from "lucide-react";
import { sessionsApi, sessionSourceKey } from "@cc-switch/lib/api/sessions";
import type { SessionMeta } from "@cc-switch/types";
import { useConversationStore } from "@/stores/conversationStore";
import { useProjectStore } from "@/stores/useProjectStore";
import { agentName } from "./AgentMemorySources";
import type { SettingsTab } from "../layout/SettingsDrawer";
import "./personalWorkbench.css";

const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const timeText = (time: number) => time > 0 && Number.isFinite(time) && time <= 8.64e15 ? dateFormat.format(time) : "时间未知";
const directoryKey = (path?: string | null) => path?.replace(/[\\/]+$/, "") || path || "";
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

type WorkSession = { id: string; title: string; agent: string; path: string; time: number; local: boolean };
type Destination = "projects" | "memory" | "knowledge";

const monthFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" });

function dayKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function ActivityCalendar({ sessions, selected, onSelect }: {
  sessions: WorkSession[];
  selected: string;
  onSelect: (date: string) => void;
}) {
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const counts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const session of sessions) {
      const date = new Date(session.time);
      if (session.time <= 0 || Number.isNaN(date.getTime())) continue;
      const key = dayKey(date);
      totals.set(key, (totals.get(key) ?? 0) + 1);
    }
    return totals;
  }, [sessions]);
  const today = new Date();
  const firstWeekday = (month.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const shiftMonth = (step: number) => {
    setMonth((value) => new Date(value.getFullYear(), value.getMonth() + step, 1));
    if (selected) onSelect("");
  };

  return <section className="workbench-card workbench-calendar" aria-labelledby="workbench-calendar-title">
    <header className="workbench-heading">
      <div><h2 id="workbench-calendar-title"><CalendarDays size={17} />会话日历</h2>
        <p>按会话最后活动日期统计</p></div>
      <button type="button" onClick={() => {
        setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
        onSelect(dayKey(today));
      }}>今天</button>
    </header>
    <div className="workbench-calendar-month">
      <button type="button" aria-label="上个月" onClick={() => shiftMonth(-1)}><ChevronLeft size={16} /></button>
      <strong aria-live="polite">{monthFormat.format(month)}</strong>
      <button type="button" aria-label="下个月" onClick={() => shiftMonth(1)}><ChevronRight size={16} /></button>
    </div>
    <div className="workbench-calendar-grid">
      {["一", "二", "三", "四", "五", "六", "日"].map((label) => <span className="workbench-calendar-weekday" key={label}>{label}</span>)}
      {Array.from({ length: firstWeekday }, (_, index) => <span aria-hidden="true" key={`gap-${index}`} />)}
      {Array.from({ length: daysInMonth }, (_, index) => {
        const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
        const key = dayKey(date);
        const count = counts.get(key) ?? 0;
        return <button key={key} className="workbench-calendar-day" type="button"
          aria-label={`${dayFormat.format(date)}，${count} 条会话`}
          aria-current={key === dayKey(today) ? "date" : undefined}
          aria-pressed={selected === key}
          onClick={() => onSelect(selected === key ? "" : key)}>
          <span>{index + 1}</span>
          {count > 0 && <small aria-hidden="true">{count > 99 ? "99+" : count}</small>}
        </button>;
      })}
    </div>
  </section>;
}

export function PersonalWorkbench({ running, activeId, onResume, onRead, onProject, onNavigate, onSettings }: {
  running: boolean;
  activeId: string | null;
  onResume: (id: string) => void;
  onRead: (id: string) => void;
  onProject: (id: string, tab: "files" | "changes") => void;
  onNavigate: (key: Destination) => void;
  onSettings: (tab: SettingsTab) => void;
}) {
  const conversations = useConversationStore((state) => state.conversations);
  const projects = useProjectStore((state) => state.projects);
  const [external, setExternal] = useState<SessionMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [agent, setAgent] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [limit, setLimit] = useState(8);
  const [selectedDay, setSelectedDay] = useState("");

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    void sessionsApi.list().then(
      (sessions) => { if (current) setExternal(sessions); },
      () => { if (current) setError(true); },
    ).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [revision]);

  const sessions = useMemo(() => {
    const rows = new Map<string, WorkSession>();
    for (const chat of conversations) {
      if (!chat.messages.length && !(running && chat.id === activeId)) continue;
      const row = { id: chat.id, title: chat.name || "未命名对话", agent: chat.metadata?.agentId ?? "claude",
        path: directoryKey(chat.metadata?.workspace), time: chat.updatedAt || chat.createdAt || 0, local: true };
      rows.set(`intentloom:${row.id}`, row);
    }
    for (const chat of external) {
      const id = sessionSourceKey(chat);
      if (!id) continue;
      rows.set(id, { id, title: chat.title || chat.summary || "未命名会话", agent: chat.providerId,
        path: directoryKey(chat.projectDir), time: chat.lastActiveAt || chat.createdAt || 0, local: false });
    }
    return Array.from(rows.values()).sort((a, b) => b.time - a.time);
  }, [activeId, conversations, external, running]);

  const grouped = useMemo(() => {
    const groups = new Map<string, { path: string; id?: string; name: string; local: number; external: number; last: number }>();
    for (const project of projects) {
      const path = directoryKey(project.path);
      groups.set(path, { path, id: project.id, name: project.name, local: 0, external: 0, last: 0 });
    }
    for (const row of sessions) {
      if (!row.path) continue;
      const group = groups.get(row.path) ?? { path: row.path, name: folderName(row.path), local: 0, external: 0, last: 0 };
      if (row.local) group.local += 1;
      else group.external += 1;
      group.last = Math.max(group.last, row.time);
      groups.set(row.path, group);
    }
    return [...groups.values()].sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
  }, [projects, sessions]);
  const availableAgents = [...new Set(sessions.map((row) => row.agent))].sort((a, b) => agentName(a).localeCompare(agentName(b)));
  const filtered = sessions.filter((row) => (!agent || row.agent === agent) && (!projectPath || row.path === projectPath));
  const matches = selectedDay ? filtered.filter((session) => session.time > 0 && dayKey(new Date(session.time)) === selectedDay) : filtered;
  const selectDay = (date: string) => { setSelectedDay(date); setLimit(8); };
  const appCount = sessions.filter((row) => row.local).length;

  return <div className="personal-workbench">
    <div className="workbench-columns">
      <section className="workbench-card" aria-labelledby="workbench-recent">
        <header className="workbench-heading">
          <div><h2 id="workbench-recent"><Clock3 size={17} />继续工作</h2>
            <p>{appCount} 条应用内会话 · {loading ? "正在统计本地记录" : error ? "本地记录未刷新" : `${sessions.length - appCount} 条本地 Agent 记录`}</p></div>
          <button type="button" className="workbench-icon" aria-label="刷新本地会话" title="刷新本地会话" disabled={loading} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></button>
        </header>
        <div className="workbench-filters">
          <select aria-label="筛选 Agent" value={agent} onChange={(event) => { setAgent(event.target.value); setLimit(8); }}>
            <option value="">全部 Agent</option>
            {availableAgents.map((id) => <option value={id} key={id}>{agentName(id)}</option>)}
          </select>
          <select aria-label="筛选项目" value={projectPath} onChange={(event) => { setProjectPath(event.target.value); setLimit(8); }}>
            <option value="">全部项目</option>
            {grouped.map((project) => <option value={project.path} key={project.path} title={project.path}>{project.name}</option>)}
          </select>
          {selectedDay && <button type="button" onClick={() => selectDay("")}>{selectedDay} · 清除日期</button>}
          <span aria-live="polite">{matches.length} 条</span>
        </div>
        {loading && <p className="workbench-note" role="status">正在读取本地 Agent 会话…</p>}
        {error && <p className="workbench-note" role="alert">本地 Agent 会话读取失败，可点击刷新重试。</p>}
        {!matches.length && !loading && <p className="workbench-note">没有匹配的会话。</p>}
        <ul className="workbench-list">
          {matches.slice(0, limit).map((row) => {
            const live = row.local && running && row.id === activeId;
            return <li key={`${row.local}:${row.id}`}>
              <MessageSquare size={16} aria-hidden="true" />
              <div className="workbench-row-text">
                <strong title={row.title}>{row.title}</strong>
                <small title={row.path}>{agentName(row.agent)}{row.path && ` · ${folderName(row.path)}`} · {timeText(row.time)}{live && " · 运行中"}</small>
              </div>
              <button type="button" disabled={row.local && running && !live} onClick={() => row.local ? onResume(row.id) : onRead(row.id)}>
                {row.local ? "继续" : "查看记录"} <ArrowUpRight size={13} />
              </button>
            </li>;
          })}
        </ul>
        {matches.length > limit && <button type="button" className="workbench-more" onClick={() => setLimit((value) => value + 8)}>显示更多会话</button>}
      </section>
      <div className="workbench-secondary">
        <ActivityCalendar sessions={filtered} selected={selectedDay} onSelect={selectDay} />
        <section className="workbench-card" aria-labelledby="workbench-projects">
          <header className="workbench-heading"><div><h2 id="workbench-projects"><FolderOpen size={17} />最近项目</h2><p>{grouped.length} 个项目</p></div>
            <button type="button" aria-label="打开项目工作台" className="workbench-icon" onClick={() => onNavigate("projects")}><ArrowUpRight size={16} /></button>
          </header>
          {!grouped.length && <p className="workbench-note">添加目录后，可从这里回到项目。</p>}
          <ul className="workbench-list workbench-projects">
            {grouped.slice(0, 6).map((project) => <li key={project.path}>
              <div className="workbench-row-text">
                <button type="button" className="workbench-project-name" title={project.path} onClick={() => { setProjectPath(project.path); setLimit(8); }}>
                  {project.name}
                </button>
                <small title={project.path}>{project.local + project.external} 条会话 · {project.last ? timeText(project.last) : "暂无会话活动"}</small>
              </div>
              {project.id && <>
                <button type="button" onClick={() => onProject(project.id!, "files")}><FolderOpen size={14} />文件</button>
                <button type="button" onClick={() => onProject(project.id!, "changes")}><GitBranch size={14} />变更</button>
              </>}
            </li>)}
          </ul>
        </section>
      </div>
    </div>
    <nav className="workbench-quick" aria-label="个人资料与工具">
      <button type="button" onClick={() => onNavigate("memory")}><Brain size={16} />记忆</button>
      <button type="button" onClick={() => onNavigate("knowledge")}><BookOpen size={16} />知识库</button>
      <button type="button" onClick={() => onSettings("expert")}><Users size={16} />我的专家</button>
      <button type="button" onClick={() => onSettings("skills")}><Sparkles size={16} />Skills</button>
      <button type="button" onClick={() => onSettings("sessions")}><History size={16} />会话管理</button>
    </nav>
  </div>;
}
