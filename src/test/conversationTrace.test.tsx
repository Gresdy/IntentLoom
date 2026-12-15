import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ConversationTrace } from "../components/Chat/ConversationTrace";

it("shows the tools attached to a conversation turn and filters the visible events", () => {
  render(
    <ConversationTrace
      items={[
        { kind: "user", id: "q", text: "读一下项目文档" },
        {
          kind: "assistant",
          id: "a",
          text: "已经读完",
          agentId: "codex",
          toolCalls: [
            {
              id: "tool",
              name: "read_file",
              status: "completed",
              arguments: { path: "README.md" },
              result: "项目文档",
            },
          ],
        },
      ]}
    />,
  );

  expect(screen.getByText("1 轮对话 · 1 次工具调用")).toBeVisible();
  fireEvent.click(
    within(screen.getByRole("group", { name: "事件顺序" })).getByRole(
      "button",
      { name: "read_file" },
    ),
  );
  const detail = screen.getByRole("article", { name: "事件详情" });
  expect(within(detail).getByText(/README\.md/)).toBeVisible();
  expect(within(detail).getByText(/codex · 已完成/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "工具" }));
  expect(screen.queryByText("已经读完")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索轨迹" }), {
    target: { value: "missing" },
  });
  expect(screen.getByText("没有匹配的事件")).toBeVisible();
});

it("scales recorded times, folds hierarchy and searches nested results", () => {
  render(
    <ConversationTrace
      items={[
        { kind: "user", id: "u", text: "检查项目", createdAt: 100 },
        {
          kind: "assistant",
          id: "a",
          text: "检查完成",
          trace: {
            calls: [
              { startedAt: 100, endedAt: 200, tools: ["a", "b"] },
              { startedAt: 400, tools: [], firstTextAt: 450 },
            ],
            endedAt: 600,
            model: "example",
            availableTools: ["Read"],
          },
          toolCalls: [
            {
              id: "a",
              name: "Task",
              status: "completed",
              arguments: {},
              startedAt: 200,
              endedAt: 400,
            },
            {
              id: "b",
              name: "Read",
              parentId: "a",
              status: "completed",
              arguments: {},
              result: "nested-result",
              startedAt: 210,
              endedAt: 220,
            },
          ],
        },
      ]}
    />,
  );
  const track = within(screen.getByRole("group", { name: "事件顺序" }));
  const child = () => track.queryByRole("button", { name: "Read" });
  expect(child()?.style.flexGrow).toBe("0.05");
  fireEvent.click(screen.getByRole("button", { name: "时长" }));
  expect(child()?.style.flexGrow).toBe("1");
  fireEvent.click(screen.getByRole("button", { name: "子调用" }));
  expect(child()).toBeNull();
  expect(track.getByRole("button", { name: "Task" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "调用" }));
  expect(track.queryByRole("button", { name: "Task" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "轮次" }));
  expect(track.getAllByRole("button")).toHaveLength(1);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "nested-result" },
  });
  expect(child()).toBeVisible();
  expect(
    within(screen.getByRole("article")).getByText("nested-result"),
  ).toBeVisible();
});
