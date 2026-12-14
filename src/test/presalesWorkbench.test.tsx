import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { PresalesWorkbench } from "@/components/LeftPanel/PresalesWorkbench";
import { useProjectStore } from "@/stores/useProjectStore";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));
const database = new Map<string, { id: string }>();

beforeEach(() => {
  database.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (command, args) => {
    if (command === "list_presales_opportunities") {
      for (const row of args.legacy) if (!database.has(row.id)) database.set(row.id, row);
      return [...database.values()];
    }
    if (command === "save_presales_opportunity") {
      const row = args.opportunity;
      database.set(row.id, row);
      return undefined;
    }
    throw new Error(command);
  });
});

async function startDraft() {
  const button = screen.getByRole("button", { name: "新建售前项目" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

it("creates, persists, edits and filters local presales projects", async () => {
  localStorage.removeItem("intentloom.presales.opportunities");
  const onBack = vi.fn();
  const page = render(<PresalesWorkbench onBack={onBack} />);
  const projectList = () => within(screen.getByRole("region", { name: "售前项目列表" }));
  await startDraft();
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "门户升级" } });
  fireEvent.change(screen.getByLabelText("客户名称"), { target: { value: "示例客户" } });
  fireEvent.change(screen.getByLabelText("下一步行动"), { target: { value: "确认演示范围" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  expect(await projectList().findByText("确认演示范围")).toBeTruthy();

  page.unmount();
  render(<PresalesWorkbench onBack={onBack} />);
  fireEvent.click(await screen.findByRole("button", { name: "编辑 门户升级" }));
  fireEvent.change(screen.getByLabelText("售前阶段"), { target: { value: "演示与验证" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: /需求沟通/ }));
  expect(projectList().queryByText("门户升级")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /演示与验证/ }));
  expect(projectList().getByText("门户升级")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回聊天" }));
  expect(onBack).toHaveBeenCalledOnce();
  localStorage.removeItem("intentloom.presales.opportunities");
});

it("finds recurring evidence across different projects and reuses it in a draft", async () => {
  const rows = [
    { id: "a", title: "园区甲", nextAction: "安排现场访谈；安排现场访谈。", evidence: { solution: "分级告警" },
      materialReferences: [{ dimension: "solution", text: "分级告警", file: "园区甲复盘.md", line: 4 }] },
    { id: "b", title: "园区乙", nextAction: "安排现场访谈。", evidence: { solution: "分级告警。" } },
    { id: "c", title: "园区丙", nextAction: "准备汇报", evidence: {} },
  ];
  localStorage.setItem("intentloom.presales.opportunities", JSON.stringify(
    rows.map((row) => ({ ...row, customer: "", stage: "需求沟通" })),
  ));
  render(<PresalesWorkbench onBack={vi.fn()} />);
  const patterns = within(screen.getByRole("region", { name: "跨项目共性" }));
  expect(await patterns.findByText("2 个来源项目 · 园区甲、园区乙")).toBeTruthy();
  expect(patterns.queryByText("准备汇报")).toBeNull();
  fireEvent.click(patterns.getByRole("button", { name: "标准方案" }));
  expect(patterns.getByText("分级告警")).toBeTruthy();
  expect(patterns.getByText("园区甲 · 园区甲复盘.md 第 4 行")).toBeTruthy();
  fireEvent.click(patterns.getByRole("button", { name: "用于新项目" }));
  const draft = within(screen.getByRole("form", { name: "编辑售前项目" }));
  expect((draft.getByLabelText("标准方案") as HTMLTextAreaElement).value).toBe("分级告警");
  expect((draft.getByLabelText("下一步行动") as HTMLTextAreaElement).value).toBe("");
  expect(JSON.parse(localStorage.getItem("intentloom.presales.opportunities") ?? "[]")).toHaveLength(3);
  fireEvent.change(draft.getByLabelText("项目名称"), { target: { value: "园区丁" } });
  fireEvent.click(draft.getByRole("button", { name: "保存项目" }));
  expect(await screen.findByText("复用自 · 园区甲、园区乙")).toBeTruthy();
  expect(patterns.getByText("2 个来源项目 · 园区甲、园区乙")).toBeTruthy();
  localStorage.removeItem("intentloom.presales.opportunities");
});

it("links a registered project and reviews material excerpts before saving", async () => {
  localStorage.removeItem("intentloom.presales.opportunities");
  const previous = useProjectStore.getState().projects;
  useProjectStore.setState({ projects: [{
    id: "delivery-project", name: "园区交付", path: "/fixture/delivery", ideTargets: [], detectedIdeDirs: [],
  }] });
  try {
    render(<PresalesWorkbench onBack={vi.fn()} />);
    await startDraft();
    fireEvent.change(screen.getByLabelText("关联已有项目"), { target: { value: "delivery-project" } });
    const file = new File([], "项目复盘.md");
    Object.defineProperty(file, "text", { value: async () => "# 验收\n- 联动告警响应小于 30 秒\n# 方案\n- 分级告警\n# 附录\n- 无关备注" });
    fireEvent.change(screen.getByLabelText("导入项目材料"), { target: { files: [file] } });
    await screen.findByText(/线索已填入草稿/);
    expect((screen.getByLabelText("交付与复盘") as HTMLTextAreaElement).value).toBe("联动告警响应小于 30 秒");
    expect((screen.getByLabelText("标准方案") as HTMLTextAreaElement).value).toBe("分级告警");
    expect(localStorage.getItem("intentloom.presales.opportunities")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
    expect(await screen.findByText("关联项目 · 园区交付")).toBeTruthy();
    expect(screen.getByText("材料来源 · 项目复盘.md")).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith("save_presales_opportunity", { opportunity: expect.objectContaining({
      materialReferences: expect.arrayContaining([{ dimension: "delivery", text: "联动告警响应小于 30 秒", file: "项目复盘.md", line: 2 }]),
    }) });
  } finally {
    useProjectStore.setState({ projects: previous });
    localStorage.removeItem("intentloom.presales.opportunities");
  }
});

it("preserves the draft when SQLite rejects a save and can retry", async () => {
  localStorage.removeItem("intentloom.presales.opportunities");
  render(<PresalesWorkbench onBack={vi.fn()} />);
  await startDraft();
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "待恢复项目" } });
  invoke.mockRejectedValueOnce("database is locked");
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  expect((await screen.findByRole("alert")).textContent).toContain("表单内容已保留");
  expect((screen.getByLabelText("项目名称") as HTMLInputElement).value).toBe("待恢复项目");
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  expect(await screen.findByText("待恢复项目")).toBeTruthy();
});
