import { expect, it, vi } from "vitest";
import { useConversationStore } from "@/stores/conversationStore";
import { useProjectStore } from "@/stores/useProjectStore";
import { initializeWorkspace, flushWorkspace, saveMemories } from "@/lib/workspaceStorage";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  isTauri: () => true,
}));

it("migrates old stores before edits and retries failed desktop writes without browser storage", async () => {
  const original = { id: "c", name: "导入对话", createdAt: 1, updatedAt: 1, messages: [] };
  localStorage.setItem("intentloom-conversations", JSON.stringify({ version: 0, state: {
    conversations: [original], currentConversationId: "c",
  } }));
  invoke.mockResolvedValueOnce(null).mockImplementationOnce(async (_, { legacy }) => ({
    data: legacy, revision: 1,
  }));
  await initializeWorkspace();
  expect(useConversationStore.getState().getCurrentConversation()?.metadata.agentId).toBe("claude");
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
  try {
    invoke.mockRejectedValueOnce(Error("locked")).mockResolvedValueOnce(2);
    useProjectStore.getState().addProject("/fixture", "示例", []);
    await expect(flushWorkspace()).rejects.toThrow("locked");
    await saveMemories([{ id: "m", title: "风格", body: "简洁" }]);
    expect(invoke).toHaveBeenLastCalledWith("save_workspace", { changes: expect.objectContaining({
      revision: 1, conversations: [], conversationOrder: ["c"],
      projects: [expect.objectContaining({ path: "/fixture" })],
      memories: [expect.objectContaining({ id: "m" })],
    }) });
    let release!: (revision: number) => void;
    invoke.mockImplementationOnce(() => new Promise<number>((resolve) => { release = resolve; }))
      .mockResolvedValueOnce(4);
    useConversationStore.getState().updateConversation("c", { name: "新标题" });
    await Promise.resolve();
    useConversationStore.getState().deleteConversation("c");
    release(3);
    await flushWorkspace();
    expect(invoke).toHaveBeenLastCalledWith("save_workspace", { changes: expect.objectContaining({
      revision: 3, conversationOrder: [], memories: [], projects: [],
    }) });
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
    localStorage.removeItem("intentloom-conversations");
  }
});
