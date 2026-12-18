import { modelSupportsReasoning } from "@/config/cliPresets";
import { useCallback, useMemo, useEffect, useRef, useState } from "react";
import type { AppId } from "../shared/types";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "./tauri";
import { useConversationStore } from "@/stores/conversationStore";
import { useMessageStore } from "@/stores/messageStore";
import { useModelStore, effectiveModelForCli } from "@/stores/useModelStore";
import { useAgentStore } from "@/lib/useAgents";
import {
  resolveModeId,
  resolveReasoningId,
  useComposerPrefsStore,
} from "@/stores/useComposerPrefsStore";
import { getModeSpec } from "@/lib/cliCapabilities";
import { resolveOpenclawSession } from "@/stores/useOpenclawSessionStore";
import { useProductChangesStore } from "@/lib/useProductChanges";
import { recordTrace, type TurnTrace } from "./turnTrace";
import { parseStreamChunk } from "@/lib/streamChunkParser";
import { useToastStore } from "@/lib/useToast";
import { useTestItemsStore } from "@/lib/testItemsStore";
import { stripThinkTags } from "@/utils/thinkTagFilter";
import { stripSkillSuggest } from "@/utils/skillSuggestParser";
import type { ToolCall } from "@/types/message";

export type Mode = "normal" | "plan" | "yolo";

export type ReasonixItem =
  | {
      kind: "user";
      id: string;
      text: string;
      agentId?: string;
      createdAt?: number;
    }
  | {
      kind: "assistant";
      id: string;
      text: string;
      streaming?: boolean;
      trace?: TurnTrace;
      reasoning?: string;
      toolCalls?: ToolCall[];
      agentId?: string;
      createdAt?: number;
    }
  | {
      kind: "tool";
      id: string;
      name: string;
      args: any;
      status: string;
      result?: any;
      diff?: any[];
      kind2?: string;
      agentId?: string;
    }
  | { kind: "tool_group"; id: string; tools: ReasonixItem[]; agentId?: string }
  | { kind: "phase"; id: string; text: string; agentId?: string }
  | {
      kind: "notice";
      id: string;
      level: string;
      text: string;
      agentId?: string;
    }
  | {
      kind: "permission";
      id: string;
      toolName: string;
      args: any;
      reason?: string;
      status: "pending" | "approved" | "denied";
      agentId?: string;
    }
  // === AionUi port (Phase 2) — new message kinds ===
  /** Agent session lifecycle badge: connecting / connected / authenticated / session_active / error. */
  | {
      kind: "agent_status";
      id: string;
      backend: string;
      status:
        | "connecting"
        | "connected"
        | "authenticated"
        | "session_active"
        | "error";
      agentName?: string;
      agentId?: string;
      createdAt?: number;
    }
  /** Structured tip / error / warning / success with optional JSON body. */
  | {
      kind: "tips";
      id: string;
      level: "info" | "success" | "warning" | "error";
      text: string;
      code?: string;
      structuredError?: {
        message: string;
        code?: string;
        ownership?:
          "aionui" | "user_agent" | "user_llm_provider" | "unknown_upstream";
        retryable?: boolean;
        detail?: string;
        resolution?: string;
        workspacePath?: string;
      };
      agentId?: string;
      createdAt?: number;
    }
  /** Inline plan / todo list rendered in the transcript. */
  | {
      kind: "plan";
      id: string;
      title?: string;
      entries: Array<{
        id: string;
        content: string;
        status: "pending" | "in_progress" | "completed" | "skipped";
      }>;
      agentId?: string;
      createdAt?: number;
    }
  /** Skill suggestion card (e.g. "try /code-review"). */
  | {
      kind: "skill_suggest";
      id: string;
      name: string;
      description: string;
      content?: string;
      agentId?: string;
      createdAt?: number;
    }
  /** Cron / scheduled-task trigger card (e.g. "定时任务 #7 触发了"). */
  | {
      kind: "cron_trigger";
      id: string;
      cronJobId?: string;
      cronJobName?: string;
      triggeredAt?: number;
      agentId?: string;
      createdAt?: number;
    }
  /** Slash commands the active CLI natively supports (AionUi `available_commands` port). */
  | {
      kind: "available_commands";
      id: string;
      commands: Array<{ name: string; description: string; hint?: string }>;
      agentId?: string;
      createdAt?: number;
    };

export interface ReasonixMeta {
  label: string;
  startupErr?: string;
  /**
   * Absolute path of the workspace folder the user picked from the
   * native folder dialog. `null` (or absent) means "no workspace
   * chosen yet". The controller persists this in `localStorage`
   * under `intentloom.cwd` so the choice survives an app restart.
   */
  cwd?: string;
}

export interface ReasonixState {
  items: ReasonixItem[];
  running: boolean;
  stopping: boolean;
  meta: ReasonixMeta | null;
  context: any;
  usage: {
    promptTokens: number;
    completionTokens: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
  } | null;
  balance: any;
  jobs: any[];
  approval: { id: string; tool: string; args: string } | null;
  ask: { id: string; question: string; options: string[] } | null;
  turnStartAt: number | null;
  turnTokens: number;
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

// localStorage key for the last picked workspace path. Kept under
// the `intentloom.` namespace to avoid colliding with other apps
// in the same origin (Tauri serves the webview from `tauri://` so
// localStorage is per-app, but a prefix is cheap insurance).
const WORKSPACE_STORAGE_KEY = "intentloom.cwd";

function readPersistedCwd(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const v = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    return v && v.length > 0 ? v : undefined;
  } catch {
    // localStorage can throw in private mode / disabled storage;
    // treat that as "no prior workspace" rather than crashing.
    return undefined;
  }
}

