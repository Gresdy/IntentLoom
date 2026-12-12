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
  if (data.error) return <p role="alert" className="project-note">{data.error}</p>;
  if (!data.value) return <p role="status" className="project-note">正在读取目录…</p>;
  if (!data.value.length) return <p className="project-note">目录为空</p>;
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
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    let active = true;
    void invoke<string>("read_file", { filePath: file.path }).then(
      (content) => { if (active) setPreview({ name: file.name, content }); },
      (error) => { if (active) setPreview({ name: file.name, content: String(error), error: true }); },
    );
    return () => { active = false; };
  }, [file]);

  if (!preview) return <p role="status" className="project-note">正在读取文件…</p>;
  if (preview.error) return <p role="alert" className="project-note">{preview.content}</p>;
  return <pre className="project-file-content">{preview.content || "空文件"}</pre>;
}

function Explorer({ path, initialTab }: { path: string; initialTab: "files" | "changes" }) {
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
    <section className="project-browser" aria-label="项目资源">
      <div className="project-toolbar">
        <div className="project-tabs" role="group" aria-label="资源视图">
          <button type="button" aria-pressed={tab === "files"} onClick={() => setTab("files")}><FolderOpen size={15} /> 文件</button>
          <button type="button" aria-pressed={tab === "changes"} onClick={() => setTab("changes")}><GitBranch size={15} /> 变更</button>
        </div>
        <div className="project-tools">
          <button type="button" aria-label="刷新当前视图" title="刷新当前视图" disabled={busy} onClick={() => {
            if (tab === "files") setFileRevision((revision) => revision + 1);
            else setChangeRevision((revision) => revision + 1);
          }}><RefreshCw size={16} /></button>
          {tab === "files" && <button type="button" aria-label="全部折叠" title="全部折叠" onClick={() => setExpanded(new Set())}><ChevronsUp size={16} /></button>}
        </div>
      </div>
      <div className="project-list">
        {tab === "files" ? <DirectoryItems data={files} selected={selected?.path ?? ""} onSelect={setSelected} tree={tree} /> :
          busy ? <p role="status" className="project-note">正在读取 Git 变更…</p> :
          error ? <p role="alert" className="project-note">{error}</p> :
          changes.value === null ? <p className="project-note">该目录没有 Git 工作树</p> :
          changes.value?.length ? <>
            <p className="project-note">{changes.value.length} 个文件 · 左列为暂存区，右列为工作树</p>
            <ul className="project-tree">{changes.value.map((change) => (
              <li key={change.path} className="project-change" title={change.path}>
                <code>{change.index || "·"} {change.worktree || "·"}</code>
                <span>{change.path}</span>
              </li>
            ))}</ul>
          </> : <p className="project-note">工作树干净</p>}
      </div>
    </section>
    <section className="project-preview" aria-label="文件预览">
      {selected ? <>
        <div className="project-toolbar">
          <div className="project-file-title"><FileText size={16} /><span title={selected.path}>{selected.name}</span></div>
          <div className="project-tools"><button type="button" aria-label="关闭预览" title="关闭预览" onClick={() => setSelected(null)}><X size={16} /></button></div>
        </div>
        <div className="project-list"><FilePreview key={JSON.stringify([selected.path, fileRevision])} file={selected} /></div>
      </> : <div className="project-placeholder"><FileText size={24} /><span>选择文件查看内容</span></div>}
    </section>
  </div>;
}

export function ProjectsPanel({ canStartChat, onStartChat, initialTab = "files" }: {
  initialTab?: "files" | "changes";
  canStartChat: boolean;
  onStartChat: (path: string) => void;
}) {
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
          <h2>{project?.name ?? "打开项目目录"}</h2>
          <p title={project?.path}>{project?.path ?? "浏览文件、查看 Git 变更，或在该目录中开始对话。"}</p>
        </div>
      </div>
      <div className="project-actions">
        {projects.length > 1 && <select aria-label="切换项目" value={project?.id} onChange={(event) => selectProject(event.target.value)}>
          {projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>}
        <button type="button" disabled={picking} onClick={() => void pickProject()}><Plus size={16} />{picking ? "正在选择…" : "添加目录"}</button>
        {project && <button type="button" className="project-primary" disabled={!canStartChat} onClick={() => onStartChat(project.path)}><MessageSquarePlus size={16} /> 在项目中聊天</button>}
      </div>
    </header>
    {error && <p role="alert" className="project-note">无法添加目录。{error}</p>}
    {project && <Explorer key={JSON.stringify([project.path, initialTab])} path={project.path} initialTab={initialTab} />}
  </div>;
}
