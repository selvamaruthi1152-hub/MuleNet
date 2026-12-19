import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ArrowRight, ExternalLink, FilterX, Info, Layers, Network, X } from 'lucide-react';
import { useAppData } from '../state/AppData';
import { usePreferences } from '../state/Preferences';
import { useRouter } from '../lib/router';
import { computeGraphLayout } from '../lib/layout';
import type { GraphEdge, GraphNode, RiskBand } from '../types';
import { classNames, formatDateTime, money, moneyCompact } from '../lib/format';
import { GraphCanvas, type GraphCanvasHandle } from '../components/GraphCanvas';
import { AccountDetailPanel } from '../components/AccountDetailPanel';
import { BankCode, EmptyState, PageLoader, RiskBadge, ScoreBar } from '../components/UI';

type RiskFilter = 'all' | RiskBand;
type AmountFilter = 0 | 1000 | 5000 | 10000 | 25000 | 50000;

const AMOUNT_OPTIONS: { value: AmountFilter; label: string }[] = [
  { value: 0, label: 'Any amount' },
  { value: 1000, label: '≥ ₹1,000' },
  { value: 5000, label: '≥ ₹5,000' },
  { value: 10000, label: '≥ ₹10,000' },
  { value: 25000, label: '≥ ₹25,000' },
  { value: 50000, label: '≥ ₹50,000' },
];

function isVisibleByFilters(node: GraphNode, scope: 'priority' | 'full', bank: string, risk: RiskFilter, focusCluster: string): boolean {
  if (scope === 'priority' && !(node.flagged || node.type === 'merchant')) return false;
  if (bank !== 'ALL' && node.bankCode !== bank) return false;
  if (risk !== 'all') {
    if (node.type === 'merchant' && !node.flagged) return false;
    if (!node.flagged || node.riskBand !== risk) return false;
  }
  if (focusCluster !== 'ALL') {
    if (node.clusterId !== focusCluster) return false;
  }
  return true;
}