function writePersistedCwd(cwd: string | undefined): void {
  if (typeof window === "undefined") return;
  try {
    if (cwd && cwd.length > 0) {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, cwd);
    } else {
      window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    }
  } catch {
    // Same as readPersistedCwd: swallow storage failures rather
    // than blocking the UI on a transient storage error.
  }
}

/**
 * Translate a raw error from `send_chat_message` into a
 * user-facing string. The Rust side (commands/ai.rs) bubbles
 * up either a literal OS error ("No such file or directory"),
 * a wrapper (`AI CLI error: <stderr>`), or a generic
 * `AI CLI exited with N`. The user should never see a raw
 * exit code in the toast — they want to know what to do
 * next, not what the OS returned.
 *
 * Exported so the test suite can pin the exact mapping
 * (these strings end up in user-visible toasts and notice
 * banners, so a regression is a UX regression).
 */
export function friendlySendError(raw: string, cli: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return `${cli} 调用失败`;
  const lower = trimmed.toLowerCase();
  if (/env:.*\bnode\b.*(?:no such file|not found)/i.test(trimmed)) {
    return `${cli} 启动失败：找不到 Node.js，请检查 Node.js 的安装位置和 PATH`;
  }
  // OS-level "no such file" / "not found" — the CLI is not
  // on $PATH. We just caught this in the pre-flight check,
  // but it can still show up if the user removed the binary
  // between the cache read and the spawn.
  if (
    lower.includes("no such file") ||
    lower === "not found" || lower.includes(`${cli.toLowerCase()}: not found`) ||
    lower.includes("enoent")
  ) {
    return `${cli} 不可用：未在 PATH 中找到，请先安装或检查 cli_path 配置`;
  }
  // EACCES — binary exists but is not executable. Common
  // when the user copies a CLI into ~/bin without chmod +x.
  if (lower.includes("permission denied") || lower.includes("eacces")) {
    return `${cli} 无法执行：权限不足，请检查可执行位 (chmod +x)`;
  }
  // Wrapper from commands::ai::call_ai — the CLI ran but
  // produced stderr. Show the stderr tail if it's short
  // enough to be informative; otherwise fall back to the
  // generic CLI-failed message.
  const wrapperMatch = /^AI CLI error:\s*(.+)$/i.exec(trimmed);
  if (wrapperMatch) {
    const detail = wrapperMatch[1].trim();
    return `${cli} 调用失败：${detail.length > 120 ? detail.slice(0, 120) + "…" : detail}`;
  }
  // The exit-code wrapper from commands::ai::stream_ai. The
  // Rust side now ALSO appends the captured stderr tail after
  // the exit code (`: <stderr>`) so the user sees the
  // upstream CLI's diagnostic — auth 401, model-not-found,
  // network error, etc. — instead of just an opaque exit
  // code. The regex below matches both shapes:
  //   - `AI CLI exited with 1`             (no stderr)
  //   - `AI CLI exited with 1: <stderr...>`  (with stderr)
  // so older server builds that still emit the bare code
  // keep working while the new ones surface the real cause.
  const exitMatch = /^AI CLI exited with (-?\d+)(?::\s*(.*))?$/i.exec(trimmed);
  if (exitMatch) {
    const code = exitMatch[1];
    const detail = (exitMatch[2] ?? "").trim();
    const baseMsg = `${cli} 启动失败（退出码 ${code}）：请检查 CLI 是否已安装、已登录，或在 “AI 助手” 面板切换其他引擎`;
    if (!detail) return baseMsg;
    // Truncate at 200 chars so the toast stays readable; the
    // red notice below carries the full detail.
    const tail = detail.length > 200 ? detail.slice(0, 200) + "…" : detail;
    return `${baseMsg}\n\n${tail}`;
  }
  // Fallback — pass the raw text through but prefix with
  // the CLI name so the user knows which engine failed.
  return `${cli} 调用失败：${trimmed}`;
}

// AionUI-style grouping: consecutive `tool` items (2+) get
// wrapped into a `tool_group` so the transcript renders them
// as a collapsible group with a summary header. A single
// tool call stays standalone — the visual weight of a group
// header for one child is worse than just showing the card.
function groupConsecutiveTools(items: ReasonixItem[]): ReasonixItem[] {
  const out: ReasonixItem[] = [];
  let buffer: ReasonixItem[] = [];

  const flush = () => {
    if (buffer.length === 0) return;
    if (buffer.length === 1) {
      out.push(buffer[0]);
    } else {
      // All tools in a group share the same agentId (they were
      // produced by the same assistant message).
      const agentId = buffer[0].agentId;
      out.push({
        kind: "tool_group",
        id: `tg-${buffer[0].id}`,
        tools: [...buffer],
        agentId,
      });
    }
    buffer = [];
  };

  for (const item of items) {
    if (item.kind === "tool") {
      buffer.push(item);
    } else {
      flush();
      out.push(item);
    }
  }
  flush();
  return out;
}

type ChatStreamEvent =
  | { type: "started" | "finished"; turnId: string }
  | { type: "chunk"; turnId: string; line: string };

