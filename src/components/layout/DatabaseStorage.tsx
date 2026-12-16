import { useEffect, useState } from "react";
import { invoke } from "@/lib/tauri";
import { flushWorkspace } from "@/lib/workspaceStorage";

type Entry = { name: string; bytes: number; links: string[] };
export function DatabaseStorage() {
  const [tables, setTables] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let live = true;
    void invoke<Entry[]>("database_inspect")
      .then((rows) => {
        if (live) setTables(rows);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function backup() {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await flushWorkspace();
      setStatus(
        (await invoke<boolean>("database_backup"))
          ? "已保存并校验 SQLite 快照"
          : "已取消备份",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="db-browser">
      <div className="db-tools">
        <button className="chip chip--on" disabled={busy} onClick={backup}>
          {busy ? "正在备份…" : "完整备份 SQLite"}
        </button>
        {status && <span role="status">{status}</span>}
      </div>
      <p>
        快照包含所有表和索引，未额外加密，可能含凭据。请保存在可信位置。外部文件和本机密钥需单独保管。此文件不能通过工作区
        JSON 还原。
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="db-tools">
        <strong>存储占用与表关系</strong>
        <label>
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => setLinked(e.target.checked)}
          />{" "}
          仅显示声明外键的表
        </label>
      </div>
      <div className="db-scroll">
        <table>
          <thead>
            <tr>
              <th>数据表</th>
              <th>含索引占用</th>
              <th>外键关联</th>
            </tr>
          </thead>
          <tbody>
            {tables
              .filter((t) => !linked || t.links.length)
              .map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>
                    <meter value={t.bytes} max={tables[0].bytes || 1} />{" "}
                    {(t.bytes / 1024).toLocaleString()} KB
                  </td>
                  <td>
                    {t.links.length
                      ? t.links.map((l) => <div key={l}>{l}</div>)
                      : "—"}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