export function NetworkPage() {
  const { overview, graph, coreStatus, coreError, reloadCore, dataVersion } = useAppData();
  const { prefs, setPref } = usePreferences();
  const { query, navigate } = useRouter();
  const canvasRef = useRef<GraphCanvasHandle>(null);

  const urlAccount = query.get('account');
  const urlCluster = query.get('cluster');

  const [scope, setScope] = useState<'priority' | 'full'>(prefs.defaultGraphScope);
  const [bank, setBank] = useState('ALL');
  const [risk, setRisk] = useState<RiskFilter>('all');
  const [focusCluster, setFocusCluster] = useState<string>(urlCluster || 'ALL');
  const [minAmount, setMinAmount] = useState<AmountFilter>(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(urlAccount);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [fitNonce, setFitNonce] = useState(0);
  const [toastNote, setToastNote] = useState<string | null>(null);
  const lastUrlRef = useRef(`${urlAccount || ''}|${urlCluster || ''}`);

  // React to external URL changes (global search, cluster deep links) while mounted.
  useEffect(() => {
    const key = `${urlAccount || ''}|${urlCluster || ''}`;
    if (key === lastUrlRef.current) return;
    lastUrlRef.current = key;
    if (urlAccount) {
      setSelectedNodeId(urlAccount);
      setSelectedEdgeId(null);
      setFitNonce((n) => n + 1);
    }
    if (urlCluster) {
      setFocusCluster(urlCluster);
      setFitNonce((n) => n + 1);
    }
  }, [urlAccount, urlCluster]);

  const syncUrl = useCallback(
    (accountId: string | null, clusterId: string) => {
      const params = new URLSearchParams();
      if (accountId) params.set('account', accountId);
      if (clusterId !== 'ALL') params.set('cluster', clusterId);
      const search = params.toString();
      const next = `/network${search ? `?${search}` : ''}`;
      const key = `${accountId || ''}|${clusterId !== 'ALL' ? clusterId : ''}`;
      lastUrlRef.current = key;
      navigate(next, { replace: true, scroll: false });
    },
    [navigate],
  );

  const layout = useMemo(() => {
    if (!graph) return null;
    return computeGraphLayout(graph.nodes, graph.clusters);
  }, [graph]);

  const nodeById = useMemo(() => new Map((graph?.nodes || []).map((n) => [n.id, n])), [graph]);
  const edgeById = useMemo(() => new Map((graph?.edges || []).map((e) => [e.id, e])), [graph]);

  // Counts per risk band for the current scope/bank/cluster context (before risk chip).
  const riskCounts = useMemo(() => {
    const base: Record<RiskFilter, number> = { all: 0, high: 0, medium: 0, low: 0 };
    if (!graph) return base;
    for (const n of graph.nodes) {
      let ok = true;
      if (scope === 'priority' && !(n.flagged || n.type === 'merchant')) ok = false;
      if (bank !== 'ALL' && n.bankCode !== bank) ok = false;
      if (focusCluster !== 'ALL' && n.clusterId !== focusCluster) ok = false;
      if (!ok) continue;
      base.all += 1;
      if (n.flagged) base[n.riskBand] += 1;
      else if (scope === 'full' && n.type !== 'merchant') base.low += 1;
    }
    return base;
  }, [graph, scope, bank, focusCluster]);

  const visible = useMemo(() => {
    if (!graph) return { nodes: [] as GraphNode[], edges: [] as GraphEdge[], nodeIdSet: new Set<string>() };
    // Selection is always kept visible even when it falls outside the active filters.
    const baseIds = new Set<string>();
    for (const n of graph.nodes) {
      if (isVisibleByFilters(n, scope, bank, risk, focusCluster)) baseIds.add(n.id);
    }
    if (selectedNodeId && nodeById.has(selectedNodeId)) baseIds.add(selectedNodeId);
    const edges = graph.edges.filter((e) => baseIds.has(e.source) && baseIds.has(e.target) && e.amount >= minAmount);
    const connected = new Set<string>();
    for (const e of edges) {
      connected.add(e.source);
      connected.add(e.target);
    }
    const nodeIdSet = new Set<string>();
    const nodes: GraphNode[] = [];
    for (const n of graph.nodes) {
      if (!baseIds.has(n.id)) continue;
      const keep = minAmount === 0 || connected.has(n.id) || n.id === selectedNodeId || n.flagged || n.type === 'merchant';
      if (keep) {
        nodeIdSet.add(n.id);
        nodes.push(n);
      }
    }
    // Drop edges that reference nodes removed by the min-amount isolation rule.
    const finalEdges = edges.filter((e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target));
    return { nodes, edges: finalEdges, nodeIdSet };
  }, [graph, scope, bank, risk, focusCluster, minAmount, selectedNodeId, nodeById]);

  const visibleLayout = useMemo(() => {
    if (!layout) return null;
    const activeClusterIds = new Set(
      visible.nodes.filter((n) => n.clusterId && visible.nodeIdSet.has(n.id)).map((n) => n.clusterId as string),
    );
    const memberCounts = new Map<string, number>();
    for (const c of graph?.clusters || []) {
      let count = 0;
      for (const id of c.memberAccountIds) if (visible.nodeIdSet.has(id)) count += 1;
      memberCounts.set(c.id, count);
    }
    const hulls = layout.hulls.filter((h) => activeClusterIds.has(h.id) && (memberCounts.get(h.id) || 0) >= 2 && (focusCluster === 'ALL' || focusCluster === h.id));
    return { ...layout, hulls };
  }, [layout, visible, graph, focusCluster]);

  const visibleValue = useMemo(() => visible.edges.reduce((s, e) => s + e.amount, 0), [visible.edges]);

  const fitKey = `${scope}|${bank}|${risk}|${focusCluster}|${minAmount}|${fitNonce}|${dataVersion}|${prefs.defaultGraphScope}`;

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    syncUrl(null, focusCluster);
  }, [focusCluster, syncUrl]);

  const handleSelectNode = useCallback(
    (id: string | null) => {
      setSelectedNodeId(id);
      setSelectedEdgeId(null);
      syncUrl(id, focusCluster);
    },
    [focusCluster, syncUrl],
  );

  const handleSelectEdge = useCallback(
    (id: string | null) => {
      setSelectedEdgeId(id);
      if (id) setSelectedNodeId(null);
      syncUrl(null, focusCluster);
    },
    [focusCluster, syncUrl],
  );

  const applyFocusCluster = useCallback(
    (next: string) => {
      setFocusCluster(next);
      setSelectedEdgeId(null);
      setSelectedNodeId(null);
      syncUrl(null, next);
      setFitNonce((n) => n + 1);
    },
    [syncUrl],
  );

  const toggleFocusCluster = useCallback(
    (clusterId: string) => {
      applyFocusCluster(focusCluster === clusterId ? 'ALL' : clusterId);
    },
    [applyFocusCluster, focusCluster],
  );

  const resetFilters = () => {
    setBank('ALL');
    setRisk('all');
    setFocusCluster('ALL');
    setMinAmount(0);
    setSelectedEdgeId(null);
    setFitNonce((n) => n + 1);
    if (selectedNodeId) syncUrl(selectedNodeId, 'ALL');
  };

  if (coreStatus === 'loading' && !graph) {
    return (
      <div className="page-pad">
        <PageLoader />
      </div>
    );
  }
  if (coreError && !graph) {
    return (
      <div className="page-pad">
        <EmptyState
          title="Network graph unavailable"
          message={coreError}
          action={
            <button type="button" className="btn btn-primary" onClick={() => reloadCore()}>
              Retry loading workspace
            </button>
          }
        />
      </div>
    );
  }
  if (!graph || !layout || !visibleLayout || !overview) return null;

  const selectedEdge = selectedEdgeId ? edgeById.get(selectedEdgeId) || null : null;
  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;
  const clusters = graph.clusters;
  const focusedCluster = focusCluster !== 'ALL' ? clusters.find((c) => c.id === focusCluster) : null;
  const banks = overview.banks;
  const filterDirty = bank !== 'ALL' || risk !== 'all' || focusCluster !== 'ALL' || minAmount !== 0;

  return (
    <div className="network-page">
      <div className="network-head">
        <div className="network-head-left">
          <div className="eyebrow">Workspace · Graph intelligence</div>
          <div className="network-title-row">
            <h1 className="network-title">Network Analysis</h1>
            <span className="network-run mono">{graph.runId}</span>
          </div>
        </div>
        <div className="network-head-stats">
          <div className="nh-stat">
            <span className="nh-stat-label">Accounts in view</span>
            <span className="nh-stat-value mono">
              {visible.nodes.length}
              <span className="nh-stat-of">/ {graph.nodes.length}</span>
            </span>
          </div>
          <div className="nh-stat">
            <span className="nh-stat-label">Flows in view</span>
            <span className="nh-stat-value mono">
              {visible.edges.length.toLocaleString('en-US')}
              <span className="nh-stat-of">/ {graph.edges.length.toLocaleString('en-US')}</span>
            </span>
          </div>
          <div className="nh-stat">
            <span className="nh-stat-label">Value in view</span>
            <span className="nh-stat-value mono">{moneyCompact(visibleValue)}</span>
          </div>
          <div className="nh-stat">
            <span className="nh-stat-label">Clusters visible</span>
            <span className="nh-stat-value mono">{visibleLayout.hulls.length}</span>
          </div>
        </div>
      </div>

      <div className="network-toolbar">
        <div className="segmented" role="group" aria-label="Graph scope">
          <button
            type="button"
            className={classNames('segmented-btn', scope === 'priority' && 'active')}
            onClick={() => {
              setScope('priority');
              setFitNonce((n) => n + 1);
            }}
            title="Flagged accounts and merchant hubs"
          >
            Priority network
          </button>
          <button
            type="button"
            className={classNames('segmented-btn', scope === 'full' && 'active')}
            onClick={() => {
              setScope('full');
              setFitNonce((n) => n + 1);
            }}
            title="Entire ledger including low-risk accounts"
          >
            Full ledger
          </button>
        </div>

        <div className="toolbar-divider" />

        <label className="toolbar-field">
          <span className="toolbar-label">Bank</span>
          <select
            className="select select-sm"
            value={bank}
            onChange={(e) => {
              setBank(e.target.value);
              setFitNonce((n) => n + 1);
            }}
          >
            <option value="ALL">All banks ({banks.length})</option>
            {banks.map((b) => (
              <option key={b.code} value={b.code}>
                {b.code} · {b.name}
              </option>
            ))}
          </select>
        </label>

        <div className="toolbar-field">
          <span className="toolbar-label">Risk</span>
          <div className="chip-group" role="group" aria-label="Filter by risk band">
            {([
              ['all', 'All', riskCounts.all],
              ['high', 'High', riskCounts.high],
              ['medium', 'Medium', riskCounts.medium],
              ['low', 'Low', riskCounts.low],
            ] as [RiskFilter, string, number][]).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                className={classNames('chip', risk === value && 'active', value !== 'all' && `chip-${value}`)}
                onClick={() => {
                  setRisk(value);
                  setFitNonce((n) => n + 1);
                }}
              >
                {label} <span className="chip-count mono">{count}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="toolbar-field">
          <span className="toolbar-label">Cluster</span>
          <select
            className="select select-sm"
            value={focusCluster}
            onChange={(e) => {
              setFocusCluster(e.target.value);
              setSelectedEdgeId(null);
              syncUrl(selectedNodeId, e.target.value);
              setFitNonce((n) => n + 1);
            }}
          >
            <option value="ALL">All clusters ({clusters.length})</option>
            {clusters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} · {c.classification.label} · {c.networkScore}/100
              </option>
            ))}
          </select>
        </label>

        <label className="toolbar-field">
          <span className="toolbar-label">Min flow</span>
          <select
            className="select select-sm"
            value={minAmount}
            onChange={(e) => {
              setMinAmount(Number(e.target.value) as AmountFilter);
              setFitNonce((n) => n + 1);
            }}
          >
            {AMOUNT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <div className="toolbar-spacer" />

        <button
          type="button"
          className={classNames('toggle-btn', prefs.edgeAmountLabels && 'active')}
          onClick={() => setPref('edgeAmountLabels', !prefs.edgeAmountLabels)}
          title="Show or hide amount labels on highlighted flows"
          aria-pressed={prefs.edgeAmountLabels}
        >
          Amount labels
        </button>
        <button
          type="button"
          className={classNames('toggle-btn', prefs.showNodeLabels && 'active')}
          onClick={() => setPref('showNodeLabels', !prefs.showNodeLabels)}
          title="Show or hide account ID labels on the graph"
          aria-pressed={prefs.showNodeLabels}
        >
          Account labels
        </button>
        {filterDirty && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
            <FilterX size={13} /> Reset
          </button>
        )}
      </div>

      {focusedCluster && (
        <div className="focus-banner">
          <span className="focus-banner-dot" />
          <span>
            Cluster focus: <strong>{focusedCluster.id}</strong> · {focusedCluster.classification.label} · {focusedCluster.flaggedAccountCount} accounts · network risk{' '}
            <strong className="mono">{focusedCluster.networkScore}/100</strong>
          </span>
          <button
            type="button"
            className="focus-banner-btn"
            onClick={() => {
              setFocusCluster('ALL');
              syncUrl(selectedNodeId, 'ALL');
              setFitNonce((n) => n + 1);
            }}
          >
            Clear focus <X size={12} />
          </button>
          <button type="button" className="focus-banner-btn" onClick={() => navigate(`/clusters?cluster=${focusedCluster.id}`)}>
            Open cluster dossier <ArrowRight size={12} />
          </button>
        </div>
      )}

      <div className="network-workspace">
        <div className="network-canvas-col">
          <GraphCanvas
            ref={canvasRef}
            nodes={visible.nodes}
            edges={visible.edges}
            layout={visibleLayout}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onSelectNode={handleSelectNode}
            onSelectEdge={handleSelectEdge}
            fitKey={fitKey}
            fitNodeIds={visible.nodes.length <= 60 && selectedNodeId === null ? visible.nodes.map((n) => n.id) : null}
            edgeLabels={prefs.edgeAmountLabels}
            showLabels={prefs.showNodeLabels}
            emptyMessage={
              risk === 'low' && scope === 'priority'
                ? 'The priority network contains only flagged accounts and merchant hubs. Switch to Full ledger or change the risk filter.'
                : 'No accounts or flows match the active bank, risk, cluster and amount filters. Reset filters to restore the view.'
            }
          />

          <div className="graph-legend" aria-label="Graph legend">
            <div className="legend-group">
              <span className="legend-title">Accounts</span>
              <span className="legend-item">
                <span className="lg-node lg-high" /> High risk
              </span>
              <span className="legend-item">
                <span className="lg-node lg-medium" /> Medium risk
              </span>
              <span className="legend-item">
                <span className="lg-node lg-merchant" /> Merchant hub
              </span>
              {scope === 'full' && (
                <span className="legend-item">
                  <span className="lg-node lg-low" /> Low risk
                </span>
              )}
            </div>
            <div className="legend-group">
              <span className="legend-title">Flows</span>
              <span className="legend-item">
                <span className="lg-line lg-internal" /> Cluster internal
              </span>
              <span className="legend-item">
                <span className="lg-line lg-exposed" /> Flagged exposure
              </span>
              <span className="legend-item">
                <span className="lg-line lg-commercial" /> Commercial
              </span>
              {scope === 'full' && (
                <span className="legend-item">
                  <span className="lg-line lg-normal" /> Standard
                </span>
              )}
            </div>
          </div>

          <div className="graph-hint">
            <span>Scroll to zoom</span>
            <span className="hint-dot" />
            <span>Drag to pan</span>
            <span className="hint-dot" />
            <span>Click to inspect</span>
          </div>

          {selectedNode && (
            <div className="graph-selection-chip">
              <span className={classNames('risk-dot', `dot-${selectedNode.riskBand}`)} />
              <span className="mono">{selectedNode.id}</span>
              <span className="graph-selection-name">{selectedNode.holderName}</span>
              <button type="button" onClick={clearSelection} aria-label="Clear selected account">
                <X size={12} />
              </button>
            </div>
          )}
          {toastNote && <div className="graph-toast">{toastNote}</div>}
        </div>

        <aside className="network-inspector" aria-label="Network inspector">
          {selectedNode ? (
            <AccountDetailPanel
              accountId={selectedNode.id}
              onClose={clearSelection}
              onSelectAccount={(id) => handleSelectNode(id)}
              onOpenCluster={(clusterId) => navigate(`/clusters?cluster=${clusterId}`)}
              onOpenExplorer={(accountId) => navigate(`/transactions?account=${accountId}`)}
            />
          ) : selectedEdge ? (
            <EdgeInspector
              edge={selectedEdge}
              nodeById={nodeById}
              onClose={() => handleSelectEdge(null)}
              onInspectNode={(id) => handleSelectNode(id)}
              onOpenExplorer={(txId) => navigate(`/transactions?q=${txId}`)}
              onFocusCluster={applyFocusCluster}
            />
          ) : (
            <NetworkBrief
              graph={graph}
              scope={scope}
              visibleNodes={visible.nodes.length}
              visibleEdges={visible.edges.length}
              focusCluster={focusCluster}
              onFocusCluster={toggleFocusCluster}
              onSelectNode={(id) => handleSelectNode(id)}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

function NetworkBrief({
  graph,
  scope,
  visibleNodes,
  visibleEdges,
  focusCluster,
  onFocusCluster,
  onSelectNode,
}: {
  graph: NonNullable<ReturnType<typeof useAppData>['graph']>;
  scope: 'priority' | 'full';
  visibleNodes: number;
  visibleEdges: number;
  focusCluster: string;
  onFocusCluster: (id: string) => void;
  onSelectNode: (id: string) => void;
}) {
  const flagged = graph.nodes.filter((n) => n.flagged);
  const merchants = graph.nodes.filter((n) => n.type === 'merchant');
  return (
    <div className="network-brief">
      <div className="brief-head">
        <div className="brief-icon">
          <Network size={17} />
        </div>
        <div>
          <div className="brief-title">Network inspector</div>
          <div className="brief-sub">Select an account node or transaction flow to investigate.</div>
        </div>
      </div>

      <div className="brief-section">
        <div className="section-heading">
          <span>How to read the graph</span>
        </div>
        <ul className="brief-list">
          <li>
            <span className="brief-bullet brief-bullet-red" />
            <span>
              <strong>Flagged accounts</strong> are sized and coloured by risk band. Hover for a summary, click to open the full account dossier.
            </span>
          </li>
          <li>
            <span className="brief-bullet brief-bullet-teal" />
            <span>
              <strong>Merchant hubs</strong> are legitimate high-volume businesses. They are shown as context and are not treated as suspicious merely for volume.
            </span>
          </li>
          <li>
            <span className="brief-bullet brief-bullet-amber" />
            <span>
              <strong>Dashed hulls</strong> group flagged accounts that the network engine has linked into a suspicious cluster. Internal flows are drawn in red, exposed flows in amber.
            </span>
          </li>
          <li>
            <span className="brief-bullet brief-bullet-slate" />
            <span>
              <strong>Arrows</strong> show the direction of funds. Click any flow to see amount, channel, timestamp and the accounts involved.
            </span>
          </li>
        </ul>
      </div>

      <div className="brief-section">
        <div className="section-heading">
          <span>Current view</span>
          <span className="section-heading-meta">{scope === 'priority' ? 'Priority network' : 'Full ledger'}</span>
        </div>
        <div className="brief-stats">
          <div>
            <span className="brief-stat-label">Accounts shown</span>
            <span className="brief-stat-value mono">{visibleNodes}</span>
          </div>
          <div>
            <span className="brief-stat-label">Flows shown</span>
            <span className="brief-stat-value mono">{visibleEdges.toLocaleString('en-US')}</span>
          </div>
          <div>
            <span className="brief-stat-label">Flagged accounts</span>
            <span className="brief-stat-value mono">{flagged.length}</span>
          </div>
          <div>
            <span className="brief-stat-label">Merchant hubs</span>
            <span className="brief-stat-value mono">{merchants.length}</span>
          </div>
        </div>
        <div className="brief-note">
          <Info size={13} /> Every statistic in this view comes from the active dataset and the latest pipeline run. Graph scope is display-only and does not change scoring.
        </div>
      </div>

      <div className="brief-section">
        <div className="section-heading">
          <span>Detected clusters</span>
          <span className="section-heading-meta">{graph.clusters.length}</span>
        </div>
        <div className="brief-clusters">
          {graph.clusters.map((c) => (
            <button
              key={c.id}
              type="button"
              className={classNames('brief-cluster', focusCluster === c.id && 'active')}
              onClick={() => onFocusCluster(c.id)}
              title={focusCluster === c.id ? 'Clear cluster focus' : `Focus cluster ${c.id}`}
            >
              <div className="brief-cluster-top">
                <span className={classNames('risk-dot', `dot-${c.band}`)} />
                <span className="mono brief-cluster-id">{c.id}</span>
                <span className="brief-cluster-name">{c.classification.label}</span>
                <span className={classNames('mono brief-cluster-score', `score-${c.band}`)}>{c.networkScore}</span>
              </div>
              <ScoreBar score={c.networkScore} band={c.band} thresholds={graph.thresholds} compact />
              <div className="brief-cluster-meta">
                <span>{c.flaggedAccountCount} accounts</span>
                <span>·</span>
                <span>{c.stats.bankCount} banks</span>
                <span>·</span>
                <span>{moneyCompact(c.stats.internalValue)} internal</span>
              </div>
            </button>
          ))}
        </div>
        <div className="brief-foot">
          <span>Largest flagged accounts</span>
          <div className="brief-top-accounts">
            {flagged
              .slice()
              .sort((a, b) => b.riskScore - a.riskScore || a.id.localeCompare(b.id))
              .slice(0, 5)
              .map((n) => (
                <button key={n.id} type="button" className="brief-account-row" onClick={() => onSelectNode(n.id)}>
                  <span className={classNames('risk-dot', `dot-${n.riskBand}`)} />
                  <span className="mono">{n.id}</span>
                  <span className="brief-account-name">{n.holderName}</span>
                  <span className="mono brief-account-score">{n.riskScore}</span>
                </button>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const EDGE_CLASS_COPY: Record<string, { label: string; description: string; color: string }> = {
  internal: { label: 'Cluster internal', description: 'Both accounts belong to the same detected cluster — this is the flow the network engine linked.', color: '#d64c40' },
  exposed: { label: 'Flagged exposure', description: 'One flagged account transacts with an account outside its cluster.', color: '#b86e0a' },
  commercial: { label: 'Commercial flow', description: 'Flow involving a legitimate merchant hub. High volume alone is not a risk driver.', color: '#17897d' },
  normal: { label: 'Standard flow', description: 'Ordinary ledger activity between non-flagged accounts.', color: '#8d7a94' },
};

function EdgeInspector({
  edge,
  nodeById,
  onClose,
  onInspectNode,
  onOpenExplorer,
  onFocusCluster,
}: {
  edge: GraphEdge;
  nodeById: Map<string, GraphNode>;
  onClose: () => void;
  onInspectNode: (id: string) => void;
  onOpenExplorer: (txId: string) => void;
  onFocusCluster: (clusterId: string) => void;
}) {
  const sender = nodeById.get(edge.source);
  const receiver = nodeById.get(edge.target);
  const cls = EDGE_CLASS_COPY[edge.edgeClass] || EDGE_CLASS_COPY.normal;
  return (
    <div className="edge-inspector">
      <div className="edge-head">
        <div>
          <div className="micro-label">Transaction flow</div>
          <div className="edge-id mono">{edge.id}</div>
          <div className="edge-amount mono">{money(edge.amount, 2)}</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close flow inspector">
          <X size={16} />
        </button>
      </div>

      <div className="edge-class-card" style={{ borderLeftColor: cls.color }}>
        <div className="edge-class-label">{cls.label}</div>
        <div className="edge-class-desc">{cls.description}</div>
        {edge.internalClusterId && (
          <button type="button" className="link-btn" onClick={() => onFocusCluster(edge.internalClusterId as string)}>
            <Layers size={12} /> Focus {edge.internalClusterId} in graph
          </button>
        )}
      </div>

      <div className="edge-route">
        <AccountEnd node={sender} id={edge.source} role="Sender" onInspect={onInspectNode} />
        <div className="edge-route-link">
          <div className="edge-route-line" />
          <div className="edge-route-arrow">
            <ArrowLeftRight size={14} />
          </div>
          <div className="edge-route-caption mono">
            {edge.sourceBank} → {edge.targetBank}
          </div>
        </div>
        <AccountEnd node={receiver} id={edge.target} role="Receiver" onInspect={onInspectNode} />
      </div>

      <div className="edge-meta-grid">
        <div className="kv">
          <span className="kv-label">Timestamp (UTC)</span>
          <span className="kv-value mono">{formatDateTime(edge.timestamp)}</span>
        </div>
        <div className="kv">
          <span className="kv-label">Channel</span>
          <span className="kv-value">{edge.channel}</span>
        </div>
        <div className="kv">
          <span className="kv-label">Originating bank</span>
          <span className="kv-value">
            <BankCode code={edge.sourceBank} />
          </span>
        </div>
        <div className="kv">
          <span className="kv-label">Receiving bank</span>
          <span className="kv-value">
            <BankCode code={edge.targetBank} />
          </span>
        </div>
        <div className="kv">
          <span className="kv-label">Memo</span>
          <span className="kv-value">{edge.memo}</span>
        </div>
        <div className="kv">
          <span className="kv-label">Cross-bank</span>
          <span className="kv-value">{edge.sourceBank !== edge.targetBank ? 'Yes' : 'No — same institution'}</span>
        </div>
      </div>

      {(sender || receiver) && (
        <div className="edge-actions">
          {sender && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onInspectNode(sender.id)}>
              Inspect sender {sender.id}
            </button>
          )}
          {receiver && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onInspectNode(receiver.id)}>
              Inspect receiver {receiver.id}
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenExplorer(edge.id)}>
            <ExternalLink size={13} /> Open in Transaction Explorer
          </button>
        </div>
      )}
    </div>
  );
}

function AccountEnd({ node, id, role, onInspect }: { node?: GraphNode; id: string; role: string; onInspect: (id: string) => void }) {
  if (!node) {
    return (
      <div className="edge-end">
        <div className="micro-label">{role}</div>
        <div className="mono">{id}</div>
      </div>
    );
  }
  return (
    <button type="button" className="edge-end edge-end-btn" onClick={() => onInspect(node.id)} title={`Inspect ${node.id}`}>
      <div className="micro-label">{role}</div>
      <div className="edge-end-name">{node.holderName}</div>
      <div className="edge-end-id mono">{node.id}</div>
      <div className="edge-end-meta">
        <BankCode code={node.bankCode} title={node.bankName} />
        {node.flagged ? <RiskBadge band={node.riskBand} /> : <span className="tag-neutral">{node.type === 'merchant' ? 'Merchant hub' : `Low risk · ${node.riskScore}`}</span>}
      </div>
    </button>
  );
}
