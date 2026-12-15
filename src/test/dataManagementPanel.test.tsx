import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DataManagementPanel } from "@/components/layout/DataManagementPanel";

const { invoke, restoreWorkspace } = vi.hoisted(() => ({ invoke: vi.fn(), restoreWorkspace: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));
vi.mock("@/lib/workspaceStorage", () => ({ flushWorkspace: async () => {}, restoreWorkspace }));

it("checks database health, exports a backup and blocks restore during a conversation", async () => {
  invoke.mockRejectedValueOnce("locked").mockResolvedValueOnce({
    healthy: true, bytes: 1048576, conversations: 3, messages: 20, attachments: 4,
    projects: 2, memories: 5, presales: 7, canUndo: true,
  }).mockResolvedValueOnce(true);
  restoreWorkspace.mockResolvedValue(false);
  const page = render(<DataManagementPanel running />);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("重新检查"));
  await screen.findByText(/快速检查通过/);
  expect(screen.getByText("20")).toBeTruthy();
  expect((screen.getByText("从备份恢复") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("导出备份"));
  await screen.findByText("备份已保存");
  expect(invoke).toHaveBeenLastCalledWith("export_workspace");
  page.rerender(<DataManagementPanel running={false} />);
  fireEvent.click(screen.getByText("从备份恢复"));
  await screen.findByText("已取消恢复");
  expect(restoreWorkspace).toHaveBeenCalledWith(false);
  fireEvent.click(screen.getByText("恢复到上一次还原点"));
  await screen.findByText("已取消恢复");
  expect(restoreWorkspace).toHaveBeenCalledWith(true);
});
