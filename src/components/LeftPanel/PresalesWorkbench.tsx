import { useState, type FormEvent } from "react";
import { ArrowLeft, BriefcaseBusiness, PencilLine, Plus } from "lucide-react";
import { safeStorageGet, safeStorageSet } from "@/lib/safeLocalStorage";
import "./presalesWorkbench.css";

const STORAGE_KEY = "intentloom.presales.opportunities";
const stages = ["需求沟通", "方案准备", "演示与验证", "已归档"] as const;
type Stage = typeof stages[number];
type Opportunity = { id: string; title: string; customer: string; nextAction: string; stage: Stage };

function readOpportunities(): Opportunity[] {
  try {
    const stored: unknown = JSON.parse(safeStorageGet(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((item): item is Opportunity => item && typeof item.id === "string"
      && typeof item.title === "string" && typeof item.customer === "string"
      && typeof item.nextAction === "string" && stages.includes(item.stage));
  } catch {
    return [];
  }
}

export function PresalesWorkbench({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState(readOpportunities);
  const [filter, setFilter] = useState<Stage | null>(null);
  const [draft, setDraft] = useState<Opportunity | null>(null);
  const [saveError, setSaveError] = useState(false);
  const visible = items.filter((item) => !filter || item.stage === filter);

  function edit(item: Opportunity) {
    setSaveError(false);
    setDraft(item);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft?.title.trim()) return;
    const item = { ...draft, title: draft.title.trim(), customer: draft.customer.trim(), nextAction: draft.nextAction.trim() };
    const next = [item, ...items.filter((existing) => existing.id !== item.id)];
    if (!safeStorageSet(STORAGE_KEY, JSON.stringify(next))) {
      setSaveError(true);
      return;
    }
    setItems(next);
    setFilter(null);
    setDraft(null);
  }

  return <div className="presales-workbench">
    <header className="presales-intro">
      <div>
        <h2><BriefcaseBusiness size={21} /> 售前项目</h2>
        <p>跟进客户需求、方案准备和下一步行动。</p>
      </div>
      <div className="presales-actions">
        <button className="chip" type="button" onClick={onBack}><ArrowLeft size={14} /> 返回聊天</button>
        <button className="chip chip--on" type="button" onClick={() => edit({
          id: crypto.randomUUID(), title: "", customer: "", nextAction: "", stage: stages[0],
        })}><Plus size={14} /> 新建售前项目</button>
      </div>
    </header>
    <div className="presales-stages" role="group" aria-label="按阶段筛选">
      {([null, ...stages] as const).map((stage) => (
        <button key={stage ?? "all"} type="button" aria-pressed={filter === stage}
          onClick={() => setFilter(stage)}>
          <span>{stage ?? "全部项目"}</span>
          <strong>{stage ? items.filter((item) => item.stage === stage).length : items.length}</strong>
        </button>
      ))}
    </div>
    {draft && <form className="presales-form" onSubmit={save} aria-label="编辑售前项目">
      <label>项目名称<input autoFocus required value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>客户名称<input value={draft.customer}
        onChange={(event) => setDraft({ ...draft, customer: event.target.value })} /></label>
      <label>售前阶段<select value={draft.stage}
        onChange={(event) => setDraft({ ...draft, stage: event.target.value as Stage })}>
        {stages.map((stage) => <option key={stage}>{stage}</option>)}
      </select></label>
      <label className="presales-wide">下一步行动<textarea rows={3} value={draft.nextAction}
        onChange={(event) => setDraft({ ...draft, nextAction: event.target.value })} /></label>
      {saveError && <p className="presales-wide" role="alert">无法写入本地存储，请重试。</p>}
      <div className="presales-actions presales-wide">
        <button type="button" className="chip" onClick={() => setDraft(null)}>取消</button>
        <button type="submit" className="chip chip--on" disabled={!draft.title.trim()}>保存项目</button>
      </div>
    </form>}
    <section className="presales-list" aria-label="售前项目列表">
      {visible.length === 0 && <p className="presales-empty" role="status">{
        items.length ? "该阶段暂无项目。" : "暂无售前项目。点击「新建售前项目」开始跟进。"
      }</p>}
      {visible.map((item) => <article key={item.id}>
        <div className="presales-item-head">
          <div><h3>{item.title}</h3>{item.customer && <p>{item.customer}</p>}</div>
          <span className="presales-stage">{item.stage}</span>
          <button className="chip chip--icon" type="button" aria-label={`编辑 ${item.title}`}
            onClick={() => edit(item)}><PencilLine size={14} /></button>
        </div>
        {item.nextAction && <p className="presales-next">{item.nextAction}</p>}
      </article>)}
    </section>
  </div>;
}
