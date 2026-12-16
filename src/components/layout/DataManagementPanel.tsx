import { useEffect, useState } from "react";
import { Database, Download, RefreshCw, Undo2, Upload } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { flushWorkspace, restoreWorkspace } from "@/lib/workspaceStorage";
import { DatabaseBrowser } from "./DatabaseBrowser";
import { DatabaseSearch } from "./DatabaseSearch";
import { DatabaseStorage } from "./DatabaseStorage";
import "./dataManagement.css";

const categories = {
  conversations: "应用内会话", messages: "消息", attachments: "附件索引",
  memories: "记忆", projects: "项目配置", presales: "售前项目",
};
type Summary = Record<keyof typeof categories, number> & {
  healthy: boolean;
  canUndo: boolean;
  bytes: number;
};

export function DataManagementPanel({ running }: { running: boolean }) {
  const [view, setView] = useState<"summary" | "browse" | "search" | "storage">("summary");
  const [summary, setSummary] = useState<Summary>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setBusy(true);
    setError("");
    void flushWorkspace().then(() => invoke<Summary>("workspace_summary"))
      .then((state) => { if (current) setSummary(state); })
      .catch((reason) => { if (current) setError(String(reason)); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [revision]);

  async function run(action: "backup" | "restore" | "undo") {
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      await flushWorkspace();
      if (action === "backup") {
        const created = await invoke<boolean>("export_workspace");
        setFeedback(created ? "备份已保存" : "已取消备份");
      } else if (!await restoreWorkspace(action === "undo")) {
        setFeedback("已取消恢复");
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <section className="data-management" aria-label="数据管理">
    <header>
      <h2><Database size={17} />本地数据库</h2>
      {view === "summary" && <button className="chip" disabled={busy} onClick={() => setRevision((value) => value + 1)}>
        <RefreshCw size={13} />重新检查
      </button>}
    </header>
    <div className="db-tools">
      <button className="chip" aria-pressed={view === "summary"} onClick={() => setView("summary")}>概览与备份</button>
      <button className="chip" aria-pressed={view === "browse"} onClick={() => setView("browse")}>库表浏览</button>
      <button className="chip" aria-pressed={view === "search"} onClick={() => setView("search")}>全局搜索</button>
      <button className="chip" aria-pressed={view === "storage"} onClick={() => setView("storage")}>存储与全库备份</button>
    </div>
    {view === "storage" ? <DatabaseStorage /> : view === "search" ? <DatabaseSearch /> : view === "browse" ? <DatabaseBrowser /> : <>
    {busy && <p role="status">正在处理工作区数据…</p>}
    {error && <p role="alert">操作失败，{error}</p>}
    {summary && <>
      <p role={summary.healthy ? "status" : "alert"}>
        SQLite · {summary.healthy ? "快速检查通过" : "数据库检查发现异常"} · {(summary.bytes / 1048576).toFixed(1)} MB
      </p>
      <dl>{Object.entries(categories).map(([key, label]) => <div key={key}>
        <dt>{label}</dt><dd>{summary[key as keyof typeof categories]}</dd>
      </div>)}</dl>
    </>}
    <h2>备份与恢复</h2>
    <p>备份包含上面六类记录。项目文件、附件原件、外部 Agent 历史、知识库、专家和供应商配置不在备份范围内。</p>
    <p>备份是明文 JSON，含聊天原文及本机路径，请保存在可信位置。恢复会替换这六类记录并重新加载页面。</p>
    <div className="data-management-actions">
      <button className="chip chip--on" disabled={busy || !summary} onClick={() => void run("backup")}>
        <Download size={14} />导出备份
      </button>
      <button className="chip" disabled={busy || running || !summary} onClick={() => void run("restore")}>
        <Upload size={14} />从备份恢复
      </button>
      {summary?.canUndo && <button className="chip" disabled={busy || running} onClick={() => void run("undo")}>
        <Undo2 size={14} />恢复到上一次还原点
      </button>}
    </div>
    {running && <p>当前会话结束后可以恢复备份。</p>}
    {feedback && <p role="status">{feedback}</p>}
    </>}
  </section>;
}
