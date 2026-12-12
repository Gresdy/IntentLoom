import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { useProjectStore } from "@/stores/useProjectStore";

interface SearchResults {
  hits: { file: string; line: number; preview: string }[];
  limited: boolean;
}

export function SearchPanel() {
  const { t } = useWorkspaceTranslation();
  const projects = useProjectStore((state) => state.projects);
  const selected = useProjectStore((state) => state.selectedProjectId);
  const selectProject = useProjectStore((state) => state.selectProject);
  const project = projects.find((item) => item.id === selected) ?? projects[0];
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResults>();
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const revision = useRef(0);

  function clearResult() {
    revision.current += 1;
    setError("");
    setResult(undefined);
  }

  useEffect(clearResult, [project?.path]);

  async function search() {
    if (!query.trim() || !project || searching) return;
    const id = ++revision.current;
    setSearching(true);
    setError("");
    setResult(undefined);
    try {
      const response = await invoke<SearchResults>("search_code", { query: query.trim(), dirPath: project.path });
      if (id === revision.current) setResult(response);
    } catch (reason) {
      if (id === revision.current) setError(String(reason));
    } finally {
      setSearching(false);
    }
  }

  return (
    <section className="session-manager" aria-label={t("search.title")}>
      <header className="session-manager__heading">
        <div><h2>{t("search.title")}</h2><p>{t("search.intro")}</p></div>
      </header>
      {project ? (
        <form className="search-panel__form" onSubmit={(event) => { event.preventDefault(); void search(); }}>
          <select aria-label={t("search.project")} value={project.id} onChange={(event) => selectProject(event.target.value)}>
            {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="session-manager__search">
            <Search size={15} aria-hidden="true" />
            <input aria-label={t("search.code")} type="search" maxLength={256} value={query} onChange={(event) => { setQuery(event.target.value); clearResult(); }} placeholder={t("search.placeholder")} />
          </label>
          <button type="submit" className="chip" disabled={!query.trim() || searching}>{searching ? t("search.running") : t("search.action")}</button>
        </form>
      ) : <p className="session-manager__note">{t("search.addProject")}</p>}
      {error && <p role="alert" className="session-manager__note">{t("search.error", { error })}</p>}
      {result && (
        <>
          <p role="status" className="session-manager__note">
            {result.hits.length ? t("search.matches", { count: result.hits.length }) : t("search.empty")}
            {result.limited && ` · ${t("search.limit")}`}
          </p>
          <ul className="search-panel__results">
            {result.hits.map((hit) => (
              <li className="search-panel__row" key={`${hit.file}:${hit.line}`}>
                <strong title={hit.file}>{hit.file}:{hit.line}</strong>
                <code>{hit.preview}</code>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
