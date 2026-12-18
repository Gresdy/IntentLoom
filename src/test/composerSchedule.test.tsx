import { modelsForCli } from "@/config/cliPresets";
import { getModeSpec, getReasoningSpec } from "@/lib/cliCapabilities";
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

it.each([
  ["claude", null, "Sonnet 4.5", "模式", true],
  ["claude", "claude-haiku-4", "Haiku 4", "模式", false],
  ["codex", null, "GPT-5", "沙箱", true],
  ["codex", "gpt-5-nano", "GPT-5 nano", "沙箱", false],
  ["gemini", null, "Gemini 2.5 Pro", "审批", false],
  ["hermes", null, null, null, false],
  ["openclaw", null, null, null, false],
  ["opencode", null, "(使用 CLI 默认)", null, false],
] as const)("shows %s controls for %s", (cli, modelId, label, mode, reasoning) => {
  render(<Composer {...{
    cli, modelId, running: false, isAvailable: true, modeId: getModeSpec(cli)?.defaultId ?? null,
    reasoningId: getReasoningSpec(cli)?.defaultId ?? null,
    modeSpec: getModeSpec(cli), reasoningSpec: getReasoningSpec(cli),
    models: modelsForCli(cli), onModeChange: vi.fn(), onModelChange: vi.fn(),
    onReasoningChange: vi.fn(), onSend: vi.fn(), onCancel: vi.fn(),
  }} />);
  if (label) expect(screen.getByText(label)).toBeTruthy();
  else expect(screen.queryByText("模型")).toBeNull();
  if (mode) expect(screen.getByText(mode)).toBeTruthy();
  expect(Boolean(screen.queryByText("推理"))).toBe(reasoning);
});
