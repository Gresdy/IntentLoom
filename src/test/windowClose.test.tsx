import { act, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import capability from "../../src-tauri/capabilities/default.json";

const { listen, flush, setState } = vi.hoisted(() => ({
  listen: vi.fn().mockResolvedValue(() => {}),
  flush: vi.fn(),
  setState: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: listen }),
}));
vi.mock("../App", () => ({ App: () => null }));
vi.mock("../lib/workspaceStorage", () => ({
  initializeWorkspace: async () => {},
  flushWorkspace: flush,
  useWorkspaceStorage: Object.assign(() => null, { setState }),
}));

it("lets Tauri destroy the main window after saving and vetoes a failed save", async () => {
  expect(capability.windows).toContain("main");
  expect(capability.permissions).toContain("core:window:allow-destroy");
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => { await import("../main"); });
  await waitFor(() => expect(listen).toHaveBeenCalledOnce());
  const close = listen.mock.calls[0][0];
  const event = { preventDefault: vi.fn() };
  let finish!: () => void;
  flush.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const done = vi.fn();
  const closing = close(event).then(done);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  finish();
  await closing;
  expect(event.preventDefault).not.toHaveBeenCalled();
  flush.mockRejectedValueOnce("保存失败");
  await close(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(setState).toHaveBeenCalledWith({ error: "保存失败" });
});
