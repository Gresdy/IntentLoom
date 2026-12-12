import { useEffect, useState } from "react";
import { Copy, Download, RefreshCw, Search } from "lucide-react";
import { exportLogsZip, getRecentLogExcerpt, type LogExcerpt } from "@/skills/lib/tauri";
import { useToastStore } from "@/lib/useToast";

export function LogsPanel() {
  const [log, setLog] = useState<LogExcerpt>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const addToast = useToastStore((state) => state.addToast);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void getRecentLogExcerpt().then(
      (result) => { if (active) setLog(result); },
      (reason) => { if (active) setError(String(reason)); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const needle = query.trim().toLowerCase();
  const lines = log?.line_count ? log.excerpt.split("\n") : [];
  const visibleLines = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;

  async function copyExcerpt() {
    try {
      await navigator.clipboard.writeText(visibleLines.join("\n"));
      addToast({ type: "success", message: "已复制日志片段" });
    } catch (reason) {
      addToast({ type: "error", message: `复制失败，${reason}` });
    }
  }

  async function exportLogs() {
    setExporting(true);
    try {
      const archive = await exportLogsZip();
      addToast({ type: "success", message: `已导出日志，${archive.zip_path}` });
    } catch (reason) {
      addToast({ type: "error", message: `导出失败，${reason}` });
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="session-manager" aria-label="系统日志">
      <header className="session-manager__heading">
        <div><h2>系统日志</h2><p>最近的本机诊断日志</p></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="chip" onClick={() => setRevision((value) => value + 1)} disabled={loading}><RefreshCw size={14} /> 刷新</button>
          <button type="button" className="chip" onClick={() => void copyExcerpt()} disabled={!visibleLines.length}><Copy size={14} /> 复制片段</button>
          <button type="button" className="chip" onClick={() => void exportLogs()} disabled={exporting}><Download size={14} /> {exporting ? "导出中…" : "导出 ZIP"}</button>
        </div>
      </header>
      <label className="session-manager__search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="筛选日志" placeholder="筛选日志内容" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {loading && <p className="session-manager__note" role="status">正在读取日志…</p>}
      {error && <p className="session-manager__note" role="alert">日志读取失败，{error}</p>}
      {!!visibleLines.length && <pre className="logs-excerpt">{visibleLines.join("\n")}</pre>}
      {!loading && !error && !visibleLines.length && <p className="session-manager__note">{needle ? "没有匹配的日志" : "暂无日志"}</p>}
    </section>
  );
}
