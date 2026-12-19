import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type { GraphEdge, GraphNode } from '../types';
import type { GraphLayout, LayoutPoint } from '../lib/layout';
import { formatDateTimeShort, moneyCompactShort, money, shortId } from '../lib/format';

export interface GraphCanvasHandle {
  fit: (ids?: string[] | null) => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layout: GraphLayout;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  fitKey: string;
  fitNodeIds?: string[] | null;
  edgeLabels: boolean;
  showLabels: boolean;
  compact?: boolean;
  zoomControls?: boolean;
  emptyMessage?: string;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

type NodeKind = 'low' | 'medium' | 'high' | 'merchant';

interface RenderNode {
  node: GraphNode;
  x: number;
  y: number;
  sx: number;
  sy: number;
  r: number;
  hitR: number;
  kind: NodeKind;
  label: string;
  drawOrder: number;
}

interface RenderEdge {
  edge: GraphEdge;
  a: RenderNode;
  b: RenderNode;
  slot: number;
  spread: number;
  priority: number;
  cls: 'internal' | 'exposed' | 'commercial' | 'normal';
}

interface EdgeGeom {
  re: RenderEdge;
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  midX: number;
  midY: number;
  nx: number;
  ny: number;
  length: number;
  arrow: { tx: number; ty: number; bx: number; by: number; px: number; py: number };
}

interface HullLabel {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  accent: string;
  rect: Rect;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const COLORS = {
  bg: '#130b1b',
  internal: 'rgba(255,124,104,0.82)',
  exposed: 'rgba(230,160,82,0.48)',
  commercial: 'rgba(79,176,162,0.22)',
  normal: 'rgba(178,146,200,0.17)',
  internalHi: '#ffc2b5',
  exposedHi: '#ffc57a',
  commercialHi: '#86e3d6',
  normalHi: '#d7bfe6',
};

const HULL_STYLES = {
  high: { fill: 'rgba(214,76,64,0.075)', stroke: 'rgba(255,136,120,0.52)', accent: '#ff9f92', fillHi: 'rgba(214,76,64,0.115)' },
  medium: { fill: 'rgba(205,145,55,0.06)', stroke: 'rgba(236,178,95,0.46)', accent: '#f2be7a', fillHi: 'rgba(205,145,55,0.10)' },
  low: { fill: 'rgba(150,110,178,0.07)', stroke: 'rgba(198,166,224,0.45)', accent: '#dcc6ea', fillHi: 'rgba(150,110,178,0.11)' },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function roundedPolygon(ctx: CanvasRenderingContext2D, pts: LayoutPoint[], radius: number) {
  const n = pts.length;
  if (n < 3) return;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const d1x = prev.x - cur.x;
    const d1y = prev.y - cur.y;
    const d2x = next.x - cur.x;
    const d2y = next.y - cur.y;
    const l1 = Math.hypot(d1x, d1y) || 1;
    const l2 = Math.hypot(d2x, d2y) || 1;
    const r1 = Math.min(radius, l1 * 0.32) / l1;
    const r2 = Math.min(radius, l2 * 0.32) / l2;
    const p1x = cur.x + d1x * r1;
    const p1y = cur.y + d1y * r1;
    const p2x = cur.x + d2x * r2;
    const p2y = cur.y + d2y * r2;
    if (i === 0) ctx.moveTo(p1x, p1y);
    else ctx.lineTo(p1x, p1y);
    ctx.quadraticCurveTo(cur.x, cur.y, p2x, p2y);
  }
  ctx.closePath();
}

function rectsOverlap(a: Rect, b: Rect, pad = 2): boolean {
  return !(a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y);
}

function rectInView(r: Rect, w: number, h: number): boolean {
  return r.x >= 4 && r.y >= 4 && r.x + r.w <= w - 4 && r.y + r.h <= h - 4;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function bezierPoint(g: EdgeGeom, t: number): { x: number; y: number } {
  const mt = 1 - t;
  return {
    x: mt * mt * g.x0 + 2 * mt * t * g.cx + t * t * g.x1,
    y: mt * mt * g.y0 + 2 * mt * t * g.cy + t * t * g.y1,
  };
}

function amountShort(n: number): string {
  if (n < 1000) return `₹${Math.round(n)}`;
  return moneyCompactShort(n);
}

function nodeKind(node: GraphNode): NodeKind {
  if (node.flagged) return node.riskBand === 'high' ? 'high' : 'medium';
  if (node.type === 'merchant') return 'merchant';
  return 'low';
}

const NODE_RADIUS: Record<NodeKind, { r: number; hitR: number; drawOrder: number }> = {
  low: { r: 5.6, hitR: 10, drawOrder: 0 },
  merchant: { r: 13, hitR: 17, drawOrder: 1 },
  medium: { r: 8.6, hitR: 13, drawOrder: 2 },
  high: { r: 9.6, hitR: 14, drawOrder: 3 },
};

const EDGE_CLASS_ORDER: Record<string, number> = { internal: 0, exposed: 1, commercial: 2, normal: 3 };

function addArrowToPath(ctx: CanvasRenderingContext2D, a: EdgeGeom['arrow']) {
  ctx.moveTo(a.tx, a.ty);
  ctx.lineTo(a.bx + a.px, a.by + a.py);
  ctx.lineTo(a.bx - a.px, a.by - a.py);
  ctx.closePath();
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  { nodes, edges, layout, selectedNodeId, selectedEdgeId, onSelectNode, onSelectEdge, fitKey, fitNodeIds = null, edgeLabels, showLabels, compact = false, zoomControls = true, emptyMessage = 'No accounts match the current filters.' },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const dprRef = useRef(1);
  const camRef = useRef<Camera>({ x: 0, y: 0, k: 1 });
  const rafRef = useRef<number | null>(null);
  const hasSizeRef = useRef(false);
  const pendingFitRef = useRef<{ ids: string[] | null } | null>(null);
  const geomRef = useRef<EdgeGeom[]>([]);
  const hoverRef = useRef<{ nodeId: string | null; edgeId: string | null; x: number; y: number }>({ nodeId: null, edgeId: null, x: 0, y: 0 });
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; camX: number; camY: number; moved: boolean } | null>(null);
  const propsRef = useRef({ selectedNodeId, selectedEdgeId, edgeLabels, showLabels, onSelectNode, onSelectEdge, compact });
  propsRef.current = { selectedNodeId, selectedEdgeId, edgeLabels, showLabels, onSelectNode, onSelectEdge, compact };
  const fitNodeIdsRef = useRef(fitNodeIds);
  fitNodeIdsRef.current = fitNodeIds;

  // ── Build a render graph from visible nodes/edges ──────────────────────────
  const scene = useMemo(() => {
    const rnodes: RenderNode[] = [];
    const nodeById = new Map<string, RenderNode>();
    for (const n of nodes) {
      const p = layout.positions[n.id];
      if (!p) continue;
      const kind = nodeKind(n);
      const { r, hitR, drawOrder } = NODE_RADIUS[kind];
      const rn: RenderNode = {
        node: n,
        x: p.x,
        y: p.y,
        sx: 0,
        sy: 0,
        r,
        hitR,
        kind,
        label: kind === 'merchant' ? truncate(n.holderName, 17) : shortId(n.id),
        drawOrder,
      };
      rnodes.push(rn);
      nodeById.set(n.id, rn);
    }
    rnodes.sort((a, b) => a.drawOrder - b.drawOrder || a.node.id.localeCompare(b.node.id));

    // Group parallel edges (both directions share an unordered pair key).
    const groups = new Map<string, GraphEdge[]>();
    for (const e of edges) {
      if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
      const key = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      const list = groups.get(key);
      if (list) list.push(e);
      else groups.set(key, [e]);
    }
    const slotInfo = new Map<string, { slot: number; spread: number }>();
    for (const list of groups.values()) {
      const sorted = list.slice().sort((a, b) => a.id.localeCompare(b.id));
      const n = sorted.length;
      const spread = n > 4 ? 22 : 34;
      sorted.forEach((e, i) => {
        slotInfo.set(e.id, { slot: n === 1 ? 0 : i - (n - 1) / 2, spread });
      });
    }

    const redges: RenderEdge[] = [];
    const adjacency = new Map<string, Set<string>>();
    for (const n of rnodes) adjacency.set(n.node.id, new Set());
    for (const e of edges) {
      const a = nodeById.get(e.source);
      const b = nodeById.get(e.target);
      if (!a || !b) continue;
      const info = slotInfo.get(e.id)!;
      const cls: RenderEdge['cls'] = e.edgeClass === 'internal' || e.edgeClass === 'exposed' || e.edgeClass === 'commercial' ? e.edgeClass : 'normal';
      redges.push({
        edge: e,
        a,
        b,
        slot: info.slot,
        spread: info.spread,
        priority: EDGE_CLASS_ORDER[cls],
        cls,
      });
      adjacency.get(a.node.id)!.add(b.node.id);
      adjacency.get(b.node.id)!.add(a.node.id);
    }
    return { nodes: rnodes, nodeById, edges: redges, adjacency };
  }, [nodes, edges, layout]);

  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  // ── Drawing ────────────────────────────────────────────────────────────────
  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    if (!w || !h) return;
    const dpr = dprRef.current;
    const cam = camRef.current;
    const sc = sceneRef.current;
    const { selectedNodeId: selNodeId, selectedEdgeId: selEdgeId, edgeLabels: labelsOn, showLabels: nodeLabelsOn } = propsRef.current;
    const hover = hoverRef.current;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle dot lattice anchored to the world camera.
    const spacing = 26;
    const ox = (((-cam.x * cam.k + w / 2) % spacing) + spacing) % spacing;
    const oy = (((-cam.y * cam.k + h / 2) % spacing) + spacing) % spacing;
    ctx.fillStyle = 'rgba(188,156,208,0.16)';
    for (let gx = ox - spacing; gx < w + spacing; gx += spacing) {
      for (let gy = oy - spacing; gy < h + spacing; gy += spacing) {
        ctx.fillRect(Math.round(gx), Math.round(gy), 1.3, 1.3);
      }
    }

    const visibleIds = new Set(sc.nodes.map((n) => n.node.id));
    const activeNodeId = (hover.nodeId || selNodeId) && visibleIds.has((hover.nodeId || selNodeId) as string) ? (hover.nodeId || selNodeId) : null;
    const activeEdgeId = hover.edgeId || selEdgeId;
    const neighbors = activeNodeId ? sc.adjacency.get(activeNodeId) || new Set<string>() : null;

    // Project nodes to screen space.
    for (const n of sc.nodes) {
      n.sx = (n.x - cam.x) * cam.k + w / 2;
      n.sy = (n.y - cam.y) * cam.k + h / 2;
    }

    const occupied: Rect[] = [];
    const hullLabels: HullLabel[] = [];
    const hulls = layout.hulls;
    const memberActiveHull = activeNodeId ? sc.nodeById.get(activeNodeId)?.node.clusterId || null : null;

    // ── Cluster hulls ────────────────────────────────────────────────────────
    for (const hull of hulls) {
      if (!hull.points.length) continue;
      const pts = hull.points.map((p) => ({ x: (p.x - cam.x) * cam.k + w / 2, y: (p.y - cam.y) * cam.k + h / 2 }));
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      if (maxX < -80 || minX > w + 80 || maxY < -80 || minY > h + 80) continue;
      const style = HULL_STYLES[hull.band] || HULL_STYLES.high;
      const isActiveHull = memberActiveHull === hull.id;
      roundedPolygon(ctx, pts, 18);
      ctx.fillStyle = isActiveHull ? style.fillHi : style.fill;
      ctx.fill();
      ctx.save();
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = isActiveHull ? 1.6 : 1.15;
      ctx.setLineDash(isActiveHull ? [] : [5, 4]);
      ctx.stroke();
      ctx.restore();

      if (maxX < 0 || maxY < 0) continue;
      // Narrow canvases get compact cluster pills so labels do not crowd the graph.
      const compactLabel = w < 620;
      const labelText = compactLabel ? `${hull.id} · ${hull.score}` : `${hull.id}  ${hull.name.toUpperCase()}  ·  ${hull.score}`;
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      const textW = ctx.measureText(labelText).width;
      const lw = Math.ceil(textW) + (compactLabel ? 18 : 20);
      const lh = 22;
      const baseX = clamp(Math.min(minX + 4, maxX - lw), 6, Math.max(6, w - lw - 6));
      // Try stacking the label above the hull, then below it, then just inside its top edge.
      // Every candidate must stay in view and clear of overlays and previously placed labels.
      const candidates: { x: number; y: number }[] = [];
      const topY = minY - lh - 5;
      for (let k = 0; k < 4; k++) candidates.push({ x: baseX, y: topY - k * (lh + 4) });
      candidates.push({ x: baseX, y: topY + lh + 18 });
      candidates.push({ x: baseX, y: topY + lh + 18 + (lh + 4) });
      candidates.push({ x: baseX, y: minY + 7 });
      let chosen: Rect | null = null;
      for (const cand of candidates) {
        const rect = { x: cand.x, y: cand.y, w: lw, h: lh };
        if (!rectInView(rect, w, h)) continue;
        // Keep clear of the bottom-left legend / bottom-right hint overlays and top-right zoom cluster.
        if (rect.y + rect.h > h - 54) continue;
        if (rect.x + rect.w > w - 112 && rect.y < 46) continue;
        if (occupied.some((r) => rectsOverlap(rect, r, 3))) continue;
        chosen = rect;
        break;
      }
      if (!chosen) continue;
      occupied.push(chosen);
      hullLabels.push({ x: chosen.x, y: chosen.y, w: lw, h: lh, text: labelText, accent: style.accent, rect: chosen });
    }

    // ── Edge geometry ────────────────────────────────────────────────────────
    const geoms: EdgeGeom[] = [];
    const buckets: Record<string, EdgeGeom[]> = { normal: [], commercial: [], exposed: [], internal: [] };
    for (const re of sc.edges) {
      const s = re.a;
      const t = re.b;
      // Viewport culling using endpoint bounds with a generous curve margin.
      const minSX = Math.min(s.sx, t.sx) - 40;
      const maxSX = Math.max(s.sx, t.sx) + 40;
      const minSY = Math.min(s.sy, t.sy) - 40;
      const maxSY = Math.max(s.sy, t.sy) + 40;
      if (maxSX < 0 || minSX > w || maxSY < 0 || minSY > h) continue;

      const dx = t.sx - s.sx;
      const dy = t.sy - s.sy;
      const dlen = Math.hypot(dx, dy);
      if (dlen < 0.5) continue;
      let ux = dx / dlen;
      let uy = dy / dlen;
      // Perpendicular in a canonical (unordered) frame so reciprocal edges bow opposite ways.
      let perpX = -uy;
      let perpY = ux;
      if (re.edge.source > re.edge.target) {
        perpX = -perpX;
        perpY = -perpY;
      }
      const baseMidX = (s.sx + t.sx) / 2;
      const baseMidY = (s.sy + t.sy) / 2;
      const controlX = baseMidX + perpX * re.slot * re.spread;
      const controlY = baseMidY + perpY * re.slot * re.spread;

      // Trim at node boundaries along the local curve direction.
      let sxDirX = controlX - s.sx;
      let sxDirY = controlY - s.sy;
      const sdl = Math.hypot(sxDirX, sxDirY) || 1;
      sxDirX /= sdl;
      sxDirY /= sdl;
      let txDirX = controlX - t.sx;
      let txDirY = controlY - t.sy;
      const tdl = Math.hypot(txDirX, txDirY) || 1;
      txDirX /= tdl;
      txDirY /= tdl;

      const x0 = s.sx + sxDirX * (s.r + 2.5);
      const y0 = s.sy + sxDirY * (s.r + 2.5);
      const x1 = t.sx + txDirX * (t.r + 5);
      const y1 = t.sy + txDirY * (t.r + 5);

      let adx = x1 - controlX;
      let ady = y1 - controlY;
      const adl = Math.hypot(adx, ady) || 1;
      adx /= adl;
      ady /= adl;
      const arrowLen = re.cls === 'internal' ? 7.2 : re.cls === 'exposed' ? 6.2 : re.cls === 'commercial' ? 4.8 : 3.8;
      const arrowHalf = re.cls === 'internal' ? 2.8 : re.cls === 'exposed' ? 2.4 : re.cls === 'commercial' ? 1.9 : 1.4;
      const arrow = {
        tx: x1,
        ty: y1,
        bx: x1 - adx * arrowLen,
        by: y1 - ady * arrowLen,
        px: -ady * arrowHalf,
        py: adx * arrowHalf,
      };

      // Label anchor: midpoint of quadratic offset along the upward-facing normal.
      const midX = 0.25 * x0 + 0.5 * controlX + 0.25 * x1;
      const midY = 0.25 * y0 + 0.5 * controlY + 0.25 * y1;
      let nx = -(y1 - controlY);
      let ny = x1 - controlX;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const g: EdgeGeom = {
        re,
        x0,
        y0,
        cx: controlX,
        cy: controlY,
        x1,
        y1,
        midX,
        midY,
        nx,
        ny,
        length: Math.hypot(controlX - x0, controlY - y0) + Math.hypot(x1 - controlX, y1 - controlY),
        arrow,
      };
      geoms.push(g);
      buckets[re.cls].push(g);
    }
    geomRef.current = geoms;

    const hasActive = !!activeNodeId || !!activeEdgeId;
    const isHighlighted = (g: EdgeGeom) => {
      const e = g.re.edge;
      if (selEdgeId === e.id) return true;
      if (activeNodeId && (e.source === activeNodeId || e.target === activeNodeId)) return true;
      return false;
    };

    // ── Base edge batches (dimmed when something is active) ──────────────────
    const batchStyles: Record<string, { stroke: string; width: number; arrow: string }> = {
      normal: { stroke: COLORS.normal, width: 0.8, arrow: 'rgba(174,144,194,0.24)' },
      commercial: { stroke: COLORS.commercial, width: 0.9, arrow: 'rgba(105,196,182,0.34)' },
      exposed: { stroke: COLORS.exposed, width: 1.1, arrow: 'rgba(235,168,94,0.62)' },
      internal: { stroke: COLORS.internal, width: 1.5, arrow: 'rgba(255,137,118,0.92)' },
    };
    const dimFactor: Record<string, number> = { normal: 0.55, commercial: 0.55, exposed: 0.45, internal: 0.42 };

    for (const cls of ['normal', 'commercial', 'exposed', 'internal'] as const) {
      const list = buckets[cls];
      if (!list.length) continue;
      const style = batchStyles[cls];
      const base: EdgeGeom[] = [];
      for (const g of list) if (!isHighlighted(g)) base.push(g);
      if (base.length) {
        ctx.save();
        ctx.globalAlpha = hasActive ? dimFactor[cls] : 1;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = style.width;
        ctx.beginPath();
        for (const g of base) {
          ctx.moveTo(g.x0, g.y0);
          ctx.quadraticCurveTo(g.cx, g.cy, g.x1, g.y1);
        }
        ctx.stroke();
        ctx.fillStyle = style.arrow;
        ctx.beginPath();
        for (const g of base) addArrowToPath(ctx, g.arrow);
        ctx.fill();
        ctx.restore();
      }
    }

    // ── Highlighted edges (incident to active node or selected) ──────────────
    for (const cls of ['normal', 'commercial', 'exposed', 'internal'] as const) {
      for (const g of buckets[cls]) {
        if (!isHighlighted(g)) continue;
        const color = cls === 'internal' ? COLORS.internalHi : cls === 'exposed' ? COLORS.exposedHi : cls === 'commercial' ? COLORS.commercialHi : COLORS.normalHi;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = cls === 'internal' ? 2.2 : cls === 'exposed' ? 1.9 : cls === 'commercial' ? 1.45 : 1.3;
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.moveTo(g.x0, g.y0);
        ctx.quadraticCurveTo(g.cx, g.cy, g.x1, g.y1);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        addArrowToPath(ctx, g.arrow);
        ctx.fill();
        ctx.restore();
      }
    }

    // ── Edge amount labels ───────────────────────────────────────────────────
    interface LabelCandidate {
      g: EdgeGeom;
      text: string;
      priority: number;
      cls: string;
      order: number;
    }
    const candidates: LabelCandidate[] = [];
    const activeNodeObj = activeNodeId ? sc.nodeById.get(activeNodeId) : null;
    const isMerchantActive = activeNodeObj?.kind === 'merchant';
    geoms.forEach((g, idx) => {
      const e = g.re.edge;
      const selected = selEdgeId === e.id;
      const incident = activeNodeId && (e.source === activeNodeId || e.target === activeNodeId);
      const isInternal = g.re.cls === 'internal';
      let priority = -1;
      if (selected) priority = 0;
      else if (incident && (isInternal || g.re.cls === 'exposed')) priority = 1;
      else if (labelsOn && isInternal && g.length >= 42) priority = 2;
      else if (incident && g.length >= 34) priority = 3;
      if (priority < 0) return;
      // On a high-degree merchant hub, only label the largest incident flows.
      if (isMerchantActive && incident && !isInternal && e.amount < 500) return;
      if (isMerchantActive && incident && !isInternal && priority === 3) priority = 3.5;
      candidates.push({ g, text: amountShort(e.amount), priority, cls: g.re.cls, order: idx });
    });
    candidates.sort((a, b) => a.priority - b.priority || b.g.re.edge.amount - a.g.re.edge.amount || a.order - b.order);
    let labelsPlaced = 0;
    const labelLimit = w < 620 ? 18 : 70;
    for (const c of candidates) {
      if (labelsPlaced >= labelLimit) break;
      const g = c.g;
      const anchorX = g.midX + g.nx * 10;
      const anchorY = g.midY + g.ny * 10;
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(c.text).width;
      const rect: Rect = { x: Math.round(anchorX - tw / 2 - 5), y: Math.round(anchorY - 8), w: Math.ceil(tw) + 10, h: 16 };
      if (!rectInView(rect, w, h)) continue;
      if (occupied.some((r) => rectsOverlap(rect, r, 2))) continue;
      occupied.push(rect);
      labelsPlaced++;
      ctx.save();
      let border = 'rgba(184,154,206,0.34)';
      let fill = 'rgba(17,9,25,0.86)';
      let color = '#e5d7ef';
      if (c.cls === 'internal') {
        border = 'rgba(255,128,108,0.45)';
        fill = 'rgba(24,15,24,0.9)';
        color = '#ffd2c8';
      } else if (c.cls === 'exposed') {
        border = 'rgba(232,164,86,0.42)';
        fill = 'rgba(24,19,16,0.9)';
        color = '#ffe0b5';
      } else if (c.cls === 'commercial') {
        border = 'rgba(84,180,166,0.34)';
        color = '#c3ebe5';
      }
      roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 3);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(c.text, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
      ctx.restore();
    }

    // ── Nodes ────────────────────────────────────────────────────────────────
    const activeIdForOrder = activeNodeId || selNodeId;
    const drawNode = (n: RenderNode) => {
      if (n.sx < -30 || n.sx > w + 30 || n.sy < -30 || n.sy > h + 30) return;
      const node = n.node;
      const isActive = activeIdForOrder === node.id;
      const isHover = hover.nodeId === node.id;
      const isNeighbor = activeNodeId ? neighbors?.has(node.id) : false;
      let alpha = 1;
      if (activeNodeId && !isActive && !isNeighbor) {
        alpha = n.kind === 'low' ? 0.28 : 0.46;
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      if (n.kind === 'merchant') {
        const half = 10.5;
        roundedRectPath(ctx, n.sx - half, n.sy - half, half * 2, half * 2, 4);
        ctx.fillStyle = '#17897d';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#93e7dc';
        ctx.stroke();
        ctx.fillStyle = '#eafffb';
        ctx.font = '600 9.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('M', n.sx, n.sy + 0.5);
      } else if (n.kind === 'high' || n.kind === 'medium') {
        const r = n.r;
        if (n.kind === 'high') {
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, r + 4.2, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(224,90,78,0.4)';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = n.kind === 'high' ? '#e1594e' : '#dfa03c';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = n.kind === 'high' ? '#ffd8d1' : '#ffe9c5';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r, 0, Math.PI * 2);
        ctx.fillStyle = node.type === 'business' ? '#84719a' : '#a18db5';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(228,212,240,0.42)';
        ctx.stroke();
      }

      // Neighbour emphasis / active ring
      if (isNeighbor && !isActive) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(208,184,236,0.42)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      if (isActive) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r + 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(182,146,255,0.42)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r + 4.2, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5edfb';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (isHover) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, n.r + 4.6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(240,232,248,0.7)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const n of sc.nodes) {
      if (n.node.id === activeIdForOrder) continue;
      drawNode(n);
    }
    if (activeIdForOrder) {
      const activeNode = sc.nodeById.get(activeIdForOrder);
      if (activeNode) drawNode(activeNode);
    }

    // ── Node labels ──────────────────────────────────────────────────────────
    interface NodeLabelCandidate {
      n: RenderNode;
      forced: boolean;
      priority: number;
      text: string;
      color: string;
    }
    const nodeLabels: NodeLabelCandidate[] = [];
    const zoom = cam.k;
    for (const n of sc.nodes) {
      if (n.sx < -20 || n.sx > w + 20 || n.sy < -20 || n.sy > h + 20) continue;
      const isActive = activeIdForOrder === n.node.id;
      const isHover = hover.nodeId === n.node.id;
      const isNeighbor = activeNodeId ? !!neighbors?.has(n.node.id) : false;
      const forced = isActive || isHover;
      let priority = -1;
      if (nodeLabelsOn) {
        if (n.kind === 'high' || n.kind === 'medium') priority = isNeighbor ? 1.2 : 1;
        else if (n.kind === 'merchant') priority = isNeighbor ? 1.3 : 1.5;
        else if (isNeighbor || zoom >= 0.82) priority = 4;
      }
      if (!forced && priority < 0) continue;
      const color = n.kind === 'high' ? '#ffd4cd' : n.kind === 'medium' ? '#ffe5c2' : n.kind === 'merchant' ? '#a9ece3' : '#d0bcde';
      nodeLabels.push({ n, forced, priority: forced ? 0 : priority, text: n.label, color });
    }
    nodeLabels.sort((a, b) => a.priority - b.priority || b.n.node.riskScore - a.n.node.riskScore || a.n.node.id.localeCompare(b.n.node.id));
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const c of nodeLabels) {
      const n = c.n;
      const tw = ctx.measureText(c.text).width;
      const rect: Rect = { x: Math.round(n.sx - tw / 2 - 4), y: Math.round(n.sy + n.r + (n.kind === 'merchant' ? 4 : 3)), w: Math.ceil(tw) + 8, h: 15 };
      if (!c.forced) {
        if (!rectInView(rect, w, h)) continue;
        if (occupied.some((r) => rectsOverlap(rect, r, 2))) continue;
      }
      occupied.push(rect);
      ctx.save();
      roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 3);
      ctx.fillStyle = 'rgba(17,9,25,0.74)';
      ctx.fill();
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
      ctx.restore();
    }

    // ── Cluster label pills (drawn last among graph elements for legibility) ─
    for (const hl of hullLabels) {
      ctx.save();
      roundedRectPath(ctx, hl.x, hl.y, hl.w, hl.h, 4);
      ctx.fillStyle = 'rgba(20,11,28,0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,135,0.38)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = hl.accent;
      ctx.beginPath();
      ctx.arc(hl.x + 10, hl.y + hl.h / 2, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2e8f8';
      ctx.fillText(hl.text, hl.x + 17, hl.y + hl.h / 2 + 0.5);
      ctx.restore();
    }

    // ── Hover tooltip ────────────────────────────────────────────────────────
    const drag = dragRef.current;
    if ((hover.nodeId || hover.edgeId) && !(drag && drag.moved)) {
      const lines: { text: string; color: string; font: string }[] = [];
      let dotColor = '#b99ad8';
      if (hover.nodeId) {
        const rn = sc.nodeById.get(hover.nodeId);
        if (rn) {
          const nd = rn.node;
          dotColor = rn.kind === 'high' ? '#e1594e' : rn.kind === 'medium' ? '#dfa03c' : rn.kind === 'merchant' ? '#2fb4a4' : '#a893b5';
          lines.push({ text: `${nd.id}  ·  ${rn.kind === 'merchant' ? 'Merchant hub' : truncate(nd.holderName, 24)}`, color: '#f5eef9', font: '600 11px "IBM Plex Sans Variable", sans-serif' });
          lines.push({ text: `${nd.bankName} (${nd.bankCode})`, color: '#cbb8d8', font: '400 10.5px "IBM Plex Sans Variable", sans-serif' });
          const risk = rn.kind === 'merchant' ? 'Low risk · Legitimate merchant' : `${nd.flagged ? 'Flagged' : 'Not flagged'} · ${nd.riskBand[0].toUpperCase() + nd.riskBand.slice(1)} risk · Score ${nd.riskScore}/100`;
          lines.push({ text: risk, color: rn.kind === 'high' ? '#ffb3a8' : rn.kind === 'medium' ? '#ffd394' : rn.kind === 'merchant' ? '#9ce7dc' : '#d6c5e2', font: '500 10.5px "IBM Plex Mono", monospace' });
          if (nd.clusterId) lines.push({ text: `Cluster ${nd.clusterId} · click to inspect`, color: '#a893b5', font: '400 10px "IBM Plex Sans Variable", sans-serif' });
          else lines.push({ text: 'Click to inspect account', color: '#a893b5', font: '400 10px "IBM Plex Sans Variable", sans-serif' });
        }
      } else if (hover.edgeId) {
        const g = geoms.find((x) => x.re.edge.id === hover.edgeId);
        if (g) {
          const e = g.re.edge;
          dotColor = g.re.cls === 'internal' || g.re.cls === 'exposed' ? '#e6a052' : g.re.cls === 'commercial' ? '#4fb0a2' : '#a893b5';
          lines.push({ text: `${e.id}  ·  ${money(e.amount, 2)}`, color: '#f5eef9', font: '600 11px "IBM Plex Mono", monospace' });
          lines.push({ text: `${e.source} (${e.sourceBank}) → ${e.target} (${e.targetBank})`, color: '#cfbedb', font: '500 10.5px "IBM Plex Mono", monospace' });
          lines.push({ text: `${formatDateTimeShort(e.timestamp)} UTC · ${e.channel}`, color: '#b29fc0', font: '400 10.5px "IBM Plex Sans Variable", sans-serif' });
          const kind = e.internalClusterId ? `${e.internalClusterId} internal cluster transfer` : e.senderFlagged || e.receiverFlagged ? 'Transfer involving a flagged account' : g.re.cls === 'commercial' ? 'Commercial flow with merchant hub' : 'Standard transaction';
          lines.push({ text: `${kind} · click for details`, color: '#a893b5', font: '400 10px "IBM Plex Sans Variable", sans-serif' });
        }
      }
      if (lines.length) {
        ctx.save();
        let boxW = 0;
        for (const l of lines) {
          ctx.font = l.font;
          boxW = Math.max(boxW, ctx.measureText(l.text).width);
        }
        const boxH = 14 + lines.length * 16;
        let bx = hover.x + 16;
        let by = hover.y + 16;
        if (bx + boxW + 22 > w) bx = hover.x - boxW - 30;
        if (by + boxH > h) by = hover.y - boxH - 14;
        bx = clamp(bx, 6, Math.max(6, w - boxW - 28));
        by = clamp(by, 6, Math.max(6, h - boxH - 6));
        roundedRectPath(ctx, bx, by, boxW + 22, boxH, 5);
        ctx.fillStyle = 'rgba(20,12,28,0.97)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(186,155,210,0.42)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(bx + 12, by + 13, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines.forEach((l, i) => {
          ctx.font = l.font;
          ctx.fillStyle = i === 0 && hover.edgeId ? '#f5eef9' : l.color;
          ctx.fillText(l.text, bx + 20, by + 14 + i * 16 + (i === 0 ? 0 : 1));
        });
        ctx.restore();
      }
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawNow();
    });
  }, [drawNow]);

  const fitToNodes = useCallback(
    (ids?: string[] | null) => {
      const { w, h } = sizeRef.current;
      if (!w || !h) {
        pendingFitRef.current = { ids: ids || null };
        return;
      }
      const sc = sceneRef.current;
      const idSet = ids && ids.length ? new Set(ids) : null;
      const targets = idSet ? sc.nodes.filter((n) => idSet.has(n.node.id)) : sc.nodes;
      const pts = (targets.length ? targets : sc.nodes).map((n) => ({ x: n.x, y: n.y }));
      if (!pts.length) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const bw = Math.max(1, maxX - minX);
      const bh = Math.max(1, maxY - minY);
      const padX = compact ? 44 : 82;
      const padY = compact ? 42 : 76;
      let k = Math.min((w - padX * 2) / bw, (h - padY * 2) / bh);
      if (pts.length === 1) k = 0.95;
      k = clamp(k, 0.1, 2.2);
      camRef.current = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, k };
      scheduleDraw();
    },
    [compact, scheduleDraw],
  );

  const zoomAt = useCallback(
    (screenX: number, screenY: number, factor: number) => {
      const { w, h } = sizeRef.current;
      if (!w || !h) return;
      const cam = camRef.current;
      const newK = clamp(cam.k * factor, 0.1, 3.2);
      if (newK === cam.k) return;
      const worldX = (screenX - w / 2) / cam.k + cam.x;
      const worldY = (screenY - h / 2) / cam.k + cam.y;
      cam.x = worldX - (screenX - w / 2) / newK;
      cam.y = worldY - (screenY - h / 2) / newK;
      cam.k = newK;
      scheduleDraw();
    },
    [scheduleDraw],
  );

  const zoomCenter = useCallback(
    (factor: number) => {
      const { w, h } = sizeRef.current;
      zoomAt(w / 2, h / 2, factor);
    },
    [zoomAt],
  );

  useImperativeHandle(ref, () => ({ fit: (ids) => fitToNodes(ids ?? null), zoomIn: () => zoomCenter(1.35), zoomOut: () => zoomCenter(1 / 1.35) }), [fitToNodes, zoomCenter]);

  // ── Sizing ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { w, h };
      dprRef.current = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (!hasSizeRef.current) {
        hasSizeRef.current = true;
        const pending = pendingFitRef.current;
        pendingFitRef.current = null;
        fitToNodes(pending?.ids ?? null);
      } else {
        scheduleDraw();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToNodes, scheduleDraw]);

  // Redraw when the scene or selection changes.
  useEffect(() => {
    scheduleDraw();
  }, [scene, selectedNodeId, selectedEdgeId, edgeLabels, showLabels, scheduleDraw]);

  // Auto-fit when the requested view changes (initial mount, filters, scope, data).
  useEffect(() => {
    fitToNodes(fitNodeIdsRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // ── Hit testing ───────────────────────────────────────────────────────────
  const hitTest = useCallback((px: number, py: number): { type: 'node' | 'edge'; id: string } | null => {
    const sc = sceneRef.current;
    // Nodes: reverse draw order so topmost nodes win.
    for (let i = sc.nodes.length - 1; i >= 0; i--) {
      const n = sc.nodes[i];
      if (Math.hypot(px - n.sx, py - n.sy) <= n.hitR) return { type: 'node', id: n.node.id };
    }
    // Edges: nearest curve within threshold, preferring higher-priority classes.
    let best: { id: string; dist: number; priority: number } | null = null;
    for (const g of geomRef.current) {
      const minX = Math.min(g.x0, g.cx, g.x1) - 8;
      const maxX = Math.max(g.x0, g.cx, g.x1) + 8;
      const minY = Math.min(g.y0, g.cy, g.y1) - 8;
      const maxY = Math.max(g.y0, g.cy, g.y1) + 8;
      if (px < minX || px > maxX || py < minY || py > maxY) continue;
      let d = Infinity;
      let prev = bezierPoint(g, 0);
      for (let s = 1; s <= 8; s++) {
        const cur = bezierPoint(g, s / 8);
        d = Math.min(d, distToSegment(px, py, prev.x, prev.y, cur.x, cur.y));
        prev = cur;
      }
      if (d <= 5.5) {
        if (!best || g.re.priority < best.priority || (g.re.priority === best.priority && d < best.dist)) {
          best = { id: g.re.edge.id, dist: d, priority: g.re.priority };
        }
      }
    }
    return best ? { type: 'edge', id: best.id } : null;
  }, []);

  // ── Pointer & wheel interactions ──────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const delta = clamp(e.deltaY, -180, 180);
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.008 : 0.0016));
      zoomAt(px, py, factor);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const localPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = localPoint(e);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = { pointerId: e.pointerId, startX: p.x, startY: p.y, camX: camRef.current.x, camY: camRef.current.y, moved: false };
    e.currentTarget.style.cursor = 'grabbing';
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = localPoint(e);
    const drag = dragRef.current;
    if (drag) {
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        const cam = camRef.current;
        cam.x = drag.camX - dx / cam.k;
        cam.y = drag.camY - dy / cam.k;
        hoverRef.current = { nodeId: null, edgeId: null, x: p.x, y: p.y };
        scheduleDraw();
      }
      return;
    }
    const hit = hitTest(p.x, p.y);
    const prev = hoverRef.current;
    const nextNode = hit?.type === 'node' ? hit.id : null;
    const nextEdge = hit?.type === 'edge' ? hit.id : null;
    const changed = prev.nodeId !== nextNode || prev.edgeId !== nextEdge;
    hoverRef.current = { nodeId: nextNode, edgeId: nextEdge, x: p.x, y: p.y };
    e.currentTarget.style.cursor = hit ? 'pointer' : 'grab';
    if (changed) scheduleDraw();
  };

  const finishPointer = (e: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    try {
      e.currentTarget.releasePointerCapture(drag.pointerId);
    } catch {
      /* ignore */
    }
    e.currentTarget.style.cursor = 'grab';
    if (cancelled) {
      scheduleDraw();
      return;
    }
    const p = localPoint(e);
    if (drag.moved) {
      const hit = hitTest(p.x, p.y);
      hoverRef.current = { nodeId: hit?.type === 'node' ? hit.id : null, edgeId: hit?.type === 'edge' ? hit.id : null, x: p.x, y: p.y };
      scheduleDraw();
      return;
    }
    const hit = hitTest(p.x, p.y);
    const { onSelectNode: selNode, onSelectEdge: selEdge } = propsRef.current;
    if (hit?.type === 'node') {
      selNode(hit.id);
      selEdge(null);
    } else if (hit?.type === 'edge') {
      selEdge(hit.id);
      selNode(null);
    } else {
      selNode(null);
      selEdge(null);
    }
    // Refresh hover state after selection.
    const again = hitTest(p.x, p.y);
    hoverRef.current = { nodeId: again?.type === 'node' ? again.id : null, edgeId: again?.type === 'edge' ? again.id : null, x: p.x, y: p.y };
    scheduleDraw();
  };

  const onPointerLeave = () => {
    if (dragRef.current) return;
    if (hoverRef.current.nodeId || hoverRef.current.edgeId) {
      hoverRef.current = { ...hoverRef.current, nodeId: null, edgeId: null };
      scheduleDraw();
    }
  };

  return (
    <div className="graph-canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        aria-label={`Interactive transaction network graph showing ${nodes.length} accounts and ${edges.length} transactions.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onPointerLeave={onPointerLeave}
      />
      {nodes.length === 0 && (
        <div className="graph-empty">
          <strong>No accounts in view</strong>
          <span>{emptyMessage}</span>
        </div>
      )}
      {zoomControls && (
        <div className="graph-zoom" role="group" aria-label="Graph zoom controls">
          <button type="button" onClick={() => zoomCenter(1.35)} aria-label="Zoom in" title="Zoom in">
            <Plus size={15} />
          </button>
          <button type="button" onClick={() => zoomCenter(1 / 1.35)} aria-label="Zoom out" title="Zoom out">
            <Minus size={15} />
          </button>
          <span className="graph-zoom-sep" />
          <button type="button" onClick={() => fitToNodes(fitNodeIdsRef.current)} aria-label="Fit graph to view" title="Fit visible accounts to view">
            <Maximize2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
});
