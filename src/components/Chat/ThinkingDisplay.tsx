/** Expand the current turn’s reasoning on demand. */
import { useEffect, useRef, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";

export interface ThinkingDisplayProps {
  /** Raw reasoning text accumulated so far */
  content: string;
  /** Lifecycle state: "active" while reasoning, "done" when final answer streams */
  status: "active" | "done";
  /** Wall-clock start time in ms */
  startTime: number;
  /** Final duration in ms (set when status becomes "done") */
  duration?: number;
}

/** Get the first line of content, truncated to max chars */
export function firstLine(text: string, max = 80): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const first = (trimmed.split("\n")[0] ?? "").trim();
  return first.length > max ? first.slice(0, max) + "…" : first;
}

/** Format milliseconds as Xs or Xm Ys */
export function formatDurationMs(ms: number): string {
  if (ms < 0) return "0s";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return `${minutes}m ${remaining}s`;
}

export function ThinkingDisplay(props: ThinkingDisplayProps) {
  const { content, status, startTime, duration } = props;
  
  const isDone = status === "done";
  const [open, setOpen] = useState(!isDone);
  const hasContent = Boolean(content.trim());
  const expanded = hasContent && open;
  useEffect(() => setOpen(status === "active"), [status]);
  const [now, setNow] = useState(() => Date.now());
  const startTimeRef = useRef(startTime);
  const bodyRef = useRef<HTMLPreElement>(null);

  // Track the last `startTime` we synced to so a fresh turn doesn't carry
  // an elapsed counter from the previous one
  useEffect(() => {
    if (startTimeRef.current !== startTime) {
      startTimeRef.current = startTime;
      setNow(Date.now());
    }
  }, [startTime]);


  // Elapsed timer for active thinking
  useEffect(() => {
    if (status !== "active") return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [status]);

  // Auto-scroll to bottom during streaming
  useEffect(() => {
    if (!isDone && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [content, isDone, expanded]);

  // Nothing to render when the controller has not produced any content yet
  // AND we are not the active turn. A stale "thinking done in 0s" empty card
  // would be visual noise.
  if (!content && status !== "active") return null;

  // Calculate elapsed time
  const elapsedMs = isDone ? (duration ?? 0) : Math.max(0, now - startTime);

  return (
    <div
      className={`thinking thinking--${status}`}
      data-testid="thinking-display"
    >
      <button
        type="button"
        className="thinking__header"
        disabled={!hasContent}
        onClick={() => setOpen(v => !v)}
        aria-expanded={expanded}
      >
        {hasContent && <span className={`thinking__chevron ${expanded ? "thinking__chevron--open" : ""}`}>
          <ChevronRight size={13} />
        </span>}
        {!isDone && (
          <Loader2 size={13} className="spin" />
        )}
        <span className="thinking__subject">
          {isDone ? "思考完成" : "正在思考"}
        </span>
        {(!isDone || duration != null) && (
          <span className="thinking__duration">{formatDurationMs(elapsedMs)}</span>
        )}
      </button>
      {expanded && (
        <pre ref={bodyRef} className="thinking__body">{content}</pre>
      )}
    </div>
  );
}

export default ThinkingDisplay;
