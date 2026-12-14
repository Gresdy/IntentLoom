import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, BriefcaseBusiness, PencilLine, Plus } from "lucide-react";
import { safeStorageGet } from "@/lib/safeLocalStorage";
import { invoke } from "@/lib/tauri";
import { useProjectStore } from "@/stores/useProjectStore";
import "./presalesWorkbench.css";

const STORAGE_KEY = "intentloom.presales.opportunities";
const stages = ["需求沟通", "方案准备", "演示与验证", "已归档"] as const;
const dimensions = [
  { key: "planning", label: "主动业务策划", hint: "客户痛点、机会信号、下一步行动" },
  { key: "value", label: "商业价值", hint: "预期收益、客户认可的指标" },
  { key: "workflow", label: "AI 协作流程", hint: "可由团队复用的步骤、工具和检查点" },
  { key: "solution", label: "标准方案", hint: "通用能力、组件和适用条件" },
  { key: "delivery", label: "交付与复盘", hint: "验收指标、上线反馈和后续跟进" },
] as const;
type Stage = typeof stages[number];
type Dimension = typeof dimensions[number]["key"];
type MaterialExcerpt = { dimension: Dimension; text: string; line: number };
type MaterialReference = MaterialExcerpt & { file: string };
type Opportunity = {
  id: string;
  title: string;
  customer: string;
  nextAction: string;
  stage: Stage;
  evidence?: Partial<Record<Dimension, string>>;
  reusedPattern?: { dimension: Dimension; text: string; projectIds: string[] };
  projectId?: string;
  materialNames?: string[];
  materialReferences?: MaterialReference[];
};

function newOpportunity(): Opportunity {
  return { id: crypto.randomUUID(), title: "", customer: "", nextAction: "", stage: stages[0] };
}

function patternKey(text: string) {
  return text.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/[。.!！]+$/, "");
}

const materialHeadings: Record<Dimension, RegExp> = {
  planning: /需求|痛点|机会|客户背景|业务策划/,
  value: /价值|收益|投入产出|ROI/i,
  workflow: /流程|协作|工作流/,
  solution: /方案|能力|组件|实施路径/,
  delivery: /验收|交付|上线|复盘/,
};

function extractMaterial(text: string): MaterialExcerpt[] {
  const excerpts: MaterialExcerpt[] = [];
  let current: Dimension | undefined;
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    const heading = /^(?:#{1,6}\s+(.+)|([^：:]{1,25})[：:]\s*)$/.exec(line);
    if (heading) {
      const title = heading[1] ?? heading[2];
      current = dimensions.find(({ key }) => materialHeadings[key].test(title))?.key;
    } else if (current && line) {
      const content = line.replace(/^(?:[-*+]\s+|\d+[.)、]\s*)/, "");
      excerpts.push({ dimension: current, text: content, line: index + 1 });
    }
  }
  return excerpts;
}

function collectPatterns(items: Opportunity[], dimension: Dimension) {
  type Source = { id: string; title: string; references: MaterialReference[] };
  const entries = new Map<string, { text: string; projects: Map<string, Source> }>();
  for (const item of items) {
    const evidence = item.evidence?.[dimension];
    const notes = [typeof evidence === "string" ? evidence : "", dimension === "planning" ? item.nextAction : ""];
    const reusedKey = item.reusedPattern?.dimension === dimension ? patternKey(item.reusedPattern.text) : "";
    for (const line of notes.join("\n").split(/[\n；;]+/)) {
      const text = line.trim();
      const key = patternKey(text);
      if (!key || key === reusedKey) continue;
      const entry = entries.get(key) ?? { text, projects: new Map<string, Source>() };
      const projectKey = item.projectId ?? item.id;
      const source = entry.projects.get(projectKey) ?? { id: item.id, title: item.title, references: [] };
      const references = item.materialReferences?.filter((reference) =>
        reference.dimension === dimension && patternKey(reference.text) === key) ?? [];
      for (const reference of references) {
        if (!source.references.some(({ file, line }) => file === reference.file && line === reference.line)) {
          source.references.push(reference);
        }
      }
      entry.projects.set(projectKey, source);
      entries.set(key, entry);
    }
  }
  return [...entries].filter(([, entry]) => entry.projects.size > 1)
    .sort(([, a], [, b]) => b.projects.size - a.projects.size);
}

