import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "@/components/Chat/ReasonixComposer";

afterEach(() => vi.useRealTimers());

it.each(["send", "cancel", "switch", "edit"])(
  "one-shot scheduled message: %s",
  (action) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-03-01T09:00:00"));
    const onSend = vi.fn();
    const props = {
      running: false,
      cli: "claude" as const,
      isAvailable: true,
      modeId: null,
      reasoningId: null,
      modelId: null,
      models: [],
      onModeChange: vi.fn(),
      onModelChange: vi.fn(),
      onReasoningChange: vi.fn(),
      onSend,
      onCancel: vi.fn(),
      initialDraft: { text: "scheduled message", files: [] },
    };
    const { rerender } = render(
      <Composer {...props} scheduleContext="chat-one" />,
    );
    fireEvent.click(screen.getByLabelText("添加文件或任务"));
    fireEvent.click(screen.getByText("定时发送"));
    fireEvent.change(screen.getByLabelText("发送时间"), {
      target: { value: "2030-03-01T09:01" },
    });
    fireEvent.click(screen.getByText("确认定时发送"));
    expect(screen.getByText("取消定时")).toBeTruthy();
    if (action === "cancel") fireEvent.click(screen.getByText("取消定时"));
    if (action === "switch")
      rerender(<Composer {...props} scheduleContext="chat-two" />);
    if (action === "edit")
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "other" },
      });
    act(() => vi.advanceTimersByTime(60000));
    expect(onSend).toHaveBeenCalledTimes(action === "send" ? 1 : 0);
  },
);

it.each(["claude", "codex", "gemini", "hermes", "opencode", "openclaw"] as const)(
  "%s keeps the next draft until explicit submission",
  (cli) => {
    const onSend = vi.fn();
    const props = {
      cli, isAvailable: true, modeId: null, reasoningId: null, modelId: null,
      models: [], onModeChange: vi.fn(), onModelChange: vi.fn(),
      onReasoningChange: vi.fn(), onSend, onCancel: vi.fn(),
    };
    const { rerender } = render(<Composer {...props} running />);
    const input = screen.getByRole("textbox", { name: /发给.*的消息/ });
    fireEvent.change(input, { target: { value: "下一条" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(<Composer {...props} running={false} />);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("下一条", undefined);
  },
);
