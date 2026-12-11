import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ConversationTrace } from "../components/Chat/ConversationTrace";

it("shows the tools attached to a conversation turn and filters the visible events", () => {
  render(<ConversationTrace items={[
    { kind: "user", id: "q", text: "读一下项目文档" },
    { kind: "assistant", id: "a", text: "已经读完", agentId: "codex", toolCalls: [
      { id: "tool", name: "read_file", status: "completed", arguments: { path: "README.md" }, result: "项目文档" },
    ] },
  ]} />);

  expect(screen.getByText("1 轮对话 · 1 次工具调用")).toBeVisible();
  fireEvent.click(within(screen.getByRole("group", { name: "事件顺序" })).getByRole("button", { name: "read_file" }));
  const detail = screen.getByRole("article", { name: "事件详情" });
  expect(within(detail).getByText(/README\.md/)).toBeVisible();
  expect(within(detail).getByText(/codex · 已完成/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "工具" }));
  expect(screen.queryByText("已经读完")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索轨迹" }), { target: { value: "missing" } });
  expect(screen.getByText("没有匹配的事件")).toBeVisible();
});
