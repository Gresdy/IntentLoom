import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useCallback, useState, useEffect, useMemo, useRef, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import {
  SquarePen, History, Settings, Command, Moon, Sun, Bot, PanelLeftClose, PanelLeftOpen,
  FolderOpen, Zap, ShieldAlert,
  Activity, MessageCircle, RefreshCw, Loader2,
  LayoutGrid,
  BookOpen, Brain, BriefcaseBusiness,
} from "lucide-react";
import { AGENT_TAB_ICON } from "@/components/Topbar/AgentTabIcon";
import { useReasonixController } from "./lib/reasonixAdapter";
import { seedTestDemo, clearTestDemo } from "./lib/testDemo";
import { ConversationTrace } from "./components/Chat/ConversationTrace";
import { Transcript } from "./components/Chat/ReasonixTranscript";
import { ConversationArtifactProvider } from "./chat/conversationArtifact";
import { AgentWelcome } from "./components/Chat/AgentWelcome";
import { Composer, type ChatDraft } from "./components/Chat/ReasonixComposer";
import type { SlashCommand } from "./components/Chat/SlashCommandMenu";
import { TopUsage } from "./components/Chat/TopUsage";
import { StatusBar } from "./components/layout/ReasonixStatusBar";
import { useAgentReadinessCheck } from "./hooks/useAgentReadinessCheck";
import { useToastStore } from "./lib/useToast";
import { SettingsDrawer, isSettingsTab, type SettingsTab } from "./components/layout/SettingsDrawer";
import { HistoryDrawer } from "./components/layout/HistoryDrawer";
import { CommandPalette, useCommandPalette } from "./components/common/CommandPalette";
import { ToastContainer } from "./components/common/ToastContainer";
import { LoomPanel } from "./components/Loom/LoomPanel";
import { Onboarding } from "./components/Onboarding";
import { Resizer } from "./components/Resizer";
import { useThemeStore } from "./stores/useThemeStore";
import { useModelStore } from "./stores/useModelStore";
import { safeStorageGet, safeStorageSet } from "./lib/safeLocalStorage";
import { seedProvidersFromPresets } from "./config/providerPresets";
import type { AppId } from "./shared/types";
import { useConversationStore, selectCurrentConversationId } from "./stores/conversationStore";
import { useAutoTitle } from "./hooks/useAutoTitle";
import {
  buildConversationExportText,
  getDefaultExportFileName,
  DEFAULT_EXPORT_LABELS_ZH,
} from "./chat/conversationExport";
import { getLastAssistantText } from "./chat/getLastAssistantText";
import { getConversationInputHistory } from "./chat/messageHistory";
import { useAgentStore, refreshAgentList } from "./lib/useAgents";
import { getModeSpec, getReasoningSpec } from "./lib/cliCapabilities";
import { modelsForCli } from "./config/cliPresets";
import {
  useComposerPrefsStore,
  resolveModeId,
  resolveReasoningId,
} from "./stores/useComposerPrefsStore";

import { ProjectsPanel } from "./components/LeftPanel/ProjectsPanel";
import { useProjectStore } from "./stores/useProjectStore";
import { PersonalWorkbench } from "./components/LeftPanel/PersonalWorkbench";
import { PresalesWorkbench } from "./components/LeftPanel/PresalesWorkbench";
import { MemoryPanel } from "./components/LeftPanel/MemoryPanel";
import { KnowledgeBasePanel } from "./components/LeftPanel/KnowledgeBasePanel";
import { PanelLoader } from "./components/common/PanelLoader";

interface NavItem {
  key: NavKey;
  icon: React.ReactNode;
  badge?: number;
}

// 侧栏精简后,只剩 3 个一级入口(聊天 / 自动化 / 项目管理),不再
// 分组。其余 10+ 个面板(agents / sessions / skills / expert / prompts /
// mcp / model / usage / logs / search / shortcuts / about)全部并入
// Settings 里的左侧 nav,对应内容在 SettingsDrawer 里渲染。
const NAV_ITEMS: NavItem[] = [
  { key: "chat",       icon: <MessageCircle size={18} /> },
  { key: "automation", icon: <Zap size={18} /> },
  { key: "projects",   icon: <FolderOpen size={18} /> },
  { key: "knowledge",  icon: <BookOpen size={18} /> },
  { key: "memory", icon: <Brain size={18} /> },
  { key: "presales", icon: <BriefcaseBusiness size={18} /> },
];

// 仅用于键盘快捷键 Ctrl+1..3 跳转的扁平顺序。
const FLAT_NAV_ITEMS: NavItem[] = NAV_ITEMS;

// Agent tabs config
// disabled: tab stays in the DOM but cannot be activated. Today the
// list has no disabled entries; every CLI is gated at runtime by
// `isUnavailable` (Phase 1.5), which the adapter registry reports
// Phase 1.5 will additionally gate this on adapter availability
// (i.e. `which` returned None).
const ALL_AGENTS: { id: AppId; label: string; shortLabel: string; disabled?: boolean }[] = [
  { id: "claude", label: "Claude Code", shortLabel: "Claude" },
  { id: "codex", label: "Codex", shortLabel: "Codex" },
  { id: "gemini", label: "Gemini CLI", shortLabel: "Gemini" },
  { id: "opencode", label: "OpenCode", shortLabel: "OpenCode" },
  { id: "openclaw", label: "OpenClaw", shortLabel: "OpenClaw" },
  { id: "hermes", label: "Hermes", shortLabel: "Hermes" },
];

// (Per-agent icon lookup now lives in
// @/components/Topbar/AgentTabIcon — swap any of those SVGs out for
// the upstream brand mark without touching this file.)

function isNavKey(value: string | null): value is NavKey {
  if (!value) return false;
  // 只接受侧栏 3 个一级入口和 settings 这 4 个 key。
  // 其余所有面板(agents / sessions / skills / expert / prompts / mcp /
  // search)都通过 ?view=settings&tab=... 走 Settings 弹框,不再有
  // 独立的 panel 路由。
  return (
    value === "chat" ||
    value === "automation" ||
    value === "projects" ||
    value === "knowledge" ||
    value === "memory" ||
    value === "personal" ||
    value === "presales" ||
    value === "settings"
  );
}

