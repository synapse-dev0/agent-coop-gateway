"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  GitBranch,
  Layers,
  LayoutGrid,
  Link2,
  LocateFixed,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Play,
  RefreshCw,
  Route,
  Send,
  Split,
  Unlock,
  User as UserIcon,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  Member,
  Project,
  TaskDagEdge,
  TaskDagNode,
  TaskDagOut,
  TaskItem,
} from "@/lib/types";

interface Props {
  project: Project;
  tasks: TaskItem[];
  members: Member[];
  refreshTick?: number;
  onPublish: (task: TaskItem) => Promise<void> | void;
  onClaim: (task: TaskItem) => Promise<void> | void;
  onReleaseLease: (task: TaskItem) => Promise<void> | void;
  onOpenDependencies: (task: TaskItem) => void;
  onOpenDiscussion: (task: TaskItem) => void;
  onOpenSubmit: (task: TaskItem) => void;
  onOpenCreateSubtask: (task: TaskItem) => void;
}

interface Point {
  x: number;
  y: number;
}

interface PositionedNode extends TaskDagNode {
  x: number;
  y: number;
}

interface EdgePathResult {
  d: string;
  labelPoint: Point;
}

const NODE_W = 296;
const NODE_H = 122;
const COL_GAP = 128;
const ROW_GAP = 40;
const PAD_X = 56;
const PAD_Y = 56;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.0;

const PRIORITY_CLASSES: Record<string, string> = {
  low: "bg-zinc-100 text-zinc-600 border-zinc-200",
  medium: "bg-sky-50 text-sky-700 border-sky-200",
  high: "bg-amber-50 text-amber-800 border-amber-200",
  urgent: "bg-rose-50 text-rose-700 border-rose-200",
};

const SVG_STATUS_STYLE: Record<
  TaskItem["status"],
  { accent: string; pillBg: string; pillBorder: string; pillText: string }
