import { getAgentMeta } from "./AgentBadge";
import { MemoryPicker } from "./MemoryPicker";
import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { useImperativeHandle, useLayoutEffect, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useCompositionInput } from "@/hooks/useCompositionInput";
import {
  isCaretOnFirstLine,
  isCaretOnLastLine,
} from "@/chat/messageHistory";
import type { KeyboardEvent } from "react";
import { Brain, ArrowUp, Square, Paperclip, X, FolderOpen, Plus, Clock3 } from "lucide-react";
import type { AppId } from "../../shared/types";
import type { CliOption } from "../../lib/cliCapabilities";
import type { ModelOption } from "../../config/cliPresets";
import { Menu } from "../ui/Menu";
import { useOpenclawSessionStore } from "@/stores/useOpenclawSessionStore";
import { isOpenclawSessionSet } from "@/stores/useOpenclawSessionStore";
import { SlashCommandMenu, DEFAULT_SLASH_COMMANDS, matchSlashCommands, type SlashCommand } from "./SlashCommandMenu";

// Slash commands are now provided by `SlashCommandMenu` (AionUi port).

export type ChatDraft = { text: string; files: { name: string; size: number; type?: string }[] };

interface ComposerProps {
  centered?: boolean;
  scheduleContext?: string;
  promptRef?: React.Ref<{ insert: (text: string) => void }>;
  initialDraft?: ChatDraft;
  onDraftChange?: (draft: ChatDraft) => void;
  running: boolean;
  stopping?: boolean;
  /** Current CLI selection; used to gate which dropdowns render. */
  cli: AppId;
  /**
   * Whether the active CLI is currently available on $PATH.
   * When `false`, the composer is locked down: the send
   * button is disabled and the textarea placeholder changes
   * to point the user at the AI 助手 panel. The pre-flight
   * check in `reasonixAdapter.send()` is the real source of
   * truth (it short-circuits even if a click gets through),
   * but disabling the button here is the first line of
   * defence and removes the surprise of a click that does
   * nothing. Mirrors the AionUi `useAgentReadinessCheck`
   * `isReady` flag — the consumer is expected to translate
   * it into a visible affordance.
   */
  isAvailable: boolean;
  /** Spec for the current CLI's permission/mode dropdown. Undefined = hidden. */
  modeSpec?: { flagTemplate: string; defaultId: string; options: CliOption[] };
  modeId: string | null;
  onModeChange: (id: string) => void;
  /**
   * Effective reasoning spec — already filtered against the
   * current model's `supportsReasoning` flag. `undefined`
   * means the dropdown should disappear entirely (the model
   * does not have a reasoning knob). See
   * `getEffectiveReasoningSpec` in `cliCapabilities.ts`.
   */
  reasoningSpec?: { flagTemplate: string; defaultId: string; options: CliOption[] };
  reasoningId: string | null;
  onReasoningChange: (id: string) => void;
  /** Models available for the current CLI. Empty = no picker. */
  models: ModelOption[];
  /** Currently selected model id. Null = "let the CLI default kick in". */
  modelId: string | null;
  onModelChange: (id: string) => void;
  onSend: (text: string, attachments?: { name: string; size: number; type?: string }[]) => void;
  onCancel: () => void;
  /**
   * Slash command interceptor. When the textarea text matches a known
   * slash command (name or alias), the composer calls this instead of
   * `onSend`. Returns `true` if the command was handled — the composer
   * clears the textarea; returns `false` if it was not handled, in
   * which case the composer falls back to `onSend` so the user can
   * still paste unknown slash commands to the LLM.
   */
  onCommand?: (cmd: SlashCommand, args: string) => boolean | void;
  /** Past user prompts (most-recent first) for the current
   *  conversation. The composer uses this for ↑/↓ history
   *  navigation: ↑ at the first line replaces the draft with
   *  history[0]; ↓ at the last line moves the other way. AionUi
   *  `getConversationInputHistory` port. */
  history?: string[];
  /** Current working directory. The chip falls back to
   *  `未选择工作目录` when empty / null, matching the
   *  placeholder the topbar used to show. */
  cwd?: string | null;
  /** Open the OS folder picker to choose a workspace. */
  onPickWorkspace?: () => void;
}

