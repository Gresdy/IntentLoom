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
  it("refreshes expanded folders and collapses them only when requested", async () => {
    const folder = { name: "docs", path: "/projects/archive/docs", file_type: "directory" };
    let updated = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "pick_project_directory") return "/projects/archive";
      const dirPath =
        args && typeof args === "object" && !Array.isArray(args) && !(args instanceof ArrayBuffer)
          ? (args as Record<string, unknown>).dirPath
          : undefined;
      if (command === "read_dir" && dirPath === folder.path) {
        const name = updated ? "latest.md" : "draft.md";
        return [{ name, path: `${folder.path}/${name}`, file_type: "file" }];
      }
      if (command === "read_dir") return [folder];
      throw new Error(command);
    });
    render(<ProjectsPanel canStartChat onStartChat={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "添加目录" }));
    fireEvent.click(await screen.findByRole("button", { name: "docs" }));
    expect(await screen.findByRole("button", { name: "draft.md" })).toBeVisible();

    updated = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新当前视图" }));
    expect(await screen.findByRole("button", { name: "latest.md" })).toBeVisible();
    expect(screen.getByRole("button", { name: "docs" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "全部折叠" }));
    expect(screen.getByRole("button", { name: "docs" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "latest.md" })).toBeNull();
  });

  it("retries file preview without refreshing the project tree", async () => {
    let reads = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "pick_project_directory") return "/projects/archive";
      if (command === "read_dir") return [{ name: "summary.md", path: "/projects/archive/summary.md", file_type: "file" }];
      if (command === "read_file") {
        if (++reads === 1) throw new Error("Temporary read failure");
        return "Recovered preview";
      }
      throw new Error(command);
    });
    render(<ProjectsPanel canStartChat onStartChat={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "添加目录" }));
    fireEvent.click(await screen.findByRole("button", { name: "summary.md" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Temporary read failure");
    fireEvent.click(screen.getByRole("button", { name: "重试预览" }));
    expect(await screen.findByText("Recovered preview")).toBeVisible();
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "read_dir")).toHaveLength(1);
  });

});
