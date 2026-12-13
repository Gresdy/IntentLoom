import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { KnowledgeBasePanel } from "@/components/LeftPanel/KnowledgeBasePanel";
import { useKnowledgeBaseStore } from "@/stores/knowledgeBaseStore";
import { useToastStore } from "@/lib/useToast";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));

it("keeps canceled documents and clears citations only after deletion succeeds", async () => {
  useKnowledgeBaseStore.setState(useKnowledgeBaseStore.getInitialState());
  const doc = {
    id: "doc-1", kbId: "alpha", name: "notes.txt", sizeBytes: 10,
    charCount: 10, chunkCount: 1, status: "ready",
  };
  let deleted = false;
  let deleteAttempts = 0;
  invoke.mockClear();
  invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "list_knowledge_bases":
        return [{ id: "alpha", name: "Alpha", documentCount: deleted ? 0 : 1, chunkCount: deleted ? 0 : 1 }];
      case "list_kb_documents":
        return deleted ? [] : [doc];
      case "kb_ask":
        return { prompt: "Private notes prompt", citations: [{
          docId: doc.id, chunkId: "chunk-1", docName: doc.name, ord: 0, score: 1, preview: "Private notes",
        }] };
      case "delete_kb_document":
        if (++deleteAttempts === 1) throw new Error("fixture delete failed");
        deleted = true;
        return true;
      default:
        throw new Error(command);
    }
  });

  render(<KnowledgeBasePanel />);
  const deleteButton = await screen.findByRole("button", { name: "删除文档" });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Find notes" } });
  fireEvent.click(screen.getByRole("button", { name: "生成 prompt" }));
  await screen.findByRole("button", { name: "复制 RAG prompt" });

  fireEvent.click(deleteButton);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(invoke).not.toHaveBeenCalledWith("delete_kb_document", expect.anything());
  expect(screen.getByRole("button", { name: "复制 RAG prompt" })).toBeTruthy();

  fireEvent.click(deleteButton);
  fireEvent.click(screen.getByRole("button", { name: "删除" }));
  expect(invoke).toHaveBeenCalledWith("delete_kb_document", { docId: doc.id });
  await waitFor(() => expect(useToastStore.getState().toasts.some(
    (toast) => toast.message.includes("fixture delete failed"),
  )).toBe(true));
  expect(screen.getByRole("button", { name: "复制 RAG prompt" })).toBeTruthy();

  fireEvent.click(deleteButton);
  fireEvent.click(screen.getByRole("button", { name: "删除" }));
  await screen.findByText(/暂无文档/);
  expect(screen.queryByRole("button", { name: "复制 RAG prompt" })).toBeNull();
  expect(useKnowledgeBaseStore.getState().askHistory).toEqual([]);
});

it("uses the selected query mode and keeps answers and citations in their own knowledge base", async () => {
  useKnowledgeBaseStore.setState(useKnowledgeBaseStore.getInitialState());
  const bases = [
    { id: "alpha", name: "Alpha", provider: "test", embedModel: "mock", documentCount: 0, chunkCount: 0 },
    { id: "beta", name: "Beta", provider: "test", embedModel: "mock", documentCount: 0, chunkCount: 0 },
  ];
  const citation = { docId: "doc-1", chunkId: "chunk-1", docName: "Alpha source", ord: 0, score: 0.85, preview: "Alpha only" };
  let finishSearch: (value: typeof citation[]) => void = () => {};
  invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "list_knowledge_bases": return bases;
      case "list_kb_documents": return [];
      case "kb_ask": return { prompt: "Prompt for Alpha", citations: [citation] };
      case "kb_search": return new Promise<typeof citation[]>((resolve) => { finishSearch = resolve; });
      default: throw new Error(`Unexpected command ${command}`);
    }
  });

  render(<KnowledgeBasePanel />);
  const beta = await screen.findByRole("button", { name: /Beta/ });
  const question = await screen.findByRole("textbox");
  fireEvent.change(question, { target: { value: "Alpha question" } });
  fireEvent.click(screen.getByRole("button", { name: "生成 prompt" }));
  await screen.findByText("Alpha source");
  expect(screen.getByRole("button", { name: "复制 RAG prompt" })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("kb_ask", { kbId: "alpha", question: "Alpha question", topK: undefined });

  fireEvent.click(screen.getByRole("button", { name: "检索", pressed: false }));
  expect(screen.queryByText("Alpha source")).toBeNull();
  const searchButton = screen.getAllByRole("button", { name: "检索" }).find((element) => !element.hasAttribute("aria-pressed"));
  expect(searchButton).toBeDefined();
  fireEvent.click(searchButton!);
  expect(invoke).toHaveBeenCalledWith("kb_search", { kbId: "alpha", query: "Alpha question", topK: undefined });
  fireEvent.click(beta);
  finishSearch([citation]);
  await waitFor(() => expect(useKnowledgeBaseStore.getState().searching).toBe(false));
  expect(screen.queryByText("Alpha source")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "问答", pressed: false }));
  expect(screen.queryByText("最近问答")).toBeNull();
  expect(screen.queryByRole("button", { name: "复制 RAG prompt" })).toBeNull();
});

