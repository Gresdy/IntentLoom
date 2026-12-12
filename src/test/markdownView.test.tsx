import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MarkdownView } from "@/components/Markdown";

it("keeps inline code and both types of fenced code in their native elements", () => {
  const markdown = [
    "Inline `value`",
    "",
    "```",
    "const untyped = true",
    "```",
    "",
    "```ts",
    "const typed: boolean = true",
    "```",
  ].join("\n");
  const { container } = render(<MarkdownView>{markdown}</MarkdownView>);
  expect(container.querySelector("p > code")?.textContent).toBe("value");
  const blocks = container.querySelectorAll("pre > code");
  expect(blocks).toHaveLength(2);
  expect(blocks[0].textContent).toContain("const untyped");
  expect(blocks[1].className).toBe("language-ts");
  expect(container.querySelector("code[style], [node]")).toBeNull();
});

it("renders a scrollable GFM table and keeps only safe outbound links", () => {
  const markdown = [
    "| Name | Count |",
    "| ---- | ----: |",
    "| Item | 1 |",
    "",
    "[Good](https://example.com/) [Blocked](javascript:alert%281%29)",
  ].join("\n");
  const { container } = render(<MarkdownView>{markdown}</MarkdownView>);
  expect(container.querySelector(".markdown-table-scroll td:last-child")).not.toBeNull();
  expect(screen.getByRole("link", { name: "Good" }).getAttribute("rel")).toBe("noopener noreferrer");
  expect(screen.queryByRole("link", { name: "Blocked" })).toBeNull();
  expect(container.querySelector("[node]")).toBeNull();
});
