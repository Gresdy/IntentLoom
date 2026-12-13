import { useEffect, useState, useMemo } from "react";
import {
  Plus,
  Trash2,
  Database,
  FileText,
  Search,
  Send,
  RefreshCw,
  AlertCircle,
  Loader2,
  BookOpen,
  Settings as SettingsIcon,
  X,
  Pencil,
  Check,
} from "lucide-react";
import { useKnowledgeBaseStore } from "../../stores/knowledgeBaseStore";
import type { KnowledgeBase, KbDocument } from "../../shared/types";
import { useToastStore } from "../../lib/useToast";
import { ConfirmDialog } from "@/components/common/Dialog";

const fmtSize = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

const statusLabel: Record<KbDocument["status"], string> = {
  pending: "等待中",
  ingesting: "处理中",
  ready: "就绪",
  failed: "失败",
};

export function KnowledgeBasePanel() {
  const {
    bases,
    activeKbId,
    documentsByKb,
    loadingBases,
    baseLoadError,
    documentLoads,
    importingKbId,
    searching,
    asking,
    lastResult,
    askHistory,
    error,
    loadBases,
    setActiveKb,
    createBase,
    updateBase,
    deleteBase,
    loadDocuments,
    importDocuments,
    deleteDocument,
    ask,
    search,
    clearAsk,
  } = useKnowledgeBaseStore();
  const addToast = useToastStore((s) => s.addToast);
  // Replaces the two synchronous `window.confirm()` calls in
    // `handleDeleteKb` / `handleDeleteDoc` with a single
    // in-project modal so the destructive action picks up
    // brand chrome + Esc cancel instead of blocking the
    // renderer thread. We pre-validate the delete via the
    // click handler, then open the modal — the actual delete
    // is dispatched from the modal's onConfirm.
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "kb"; name: string; id: string }
    | { kind: "doc"; name: string; id: string }
    | null
  >(null);

  const [showCreate, setShowCreate] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [question, setQuestion] = useState("");
  const [tab, setTab] = useState<"ask" | "search">("ask");

  const activeKb = useMemo(
    () => bases.find((b) => b.id === activeKbId) ?? null,
    [bases, activeKbId],
  );
  const cachedDocs = activeKbId ? documentsByKb[activeKbId] : undefined;
  const activeDocs = cachedDocs ?? [];
  const documentLoad = activeKbId ? documentLoads[activeKbId] : undefined;
  const visibleResult = lastResult?.kbId === activeKbId && lastResult.mode === tab ? lastResult : null;
  const lastCitations = visibleResult?.citations ?? [];
  const prompt = visibleResult?.prompt;
  const activeHistory = askHistory.filter((entry) => entry.kbId === activeKbId);

  useEffect(() => {
    void loadBases();
  }, [loadBases]);

  useEffect(() => {
    if (activeKbId && !cachedDocs) {
      void loadDocuments(activeKbId);
    }
  }, [activeKbId, cachedDocs, loadDocuments]);

  const handleCreate = async (form: CreateKbForm) => {
    try {
      const kb = await createBase(form);
      setShowCreate(false);
      addToast({ type: "success", message: `已创建知识库：${kb.name}` });
    } catch (e) {
      addToast({ type: "error", message: `创建失败：${e}` });
    }
  };

  const handleDeleteKb = (kb: KnowledgeBase) => {
    setPendingDelete({ kind: "kb", name: kb.name, id: kb.id });
  };

  const runDeleteKb = async () => {
    if (!pendingDelete || pendingDelete.kind !== "kb") return;
    const id = pendingDelete.id;
    const name = pendingDelete.name;
    try {
      await deleteBase(id);
      addToast({ type: "success", message: `已删除 ${name}` });
    } catch (e) {
      addToast({ type: "error", message: `删除失败：${e}` });
    }
  };

  const handleImportDoc = async () => {
    if (!activeKb) return;
    try {
      const outcomes = await importDocuments(activeKb.id);
      const imported = outcomes.filter((outcome) => outcome.status === "imported");
      const failed = outcomes.filter((outcome) => outcome.status === "failed");
      if (imported.length) {
        addToast({ type: "success", message: `已导入 ${imported.length} 份文档` });
      }
      if (failed.length) {
        const message = failed.length === 1 ? failed[0].message : `${failed.length} 份文档导入失败，可在列表中查看原因`;
        addToast({ type: "error", message });
      }
    } catch (error) {
      addToast({ type: "error", message: `入库失败：${error}` });
    }
  };

  const handleDeleteDoc = (doc: KbDocument) => {
    setPendingDelete({ kind: "doc", name: doc.name, id: doc.id });
  };

  const runDeleteDoc = async () => {
    if (!pendingDelete || pendingDelete.kind !== "doc") return;
    const id = pendingDelete.id;
    const name = pendingDelete.name;
    try {
      await deleteDocument(id);
      addToast({ type: "success", message: `已删除 ${name}` });
    } catch (e) {
      addToast({ type: "error", message: `删除失败：${e}` });
    }
  };

  const runKnowledgeQuery = async () => {
    if (!activeKb || asking || searching) return;
    const q = question.trim();
    if (!q) return;
    try {
      if (tab === "search") await search(activeKb.id, q);
      else await ask(activeKb.id, q);
    } catch (e) {
      if (useKnowledgeBaseStore.getState().activeKbId === activeKb.id) {
        addToast({ type: "error", message: `检索失败：${e}` });
      }
    }
  };

  const handleCopyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      addToast({ type: "success", message: "已复制 RAG prompt，可粘贴到聊天" });
    } catch {
      addToast({ type: "error", message: "复制失败" });
    }
  };

  return (
    <div className="kb-viewport">
      <div className="kb-root">
      {/* ── 左：KB 列表 ───────────────────────────────────── */}
      <aside className="kb-col kb-col--left">
        <header className="kb-col__head">
          <div className="kb-col__title">
            <Database size={14} />
            <span>知识库</span>
          </div>
          <button
            className="chip chip--on chip--icon"
            onClick={() => setShowCreate(true)}
            title="新建知识库"
          >
            <Plus size={12} />
          </button>
        </header>
        <div className="kb-list">
          {loadingBases && bases.length === 0 && (
            <div className="kb-empty">
              <Loader2 size={14} className="spin" /> 加载中…
            </div>
          )}
          {baseLoadError && (
            <div className="kb-error" role="alert">
              <AlertCircle size={14} /> 知识库读取失败：{baseLoadError}
              <button type="button" className="chip" onClick={() => void loadBases()}>重试</button>
            </div>
          )}
          {!loadingBases && !baseLoadError && bases.length === 0 && (
            <div className="kb-empty">还没有知识库，点击右上角 + 创建。</div>
          )}
          {bases.map((kb) => (
            <button
              key={kb.id}
              className={`kb-list__item${activeKbId === kb.id ? " active" : ""}`}
              onClick={() => setActiveKb(kb.id)}
            >
              <div className="kb-list__name">{kb.name}</div>
              <div className="kb-list__meta">
                {kb.documentCount} 文档 · {kb.chunkCount} 切片
              </div>
              {kb.description && (
                <div className="kb-list__desc">{kb.description}</div>
              )}
            </button>
          ))}
        </div>
      </aside>

      {/* ── 中：文档列表 ───────────────────────────────────── */}
      <section className="kb-col kb-col--mid">
        {activeKb ? (
          <>
            <header className="kb-col__head">
              <div className="kb-col__title">
                <FileText size={14} />
                <span>文档</span>
                <span className="kb-col__sub">{activeKb.name}</span>
              </div>
              <div className="kb-col__actions">
                <button
                  className="chip chip--icon"
                  onClick={() => setShowSettings(true)}
                  title="知识库设置"
                >
                  <SettingsIcon size={12} />
                </button>
                <button
                  className="chip chip--icon"
                  onClick={() => activeKbId && loadDocuments(activeKbId)}
                  title="刷新"
                  disabled={documentLoad?.status === "loading"}
                >
                  <RefreshCw size={12} />
                </button>
                <button
                  className="chip chip--on chip--icon"
                  onClick={handleImportDoc}
                  title="导入文档"
                  disabled={!!importingKbId}
                >
                  {importingKbId === activeKb.id ? <Loader2 size={12} className="spin" /> : <Plus size={12} />}
                </button>
                <button
                  className="chip chip--icon"
                  onClick={() => handleDeleteKb(activeKb)}
                  title="删除知识库"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </header>
            <div className="kb-docs">
              {documentLoad?.status === "loading" && activeDocs.length === 0 && (
                <div className="kb-empty">
                  <Loader2 size={14} className="spin" /> 加载文档…
                </div>
              )}
              {documentLoad?.status === "error" && (
                <div className="kb-error" role="alert">
                  <AlertCircle size={14} /> 文档读取失败：{documentLoad.message}
                  <button type="button" className="chip" onClick={() => void loadDocuments(activeKb.id)}>重试</button>
                </div>
              )}
              {cachedDocs && !documentLoad && activeDocs.length === 0 && (
                <div className="kb-empty">
                  暂无文档，点击右上 + 导入 md / txt / pdf / docx / html。
                </div>
              )}
              {activeDocs.map((doc) => {
                const isIngesting = doc.status === "ingesting";
                return (
                  <div key={doc.id} className="kb-doc">
                    <div className="kb-doc__main">
                      <FileText size={14} className="ilo-fg-dim" />
                      <div className="kb-doc__body">
                        <div className="kb-doc__name" title={doc.sourcePath}>
                          {doc.name}
                        </div>
                        <div className="kb-doc__meta">
                          {fmtSize(doc.sizeBytes)} · {doc.charCount} 字 ·{" "}
                          {doc.chunkCount} 切片
                        </div>
                        {doc.error && (
                          <div className="kb-doc__err">
                            <AlertCircle size={11} /> {doc.error}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="kb-doc__aside">
                      <span
                        className={`kb-doc__status kb-doc__status--${doc.status}`}
                      >
                        {isIngesting ? (
                          <>
                            <Loader2 size={10} className="spin" /> 处理中
                          </>
                        ) : (
                          statusLabel[doc.status]
                        )}
                      </span>
                      <button
                        className="chip chip--icon"
                        onClick={() => handleDeleteDoc(doc)}
                        title="删除文档"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="kb-empty kb-empty--center">
            请在左侧选择一个知识库
          </div>
        )}
      </section>

      {/* ── 右：问答 / 检索 ───────────────────────────────────── */}
      <section className="kb-col kb-col--right">
        {activeKb ? (
          <>
            <header className="kb-col__head">
              <div className="kb-col__title">
                <BookOpen size={14} />
                <span>{tab === "ask" ? "知识库问答" : "检索"}</span>
              </div>
              <div className="kb-col__actions">
                <button
                  className={`chip${tab === "ask" ? " chip--on" : ""}`}
                  onClick={() => setTab("ask")}
                  aria-pressed={tab === "ask"}
                >
                  问答
                </button>
                <button
                  className={`chip${tab === "search" ? " chip--on" : ""}`}
                  onClick={() => setTab("search")}
                  aria-pressed={tab === "search"}
                >
                  检索
                </button>
              </div>
            </header>
            <div className="kb-ask">
              <textarea
                className="kb-ask__input"
                placeholder={
                  tab === "ask"
                    ? "向知识库提问，系统会检索相关文档并构造 RAG prompt…"
                    : "输入关键字，检索最相似的 chunk…"
                }
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                rows={3}
              />
              <div className="kb-ask__bar">
                <span className="kb-ask__hint">
                  将使用 {activeKb.embedModel}（{activeKb.provider}）
                </span>
                <div className="kb-ask__actions">
                  {visibleResult && (
                    <button className="chip" onClick={clearAsk}>
                      清空
                    </button>
                  )}
                  {prompt && (
                    <button type="button" className="chip" onClick={() => void handleCopyPrompt(prompt)}>
                      复制 RAG prompt
                    </button>
                  )}
                  <button
                    className="chip chip--on"
                    onClick={() => void runKnowledgeQuery()}
                    disabled={asking || searching || !question.trim()}
                  >
                    {asking || searching ? (
                      <Loader2 size={12} className="spin" />
                    ) : tab === "ask" ? (
                      <Send size={12} />
                    ) : (
                      <Search size={12} />
                    )}
                    <span>{tab === "ask" ? "生成 prompt" : "检索"}</span>
                  </button>
                </div>
              </div>

              {lastCitations.length > 0 && (
                <div className="kb-citations">
                  <div className="kb-citations__head">
                    <span>引用 {lastCitations.length} 条</span>
                  </div>
                  {lastCitations.map((c, i) => (
                    <div key={c.chunkId} className="kb-cite">
                      <div className="kb-cite__head">
                        <span className="kb-cite__idx">[{i + 1}]</span>
                        <span className="kb-cite__doc">{c.docName}</span>
                        <span className="kb-cite__ord">chunk #{c.ord}</span>
                        <span className="kb-cite__score">
                          相似度 {(c.score * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="kb-cite__preview">{c.preview}…</div>
                    </div>
                  ))}
                </div>
              )}

              {visibleResult && lastCitations.length === 0 && (
                <p className="kb-empty" role="status">没有匹配的文档片段</p>
              )}

              {lastCitations.length === 0 &&
                activeHistory.length > 0 &&
                tab === "ask" && (
                <div className="kb-history">
                  <div className="kb-citations__head">最近问答</div>
                  {activeHistory.slice(0, 5).map((h) => (
                    <div key={h.id} className="kb-history__row">
                      <div className="kb-history__q">{h.question}</div>
                      <button
                        className="chip"
                        onClick={() => handleCopyPrompt(h.prompt)}
                      >
                        复制 RAG prompt
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {error && (
                <div className="kb-error">
                  <AlertCircle size={12} /> {error}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="kb-empty kb-empty--center">请先选择知识库</div>
        )}
      </section>

      </div>

      {showCreate && (
        <CreateKbModal
          onClose={() => setShowCreate(false)}
          onSubmit={handleCreate}
        />
      )}
      {showSettings && activeKb && (
        <KbSettingsModal
          kb={activeKb}
          onClose={() => setShowSettings(false)}
          onSubmit={async (patch) => {
            try {
              await updateBase(activeKb.id, patch);
              addToast({ type: "success", message: "已保存" });
              setShowSettings(false);
            } catch (e) {
              addToast({ type: "error", message: `保存失败：${e}` });
            }
          }}
        />
      )}
      <ConfirmDialog
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={async () => {
          const kind = pendingDelete?.kind;
          setPendingDelete(null);
          if (kind === "kb") await runDeleteKb();
          else if (kind === "doc") await runDeleteDoc();
        }}
        title={pendingDelete?.kind === "kb" ? "删除知识库" : "删除文档"}
        message={
          pendingDelete
            ? pendingDelete.kind === "kb"
              ? `确定删除知识库「${pendingDelete.name}」？所有文档与向量将被清除。`
              : `确定删除「${pendingDelete.name}」？相关向量会被一起清理。`
            : ""
        }
        confirmText="删除"
        variant="danger"
      />
    </div>
  );
}

interface CreateKbForm {
  name: string;
  description?: string;
  apiBase?: string;
  apiKey?: string;
  embedModel?: string;
  chunkSize?: number;
  chunkOverlap?: number;
  topK?: number;
}

function CreateKbModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (f: CreateKbForm) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [apiBase, setApiBase] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [embedModel, setEmbedModel] = useState("text-embedding-3-small");
  const [chunkSize, setChunkSize] = useState(500);
  const [chunkOverlap, setChunkOverlap] = useState(50);
  const [topK, setTopK] = useState(5);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer drawer--narrow"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer__head">
          <div className="drawer__title">
            <Database size={14} /> 新建知识库
          </div>
          <button className="chip chip--icon" onClick={onClose}>
            <X size={14} />
          </button>
        </header>
        <div className="drawer__body drawer__body--single">
          <div className="kb-form">
            <Field label="名称 *">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：产品手册"
              />
            </Field>
            <Field label="描述">
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="可选，写清知识库用途"
              />
            </Field>
            <Field label="嵌入 API Base">
              <input
                value={apiBase}
                onChange={(e) => setApiBase(e.target.value)}
              />
            </Field>
            <Field label="API Key">
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
              />
            </Field>
            <Field label="嵌入模型">
              <input
                value={embedModel}
                onChange={(e) => setEmbedModel(e.target.value)}
              />
            </Field>
            <div className="kb-form__row">
              <Field label="切片大小">
                <input
                  type="number"
                  value={chunkSize}
                  min={50}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                />
              </Field>
              <Field label="重叠">
                <input
                  type="number"
                  value={chunkOverlap}
                  min={0}
                  onChange={(e) => setChunkOverlap(Number(e.target.value))}
                />
              </Field>
              <Field label="Top-K">
                <input
                  type="number"
                  value={topK}
                  min={1}
                  onChange={(e) => setTopK(Number(e.target.value))}
                />
              </Field>
            </div>
          </div>
        </div>
        <footer className="drawer__actions">
          <button className="chip" onClick={onClose}>
            取消
          </button>
          <button
            className="chip chip--on"
            disabled={!name.trim()}
            onClick={() =>
              onSubmit({
                name: name.trim(),
                description: description.trim() || undefined,
                apiBase: apiBase.trim() || undefined,
                apiKey: apiKey.trim() || undefined,
                embedModel: embedModel.trim() || undefined,
                chunkSize,
                chunkOverlap,
                topK,
              })
            }
          >
            <Check size={12} /> 创建
          </button>
        </footer>
      </aside>
    </div>
  );
}

function KbSettingsModal({
  kb,
  onClose,
  onSubmit,
}: {
  kb: KnowledgeBase;
  onClose: () => void;
  onSubmit: (patch: Partial<CreateKbForm>) => void;
}) {
  const [apiBase, setApiBase] = useState(kb.apiBase);
  const [apiKey, setApiKey] = useState("");
  const [embedModel, setEmbedModel] = useState(kb.embedModel);
  const [chunkSize, setChunkSize] = useState(kb.chunkSize);
  const [chunkOverlap, setChunkOverlap] = useState(kb.chunkOverlap);
  const [topK, setTopK] = useState(kb.topK);
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer drawer--narrow"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer__head">
          <div className="drawer__title">
            <Pencil size={14} /> {kb.name} · 设置
          </div>
          <button className="chip chip--icon" onClick={onClose}>
            <X size={14} />
          </button>
        </header>
        <div className="drawer__body drawer__body--single">
          <div className="kb-form">
            <Field label="嵌入 API Base">
              <input
                value={apiBase}
                onChange={(e) => setApiBase(e.target.value)}
              />
            </Field>
            <Field label="API Key">
              <input
                type="password"
                value={apiKey}
                placeholder={kb.hasApiKey ? "已配置；留空则保持不变" : "未配置"}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </Field>
            <Field label="嵌入模型">
              <input
                value={embedModel}
                onChange={(e) => setEmbedModel(e.target.value)}
              />
            </Field>
            <div className="kb-form__row">
              <Field label="切片大小">
                <input
                  type="number"
                  value={chunkSize}
                  min={50}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                />
              </Field>
              <Field label="重叠">
                <input
                  type="number"
                  value={chunkOverlap}
                  min={0}
                  onChange={(e) => setChunkOverlap(Number(e.target.value))}
                />
              </Field>
              <Field label="Top-K">
                <input
                  type="number"
                  value={topK}
                  min={1}
                  onChange={(e) => setTopK(Number(e.target.value))}
                />
              </Field>
            </div>
          </div>
        </div>
        <footer className="drawer__actions">
          <button className="chip" onClick={onClose}>
            取消
          </button>
          <button
            className="chip chip--on"
            onClick={() =>
              onSubmit({
                apiBase: apiBase.trim() || undefined,
                apiKey: apiKey.trim() || undefined,
                embedModel: embedModel.trim() || undefined,
                chunkSize,
                chunkOverlap,
                topK,
              })
            }
          >
            <Check size={12} /> 保存
          </button>
        </footer>
      </aside>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="kb-form__field">
      <span className="kb-form__label">{label}</span>
      {children}
    </label>
  );
}

export default KnowledgeBasePanel;
