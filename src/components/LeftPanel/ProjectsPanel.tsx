import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { ChevronRight, ChevronsUp, FileText, FolderOpen, GitBranch, MessageSquarePlus, Plus, RefreshCw, X } from "lucide-react";
import { invoke } from "@/lib/tauri";
import { useProjectStore } from "@/stores/useProjectStore";
import "./projectsPanel.css";

type FileNode = { name: string; path: string; file_type: "file" | "directory" };
type ProjectChange = { path: string; index: string; worktree: string };
type Preview = { name: string; content: string; error?: boolean };
type LoadState<T> = { value?: T; error?: string; loading?: boolean };
type TreeState = { revision: number; expanded: ReadonlySet<string>; toggle: (path: string) => void };

function readProjectData<T>(command: string, dirPath: string, set: Dispatch<SetStateAction<LoadState<T>>>) {
  let active = true;
  set(({ value }) => ({ value, loading: true }));
  void invoke<T>(command, { dirPath }).then(
    (value) => { if (active) set({ value }); },
    (error) => { if (active) set({ error: String(error) }); },
  );
  return () => { active = false; };
}

function DirectoryItems({ data, selected, onSelect, tree }: {
  data: LoadState<FileNode[]>;
  tree: TreeState;
  selected: string;
  onSelect: (node: FileNode) => void;
}) {
  const { t } = useWorkspaceTranslation();
  if (data.error) return <p role="alert" className="project-note">{data.error}</p>;
  if (!data.value) return <p role="status" className="project-note">{t("project.readingDir")}</p>;
  if (!data.value.length) return <p className="project-note">{t("project.emptyDir")}</p>;
  return <ul className="project-tree">{data.value.map((node) => (
    <li key={node.path}><TreeItem node={node} selected={selected} onSelect={onSelect} tree={tree} /></li>
  ))}</ul>;
}

function TreeItem({ node, selected, onSelect, tree }: {
  node: FileNode;
  tree: TreeState;
  selected: string;
  onSelect: (node: FileNode) => void;
}) {
  const expanded = tree.expanded.has(node.path);
  const [children, setChildren] = useState<LoadState<FileNode[]>>({});
  useEffect(() => {
    if (expanded) return readProjectData("read_dir", node.path, setChildren);
  }, [expanded, node.path, tree.revision]);

  const directory = node.file_type === "directory";
  return <>
    <button
      type="button"
      className="project-row"
      aria-expanded={directory ? expanded : undefined}
      aria-pressed={directory ? undefined : selected === node.path}
      title={node.name}
      onClick={() => directory ? tree.toggle(node.path) : onSelect(node)}
    >
      {directory ? <ChevronRight size={14} className={expanded ? "project-chevron-open" : ""} /> : <FileText size={14} />}
      <span>{node.name}</span>
    </button>
    {expanded && <DirectoryItems data={children} selected={selected} onSelect={onSelect} tree={tree} />}
  </>;
}

function FilePreview({ file }: { file: FileNode }) {
  const { t } = useWorkspaceTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void invoke<string>("read_file", { filePath: file.path }).then(
      (content) => { if (active) setPreview({ name: file.name, content }); },
      (error) => { if (active) setPreview({ name: file.name, content: String(error), error: true }); },
    );
    return () => { active = false; };
  }, [file, attempt]);

  if (!preview) return <p role="status" className="project-note">{t("project.readingFile")}</p>;
  if (preview.error) return <div className="project-note">
    <p role="alert">{preview.content}</p>
    <button className="chip" type="button" onClick={() => {
      setPreview(null);
      setAttempt((value) => value + 1);
    }}>{t("project.retryPreview")}</button>
  </div>;
  return <pre className="project-file-content">{preview.content || t("project.emptyFile")}</pre>;
}