it("opens the native import for the selected library and shows failed documents", async () => {
  useKnowledgeBaseStore.setState(useKnowledgeBaseStore.getInitialState());
  invoke.mockClear();
  let selected = false;
  invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "list_knowledge_bases":
        return [{ id: "alpha", name: "Alpha", embedModel: "mock", documentCount: 1, chunkCount: 0 }];
      case "list_kb_documents":
        return selected ? [{
          id: "doc-1", kbId: "alpha", name: "notes.txt", sizeBytes: 10,
          charCount: 10, chunkCount: 0, status: "failed", error: "Embedding request failed",
        }] : [];
      case "import_kb_documents":
        selected = true;
        return [{ status: "failed", message: "notes.txt · Embedding request failed" }];
      default:
        throw new Error(`Unexpected command ${command}`);
    }
  });

  render(<KnowledgeBasePanel />);
  fireEvent.click(await screen.findByRole("button", { name: "导入文档" }));
  expect(invoke).toHaveBeenCalledWith("import_kb_documents", { kbId: "alpha" });
  expect(await screen.findByText("Embedding request failed")).toBeTruthy();
});

it("keeps late document errors in their own library and offers a retry", async () => {
  useKnowledgeBaseStore.setState(useKnowledgeBaseStore.getInitialState());
  let rejectAlpha: (reason: string) => void = () => {};
  let alphaAttempts = 0;
  invoke.mockImplementation(async (command: string, args: { kbId?: string } = {}) => {
    if (command === "list_knowledge_bases") {
      return ["Alpha", "Beta"].map((name) => ({ id: name.toLowerCase(), name, documentCount: 0, chunkCount: 0 }));
    }
    if (command === "list_kb_documents") {
      if (args.kbId === "alpha" && ++alphaAttempts === 1) {
        return new Promise((_resolve, reject) => { rejectAlpha = reject; });
      }
      if (args.kbId === "alpha" && alphaAttempts === 2) throw "读取失败";
      return [];
    }
    throw new Error(command);
  });

  render(<KnowledgeBasePanel />);
  const beta = await screen.findByRole("button", { name: /Beta/ });
  await screen.findByText("加载文档…");
  fireEvent.click(beta);
  rejectAlpha("读取失败");
  await waitFor(() => expect(useKnowledgeBaseStore.getState().documentLoads.alpha?.status).toBe("error"));
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText(/暂无文档/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText(/暂无文档/)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows an initial library error where it can be retried without a selected library", async () => {
  useKnowledgeBaseStore.setState(useKnowledgeBaseStore.getInitialState());
  let attempts = 0;
  invoke.mockImplementation(async (command: string) => {
    if (command === "list_knowledge_bases") {
      if (++attempts === 1) throw "database unavailable";
      return [{ id: "recovered", name: "Recovered", documentCount: 0, chunkCount: 0 }];
    }
    if (command === "list_kb_documents") return [];
    throw new Error(command);
  });

  render(<KnowledgeBasePanel />);
  expect((await screen.findByRole("alert")).textContent).toContain("database unavailable");
  expect(screen.queryByText(/还没有知识库/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("button", { name: /Recovered/ })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