const MEMORY_VIEW_KEY = "intentloom.memoryView";

export const ReasonixApp: React.FC = () => {
  const { t } = useWorkspaceTranslation();
  const {
    state, send, cancel, approve,
    newSession, resumeSession, deleteSession, renameSession, pickWorkspace,
    setModel, selectWorkspace, switchAgent,
  } = useReasonixController();

  // Per-CLI mode + reasoning selection lives in its own store so it
  // The maps themselves MUST be subscribed here, otherwise the
  // composer would only re-render when an unrelated store (the
  // model picker, the agent list, ...) fires a render. With
  // these subscriptions, picking a mode or reasoning value
  // updates the composer in the same tick — the user sees
  // immediate feedback. Each map is keyed by `AppId` so
  // switching CLIs restores the right value rather than
  // stomping it.
  const modeByCli = useComposerPrefsStore((s) => s.modeByCli);
  const reasoningByCli = useComposerPrefsStore((s) => s.reasoningByCli);
  const setModeForCli = useComposerPrefsStore(
    (s: ReturnType<typeof useComposerPrefsStore.getState>) => s.setMode,
  );
  const setReasoningForCli = useComposerPrefsStore(
    (s: ReturnType<typeof useComposerPrefsStore.getState>) => s.setReasoning,
  );

  const [historyOpen, setHistoryOpen] = useState(false);
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  // Loom panel width lives in localStorage so the column stays at
  // the user's preferred size across reloads. 320 px matches the
  // default baked into globals.css; the [240, 520] range keeps the
  // chat area usable on laptop screens.
  const [loomPanelWidth, setLoomPanelWidth] = useState<number>(() => {
    // `safeStorageGet` swallows the SecurityError / disabled-storage
    // failure modes so this lazy initializer never throws and
    // crashes the app at mount time.
    const raw = safeStorageGet("intentloom.loomWidth");
    const n = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(n) && n >= 240 && n <= 520 ? n : 320;
  });
  useEffect(() => {
    // Best-effort persist: failure (quota / disabled storage) is
    // non-fatal; the next mount will just fall back to 320.
    safeStorageSet("intentloom.loomWidth", String(loomPanelWidth));
  }, [loomPanelWidth]);

  // T10: seed `useModelStore.providers` from the bundled
  // `claudeProviderPresets` once on mount. This makes the
  // StatusBar model menu (T3) render real entries instead of
  // the empty fallback. `registerProvider` is idempotent so
  // the dev-mode StrictMode double-effect is harmless.
  useEffect(() => {
    seedProvidersFromPresets(useModelStore.getState().registerProvider);
  }, []);
  // === Dev/test injection: ?demo=1 in the URL auto-injects the
  // synthetic demo conversation on mount, so screenshots /
  // Playwright runs can verify message rendering without going
  // through the real CLI streaming path.
  //
  // Safety rails (v2):
  //  - We never overwrite a real conversation silently. If the
  //    active transcript already has items, we refuse the inject
  //    and surface a toast so the user understands why nothing
  //    happened. Pass `?demo=1&force=1` to bypass (Playwright only).
  //  - We always toast either way so the behaviour is observable.
  //  - We mirror the latest items-length into a ref so the
    //    once-on-mount effect below can read it without re-running
    //    on every controller update.
  const itemsLenRef = useRef(0);
  itemsLenRef.current = state.items.length;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") !== "1") return;
    const forced = new URLSearchParams(window.location.search).get("force") === "1";
    const hasRealConversation = itemsLenRef.current > 0;
    if (hasRealConversation && !forced) {
      addToast({
        type: "warning",
        message: "当前已有真实对话,示例对话已跳过。要强制覆盖请用 ?demo=1&force=1。",
        duration: 6000,
      });
      return;
    }
    try {
      clearTestDemo();
      seedTestDemo();
      addToast({
        type: "info",
        message: forced ? "已强制注入示例对话" : "已注入示例对话",
        duration: 3500,
      });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("[demo inject]", e);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // URL is the source of truth for navigation state: deep links,
  // browser back/forward, and reload all stay in sync.
  const [searchParams, setSearchParams] = useSearchParams();
  const panelParam = searchParams.get("panel");
  const [conversationView, setConversationView] = useState<"chat" | "trace">("chat");
  const activeNav: NavKey = isNavKey(panelParam) ? panelParam : "chat";
  // 「知识库」走 SettingsDrawer 的 knowledge tab，不开右侧 slide-in。
  // `isMainView` — the main area is showing a non-chat panel
  // (automation / projects) instead of the chat transcript.
  // Replaces the old `rightPanelOpen` flag: previously
  // automation / projects popped a slide-in drawer on the
  // right; they now render in `.main` directly, so the
  // active-nav state itself is the "panel is open" signal.
  const isMainView = activeNav !== "chat";
  // Sidebar expands on hover and stays expanded for the active item. A
  // user-driven pin (Ctrl+B / Ctrl+/) keeps it open regardless of
  // hover or active state — the three sources OR together so any one
  // is enough to show the expanded form.
  const [isSidebarHovered, setIsSidebarHovered] = useState(false);
  const [isSidebarPinned, setIsSidebarPinned] = useState(false);
  const isSidebarExpanded =
    isSidebarHovered || isSidebarPinned || isMainView;
  const settingsOpen = searchParams.get("view") === "settings";
  // 设置弹框默认落点 tab。?view=settings&tab=agents 这样的 URL 会
  // 同步在 SettingsDrawer 里高亮对应 tab,这样顶栏设置按钮、命令面板、
  // 命令面板、未来的 deep-link 都能精确定位。
  const settingsTabParam = searchParams.get("tab");
  const initialSettingsTab: SettingsTab | undefined =
    settingsOpen && isSettingsTab(settingsTabParam)
      ? settingsTabParam
      : undefined;
  const { mode: themeMode, setMode: setThemeMode } = useThemeStore();
  const {
    currentApp,
    setCurrentApp,
    currentModelByCli,
    setCurrentModel,
  } = useModelStore();
  const currentConversationId = useConversationStore(selectCurrentConversationId);
  const promptRef = useRef<{ insert: (text: string) => void }>(null);
  const drafts = useRef(new Map<string, ChatDraft>());
  const draftKey = currentConversationId ?? `draft:${currentApp}`;
  const saveDraft = useCallback((draft: ChatDraft) => {
    if (draft.text || draft.files.length) drafts.current.set(draftKey, draft);
    else drafts.current.delete(draftKey);
  }, [draftKey]);
  // T6 chat parity — auto-title the active conversation from its
  //  first user message. The hook is a no-op once the user has
  //  renamed the conversation or a previous auto-title run has
  //  set a non-placeholder name. See useAutoTitle for the
  //  placeholder-detection rule.
  useAutoTitle(currentConversationId);
  // T10 chat parity — derive the ↑/↓ history stack from the
  // active conversation. Recomputed whenever the user
  // switches conversations or sends a new prompt (the
  // currentConversationId selector picks up both). The
  // helper dedupes by exact content and filters to text /
  // right-positioned messages of the current conversation.
  const promptHistory = useMemo(
    () => {
      const conv = useConversationStore.getState().getCurrentConversation();
      if (!conv) return [];
      return getConversationInputHistory(conv.messages, conv.id);
    },
    [currentConversationId, state.items.length],
  );
  // Phase 1.5: the adapter registry is loaded once on mount so the
  // TopBar can gate CLIs whose binary is missing on disk.
  const agentRegistry = useAgentStore((s) => s.agents);
  const lastLoadedAt = useAgentStore((s) => s.lastLoadedAt);

  useEffect(() => {
    refreshAgentList();
  }, []);

  // `isUnavailable` is `true` for CLIs the backend reported as missing.
  // Every peer adapter (Claude / Codex / Gemini / OpenCode / OpenClaw /
  // Hermes) consults the live registry — there is no longer a special
  // case for any agent in this list.
  const isUnavailable = useCallback(
    (id: AppId): boolean => {
      if (lastLoadedAt === null) return false; // still loading
      const found = agentRegistry.find((a) => a.id === id);
      return found ? !found.available : true;
    },
    [agentRegistry, lastLoadedAt]
  );

  // On-demand health probe for the currently-active agent —
  // references AionUi's `useAgentReadinessCheck`. We only mount
  // the hook for the active tab so the cost is bounded (a
  // single version round-trip + at most one alternative scan
  // when the user explicitly clicks "重新检测"), not one
  // probe per registered CLI.
  //
  // The toast handler surfaces probe failures as a transient
  // "Claude 不可用：<error>" banner and, when an alternative
  // is found, the toast includes a "切换到 <bestAgent>" CTA
  // that the user can click to auto-switch tabs. This is the
  // one place where the alternative scan's value shows up in
  // the user-visible flow — without it the failure toast
  // would just be a passive error.
  const addToast = useToastStore((s) => s.addToast);
  const readiness = useAgentReadinessCheck({
    id: currentApp,
    onAgentReady: (alt) => {
      addToast({
        type: "info",
        message: `检测到可用替代：${alt.display_name}（延迟 ${alt.health.latencyMs}ms）`,
        duration: 6000,
      });
    },
  });
  // Mirror the last probe error into a toast when it changes
  // (so the user sees the failure without having to open the
  // agents panel). We compare by `error` + `currentAgent` to
  // avoid re-toasting on every re-render.
  const lastToastedErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (readiness.isChecking) return;
    if (!readiness.error) {
      lastToastedErrorRef.current = null;
      return;
    }
    const key = `${readiness.currentAgent}::${readiness.error}`;
    if (lastToastedErrorRef.current === key) return;
    lastToastedErrorRef.current = key;
    addToast({
      type: "error",
      message: `${readiness.currentAgent} 健康检查失败：${readiness.error}`,
      duration: 6000,
    });
  }, [
    readiness.isChecking,
    readiness.error,
    readiness.currentAgent,
    addToast,
  ]);

  // Navigation: chat = close panel, others = open panel, settings = open drawer.
  // Each call writes the URL, so deep links and back/forward stay correct.
  const handleNavClick = useCallback(
    (key: NavKey) => {
      if (key === "automation") {
        addToast({ type: "info", message: t("nav.automationUnavailable") });
        return;
      }
      const next = new URLSearchParams(searchParams);
      if (key !== "settings") {
        next.delete("projectView");
        next.delete("localSession");
        next.delete("memoryView");
        next.delete("view");
        next.delete("tab");
        next.delete("skillInstallTab");
      }
      if (key === "chat") {
        next.delete("panel");
      } else if (key === "settings") {
        next.set("view", "settings");
      } else if (key === "memory") {
        next.set("panel", "memory");
        if (safeStorageGet(MEMORY_VIEW_KEY) === "sources") next.set("memoryView", "sources");
      } else if (key === "knowledge") {
        // 知识库是侧栏一级入口 —— 跟自动化 / 项目管理一样直接走
        // `?panel=knowledge`，在主页面渲染 KnowledgeBasePanel。
        // Settings 抽屉里仍然有 knowledge tab（更深的管理），但
        // 不再是侧栏点击的必经路径。
        next.set("panel", "knowledge");
        next.delete("view");
      } else {
        next.set("panel", key);
        next.delete("view");
      }
      setSearchParams(next, { replace: false });
    },
    [addToast, searchParams, setSearchParams, t],
  );

  // Switch agent
  const handleAgentSwitch = useCallback((appId: AppId) => {
    if (appId === currentApp) return;
    // A disabled tab (none today) gets a soft "not yet" toast. Unmet
    // availability is reported separately via `isUnavailable` below.
    const meta = ALL_AGENTS.find((a) => a.id === appId);
    if (meta?.disabled) {
      addToast({ type: "info", message: `${meta.label} 暂未上线。`, duration: 4000 });
      return;
    }
    // Phase 1.5: if the backend reported the CLI is not installed,
    // surface a clear "which" failure message instead of letting
    // the user click through and get a generic spawn error.
    if (isUnavailable(appId)) {
      addToast({
        type: "warning",
        message: `${meta?.label ?? appId} 未在 $PATH 中找到。请安装后刷新。`,
        duration: 5000,
      });
      return;
    }
    if (!switchAgent(appId)) {
      addToast({ type: "info", message: "请等待当前回复结束或先停止生成。" });
      return;
    }
    setConversationView("chat");
  }, [currentApp, switchAgent, isUnavailable, addToast]);

  // === T4 chat parity: user-edit + assistant-regenerate ===
  // Both flows end with `send(text)`, which appends a fresh user +
  // assistant message pair and kicks off a live stream. Before we
  // re-send we shape the conversation so the new assistant turn
  // starts from the prompt the user actually wants.
  //
  // - Edit user message: keep the (now-edited) user message, drop
  //   the assistant reply + any tool calls that came after.
  // - Regenerate assistant: find the user prompt that produced the
  //   assistant, drop the assistant + everything after, re-send the
  //   same prompt to get a fresh assistant turn.
  //
  // Both are no-ops when a stream is already running (the composer
  // and AssistantMessageRow already gate the UI, but we belt-and-
  // brace here so a stale click cannot race the live stream).
  const handleEditUserMessage = useCallback(
    (messageId: string, newText: string) => {
      if (state.running) return;
      const trimmed = newText.trim();
      if (!trimmed) return;
      const store = useConversationStore.getState();
      const removed = store.truncateAfterMessageId(messageId);
      store.editMessageById(messageId, { content: trimmed });
      if (removed > 0) {
        addToast({ type: "info", message: `已删除 ${removed} 条后续消息，重新发送中…` });
      }
      void send(trimmed);
    },
    [state.running, send, addToast],
  );

  const handleRegenerateAssistant = useCallback(
    (assistantMessageId: string) => {
      if (state.running) return;
      // Walk the conversation store to find the most recent user
      // message that came BEFORE this assistant message. We use
      // the persisted conversation (not the live `state.items`)
      // because tool cards, phases, etc. are not user/assistant
      // messages and we want the original prompt, not the rendered
      // transcript.
      const messages =
        useConversationStore.getState().getCurrentConversation()?.messages ?? [];
      const assistantIdx = messages.findIndex((m) => m.id === assistantMessageId);
      if (assistantIdx === -1) return;
      let userMsg: typeof messages[number] | undefined;
      for (let i = assistantIdx - 1; i >= 0; i--) {
        if (messages[i].role === "user") {
          userMsg = messages[i];
          break;
        }
      }
      if (!userMsg || typeof userMsg.content !== "string" || !userMsg.content.trim()) {
        addToast({ type: "error", message: "找不到该回答对应的用户消息，无法重新生成。" });
        return;
      }
      // Drop the assistant + everything after, then re-send the
      // original user prompt. We do NOT need to truncate up to the
      // user message (the user message is already the boundary);
      // we only need to drop the assistant onward.
      const removed = useConversationStore.getState().truncateFromMessageId(assistantMessageId);
      if (removed > 0) {
        addToast({ type: "info", message: `已删除 ${removed} 条后续消息，重新生成中…` });
      }
      void send(userMsg.content);
    },
    [state.running, send, addToast],
  );

  // Global shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === "k") {
        e.preventDefault();
        setCmdPaletteOpen(true);
      } else if (mod && e.key === "n") {
        e.preventDefault();
        newSession();
      } else if (mod && e.key === "b") {
        e.preventDefault();
        setIsSidebarPinned((v) => !v);
      } else if (mod && e.key === "/") {
        // Alias for Ctrl+B — common in editors (e.g. VSCode's sidebar
        // toggle) so muscle memory carries over. Keep both bindings.
        e.preventDefault();
        setIsSidebarPinned((v) => !v);
      } else if (mod && e.shiftKey && e.key === "T") {
        e.preventDefault();
        setThemeMode(themeMode === "dark" ? "light" : "dark");
      } else if (mod && e.shiftKey && e.key === "L") {
        // Ctrl+Shift+L 直接打开统一的设置弹框(以前这里是 ToolsModal
        // 的快捷入口,现在 ToolsModal 已经移除,统一走 Settings)。
        e.preventDefault();
        const nextL = new URLSearchParams(searchParams);
        if (settingsOpen) {
          nextL.delete("view");
          nextL.delete("tab");
          nextL.delete("skillInstallTab");
        } else {
          nextL.set("view", "settings");
        }
        setSearchParams(nextL, { replace: true });
      } else if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        // Ctrl+1..9 jumps to the n-th nav item in display order. Only
        // fires when the index exists; users pressing Ctrl+5 when
        // there are only 4 items get a no-op.
        const idx = Number(e.key) - 1;
        const target = FLAT_NAV_ITEMS[idx];
        if (target) {
          e.preventDefault();
          handleNavClick(target.key);
        }
      } else if (e.key === "Escape") {
        if (document.querySelector("[data-provider-fullscreen]")) return;
        if (cmdPaletteOpen) {
          setCmdPaletteOpen(false);
        } else if (settingsOpen) {
          const next = new URLSearchParams(searchParams);
          next.delete("view");
          next.delete("tab");
          next.delete("skillInstallTab");
          setSearchParams(next, { replace: true });
        } else if (historyOpen) {
          setHistoryOpen(false);
        } else if (isMainView) {
          const next = new URLSearchParams(searchParams);
          next.delete("panel");
          setSearchParams(next, { replace: true });
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [newSession, setThemeMode, themeMode, cmdPaletteOpen, isMainView, historyOpen, settingsOpen, searchParams, setSearchParams]);
  // Command palette commands
  const commands = useCommandPalette({
    onNewChat: () => { newSession(); setCmdPaletteOpen(false); },
    onOpenFolder: async () => { await pickWorkspace?.(); setCmdPaletteOpen(false); },
    onSettings: () => {
  const next = new URLSearchParams(searchParams);
  next.set("view", "settings");
  setSearchParams(next, { replace: true });
  setCmdPaletteOpen(false);
},
    onToggleTheme: () => { setThemeMode(themeMode === "dark" ? "light" : "dark"); },
  });

  function openConversation(id: string) {
    const conversation = useConversationStore.getState().conversations.find((item) => item.id === id);
    if (!conversation || (state.running && currentConversationId !== id)) return;
    if (!state.running) {
      const agent = ALL_AGENTS.find(({ id }) => id === (conversation.metadata?.agentId ?? "claude"));
      if (agent) setCurrentApp(agent.id);
      selectWorkspace(conversation.metadata?.workspace);
      resumeSession(id);
    }
    setHistoryOpen(false);
    setConversationView("chat");
    handleNavClick("chat");
  }

  // Right panel content
  const renderRightPanel = () => {
    // 侧栏的 自动化 / 项目管理 / 知识库 三个非聊天一级入口都在
    // 主页面（.main-panel）里直接渲染。聊天关闭 panel，恢复 transcript。
    switch (activeNav) {
      case "presales":
        return <PresalesWorkbench onBack={() => handleNavClick("chat")} />;
      case "automation":
        return (
          <div className="panel-empty">
            <Zap size={20} className="ilo-fg-dim" />
            <div>{t("nav.automation")}</div>
            <div style={{ fontSize: 12, color: "var(--fg-faint)" }}>
              {t("nav.automationUnavailable")}
            </div>
          </div>
        );
      case "projects":
        return (
          <Suspense fallback={<PanelLoader />}>
            <ProjectsPanel
              initialTab={searchParams.get("projectView") === "changes" ? "changes" : "files"}
              canStartChat={!state.running}
              onStartChat={(path) => {
                selectWorkspace(path);
                newSession();
                handleNavClick("chat");
              }}
            />
          </Suspense>
        );
      case "personal":
        return <PersonalWorkbench
          running={state.running}
          activeId={currentConversationId ?? null}
          onResume={openConversation}
          onRead={(id) => {
            const next = new URLSearchParams(searchParams);
            next.set("panel", "memory");
            next.set("localSession", id);
            next.delete("view");
            setSearchParams(next);
          }}
          onProject={(id, tab) => {
            useProjectStore.getState().selectProject(id);
            const next = new URLSearchParams(searchParams);
            next.set("panel", "projects");
            next.set("projectView", tab);
            next.delete("view");
            setSearchParams(next);
          }}
          onNavigate={handleNavClick}
          onSettings={(tab) => {
            const next = new URLSearchParams(searchParams);
            next.set("view", "settings");
            next.set("tab", tab);
            setSearchParams(next);
          }}
        />;
      case "memory": {
        const session = searchParams.get("localSession") ?? undefined;
        const memoryView = session || searchParams.get("memoryView") === "sources" ? "sources" : "brain";
        return <MemoryPanel
          initialSession={session}
          view={memoryView}
          onViewChange={(view) => {
            safeStorageSet(MEMORY_VIEW_KEY, view);
            if (view === memoryView) return;
            const next = new URLSearchParams(searchParams);
            next.set("memoryView", view);
            next.delete("localSession");
            setSearchParams(next);
          }}
        />;
      }
      case "knowledge":
        return (
          <Suspense fallback={<PanelLoader />}>
            <KnowledgeBasePanel />
          </Suspense>
        );
      default:
        return (
          <div style={{ padding: 24, color: "var(--fg-dim)", fontSize: 13 }}>
            选择左侧菜单查看功能
          </div>
        );
    }
  };

  return (
    <div className="app">
      {/* ── Sidebar ── */}
      <nav
        className={`sidebar${isSidebarExpanded ? " sidebar--expanded" : ""}`}
        data-testid="sidebar"
        data-tour="sidebar"
        onMouseEnter={() => setIsSidebarHovered(true)}
        onMouseLeave={() => setIsSidebarHovered(false)}
      >
        <div className="sidebar__header">
          <div className="sidebar__logo">I</div>
          <span className="sidebar__title">IntentLoom</span>
          <button
            className="sidebar__toggle"
            onClick={() => setIsSidebarPinned((v) => !v)}
            title={isSidebarPinned ? "取消固定侧边栏 (Ctrl+B)" : "固定侧边栏 (Ctrl+B)"}
            aria-label={isSidebarPinned ? "取消固定侧边栏" : "固定侧边栏"}
            aria-pressed={isSidebarPinned}
          >
            {isSidebarPinned ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
        </div>

        <div className="sidebar__nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              className={`sidebar__nav-item${activeNav === item.key ? " active" : ""}`}
              onClick={() => handleNavClick(item.key)}
              title={!isSidebarExpanded ? t(`nav.${item.key}`) : undefined}
              aria-current={activeNav === item.key ? "page" : undefined}
            >
              <span className="sidebar__nav-item-icon">{item.icon}</span>
              <span className="sidebar__nav-item-label">{t(`nav.${item.key}`)}</span>
            </button>
          ))}
        </div>

        <div className="sidebar__footer">
          <button type="button" className={`sidebar__nav-item${activeNav === "personal" ? " active" : ""}`} onClick={() => handleNavClick("personal")} title={t("nav.personal")} aria-current={activeNav === "personal" ? "page" : undefined}>
            <span className="sidebar__nav-item-icon"><LayoutGrid size={18} /></span>
            <span className="sidebar__nav-item-label">{t("nav.personal")}</span>
          </button>
          <button
            className="sidebar__nav-item"
            onClick={() => handleNavClick("settings")}
            title={!isSidebarExpanded ? "设置" : undefined}
          >
            <span className="sidebar__nav-item-icon"><Settings size={18} /></span>
            <span className="sidebar__nav-item-label">设置</span>
          </button>
        </div>
      </nav>

      {/* ── Main Area ── */}
      <div className="main-area" data-tour="chat">
        {/* Top Bar */}
        <header className="topbar">
          {/* Agent Tabs */}
          <div className="agent-tabs">
            {ALL_AGENTS.map((agent) => {
              const unavailable = isUnavailable(agent.id);
              const isActive = currentApp === agent.id;
              // A tab is "checking" only when (a) it is the
              // currently-active tab AND (b) the readiness
              // hook has a probe in flight. Tabs for the
              // other agents stay at rest — we only mount
              // the hook for the active agent to keep the
              // probe count bounded.
              const isCheckingThis = isActive && readiness.isChecking;
              // Brand-style SVG if we drew one, otherwise the generic
              // lucide Bot glyph for ids the registry hasn't been
              // customised for yet.
              const Icon = AGENT_TAB_ICON[agent.id] ?? Bot;
              // Compose a richer tooltip. When the readiness
              // hook has surfaced a failure on the active
              // tab, surface the error inline so the user
              // does not have to open the agents panel to
              // see why "click → nothing happens".
              const tooltip = agent.disabled
                ? `${agent.label} (开发中)`
                : unavailable
                ? `${agent.label} (未安装)`
                : isActive && readiness.error
                ? `${agent.label} (${readiness.error})`
                : agent.label;
              return (
                <button
                    key={agent.id}
                    className={
                      `agent-tab${isActive ? " active" : ""}` +
                      (agent.disabled ? " agent-tab--disabled" : "") +
                      (unavailable ? " agent-tab--unavailable" : "") +
                      (isCheckingThis ? " agent-tab--checking" : "")
                    }
                    onClick={() => handleAgentSwitch(agent.id)}
                    title={tooltip}
                    aria-label={tooltip}
                    aria-pressed={isActive}
                    aria-disabled={agent.disabled || unavailable ? "true" : undefined}
                  >
                    <span className="agent-tab__icon">
                      {isCheckingThis ? (
                        <Loader2 size={isActive ? 22 : 20} className="spin ilo-fg-accent" />
                      ) : (
                        <Icon size={isActive ? 22 : 20} />
                      )}
                    </span>
                    <span className="agent-tab__label">{agent.label}</span>
                    {agent.disabled && <span className="agent-tab__badge">开发中</span>}
                    {!agent.disabled && unavailable && (
                      <span className="agent-tab__badge agent-tab__badge--missing">未安装</span>
                    )}
                </button>
              );
            })}
          </div>

          {/* Spacer. The cwd display + picker used to live
           * here as `.topbar__model`; it moved into the
           * composer (next to the model selector) so the
           * user can see and change the working directory
           * at the same place they pick the engine / model. */}
          <div className="topbar__spacer" />

          {/* Right controls */}
          <div className="topbar__right" data-tour="tools">
            {/* 重新检测 — on-demand health probe for the
             * currently-active agent. The icon swaps to a
             * spinner while the probe is in flight so the
             * user has a clear "正在检测…" affordance; the
             * button is disabled while a chat turn is
             * running to avoid re-probing mid-stream. The
             * tooltip surfaces the last probe latency when
             * one is available, mirroring the
             * `check_agent_health` `latencyMs` field. */}
            <button
              className="chip chip--icon"
              onClick={() => {
                // Refresh the registry (which binaries are
                // currently on $PATH / user-local) AND the
                // per-agent health probe (does the active
                // binary actually run?). The topbar badge for
                // each tab keys off the registry, so a stale
                // registry would leave '未安装' on a tab whose
                // binary was just installed. Both calls run in
                // parallel — the click is a no-op for whichever
                // side is already up to date.
                void refreshAgentList();
                void readiness.performFullCheck();
              }}
              disabled={state.running || readiness.isChecking}
              title={
                readiness.isChecking
                  ? "正在检测…"
                  : `重新检测 ${currentApp}` +
                    (readiness.isReady
                      ? readiness.bestAgent
                        ? ` (建议切换到 ${readiness.bestAgent.display_name})`
                        : ""
                      : readiness.error
                      ? ` (上次失败：${readiness.error})`
                      : " (未就绪)")
              }
            >
              {readiness.isChecking ? (
                <Loader2 size={13} className="spin ilo-fg-accent" />
              ) : (
                <RefreshCw size={13} />
              )}
            </button>
            <button className="chip chip--icon" onClick={() => setCmdPaletteOpen(true)} title="命令面板 (Ctrl+K)">
              <Command size={13} />
            </button>
            <button
              className="chip chip--icon"
              onClick={() => handleNavClick("settings")}
              title="设置 (Ctrl+Shift+L)"
            >
              <LayoutGrid size={13} />
            </button>
            <button className="chip chip--icon" onClick={() => setHistoryOpen(true)} disabled={state.running} title="历史记录">
              <History size={13} />
            </button>
            <button className="chip chip--icon" onClick={() => setThemeMode(themeMode === "dark" ? "light" : "dark")} title="切换主题">
              {themeMode === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            </button>
            <button className="chip chip--icon" onClick={newSession} disabled={state.running} title="新建会话">
              <SquarePen size={13} />
            </button>
          </div>
        </header>

        {/* Startup error */}
        {state.meta?.startupErr && (
          <div className="banner banner--error">{state.meta.startupErr}</div>
        )}

        {/* Main Content */}
        <main className={`main${isMainView ? " main--panel" : ""}`}>
          {isMainView ? (
            <div className="main-panel" data-side-panel={activeNav}>
              <header className="main-panel__head">
                <div className="main-panel__title">
                  {activeNav === "automation" && <Zap size={14} className="ilo-fg-accent" />}
                  {activeNav === "projects" && <FolderOpen size={14} className="ilo-fg-accent" />}
                  {activeNav === "knowledge" && <BookOpen size={14} className="ilo-fg-accent" />}
                  {activeNav === "memory" && <Brain size={14} className="ilo-fg-accent" />}
                  {t(`nav.${activeNav}`)}
                </div>
              </header>
              <div className="main-panel__body">
                {renderRightPanel()}
              </div>
            </div>
          ) : (
            <>
              <TopUsage />
              <div className="conversation-switch" role="group" aria-label="会话视图">
                <button type="button" aria-pressed={conversationView === "chat"} onClick={() => setConversationView("chat")}><MessageCircle size={14} /> 对话</button>
                <button type="button" aria-pressed={conversationView === "trace"} onClick={() => setConversationView("trace")}><Activity size={14} /> 轨迹</button>
              </div>
              {conversationView === "trace" ? (
                <ConversationTrace key={currentConversationId ?? "draft"} items={state.items} />
              ) : <ConversationArtifactProvider conversationId={currentConversationId}>
                <Transcript
                  items={state.items}
                  welcome={<AgentWelcome
                    id={currentApp}
                    label={ALL_AGENTS.find(agent => agent.id === currentApp)?.label ?? currentApp}
                    onPrompt={text => promptRef.current?.insert(text)}
                    onPickWorkspace={pickWorkspace}
                    onResume={openConversation}
                  />}
                  onEditUserMessage={handleEditUserMessage}
                  onRegenerateAssistant={handleRegenerateAssistant}
                />
              </ConversationArtifactProvider>}
            </>
          )}
        </main>

        {/* Footer — Composer is chat-only. In a non-chat main
         * view (automation / projects) the user has no draft
         * to send, so the composer would just take up vertical
         * space and invite confusion. Render an empty footer
         * placeholder in that case so the row's flex layout
         * stays the same shape. */}
        {isMainView ? (
          <footer className="footer footer--empty" aria-hidden="true" />
        ) : (
        <footer className="footer">
          <Composer
            key={draftKey}
            promptRef={promptRef}
            initialDraft={drafts.current.get(draftKey)}
            onDraftChange={saveDraft}
            running={state.running}
            stopping={state.stopping}
            cli={currentApp as AppId}
            isAvailable={!isUnavailable(currentApp as AppId)}
            modeSpec={getModeSpec(currentApp as AppId)}
            modeId={resolveModeId(currentApp as AppId, modeByCli)}
            onModeChange={(id: string) => setModeForCli(currentApp as AppId, id)}
            reasoningSpec={getReasoningSpec(currentApp as AppId)}
            reasoningId={resolveReasoningId(currentApp as AppId, reasoningByCli)}
            onReasoningChange={(id: string) => setReasoningForCli(currentApp as AppId, id)}
            models={modelsForCli(currentApp as AppId)}
            modelId={currentModelByCli[currentApp as AppId] ?? null}
            onModelChange={(id: string) => setCurrentModel(currentApp as AppId, id)}
            onSend={(text, files) => {
              drafts.current.delete(draftKey);
              return send(text, files);
            }}
            onCancel={cancel}
            history={promptHistory}
            cwd={state.meta?.cwd}
            onPickWorkspace={pickWorkspace}
            onCommand={(cmd: SlashCommand, args: string) => {
              // AionUi port — slash commands now dispatch to real handlers
              // instead of being pasted back into the textarea. Unknown
              // commands fall through (return false) so the user can
              // still type a literal "/foo" if they really want to.
              const name = cmd.name;
              switch (name) {
                case "help": {
                  const list = [
                    "/help", "/clear", "/compact [n]", "/history",
                    "/export", "/share", "/model [id]", "/memory",
                    "/plan", "/tasks", "/agent [id]", "/agents",
                    "/status", "/tools", "/init",
                  ];
                  addToast({
                    type: "info",
                    message: "可用命令：" + list.join(" · "),
                    duration: 8000,
                  });
                  return true;
                }
                case "clear": {
                  useConversationStore.getState().createConversation();
                  addToast({ type: "success", message: "会话已清空" });
                  return true;
                }
                case "compact": {
                  // Backend "compact" is not wired yet; surface a clear
                  // hint so the user knows the command was caught.
                  addToast({
                    type: "info",
                    message: "压缩请求已捕获（" + (args || "全部") + "），后续接入。",
                  });
                  return true;
                }
                case "history": {
                  const next = new URLSearchParams(searchParams);
                  next.set("view", "settings");
                  next.set("tab", "sessions");
                  setSearchParams(next, { replace: false });
                  return true;
                }
                case "export": {
                  // T9 chat parity: real Markdown export via
                  // buildConversationExportText. The AionUi
                  // reference writes to a Tauri file-save dialog;
                  // we copy to the system clipboard with a toast
                  // so the user can paste into a real editor or
                  // their own notes app. Either way the wire
                  // format is identical (buildConversationExportText
                  // matches the AionUi source).
                  const exportConv = useConversationStore
                    .getState()
                    .getCurrentConversation();
                  if (!exportConv) {
                    addToast({ type: "error", message: "没有可导出的会话" });
                    return true;
                  }
                  const exportBody = buildConversationExportText(
                    exportConv,
                    exportConv.messages,
                    DEFAULT_EXPORT_LABELS_ZH,
                  );
                  const fileName = getDefaultExportFileName(exportConv);
                  if (navigator.clipboard) {
                    navigator.clipboard.writeText(exportBody).then(
                      () =>
                        addToast({
                          type: "success",
                          message: `已复制 Markdown 导出（${fileName}）`,
                        }),
                      () =>
                        addToast({ type: "error", message: "复制失败" }),
                    );
                  } else {
                    addToast({
                      type: "info",
                      message: "当前环境不支持剪贴板，无法导出",
                    });
                  }
                  return true;
                }
                case "share": {
                  // T9 chat parity: real getLastAssistantText.
                  // Walks the message list backwards to find the
                  // most recent non-streaming, non-empty assistant
                  // text and strips inline <thinking> +
                  // [SKILL_SUGGEST] tags so the clipboard gets a
                  // clean summary, not the raw streamed text.
                  const shareConv = useConversationStore
                    .getState()
                    .getCurrentConversation();
                  const messages = (shareConv?.messages ?? []).map((m) => ({
                    type: m.type,
                    position:
                      m.position ??
                      (m.role === "user"
                        ? "right"
                        : m.role === "assistant"
                        ? "left"
                        : "center"),
                    hidden: false,
                    content: m.content,
                  }));
                  const text = getLastAssistantText(messages, state.running);
                  if (!text) {
                    addToast({
                      type: "info",
                      message: "当前还没有可分享的助手回复",
                    });
                    return true;
                  }
                  if (navigator.clipboard) {
                    navigator.clipboard.writeText(text).then(
                      () => addToast({ type: "success", message: "最近一条助手回复已复制" }),
                      () => addToast({ type: "error", message: "复制失败" }),
                    );
                  } else {
                    addToast({
                      type: "info",
                      message: "当前环境不支持剪贴板，无法分享",
                    });
                  }
                  return true;
                }
                case "model": {
                  // Cycle to next available model for the current CLI.
                  const ms = modelsForCli(currentApp as AppId);
                  if (!ms.length) return false;
                  const idx = ms.findIndex((m) => m.id === currentModelByCli[currentApp as AppId]);
                  const nextModel = ms[(idx + 1) % ms.length];
                  setCurrentModel(currentApp as AppId, nextModel.id);
                  addToast({ type: "success", message: "已切换到 " + nextModel.id });
                  return true;
                }
                case "memory":
                  handleNavClick("memory");
                  return true;
                case "plan": {
                  const spec = getModeSpec(currentApp as AppId);
                  if (!spec) return false;
                  const idx = spec.options.findIndex((o) => o.id === resolveModeId(currentApp as AppId, modeByCli));
                  const nextMode = spec.options[(idx + 1) % spec.options.length];
                  setModeForCli(currentApp as AppId, nextMode.id);
                  addToast({ type: "success", message: "已切换到 " + nextMode.id });
                  return true;
                }
                case "tasks": {
                  addToast({ type: "info", message: "任务列表即将在 LoomPanel 接入（占位）" });
                  return true;
                }
                case "agent": {
                  const idx = ALL_AGENTS.findIndex((a) => a.id === currentApp);
                  const nextA = ALL_AGENTS[(idx + 1) % ALL_AGENTS.length];
                  handleAgentSwitch(nextA.id);
                  return true;
                }
                case "agents": {
                  const list = ALL_AGENTS.map((a) => a.label + (isUnavailable(a.id) ? " (未安装)" : "")).join(" · ");
                  addToast({ type: "info", message: list, duration: 8000 });
                  return true;
                }
                case "status": {
                  const cwd = state.meta?.cwd ?? "(未选工作目录)";
                  const model = currentModelByCli[currentApp as AppId] ?? "(默认)";
                  const tokens = state.turnTokens ?? 0;
                  addToast({
                    type: "info",
                    message: currentApp + " · " + model + " · " + cwd + " · tokens " + tokens,
                    duration: 6000,
                  });
                  return true;
                }
                case "tools": {
                  addToast({ type: "info", message: "工具可用性切换即将接入（占位）" });
                  return true;
                }
                case "init": {
                  addToast({
                    type: "info",
                    message: "为当前目录生成 CLAUDE.md / AGENTS.md（占位）",
                  });
                  return true;
                }
                default:
                  return false;
              }
            }}
          />
          <StatusBar
            running={state.running}
            turnStartAt={state.turnStartAt}
            turnTokens={state.turnTokens}
            onOpenFolder={() => pickWorkspace?.()}
            cwd={state.meta?.cwd}
            onSetModel={setModel}
          />
        </footer>
        )}
      </div>

      {/* ── Loom Panel (persistent right column) ──
       *
       * Hidden in non-chat main views: the Loom shows intent /
       * plan / tools / artifacts for the active conversation,
       * which is not meaningful in automation / projects.
       * Free up the right column for the panel itself. */}
      {!isMainView && (
        <>
      <Resizer
        direction="horizontal"
        className="loom-resizer"
        onResize={(delta) =>
          setLoomPanelWidth((w) => Math.min(520, Math.max(240, w + delta)))
        }
      />
      <div className="loom-panel-wrapper" data-tour="loom" style={{ width: loomPanelWidth }}>
        <LoomPanel />
      </div>
        </>
      )}

      {/* ── Command Palette ── */}
      <CommandPalette
        isOpen={cmdPaletteOpen}
        onClose={() => setCmdPaletteOpen(false)}
        commands={commands}
      />

      {/* ── Toast ── */}
      <ToastContainer />

      {/* ── Permission Modal ──
       *
       * CLI 子代理在执行工具前会发起权限请求。视觉上与 Settings / 项
       * 目管理 / 子级确认弹框完全一致 —— 同一个 backdrop、同一个
       * header、同一个圆角阴影,允许/拒绝按钮落在 .drawer__actions
       * 区域。弹框宽度走 .drawer--narrow,因为内容只是工具名 + 参数。 */}
      {state.approval && (
        <div className="drawer-backdrop">
          <aside className="drawer drawer--narrow">
            <header className="drawer__head">
              <div className="drawer__title">
                <ShieldAlert size={14} className="ilo-fg-warn" />
                权限请求
              </div>
              <span className="chip" title="等待你的确认">待确认</span>
            </header>
            <div className="drawer__body drawer__body--single">
              <div className="approval">
                <div className="approval__tool">{state.approval.tool}</div>
                <div className="approval__args">{state.approval.args}</div>
              </div>
            </div>
            <footer className="drawer__actions">
              <button
                className="chip"
                onClick={() => approve(state.approval!.id, false)}
              >
                拒绝
              </button>
              <button
                className="chip chip--on"
                onClick={() => approve(state.approval!.id, true)}
              >
                允许
              </button>
            </footer>
          </aside>
        </div>
      )}

      {historyOpen && (
        <HistoryDrawer
          running={state.running}
          onResume={openConversation}
          onDelete={deleteSession}
          onRename={renameSession}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsDrawer
          initialTab={initialSettingsTab}
          running={state.running}
          onClose={() => {
            const next = new URLSearchParams(searchParams);
            next.delete("view");
            next.delete("tab");
            next.delete("skillInstallTab");
            setSearchParams(next, { replace: true });
          }}
          onResumeSession={openConversation}
          onDeleteSession={deleteSession}
          onRenameSession={renameSession}
          onBrowseLocalSessions={() => {
            const next = new URLSearchParams(searchParams);
            next.set("panel", "memory");
            next.set("memoryView", "sources");
            next.delete("view");
            next.delete("tab");
            next.delete("skillInstallTab");
            next.delete("localSession");
            next.delete("projectView");
            setSearchParams(next);
          }}
        />
      )}
      <Onboarding />
    </div>
  );
};
// 「知识库」内容走 SettingsDrawer 的 knowledge tab，但作为侧栏
// 一级入口直接放在「项目管理」下面，点一下就跳到设置里的知识库面板，
// 避免用户多绕一层齿轮。
type NavKey = "chat" | "automation" | "projects" | "knowledge" | "memory" | "personal" | "presales" | "settings";
