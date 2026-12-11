import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsPanel } from "../components/LeftPanel/ProjectsPanel";
import { useProjectStore } from "../stores/useProjectStore";
import { invoke } from "../lib/tauri";

vi.mock("../lib/tauri", () => ({ invoke: vi.fn() }));

describe("project workbench", () => {
  beforeEach(() => {
    useProjectStore.setState({ projects: [], selectedProjectId: null });
    vi.mocked(invoke).mockReset();
  });

  it("opens a native project, previews a file, refreshes changes and starts a workspace chat", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      switch (command) {
        case "pick_project_directory": return "/projects/archive";
        case "read_dir": return [{ name: "notes.txt", path: "/projects/archive/notes.txt", file_type: "file" }];
        case "read_file": return "Project notes";
        case "project_git_changes": return [{ path: "notes.txt", index: "", worktree: "M" }];
        default: throw new Error(command);
      }
    });
    const startChat = vi.fn();
    render(<ProjectsPanel canStartChat onStartChat={startChat} />);
    fireEvent.click(screen.getByRole("button", { name: "添加目录" }));
    fireEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    expect(await screen.findByText("Project notes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "变更" }));
    const resources = within(screen.getByRole("region", { name: "项目资源" }));
    expect(await resources.findByText("notes.txt")).toBeVisible();
    fireEvent.click(resources.getByRole("button", { name: "刷新当前视图" }));
    expect(await resources.findByText("notes.txt")).toBeVisible();
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "project_git_changes")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "在项目中聊天" }));
    expect(startChat).toHaveBeenCalledWith("/projects/archive");
  });
});