function readOpportunities(): Opportunity[] {
  try {
    const stored: unknown = JSON.parse(safeStorageGet(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((item): item is Opportunity => item && typeof item.id === "string"
      && item.id.trim() && typeof item.title === "string" && item.title.trim() && typeof item.customer === "string"
      && typeof item.nextAction === "string" && stages.includes(item.stage));
  } catch {
    return [];
  }
}

export function PresalesWorkbench({ onBack }: { onBack: () => void }) {
  const projects = useProjectStore((state) => state.projects);
  const [items, setItems] = useState<Opportunity[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [filter, setFilter] = useState<Stage | null>(null);
  const [draft, setDraft] = useState<Opportunity | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dimension, setDimension] = useState<Dimension>("planning");
  const [materialFeedback, setMaterialFeedback] = useState<{ draftId: string; message: string }>();
  const visible = items.filter((item) => !filter || item.stage === filter);
  const patterns = collectPatterns(items, dimension);

  useEffect(() => {
    let current = true;
    void invoke<Opportunity[]>("list_presales_opportunities", { legacy: readOpportunities() }).then(
      (rows) => {
        if (!current) return;
        setItems(rows);
        setLoadState("ready");
      },
      () => { if (current) setLoadState("error"); },
    );
    return () => { current = false; };
  }, [loadAttempt]);

  function edit(item: Opportunity) {
    setSaveError(false);
    setMaterialFeedback(undefined);
    setDraft(item);
  }

  async function readMaterial(file: File, draftId: string) {
    const feedback = (message: string) => setMaterialFeedback({ draftId, message });
    try {
      if (file.size > 1024 * 1024 || !/\.(md|markdown|txt)$/i.test(file.name)) {
        throw new Error("请选择不超过 1 MB 的 Markdown 或文本文件。");
      }
      const extracted = extractMaterial(await file.text());
      if (!extracted.length) {
        feedback("未找到可归类的内容。材料可使用「需求」「价值」「工作流」「方案」或「验收」作为章节标题。");
        return;
      }
      setDraft((current) => {
        if (!current || current.id !== draftId) return current;
        const evidence = { ...current.evidence };
        for (const { key } of dimensions) {
          const lines = extracted.filter((excerpt) => excerpt.dimension === key).map((excerpt) => excerpt.text);
          if (lines.length) {
            evidence[key] = [...new Set([...(evidence[key]?.split("\n") ?? []), ...lines])].join("\n");
          }
        }
        const materialReferences = [...(current.materialReferences ?? [])];
        for (const excerpt of extracted) {
          if (!materialReferences.some((reference) => reference.file === file.name && reference.line === excerpt.line
            && reference.dimension === excerpt.dimension && reference.text === excerpt.text)) {
            materialReferences.push({ ...excerpt, file: file.name });
          }
        }
        return { ...current, evidence, materialReferences, materialNames: [...new Set([...(current.materialNames ?? []), file.name])] };
      });
      feedback("线索已填入草稿，请核对分类和内容后保存。");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "无法读取材料。");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft?.title.trim() || saving) return;
    const item = { ...draft, title: draft.title.trim(), customer: draft.customer.trim(), nextAction: draft.nextAction.trim() };
    setSaveError(false);
    setSaving(true);
    try {
      await invoke("save_presales_opportunity", { opportunity: item });
      setItems((existing) => [item, ...existing.filter(({ id }) => id !== item.id)]);
      setFilter(null);
      setDraft(null);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  return <div className="presales-workbench">
    <header className="presales-intro">
      <div>
        <h2><BriefcaseBusiness size={21} /> 售前项目</h2>
        <p>跟进项目，并把重复出现的需求和经验整理成下一次可用的做法。</p>
      </div>
      <div className="presales-actions">
        <button className="chip" type="button" onClick={onBack}><ArrowLeft size={14} /> 返回聊天</button>
        <button className="chip chip--on" type="button" disabled={loadState !== "ready" || saving} onClick={() => edit(newOpportunity())}><Plus size={14} /> 新建售前项目</button>
      </div>
    </header>
    {loadState === "error" && <p role="alert">无法读取售前数据库。 <button type="button" className="chip" onClick={() => {
      setLoadState("loading");
      setLoadAttempt((value) => value + 1);
    }}>重试读取</button></p>}
    <div className="presales-stages" role="group" aria-label="按阶段筛选">
      {([null, ...stages] as const).map((stage) => (
        <button key={stage ?? "all"} type="button" aria-pressed={filter === stage}
          onClick={() => setFilter(stage)}>
          <span>{stage ?? "全部项目"}</span>
          <strong>{stage ? items.filter((item) => item.stage === stage).length : items.length}</strong>
        </button>
      ))}
    </div>
    {draft && <form onSubmit={save} aria-label="编辑售前项目">
      <fieldset className="presales-form" disabled={saving}>
      <label>项目名称<input autoFocus required value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>客户名称<input value={draft.customer}
        onChange={(event) => setDraft({ ...draft, customer: event.target.value })} /></label>
      {projects.length > 0 && <label>关联已有项目<select value={draft.projectId ?? ""}
        onChange={(event) => {
          const project = projects.find(({ id }) => id === event.target.value);
          setDraft({ ...draft, projectId: project?.id, title: draft.title || project?.name || "" });
        }}>
        <option value="">选择项目</option>
        {projects.map(({ id, name, path }) => <option key={id} value={id} title={path}>{name}</option>)}
      </select></label>}
      <label>售前阶段<select value={draft.stage}
        onChange={(event) => setDraft({ ...draft, stage: event.target.value as Stage })}>
        {stages.map((stage) => <option key={stage}>{stage}</option>)}
      </select></label>
      <label className="presales-wide">下一步行动<textarea rows={3} value={draft.nextAction}
        onChange={(event) => setDraft({ ...draft, nextAction: event.target.value })} /></label>
      <details className="presales-wide presales-evidence">
        <summary>沉淀项目经验</summary>
        <p>每行记录一条。两个以上项目出现的同一条目会进入跨项目共性。</p>
        <label>导入项目材料
          <input type="file" accept=".md,.markdown,.txt" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void readMaterial(file, draft.id);
          }} />
        </label>
        {materialFeedback?.draftId === draft.id && <p role="status">{materialFeedback.message}</p>}
        {dimensions.map(({ key, label, hint }) => <label key={key}>{label}
          <textarea rows={2} placeholder={hint} value={draft.evidence?.[key] ?? ""}
            onChange={(event) => setDraft({ ...draft, evidence: { ...draft.evidence, [key]: event.target.value } })} />
        </label>)}
      </details>
      {saveError && <p className="presales-wide" role="alert">无法保存到售前数据库，表单内容已保留。请重试。</p>}
      <div className="presales-actions presales-wide">
        <button type="button" className="chip" onClick={() => setDraft(null)}>取消</button>
        <button type="submit" className="chip chip--on" disabled={!draft.title.trim()}>{saving ? "正在保存…" : "保存项目"}</button>
      </div>
      </fieldset>
    </form>}
    <section className="presales-patterns" aria-labelledby="presales-patterns-title">
      <h3 id="presales-patterns-title">跨项目共性</h3>
      <div className="presales-actions" role="group" aria-label="共性维度">
        {dimensions.map(({ key, label }) => <button key={key} className={`chip${key === dimension ? " chip--on" : ""}`}
          type="button" aria-pressed={key === dimension} onClick={() => setDimension(key)}>{label}</button>)}
      </div>
      {patterns.length === 0 && <p>暂无重复条目。可在项目的「沉淀项目经验」中补充记录。</p>}
      {patterns.map(([key, { text, projects }]) => <div className="presales-pattern" key={key}>
        <div>
          <strong>{text}</strong>
          <small>{projects.size} 个来源项目 · {[...projects.values()].map((project) => project.title).join("、")}</small>
          {[...projects.values()].some((project) => project.references.length > 0) &&
            <details className="presales-recorded">
              <summary>查看材料出处</summary>
              <ul>{[...projects.values()].flatMap(({ id, title, references }) =>
                references.map(({ file, line }) => <li key={JSON.stringify([id, file, line])}>
                  {title} · {file} 第 {line} 行
                </li>))}</ul>
            </details>}
        </div>
        <button className="chip" type="button" disabled={saving} onClick={() => edit({
          ...newOpportunity(),
          nextAction: dimension === "planning" ? text : "",
          evidence: { [dimension]: text },
          reusedPattern: { dimension, text, projectIds: [...projects.values()].map((project) => project.id) },
        })}>用于新项目</button>
      </div>)}
    </section>
    <section className="presales-list" aria-label="售前项目列表">
      {loadState === "loading" && <p className="presales-empty" role="status">正在读取售前项目…</p>}
      {loadState === "ready" && visible.length === 0 && <p className="presales-empty" role="status">{
        items.length ? "该阶段暂无项目。" : "暂无售前项目。点击「新建售前项目」开始跟进。"
      }</p>}
      {visible.map((item) => <article key={item.id}>
        <div className="presales-item-head">
          <div><h3>{item.title}</h3>{item.customer && <p>{item.customer}</p>}</div>
          <span className="presales-stage">{item.stage}</span>
          <button className="chip chip--icon" type="button" disabled={saving} aria-label={`编辑 ${item.title}`}
            onClick={() => edit(item)}><PencilLine size={14} /></button>
        </div>
        {item.nextAction && <p className="presales-next">{item.nextAction}</p>}
        {item.projectId && <p className="presales-source">关联项目 · {projects.find(({ id }) => id === item.projectId)?.name ?? "目录已移除"}</p>}
        {item.materialNames?.length ? <p className="presales-source">材料来源 · {item.materialNames.join("、")}</p> : null}
        {item.reusedPattern && (
          <p className="presales-source">复用自 · {items.filter((source) =>
            item.reusedPattern?.projectIds.includes(source.id)).map((source) => source.title).join("、")}</p>
        )}
        {dimensions.some(({ key }) => item.evidence?.[key]?.trim()) && <details className="presales-recorded">
          <summary>项目经验</summary>
          <dl>{dimensions.map(({ key, label }) => {
            const note = item.evidence?.[key]?.trim();
            return note ? <div key={key}><dt>{label}</dt><dd>{note}</dd></div> : null;
          })}</dl>
        </details>}
      </article>)}
    </section>
  </div>;
}
