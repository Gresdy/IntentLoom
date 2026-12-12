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