export function Composer({
  centered, scheduleContext, promptRef, initialDraft, onDraftChange,
  running,
  stopping = false,
  cli,
  isAvailable,
  modeSpec,
  modeId,
  onModeChange,
  reasoningSpec,
  reasoningId,
  onReasoningChange,
  models,
  modelId,
  onModelChange,
  onSend,
  onCancel,
  onCommand,
  history,
  cwd,
  onPickWorkspace,
}: ComposerProps) {
  const openclawTarget=useOpenclawSessionStore(s=>s.session);
  const timerScope=JSON.stringify([scheduleContext,cli,cli==="openclaw"?openclawTarget:null]);
  const {t}=useWorkspaceTranslation();
  const [actions,setActions]=useState<"menu"|"timer"|"memory">();
  const [when,setWhen]=useState("");
  const [schedule,setSchedule]=useState<{at:number;context?:string;message:string}>();
  const [alert,setAlert]=useState("");
  const plusRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!actions)return;
    const dismiss=(e:PointerEvent)=>{if(!plusRef.current?.contains(e.target as Node))setActions(undefined)};
    const esc=(e:globalThis.KeyboardEvent)=>{if(e.key==="Escape")setActions(undefined)};
    document.addEventListener("pointerdown",dismiss);
    document.addEventListener("keydown",esc);
    return ()=>{document.removeEventListener("pointerdown",dismiss);document.removeEventListener("keydown",esc)};
  },[actions]);
  const [text, setText] = useState(initialDraft?.text ?? "");
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  // T10 chat parity — prompt history navigation. `historyIndex`
  // is -1 when the composer is showing the user's own draft;
  // 0+ means the textarea is currently showing `history[i]`.
  // `historyDraft` is the text the user had typed before they
  // started walking history, so ↓ at historyIndex === -1 can
  // restore it cleanly without losing the in-flight draft.
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [historyDraft, setHistoryDraft] = useState("");
  const historyList: string[] = history ?? [];
  // Drag-and-drop attachments. The parent decides whether to read
  // them via Tauri's fs API, base64-embed them in the prompt, or
  // pass them to an MCP resource. We do NOT block typing while
  // files are attached — the chips live above the textarea.
  const [attachedFiles, setAttachedFiles] = useState<
    { name: string; size: number; type?: string }[]
  >(initialDraft?.files ?? []);
  useEffect(() => {
    onDraftChange?.({ text, files: attachedFiles });
  }, [text, attachedFiles, onDraftChange]);
  // Visual feedback for drag-over. We use a counter so dragenter /
  // dragleave don't flicker when the user crosses child elements.
  const [isDragging, setIsDragging] = useState(false);
  const dragCounter = useRef(0);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(promptRef, () => ({
    insert(prompt) {
      setText(previous => previous ? previous + "\n" + prompt : prompt);
      setHistoryIndex(-1);
      taRef.current?.focus();
    },
  }), []);

  // 检测斜杠命令
  const slashQuery = useMemo(() => {
    if (!text.startsWith("/") || /\s/.test(text)) return null;
    return text.slice(1).toLowerCase();
  }, [text]);

  const slashMatches = useMemo(
    () =>
      slashQuery === null
        ? []
        : matchSlashCommands(DEFAULT_SLASH_COMMANDS, slashQuery),
    [slashQuery]
  );

  useEffect(() => {
    setShowSlashMenu(!running && slashMatches.length > 0);
    setSlashActive(0);
  }, [slashMatches, running]);

  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [text, centered]);

  /**
   * Resolve a slash command from a free-form string. Returns the matched
   * command plus the trailing argument string (everything after the
   * command token, trimmed). Match is case-insensitive against both
   * the command name and any registered aliases.
   */
  const resolveSlashCommand = useCallback(
    (raw: string): { cmd: SlashCommand; args: string } | null => {
      const m = /^\/([A-Za-z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(raw);
      if (!m) return null;
      const token = m[1].toLowerCase();
      for (const c of DEFAULT_SLASH_COMMANDS) {
        if (c.name.toLowerCase() === token) {
          return { cmd: c, args: (m[2] ?? "").trim() };
        }
        if (c.aliases?.some((a) => a.toLowerCase() === token)) {
          return { cmd: c, args: (m[2] ?? "").trim() };
        }
      }
      return null;
    },
    []
  );

  /**
   * Read a FileList (from drop or paste) and add the files to the
   * attachment list. We only keep name + size + MIME type — the
   * parent reads actual bytes on demand if/when the user sends.
   * Holding File contents in component state would force every
   * attachment into memory even when the user never sends.
   */
  const attachFiles = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).map((f) => ({
      name: f.name,
      size: f.size,
      type: f.type || undefined,
    }));
    if (incoming.length === 0) return;
    setAttachedFiles((prev) => [...prev, ...incoming]);
  }, []);

  // Drag-and-drop wiring. We MUST preventDefault on dragover to
  // allow the drop event to fire; without it the browser opens the
  // file in a new window and the textarea never sees the drop.
  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      dragCounter.current += 1;
      if (dragCounter.current === 1) setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setIsDragging(false);
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        attachFiles(e.dataTransfer.files);
        requestAnimationFrame(() => taRef.current?.focus());
      }
    },
    [attachFiles]
  );

  /**
   * Paste handler — when the clipboard contains files (e.g. a
   * screenshot from the OS clipboard), add them as attachments.
   * Plain-text paste is left to the textarea's default behavior.
   */
  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (e.clipboardData.files.length > 0) {
        e.preventDefault();
        attachFiles(e.clipboardData.files);
      }
    },
    [attachFiles]
  );

  // T10: when the user sends, drop the history cursor so the
  // next ↑ starts at the top of the new stack. Done before
  // `handleSubmit` so the reset is visible to the consumer
  // if they peek at the composer's state during onSend.
  // (Inside the same callback to keep the lifecycle tied to
  // send — no separate effect that could fire on unrelated
  // state changes.)
  const resetHistoryNav = useCallback(() => {
    setHistoryIndex(-1);
    setHistoryDraft("");
  }, []);

  const handleSubmit = useCallback(() => {
    if (running || !isAvailable) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    // Slash commands that the parent registers are intercepted BEFORE
    // hitting the LLM channel. Unknown slash commands fall through to
    // onSend so the user can still paste a literal "/foo" if they want.
    const hit = resolveSlashCommand(trimmed);
    if (hit) {
      const handled = onCommand?.(hit.cmd, hit.args);
      if (handled !== false) {
        setText("");
        return;
      }
    }
    resetHistoryNav();
    onSend(trimmed, attachedFiles.length > 0 ? attachedFiles : undefined);
    setText("");
    setAttachedFiles([]);
  }, [running, isAvailable, text, onSend, onCommand, resolveSlashCommand, attachedFiles, resetHistoryNav]);

  // Local one-shot sends expire with the composer. Never redirect a queued prompt.
  useEffect(()=>{
    if(!schedule)return;
    if(schedule.context!==timerScope || schedule.message!==text || running || !isAvailable || attachedFiles.length){
      setSchedule(undefined);
      setAlert("消息或运行环境已更改，定时发送已取消。");
      return;
    }
    const timer=window.setTimeout(()=>{
      setSchedule(undefined);
      if(Date.now()-schedule.at>60000){
        setAlert("已错过发送时间，消息保留在输入框中。");
        return;
      }
      handleSubmit();
    },Math.max(0,Math.min(schedule.at-Date.now(),2147483647)));
    return ()=>window.clearTimeout(timer);
  },[schedule,timerScope,text,running,isAvailable,attachedFiles,handleSubmit]);

  async function pickFiles(){
    setActions(undefined);
    try{
      const {open}=await import("@tauri-apps/plugin-dialog");
      const result=await open({multiple:true,directory:false,title:"选择要引用的本地文件"});
      if(!result)return;
      const files=Array.isArray(result)?result:[result];
      setText(old=>[old,...files.map(path=>"@"+JSON.stringify(path))].filter(Boolean).join("\n"));
      taRef.current?.focus();
    }catch{setAlert("无法打开文件选择器，请重试。")}
  }

  // T6 chat parity — IME composition guard. AionUi ports the
  // same hook so that Enter used to commit a pinyin / kana
  // candidate does not also fire `handleSubmit`. See
  // useCompositionInput for the 200 ms safety latch that
  // catches the Enter some IMEs fire on the same tick as
  // compositionend.
  const { onCompositionStart, onCompositionEnd, guardKeyDown } = useCompositionInput();
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (running) return;
      if (schedule && e.key === "Enter") { e.preventDefault(); return; }
      // 斜杠菜单导航
      if (showSlashMenu) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashActive((a) => (a + 1) % slashMatches.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashActive((a) => (a - 1 + slashMatches.length) % slashMatches.length);
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && slashMatches.length > 0)) {
          e.preventDefault();
          const picked = slashMatches[slashActive];
          if (picked) {
            if (picked.runOnPick) {
              // Fire the slash command immediately. handleSubmit would
              // do the same, but going through onPick keeps the menu
              // closed and avoids a second round of state updates.
              const handled = onCommand?.(picked, "");
              if (handled !== false) {
                setText("");
                setShowSlashMenu(false);
              }
              return;
            }
            setText("/" + picked.name + " ");
            setShowSlashMenu(false);
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setText("");
          setShowSlashMenu(false);
          return;
        }
      }

      // T10 chat parity — ↑/↓ prompt history navigation. Only
      // fires when no menu is open (the slash / @-file menus
      // consume the arrow keys above). ↑ at the first line of
      // the textarea walks back through `history`; ↓ at the
      // last line walks forward and restores the user's draft
      // at the start of the stack.
      if (!showSlashMenu && historyList.length > 0) {
        if (e.key === "ArrowUp" && isCaretOnFirstLine(taRef.current)) {
          e.preventDefault();
          const nextIdx =
            historyIndex < 0
              ? 0
              : Math.min(historyIndex + 1, historyList.length - 1);
          if (nextIdx !== historyIndex) {
            if (historyIndex === -1) {
              // First ↑ — save what the user had so we can
              // restore it when they ↓ past the start of the
              // history.
              setHistoryDraft(text);
            }
            setHistoryIndex(nextIdx);
            setText(historyList[nextIdx]);
          }
          return;
        }
        if (e.key === "ArrowDown" && isCaretOnLastLine(taRef.current)) {
          e.preventDefault();
          if (historyIndex > 0) {
            setHistoryIndex(historyIndex - 1);
            setText(historyList[historyIndex - 1]);
          } else if (historyIndex === 0) {
            // Past the end of the stack — restore the draft
            // the user had before they started walking.
            setHistoryIndex(-1);
            setText(historyDraft);
          }
          return;
        }
      }

      // 发送消息 (Enter 不带 Shift)
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
        return;
      }
    },
    [running, showSlashMenu, slashMatches, slashActive, handleSubmit, onCommand, schedule]
  );

  const agent = getAgentMeta(cli);
  return (
    <div
      className={`composer${isDragging ? " composer--dragging" : ""}`}
      data-cli={cli}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="composer__wrap">
        {/* 斜杠命令菜单 */}
        {!running && showSlashMenu && (
          <SlashCommandMenu
            query={slashQuery ?? ""}
            active={slashActive}
            onActiveChange={setSlashActive}
            onPick={(cmd: SlashCommand) => {
              if (cmd.runOnPick) {
                const handled = onCommand?.(cmd, "");
                if (handled !== false) {
                  setText("");
                  setShowSlashMenu(false);
                  taRef.current?.focus();
                }
              } else {
                setText("/" + cmd.name + " ");
                setShowSlashMenu(false);
                taRef.current?.focus();
              }
            }}
          />
        )}

      {/* Attachment chips — show only when there are pending files. */}
        {attachedFiles.length > 0 && (
          <div className="composer__attachments" data-testid="composer-attachments">
            {attachedFiles.map((f, i) => (
              <span key={i} className="composer__attachment-chip" title={f.type ?? f.name}>
                <Paperclip size={11} />
                <span className="composer__attachment-name">{f.name}</span>
                <button
                  type="button"
                  className="composer__attachment-remove"
                  onClick={() =>
                    setAttachedFiles((prev) => prev.filter((_, j) => j !== i))
                  }
                  title="移除附件"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {(!centered || running) && (
          <div className="composer__recipient" role="status">
            <span style={{ backgroundColor: agent.color }} />
            {agent.label}{running ? " 正在回复 · 草稿不会自动发送" : ""}
          </div>
        )}
      {/* 输入框 */}
        <textarea
          ref={taRef}
          className="composer__input"
          aria-label={`发给 ${agent.label} 的消息`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={guardKeyDown(handleKeyDown)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          onPaste={handlePaste}
          placeholder={
            isAvailable
              ? (running ? "可以先写下一条，回复结束后手动发送…" : `给 ${agent.label} 发消息，@ 引用文件，/ 查看命令`)
              : `${cli} 暂未安装或不可用 — 请在 “AI 助手” 面板安装或切换引擎`
          }
          rows={1}
          disabled={!isAvailable}
        />

        {/* OpenClaw headless-mode session picker — only when
             the active CLI is OpenClaw. The adapter (see
             `src-tauri/src/agents/openclaw.rs`) refuses to
             run a turn without one of `--to` / `--session-id`
             / `--agent`; the picker below forwards the
             user's choice to the IPC. Three fields, one
             per flag. The adapter picks them in priority
             order (to > sessionId > agent) and ignores the
             rest, so filling all three is harmless but
             redundant — the hint label calls that out.
             Persisted in localStorage via the zustand
             store so the choice survives an app restart. */}
        {/* @ 提及 / 附加文件入口占位已移除 —— 原来这两个按钮挂着
            "（即将支持）" 的 title，对用户承诺了尚不存在的功能，
            而且 @ 按钮会把 `@` 追加到输入末尾，行为与"即将支持"
            自相矛盾。等 selection-reply + 文件选择落地后再加回来。 */}

        {cli === "openclaw" && <OpenclawSessionPicker />}

        {alert&&<div className="composer-note" role="alert">{alert}<button onClick={()=>setAlert("")}>关闭</button></div>}
        {schedule&&<div className="composer-note" role="status">定时发送 · {new Date(schedule.at).toLocaleString()}<button onClick={()=>setSchedule(undefined)}>取消定时</button></div>}
        {/* 操作按钮 */}
        <div className="composer__actions">
          <div className="composer-add" ref={plusRef}>
            <button type="button" className="composer-plus" disabled={running} aria-label="添加文件或任务" aria-expanded={!!actions} onClick={()=>setActions(actions?undefined:"menu")}><Plus size={16}/></button>
            {actions==="menu"&&<div className="composer-add-panel">
              <button type="button" onClick={pickFiles}><Paperclip size={14}/>引用本地文件</button>
              {onPickWorkspace&&<button type="button" onClick={()=>{setActions(undefined);onPickWorkspace()}}><FolderOpen size={14}/>打开文件夹</button>}
              <button type="button" onClick={()=>setActions("memory")}><Brain size={14}/>{t("layers.insert")}</button>
              <button type="button" onClick={()=>setActions("timer")}><Clock3 size={14}/>定时发送</button>
            </div>}
            {actions==="memory"&&<MemoryPicker insert={value=>{
              setText(old=>old?old+"\n"+value:value);
              setActions(undefined);
              taRef.current?.focus();
            }}/>}
            {actions==="timer"&&<div className="composer-add-panel composer-timer">
              <strong>单次定时发送</strong>
              <input aria-label="发送时间" type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)}/>
              <small>仅在本页运行。退出、切换会话、修改消息或切换模型会取消发送。</small>
              {(!text.trim()||text.trim().startsWith("/")||attachedFiles.length>0)&&<small>请先输入普通文本消息，不支持附件和斜杠命令。</small>}
              <button type="button" disabled={!text.trim()||!isAvailable||text.trim().startsWith("/")||!!attachedFiles.length||!(Date.parse(when)>Date.now())} onClick={()=>{
                const at=Date.parse(when);
                if(!(at>Date.now())||at-Date.now()>2147483647){setAlert("请选择未来 24 天内的时间。");return}
                setSchedule({at,message:text,context:timerScope});setActions(undefined);setAlert("");
              }}>确认定时发送</button>
            </div>}
          </div>
          {/* 模式(左侧) */}
          <div className="composer__prefs composer__prefs--left">
            {modeSpec && (
              <Menu
                caption="模式"
                value={modeId}
                options={modeSpec.options}
                onChange={onModeChange}
                downward={false}
              />
            )}
            {/*
              模型(左侧,在模式之后)。`models.length === 0` 时不渲染
              下拉 — 这是 hermes / openclaw 等 "CLI 自己选模型"
              的标识。`modelId` 为 null 时回退到 CLI 默认(由
              `effectiveModelForCli` 在 send 时解析),所以下拉显示
              永远从 `modelId` 读出,不会因为初始 null 闪烁。
            */}
            {models.length > 0 && (
              <Menu
                caption="模型"
                value={modelId}
                options={models}
                onChange={onModelChange}
                downward={false}
              />
            )}
            {/*
              Working-directory chip — sits next to the model
              selector so the user can see (and change) the cwd
              at the same place they pick the engine / model.
              Clicking the chip opens the OS folder picker (the
              same action as the old topbar `选择工作目录`
              button). The visible label is the path's basename
              so a long `~/PycharmProjects/...` does not break
              the composer row; the full path stays in the
              `title` tooltip for hover / screen-reader use.
              When no cwd is set we fall back to the
              `未选择工作目录` placeholder that used to live in
              the topbar.
            */}
            {!centered && onPickWorkspace && (
              <button
                type="button"
                className={
                  "composer__workspace chip" +
                  (cwd ? "" : " composer__workspace--empty")
                }
                onClick={onPickWorkspace}
                title={cwd ?? "选择工作目录"}
                data-testid="composer-workspace"
                aria-label={
                  cwd ? `工作目录: ${cwd}` : "选择工作目录"
                }
              >
                <FolderOpen size={12} />
                <span className="composer__workspace-caption">工作目录</span>
                <span className="composer__workspace-value">
                  {cwd ? (cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd) : "未选择工作目录"}
                </span>
              </button>
            )}
          </div>

          {/* 推理(右侧,紧贴发送按钮) + 发送/取消 — 同一个 send-group 推到最右 */}
          <div className="composer__send-group">
            {reasoningSpec && (
              <Menu
                caption="推理"
                value={reasoningId}
                options={reasoningSpec.options}
                onChange={onReasoningChange}
                downward={false}
                align="right"
              />
            )}
            {running ? (
              <button
                className="composer__cancel"
                onClick={onCancel}
                disabled={stopping}
                aria-label={stopping ? "正在停止生成" : "停止生成"}
                title={stopping ? "正在停止生成" : "停止生成"}
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                className="composer__send"
                onClick={handleSubmit}
                disabled={!text.trim() || !isAvailable || !!schedule}
                aria-label={`发送给 ${agent.label}`}
                title={
                  isAvailable
                    ? "Enter 发送 · Shift + Enter 换行"
                    : `${cli} 不可用 — 请先在 “AI 助手” 面板安装`
                }
              >
                <ArrowUp size={14} />
              </button>
            )}
          </div>
        </div>
        {isDragging && (
          <div className="composer__drop-overlay" aria-hidden="true">
            <Paperclip size={20} />
            <span>松开以添加附件</span>
          </div>
        )}
      </div>
    </div>
  );
}

// OpenClaw session picker — three input fields (to /
// session-id / agent) plus a clear button. Rendered as a
// compact inline row above the composer's mode/send row;
// only mounted when the active CLI is OpenClaw (see the
// parent render). The fields bind directly to the
// `useOpenclawSessionStore` so the same state is read by
// `reasonixAdapter.send` on every send — no extra wiring
// through props.
function OpenclawSessionPicker() {
  const session = useOpenclawSessionStore((s) => s.session);
  const setSession = useOpenclawSessionStore((s) => s.setSession);
  const clearSession = useOpenclawSessionStore((s) => s.clearSession);
  const isSet = isOpenclawSessionSet(session);
  return (
    <div
      className={"composer__openclaw" + (isSet ? " composer__openclaw--set" : "")}
      data-testid="openclaw-session-picker"
    >
      <span className="composer__openclaw-label">会话</span>
      <input
        className="composer__openclaw-input"
        type="text"
        value={session.to ?? ""}
        onChange={(e) => setSession({ ...session, to: e.target.value || undefined })}
        placeholder="--to  E.164"
        title="E.164 phone (e.g. +15555550123). Highest priority."
        aria-label="OpenClaw session: phone"
      />
      <input
        className="composer__openclaw-input"
        type="text"
        value={session.sessionId ?? ""}
        onChange={(e) => setSession({ ...session, sessionId: e.target.value || undefined })}
        placeholder="--session-id"
        title="Session id to continue."
        aria-label="OpenClaw session: id"
      />
      <input
        className="composer__openclaw-input"
        type="text"
        value={session.agent ?? ""}
        onChange={(e) => setSession({ ...session, agent: e.target.value || undefined })}
        placeholder="--agent"
        title="Agent id (e.g. ops). Lowest priority."
        aria-label="OpenClaw session: agent"
      />
      {isSet && (
        <button
          type="button"
          className="composer__openclaw-clear"
          onClick={clearSession}
          title="清空会话"
          aria-label="清空 OpenClaw 会话"
        >
          ×
        </button>
      )}
    </div>
  );
}
