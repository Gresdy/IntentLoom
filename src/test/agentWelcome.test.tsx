import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AgentWelcome } from "@/components/Chat/AgentWelcome";
import { useConversationStore } from "@/stores/conversationStore";

it("changes the welcome tasks and recent chats with the active agent", () => {
  const store = useConversationStore.getState();
  const chat = store.createConversation();
  store.updateConversation(chat.id, {
    name: "Review tests",
    metadata: { agentId: "codex" },
    messages: [
      {
        id: "test",
        type: "text",
        content: "Hello",
        role: "user",
        timestamp: 1,
        position: "right",
      },
    ],
  });
  const actions = {
    agents: [],
    children: null,
    onSwitch: vi.fn(),
    onResume: vi.fn(),
    onPrompt: vi.fn(),
    onPickWorkspace: vi.fn(),
  };
  try {
    const { rerender } = render(
      <AgentWelcome id="codex" label="Codex" {...actions} />,
    );
    fireEvent.click(screen.getByText("Review tests"));
    expect(actions.onResume).toHaveBeenCalledWith(chat.id);
    fireEvent.click(screen.getByText(/补充边界条件测试/));
    expect(actions.onPrompt).toHaveBeenCalledWith(
      expect.stringContaining("边界条件"),
    );
    rerender(<AgentWelcome id="gemini" label="Gemini CLI" {...actions} />);
    expect(screen.queryByText("Review tests")).toBeNull();
    expect(screen.queryByText(/补充边界条件测试/)).toBeNull();
    expect(screen.getByText(/新成员上手指南/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开项目" }));
    expect(actions.onPickWorkspace).toHaveBeenCalledOnce();
  } finally {
    store.deleteConversation(chat.id);
  }
});
