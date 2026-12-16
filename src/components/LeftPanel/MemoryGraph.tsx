import { KnowledgeNetwork } from "./KnowledgeNetwork";
import { useEffect, memo, useMemo, useRef, useState } from "react";
import {
  Minus,
  Plus,
  Scan,
  Pause,
  Play,
  Orbit,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { Memory } from "@/lib/workspaceStorage";
import type { Conversation } from "@/types/message";
import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import {
  MEMORY_CATEGORY_IDS,
  suggestedCategory,
  agentName,
  type MemoryCategory,
} from "./AgentMemorySources";
import "./memoryGraph.css";

export function candidateMemories(chats: Conversation[], saved: Memory[]) {
  const seen = new Set(saved.map((m) => m.body.trim()));
  const sources = new Set(saved.map((m) => m.source?.path));
  const captured = new Set<string>();
  const found: Memory[] = [];
  for (const chat of chats) {
    chat.messages.forEach((m, index) => {
      if (m.role !== "user" || !m.content || m.content.length > 2000) return;
      const body = m.content.trim(),
        path = "intentloom://chat/" + chat.id + "/" + m.id;
      if (sources.has(path)) captured.add(body);
      if (!body || seen.has(body) || sources.has(path)) return;
      const category = suggestedCategory(body);
      if (!category) return;
      seen.add(body);
      found.push({
        id: path,
        title: body.split("\n")[0].slice(0, 45),
        category,
        body,
        source: {
          title: chat.name,
          path,
          agent: m.agentId || chat.metadata?.agentId || "claude",
          message: index + 1,
        },
      });
    });
  }
  return found.filter((m) => !captured.has(m.body));
}
const clusters = [
  [293, 156, 113, 103, "#51e7ff"],
  [473, 143, 649, 93, "#b79aff"],
  [511, 261, 662, 265, "#ff9ac6"],
  [283, 294, 99, 318, "#52efbf"],
  [422, 358, 621, 408, "#ffbc72"],
  [238,221,92,207,"#f8d66f"],
  [492,338,669,344,"#71b9ff"],
  [533,204,663,182,"#fb9278"],
  [335,355,125,405,"#8ee88a"],
] as const;
export const memoryColor = (id: MemoryCategory = "other") =>
  clusters[MEMORY_CATEGORY_IDS.indexOf(id)]?.[4] ?? "#92a6c9";

// Deterministic decorative cortex. Only the labelled hubs and the connected
// nodes in the foreground represent records.
const Cortex = memo(function Cortex() {
  const mesh = useMemo(() => {
    let seed = 1001;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const paths = ["", "", "", ""],
      dots = ["", "", "", ""];
    const points: number[][] = [];
    for (let i = 0; i < 7600; i++) {
      const u = rand() * Math.PI * 2,
        v = Math.acos(2 * rand() - 1);
      const a = Math.sin(v) * Math.cos(u),
        b = Math.cos(v),
        z = Math.sin(v) * Math.sin(u);
      const ripple =
        Math.sin(10 * a + 3 * Math.sin(5 * b) + z * 3) *
        Math.cos(b * 12 + Math.sin(a * 6) + z * 3);
      const radius = 1 + ripple * 0.05 + 0.026 * Math.sin(u * 7) * Math.sin(v);
      const x = +(
        7 +
        190 *
          Math.pow((1 + Math.cos(u)) * 0.5, 0.91) *
          Math.pow(Math.sin(v), 0.72) *
          radius *
          (1 - 0.12 * b) +
        3 * Math.sin(b * 15)
      ).toFixed(1);
      const y = +(
        209 +
        161 * b * radius +
        24 * Math.pow(Math.cos(u) * 0.5 + 0.5, 3) +
        9 * Math.sin(4 * a + z) * b
      ).toFixed(1);
      const layer = z < 0 ? 0 : ripple > 0.48 ? 3 : ripple > -0.12 ? 2 : 1;
      dots[layer] += "M" + x + " " + y + "h.1";
      if (i < 860) {
        for (const [px, py, pz] of points) {
          if ((x - px) ** 2 + (y - py) ** 2 + ((z - pz) * 48) ** 2 < 330)
            paths[layer] += "M" + x + " " + y + "L" + px + " " + py;
        }
        points.push([x, y, z]);
      }
    }
    return { paths, dots };
  }, []);
  return (
    <g pointerEvents="none">
      {[-1, 1].map((side) => (
        <g
          key={side}
          transform={"translate(380 4) scale(" + side + " 1)"}
          stroke={side < 0 ? "#51dfff" : "#ae90ff"}
          fill="none"
        >
          {mesh.paths.map((d, i) => (
            <path
              key={i}
              d={d}
              strokeWidth=".54"
              opacity={[0.08, 0.14, 0.26, 0.42][i]}
            />
          ))}
          {mesh.dots.map((d, i) => (
            <path
              key={i}
              d={d}
              strokeLinecap="round"
              strokeWidth={0.95 + i * 0.36}
              opacity={[0.18, 0.33, 0.63, 0.92][i]}
            />
          ))}
          {Array.from({ length: 17 }, (_, i) => (
            <path
              key={i}
              d={`M${15 + i * 3} 325 Q${i * 4} 375 ${3 + i} 426`}
              strokeWidth=".7"
              opacity=".35"
            />
          ))}
        </g>
      ))}
    </g>
  );
});

type Props = {
  memories: Memory[];
  collection?: Memory[];
  category: MemoryCategory | "";
  filter: (c: MemoryCategory | "") => void;
  open: (m: Memory) => void;
  candidate: boolean;
  highlight?: string;
};
const pageSize = 60;
export function MemoryGraph({
  memories,
  collection = memories,
  category,
  filter,
  open,
  candidate,
  highlight,
}: Props) {
  const { t } = useWorkspaceTranslation();
  const [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [paused, setPaused] = useState(false);
  const [hover, setHover] = useState<string>();
  const [network, setNetwork] = useState(true);
  const [revision, restart] = useState(0);
  const [page, setPage] = useState(0);
  const drag = useRef<{ x: number; y: number; scale: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    setPage(0);
    setHover(undefined);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [memories]);
  const pages = Math.max(1, Math.ceil(memories.length / pageSize));
  const current = Math.min(page, pages - 1);
  const focus = hover ?? highlight;
  const match = memories.findIndex((m) => m.id === focus);
  const offset =
    (match < 0 ? current : Math.floor(match / pageSize)) * pageSize;
  const shown = useMemo(
    () => memories.slice(offset, offset + pageSize),
    [memories, offset],
  );
  const counts = MEMORY_CATEGORY_IDS.map(
    (id) => collection.filter((m) => (m.category ?? "other") === id).length,
  );
  const index = clusters.map(()=>0);
  const nodes = shown.map((memory) => {
    const group = Math.max(
      0,
      MEMORY_CATEGORY_IDS.indexOf(memory.category ?? "other"),
    );
    const [cx, cy, , , color] = clusters[group];
    const n = index[group]++,
      angle = n * 2.39996 + group * 1.3,
      radius = 29 + Math.sqrt(n) * 10;
    return {
      memory,
      color,
      cx,
      cy,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  });
  const selected = nodes.find((n) => n.memory.id === focus);
  const origin = (m: Memory) => {
    const path = m.source?.path;
    return path?.startsWith("intentloom://chat/")
      ? path.slice(0, path.lastIndexOf("/"))
      : path;
  };
  const sameSource = (a: Memory, b: Memory) =>
    !!a.source?.path &&
    origin(a) === origin(b) &&
    a.source.agent === b.source?.agent;
  const related = (m: Memory) => !!selected && sameSource(selected.memory, m);
  const reset = () => {
    restart((n) => n + 1);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  const scale = (by: number) =>
    setZoom((z) => Math.min(3, Math.max(0.8, z + by)));
  return (
    <section
      aria-label={t("graph.title")}
      className={"mind-map" + (paused ? " still" : "")}
    >
      <header>
        <div>
          <Orbit size={18} />
          <button
            className="net-mode"
            data-active={network}
            onClick={() => {
              setNetwork(true);
              reset();
            }}
          >
            {t("graph.network")}
          </button>
          <button
            className="net-mode"
            data-active={!network}
            onClick={() => {
              setNetwork(false);
              reset();
            }}
          >
            {t("graph.title")}
          </button>
          <span>
            {t(candidate ? "graph.pending" : "graph.saved", {
              count: collection.length,
            })}
            {memories.length !== collection.length && " · " + t("graph.matches", { count: memories.length })}
          </span>
        </div>
        <div>
          {pages > 1 && (
            <>
              <button
                disabled={!current}
                onClick={() => setPage(current - 1)}
                aria-label={t("graph.prev")}
              >
                <ChevronLeft />
              </button>
              {offset / pageSize + 1}/{pages}
              <button
                disabled={current + 1 === pages}
                onClick={() => setPage(current + 1)}
                aria-label={t("graph.next")}
              >
                <ChevronRight />
              </button>
            </>
          )}
          <button
            title={t(paused ? "graph.play" : "graph.pause")}
            onClick={() => setPaused(!paused)}
          >
            {paused ? <Play /> : <Pause />}
          </button>
          <button title={t("graph.less")} onClick={() => scale(-0.2)}>
            <Minus />
          </button>
          <button title={t("graph.more")} onClick={() => scale(0.2)}>
            <Plus />
          </button>
          <button title={t("graph.reset")} onClick={reset}>
            <Scan />
          </button>
        </div>
      </header>
      <svg
        className="mind-space"
        viewBox="0 0 760 470"
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[role=button]")) return;
          const rect = e.currentTarget.getBoundingClientRect(),
            scale = Math.max(760 / rect.width, 470 / rect.height);
          drag.current = {
            x: e.clientX * scale - pan.x,
            y: e.clientY * scale - pan.y,
            scale,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d)
            setPan({
              x: Math.max(-350, Math.min(350, e.clientX * d.scale - d.x)),
              y: Math.max(-210, Math.min(210, e.clientY * d.scale - d.y)),
            });
        }}
        onLostPointerCapture={() => (drag.current = undefined)}
        onDoubleClick={reset}
      >
        <g
          transform={`translate(${380 + pan.x} ${235 + pan.y}) scale(${zoom}) translate(-380 -235)`}
        >
          {network ? (
            <KnowledgeNetwork
              key={revision}
              memories={shown}
              counts={counts}
              candidate={candidate}
              category={category}
              filter={filter}
              open={open}
              focus={focus}
              hover={setHover}
              reset={reset}
              paused={paused}
            />
          ) : (
            <>
              <g fill="none" stroke="#739bda" opacity=".26">
                <ellipse
                  cx="380"
                  cy="230"
                  rx="319"
                  ry="150"
                  transform="rotate(-17 380 230)"
                  strokeDasharray="3 8"
                />
                <ellipse
                  cx="380"
                  cy="230"
                  rx="321"
                  ry="147"
                  transform="rotate(18 380 230)"
                  strokeDasharray="1 5"
                />
              </g>
              <Cortex />
              {clusters.map(([x, y, lx, ly, color], i) => {
                const id = MEMORY_CATEGORY_IDS[i],
                  active = category === id;
                return (
                  <g
                    key={id}
                    style={{ color }}
                    opacity={category && !active ? 0.52 : 1}
                  >
                    <path
                      d={`M${x} ${y} Q380 200 380 254`}
                      fill="none"
                      stroke={color}
                      strokeWidth="1.3"
                      strokeDasharray="2 5"
                      className="mind-stream"
                    />
                    <path
                      d={`M${x} ${y} L${(lx + x) / 2} ${ly} H${lx}`}
                      fill="none"
                      stroke={color}
                      opacity=".62"
                    />
                    <g
                      role="button"
                      tabIndex={0}
                      aria-pressed={active}
                      aria-label={t("memory.category." + id) + " " + counts[i]}
                      onClick={() => {
                        filter(active ? "" : id);
                        reset();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          filter(active ? "" : id);
                          reset();
                        }
                      }}
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={18}
                        fill={color}
                        opacity=".13"
                        className="mind-pulse"
                        style={{ animationDelay: -i * 0.45 + "s" }}
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r={10}
                        stroke={color}
                        fill="#101938"
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r={5}
                        fill={color}
                        className="mind-light"
                      />
                      <rect
                        x={lx - 70}
                        y={ly - 18}
                        width="140"
                        height="36"
                        rx="12"
                        stroke={color}
                        strokeOpacity={active ? 1 : 0.43}
                        fill="#0b152c"
                      />
                      <text
                        x={lx}
                        y={ly + 5}
                        textAnchor="middle"
                        fill={color}
                        fontSize="14"
                      >
                        {t("memory.category." + id)} · {counts[i]}
                      </text>
                    </g>
                  </g>
                );
              })}
              {nodes.map((n, i) => {
                if (selected) return null;
                const peer = nodes
                  .slice(0, i)
                  .find((other) => sameSource(n.memory, other.memory));
                return peer ? (
                  <path
                    key={n.memory.id}
                    d={`M${n.x} ${n.y} Q380 230 ${peer.x} ${peer.y}`}
                    fill="none"
                    stroke="#eef6ff"
                    strokeOpacity=".54"
                    strokeDasharray="4 4"
                  />
                ) : null;
              })}
              {nodes.map((n) => (
                <g
                  key={n.memory.id}
                  opacity={
                    selected && n !== selected && !related(n.memory) ? 0.28 : 1
                  }
                >
                  <line
                    x1={n.cx}
                    y1={n.cy}
                    x2={n.x}
                    y2={n.y}
                    stroke={n.color}
                    opacity=".84"
                  />
                  {selected && selected !== n && related(n.memory) && (
                    <line
                      x1={selected.x}
                      y1={selected.y}
                      x2={n.x}
                      y2={n.y}
                      stroke="white"
                      strokeDasharray="3 4"
                    />
                  )}
                  <g
                    role="button"
                    aria-label={n.memory.title}
                    tabIndex={0}
                    onFocus={() => setHover(n.memory.id)}
                    onBlur={() => setHover(undefined)}
                    onMouseEnter={() => setHover(n.memory.id)}
                    onMouseLeave={() => setHover(undefined)}
                    onClick={() => open(n.memory)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        open(n.memory);
                      }
                    }}
                  >
                    <circle cx={n.x} cy={n.y} r="10" fill="transparent" />
                    <circle
                      className="mind-light"
                      cx={n.x}
                      cy={n.y}
                      r={n === selected ? 8 : 5}
                      stroke={n.color}
                      strokeWidth="2"
                      fill={candidate ? "#091227" : "white"}
                      style={{ color: n.color }}
                    />
                  </g>
                </g>
              ))}
            </>
          )}
        </g>
      </svg>
      <footer>
        {selected ? (
          <>
            <strong>{selected.memory.title}</strong>
            <span>
              {selected.memory.source
                ? agentName(selected.memory.source.agent)
                : t("graph.manual")}{" "}
              ·{" "}
              {t("graph.same", {
                count: nodes.filter((n) => n !== selected && related(n.memory))
                  .length,
              })}
            </span>
          </>
        ) : (
          <span>
            {t(
              candidate
                ? "graph.review"
                : network
                  ? "graph.drag"
                  : collection.length
                    ? "graph.hint"
                    : "graph.empty",
            )}
          </span>
        )}
      </footer>
    </section>
  );
}
