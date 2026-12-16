import { act, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { layerOf, suggestedDays } from "@/lib/memoryLayers";
import { suggestedCategory } from "@/components/LeftPanel/AgentMemorySources";
import { useWorkspaceStorage } from "@/lib/workspaceStorage";
import { MemoryPicker } from "@/components/Chat/MemoryPicker";
const old = { id: "old", body: "已有偏好", title: "语言" };
it("keeps old memories and suggests periods independently of category", () => {
  expect(layerOf(old, 1)).toBe("long");
  expect(suggestedDays({ ...old, category: "task" })).toBe(7);
  expect(suggestedDays({ ...old, body: "仅限本轮，请用英文" })).toBe(1);
  expect(suggestedCategory("我们决定采用本地存储")).toBe("decision");
  expect(suggestedCategory("请记住操作流程")).toBe("correction");
  expect(suggestedCategory("我的操作流程")).toBe("procedure");
  expect(suggestedCategory("提醒我开会")).toBe("task");
  expect(suggestedCategory("经验总结")).toBe("knowledge");
});
it("removes expired memories from the picker without deleting them", () => {
  vi.useFakeTimers();
  const before = useWorkspaceStorage.getState().memories;
  const insert = vi.fn();
  try {
    useWorkspaceStorage.setState({
      memories: [
        old,
        {
          id: "tmp",
          title: "Deadline",
          body: "temp",
          expiresAt: Date.now() + 500,
        },
      ],
    });
    const { unmount } = render(<MemoryPicker insert={insert} />);
    expect(screen.getByText("Deadline")).toBeTruthy();
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByText("Deadline")).toBeNull();
    expect(useWorkspaceStorage.getState().memories).toHaveLength(2);
    expect(insert).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("语言"));
    expect(insert).toHaveBeenCalledWith("【语言】\n已有偏好");
    unmount();
  } finally {
    useWorkspaceStorage.setState({ memories: before });
    vi.useRealTimers();
  }
});

import { conflictingMemories } from "@/lib/memoryLayers";
it("flags different active statements with the same title only in scope",()=>{
  const other={...old,id:"b",title:"语 言",body:"另一种偏好"};
  expect(conflictingMemories(old,[other,{...other,projectPath:"/other"},{...other,expiresAt:5},old],10)).toEqual([other]);
});
