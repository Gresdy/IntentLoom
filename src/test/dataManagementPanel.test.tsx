import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DataManagementPanel } from "@/components/layout/DataManagementPanel";

const { invoke, restoreWorkspace } = vi.hoisted(() => ({ invoke: vi.fn(), restoreWorkspace: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ invoke }));
vi.mock("@/lib/workspaceStorage", () => ({ flushWorkspace: async () => {}, restoreWorkspace }));

it("checks database health, exports a backup and blocks restore during a conversation", async () => {
  invoke.mockRejectedValueOnce("locked").mockResolvedValueOnce({
    healthy: true, bytes: 1048576, conversations: 3, messages: 20, attachments: 4,
    projects: 2, memories: 5, presales: 7, canUndo: true,
  }).mockResolvedValueOnce(true);
  restoreWorkspace.mockResolvedValue(false);
  const page = render(<DataManagementPanel running />);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("重新检查"));
  await screen.findByText(/快速检查通过/);
  expect(screen.getByText("20")).toBeTruthy();
  expect((screen.getByText("从备份恢复") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("导出备份"));
  await screen.findByText("备份已保存");
  expect(invoke).toHaveBeenLastCalledWith("export_workspace");
  page.rerender(<DataManagementPanel running={false} />);
  fireEvent.click(screen.getByText("从备份恢复"));
  await screen.findByText("已取消恢复");
  expect(restoreWorkspace).toHaveBeenCalledWith(false);
  fireEvent.click(screen.getByText("恢复到上一次还原点"));
  await screen.findByText("已取消恢复");
  expect(restoreWorkspace).toHaveBeenCalledWith(true);
});

it("browses schema, pages and filters the entire selected table", async () => {
  const columns = [{ name: "title", kind: "TEXT", pk: 0 }, { name: "api_key", masked: true }];
  invoke.mockImplementation(async (cmd, params) => {
    if (cmd === "workspace_summary") return { healthy: true, bytes: 0 };
    if (cmd === "database_catalog") return [
      { group: "技能", name: "empty", columns: [], ddl: "" },
      { group: "工作区", name: "notes", columns, ddl: "CREATE TABLE notes" },
    ];
    if (cmd === "database_rows") return {
      rows: [[params.query || (params.page ? "second" : "first"), "••••••"]],
      total: params.query ? 1 : 26,
    };
    throw new Error(cmd);
  });
  render(<DataManagementPanel running={false} />);
  fireEvent.click(screen.getByText("库表浏览"));
  expect(screen.getByText("intentloom.sqlite3")).toBeTruthy();
  fireEvent.change(await screen.findByLabelText("业务分类"), {target:{value:"工作区"}});
  expect(screen.getByText("1 / 2 张表")).toBeTruthy();
  fireEvent.change(await screen.findByLabelText("筛选表名或字段名"), {target:{value:"title"}});
  await screen.findByText("first");
  fireEvent.click(screen.getByText("下一页"));
  await screen.findByText("second");
  fireEvent.change(screen.getByLabelText("搜索字段"), {target:{value:"title"}});
  fireEvent.change(screen.getByLabelText("搜索表数据"), {target:{value:"测试"}});
  fireEvent.click(await screen.findByText("测试"));
  expect(invoke).toHaveBeenLastCalledWith("database_rows", {
    table:"notes", field:"title", query:"测试", page:0,
  });
  expect(screen.getByText("收起全文")).toBeTruthy();
  fireEvent.click(screen.getByText(/表结构/));
  expect(screen.getByText("TEXT")).toBeTruthy();
  expect(screen.getByText("CREATE TABLE notes")).toBeTruthy();
});

it("searches the whole database and returns from schema and record details", async () => {
  const schema = {name:"notes",group:"工作区",ddl:"CREATE TABLE notes",columns:[{name:"title",kind:"TEXT"}]};
  const hit = {table:"tasks",group:"技能",id:"45",fields:["body"],snippet:["开头","title","结尾"]};
  invoke.mockImplementation(async (cmd,args) => {
    if (cmd === "workspace_summary") return {healthy:true,bytes:0};
    if (cmd === "database_search") return {
      total:args.table?1:2,
      groups:[{name:"notes",count:1},{name:"tasks",count:1}],
      hits:args.table?[hit]:[{table:"notes",group:"工作区",fields:["title"],schema},hit],
    };
    if (cmd === "database_record") return [{name:"body",value:"完整记录 title"}];
    throw new Error(cmd);
  });
  render(<DataManagementPanel running={false}/>);
  fireEvent.click(screen.getByText("全局搜索"));
  fireEvent.change(screen.getByLabelText("全库关键词"),{target:{value:"title"}});
  fireEvent.click(screen.getByText("搜索全库"));
  fireEvent.click(await screen.findByText("notes"));
  expect(screen.getByText("CREATE TABLE notes")).toBeTruthy();
  fireEvent.click(screen.getByText("返回结果"));
  fireEvent.change(screen.getByLabelText("筛选匹配表"),{target:{value:"tasks"}});
  fireEvent.click(await screen.findByText("tasks"));
  await screen.findByText("完整记录 title");
  expect(invoke).toHaveBeenCalledWith("database_search",{query:"title",page:0,table:"tasks"});
  expect(invoke).toHaveBeenLastCalledWith("database_record",{table:"tasks",id:"45"});
  fireEvent.click(screen.getByText("返回结果"));
  expect((screen.getByLabelText("筛选匹配表") as HTMLSelectElement).value).toBe("tasks");
});
