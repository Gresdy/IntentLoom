/**
 * UserMessageRow / AssistantMessageRow — T4 chat parity tests.
 *
 * Both rows are exported from ReasonixTranscript so the unit
 * tests can drive them in isolation without mounting the full
 * Transcript (which would require mocking `useAutoScroll`,
 * `useMessageStore`, `ConversationArtifactProvider`, etc.).
 *
 * Coverage:
 *  - UserMessageRow shows the edit pencil only when onEdit is provided
 *  - Clicking the pencil swaps the bubble for a textarea + save/cancel
 *  - Save calls onEdit with the trimmed new text
 *  - Cancel restores the original text
 *  - Enter (no shift) confirms; Escape cancels
 *  - Save is disabled when the draft is empty or unchanged
 *  - AssistantMessageRow shows the regenerate button only when
 *    onRegenerate is provided AND the turn is not streaming
 *  - Clicking regenerate calls onRegenerate with the message id
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UserMessageRow,
  AssistantMessageRow,
} from "@/components/Chat/ReasonixTranscript";
import { useMessageStore } from "@/stores/messageStore";
import type { ToolCall } from "@/types/message";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UserMessageRow", () => {
  it("renders the user text inside a msg--user bubble", () => {
    render(<UserMessageRow id="u1" text="hi there" onEdit={vi.fn()} />);
    expect(screen.getByTestId("user-message-actions")).toBeTruthy();
    expect(screen.getByText("hi there")).toBeTruthy();
  });

  it("hides the edit pencil when onEdit is not provided", () => {
    render(<UserMessageRow id="u1" text="hi" />);
    expect(screen.queryByTestId("user-message-actions")).toBeNull();
  });

  it("hides the edit pencil while the message is streaming", () => {
    render(<UserMessageRow id="u1" text="hi" streaming onEdit={vi.fn()} />);
    expect(screen.queryByTestId("user-message-actions")).toBeNull();
  });

  it("clicking the edit pencil swaps the bubble for a textarea + actions", () => {
    render(<UserMessageRow id="u1" text="hi" onEdit={vi.fn()} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    expect(screen.getByTestId("user-message-edit-form")).toBeTruthy();
    const textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    expect(textarea.value).toBe("hi");
    expect(screen.getByTestId("user-message-edit-cancel")).toBeTruthy();
    expect(screen.getByTestId("user-message-edit-save")).toBeTruthy();
  });

  it("save calls onEdit with the trimmed new text and exits edit mode", () => {
    const onEdit = vi.fn();
    render(<UserMessageRow id="u1" text="hi" onEdit={onEdit} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    const textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "  hello  " } });
    fireEvent.click(screen.getByTestId("user-message-edit-save"));
    expect(onEdit).toHaveBeenCalledWith("u1", "hello");
    // After save the edit form unmounts.
    expect(screen.queryByTestId("user-message-edit-form")).toBeNull();
  });

  it("save is a no-op (and stays in edit mode) when the draft is empty", () => {
    const onEdit = vi.fn();
    render(<UserMessageRow id="u1" text="hi" onEdit={onEdit} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    const textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "   " } });
    const save = screen.getByTestId("user-message-edit-save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("user-message-edit-form")).toBeTruthy();
  });

  it("cancel restores the original text and exits edit mode", () => {
    const onEdit = vi.fn();
    render(<UserMessageRow id="u1" text="hi" onEdit={onEdit} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    const textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "draft" } });
    fireEvent.click(screen.getByTestId("user-message-edit-cancel"));
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("user-message-edit-form")).toBeNull();
    // Bubble is back with the original text.
    expect(screen.getByText("hi")).toBeTruthy();
  });

  it("Enter (no shift) saves, Escape cancels", () => {
    const onEdit = vi.fn();
    const { rerender } = render(<UserMessageRow id="u1" text="hi" onEdit={onEdit} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    let textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "updated" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onEdit).toHaveBeenCalledWith("u1", "updated");

    // Re-mount and exercise the Escape path.
    onEdit.mockClear();
    rerender(<UserMessageRow id="u2" text="hi" onEdit={onEdit} />);
    fireEvent.click(screen.getByTestId("user-message-edit-button"));
    textarea = screen.getByTestId("user-message-edit-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "draft" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("user-message-edit-form")).toBeNull();
  });
});

describe("AssistantMessageRow", () => {
  beforeEach(() => {
    useMessageStore.setState({ currentThinkingMeta: null });
  });

  it("renders the assistant text inside a msg--assistant wrapper", () => {
    render(<AssistantMessageRow id="a1" text="answer" onRegenerate={vi.fn()} />);
    expect(screen.getByText("answer")).toBeTruthy();
  });

  it("shows the regenerate button only when onRegenerate is provided", () => {
    const { rerender } = render(<AssistantMessageRow id="a1" text="answer" />);
    expect(screen.queryByTestId("assistant-message-actions")).toBeNull();
    rerender(<AssistantMessageRow id="a1" text="answer" onRegenerate={vi.fn()} />);
    expect(screen.queryByTestId("assistant-message-actions")).toBeTruthy();
  });

  it("hides the regenerate button while the assistant turn is streaming", () => {
    render(<AssistantMessageRow id="a1" text="..." streaming onRegenerate={vi.fn()} />);
    expect(screen.queryByTestId("assistant-message-actions")).toBeNull();
  });

  it("clicking regenerate calls onRegenerate with the message id", () => {
    const onRegenerate = vi.fn();
    render(<AssistantMessageRow id="a1" text="answer" onRegenerate={onRegenerate} />);
    fireEvent.click(screen.getByTestId("assistant-message-regenerate-button"));
    expect(onRegenerate).toHaveBeenCalledWith("a1");
  });

  it("renders thinking, tool calls, and final output in that exact order", () => {
    const tools: ToolCall[] = [
      {
        id: "read-1",
        name: "Read",
        kind: "read",
        arguments: { path: "src/main.ts" },
        status: "completed",
        result: "file contents",
      },
    ];

    const { container } = render(
      <AssistantMessageRow
        id="a-sequence"
        text="最终回答"
        reasoning="先检查项目文件"
        toolCalls={tools}
        createdAt={1_700_000_000_000}
      />,
    );

    const body = container.querySelector(".assistant-message-body");
    const thinking = screen.getByTestId("thinking-display");
    const toolExecution = screen.getByTestId("tool-execution-display");
    const finalOutput = screen.getByTestId("message-text");
    const children = Array.from(body?.children ?? []);

    expect(children.indexOf(thinking)).toBeLessThan(children.indexOf(toolExecution));
    expect(children.indexOf(toolExecution)).toBeLessThan(children.indexOf(finalOutput));
    expect(screen.getByText("工具调用完成")).toBeTruthy();
    expect(screen.getByText("最终回答")).toBeTruthy();
  });
});

it("shows streamed answer text even after reasoning and tool calls", () => {
  render(<AssistantMessageRow id="stream" streaming text="已找到入口" reasoning="internal"
    toolCalls={[{id:"r", name:"Read", kind:"read", arguments:{}, status:"completed"}]} />);
  expect(screen.getByText("已找到入口")).toBeTruthy();
  expect(screen.getByText("正在生成回复")).toBeTruthy();
  expect(screen.queryByText("internal")).toBeNull();
  expect(screen.queryByText("工具调用完成")).toBeNull();
});

it("keeps the date command with its answer across follow-up, completion and regeneration", () => {
  const tool: ToolCall = { id: "date", name: "Bash", kind: "execute", status: "completed", arguments: { command: "date" } };
  const conversation = (streaming: boolean, keepTool = true) => <>
    <AssistantMessageRow id="time" text="17:49" toolCalls={keepTool ? [tool] : []} />
    <UserMessageRow id="followup" text="你是谁" />
    <AssistantMessageRow id="identity" text={streaming ? "" : "我是助手"} streaming={streaming} />
  </>;
  const { rerender } = render(conversation(true));
  const tools = screen.getByTestId("tool-execution-display");
  expect(tools.closest("[data-message-id]")?.getAttribute("data-message-id")).toBe("time");
  expect(screen.queryByText("本轮操作记录")).toBeNull();
  fireEvent.click(screen.getByText("工具调用完成"));
  expect(tools.textContent).toContain("date");
  rerender(conversation(false));
  expect(screen.queryByLabelText("本轮操作摘要")).toBeNull();
  expect(screen.getAllByTestId("tool-execution-display")).toEqual([tools]);
  rerender(conversation(false, false));
  expect(screen.queryByText("date")).toBeNull();
  expect(screen.queryByTestId("tool-execution-display")).toBeNull();
});
