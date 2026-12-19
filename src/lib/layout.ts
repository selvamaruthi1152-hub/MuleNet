import type { ClusterSummary, GraphNode, RiskBand } from '../types';

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface ClusterHull {
  id: string;
  name: string;
  score: number;
  band: RiskBand;
  points: LayoutPoint[];
  memberIds: string[];
}

export interface GraphLayout {
  positions: Record<string, LayoutPoint>;
  hulls: ClusterHull[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const CELL_W = 460;
const CELL_H = 420;
const ORIGIN_X = 90;
const ORIGIN_Y = 80;
const HULL_PAD = 28;

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function jitter(key: string, amp: number): number {
  const h = hash(key);
  return ((h % 1000) / 1000 - 0.5) * 2 * amp;
}

function convexHull(points: LayoutPoint[]): LayoutPoint[] {
  if (points.length <= 2) return points.slice();
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: LayoutPoint, a: LayoutPoint, b: LayoutPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: LayoutPoint[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: LayoutPoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function expandHull(points: LayoutPoint[], pad: number): LayoutPoint[] {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  return points.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / d) * pad, y: p.y + (dy / d) * pad };
  });
}

/**
 * Deterministic, cluster-aware constellation layout.
 *
 *  - Detected clusters are placed as islands in a grid. Flagged member accounts
 *    sit on a local ring inside each island's hull.
 *  - Merchant hubs form a dedicated column on the right.
 *  - Flagged accounts outside any detected cluster sit in a small auxiliary
 *    column so they remain inspectable.
 *  - Ordinary low-risk accounts occupy concentric outer rings grouped by bank;
 *    they only appear in the "full ledger" graph scope.
 */
export function computeGraphLayout(nodes: GraphNode[], clusters: ClusterSummary[]): GraphLayout {
  const positions: Record<string, LayoutPoint> = {};
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const clusterById = new Map(clusters.map((c) => [c.id, c]));
  const hulls: ClusterHull[] = [];

  const gridClusters = clusters.filter((c) => c.memberAccountIds.some((id) => nodeById.has(id)));
  const C = gridClusters.length;
  const cols = C === 0 ? 1 : Math.min(4, Math.ceil(Math.sqrt(C * 1.4)));
  const rows = Math.max(1, Math.ceil(Math.max(C, 1) / cols));

  // ── Cluster islands ───────────────────────────────────────────────────────
  gridClusters.forEach((cluster, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const cx = ORIGIN_X + (col + 0.5) * CELL_W;
    const cy = ORIGIN_Y + (row + 0.5) * CELL_H;
    const members = cluster.memberAccountIds.filter((id) => nodeById.has(id));
    const k = Math.max(1, members.length);
    const rx = Math.min(184, 86 + k * 15);
    const ry = Math.min(150, 70 + k * 11);
    const phase = ((hash(cluster.id) % 360) / 360) * (Math.PI / 3);
    const pts: LayoutPoint[] = [];
    members.forEach((id, i) => {
      const angle = -Math.PI / 2 + phase + (i / k) * Math.PI * 2;
      const p = {
        x: cx + Math.cos(angle) * rx + jitter(`${id}-x`, 7),
        y: cy + Math.sin(angle) * ry + jitter(`${id}-y`, 6),
      };
      positions[id] = p;
      pts.push(p);
    });
    if (pts.length >= 2) {
      const hullPts = expandHull(convexHull(pts), HULL_PAD);
      hulls.push({
        id: cluster.id,
        name: cluster.classification?.label || cluster.name,
        score: cluster.networkScore,
        band: cluster.band,
        points: hullPts,
        memberIds: members,
      });
    }
  });

  const islandsRight = ORIGIN_X + (C > 0 ? cols * CELL_W : CELL_W * 0.8);
  const interiorBottom = ORIGIN_Y + rows * CELL_H;

  // ── Merchant hub column ───────────────────────────────────────────────────
  const merchants = nodes.filter((n) => n.type === 'merchant' && !positions[n.id]).sort((a, b) => a.id.localeCompare(b.id));
  const merchantX = islandsRight + 170;
  const span = Math.max(1, rows) * CELL_H * 0.8;
  merchants.forEach((m, i) => {
    const y = ORIGIN_Y + (rows * CELL_H - span) / 2 + ((i + 0.5) / merchants.length) * span;
    positions[m.id] = { x: merchantX + jitter(`${m.id}-mx`, 26), y };
  });

  // ── Unclustered flagged accounts (auxiliary column) ───────────────────────
  const aux = nodes
    .filter((n) => n.flagged && !positions[n.id] && (!n.clusterId || !clusterById.has(n.clusterId)))
    .sort((a, b) => b.riskScore - a.riskScore || a.id.localeCompare(b.id));
  const auxX = islandsRight + 375;
  const auxSpan = Math.min(320, Math.max(0, aux.length - 1) * 110);
  aux.forEach((n, i) => {
    positions[n.id] = { x: auxX + jitter(`${n.id}-ax`, 14), y: interiorBottom / 2 - auxSpan / 2 + i * 110 + 110 };
  });

  // ── Outer rings for ordinary accounts (full ledger scope) ─────────────────
  const ordinary = nodes
    .filter((n) => !positions[n.id])
    .sort((a, b) => a.bankCode.localeCompare(b.bankCode) || a.id.localeCompare(b.id));
  if (ordinary.length) {
    const maxInteriorX = islandsRight + (aux.length ? 430 : merchants.length ? 245 : 80);
    const minX = ORIGIN_X - 20;
    const maxX = Math.max(maxInteriorX, minX + 400);
    const minY = ORIGIN_Y - 20;
    const maxY = interiorBottom + 20;
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const baseRx = (maxX - minX) / 2 + 370;
    const baseRy = (maxY - minY) / 2 + 250;
    const layers = ordinary.length > 110 ? 3 : ordinary.length > 48 ? 2 : 1;
    const layerCounts = Array.from({ length: layers }, (_, l) => Math.ceil((ordinary.length - l) / layers));
    ordinary.forEach((n, i) => {
      const layer = i % layers;
      const slot = Math.floor(i / layers);
      const count = layerCounts[layer];
      const bankIndex = ['MRD', 'NBR', 'CAS', 'ATL', 'SOV', 'HRB'].indexOf(n.bankCode);
      const angle = -Math.PI / 2 + ((slot + 0.5) / count) * Math.PI * 2 + layer * 0.13 + (bankIndex >= 0 ? 0.11 : 0);
      const radial = 1 + layer * 0.145 + jitter(`${n.id}-r`, 0.018);
      positions[n.id] = {
        x: centerX + Math.cos(angle) * baseRx * radial,
        y: centerY + Math.sin(angle) * baseRy * radial,
      };
    });
  }

  // Guarantee a position for every node even if a cluster referenced an absent member.
  nodes.forEach((n, i) => {
    if (!positions[n.id]) positions[n.id] = { x: ORIGIN_X + (i % 12) * 90, y: interiorBottom + 140 + Math.floor(i / 12) * 70 };
  });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const p = positions[n.id];
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 800;
    maxY = 600;
  }
  return { positions, hulls, bounds: { minX, minY, maxX, maxY } };
}