interface ChatTurn {
  trace: TurnTrace;
  id: string;
  conversationId: string;
  started: boolean;
  stopRequested: boolean;
  finished: boolean;
  settled: boolean;
}

export function useReasonixController() {
  // Last workspace folder the user picked from the native dialog.
  // Initialized from localStorage so a freshly-mounted controller
  // (e.g. after a window reload) shows the same path the user
  // previously chose. The setter writes back to localStorage on
  // every change, so even if the controller remounts inside the
  // same Tauri session the path survives.
  const [cwd, setCwd] = useState<string | undefined>(() => readPersistedCwd());

  const {
    conversations,
    currentConversationId,
    createConversation,
    deleteConversation,
    selectConversation,
    addMessageToCurrent,
    updateLastMessage,
    getCurrentConversation,
    updateConversation,
  } = useConversationStore();

  const { currentProviderId, providers, switchProvider, setCurrentApp } =
    useModelStore();
  const currentProvider = currentProviderId
    ? providers[currentProviderId]
    : null;

  const {
    isStreaming,
    currentThinking,
    currentToolCalls,
    currentPermission,
    setStreaming,
    notices,
    addToolCall,
    addToolResponse,
    updateToolCall,
    setPlan,
    setPermission,
    appendContent,
    replaceContent,
    updateThinkingContent,
    appendThinking,
    beginThinking,
    finishThinking,
    addNotice,
    resetCurrentStream,
  } = useMessageStore();

  const currentConversation = useMemo(() => {
    return conversations.find((c) => c.id === currentConversationId);
  }, [conversations, currentConversationId]);

  const conversationMessages = currentConversation?.messages ?? [];

  const injectedItems = useTestItemsStore((s) => s.injectedItems);
  const items: ReasonixItem[] = useMemo(() => {
    const result: ReasonixItem[] = [];
    // === Test injection (dev only): any items pushed via
    // `useTestItemsStore.setInjectedItems` are prepended to the
    // transcript so screenshots / Playwright runs can verify
    // message rendering without a live CLI stream.
    // useTestItemsStore is a dev/test affordance, so the diagnostic
    // logs here are guarded by import.meta.env.DEV. Vite tree-shakes
    // the whole branch in production builds, so the WebView console
    // stays quiet even if Playwright re-uses the same ?demo=1 URL on
    // a release build.
    if (import.meta.env.DEV) {
      if (injectedItems.length > 0) {
        // eslint-disable-next-line no-console
        console.log(
          "[reasonixAdapter] injecting",
          injectedItems.length,
          "test items",
        );
      } else {
        // eslint-disable-next-line no-console
        console.log("[reasonixAdapter] useMemo run, injectedItems.length=0");
      }
    }
    if (injectedItems.length > 0) {
      for (const it of injectedItems) result.push(it);
    }
    // The active agent for this conversation. Persisted
    // conversations carry `metadata.agentId`; for the live
    // stream we read from the model store so the current
    // tab's agent identity is reflected even before the
    // first message is sent.
    // Per-message agentId wins so the badge correctly reflects
    // the agent that actually handled the turn — even when the
    // user has switched agents mid-conversation. The
    // conversation-level `metadata.agentId` is the fallback for
    // messages created before the per-message stamp shipped.
    const fallbackAgentId =
      currentConversation?.metadata?.agentId ??
      useModelStore.getState().currentApp ??
      "claude";
    const messageAgentId = (m: {
      agentId?: string;
      metadata?: { agentId?: string };
    }) => m.agentId ?? m.metadata?.agentId;

    const liveAssistantId = isStreaming
      ? conversationMessages[conversationMessages.length - 1]?.id
      : undefined;

    for (const msg of conversationMessages) {
      if (msg.role === "user") {
        result.push({
          kind: "user",
          id: msg.id,
          text: msg.content,
          agentId: messageAgentId(msg) ?? fallbackAgentId,
          createdAt: msg.timestamp,
        });
      } else if (msg.role === "assistant") {
        const isLiveAssistant = msg.id === liveAssistantId;
        result.push({
          kind: "assistant",
          id: msg.id,
          text: msg.content,
          streaming: isLiveAssistant,
          trace: msg.trace,
          reasoning: isLiveAssistant
            ? currentThinking || msg.thinking
            : msg.thinking,
          // Tool calls belong to the assistant turn that produced them.
          // Keeping them on the same item lets the transcript render the
          // stable sequence: thinking -> tools/results -> final answer.
          // The live store is only a fallback for the tiny interval before
          // its write-through reaches the persisted conversation message.
          toolCalls:
            isLiveAssistant && currentToolCalls.length > 0
            ? currentToolCalls
            : msg.toolCalls,
          agentId: messageAgentId(msg) ?? fallbackAgentId,
          createdAt: msg.timestamp,
        });
        // Persisted permission requests render as inline permission cards
        // so the user can see what was approved / denied in history.
        if (msg.permission && msg.permission.status === "pending") {
          result.push({
            kind: "permission",
            id: `perm-${msg.id}`,
            toolName: msg.permission.toolName,
            args: msg.permission.args,
            reason: msg.permission.reason,
            status: msg.permission.status ?? "pending",
            agentId: messageAgentId(msg) ?? fallbackAgentId,
          });
        }
      }
    }

    // Live permission request — show as an inline approval card.
    if (
      isStreaming &&
      currentPermission &&
      currentPermission.status === "pending"
    ) {
      result.push({
        kind: "permission",
        id: `perm-live-${currentPermission.id}`,
        toolName: currentPermission.toolName,
        args: currentPermission.args,
        reason: currentPermission.reason,
        status: "pending",
        agentId: fallbackAgentId,
      });
    }

    for (const n of notices) {
      result.push({
        kind: "notice",
        id: n.id,
        level: n.level,
        text: n.text,
        agentId: fallbackAgentId,
      });
    }

    // AionUI-style grouping: consecutive `tool` items get
    // wrapped into a `tool_group` so the transcript renders
    // them as a collapsible group with a summary header
    // ("3 次工具调用") instead of N separate cards. The
    // grouping only applies to 2+ consecutive tools — a
    // single tool call is rendered as a standalone card
    // (the visual weight of a group header + single child
    // would be worse than just showing the card directly).
    const grouped = groupConsecutiveTools(result);
    return grouped;
  }, [
    conversationMessages,
    injectedItems,
    isStreaming,
    currentThinking,
    currentToolCalls,
    currentPermission,
    currentConversation,
    currentConversationId,
    notices,
  ]);

  const meta: ReasonixMeta | null = useMemo(() => {
    const base: ReasonixMeta = currentProvider
      ? { label: currentProvider.name }
      : { label: "Claude" };
    // Only attach cwd when we have one — the StatusBar / TopBar
    // already render a "未选择工作目录" placeholder when `cwd` is
    // absent, so we don't want to override that with `undefined`.
    return cwd ? { ...base, cwd } : base;
  }, [currentProvider, cwd]);

  const [stopping, setStopping] = useState(false);
  const state: ReasonixState = useMemo(
    () => ({
      items,
      running: isStreaming,
      stopping,
      meta,
      context: null,
      usage: null,
      balance: null,
      jobs: [],
      approval: null,
      ask: null,
      turnStartAt: isStreaming ? Date.now() : null,
      turnTokens: 0,
    }),
    [items, isStreaming, stopping, meta],
  );

  // === Dev hook: expose controller state for Playwright / devtools.
  // Lets tests verify what the controller "sees" without going
  // through DOM inspection alone.
  useEffect(() => {
    if (typeof window === "undefined") return;
    (window as any).__controllerState = {
      itemsLen: items.length,
      injectedLen: injectedItems.length,
      kindCounts: items.reduce<Record<string, number>>((acc, i) => {
        acc[i.kind] = (acc[i.kind] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }, [items, injectedItems]);

  const activeTurn = useRef<ChatTurn | undefined>(undefined);
  const streamSubscription = useRef<Promise<() => void> | undefined>(undefined);

  const releaseTurn = useCallback((turn: ChatTurn) => {
    if (activeTurn.current !== turn) return;
    const store = useConversationStore.getState();
    if (store.currentConversationId === turn.conversationId) {
      const calls = turn.trace.calls.map((call, index) =>
        index === turn.trace.calls.length - 1 && !call.tools.length ? { ...call, text: undefined } : call
      );
      store.updateLastMessage({ trace: { ...turn.trace, calls, endedAt: Date.now() } });
    }
    activeTurn.current = undefined;
    setStopping(false);
    setStreaming(false);
  }, [setStreaming]);

  const stopNativeTurn = useCallback((turn: ChatTurn) => {
    void invoke<boolean>("cancel_ai", { sessionId: turn.id }).then((stopped) => {
      if (!stopped && activeTurn.current === turn && !turn.finished) {
        turn.stopRequested = false;
        setStopping(false);
        useToastStore.getState().addToast({ type: "warning", message: "暂时无法停止生成，请重试。" });
      }
    }, (error) => {
      if (activeTurn.current !== turn || turn.finished) return;
      turn.stopRequested = false;
      setStopping(false);
      useToastStore.getState().addToast({ type: "error", message: `停止生成失败：${String(error)}` });
    });
  }, []);

  useEffect(() => {
    let disposed = false;
    const subscription = listen<ChatStreamEvent>("intentloom-chat-stream", ({ payload }) => {
      const turn = activeTurn.current;
      if (disposed || !turn || turn.id !== payload.turnId || turn.finished) return;
      if (payload.type === "started") {
        turn.started = true;
        if (turn.stopRequested) stopNativeTurn(turn);
        return;
      }

      if (payload.type === "chunk") {
        if (getCurrentConversation()?.id !== turn.conversationId) return;
        const chunks = parseStreamChunk(payload.line, (model, availableTools) => {
          turn.trace = { ...turn.trace, model: model ?? turn.trace.model, availableTools };
          updateLastMessage({ trace: turn.trace });
        });
        if (!chunks.length) chunks.push({ kind: "text", text: payload.line });
        const now = Date.now();

        for (const chunk of chunks) {
          switch (chunk.kind) {
            case "text": {
              finishThinking();
              const text = stripSkillSuggest(stripThinkTags(chunk.text));
              if (text) {
                const before = turn.trace;
                turn.trace = recordTrace(before, { ...chunk, text }, now);
                if (before.calls.length !== turn.trace.calls.length || !before.calls[before.calls.length - 1]?.firstTextAt) {
                  updateLastMessage({ trace: turn.trace });
                }
              }
              if (chunk.mode === "snapshot") replaceContent(text);
              else appendContent(text);
              break;
            }
            case "thinking":
              beginThinking();
              if (chunk.mode === "snapshot") updateThinkingContent(chunk.text);
              else appendThinking(chunk.text);
              break;
            case "tool_call": {
              finishThinking();
              const previous = useMessageStore.getState().currentToolCalls.find(t => t.id === chunk.tool.id);
              turn.trace = recordTrace(turn.trace, chunk, now);
              updateLastMessage({ trace: turn.trace });
              addToolCall({ ...chunk.tool, startedAt: previous?.startedAt ?? now,
                ...(chunk.tool.status === "completed" || chunk.tool.status === "error" ? { endedAt: now } : {}) });
              break;
            }
            case "tool_response":
              turn.trace = recordTrace(turn.trace, chunk, now);
              addToolResponse({
                toolCallId: chunk.id,
                status: chunk.failed ? "error" : "success",
                result: chunk.result,
              });
              if (chunk.id) updateToolCall(chunk.id, { status: chunk.failed ? "error" : "completed", result: chunk.result, endedAt: now });
              break;
            case "plan":
              setPlan(chunk.plan);
              break;
            case "permission":
              setPermission({
                id: chunk.id,
                toolName: chunk.tool,
                args: chunk.args,
                status: "pending",
              });
              break;
            case "notice":
              addNotice(chunk.level, chunk.text);
              break;
            case "control":
              break;
          }
        }
        return;
      }

      turn.finished = true;
      const conv = getCurrentConversation();
      if (conv?.id === turn.conversationId) {
        const { currentToolCalls, currentPlan } = useMessageStore.getState();
        const lastMessage = conv.messages[conv.messages.length - 1];
        if (lastMessage?.role === "assistant") {
          updateLastMessage({
            content: lastMessage.content || (turn.stopRequested ? "生成已停止。" : "Agent 本轮未返回文本。"),
            toolCalls: currentToolCalls.length ? currentToolCalls : lastMessage.toolCalls,
            plan: currentPlan ?? lastMessage.plan,
          });
        }

        const agentId = conv.metadata?.agentId ?? useModelStore.getState().currentApp ?? "claude";
        void useProductChangesStore.getState().recordBatch(conv.id, agentId, currentToolCalls);
      }

      resetCurrentStream(true);
      if (turn.settled) releaseTurn(turn);
    });

    streamSubscription.current = subscription;
    void subscription.catch(() => {});
    return () => {
      disposed = true;
      if (streamSubscription.current === subscription) streamSubscription.current = undefined;
      void subscription.then((unlisten) => unlisten(), () => {});
    };
  }, [
    getCurrentConversation,
    updateLastMessage,
    releaseTurn,
    stopNativeTurn,
    appendContent,
    replaceContent,
    updateThinkingContent,
    appendThinking,
    beginThinking,
    finishThinking,
    addNotice,
    addToolCall,
    addToolResponse,
    updateToolCall,
    setPlan,
    setPermission,
    resetCurrentStream,
  ]);

  const send = useCallback(
    async (text: string, attachments?: { name: string; size: number; type?: string }[]) => {
      if (activeTurn.current) return;
      let conv = getCurrentConversation();
      if (!conv) {
        conv = createConversation();
      }

      // Pre-flight check — if the active CLI is not available
      // on $PATH, surface a clear, actionable error BEFORE we
      // add the user / assistant messages to the transcript.
      // The old behaviour let the bad request through to
      // `send_chat_message`, which spawned the binary, the
      // OS rejected the spawn, the user got a raw
      // "AI CLI exited with 1" with no install hint, and
      // then had to dig out the right tab / install command
      // themselves. Mirrors the AionUi
      // `useAgentReadinessCheck` flow which short-circuits
      // the same way.
      //
      // The check is a pure read of the `useAgentStore`
      // cache populated by `refreshAgentList` on mount;
      // it never spawns a child or blocks the UI thread.
      const cli = useModelStore.getState().currentApp;
      const registry = useAgentStore.getState().agents;
      const entry = registry.find((a) => a.id === cli);
      if (entry && !entry.available) {
        // Mirror the "no CLI" i18n string AionUi uses
        // (aionui/src/renderer/services/i18n/locales/zh-CN/settings.json:
        // `noCliDetected`). The Rust side never gets
        // involved here — the user gets a clear, localised
        // explanation without us having to spawn a child
        // that we already know will fail.
        const friendly = `${entry.display_name || cli} 不可用：请先在 “AI 助手” 面板安装并登录，或切换到其他引擎。`;
        useToastStore.getState().addToast({
          type: "error",
          message: friendly,
          duration: 6000,
        });
        return;
      }

      const modelId = effectiveModelForCli(useModelStore.getState(), cli);
      const turn: ChatTurn = {
        trace: { model: modelId || undefined, workspace: cwd, calls: [{ startedAt: Date.now(), tools: [] }] },
        id: crypto.randomUUID(),
        conversationId: conv.id,
        started: false,
        stopRequested: false,
        finished: false,
        settled: false,
      };
      activeTurn.current = turn;

      // Wipe any per-turn state carried over from a previous
      // interrupted stream. Without this, LoomPanel's tool/plan
      // sections would briefly show the previous turn's leftovers
      // before the new chunks overwrite them.
      resetCurrentStream();

      const userMessage = {
        id: generateId(),
        type: "text" as const,
        role: "user" as const,
        content: text,
        timestamp: Date.now(),
        position: "right" as const,
        // Per-message agentId so the transcript shows the
        // right agent badge even when the user has switched
        // agents mid-conversation. Falls back to the
        // conversation-level `metadata.agentId` for messages
        // created before this fix shipped.
        agentId: cli,
        metadata: { agentId: cli, attachments },
      };
      addMessageToCurrent(userMessage);
      // Keep messageStore.messages in lockstep with the
      // conversation store. The per-chunk streaming
      // functions (appendContent / appendThinking /
      // updateThinkingContent) guard on
      // `state.messages.length === 0`; if we never push
      // the user + assistant messages into this mirror,
      // the guard bails out and the streamed text never
      // reaches either store. When ai-stream-end then
      // sees an empty assistant content, it writes the
      // "no response from CLI" placeholder — even though
      // the CLI returned a perfectly good answer. This
      // is exactly the T12 regression: the seedAssistant
      // helper in streamingPassthrough.test.ts mirrors
      // explicitly because it knows the real send() has
      // to. (T12 itself only fixed the write-through
      // side, assuming this mirror already happened.)
      useMessageStore.getState().addMessage(userMessage);

      const assistantMessage = {
        id: generateId(),
        type: "text" as const,
        role: "assistant" as const,
        content: "",
        timestamp: Date.now(),
        position: "left" as const,
        agentId: cli,
        metadata: { agentId: cli },
        trace: turn.trace,
      };
      addMessageToCurrent(assistantMessage);
      useMessageStore.getState().addMessage(assistantMessage);

      // Keep the conversation-level agentId in sync with the
      // CLI that actually handled the new turn. The per-message
      // `agentId` field above is the primary source of truth;
      // this is the fallback for the items derivation and for
      // any consumer that reads `conv.metadata.agentId`
      // directly (the status bar, the agent-switch confirm
      // dialog, …).
      if (conv && cli) {
        const md = conv.metadata ?? {};
        if (md.agentId !== cli || md.workspace !== cwd) {
          updateConversation(conv.id, { metadata: { ...md, agentId: cli, workspace: cwd } });
        }
      }
      setStreaming(true);

      try {
        const subscription = streamSubscription.current;
        if (!subscription) throw new Error("聊天事件通道尚未就绪");
        await subscription;
        if (turn.stopRequested) {
          updateLastMessage({ content: "生成已停止。" });
          releaseTurn(turn);
          return;
        }

        // Per-CLI mode + reasoning live in useComposerPrefsStore; the
        // Rust side (commands/ai.rs::stream_ai) reads them and forwards
        // to the matching adapter's build_stream_command, which is
        // what actually appends --permission-mode / --sandbox / --effort /
        // -c model_reasoning_effort= etc. We send null when the CLI
        // doesn't expose a spec so the adapter can fall back to its
        // own default.
        //
        // `projectPath` is the workspace the user picked from the
        // folder dialog (or restored from localStorage on mount).
        // The Rust side (commands/ai.rs::send_chat_message) uses
        // it two ways:
        //   1. real `Command::current_dir` on the spawned CLI, so
        //      any tools the CLI invokes (`Read` / `Edit` / `Bash`)
        //      actually operate on the project the user sees in
        //      the status bar;
        //   2. a `[cwd: ...]` line prepended to the prompt, as a
        //      redundant, model-visible hint.
        // Sending `null` here used to mean "let Claude run in
        // Tauri's launch CWD" — which is almost never what the
        // user wants and silently disabled Claude's ability to
        // touch the project they just opened. Always forward the
        // hook's `cwd` state, even if it is `undefined` (the Rust
        // side treats that as "no override, inherit parent CWD").
        // `openclawSession` is null for every non-OpenClaw
        // CLI; the Rust side ignores the field unless
        // `cli === "openclaw"`. The composer-side store
        // returns `null` when the user has not picked a
        // session yet, which the adapter translates into
        // "no flag emitted" — the CLI's own missing-
        // session error then surfaces through
        // friendlySendError.
        // `model` is read from `useModelStore.currentModelByCli`
        // (with per-CLI default fallback in
        // `effectiveModelForCli`). Empty string becomes `null`
        // on the wire so the Rust `StreamOptions::model` stays
        // `None` for CLIs that do not have a picker
        // (hermes / openclaw) — the adapters ignore the field
        // in that case, so passing `null` is harmless.

        // mode / reasoning / model are all read from the
        // composer prefs + model stores at send time. We pull
        // the maps once via `getState()` and hand them to the
        // resolvers so the data flow stays explicit (no
        // hidden `getState()` call inside the helper). The
        // store update happened at click time and the maps
        // are now in sync with the user's most recent pick.
        const composerState = useComposerPrefsStore.getState();
        // Read the selected provider's env vars (api_key, api_base)
        // from the model store. The provider preset system in
        // providerPresets.ts bundles env vars per provider (e.g.
        // DeepSeek's ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN);
        // we forward them as `env` so the spawned CLI connects to
        // the right endpoint. Empty when no provider is selected.
        const providerId = useModelStore.getState().currentProviderId;
        const provider = providerId
          ? useModelStore.getState().providers[providerId]
          : null;
        const env: Record<string, string> = {};
        if (provider) {
          if (provider.api_base) {
            // Map provider.api_base to the matching CLI env var.
            // Claude uses ANTHROPIC_BASE_URL, Codex uses
            // OPENAI_BASE_URL, Gemini uses GEMINI_BASE_URL.
            // The `cli` string tells us which one to set.
            if (cli === "claude" || cli === "claude-code") {
              env["ANTHROPIC_BASE_URL"] = provider.api_base;
            } else if (cli === "codex") {
              env["OPENAI_BASE_URL"] = provider.api_base;
            } else if (cli === "gemini") {
              env["GEMINI_BASE_URL"] = provider.api_base;
            }
          }
          if (provider.api_key) {
            if (cli === "claude" || cli === "claude-code") {
              env["ANTHROPIC_AUTH_TOKEN"] = provider.api_key;
            } else if (cli === "codex") {
              env["OPENAI_API_KEY"] = provider.api_key;
            } else if (cli === "gemini") {
              env["GEMINI_API_KEY"] = provider.api_key;
            }
          }
        }
        await invoke("send_chat_message", {
          cli,
          message: text,
          conversationId: conv.id,
          turnId: turn.id,
          projectPath: cwd ?? null,
          mode: resolveModeId(cli as AppId, composerState.modeByCli),
          reasoning: modelSupportsReasoning(cli as AppId, modelId)
            ? resolveReasoningId(cli as AppId, composerState.reasoningByCli)
            : null,
          model: modelId && modelId.length > 0 ? modelId : null,
          env: Object.keys(env).length > 0 ? env : null,
          openclawSession: cli === "openclaw" ? resolveOpenclawSession() : null,
        });
        turn.settled = true;
        if (turn.finished) releaseTurn(turn);
      } catch (error) {
        if (activeTurn.current !== turn) return;
        if (turn.stopRequested) {
          const current = getCurrentConversation();
          const lastMessage = current?.messages[current.messages.length - 1];
          if (current?.id === turn.conversationId && lastMessage?.role === "assistant" && !lastMessage.content) {
            updateLastMessage({ content: "生成已停止。" });
          }
          releaseTurn(turn);
          return;
        }
        // The old behaviour folded the error string into the
        // assistant message with `appendContent`, which then
        // mixed it into the chat transcript where users would
        // scroll past it. T7 splits the surface: a transient
        // toast (top-right, auto-dismisses) for the immediate
        // signal, and a red notice banner inside the
        // transcript (T6's addNotice) so the failure stays
        // attached to the conversation when the toast fades.
        // Map the raw Rust error to a user-friendly message.
        // The Rust side returns either a raw OS error ("no
        // such file or directory") or a wrapped
        // `AI CLI exited with N` shape. Strip the wrapper
        // and show only the actionable part so the user
        // sees "<cli> 不可用 — ..." instead of a binary
        // exit code.
        const rawMessage =
          error instanceof Error ? error.message : String(error);
        // Two views of the same error: a short toast the user
        // can dismiss, and a fuller notice + assistant bubble
        // that carries Claude's actual stderr (auth / model /
        // network diagnostics) so the user can act on it.
        const friendlyMessage = friendlySendError(rawMessage, cli);
        // The toast caps at ~120 chars to stay readable; we
        // take the first line of the friendly message which
        // strips the embedded stderr tail when the message
        // is multi-line. The full detail stays in the notice
        // and the assistant bubble.
        const firstLine = friendlyMessage.split("\n")[0] ?? friendlyMessage;
        console.error("send_chat_message failed:", error, "raw=", rawMessage);
        useToastStore.getState().addToast({
          type: "error",
          message: `发送消息失败: ${firstLine}`,
          duration: 5000,
        });
        addNotice("error", `发送消息失败: ${friendlyMessage}`);
        // Write the failure into the assistant message itself so
        // it stays visible in the transcript even after the toast
        // fades. The earlier pre-flight check used
        // `useMessageStore.appendContent`, which writes to a
        // different array than the transcript reads — the user
        // would see an empty assistant bubble with the failure
        // only on a transient toast. `updateLastMessage` targets
        // `useConversationStore`, which is what the transcript
        // actually renders.
        const cur = getCurrentConversation();
        if (cur?.id === turn.conversationId && cur.messages.length > 0) {
          const last = cur.messages[cur.messages.length - 1];
          if (last.role === "assistant") {
            updateLastMessage({
              content: `⚠️ 发送失败: ${friendlyMessage}\n\n请检查 CLI 是否已安装并登录,或在 “AI 助手” 面板切换可用的引擎。`,
            });
          }
        }
        releaseTurn(turn);
      }
    },
    [
      getCurrentConversation,
      createConversation,
      addMessageToCurrent,
      setStreaming,
      releaseTurn,
      resetCurrentStream,
      updateLastMessage,
      updateConversation,
      addNotice,
      cwd,
    ],
  );

  const cancel = useCallback(() => {
    const turn = activeTurn.current;
    if (!turn || turn.stopRequested || turn.finished) return;
    turn.stopRequested = true;
    setStopping(true);
    if (turn.started) stopNativeTurn(turn);
  }, [stopNativeTurn]);

  const approve = useCallback(async (id: string, allow: boolean) => {
    if (allow) {
      await invoke("approve_permission", { id, remember: false });
    } else {
      await invoke("deny_permission", { id });
    }
  }, []);

  const switchAgent = useCallback((id: string) => {
    if (activeTurn.current || useMessageStore.getState().isStreaming) return false;
    if (id === useModelStore.getState().currentApp) return true;
    resetCurrentStream();
    // A null selection is an empty draft. send() creates the bound record lazily.
    useConversationStore.setState({ currentConversationId: null });
    setCurrentApp(id);
    return true;
  }, [resetCurrentStream, setCurrentApp]);

  const newSession = useCallback(() => {
    if (activeTurn.current) return;
    resetCurrentStream();
    createConversation();
  }, [createConversation, resetCurrentStream]);

  const listSessions = useCallback(async () => {
    return conversations.map((c) => ({
      id: c.id,
      path: c.id,
      title: c.name || "未命名对话",
      preview: c.messages[0]?.content?.slice(0, 50),
      updatedAt: c.updatedAt || Date.now(),
      messageCount: c.messages.length,
      agentId: c.metadata?.agentId ?? "claude",
    }));
  }, [conversations]);

  const resumeSession = useCallback((path: string) => {
    if (activeTurn.current) return;
    resetCurrentStream();
    selectConversation(path);
  }, [resetCurrentStream, selectConversation]);

  const deleteSessionFn = useCallback(
    (path: string) => {
    deleteConversation(path);
    },
    [deleteConversation],
  );

  const renameSessionFn = useCallback(
    (path: string, title: string): boolean => {
      // The HistoryDrawer calls this with `editTitle.trim()` (see
      // src/components/layout/HistoryDrawer.tsx:104,111), so we
      // also re-trim defensively in case a future caller forgets.
      // An empty / whitespace-only title would otherwise produce
      // a blank header in the transcript, which the user
      // experience team has flagged as "worse than no rename".
      const trimmed = title.trim();
      if (trimmed.length === 0) return false;
      if (!conversations.some((c) => c.id === path)) return false;
      updateConversation(path, { name: trimmed });
      return true;
    },
    [conversations, updateConversation],
  );

  const selectWorkspace = useCallback((path: string | undefined) => {
    setCwd(path);
    writePersistedCwd(path);
  }, []);

  const pickWorkspace = useCallback(async (): Promise<string | null> => {
    // The registered cc-switch directory command pops the native
    // folder picker via tauri-plugin-dialog and returns
    // `Option<String>`. `None` means the user cancelled the dialog
    // (or no workspace is selectable on this platform), and we
    // treat that as a no-op — no toast, no error, just leave the
    // previous cwd in place. `Some(path)` updates both the React
    // state (so StatusBar / TopBar re-render immediately) and
    // localStorage (so the choice survives an app restart).
    try {
      const picked = await invoke<string | null>("cc_switch_pick_directory", {
        defaultPath: cwd ?? null,
      });
      if (typeof picked === "string" && picked.length > 0) {
        selectWorkspace(picked);
        return picked;
      }
      return null;
    } catch (err) {
      // The plugin only throws on hard failures (e.g. IPC broken);
      // surface to the console so the developer sees it in the dev
      // tools but keep the UI calm. The error toast pipeline is
      // owned by T7; we don't duplicate that here.
      console.error("pickWorkspace failed:", err);
      return null;
    }
  }, [cwd, selectWorkspace]);

  const setModelFn = useCallback(
    (id: string): boolean => {
      // The StatusBar's model menu (see ReasonixStatusBar.tsx)
      // shows two kinds of ids mixed together:
      //   1. Provider ids ("anthropic", "deepseek", …) — these
      //      map to entries in `useModelStore.providers` and
      //      should drive `switchProvider` (i.e. swap the
      //      base-URL / model for the underlying CLI).
      //   2. CLI / app ids ("claude", "codex", "gemini", …) —
      //      these map to a TopBar tab and drive
      //      `setCurrentApp` (i.e. switch which CLI the next
      //      `send_chat_message` actually spawns).
      // The previous implementation only logged the click; the
      // 0.x demo never reached the store. We now route to the
      // correct setter depending on which bucket the id falls
      // into, and return a boolean so a caller (e.g. an
      // upcoming settings panel) can detect a typo.
      const trimmed = id.trim();
      if (!trimmed) return false;
      if (providers[trimmed]) {
        switchProvider(trimmed);
        return true;
      }
      // Last-resort: treat the id as an app id (matches the
      // TopBar tab set in ReasonixApp). This keeps the menu
      // functional even before providers have been populated
      // (T10 wires that up via presets import).
      return switchAgent(trimmed);
    },
    [providers, switchProvider, switchAgent],
  );

  const setPlanFn = useCallback(
    (enabled: boolean) => {
      const cli = useModelStore.getState().currentApp as AppId;
      const modeSpec = getModeSpec(cli);
      if (!modeSpec) return;
      const mode = enabled
        ? modeSpec.options.some((option) => option.id === "plan")
          ? "plan"
          : modeSpec.defaultId
        : modeSpec.defaultId;
      useComposerPrefsStore.getState().setMode(cli, mode);
    },
    [],
  );

  const answerQuestion = useCallback(
    (_id: string, _choices: string[]) => {},
    [],
  );

  const refreshMeta = useCallback(async () => {}, []);

  const rewind = useCallback((_turn: number, _scope?: string) => {}, []);

  return {
    state,
    send,
    cancel,
    approve,
    answerQuestion,
    setPlan: setPlanFn,
    newSession,
    switchAgent,
    listSessions,
    resumeSession,
    deleteSession: deleteSessionFn,
    renameSession: renameSessionFn,
    refreshMeta,
    pickWorkspace,
    selectWorkspace,
    rewind,
    setModel: setModelFn,
  };
}
