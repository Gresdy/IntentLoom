import { create } from "zustand";
import { invoke } from "../lib/tauri";
import type {
  KnowledgeBase,
  KbDocument,
  KbCitation,
  KbAskResult,
  KbIngestResult,
} from "../shared/types";

/// 知识库模块的 Zustand store。
/// - `bases` 缓存所有 KB（顶栏面板展示用）
/// - `activeKbId` 当前选中的 KB（右侧详情面板绑定）
/// - `documentsByKb` 按 KB 缓存文档列表，避免重复拉取
/// - `askHistory` 仅做最近 N 条的内存缓存，UI 用，不入库（v2 再做持久化）

const MAX_ASK_HISTORY = 50;

interface AskHistoryEntry {
  id: string;
  kbId: string;
  question: string;
  prompt: string;
  citations: KbCitation[];
  createdAt: number;
}

type DocumentImportOutcome =
  | { status: "imported"; result: KbIngestResult }
  | { status: "failed"; message: string };

type DocumentLoad = { status: "loading" } | { status: "error"; message: string };

interface KnowledgeBaseState {
  bases: KnowledgeBase[];
  activeKbId: string | null;
  documentsByKb: Record<string, KbDocument[]>;
  loadingBases: boolean;
  baseLoadError: string | null;
  documentLoads: Record<string, DocumentLoad>;
  importingKbId: string | null;
  searching: boolean;
  asking: boolean;
  lastResult: {
    kbId: string;
    mode: "ask" | "search";
    citations: KbCitation[];
    prompt?: string;
  } | null;
  askHistory: AskHistoryEntry[];
  error: string | null;

  loadBases: () => Promise<void>;
  setActiveKb: (id: string | null) => void;
  createBase: (input: {
    name: string;
    description?: string;
    provider?: string;
    apiBase?: string;
    apiKey?: string;
    embedModel?: string;
    chunkSize?: number;
    chunkOverlap?: number;
    topK?: number;
  }) => Promise<KnowledgeBase>;
  updateBase: (
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      provider: string;
      apiBase: string;
      apiKey: string;
      embedModel: string;
      chunkSize: number;
      chunkOverlap: number;
      topK: number;
    }>,
  ) => Promise<KnowledgeBase>;
  deleteBase: (id: string) => Promise<void>;

  loadDocuments: (kbId: string) => Promise<KbDocument[]>;
  importDocuments: (kbId: string) => Promise<DocumentImportOutcome[]>;
  deleteDocument: (docId: string) => Promise<void>;

  search: (kbId: string, query: string, topK?: number) => Promise<KbCitation[]>;
  ask: (kbId: string, question: string, topK?: number) => Promise<KbAskResult>;
  clearAsk: () => void;
}