> = {
  draft: { accent: "#a1a1aa", pillBg: "#f4f4f5", pillBorder: "#e4e4e7", pillText: "#52525b" },
  blocked: { accent: "#f59e0b", pillBg: "#fffbeb", pillBorder: "#fde68a", pillText: "#92400e" },
  ready: { accent: "#0ea5e9", pillBg: "#f0f9ff", pillBorder: "#bae6fd", pillText: "#0369a1" },
  in_progress: { accent: "#3b82f6", pillBg: "#eff6ff", pillBorder: "#bfdbfe", pillText: "#1d4ed8" },
  in_review: { accent: "#f59e0b", pillBg: "#fffbeb", pillBorder: "#fde68a", pillText: "#92400e" },
  done: { accent: "#10b981", pillBg: "#ecfdf5", pillBorder: "#a7f3d0", pillText: "#047857" },
  rejected: { accent: "#f43f5e", pillBg: "#fff1f2", pillBorder: "#fecdd3", pillText: "#be123c" },
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getLayoutStorageKey(projectId: string): string {
  return `acg_dag_layout_${projectId}`;
}

function loadSavedPositions(projectId: string): Record<string, Point> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(getLayoutStorageKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, Point> = {};
    for (const [id, pt] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        pt &&
        typeof pt === "object" &&
        typeof (pt as Point).x === "number" &&
        typeof (pt as Point).y === "number" &&
        Number.isFinite((pt as Point).x) &&
        Number.isFinite((pt as Point).y)
      ) {
        out[id] = { x: (pt as Point).x, y: (pt as Point).y };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function savePositions(projectId: string, positions: Record<string, Point>): void {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(positions).length === 0) {
      window.localStorage.removeItem(getLayoutStorageKey(projectId));
    } else {
      window.localStorage.setItem(getLayoutStorageKey(projectId), JSON.stringify(positions));
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function clearSavedPositions(projectId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(getLayoutStorageKey(projectId));
  } catch {
    // Ignore storage errors
  }
}

function charVisualUnits(ch: string): number {
  return ch.charCodeAt(0) > 255 ? 1.85 : 1;
}

function measureUnits(text: string): number {
  let acc = 0;
  for (const ch of text) {
    acc += charVisualUnits(ch);
  }
  return acc;
}

function truncateUnits(text: string, maxUnits: number): string {
  let acc = 0;
  let out = "";
  for (const ch of text) {
    const u = charVisualUnits(ch);
    if (acc + u > maxUnits - 1.5) {
      return `${out}…`;
    }
    acc += u;
    out += ch;
  }
  return out;
}

function wrapTitleLines(title: string, maxUnitsPerLine = 32): [string, string | null] {
  let line1 = "";
  let units = 0;
  let splitIdx = title.length;
  const chars = Array.from(title);

  for (let i = 0; i < chars.length; i += 1) {
    const u = charVisualUnits(chars[i]);
    if (units + u > maxUnitsPerLine) {
      splitIdx = i;
      break;
    }
    units += u;
    line1 += chars[i];
  }

  if (splitIdx >= chars.length) {
    return [line1, null];
  }

  const rest = chars.slice(splitIdx).join("");
  return [line1, truncateUnits(rest, maxUnitsPerLine)];
}

function cubicPointAtHalf(p0: Point, p1: Point, p2: Point, p3: Point): Point {
  return {
    x: 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x,
    y: 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y,
  };
}

function buildEdgePath(
  edge: TaskDagEdge,
  src: PositionedNode,
  tgt: PositionedNode
): EdgePathResult {
  if (edge.edge_type === "conflict") {
    if (Math.abs(src.x - tgt.x) < NODE_W * 0.6) {
      const upper = src.y <= tgt.y ? src : tgt;
      const lower = src.y <= tgt.y ? tgt : src;
      const p0: Point = { x: upper.x + NODE_W - 2, y: upper.y + NODE_H * 0.65 };
      const p3: Point = { x: lower.x + NODE_W - 2, y: lower.y + NODE_H * 0.35 };
      const arcOffset = Math.max(64, Math.abs(p3.y - p0.y) * 0.32);
      const p1: Point = { x: p0.x + arcOffset, y: p0.y };
      const p2: Point = { x: p3.x + arcOffset, y: p3.y };
      return {
        d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
        labelPoint: cubicPointAtHalf(p0, p1, p2, p3),
      };
    }

    const left = src.x <= tgt.x ? src : tgt;
    const right = src.x <= tgt.x ? tgt : src;
    const p0: Point = { x: left.x + NODE_W * 0.65, y: left.y + 2 };
    const p3: Point = { x: right.x + NODE_W * 0.35, y: right.y + 2 };
    const lift = Math.max(46, Math.abs(p3.x - p0.x) * 0.18);
    const p1: Point = { x: p0.x, y: Math.min(p0.y, p3.y) - lift };
    const p2: Point = { x: p3.x, y: Math.min(p0.y, p3.y) - lift };
    return {
      d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
      labelPoint: cubicPointAtHalf(p0, p1, p2, p3),
    };
  }

  if (edge.edge_type === "hierarchy" && Math.abs(src.x - tgt.x) < 40) {
    const p0: Point = { x: src.x, y: src.y + NODE_H * 0.55 };
    const p3: Point = { x: tgt.x - 6, y: tgt.y + NODE_H * 0.45 };
    const arc = Math.max(46, Math.abs(p3.y - p0.y) * 0.24);
    const p1: Point = { x: p0.x - arc, y: p0.y };
    const p2: Point = { x: p3.x - arc, y: p3.y };
    return {
      d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
      labelPoint: cubicPointAtHalf(p0, p1, p2, p3),
    };
  }

  if (src.x + NODE_W * 0.85 >= tgt.x) {
    // Back-edge or same-layer dependency fallback (cycle safety)
    const p0: Point = { x: src.x + NODE_W * 0.5, y: src.y };
    const p3: Point = { x: tgt.x + NODE_W * 0.5, y: tgt.y - 6 };
    const lift = Math.max(64, Math.abs(p0.x - p3.x) * 0.24 + 40);
    const p1: Point = { x: p0.x, y: Math.min(p0.y, p3.y) - lift };
    const p2: Point = { x: p3.x, y: Math.min(p0.y, p3.y) - lift };
    return {
      d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
      labelPoint: cubicPointAtHalf(p0, p1, p2, p3),
    };
  }

  // Standard left-to-right dependency or cross-column hierarchy Bezier curve
  const p0: Point = { x: src.x + NODE_W, y: src.y + NODE_H / 2 };
  const p3: Point = { x: tgt.x - 6, y: tgt.y + NODE_H / 2 };
  const dx = Math.max(58, (p3.x - p0.x) * 0.48);
  const p1: Point = { x: p0.x + dx, y: p0.y };
  const p2: Point = { x: p3.x - dx, y: p3.y };
  return {
    d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`,
    labelPoint: cubicPointAtHalf(p0, p1, p2, p3),
  };
}

export default function TaskDagCanvas({
  project,
  tasks,
  members,
  refreshTick = 0,
  onPublish,
  onClaim,
  onReleaseLease,
  onOpenDependencies,
  onOpenDiscussion,
  onOpenSubmit,
  onOpenCreateSubtask,
}: Props) {
  const { locale, t, getStatusMeta } = useI18n();

  const canManage = project.my_permissions.includes("task:manage");
  const canPublish = project.my_permissions.includes("task:publish");
  const canClaim = project.my_permissions.includes("task:claim");
  const canSubmit = project.my_permissions.includes("task:submit");
  const canRelease = project.my_permissions.includes("task:release_lease");

  const [dag, setDag] = useState<TaskDagOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [showHierarchy, setShowHierarchy] = useState(true);
  const [highlightCriticalPath, setHighlightCriticalPath] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [pointerActive, setPointerActive] = useState(false);
  const [nodePositions, setNodePositions] = useState<Record<string, Point>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);

  const hasLoadedRef = useRef(false);
  const hasAutoFitRef = useRef<string | null>(null);
  const hasToggledMaximizeRef = useRef(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const nodePositionsRef = useRef<Record<string, Point>>({});
  const dragStateRef = useRef<{
    mode: "none" | "pan" | "node";
    nodeId: string | null;
    moved: boolean;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
    originNodeX: number;
    originNodeY: number;
    zoomAtStart: number;
  }>({
    mode: "none",
    nodeId: null,
    moved: false,
    startX: 0,
    startY: 0,
    originPanX: 0,
    originPanY: 0,
    originNodeX: 0,
    originNodeY: 0,
    zoomAtStart: 1,
  });
  const suppressClickRef = useRef(false);

  useEffect(() => {
    nodePositionsRef.current = nodePositions;
  }, [nodePositions]);

  useEffect(() => {
    const saved = loadSavedPositions(project.id);
    setNodePositions(saved);
    nodePositionsRef.current = saved;
  }, [project.id]);

  const fetchDag = useCallback(
    async (silent: boolean) => {
      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      try {
        const res = await apiFetch<TaskDagOut>(
          `/api/v1/projects/${project.id}/tasks/dag?include_drafts=${
            includeDrafts ? "true" : "false"
          }`
        );
        setDag(res);
        setErrorMsg(null);
        hasLoadedRef.current = true;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t("dag.loadFailed"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [project.id, includeDrafts, t]
  );

  useEffect(() => {
    hasLoadedRef.current = false;
    hasAutoFitRef.current = null;
  }, [project.id]);

  // Load on mount and auto-refresh whenever tasks / refreshTick / includeDrafts changes
  useEffect(() => {
    void fetchDag(hasLoadedRef.current);
  }, [fetchDag, tasks, refreshTick]);

  // Non-passive wheel zoom centered on cursor position
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    function handleWheel(e: WheelEvent) {
      e.preventDefault();
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.9;

      setZoom((prevZoom) => {
        const nextZoom = clamp(Number((prevZoom * factor).toFixed(3)), MIN_ZOOM, MAX_ZOOM);
        if (nextZoom === prevZoom) return prevZoom;
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: pointerX - (pointerX - prevPan.x) * ratio,
          y: pointerY - (pointerY - prevPan.y) * ratio,
        }));
        return nextZoom;
      });
    }

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [loading, dag?.nodes.length]);

  const taskMap = useMemo(() => new Map(tasks.map((tItem) => [tItem.id, tItem])), [tasks]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.user_id, m.display_name])), [members]);

  const defaultPositionedNodes = useMemo<PositionedNode[]>(() => {
    if (!dag) return [];
    return dag.nodes.map((node) => ({
      ...node,
      x: PAD_X + node.layer * (NODE_W + COL_GAP),
      y: PAD_Y + node.lane * (NODE_H + ROW_GAP),
    }));
  }, [dag]);

  const positionedNodes = useMemo<PositionedNode[]>(() => {
    return defaultPositionedNodes.map((node) => {
      const custom = nodePositions[node.id];
      return custom ? { ...node, x: custom.x, y: custom.y } : node;
    });
  }, [defaultPositionedNodes, nodePositions]);

  const hasCustomLayout = useMemo(
    () => positionedNodes.some((n) => Boolean(nodePositions[n.id])),
    [positionedNodes, nodePositions]
  );

  const orderedRenderNodes = useMemo<PositionedNode[]>(() => {
    if (!draggingNodeId) return positionedNodes;
    const dragged = positionedNodes.find((n) => n.id === draggingNodeId);
    if (!dragged) return positionedNodes;
    return [...positionedNodes.filter((n) => n.id !== draggingNodeId), dragged];
  }, [positionedNodes, draggingNodeId]);

  const nodeMap = useMemo(
    () => new Map(positionedNodes.map((n) => [n.id, n])),
    [positionedNodes]
  );

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null),
    [selectedNodeId, nodeMap]
  );

  const criticalPathSet = useMemo(
    () => new Set(dag?.summary.critical_path_task_ids ?? []),
    [dag]
  );

  const visibleEdges = useMemo(() => {
    if (!dag) return [];
    const filtered = dag.edges.filter((e) => showHierarchy || e.edge_type !== "hierarchy");
    const order: Record<TaskDagEdge["edge_type"], number> = {
      hierarchy: 0,
      dependency: 1,
      conflict: 2,
    };
    return [...filtered].sort((a, b) => order[a.edge_type] - order[b.edge_type]);
  }, [dag, showHierarchy]);

  const connectedToSelectedSet = useMemo(() => {
    if (!selectedNodeId) return null;
    const connected = new Set<string>([selectedNodeId]);
    for (const edge of visibleEdges) {
      if (edge.source === selectedNodeId) connected.add(edge.target);
      if (edge.target === selectedNodeId) connected.add(edge.source);
    }
    return connected;
  }, [selectedNodeId, visibleEdges]);

  const { canvasWidth, canvasHeight, layerColumns } = useMemo(() => {
    if (positionedNodes.length === 0) {
      return { canvasWidth: 960, canvasHeight: 500, layerColumns: [] as { layer: number; x: number }[] };
    }
    const maxLayer = Math.max(dag?.summary.max_layer ?? 0, ...positionedNodes.map((n) => n.layer));
    const maxLane = Math.max(0, ...positionedNodes.map((n) => n.lane));
    const width = Math.max(960, PAD_X * 2 + (maxLayer + 1) * NODE_W + maxLayer * COL_GAP);
    const height = Math.max(500, PAD_Y * 2 + (maxLane + 1) * NODE_H + maxLane * ROW_GAP);
    const cols = Array.from({ length: maxLayer + 1 }, (_, layer) => ({
      layer,
      x: PAD_X + layer * (NODE_W + COL_GAP),
    }));
    return { canvasWidth: width, canvasHeight: height, layerColumns: cols };
  }, [positionedNodes, dag]);

  const fitViewToCanvas = useCallback(
    (overrideNodes?: PositionedNode[]) => {
      const nodesToFit = overrideNodes ?? positionedNodes;
      const el = viewportRef.current;
      if (!el || nodesToFit.length === 0) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }

      const vw = el.clientWidth || 860;
      const vh = el.clientHeight || 580;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodesToFit) {
        if (node.x < minX) minX = node.x;
        if (node.y < minY) minY = node.y;
        if (node.x + NODE_W > maxX) maxX = node.x + NODE_W;
        if (node.y + NODE_H > maxY) maxY = node.y + NODE_H;
      }

      const contentW = Math.max(NODE_W, maxX - minX + PAD_X);
      const contentH = Math.max(NODE_H, maxY - minY + PAD_Y);
      const nextZoom = clamp(
        Number(Math.min((vw - 48) / contentW, (vh - 48) / contentH, 1).toFixed(2)),
        0.55,
        1.0
      );

      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      setZoom(nextZoom);
      setPan({
        x: vw / 2 - centerX * nextZoom,
        y: vh / 2 - centerY * nextZoom,
      });
    },
    [positionedNodes]
  );

  const handleAutoArrange = useCallback(() => {
    setNodePositions({});
    nodePositionsRef.current = {};
    clearSavedPositions(project.id);
    fitViewToCanvas(defaultPositionedNodes);
  }, [project.id, fitViewToCanvas, defaultPositionedNodes]);

  // Auto-fit once per project initial load so SSE refreshes never reset user pan/zoom
  useEffect(() => {
    if (loading || positionedNodes.length === 0) return;
    if (hasAutoFitRef.current === project.id) return;
    hasAutoFitRef.current = project.id;
    const frame = window.requestAnimationFrame(() => {
      fitViewToCanvas();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, positionedNodes.length, project.id, fitViewToCanvas]);

  // Lock body scroll & listen for Escape when maximized
  useEffect(() => {
    if (!isMaximized) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        hasToggledMaximizeRef.current = true;
        setIsMaximized(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isMaximized]);

  // Re-fit graph smoothly after maximize / restore size change
  useEffect(() => {
    if (!hasToggledMaximizeRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      fitViewToCanvas();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isMaximized, fitViewToCanvas]);

  const selectedConflictEdges = useMemo(() => {
    if (!selectedNode || !dag) return [];
    return dag.edges.filter(
      (e) =>
        e.edge_type === "conflict" &&
        (e.source === selectedNode.id || e.target === selectedNode.id)
    );
  }, [selectedNode, dag]);

  function getPriorityMeta(priority: string): { label: string; className: string } | null {
    const className = PRIORITY_CLASSES[priority];
    if (!className) return null;
    if (priority === "low") return { label: t("dag.priorityLow"), className };
    if (priority === "medium") return { label: t("dag.priorityMedium"), className };
    if (priority === "high") return { label: t("dag.priorityHigh"), className };
    if (priority === "urgent") return { label: t("dag.priorityUrgent"), className };
    return null;
  }

  function handleZoomBy(delta: number) {
    const el = viewportRef.current;
    const centerX = el ? el.clientWidth / 2 : 420;
    const centerY = el ? el.clientHeight / 2 : 260;

    setZoom((prevZoom) => {
      const nextZoom = clamp(Number((prevZoom + delta).toFixed(2)), MIN_ZOOM, MAX_ZOOM);
      if (nextZoom === prevZoom) return prevZoom;
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: centerX - (centerX - prevPan.x) * ratio,
        y: centerY - (centerY - prevPan.y) * ratio,
      }));
      return nextZoom;
    });
  }

  function handleMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    dragStateRef.current = {
      mode: "pan",
      nodeId: null,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
      originNodeX: 0,
      originNodeY: 0,
      zoomAtStart: zoom,
    };
    setPointerActive(true);
    setIsDragging(true);
  }

  function handleNodeMouseDown(e: React.MouseEvent<SVGGElement>, node: PositionedNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStateRef.current = {
      mode: "node",
      nodeId: node.id,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
      originNodeX: node.x,
      originNodeY: node.y,
      zoomAtStart: zoom || 1,
    };
    setPointerActive(true);
  }

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const state = dragStateRef.current;
    if (state.mode === "none") return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
      state.moved = true;
    }

    if (state.mode === "node" && state.nodeId) {
      if (!state.moved) return;
      const nodeId = state.nodeId;
      setDraggingNodeId((prev) => (prev === nodeId ? prev : nodeId));
      const scale = state.zoomAtStart || 1;
      const nextPoint = {
        x: Math.round(state.originNodeX + dx / scale),
        y: Math.round(state.originNodeY + dy / scale),
      };
      const nextPositions = {
        ...nodePositionsRef.current,
        [nodeId]: nextPoint,
      };
      nodePositionsRef.current = nextPositions;
      setNodePositions(nextPositions);
      return;
    }

    setPan({
      x: state.originPanX + dx,
      y: state.originPanY + dy,
    });
  }

  const handleMouseUp = useCallback(() => {
    const state = dragStateRef.current;
    if (state.mode === "none") return;
    if (state.moved) {
      if (state.mode === "node") {
        savePositions(project.id, nodePositionsRef.current);
      }
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
    dragStateRef.current.mode = "none";
    dragStateRef.current.nodeId = null;
    setPointerActive(false);
    setIsDragging(false);
    setDraggingNodeId(null);
  }, [project.id]);

  useEffect(() => {
    if (!pointerActive) return;
    function onWindowMouseUp() {
      handleMouseUp();
    }
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
    };
  }, [pointerActive, handleMouseUp]);

  const selectedFullTask = selectedNode ? taskMap.get(selectedNode.id) ?? null : null;
  const selectedStatusMeta = selectedNode ? getStatusMeta(selectedNode.status) : null;
  const selectedPriorityMeta = selectedNode ? getPriorityMeta(selectedNode.priority) : null;

  const parentBadgeLabel = t("dag.parentBadge");
  const conflictBadgeLabel = t("dag.conflictBadge");
  const criticalBadgeLabel = t("dag.criticalBadge");
  const parentPillW = locale === "en" ? 48 : 44;
  const conflictPillW = locale === "en" ? 54 : 44;
  const criticalPillW = locale === "en" ? 54 : 52;

  return (
    <div
      className={
        isMaximized
          ? "fixed inset-0 z-40 bg-white flex flex-col overflow-hidden"
          : "bg-white rounded-xl border border-zinc-200 overflow-hidden"
      }
    >
      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-zinc-200 bg-zinc-50/70 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Zoom & Pan Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => handleZoomBy(-0.15)}
                disabled={zoom <= MIN_ZOOM}
                className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-40 transition"
                title={t("dag.zoomOutTooltip")}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-xs font-mono font-medium text-zinc-700 min-w-[3.25rem] text-center tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => handleZoomBy(0.15)}
                disabled={zoom >= MAX_ZOOM}
                className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-40 transition"
                title={t("dag.zoomInTooltip")}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => fitViewToCanvas()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 transition"
              title={t("dag.fitViewTooltip")}
            >
              <LocateFixed className="w-3.5 h-3.5" />
              {t("dag.fitView")}
            </button>

            <button
              type="button"
              onClick={handleAutoArrange}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                hasCustomLayout
                  ? "bg-zinc-900 text-white border-zinc-900 hover:bg-zinc-800"
                  : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100"
              }`}
              title={t("dag.autoArrangeTooltip")}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {t("dag.autoArrange")}
            </button>

            <button
              type="button"
              onClick={() => void fetchDag(true)}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 transition"
              title={t("dag.refreshTooltip")}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {t("common.refresh")}
            </button>
          </div>

          {/* Toggle Switches */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIncludeDrafts((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                includeDrafts
                  ? "bg-zinc-900 text-white border-zinc-900"
                  : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100"
              }`}
            >
              {includeDrafts ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {t("dag.showDrafts")}
            </button>

            <button
              type="button"
              onClick={() => setShowHierarchy((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                showHierarchy
                  ? "bg-zinc-200/80 text-zinc-900 border-zinc-300"
                  : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {t("dag.hierarchyLines")}
            </button>

            <button
              type="button"
              onClick={() => setHighlightCriticalPath((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                highlightCriticalPath
                  ? "bg-amber-500 text-white border-amber-500"
                  : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100"
              }`}
            >
              <Route className="w-3.5 h-3.5" />
              {t("dag.criticalPathBtn")}
            </button>

            <button
              type="button"
              onClick={() => {
                hasToggledMaximizeRef.current = true;
                setIsMaximized((v) => !v);
              }}
              aria-pressed={isMaximized}
              title={isMaximized ? t("dag.exitMaximizeTooltip") : t("dag.maximizeTooltip")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                isMaximized
                  ? "bg-zinc-900 text-white border-zinc-900 hover:bg-zinc-800"
                  : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100"
              }`}
            >
              {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {isMaximized ? t("dag.exitMaximize") : t("dag.maximize")}
            </button>
          </div>
        </div>

        {/* Legend & Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200/70 text-[11px] text-zinc-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 h-0.5 bg-emerald-500 rounded" />
              <span>{t("dag.legendSatisfied")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 h-0.5 bg-zinc-500 rounded" />
              <span>{t("dag.legendPending")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 border-t-2 border-dashed border-rose-600" />
              <span className="text-rose-700 font-medium">{t("dag.legendConflict")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-5 border-t border-dashed border-zinc-400" />
              <span>{t("dag.legendHierarchy")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded border-2 border-amber-500 bg-amber-50" />
              <span>{t("dag.legendCritical")}</span>
            </span>
          </div>

          {dag && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700 font-medium tabular-nums">
                {t("dag.summaryNodes", {
                  total: dag.summary.total_nodes,
                  leaf: dag.summary.leaf_nodes,
                })}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700 font-medium tabular-nums">
                {t("dag.summaryDeps", { count: dag.summary.dependency_edges })}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border font-medium tabular-nums ${
                  dag.summary.conflict_edges > 0
                    ? "bg-rose-50 border-rose-200 text-rose-700"
                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                }`}
              >
                {t("dag.summaryConflicts", { count: dag.summary.conflict_edges })}
              </span>
              {dag.summary.has_cycle && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 text-white font-medium">
                  <AlertTriangle className="w-3 h-3" />
                  {t("dag.cycleDetected")}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-700 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void fetchDag(false)}
            className="font-medium underline hover:text-rose-900"
          >
            {t("common.retry")}
          </button>
        </div>
      )}

      {/* Main Split Body: SVG Canvas + Inline Right Inspector */}
      <div
        className={
          isMaximized
            ? "flex flex-col lg:flex-row flex-1 min-h-0"
            : "flex flex-col lg:flex-row min-h-[560px]"
        }
      >
        {/* Interactive Canvas Viewport */}
        <div
          ref={viewportRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onClick={() => {
            if (!suppressClickRef.current) {
              setSelectedNodeId(null);
            }
          }}
          className={`relative flex-1 overflow-hidden select-none bg-engineering-grid ${
            isMaximized ? "min-h-0 h-full" : "min-h-[540px] lg:h-[640px]"
          } ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        >
          {loading && !dag ? (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-zinc-500">
              {t("dag.loading")}
            </div>
          ) : positionedNodes.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-medium text-zinc-800">{t("dag.emptyTitle")}</p>
              <p className="text-xs text-zinc-500 mt-1">
                {includeDrafts ? t("dag.emptyWithDrafts") : t("dag.emptyNoDrafts")}
              </p>
            </div>
          ) : (
            <svg className="w-full h-full block" width="100%" height="100%">
              <defs>
                <marker
                  id="arrow-dep-ok"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#10b981" />
                </marker>
                <marker
                  id="arrow-dep-pending"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#71717a" />
                </marker>
                <marker
                  id="arrow-dep-selected"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#18181b" />
                </marker>
                <marker
                  id="arrow-dep-critical"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#f59e0b" />
                </marker>
                <marker
                  id="arrow-hierarchy"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#d4d4d8" />
                </marker>
                <filter id="dag-node-drag-shadow" x="-10%" y="-10%" width="120%" height="130%">
                  <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#09090b" floodOpacity="0.16" />
                </filter>
              </defs>

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Layer columns background guides */}
                {layerColumns.map((col) => (
                  <g key={`layer-col-${col.layer}`}>
                    <rect
                      x={col.x - 16}
                      y={14}
                      width={NODE_W + 32}
                      height={canvasHeight - 28}
                      rx={12}
                      fill="#f4f4f5"
                      fillOpacity={hasCustomLayout ? 0.28 : 0.55}
                      stroke="#e4e4e7"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={col.x + NODE_W / 2}
                      y={34}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={600}
                      fill="#71717a"
                    >
                      {t("dag.layerHeader", { layer: col.layer + 1 })}
                    </text>
                  </g>
                ))}

                {/* Bezier Edges */}
                {visibleEdges.map((edge) => {
                  const src = nodeMap.get(edge.source);
                  const tgt = nodeMap.get(edge.target);
                  if (!src || !tgt) return null;

                  const { d, labelPoint } = buildEdgePath(edge, src, tgt);
                  const isTouchesSelected =
                    selectedNodeId !== null &&
                    (edge.source === selectedNodeId || edge.target === selectedNodeId);
                  const isCriticalEdge =
                    edge.edge_type === "dependency" &&
                    criticalPathSet.has(edge.source) &&
                    criticalPathSet.has(edge.target);

                  let stroke = "#71717a";
                  let strokeWidth = isTouchesSelected ? 2.4 : 1.75;
                  let dashArray: string | undefined;
                  let markerEnd: string | undefined;

                  if (edge.edge_type === "dependency") {
                    if (highlightCriticalPath && isCriticalEdge) {
                      stroke = "#f59e0b";
                      strokeWidth = 2.6;
                      markerEnd = "url(#arrow-dep-critical)";
                    } else if (edge.is_satisfied) {
                      stroke = "#10b981";
                      markerEnd = "url(#arrow-dep-ok)";
                    } else if (isTouchesSelected) {
                      stroke = "#18181b";
                      markerEnd = "url(#arrow-dep-selected)";
                    } else {
                      stroke = "#71717a";
                      markerEnd = "url(#arrow-dep-pending)";
                    }
                  } else if (edge.edge_type === "hierarchy") {
                    stroke = isTouchesSelected ? "#a1a1aa" : "#d4d4d8";
                    strokeWidth = isTouchesSelected ? 1.6 : 1.1;
                    dashArray = "4 4";
                    markerEnd = "url(#arrow-hierarchy)";
                  } else if (edge.edge_type === "conflict") {
                    stroke = "#e11d48";
                    strokeWidth = isTouchesSelected ? 2.6 : 2.1;
                    dashArray = "6 4";
                  }

                  const dimmedByCritical =
                    highlightCriticalPath &&
                    edge.edge_type !== "conflict" &&
                    !isCriticalEdge &&
                    !isTouchesSelected;
                  const dimmedBySelection =
                    selectedNodeId !== null && !isTouchesSelected && edge.edge_type !== "conflict";

                  const edgeOpacity = dimmedByCritical || dimmedBySelection ? 0.24 : 1;

                  const conflictLabel =
                    edge.edge_type === "conflict"
                      ? truncateUnits(edge.label || t("dag.conflictDefaultLabel"), 26)
                      : "";
                  const pillWidth = Math.max(82, Math.min(220, conflictLabel.length * 7.5 + 20));

                  return (
                    <g key={edge.id} opacity={edgeOpacity}>
                      <path
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        strokeDasharray={dashArray}
                        strokeLinecap="round"
                        markerEnd={markerEnd}
                      />
                      {edge.edge_type === "conflict" && (
                        <g transform={`translate(${labelPoint.x}, ${labelPoint.y})`}>
                          <title>
                            {edge.label
                              ? t("dag.conflictTitle", { label: edge.label })
                              : t("dag.conflictTaskTitle")}
                          </title>
                          <rect
                            x={-pillWidth / 2}
                            y={-11}
                            width={pillWidth}
                            height={22}
                            rx={6}
                            fill="#fff1f2"
                            stroke="#fda4af"
                            strokeWidth={1.2}
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={600}
                            fill="#be123c"
                          >
                            {conflictLabel}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Task Nodes */}
                {orderedRenderNodes.map((node) => {
                  const statusMeta = getStatusMeta(node.status);
                  const style = SVG_STATUS_STYLE[node.status] || SVG_STATUS_STYLE.draft;
                  const isSelected = selectedNodeId === node.id;
                  const isDraggingThis = draggingNodeId === node.id;
                  const isCritical = highlightCriticalPath && node.is_critical_path;
                  const dimmedByCritical = highlightCriticalPath && !node.is_critical_path && !isSelected;
                  const dimmedBySelection =
                    connectedToSelectedSet !== null && !connectedToSelectedSet.has(node.id);
                  const nodeOpacity = dimmedByCritical || dimmedBySelection ? 0.3 : 1;

                  const statusPillW = Math.max(60, Math.round(measureUnits(statusMeta.label) * 6.5 + 18));
                  const parentPillX = 14 + statusPillW + 6;

                  const [titleLine1, titleLine2] = wrapTitleLines(node.title, 32);
                  const scopePreview =
                    node.exclusive_scopes.length > 0
                      ? truncateUnits(node.exclusive_scopes.join(", "), 30)
                      : t("dag.unrestrictedScope");
                  const assigneeName =
                    node.claimed_by_user_name ||
                    (node.claimed_by_user_id ? memberMap.get(node.claimed_by_user_id) : null) ||
                    null;

                  const borderColor = isSelected || isDraggingThis
                    ? "#18181b"
                    : node.in_conflict
                      ? "#f43f5e"
                      : isCritical
                        ? "#f59e0b"
                        : "#e4e4e7";
                  const borderWidth = isSelected || isDraggingThis || isCritical || node.in_conflict ? 1.8 : 1.1;

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      opacity={nodeOpacity}
                      filter={isDraggingThis ? "url(#dag-node-drag-shadow)" : undefined}
                      style={{ cursor: isDraggingThis ? "grabbing" : "grab" }}
                      onMouseDown={(e) => handleNodeMouseDown(e, node)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressClickRef.current) return;
                        setSelectedNodeId(node.id);
                      }}
                    >
                      {/* Focus ring for selected / critical nodes */}
                      {(isSelected || isCritical) && (
                        <rect
                          x={-3}
                          y={-3}
                          width={NODE_W + 6}
                          height={NODE_H + 6}
                          rx={13}
                          fill="none"
                          stroke={isSelected ? "#18181b" : "#f59e0b"}
                          strokeOpacity={0.22}
                          strokeWidth={4}
                        />
                      )}

                      {/* Card Body */}
                      <rect
                        x={0}
                        y={0}
                        width={NODE_W}
                        height={NODE_H}
                        rx={10}
                        fill="#ffffff"
                        stroke={borderColor}
                        strokeWidth={borderWidth}
                      />

                      {/* Left Status Accent Strip */}
                      <rect x={0} y={0} width={4} height={NODE_H} rx={2} fill={style.accent} />

                      {/* Status Badge */}
                      <rect
                        x={14}
                        y={12}
                        width={statusPillW}
                        height={20}
                        rx={5}
                        fill={style.pillBg}
                        stroke={style.pillBorder}
                        strokeWidth={1}
                      />
                      <text
                        x={14 + statusPillW / 2}
                        y={25.5}
                        textAnchor="middle"
                        fontSize={10.5}
                        fontWeight={600}
                        fill={style.pillText}
                      >
                        {statusMeta.label}
                      </text>

                      {/* Parent / Conflict / Critical Badges */}
                      {!node.is_leaf && (
                        <g transform={`translate(${parentPillX}, 12)`}>
                          <rect
                            width={parentPillW}
                            height={20}
                            rx={5}
                            fill="#f4f4f5"
                            stroke="#e4e4e7"
                            strokeWidth={1}
                          />
                          <text
                            x={parentPillW / 2}
                            y={13.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={600}
                            fill="#52525b"
                          >
                            {parentBadgeLabel}
                          </text>
                        </g>
                      )}

                      {node.in_conflict && (
                        <g transform={`translate(${NODE_W - conflictPillW - 12}, 12)`}>
                          <rect
                            width={conflictPillW}
                            height={20}
                            rx={5}
                            fill="#fff1f2"
                            stroke="#fda4af"
                            strokeWidth={1}
                          />
                          <text
                            x={conflictPillW / 2}
                            y={13.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fill="#be123c"
                          >
                            {conflictBadgeLabel}
                          </text>
                        </g>
                      )}

                      {!node.in_conflict && isCritical && (
                        <g transform={`translate(${NODE_W - criticalPillW - 12}, 12)`}>
                          <rect
                            width={criticalPillW}
                            height={20}
                            rx={5}
                            fill="#fffbeb"
                            stroke="#fcd34d"
                            strokeWidth={1}
                          />
                          <text
                            x={criticalPillW / 2}
                            y={13.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fill="#b45309"
                          >
                            {criticalBadgeLabel}
                          </text>
                        </g>
                      )}

                      {/* Title Lines */}
                      <text x={14} y={53} fontSize={12.5} fontWeight={600} fill="#09090b">
                        {titleLine1}
                      </text>
                      {titleLine2 && (
                        <text x={14} y={70} fontSize={12.5} fontWeight={600} fill="#09090b">
                          {titleLine2}
                        </text>
                      )}

                      {/* Scope & Assignee Footer */}
                      <text
                        x={14}
                        y={93}
                        fontSize={10.5}
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                        fill="#52525b"
                      >
                        {t("dag.nodeScopePrefix", { scope: scopePreview })}
                      </text>
                      <text
                        x={14}
                        y={110}
                        fontSize={10.5}
                        fontWeight={assigneeName ? 600 : 400}
                        fill={assigneeName ? "#18181b" : "#a1a1aa"}
                      >
                        {assigneeName
                          ? t("dag.nodeAssigneePrefix", { name: truncateUnits(assigneeName, 20) })
                          : t("dag.nodeWaitingClaim")}
                      </text>
                      <text
                        x={NODE_W - 12}
                        y={110}
                        textAnchor="end"
                        fontSize={10}
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                        fill="#a1a1aa"
                      >
                        L{node.layer}·#{node.lane + 1}
                      </text>
                    </g>
                  );
                })}
              </g>

              {/* Hidden bounding reference marker */}
              <title>{t("dag.canvasTitle", { width: canvasWidth, height: canvasHeight })}</title>
            </svg>
          )}

          {/* Subtle bottom-left helper hint */}
          <div className="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-zinc-200 text-[11px] text-zinc-500">
            {t("dag.canvasHint")}
          </div>
        </div>

        {/* Right Inline Detail Inspector Panel */}
        {selectedNode && selectedStatusMeta && (
          <aside
            className={`w-full lg:w-96 border-t lg:border-t-0 lg:border-l border-zinc-200 bg-white flex flex-col overflow-y-auto shrink-0 ${
              isMaximized ? "h-full max-h-full" : "max-h-[640px]"
            }`}
          >
            <div className="px-4 py-3.5 border-b border-zinc-200 bg-zinc-50/70 flex items-start justify-between gap-2 sticky top-0 z-10">
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] rounded-md border font-medium ${selectedStatusMeta.color}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${selectedStatusMeta.dotColor}`} />
                    {selectedStatusMeta.label}
                  </span>
                  {selectedPriorityMeta && (
                    <span
                      className={`px-2 py-0.5 text-[11px] rounded-md border font-medium ${selectedPriorityMeta.className}`}
                    >
                      {selectedPriorityMeta.label}
                    </span>
                  )}
                  <span className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-zinc-100 border border-zinc-200 text-zinc-600 tabular-nums">
                    L{selectedNode.layer} · #{selectedNode.lane + 1}
                  </span>
                  {selectedNode.is_critical_path && (
                    <span className="px-2 py-0.5 text-[11px] rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                      {t("dag.criticalBadge")}
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-semibold text-zinc-950 leading-snug break-words">
                  {selectedNode.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200/60 transition shrink-0"
                title={t("dag.closeInspector")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs flex-1">
              {/* Task metadata */}
              {selectedFullTask?.goal_alignment && (
                <div className="rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2 text-zinc-700">
                  <span className="font-semibold text-zinc-900">{t("tasks.goalAlignmentPrefix")}</span>
                  {selectedFullTask.goal_alignment}
                </div>
              )}

              {selectedFullTask?.description && (
                <div className="space-y-1">
                  <div className="font-semibold text-zinc-800">{t("dag.taskDesc")}</div>
                  <p className="text-zinc-600 leading-relaxed whitespace-pre-wrap">
                    {selectedFullTask.description}
                  </p>
                </div>
              )}

              {/* Assignee & Lease alerts */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700">
                  <UserIcon className="w-3.5 h-3.5 text-zinc-500" />
                  {t("dag.currentAssignee")}
                  <strong className="font-semibold text-zinc-950">
                    {selectedNode.claimed_by_user_name ||
                      (selectedNode.claimed_by_user_id
                        ? memberMap.get(selectedNode.claimed_by_user_id) || t("common.member")
                        : t("common.unclaimed"))}
                  </strong>
                </span>
                {selectedFullTask?.pending_human_publish && (
                  <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                    {t("tasks.pendingHumanPublish")}
                  </span>
                )}
                {selectedFullTask?.is_lease_expired && (
                  <span className="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                    {t("tasks.leaseExpired")}
                  </span>
                )}
              </div>

              {/* Conflict warnings */}
              {(selectedNode.in_conflict || selectedConflictEdges.length > 0) && (
                <div className="rounded-lg bg-rose-50/80 border border-rose-200 border-l-4 border-l-rose-500 p-3 space-y-2">
                  <div className="font-semibold text-rose-800 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{t("dag.conflictRiskTitle")}</span>
                  </div>
                  {selectedConflictEdges.length > 0 ? (
                    <div className="space-y-1.5">
                      {selectedConflictEdges.map((edge) => {
                        const peerId = edge.source === selectedNode.id ? edge.target : edge.source;
                        const peerNode = nodeMap.get(peerId);
                        return (
                          <div
                            key={edge.id}
                            className="rounded-md bg-white border border-rose-200/80 p-2 space-y-1"
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedNodeId(peerId)}
                              className="text-left font-medium text-rose-900 hover:underline block"
                            >
                              {t("dag.conflictPeerTask", { title: peerNode?.title || peerId })}
                            </button>
                            {edge.label && (
                              <div className="text-[11px] text-rose-700 font-mono break-all">
                                {t("dag.conflictOverlap", { label: edge.label })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-rose-700">{t("dag.conflictGeneric")}</p>
                  )}
                </div>
              )}

              {/* Exclusive scopes */}
              <div className="space-y-1.5">
                <div className="font-semibold text-zinc-800 flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5 text-zinc-500" />
                  <span>{t("dag.exclusiveScopesTitle")}</span>
                </div>
                {selectedNode.exclusive_scopes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode.exclusive_scopes.map((scope) => (
                      <code key={scope} className="scope-chip break-all">
                        {scope}
                      </code>
                    ))}
                  </div>
                ) : (
                  <div className="text-zinc-400">{t("dag.noExclusiveScopes")}</div>
                )}
              </div>

              {/* Upstream Dependencies */}
              <div className="space-y-1.5">
                <div className="font-semibold text-zinc-800 flex items-center gap-1">
                  <Link2 className="w-3.5 h-3.5 text-zinc-500" />
                  <span>{t("dag.depsTitle", { count: selectedNode.depends_on_task_ids.length })}</span>
                </div>
                {selectedNode.depends_on_task_ids.length > 0 ? (
                  <div className="space-y-1">
                    {selectedNode.depends_on_task_ids.map((depId) => {
                      const depNode = nodeMap.get(depId);
                      const depTask = taskMap.get(depId);
                      const depTitle = depNode?.title || depTask?.title || depId.slice(0, 8);
                      const depDone = (depNode?.status || depTask?.status) === "done";
                      return (
                        <button
                          key={depId}
                          type="button"
                          onClick={() => {
                            if (nodeMap.has(depId)) setSelectedNodeId(depId);
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50/70 hover:bg-zinc-100 text-left transition"
                        >
                          <span className="truncate text-zinc-800 font-medium">{depTitle}</span>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                              depDone
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-white text-zinc-600 border-zinc-200"
                            }`}
                          >
                            {depDone ? t("dag.depSatisfied") : t("dag.depPending")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-zinc-400">{t("dag.noDeps")}</div>
                )}
              </div>

              {/* Child tasks */}
              {selectedNode.child_ids.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-zinc-800">
                    {t("dag.childTasksTitle", { count: selectedNode.child_ids.length })}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode.child_ids.map((cid) => {
                      const cNode = nodeMap.get(cid);
                      const cTask = taskMap.get(cid);
                      return (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => {
                            if (nodeMap.has(cid)) setSelectedNodeId(cid);
                          }}
                          className="px-2 py-1 rounded-md bg-zinc-100 border border-zinc-200 hover:bg-zinc-200 text-zinc-800 font-medium transition text-left"
                        >
                          {cNode?.title || cTask?.title || cid.slice(0, 8)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick Actions delegated to TasksTab */}
              <div className="pt-3 border-t border-zinc-200 space-y-2">
                <div className="font-semibold text-zinc-800">{t("dag.quickActions")}</div>
                {selectedFullTask ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenDiscussion(selectedFullTask)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-700 font-medium hover:bg-zinc-50 transition"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-zinc-500" />
                      {t("tasks.discussion")}
                    </button>

                    {canManage && selectedFullTask.status !== "done" && (
                      <button
                        type="button"
                        onClick={() => onOpenCreateSubtask(selectedFullTask)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-50 transition"
                      >
                        <Split className="w-3.5 h-3.5 text-zinc-500" />
                        {t("tasks.splitSubtask")}
                      </button>
                    )}

                    {canManage && selectedFullTask.status !== "done" && (
                      <button
                        type="button"
                        onClick={() => onOpenDependencies(selectedFullTask)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-50 transition"
                      >
                        <GitBranch className="w-3.5 h-3.5 text-zinc-500" />
                        {t("tasks.editDeps")}
                      </button>
                    )}

                    {selectedFullTask.status === "in_progress" &&
                      (canRelease || selectedFullTask.claimed_by_user_id) && (
                        <button
                          type="button"
                          onClick={() => void onReleaseLease(selectedFullTask)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100 transition"
                        >
                          <Unlock className="w-3.5 h-3.5" />
                          {t("tasks.unlock")}
                        </button>
                      )}

                    {canPublish && selectedFullTask.status === "draft" && (
                      <button
                        type="button"
                        onClick={() => void onPublish(selectedFullTask)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800 transition"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {selectedFullTask.pending_human_publish
                          ? t("tasks.confirmHumanPublish")
                          : t("tasks.publish")}
                      </button>
                    )}

                    {canClaim &&
                      selectedFullTask.is_leaf &&
                      (selectedFullTask.status === "ready" ||
                        selectedFullTask.status === "rejected") && (
                        <button
                          type="button"
                          onClick={() => void onClaim(selectedFullTask)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800 transition"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          {t("tasks.claimLock")}
                        </button>
                      )}

                    {canSubmit &&
                      selectedFullTask.is_leaf &&
                      selectedFullTask.status === "in_progress" && (
                        <button
                          type="button"
                          onClick={() => onOpenSubmit(selectedFullTask)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 transition"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {t("tasks.submitWork")}
                        </button>
                      )}
                  </div>
                ) : (
                  <p className="text-zinc-400">{t("dag.syncingContext")}</p>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
