import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PersonalWorkbench } from "@/components/LeftPanel/PersonalWorkbench";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async () => [
    {
      sessionId: "december", sourcePath: "/fixture/december.jsonl", providerId: "codex",
      title: "December session", lastActiveAt: new Date(2026, 11, 12, 12).getTime(),
    },
    {
      sessionId: "november", sourcePath: "/fixture/november.jsonl", providerId: "claude",
      title: "November session", lastActiveAt: new Date(2026, 10, 18, 12).getTime(),
    },
  ],
}));

it("filters sessions by day and clears the hidden date on month changes", async () => {
  vi.setSystemTime(new Date(2026, 11, 12, 12));
  try {
    const onRead = vi.fn();
    render(<PersonalWorkbench running={false} activeId={null} onRead={onRead}
      onResume={vi.fn()} onProject={vi.fn()} onNavigate={vi.fn()} onSettings={vi.fn()} />);
    const calendar = within(screen.getByRole("region", { name: "会话日历" }));
    await screen.findByText("December session");
    const decemberDay = calendar.getByRole("button", { name: "2026年12月12日，1 条会话" });
    fireEvent.click(decemberDay);
    expect(decemberDay.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("November session")).toBeNull();

    fireEvent.click(calendar.getByRole("button", { name: "上个月" }));
    expect(calendar.getByText("2026年11月")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /清除日期/ })).toBeNull();
    expect(screen.getByText("November session")).toBeTruthy();
    expect(screen.getByText("December session")).toBeTruthy();
    fireEvent.click(calendar.getByRole("button", { name: "2026年11月18日，1 条会话" }));
    expect(screen.queryByText("December session")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看记录" }));
    expect(onRead).toHaveBeenCalledWith(JSON.stringify(["claude", "november", "/fixture/november.jsonl"]));

    fireEvent.click(calendar.getByRole("button", { name: "今天" }));
    expect(calendar.getByText("2026年12月")).toBeTruthy();
    expect(calendar.getByRole("button", { name: "2026年12月12日，1 条会话", pressed: true })).toBeTruthy();
    expect(screen.queryByText("November session")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
