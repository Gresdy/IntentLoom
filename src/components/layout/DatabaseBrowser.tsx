import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { flushWorkspace } from "@/lib/workspaceStorage";

type Column = {
  name: string;
  kind: string;
  required: boolean;
  pk: number;
  default: string | null;
  masked: boolean;
};
export type Table = {
  group: string;
  name: string;
  ddl: string;
  columns: Column[];
};
type Page = { total: number; rows: (string | null)[][] };

export function DatabaseBrowser() {
  const [revision, setRevision] = useState(0);
  return (
    <div className="db-browser">
      <div className="db-tools">
        <strong>intentloom.sqlite3</strong>
        <span>只读 · 本机查询</span>
        <button className="chip" onClick={() => setRevision((v) => v + 1)}>
          <RefreshCw size={13} />
          刷新
        </button>
      </div>
      <Catalog revision={revision} />
    </div>
  );
}

function Catalog({ revision }: { revision: number }) {
  const [group, setGroup] = useState("");
  const [tables, setTables] = useState<Table[]>([]);
  const [filter, setFilter] = useState("");
  const [choice, setChoice] = useState("experts");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    void flushWorkspace()
      .then(() => invoke<Table[]>("database_catalog"))
      .then((data) => {
        if (current) setTables(data);
      })
      .catch((e) => {
        if (current) setError(String(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [revision]);
  if (error) return <p role="alert">{error}</p>;
  if (loading) return <p role="status">正在读取库表…</p>;
  const matches = tables.filter(
    (t) =>
      (!group || t.group === group) &&
      [t.name, ...t.columns.map((c) => c.name)].some((v) =>
        v.toLowerCase().includes(filter.trim().toLowerCase()),
      ),
  );
  const active = matches.find((t) => t.name === choice) ?? matches[0];
  return (
    <>
      <div className="db-tools">
        <select
          className="db-group"
          aria-label="业务分类"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">全部分类</option>
          {["工作区", "供应商", "技能"].map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="筛选表名或字段名"
          placeholder="筛选表名或字段名"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label="数据表"
          disabled={!active}
          value={active?.name ?? ""}
          onChange={(e) => setChoice(e.target.value)}
        >
          {matches.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </select>
        <span>
          {matches.length} / {tables.length} 张表
        </span>
      </div>
      {active ? (
        <TableView key={active.name} table={active} />
      ) : (
        <p>没有匹配的数据表</p>
      )}
    </>
  );
}

function TableView({ table }: { table: Table }) {
  const [schema, setSchema] = useState(false);
  const [field, setField] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Page>();
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<{ index: number; column: number }>();
  const selected = detail && result?.rows[detail.index];
  const columns = table.columns.map((c, index) => ({ ...c, index }));
  const priority = (name: string) =>
    ["name", "title", "display_name", "key"].includes(name)
      ? 0
      : name === "id"
        ? 2
        : 1;
  const preview = [...columns].sort(
    (a, b) => priority(a.name) - priority(b.name),
  );
  useEffect(() => {
    if (schema) return;
    let current = true;
    setDetail(undefined);
    setResult(undefined);
    setError("");
    const timer = setTimeout(
      () => {
        void invoke<Page>("database_rows", {
          table: table.name,
          field: field || null,
          query,
          page,
        })
          .then((data) => {
            if (current) setResult(data);
          })
          .catch((e) => {
            if (current) setError(String(e));
          });
      },
      query ? 280 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [schema, table, field, query, page]);
  return (
    <>
      <div className="db-tools">
        <button
          className="chip"
          aria-pressed={!schema}
          onClick={() => setSchema(false)}
        >
          表数据
        </button>
        <button
          className="chip"
          aria-pressed={schema}
          onClick={() => setSchema(true)}
        >
          表结构 · {table.columns.length} 个字段
        </button>
      </div>
      {schema ? (
        <TableSchema table={table} />
      ) : (
        <>
          <div className="db-tools">
            <select
              aria-label="搜索字段"
              value={field}
              onChange={(e) => {
                setField(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部可搜索字段</option>
              {table.columns
                .filter((c) => !c.masked)
                .map((c) => (
                  <option key={c.name}>{c.name}</option>
                ))}
            </select>
            <input
              type="search"
              aria-label="搜索表数据"
              placeholder="搜索整张表…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>
          {table.columns.some((c) => c.masked) && (
            <p>敏感配置已遮盖，不参与搜索。</p>
          )}
          {error ? (
            <p role="alert">{error}</p>
          ) : !result ? (
            <p role="status">正在查询…</p>
          ) : (
            <>
              {detail && selected ? (
                <section className="db-detail">
                  <header>
                    <button
                      className="chip"
                      disabled={detail.index === 0}
                      onClick={() =>
                        setDetail({ ...detail, index: detail.index - 1 })
                      }
                    >
                      上一条
                    </button>
                    <button
                      className="chip"
                      disabled={detail.index === result.rows.length - 1}
                      onClick={() =>
                        setDetail({ ...detail, index: detail.index + 1 })
                      }
                    >
                      下一条
                    </button>
                    <strong>
                      第 {page * 25 + detail.index + 1} 条 · {table.name}
                    </strong>
                    <button
                      className="chip"
                      onClick={() => setDetail(undefined)}
                    >
                      收起全文
                    </button>
                  </header>
                  <div
                    className="db-fields"
                    key={detail.index + ":" + detail.column}
                  >
                    {[
                      columns[detail.column],
                      ...columns.filter((c) => c.index !== detail.column),
                    ].map((c) => (
                      <div key={c.name}>
                        <strong>{c.name}</strong>
                        <pre>{selected[c.index] ?? "NULL"}</pre>
                      </div>
                    ))}
                  </div>
                </section>
              ) : result.rows.length ? (
                <div className="db-scroll" key={page + query + field}>
                  <table className="db-grid">
                    <thead>
                      <tr>
                        <th>#</th>
                        {preview.map((c) => (
                          <th key={c.name} title={c.kind}>
                            {c.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.map((row, i) => (
                        <tr key={i}>
                          <td>
                            <button
                              aria-label={
                                "查看第 " + (page * 25 + i + 1) + " 条记录"
                              }
                              onClick={() => setDetail({ index: i, column: 0 })}
                            >
                              {page * 25 + i + 1}
                            </button>
                          </td>
                          {preview.map((c) => {
                            const value = row[c.index];
                            return (
                              <td key={c.name}>
                                <button
                                  onClick={() =>
                                    setDetail({ index: i, column: c.index })
                                  }
                                >
                                  {value === null ? (
                                    <em>NULL</em>
                                  ) : value === "" ? (
                                    "（空字符串）"
                                  ) : (
                                    value.slice(0, 160).replace(/\s+/g, " ")
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>{query ? "没有匹配的记录" : "暂无数据"}</p>
              )}
              <div className="db-tools">
                <span>
                  共 {result.total} 条 · 第 {page + 1} /{" "}
                  {Math.max(1, Math.ceil(result.total / 25))} 页
                </span>
                <button
                  className="chip"
                  disabled={!page}
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </button>
                <button
                  className="chip"
                  disabled={(page + 1) * 25 >= result.total}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </div>
              {!detail && !!result.rows.length && (
                <p>点击单元格查看整条记录和字段全文。</p>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

export function TableSchema({ table }: { table: Table }) {
  return (
    <>
      <div className="db-scroll">
        <table>
          <thead>
            <tr>
              {["字段", "类型", "主键序号", "NOT NULL", "默认值"].map((v) => (
                <th key={v}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.columns.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td>{c.kind || "未指定"}</td>
                <td>{c.pk || "—"}</td>
                <td>{c.required ? "是" : "否"}</td>
                <td>{c.default ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>建表 SQL</summary>
        <pre>{table.ddl}</pre>
      </details>
    </>
  );
}
