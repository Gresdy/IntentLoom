import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SettingsDrawer } from "@/components/layout/SettingsDrawer";

const fixture = vi.hoisted(() => ({ shouldFail: true }));
vi.mock("@/components/LeftPanel/ExpertPanel", () => ({
  ExpertPanel() {
    if (fixture.shouldFail) throw new Error("Test panel render failure");
    return <p>专家页面已恢复</p>;
  },
}));

it("keeps settings navigation available after a panel throws and lets the user retry", async () => {
  const onClose = vi.fn();
  const onCaughtError = vi.fn();
  render(<SettingsDrawer initialTab="expert" running={false} onClose={onClose}
    onResumeSession={vi.fn()} onDeleteSession={vi.fn()} onRenameSession={vi.fn()}
    onBrowseLocalSessions={vi.fn()} />, { onCaughtError });

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(onCaughtError).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "关于" }));
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "专家" }));
  await screen.findByRole("alert");
  fixture.shouldFail = false;
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText("专家页面已恢复")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭设置" }));
  expect(onClose).toHaveBeenCalledOnce();
});