function Explorer({ path, initialTab }: { path: string; initialTab: "files" | "changes" }) {
  const { t } = useWorkspaceTranslation();
  const [tab, setTab] = useState<"files" | "changes">(initialTab);
  const [files, setFiles] = useState<LoadState<FileNode[]>>({});
  const [changes, setChanges] = useState<LoadState<ProjectChange[] | null>>({});
  const [fileRevision, setFileRevision] = useState(0);
  const [changeRevision, setChangeRevision] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = useState<FileNode | null>(null);

  useEffect(() => readProjectData("read_dir", path, setFiles), [path, fileRevision]);
  useEffect(() => {
    if (tab === "changes") return readProjectData("project_git_changes", path, setChanges);
  }, [tab, path, changeRevision]);

  const tree: TreeState = {
    revision: fileRevision,
    expanded,
    toggle: (path) => setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    }),
  };
  const error = tab === "files" ? files.error : changes.error;
  const busy = tab === "files" ? files.loading : changes.loading;

  return <div className="project-explorer">
    <section className="project-browser" aria-label={t("project.resources")}>
      <div className="project-toolbar">
        <div className="project-tabs" role="group" aria-label={t("project.views")}>
          <button type="button" aria-pressed={tab === "files"} onClick={() => setTab("files")}><FolderOpen size={15} /> {t("project.files")}</button>
          <button type="button" aria-pressed={tab === "changes"} onClick={() => setTab("changes")}><GitBranch size={15} /> {t("project.changes")}</button>
        </div>
        <div className="project-tools">
          <button type="button" aria-label={t("project.refresh")} title={t("project.refresh")} disabled={busy} onClick={() => {
            if (tab === "files") setFileRevision((revision) => revision + 1);
            else setChangeRevision((revision) => revision + 1);
          }}><RefreshCw size={16} /></button>
          {tab === "files" && <button type="button" aria-label={t("project.collapse")} title={t("project.collapse")} onClick={() => setExpanded(new Set())}><ChevronsUp size={16} /></button>}
        </div>
      </div>
      <div className="project-list">
        {tab === "files" ? <DirectoryItems data={files} selected={selected?.path ?? ""} onSelect={setSelected} tree={tree} /> :
          busy ? <p role="status" className="project-note">{t("project.readingGit")}</p> :
          error ? <p role="alert" className="project-note">{error}</p> :
          changes.value === null ? <p className="project-note">{t("project.noGit")}</p> :
          changes.value?.length ? <>
            <p className="project-note">{t("project.gitSummary", { count: changes.value.length })}</p>
            <ul className="project-tree">{changes.value.map((change) => (
              <li key={change.path} className="project-change" title={change.path}>
                <code>{change.index || "·"} {change.worktree || "·"}</code>
                <span>{change.path}</span>
              </li>
            ))}</ul>
          </> : <p className="project-note">{t("project.clean")}</p>}
      </div>
    </section>
    <section className="project-preview" aria-label={t("project.preview")}>
      {selected ? <>
        <div className="project-toolbar">
          <div className="project-file-title"><FileText size={16} /><span title={selected.path}>{selected.name}</span></div>
          <div className="project-tools"><button type="button" aria-label={t("project.closePreview")} title={t("project.closePreview")} onClick={() => setSelected(null)}><X size={16} /></button></div>
        </div>
        <div className="project-list"><FilePreview key={JSON.stringify([selected.path, fileRevision])} file={selected} /></div>
      </> : <div className="project-placeholder"><FileText size={24} /><span>{t("project.chooseFile")}</span></div>}
    </section>
  </div>;
}

export function ProjectsPanel({ canStartChat, onStartChat, initialTab = "files" }: {
  initialTab?: "files" | "changes";
  canStartChat: boolean;
  onStartChat: (path: string) => void;
}) {
  const { t } = useWorkspaceTranslation();
  const { projects, selectedProjectId, addProject, selectProject } = useProjectStore();
  const project = projects.find(({ id }) => id === selectedProjectId) ?? projects[0];
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");

  async function pickProject() {
    setPicking(true);
    setError("");
    try {
      const path = await invoke<string | null>("pick_project_directory", { defaultPath: project?.path ?? null });
      if (!path) return;
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
      const added = addProject(path, name, []);
      if (added) selectProject(added.id);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPicking(false);
    }
  }

  return <div className="project-desk">
    <header className="project-header">
      <div className="project-heading">
        <FolderOpen size={22} aria-hidden="true" />
        <div>
          <h2>{project?.name ?? t("project.openDir")}</h2>
          <p title={project?.path}>{project?.path ?? t("project.intro")}</p>
        </div>
      </div>
      <div className="project-actions">
        {projects.length > 1 && <select aria-label={t("project.switch")} value={project?.id} onChange={(event) => selectProject(event.target.value)}>
          {projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>}
        <button type="button" disabled={picking} onClick={() => void pickProject()}><Plus size={16} />{picking ? t("project.picking") : t("project.add")}</button>
        {project && <button type="button" className="project-primary" disabled={!canStartChat} onClick={() => onStartChat(project.path)}><MessageSquarePlus size={16} /> {t("project.chat")}</button>}
      </div>
    </header>
    {error && <p role="alert" className="project-note">{t("project.error", { error })}</p>}
    {project && <Explorer key={JSON.stringify([project.path, initialTab])} path={project.path} initialTab={initialTab} />}
  </div>;
}
