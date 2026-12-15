import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ExpertPanel } from "@/components/LeftPanel/ExpertPanel";
import { useExpertsStore } from "@/stores/expertsStore";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));

it("renders experts with SQLite JSON fields and sends arrays when saving", async () => {
  useExpertsStore.setState(useExpertsStore.getInitialState());
  const record = {
    id: "reviewer", name: "Reviewer", description: "", color: "#6366f1",
    systemPrompt: "Review this project", skills: '["review"]',
    mcpServers: '["files"]', knowledgeBase: null,
  };
  invoke.mockImplementation(async (command: string) => {
    if (command === "list_experts") return [record];
    if (command === "update_expert") return { ...record, skills: '["review","report"]' };
    throw new Error(command);
  });
  render(<ExpertPanel />);
  await screen.findByText("Reviewer");
  expect(screen.getByText("review")).toBeTruthy();
  fireEvent.click(screen.getByTitle("编辑"));
  fireEvent.change(screen.getByPlaceholderText("python, rust, react"), { target: { value: "review, report" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(invoke).toHaveBeenCalledWith("update_expert", expect.objectContaining({
    id: "reviewer", skills: ["review", "report"], mcpServers: ["files"],
  }));
  await waitFor(() => expect(screen.queryByText("编辑专家")).toBeNull());
  expect(screen.getByText("report")).toBeTruthy();
});

it("pages a large legacy library and searches across pages without writing local storage", async () => {
  invoke.mockResolvedValue([]);
  const experts = Array.from({ length: 252 }, (_, i) => ({
    id: String(i), department: "engineering",
    metadata: { name: "Demo" + String(i).padStart(3, "0"), description: "", color: "cyan" },
  }));
  localStorage.setItem("agency-expert-storage", JSON.stringify({ state: { experts } }));
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  try {
    render(<ExpertPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /专家库 252/ }));
    expect(screen.getAllByTitle("查看详情")).toHaveLength(24);
    fireEvent.click(screen.getByText("下一页"));
    expect(screen.getByText("Demo024")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("搜索专家名称、描述..."), { target: { value: "Demo251" } });
    expect(screen.getByText("Demo251")).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
    localStorage.removeItem("agency-expert-storage");
  }
});
