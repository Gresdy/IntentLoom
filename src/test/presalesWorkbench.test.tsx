import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PresalesWorkbench } from "@/components/LeftPanel/PresalesWorkbench";

it("creates, persists, edits and filters local presales projects", () => {
  localStorage.removeItem("intentloom.presales.opportunities");
  const onBack = vi.fn();
  const page = render(<PresalesWorkbench onBack={onBack} />);
  const projectList = () => within(screen.getByRole("region", { name: "售前项目列表" }));
  fireEvent.click(screen.getByRole("button", { name: "新建售前项目" }));
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "门户升级" } });
  fireEvent.change(screen.getByLabelText("客户名称"), { target: { value: "示例客户" } });
  fireEvent.change(screen.getByLabelText("下一步行动"), { target: { value: "确认演示范围" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  expect(projectList().getByText("确认演示范围")).toBeTruthy();

  page.unmount();
  render(<PresalesWorkbench onBack={onBack} />);
  fireEvent.click(screen.getByRole("button", { name: "编辑 门户升级" }));
  fireEvent.change(screen.getByLabelText("售前阶段"), { target: { value: "演示与验证" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  fireEvent.click(screen.getByRole("button", { name: /需求沟通/ }));
  expect(projectList().queryByText("门户升级")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /演示与验证/ }));
  expect(projectList().getByText("门户升级")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回聊天" }));
  expect(onBack).toHaveBeenCalledOnce();
  localStorage.removeItem("intentloom.presales.opportunities");
});

it("finds recurring evidence across different projects and reuses it in a draft", () => {
  const rows = [
    { id: "a", title: "园区甲", nextAction: "安排现场访谈；安排现场访谈。", evidence: { solution: "分级告警" } },
    { id: "b", title: "园区乙", nextAction: "安排现场访谈。", evidence: { solution: "分级告警。" } },
    { id: "c", title: "园区丙", nextAction: "准备汇报", evidence: {} },
  ];
  localStorage.setItem("intentloom.presales.opportunities", JSON.stringify(
    rows.map((row) => ({ ...row, customer: "", stage: "需求沟通" })),
  ));
  render(<PresalesWorkbench onBack={vi.fn()} />);
  const patterns = within(screen.getByRole("region", { name: "跨项目共性" }));
  expect(patterns.getByText("2 个来源项目 · 园区甲、园区乙")).toBeTruthy();
  expect(patterns.queryByText("准备汇报")).toBeNull();
  fireEvent.click(patterns.getByRole("button", { name: "标准方案" }));
  expect(patterns.getByText("分级告警")).toBeTruthy();
  fireEvent.click(patterns.getByRole("button", { name: "用于新项目" }));
  const draft = within(screen.getByRole("form", { name: "编辑售前项目" }));
  expect((draft.getByLabelText("标准方案") as HTMLTextAreaElement).value).toBe("分级告警");
  expect((draft.getByLabelText("下一步行动") as HTMLTextAreaElement).value).toBe("");
  expect(JSON.parse(localStorage.getItem("intentloom.presales.opportunities") ?? "[]")).toHaveLength(3);
  fireEvent.change(draft.getByLabelText("项目名称"), { target: { value: "园区丁" } });
  fireEvent.click(draft.getByRole("button", { name: "保存项目" }));
  expect(screen.getByText("复用自 · 园区甲、园区乙")).toBeTruthy();
  expect(patterns.getByText("2 个来源项目 · 园区甲、园区乙")).toBeTruthy();
  localStorage.removeItem("intentloom.presales.opportunities");
});
