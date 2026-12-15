import type { ParsedChunk } from "./streamChunkParser";

export interface TraceCall {
  startedAt: number;
  firstTextAt?: number;
  endedAt?: number;
  text?: string;
  tools: string[];
}
export interface TurnTrace {
  model?: string;
  availableTools?: string[];
  nextStart?: number;
  workspace?: string;
  endedAt?: number;
  calls: TraceCall[];
}

// Only retain visible answer segments and tool references. Raw CLI envelopes
// can include credentials, and are never stored as trace events.
export function recordTrace(
  trace: TurnTrace,
  chunk: ParsedChunk,
  now: number,
): TurnTrace {
  const calls = [...trace.calls];
  const last = calls[calls.length - 1];
  if (chunk.kind === "tool_response") return { ...trace, nextStart: now };
  if (chunk.kind !== "text" && chunk.kind !== "tool_call") return trace;
  if (
    chunk.kind === "tool_call" &&
    calls.some((c) => c.tools.includes(chunk.tool.id))
  )
    return chunk.tool.status === "completed" || chunk.tool.status === "error"
      ? { ...trace, nextStart: now }
      : trace;
  const next = trace.nextStart;
  const call: TraceCall =
    next != null ? { startedAt: next, tools: [] } : { ...last };
  if (chunk.kind === "text") {
    call.firstTextAt ??= now;
    call.text =
      chunk.mode === "snapshot" ? chunk.text : (call.text ?? "") + chunk.text;
  } else {
    call.tools = [...call.tools, chunk.tool.id];
    call.endedAt = now;
  }
  if (next != null) calls.push(call);
  else calls[calls.length - 1] = call;
  return {
    ...trace,
    calls,
    nextStart:
      chunk.kind === "tool_call" &&
      ["completed", "error"].includes(chunk.tool.status)
        ? now
        : undefined,
  };
}
