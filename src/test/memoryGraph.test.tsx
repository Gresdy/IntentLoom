import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  candidateMemories,
  MemoryGraph,
} from "@/components/LeftPanel/MemoryGraph";
import type { Conversation } from "@/types/message";

it("only suggests distinct user statements and skips already captured sources", () => {
  const messages = ["我喜欢中文", "我喜欢中文", "我负责测试", "你好"].map(
    (content, i) => ({
      id: String(i),
      type: "text" as const,
      role: i === 2 ? ("assistant" as const) : ("user" as const),
      timestamp: i,
      content,
    }),
  );
  const chat: Conversation = {
    name: "test",
    id: "chat",
    createdAt: 1,
    updatedAt: 1,
    messages,
    metadata: { agentId: "codex" },
  };
  const matches = candidateMemories([chat], []);
  expect(matches).toHaveLength(1);
  expect(matches[0].category).toBe("preference");
  expect(
    candidateMemories([chat], [{ ...matches[0], body: "edited" }]),
  ).toHaveLength(0);
});
it("focuses a memory, filters by category, and opens the original record", () => {
  const memories = [
    { title: "Rendering", body: "x", id: "m1", category: "work" as const },
  ];
  const open = vi.fn(),
    filter = vi.fn();
  const { container } = render(
    <MemoryGraph
      memories={memories}
      open={open}
      category=""
      filter={filter}
      candidate={false}
    />,
  );
  const node = screen.getByRole("button", { name: "Rendering" });
  fireEvent.focus(node);
  expect(container.querySelector("footer strong")?.textContent).toBe(
    "Rendering",
  );
  fireEvent.keyDown(node, { key: "Enter" });
  expect(open).toHaveBeenCalledWith(memories[0]);
  fireEvent.click(container.querySelectorAll("[aria-pressed]")[2]);
  expect(filter).toHaveBeenCalledWith("work");
});
