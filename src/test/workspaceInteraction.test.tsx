import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import i18n from "@cc-switch/i18n";
import { MemoryPanel } from "@/components/LeftPanel/MemoryPanel";

it("updates memory labels when the app language changes", async () => {
  render(<MemoryPanel view="brain" onViewChange={vi.fn()} />);
  try {
    await act(() => i18n.changeLanguage("en"));
    expect(screen.getByRole("button", { name: "Memory library" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Local agent sources" })).toBeTruthy();
    await act(() => i18n.changeLanguage("zh-TW"));
    expect(screen.getByRole("button", { name: "記憶大腦" })).toBeTruthy();
  } finally {
    await act(() => i18n.changeLanguage("zh"));
  }
});
