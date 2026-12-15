/**
 * ToolExecutionDisplay — 工具执行过程显示组件
 * 
 * 类似于ThinkingDisplay，但用于显示工具执行过程：
 *   - Spinning indicator while executing
 *   - Elapsed time display (ticking every second)
 *   - Collapsible body with tool list
 *   - Keep details collapsed until explicitly opened
 *   - Shows tool names, input arguments, and result
 */

import { useEffect, useRef, useState } from "react";
import { Loader2, ChevronRight, CheckCircle2, Circle, XCircle } from "lucide-react";
import type { ToolCall } from "@/types/message";

export interface ToolExecutionDisplayProps {
  /** Current tool calls */
  tools: ToolCall[];
  streaming?: boolean;
  /** Wall-clock start time in ms */
  startTime: number;
}

/** Get the tool names as a summary string */
function getToolsSummary(tools: ToolCall[]): string {
  const counts = new Map<string, number>();
  for (const tool of tools) {
    const name = tool.name || "工具";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const summary = [...counts].slice(0, 3).map(([name, count]) =>
    count > 1 ? name + " × " + count : name
  );
  if (counts.size > 3) summary.push("另 " + (counts.size - 3) + " 种");
  return summary.join(" · ");
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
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

/** Get the main argument as a preview string */
function getToolArgPreview(tool: ToolCall): string {
  const args = tool.arguments;
  if (!args || typeof args !== "object") return "";
  
  // Try common fields
  const fields = ["file_path", "path", "command", "query", "pattern", "url"];
  for (const field of fields) {
    if (field in args && typeof args[field] === "string") {
      const value = args[field] as string;
      return value.length > 50 ? value.slice(0, 47) + "..." : value;
    }
  }
  
  // Fall back to first string field
  for (const [, value] of Object.entries(args)) {
    if (typeof value === "string" && value.length > 0) {
      return value.length > 50 ? value.slice(0, 47) + "..." : value;
    }
  }
  
  return "";
}

export function ToolExecutionDisplay(props: ToolExecutionDisplayProps) {
  const { tools, startTime, streaming } = props;
  const pending = tools.filter(t => t.status === "pending" || t.status === "in_progress");
  const hasRunning = streaming !== false && pending.length > 0;
  const failures = tools.filter(t => t.status === "error").length;
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());
  const startTimeRef = useRef(startTime);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Track the last `startTime` we synced to so a fresh turn doesn't carry
  // an elapsed counter from the previous one
  useEffect(() => {
    if (startTimeRef.current !== startTime) {
      startTimeRef.current = startTime;
      setNow(Date.now());
    }
  }, [startTime]);

  // Elapsed timer for active execution
  useEffect(() => {
    if (!hasRunning) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  // Auto-scroll to bottom during streaming
  useEffect(() => {
    if (hasRunning && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [tools, hasRunning, expanded]);

  // Toggle tool detail expansion
  const toggleToolExpanded = (toolId: string) => {
    setExpandedTools(prev => {
      const next = new Set(prev);
      if (next.has(toolId)) {
        next.delete(toolId);
      } else {
        next.add(toolId);
      }
      return next;
    });
  };

  // Nothing to render when there are no tools
  if (tools.length === 0) return null;

  // Calculate elapsed time
  const elapsedMs = Math.max(0, now - startTime);

  return (
    <div
      className={`tool-execution tool-execution--${hasRunning ? "active" : "done"}`}
      data-testid="tool-execution-display"
    >
      <button
        type="button"
        className="tool-execution__header"
        onClick={() => setExpanded(v => !v)}
        aria-expanded={expanded}
      >
        <span className={`tool-execution__chevron ${expanded ? "tool-execution__chevron--open" : ""}`}>
          <ChevronRight size={12} />
        </span>
        {hasRunning && (
          <span className="tool-execution__spinner" />
        )}
        <span className="tool-execution__subject">
          {hasRunning ? "正在调用工具" : streaming ? "已调用工具" : pending.length ? "工具调用中断" : failures ? "工具调用结束" : "工具调用完成"}
        </span>
        <span className="tool-execution__preview">
          {hasRunning ? pending[pending.length - 1].name : getToolsSummary(tools)}
        </span>
        {failures > 0 && <span className="ilo-fg-err">{failures} 次失败</span>}
        <span className="tool-execution__duration">
          {tools.length} 个步骤{hasRunning ? ` · ${formatDurationMs(elapsedMs)}` : ""}
        </span>
      </button>
      {expanded && (
        <div ref={bodyRef} className="tool-execution__body">
          {tools.map((tool) => {
            const isExpanded = expandedTools.has(tool.id);
            const hasInput = hasValue(tool.arguments);
            const hasResult = hasValue(tool.result);
            const hasDetail = hasInput || hasResult;
            const argPreview = getToolArgPreview(tool);
            
            return (
              <div key={tool.id} className="tool-execution__item" data-tool-id={tool.id}>
                <button
                  type="button"
                  className={`tool-execution__item-header ${hasDetail ? "tool-execution__item-header--clickable" : ""}`}
                  onClick={hasDetail ? () => toggleToolExpanded(tool.id) : undefined}
                  aria-expanded={hasDetail ? isExpanded : undefined}
                  disabled={!hasDetail}
                >
                  <span className="tool-execution__item-icon">
                    {tool.status === "in_progress" && hasRunning ? (
                      <Loader2 size={10} className="spin" />
                    ) : tool.status === "completed" ? (
                      <CheckCircle2 size={11} className="ilo-fg-ok" />
                    ) : tool.status === "error" ? (
                      <XCircle size={11} className="ilo-fg-err" />
                    ) : (
                      <Circle size={10} className="ilo-fg-faint" />
                    )}
                  </span>
                  <span className="tool-execution__item-name">{tool.name || "Tool"}</span>
                  {argPreview && (
                    <span className="tool-execution__item-arg">— {argPreview}</span>
                  )}
                  {hasDetail && (
                    <span className={`tool-execution__item-chevron ${isExpanded ? "tool-execution__item-chevron--open" : ""}`}>
                      <ChevronRight size={10} />
                    </span>
                  )}
                </button>
                {isExpanded && hasDetail && (
                  <div className="tool-execution__item-detail">
                    {hasInput && (
                      <div className="tool-execution__detail-section">
                        <div className="tool-execution__detail-label">输入</div>
                        <pre className="tool-execution__detail-content" data-testid={`tool-input-${tool.id}`}>
                          {formatValue(tool.arguments)}
                        </pre>
                      </div>
                    )}
                    {hasResult && (
                      <div className="tool-execution__detail-section">
                        <div className="tool-execution__detail-label">输出</div>
                        <pre className="tool-execution__detail-content" data-testid={`tool-output-${tool.id}`}>
                          {formatValue(tool.result)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default ToolExecutionDisplay;
