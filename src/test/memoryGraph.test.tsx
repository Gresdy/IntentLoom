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

it("links shared tags and source conversations without connecting unrelated notes", async () => {
  const { networkData } =
    await import("@/components/LeftPanel/KnowledgeNetwork");
  const notes = ["#alpha #solo", "#alpha", "unrelated"].map((body, i) => ({
    id: String(i),
    title: "item " + i,
    body,
    source: {
      agent: "codex",
      title: "chat",
      path: "intentloom://chat/" + (i === 2 ? "b" : "a") + "/" + i,
    },
  }));
  const { nodes, links } = networkData(notes);
  expect(nodes.filter((n) => n.title).map((n) => n.title)).toEqual(["#alpha"]);
  expect(links.filter((l) => l.kind === "source")).toHaveLength(1);
  expect(links.filter((l) => l.kind === "tag")).toHaveLength(2);
  expect(
    links.filter((l) => l.target.memory === notes[2]).map((l) => l.kind),
  ).toEqual(["group"]);
});

it("keeps preference totals in both graphs when the personality filter matches nothing", () => {
  const collection = [{id:"p", title:"language", body:"Chinese", category:"preference" as const}];
  const {container}=render(<MemoryGraph collection={collection} memories={[]} category="personality" candidate={false} open={vi.fn()} filter={vi.fn()}/>);
  const counts=()=>Array.from(container.querySelectorAll(".mind-space [aria-pressed]"), el=>el.getAttribute("aria-label")?.slice(-1));
  expect(counts()).toEqual(["1",...Array(8).fill("0")]);
  expect(container.querySelector("header span")?.textContent).toMatch(/1.*0/);
  fireEvent.click(container.querySelectorAll(".net-mode")[1]);
  expect(counts()).toEqual(["1",...Array(8).fill("0")]);
  expect(screen.queryByRole("button",{name:"language"})).toBeNull();
});
