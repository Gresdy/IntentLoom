import { useEffect, useMemo, useRef, useReducer } from "react";
import {
  forceSimulation,
  forceManyBody,
  forceLink,
  forceCollide,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import { Brain } from "lucide-react";
import type { Memory } from "@/lib/workspaceStorage";
import { useWorkspaceTranslation } from "@/hooks/useWorkspaceTranslation";
import { MEMORY_CATEGORY_IDS, type MemoryCategory } from "./AgentMemorySources";

type Node = SimulationNodeDatum & {
  key: string;
  x: number;
  y: number;
  ax: number;
  ay: number;
  color: string;
  memory?: Memory;
  category?: MemoryCategory;
  title?: string;
};
type Edge = { source: Node; target: Node; kind: "group" | "source" | "tag" };
const colors = ["#51e7ff", "#b79aff", "#ff9ac6", "#52efbf", "#ffbc72","#f8d66f","#71b9ff","#fb9278","#8ee88a"];
export function networkData(memories: Memory[]) {
  const nodes: Node[] = [],
    links: Edge[] = [];
  function add(
    key: string,
    x: number,
    y: number,
    color: string,
    extra: Partial<Node> = {},
  ) {
    const n: Node = { key, x, y, ax: x, ay: y, color, ...extra };
    nodes.push(n);
    return n;
  }
  const center = add("core", 380, 232, "#92caff");
  const hubs = MEMORY_CATEGORY_IDS.map((category, i) => {
    const a = (i * Math.PI * 2) / MEMORY_CATEGORY_IDS.length - 2.17;
    const hub = add(
      category,
      380 + 210 * Math.cos(a),
      220 + 139 * Math.sin(a),
      colors[i],
      { category },
    );
    links.push({ source: center, target: hub, kind: "group" });
    return hub;
  });
  const groups = new Map<string, Node[]>();
  const counts = hubs.map(() => 0);
  memories.forEach((memory) => {
    const i = Math.max(
      0,
      MEMORY_CATEGORY_IDS.indexOf(memory.category ?? "other"),
    );
    const hub = hubs[i],
      n = counts[i]++,
      a = n * 2.4 + i * 1.8;
    const node = add(
      "note:" + memory.id,
      hub.x + 74 * Math.cos(a),
      hub.y + 66 * Math.sin(a),
      hub.color,
      { memory },
    );
    links.push({ source: hub, target: node, kind: "group" });
    const keys = new Set<string>();
    if (memory.source?.path) {
      const { path, agent } = memory.source;
      keys.add(
        "source:" +
          agent +
          ":" +
          (path.startsWith("intentloom://chat/")
            ? path.slice(0, path.lastIndexOf("/"))
            : path),
      );
    }
    for (const hit of (memory.title + " " + memory.body).matchAll(
      /(?:^|\s)(#[\p{L}\p{N}_-]{1,30})/gu,
    )) {
      if (keys.size >= 7) break;
      keys.add(hit[1].toLowerCase());
    }
    keys.forEach((k) => {
      const group = groups.get(k) ?? [];
      group.push(node);
      groups.set(k, group);
    });
  });
  let tags = 0;
  groups.forEach((members, key) => {
    if (members.length < 2) return;
    if (key.startsWith("#")) {
      if (tags++ >= 18) return;
      const tag = add(
        key,
        380 + 110 * Math.cos(tags * 2.4),
        230 + 90 * Math.sin(tags * 2.4),
        "#ffdb85",
        { title: key },
      );
      members.forEach((target) =>
        links.push({ source: tag, target, kind: "tag" }),
      );
    } else
      members
        .slice(1)
        .forEach((target) =>
          links.push({ source: members[0], target, kind: "source" }),
        );
  });
  return { nodes, links };
}
type Props = {
  memories: Memory[];
  filter: (id: MemoryCategory | "") => void;
  category: MemoryCategory | "";
  counts: number[];
  open: (m: Memory) => void;
  focus?: string;
  hover: (id?: string) => void;
  candidate: boolean;
  paused: boolean;
  reset: () => void;
};
export function KnowledgeNetwork({
  memories,
  filter,
  category,
  counts,
  open,
  focus,
  hover,
  candidate,
  paused,
  reset,
}: Props) {
  const { t } = useWorkspaceTranslation();
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const graph = useMemo(() => networkData(memories), [memories]);
  const { nodes, links } = graph;
  const sim = useRef<ReturnType<typeof forceSimulation<Node>> | null>(null);
  const drag = useRef<{
    n: Node;
    x: number;
    y: number;
    px: number;
    py: number;
    pointer: number;
    moved: boolean;
  } | null>(null);
  const active = useRef<string | undefined>(undefined);
  const pinned = useRef<string | undefined>(undefined);
  const selected = focus ? "note:" + focus : (active.current ?? pinned.current);
  const adjacent = new Set([selected]);
  for (const e of links)
    if (e.source.key === selected || e.target.key === selected) {
      adjacent.add(e.source.key);
      adjacent.add(e.target.key);
    }
  useEffect(() => {
    const simulation = forceSimulation(nodes)
      .force("charge", forceManyBody().strength(-85))
      .force(
        "links",
        forceLink<Node, Edge>(links)
          .distance((e) =>
            e.source.key === "core" ? 172 : e.kind === "group" ? 79 : 115,
          )
          .strength((e) => (e.kind === "group" ? 0.35 : 0.075)),
      )
      .force(
        "space",
        forceCollide<Node>()
          .radius((n) => (n.category ? 48 : n.memory ? 19 : 34))
          .iterations(2),
      )
      .force(
        "x",
        forceX<Node>((n) => n.ax).strength((n) => (n.memory ? 0.04 : 0.16)),
      )
      .force(
        "y",
        forceY<Node>((n) => n.ay).strength((n) => (n.memory ? 0.05 : 0.18)),
      )
      .alphaDecay(0.055)
      .stop();
    const draw = () => {
      for (const n of nodes) {
        n.x = Math.max(60, Math.min(700, n.x));
        n.y = Math.max(34, Math.min(420, n.y));
      }
      redraw();
    };
    sim.current = simulation;
    if (!paused) simulation.tick(35);
    draw();
    simulation.on("tick", draw);
    if (
      !paused &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      simulation.restart();
    return () => {
      simulation.stop();
      sim.current = null;
      drag.current = null;
      active.current = undefined;
    };
  }, [graph, paused]);
  function point(e: React.PointerEvent<SVGGElement>) {
    const matrix = e.currentTarget.parentElement as unknown as SVGGElement;
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.getScreenCTM()!.inverse(),
    );
  }
  function activate(n: Node) {
    if (n.memory) open(n.memory);
    else if (n.category) filter(category === n.category ? "" : n.category);
    else if (n.title) {
      pinned.current = pinned.current === n.key ? undefined : n.key;
      redraw();
    } else reset();
  }
  function finish(e: React.PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      d.n.ax = d.n.x;
      d.n.ay = d.n.y;
    }
    d.n.fx = null;
    d.n.fy = null;
    if (d.moved) sim.current?.nodes(nodes);
    sim.current?.alphaTarget(0);
    active.current = undefined;
    hover(undefined);
    redraw();
  }
  return (
    <g className="knowledge-net">
      <g pointerEvents="none">
        {[78, 146, 215].map((r) => (
          <circle
            key={r}
            cx="380"
            cy="232"
            r={r}
            stroke="#8db4ff"
            strokeOpacity=".12"
            fill="none"
            strokeDasharray="1 6"
          />
        ))}
        {links.map(({ source: a, target: b, kind }, i) => {
          const hot = selected === a.key || selected === b.key;
          const path = `M${a.x} ${a.y} Q${(a.x + b.x) / 2 + (b.y - a.y) * 0.09} ${(a.y + b.y) / 2 - (b.x - a.x) * 0.09} ${b.x} ${b.y}`;
          return (
            <g key={i} opacity={selected && !hot ? 0.1 : hot ? 0.98 : 0.64}>
              <path
                d={path}
                fill="none"
                stroke={
                  kind === "source"
                    ? "#fff"
                    : kind === "tag"
                      ? a.color
                      : b.color
                }
                strokeWidth={hot ? 2 : 1.1}
                strokeDasharray={kind === "source" ? "4 5" : undefined}
              />
              {(hot || a.key === "core") && (
                <path
                  className="net-signal"
                  d={path}
                  fill="none"
                  stroke="white"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeDasharray="2 240"
                  style={{ animationDelay: -i * 0.47 + "s" }}
                />
              )}
            </g>
          );
        })}
      </g>
      {nodes.map((n) => {
        const i = hubsIndex(n),
          color = n.color,
          core = n.key === "core",
          radius = core ? 29 : n.category ? 17 : 8;
        const label = n.category
          ? t("memory.category." + n.category) + " · " + counts[i]
          : (n.memory?.title ?? n.title ?? t("graph.reset"));
        const hot = selected === n.key;
        const show =
          !n.memory || hot || adjacent.has(n.key) || memories.length <= 22;
        return (
          <g
            key={n.key}
            role="button"
            tabIndex={0}
            aria-label={label}
            aria-pressed={n.category ? category === n.category : undefined}
            transform={`translate(${n.x} ${n.y})`}
            style={{ color, cursor: "grab" }}
            opacity={selected && !adjacent.has(n.key) ? 0.23 : 1}
            onPointerDown={(e) => {
              if (e.button !== 0 || drag.current) return;
              const p = point(e);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                n,
                x: n.x - p.x,
                y: n.y - p.y,
                px: e.clientX,
                py: e.clientY,
                pointer: e.pointerId,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.pointer !== e.pointerId || d.n !== n) return;
              if (
                !d.moved &&
                Math.hypot(e.clientX - d.px, e.clientY - d.py) < 4
              )
                return;
              d.moved = true;
              const p = point(e);
              n.fx = n.x = Math.max(60, Math.min(700, p.x + d.x));
              n.fy = n.y = Math.max(34, Math.min(420, p.y + d.y));
              if (!paused) sim.current?.alphaTarget(0.25).restart();
              redraw();
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              if (!d || d.pointer !== e.pointerId) return;
              finish(e);
              if (!d.moved) activate(n);
            }}
            onLostPointerCapture={finish}
            onPointerCancel={finish}
            onMouseEnter={() => {
              if (!drag.current) {
                active.current = n.key;
                hover(n.memory?.id);
                redraw();
              }
            }}
            onMouseLeave={() => {
              if (!drag.current) {
                active.current = undefined;
                hover(undefined);
                redraw();
              }
            }}
            onFocus={() => hover(n.memory?.id)}
            onBlur={() => hover(undefined)}
            onClick={(e) => {
              if (e.detail === 0) activate(n);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                activate(n);
              }
            }}
          >
            <title>{label}</title>
            <circle
              r={radius + 10}
              fill={color}
              opacity={hot ? 0.32 : 0.09}
              className={core ? "mind-pulse" : ""}
            />
            <circle
              r={radius}
              stroke={color}
              strokeWidth={hot ? 2.8 : 1.6}
              fill={n.memory && !candidate ? color : "#0a1732"}
              className="mind-light"
            />
            {core ? (
              <Brain x={-16} y={-16} width={32} height={32} />
            ) : n.category ? (
              <text textAnchor="middle" y={5} fontSize={14} fill={color}>
                {counts[i]}
              </text>
            ) : (
              <circle r={3} fill="white" />
            )}
            {!core && show && (
              <text
                className="net-label"
                textAnchor="middle"
                y={radius + 17}
                fill={n.memory ? "#eff5ff" : color}
              >
                {n.category
                  ? t("memory.category." + n.category)
                  : label.length > 11
                    ? label.slice(0, 10) + "…"
                    : label}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
function hubsIndex(node: Node) {
  return node.category ? MEMORY_CATEGORY_IDS.indexOf(node.category) : -1;
}