function genId(): string {
  return `ask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useKnowledgeBaseStore = create<KnowledgeBaseState>((set, get) => ({
  bases: [],
  activeKbId: null,
  documentsByKb: {},
  loadingBases: false,
  baseLoadError: null,
  documentLoads: {},
  importingKbId: null,
  searching: false,
  asking: false,
  lastResult: null,
  askHistory: [],
  error: null,

  loadBases: async () => {
    set({ loadingBases: true, baseLoadError: null });
    try {
      const bases = await invoke<KnowledgeBase[]>("list_knowledge_bases");
      set({ bases, loadingBases: false });
      // 自动选第一个 KB 作为 active
      if (!get().activeKbId && bases.length > 0) {
        set({ activeKbId: bases[0].id });
      }
    } catch (e) {
      set({ baseLoadError: String(e), loadingBases: false });
    }
  },

  setActiveKb: (id) => set({ activeKbId: id, error: null }),

  createBase: async (input) => {
    const kb = await invoke<KnowledgeBase>("create_knowledge_base", input);
    set((s) => ({ bases: [kb, ...s.bases], activeKbId: kb.id }));
    return kb;
  },

  updateBase: async (id, patch) => {
    const kb = await invoke<KnowledgeBase>("update_knowledge_base", { id, ...patch });
    set((s) => ({ bases: s.bases.map((b) => (b.id === id ? kb : b)) }));
    return kb;
  },

  deleteBase: async (id) => {
    await invoke("delete_knowledge_base", { id });
    set((s) => {
      const nextDocs = { ...s.documentsByKb };
      delete nextDocs[id];
      const nextLoads = { ...s.documentLoads };
      delete nextLoads[id];
      const remaining = s.bases.filter((b) => b.id !== id);
      return {
        bases: remaining,
        documentsByKb: nextDocs,
        documentLoads: nextLoads,
        activeKbId: s.activeKbId === id ? (remaining[0]?.id ?? null) : s.activeKbId,
        askHistory: s.askHistory.filter((entry) => entry.kbId !== id),
        lastResult: s.lastResult?.kbId === id ? null : s.lastResult,
      };
    });
  },

  loadDocuments: async (kbId) => {
    const request: DocumentLoad = { status: "loading" };
    set((s) => ({ documentLoads: { ...s.documentLoads, [kbId]: request } }));
    try {
      const docs = await invoke<KbDocument[]>("list_kb_documents", { kbId });
      set((s) => {
        if (s.documentLoads[kbId] !== request) return s;
        const documentLoads = { ...s.documentLoads };
        delete documentLoads[kbId];
        return { documentsByKb: { ...s.documentsByKb, [kbId]: docs }, documentLoads };
      });
      return docs;
    } catch (error) {
      set((s) => s.documentLoads[kbId] !== request ? s : {
        documentLoads: { ...s.documentLoads, [kbId]: { status: "error", message: String(error) } },
      });
      return [];
    }
  },

  importDocuments: async (kbId) => {
    if (get().importingKbId !== null) return [];
    set({ importingKbId: kbId, error: null });
    try {
      const outcomes = await invoke<DocumentImportOutcome[]>("import_kb_documents", { kbId });
      if (outcomes.length > 0) {
        await get().loadDocuments(kbId);
        await get().loadBases();
      }
      return outcomes;
    } finally {
      set({ importingKbId: null });
    }
  },

  deleteDocument: async (docId) => {
    await invoke("delete_kb_document", { docId });
    set((state) => ({
      lastResult: state.lastResult?.citations.some((citation) => citation.docId === docId)
        ? null : state.lastResult,
      askHistory: state.askHistory.filter(
        (entry) => !entry.citations.some((citation) => citation.docId === docId),
      ),
    }));
    // 找到所属 KB 并刷新
    const all = get().documentsByKb;
    for (const [kbId, docs] of Object.entries(all)) {
      if (docs.some((d) => d.id === docId)) {
        await get().loadDocuments(kbId);
        break;
      }
    }
    await get().loadBases();
  },

  search: async (kbId, query, topK) => {
    set({ searching: true, lastResult: null, error: null });
    try {
      const citations = await invoke<KbCitation[]>("kb_search", {
        kbId,
        query,
        topK,
      });
      set({ searching: false, lastResult: { kbId, mode: "search", citations } });
      return citations;
    } catch (e) {
      set((state) => ({ error: state.activeKbId === kbId ? String(e) : state.error, searching: false }));
      throw e;
    }
  },

  ask: async (kbId, question, topK) => {
    set({ asking: true, lastResult: null, error: null });
    try {
      const result = await invoke<KbAskResult>("kb_ask", { kbId, question, topK });
      set((s) => {
        const entry: AskHistoryEntry = {
          id: genId(),
          kbId,
          question,
          prompt: result.prompt,
          citations: result.citations,
          createdAt: Date.now(),
        };
        const history = [entry, ...s.askHistory].slice(0, MAX_ASK_HISTORY);
        return {
          asking: false,
          lastResult: { kbId, mode: "ask", citations: result.citations, prompt: result.prompt },
          askHistory: history,
        };
      });
      return result;
    } catch (e) {
      set((state) => ({ error: state.activeKbId === kbId ? String(e) : state.error, asking: false }));
      throw e;
    }
  },

  clearAsk: () => set({ lastResult: null }),
}));
