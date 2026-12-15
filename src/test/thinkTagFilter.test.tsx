import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const invokeMock = vi.fn();
vi.mock("@/lib/tauri", () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const streamListeners = new Set<(payload: unknown) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: (event: { payload: unknown }) => void) => {
    const listener = (payload: unknown) => handler({ payload });
    if (event === "intentloom-chat-stream") streamListeners.add(listener);
    return Promise.resolve(() => { streamListeners.delete(listener); });
  },
}));

import { useReasonixController } from "@/lib/reasonixAdapter";
import { useModelStore } from "@/stores/useModelStore";
import { useMessageStore } from "@/stores/messageStore";
import { useConversationStore } from "@/stores/conversationStore";
import { useToastStore } from "@/lib/useToast";

async function mountController(): Promise<{
  send: (text: string) => Promise<void>;
  emitChunk: (raw: string, turnId?: string) => void;
  emitTurnEvent: (type: "started" | "finished", turnId?: string) => void;
  cancel: () => void;
  switchAgent: (id: string) => boolean;
  newSession: () => void;
  turnId: () => string;
  unmount: () => void;
}> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  let captured: ReturnType<typeof useReasonixController> | null = null;
  const Capture = () => {
    const c = useReasonixController();
    useEffect(() => {
      captured = c;
    });
    return null;
  };
  let root: Root;
  act(() => {
    root = createRoot(host);
    root.render(createElement(Capture));
  });

  function turnId(): string {
    const call = invokeMock.mock.calls.filter(([command]) => command === "send_chat_message").pop();
    if (!call) throw Error("No chat turn has been sent");
    return call[1].turnId;
  }

  function emit(payload: unknown) {
    for (const receive of streamListeners) receive(payload);
  }

  return {
    send: async (text: string) => {
      if (!captured) throw new Error("controller never captured");
      await captured.send(text);
    },
    emitChunk: (line, id = turnId()) => emit({ type: "chunk", turnId: id, line }),
    emitTurnEvent: (type, id = turnId()) => emit({ type, turnId: id }),
    cancel: () => captured?.cancel(),
    switchAgent: id => captured!.switchAgent(id),
    newSession: () => captured?.newSession(),
    turnId,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      document.body.removeChild(host);
    },
  };
}

