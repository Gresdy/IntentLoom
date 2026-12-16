import { useEffect, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { flushWorkspace } from "@/lib/workspaceStorage";
import { TableSchema, type Table } from "./DatabaseBrowser";

type Hit = { table: string; group: string; fields: string[] } & (
  | { schema: Table; id?: never; snippet?: never }
  | { id: string; snippet: [string, string, string]; schema?: never }
);
type Results = {
  total: number;
  hits: Hit[];
  groups: { name: string; count: number }[];
};
type Field = { name: string; value: string | null };

function Details({ hit, back }: { hit: Hit; back: () => void }) {
  const [fields, setFields] = useState<Field[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (hit.schema) return;
    let current = true;
    void invoke<Field[]>("database_record", { table: hit.table, id: hit.id })
      .then((data) => {
        if (current) setFields(data);
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [hit]);
  return (
    <section className="db-detail">
      <header>
        <strong>
          {hit.table} · {hit.schema ? "表结构" : "记录详情"}
        </strong>
        <button className="chip" onClick={back}>
          返回结果
        </button>
      </header>
      {hit.schema ? (
        <TableSchema table={hit.schema} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !fields ? (
        <p role="status">正在读取记录…</p>
      ) : (
        <div className="db-fields">
          {[...fields]
            .sort(
              (a, b) =>
                Number(hit.fields.includes(b.name)) -
                Number(hit.fields.includes(a.name)),
            )
            .map((f) => (
              <div key={f.name}>
                <strong>
                  {hit.fields.includes(f.name) ? <mark>{f.name}</mark> : f.name}
                </strong>
                <pre>{f.value ?? "NULL"}</pre>
              </div>
            ))}
        </div>
      )}
    </section>
  );
}

export function DatabaseSearch() {
  const [text, setText] = useState("");
  const [request, setRequest] = useState({ query: "", table: "", page: 0 });
  const [groups, setGroups] = useState<Results["groups"]>([]);
  const [results, setResults] = useState<Results>();
  const [detail, setDetail] = useState<Hit>();
  const [error, setError] = useState("");
  const { query, page, table } = request;

  function search(next: typeof request) {
    setResults(undefined);
    setDetail(undefined);
    setError("");
    setRequest(next);
  }
  useEffect(() => {
    if (!request.query) return;
    let current = true;
    void flushWorkspace()
      .then(() =>
        invoke<Results>("database_search", {
          ...request,
          table: request.table || null,
        }),
      )
      .then((data) => {
        if (current) {
          setResults(data);
          if (!request.table) setGroups(data.groups);
        }
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [request]);
  return (
    <section className="db-browser db-global" aria-label="全库搜索">
      <form
        className="db-tools"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setGroups([]);
          search({ query: text.trim(), page: 0, table: "" });
        }}
      >
        <input
          autoFocus
          type="search"
          aria-label="全库关键词"
          maxLength={256}
          placeholder="输入表名、字段名或数据内容，按回车搜索"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value.trim()) {
              setGroups([]);
              search({ query: "", page: 0, table: "" });
            }
          }}
        />
        <button
          className="chip chip--on"
          disabled={!text.trim() || !!(query && !results && !error)}
          type="submit"
        >
          <Search size={14} />
          搜索全库
        </button>
      </form>
      {!query ? (
        <p>
          搜索本机 intentloom.sqlite3
          的所有业务表。敏感配置和二进制内容不参与匹配。
        </p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !results ? (
        <p role="status">正在搜索“{query}”…</p>
      ) : (
        <>
          {detail && <Details hit={detail} back={() => setDetail(undefined)} />}
          <div hidden={!!detail}>
            <div className="db-tools">
              <strong>
                “{query}” · {results.total} 项结果
              </strong>
              {groups.length > 0 && (
                <select
                  aria-label="筛选匹配表"
                  value={table}
                  onChange={(e) =>
                    search({ query, page: 0, table: e.target.value })
                  }
                >
                  <option value="">全部匹配表（{groups.length}）</option>
                  {groups.map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name}（{g.count}）
                    </option>
                  ))}
                </select>
              )}
            </div>
            {!results.total ? (
              <p>没有匹配结果，请尝试更短的关键词。</p>
            ) : (
              <div className="db-hits">
                {results.hits.map((hit) => (
                  <button
                    key={JSON.stringify([hit.table, hit.id])}
                    onClick={() => setDetail(hit)}
                  >
                    <span>
                      <small>
                        {hit.group} · {hit.schema ? "结构" : "数据"}
                      </small>
                      <strong>{hit.table}</strong>
                      {hit.fields.length > 0 && (
                        <code title={hit.fields.join("、")}>
                          {hit.fields.join("、")}
                        </code>
                      )}
                    </span>
                    <span>
                      {hit.snippet ? (
                        <>
                          {hit.snippet[0]}
                          <mark>{hit.snippet[1]}</mark>
                          {hit.snippet[2]}
                        </>
                      ) : hit.fields.length ? (
                        "查看匹配字段及建表 SQL"
                      ) : (
                        "表名匹配，查看表结构"
                      )}
                    </span>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
            )}
            {results.total > 20 && (
              <div className="db-tools">
                <span>
                  第 {page + 1} / {Math.ceil(results.total / 20)} 页
                </span>
                <button
                  className="chip"
                  disabled={!page}
                  onClick={() => search({ ...request, page: page - 1 })}
                >
                  上一页
                </button>
                <button
                  className="chip"
                  disabled={(page + 1) * 20 >= results.total}
                  onClick={() => search({ ...request, page: page + 1 })}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