describe("think-tag strip on streamed text (T9)", () => {
  // T9 plugs stripThinkTags() into the controller's stream-chunk
  // handler so `<thinking>...</thinking>` /
  // `<answer>...</answer>` blocks in raw (non-JSON) chunks and
  // structured `text` events never reach the assistant message.
  // The handler calls `useMessageStore.getState().appendContent`
  // with the stripped result. We spy on that action and assert
  // on the argument. We don't go through `appendContent`'s
  // internal state machine because that's a pre-existing
  // detail of the streaming pipeline, separate from the filter
  // contract T9 is locking down.

  beforeEach(() => {
    localStorage.clear();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async () => null);
    streamListeners.clear();
    useConversationStore.setState({ conversations: [], currentConversationId: null });
    useToastStore.setState({ toasts: [] });
    useMessageStore.setState({
      messages: [],
      isStreaming: false,
      notices: [],
      currentToolCalls: [],
      currentToolResponses: [],
      currentPermission: null,
      currentPlan: null,
      currentUsage: null,
      currentThinking: "",
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("switches to a fresh agent chat without creating empty history or reusing the previous id", async () => {
    useModelStore.getState().setCurrentApp("claude");
    const c = await mountController();
    try {
      await act(async () => { await c.send("original"); });
      act(() => c.emitTurnEvent("finished", c.turnId()));
      const old = useConversationStore.getState().getCurrentConversation()!;
      act(() => { c.switchAgent("claude"); });
      expect(useConversationStore.getState().currentConversationId).toBe(old.id);
      act(() => { c.switchAgent("gemini"); c.switchAgent("codex"); });
      expect(useConversationStore.getState().currentConversationId).toBeNull();
      expect(useConversationStore.getState().conversations).toEqual([old]);
      await act(async () => { await c.send("separate"); });
      const fresh = useConversationStore.getState().getCurrentConversation()!;
      expect(fresh.id).not.toBe(old.id);
      expect(fresh.metadata?.agentId).toBe("codex");
      expect(invokeMock).toHaveBeenCalledWith("send_chat_message", expect.objectContaining({
        conversationId: fresh.id, cli: "codex", message: "separate",
      }));
      expect(useConversationStore.getState().conversations[1]).toEqual(old);
    } finally {
      c.unmount();
      useModelStore.getState().setCurrentApp("claude");
    }
  });

  it("strips <thinking>...</thinking> blocks from a raw (non-JSON) chunk", async () => {
    const appendSpy = vi.spyOn(useMessageStore.getState(), "appendContent");
    const c = await mountController();
    await c.send("hi");
    appendSpy.mockClear();

    act(() => {
      c.emitChunk("Hello! <thinking>internal reasoning here</thinking> World.");
    });

    expect(appendSpy).toHaveBeenCalledWith("Hello!  World.");
    appendSpy.mockRestore();
    c.unmount();
  });

  it("strips <answer>...</answer> blocks from a JSON text event", async () => {
    const appendSpy = vi.spyOn(useMessageStore.getState(), "appendContent");
    const c = await mountController();
    await c.send("hi");
    appendSpy.mockClear();

    act(() => {
      c.emitChunk(JSON.stringify({ type: "text", text: "Answer: <answer>42</answer> done." }));
    });

    expect(appendSpy).toHaveBeenCalledWith("Answer:  done.");
    appendSpy.mockRestore();
    c.unmount();
  });

  it("does not strip content that just happens to mention <answer> in prose", async () => {
    // stripThinkTags only removes matched pairs, so an
    // unbalanced "<answer>" without a closing </answer> is
    // preserved verbatim. This is the safety case for
    // legitimate user mentions of the literal string.
    const appendSpy = vi.spyOn(useMessageStore.getState(), "appendContent");
    const c = await mountController();
    await c.send("hi");
    appendSpy.mockClear();

    act(() => {
      c.emitChunk("Use the <answer> tag like this:");
    });

    expect(appendSpy).toHaveBeenCalledWith("Use the <answer> tag like this:");
    appendSpy.mockRestore();
    c.unmount();
  });

  it("plain text with no think tags is preserved verbatim", async () => {
    const appendSpy = vi.spyOn(useMessageStore.getState(), "appendContent");
    const c = await mountController();
    await c.send("hi");
    appendSpy.mockClear();

    act(() => {
      c.emitChunk("Just a normal response.");
    });

    expect(appendSpy).toHaveBeenCalledWith("Just a normal response.");
    appendSpy.mockRestore();
    c.unmount();
  });

  it("strips multiple <answer> blocks from the same chunk", async () => {
    const appendSpy = vi.spyOn(useMessageStore.getState(), "appendContent");
    const c = await mountController();
    await c.send("hi");
    appendSpy.mockClear();

    act(() => {
      c.emitChunk("before <answer>one</answer> middle <answer>two</answer> after");
    });

    expect(appendSpy).toHaveBeenCalledWith("before  middle  after");
    appendSpy.mockRestore();
    c.unmount();
  });
  it("keeps a stopped request in flight until native exit and ignores its events on the next turn", async () => {
    let rejectFirst: (error: Error) => void = () => {};
    const firstCommand = new Promise<never>((_resolve, reject) => { rejectFirst = reject; });
    let sends = 0;
    invokeMock.mockImplementation(async (command) => {
      if (command === "send_chat_message") return ++sends === 1 ? firstCommand : null;
      if (command === "cancel_ai") return true;
      return null;
    });
    const c = await mountController();
    const first = c.send("first");
    await Promise.resolve();
    const firstId = c.turnId();

    act(() => c.cancel());
    expect(invokeMock.mock.calls.some(([command]) => command === "cancel_ai")).toBe(false);
    act(() => c.emitTurnEvent("started", firstId));
    expect(invokeMock).toHaveBeenCalledWith("cancel_ai", { sessionId: firstId });
    expect(c.switchAgent("codex")).toBe(false);
    act(() => c.newSession());
    await c.send("too early");
    expect(sends).toBe(1);
    expect(useConversationStore.getState().conversations).toHaveLength(1);
    act(() => c.emitChunk("partial response", firstId));
    act(() => c.emitTurnEvent("finished", firstId));
    expect(useMessageStore.getState().isStreaming).toBe(true);
    rejectFirst(new Error("Agent received the stop signal"));
    await first;
    expect(useMessageStore.getState().isStreaming).toBe(false);
    expect(useToastStore.getState().toasts).toHaveLength(0);

    await c.send("second");
    expect(c.turnId()).not.toBe(firstId);
    act(() => {
      c.emitChunk("stale output", firstId);
      c.emitTurnEvent("finished", firstId);
      c.emitChunk("new output");
      c.emitTurnEvent("finished");
    });
    const messages = useConversationStore.getState().getCurrentConversation()?.messages;
    expect(messages?.map((message) => message.content)).toEqual([
      "first", "partial response", "second", "new output",
    ]);
    expect(useMessageStore.getState().isStreaming).toBe(false);
    c.unmount();
  });

  it("keeps the same event subscription after startup fails", async () => {
    let commands = 0;
    invokeMock.mockImplementation(async (command) => {
      if (command === "send_chat_message" && ++commands === 1) throw Error("startup failed");
      return null;
    });
    const failure = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = await mountController();
    try {
      await c.send("failed");
      const failedId = c.turnId();
      await c.send("retry");
      act(() => {
        c.emitChunk("obsolete", failedId);
        c.emitChunk("recovered");
        c.emitTurnEvent("finished");
      });
      const messages = useConversationStore.getState().getCurrentConversation()?.messages;
      expect(messages?.[messages.length - 1].content).toBe("recovered");
      expect(useMessageStore.getState().isStreaming).toBe(false);
    } finally {
      failure.mockRestore();
      c.unmount();
    }
  });


  it("records actual stream boundaries and nested tool timing without saving the CLI envelope", async () => {
    const c = await mountController();
    try {
      await c.send("inspect");
      act(() => {
        c.emitChunk(JSON.stringify({ type:"system",subtype:"init",model:"test-model",tools:["Read"],extra:"omit-this" }));
        c.emitChunk(JSON.stringify({ type:"assistant",parent_tool_use_id:"root",message:{content:[
          {type:"text",text:"checking"},{type:"tool_use",id:"sub",name:"Read",input:{}}
        ]}}));
        c.emitChunk(JSON.stringify({type:"user",message:{content:[{type:"tool_result",tool_use_id:"sub",content:"ok"}]}}));
        c.emitChunk(JSON.stringify({type:"text",text:"done"}));
        c.emitTurnEvent("finished");
      });
      const message=useConversationStore.getState().getCurrentConversation()!.messages[1];
      expect(message.trace?.calls).toHaveLength(2);
      expect(message.trace?.calls[0].text).toBe("checking");
      expect(message.trace?.model).toBe("test-model");
      expect(message.toolCalls?.[0]).toMatchObject({parentId:"root",startedAt:expect.any(Number),endedAt:expect.any(Number)});
      expect(JSON.stringify(message.trace)).not.toContain("omit-this");
    } finally { c.unmount(); }
  });
});
