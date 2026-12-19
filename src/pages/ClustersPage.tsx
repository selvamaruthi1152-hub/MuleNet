import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Layers,
  ListFilter,
  Network,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { useRouter } from '../lib/router';
import { api, ApiError } from '../lib/api';
import type { ClusterAccount, ClusterDetail, ClusterFull, ClusterSummary, GraphEdge, GraphNode, TransactionRow } from '../types';
import type { GraphLayout, LayoutPoint } from '../lib/layout';
import {
  BANK_COLORS,
  classNames,
  durationShort,
  formatDateShort,
  formatDateTime,
  formatDateTimeShort,
  humanPattern,
  money,
  moneyCompact,
  pct,
  shortId,
} from '../lib/format';
import { GraphCanvas } from '../components/GraphCanvas';
import { AccountDetailPanel } from '../components/AccountDetailPanel';
import {
  BankCode,
  Drawer,
  EmptyState,
  ErrorState,
  FlagBadge,
  PageHeader,
  Panel,
  RiskBadge,
  ScoreBar,
  ScoreValue,
  SkeletonRows,
} from '../components/UI';

type TxScopeFilter = 'all' | 'internal' | 'inbound' | 'outbound';

interface ClusterListResponse {
  items: (ClusterSummary & { narrative: string })[];
  thresholds: { medium: number; flag: number; high: number };
  runId: string;
}

const CLUSTER_TYPE_ICON_TONE: Record<string, string> = {
  circular: 'tone-red',
  smurfing: 'tone-amber',
  funnel: 'tone-berry',
  layering: 'tone-violet',
};

function clusterTone(key: string): string {
  return CLUSTER_TYPE_ICON_TONE[key] || 'tone-slate';
}

export function ClustersPage() {
  const { overview, dataVersion, pushToast } = useAppData();
  const { query, navigate } = useRouter();
  const urlCluster = query.get('cluster');

  const [list, setList] = useState<ClusterListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(urlCluster);
  const [detail, setDetail] = useState<ClusterDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [drawerAccountId, setDrawerAccountId] = useState<string | null>(null);
  const [txFilter, setTxFilter] = useState<TxScopeFilter>('all');
  const [showAllTx, setShowAllTx] = useState(false);
  const [selectedGraphNode, setSelectedGraphNode] = useState<string | null>(null);
  const [selectedGraphEdge, setSelectedGraphEdge] = useState<string | null>(null);
  const lastUrlRef = useRef(urlCluster || '');

  // Load cluster master list.
  useEffect(() => {
    const ctrl = new AbortController();
    setListLoading(true);
    setListError(null);
    api
      .clusters(ctrl.signal)
      .then((res) => {
        setList(res);
        setListLoading(false);
        setSelectedId((prev) => {
          if (prev && res.items.some((c) => c.id === prev)) return prev;
          return res.items[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setListError(err instanceof ApiError ? err.message : 'Unable to load clusters');
        setListLoading(false);
      });
    return () => ctrl.abort();
  }, [dataVersion, reloadTick]);

  // React to external deep links (global search, network focus banner).
  useEffect(() => {
    const next = urlCluster || '';
    if (next === lastUrlRef.current) return;
    lastUrlRef.current = next;
    if (next) {
      setSelectedId(next);
      setDrawerAccountId(null);
    }
  }, [urlCluster]);

  const selectCluster = useCallback(
    (id: string, replace = true) => {
      setSelectedId(id);
      setDrawerAccountId(null);
      setTxFilter('all');
      setShowAllTx(false);
      setSelectedGraphNode(null);
      setSelectedGraphEdge(null);
      lastUrlRef.current = id;
      const target = `/clusters?cluster=${encodeURIComponent(id)}`;
      navigate(target, { replace, scroll: false });
    },
    [navigate],
  );

  // Ensure URL reflects the effective selection once the list arrives.
  useEffect(() => {
    if (selectedId && selectedId !== lastUrlRef.current) {
      lastUrlRef.current = selectedId;
      navigate(`/clusters?cluster=${encodeURIComponent(selectedId)}`, { replace: true, scroll: false });
    }
  }, [selectedId, navigate]);

  // Load selected cluster dossier.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const ctrl = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    api
      .cluster(selectedId, ctrl.signal)
      .then((res) => {
        setDetail(res);
        setDetailLoading(false);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setDetailError(err instanceof ApiError ? err.message : 'Unable to load cluster detail');
        setDetailLoading(false);
      });
    return () => ctrl.abort();
  }, [selectedId, dataVersion, reloadTick]);

  const activeDetail = detail && detail.cluster.id === selectedId ? detail : null;

  // ── Flow map model ─────────────────────────────────────────────────────────
  const flowModel = useMemo(() => {
    if (!activeDetail) return null;
    const { cluster, accounts, transactions } = activeDetail;
    const memberMap = new Map(accounts.map((a) => [a.id, a]));
    const nodes = new Map<string, GraphNode>();
    for (const a of accounts) {
      nodes.set(a.id, {
        id: a.id,
        holderName: a.holderName,
        bankCode: a.bankCode,
        bankName: a.bankName,
        type: a.type,
        segment: a.segment,
        riskScore: a.score,
        riskBand: a.band,
        flagged: true,
        clusterId: cluster.id,
        totalIn: 0,
        totalOut: 0,
        uniqueSenders: 0,
        uniqueReceivers: 0,
        chainDepth: a.featureSummary.chainDepth,
        maxCycleLength: a.featureSummary.maxCycleLength,
      });
    }
    for (const tx of transactions) {
      const parties: [string, 'sender' | 'receiver'][] = [
        [tx.senderId, 'sender'],
        [tx.receiverId, 'receiver'],
      ];
      for (const [id, role] of parties) {
        if (nodes.has(id)) continue;
        const risk = role === 'sender' ? tx.senderRisk : tx.receiverRisk;
        nodes.set(id, {
          id,
          holderName: role === 'sender' ? tx.senderName : tx.receiverName,
          bankCode: role === 'sender' ? tx.senderBank : tx.receiverBank,
          bankName: role === 'sender' ? tx.senderBankName : tx.receiverBankName,
          type: role === 'sender' ? tx.senderType : tx.receiverType,
          segment: 'External counterparty',
          riskScore: risk.score,
          riskBand: risk.band,
          flagged: risk.flagged,
          clusterId: risk.clusterId,
          totalIn: 0,
          totalOut: 0,
          uniqueSenders: 0,
          uniqueReceivers: 0,
          chainDepth: 0,
          maxCycleLength: 0,
        });
      }
    }
    const edges: GraphEdge[] = transactions.map((t) => ({
      id: t.id,
      source: t.senderId,
      target: t.receiverId,
      amount: t.amount,
      timestamp: t.timestamp,
      sourceBank: t.senderBank,
      targetBank: t.receiverBank,
      channel: t.channel,
      memo: t.memo,
      senderFlagged: t.senderRisk.flagged,
      receiverFlagged: t.receiverRisk.flagged,
      edgeClass: t.scope === 'internal' ? 'internal' : 'exposed',
      internalClusterId: t.scope === 'internal' ? cluster.id : null,
    }));

    // Deterministic two-ring layout: members inside the hull, counterparties outside.
    const positions: Record<string, LayoutPoint> = {};
    const members = accounts.slice().sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const mk = Math.max(1, members.length);
    const innerRx = mk > 6 ? 124 : 108;
    const innerRy = mk > 6 ? 98 : 92;
    members.forEach((a, i) => {
      const angle = -Math.PI / 2 + (i / mk) * Math.PI * 2;
      const dynamicRx = innerRx + (i % 2) * 20;
      const dynamicRy = innerRy + (i % 2) * 8;
      positions[a.id] = { x: Math.cos(angle) * dynamicRx, y: Math.sin(angle) * dynamicRy };
    });
    const externals = Array.from(nodes.values())
      .filter((n) => !memberMap.has(n.id))
      .sort((a, b) => (a.type === 'merchant' ? 1 : 0) - (b.type === 'merchant' ? 1 : 0) || a.bankCode.localeCompare(b.bankCode) || a.id.localeCompare(b.id));
    const ek = Math.max(1, externals.length);
    const layers = ek > 26 ? 2 : 1;
    const outerBase = 260;
    externals.forEach((n, i) => {
      const layer = layers === 1 ? 0 : i % 2;
      const slot = layers === 1 ? i : Math.floor(i / 2);
      const slots = layers === 1 ? ek : Math.ceil(ek / 2);
      const angle = -Math.PI / 2 + ((slot + 0.5) / Math.max(1, slots)) * Math.PI * 2 + layer * 0.05;
      const rx = outerBase + layer * 74 + (slots <= 6 ? 24 : 0);
      const ry = (outerBase + layer * 74) * 0.72;
      positions[n.id] = { x: Math.cos(angle) * rx, y: Math.sin(angle) * ry };
    });

    // Hull ring around the members.
    const hullPts: LayoutPoint[] = [];
    const hrx = innerRx + 48;
    const hry = innerRy + 42;
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      hullPts.push({ x: Math.cos(angle) * hrx, y: Math.sin(angle) * hry });
    }
    const layout: GraphLayout = {
      positions,
      hulls: [{ id: cluster.id, name: cluster.classification.label, score: cluster.networkScore, band: cluster.band, points: hullPts, memberIds: members.map((m) => m.id) }],
      bounds: { minX: -400, minY: -300, maxX: 400, maxY: 300 },
    };
    return { nodes: Array.from(nodes.values()), edges, layout, memberIds: new Set(members.map((m) => m.id)), nodeMap: nodes };
  }, [activeDetail]);

  const hotNode = selectedGraphNode && flowModel ? flowModel.nodeMap.get(selectedGraphNode) || null : null;
  const hotEdge = selectedGraphEdge && activeDetail ? activeDetail.transactions.find((t) => t.id === selectedGraphEdge) || null : null;

  const filteredTx = useMemo(() => {
    if (!activeDetail) return [];
    if (txFilter === 'all') return activeDetail.transactions;
    return activeDetail.transactions.filter((t) => t.scope === txFilter);
  }, [activeDetail, txFilter]);

  const sortedTimeline = useMemo(() => filteredTx.slice().sort((a, b) => b.timestamp.localeCompare(a.timestamp) || a.id.localeCompare(b.id)), [filteredTx]);
  const scopeCounts = useMemo(() => {
    const c = { all: 0, internal: 0, inbound: 0, outbound: 0 };
    if (activeDetail) {
      c.all = activeDetail.transactions.length;
      for (const t of activeDetail.transactions) {
        if (t.scope === 'internal') c.internal += 1;
        else if (t.scope === 'inbound') c.inbound += 1;
        else c.outbound += 1;
      }
    }
    return c;
  }, [activeDetail]);
  const timelineVisible = showAllTx ? sortedTimeline : sortedTimeline.slice(0, 18);

  const countByScope = (rows: TransactionRow[], scope: 'internal' | 'inbound' | 'outbound') => rows.filter((t) => t.scope === scope).length;

  const exportDossier = () => {
    if (!activeDetail) return;
    const blob = new Blob([JSON.stringify(activeDetail, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDetail.cluster.id}-dossier.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast({ kind: 'info', title: `Dossier exported`, message: `${activeDetail.cluster.id} downloaded as JSON.` });
  };

  if (listLoading && !list) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="Investigation" title="Suspicious Clusters" description="Loading cluster dossiers…" />
        <SkeletonRows rows={8} cols={5} />
      </div>
    );
  }
  if (listError && !list) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="Investigation" title="Suspicious Clusters" />
        <ErrorState message={listError} onRetry={() => setReloadTick((t) => t + 1)} />
      </div>
    );
  }
  if (!list) return null;

  const selectedSummary = list.items.find((c) => c.id === selectedId) || null;
  const noClusters = list.items.length === 0;

  return (
    <div className="page-pad">
      <PageHeader
        eyebrow="Investigation · Network linkage"
        title="Suspicious Clusters"
        description="Flagged accounts connected through actual transaction flow, grouped into weakly connected components of at least three accounts. Each dossier explains the network risk score, the evidence and the flows that tie the accounts together."
        meta={overview ? <span className="header-run-chip mono">{overview.dataset.runId}</span> : undefined}
        actions={
          activeDetail ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={exportDossier}>
                <FileText size={14} /> Export dossier
              </button>
              <button type="button" className="btn btn-primary" onClick={() => navigate(`/network?cluster=${activeDetail.cluster.id}`)}>
                <Network size={14} /> Open in network graph
              </button>
            </>
          ) : undefined
        }
      />

      {noClusters ? (
        <Panel>
          <EmptyState
            title="No suspicious clusters detected"
            message="No group of three or more flagged accounts is connected by transaction flow under the current thresholds. The full ledger remains available in the risk register and network graph."
            icon={<Layers size={20} />}
          />
        </Panel>
      ) : (
        <div className="clusters-layout">
          <aside className="cluster-master" aria-label="Detected clusters">
            <div className="cluster-master-head">
              <div>
                <div className="cluster-master-title">Detected clusters</div>
                <div className="cluster-master-sub">{list.items.length} linked networks · ranked by network risk</div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setReloadTick((t) => t + 1)} title="Refresh cluster list" aria-label="Refresh cluster list">
                <RefreshCw size={14} />
              </button>
            </div>
            <div className="cluster-master-list">
              {list.items.map((c) => {
                const active = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={classNames('cluster-card', active && 'active')}
                    onClick={() => selectCluster(c.id)}
                    aria-current={active ? 'true' : undefined}
                  >
                    <div className="cluster-card-top">
                      <span className="mono cluster-card-id">{c.id}</span>
                      <span className={classNames('cluster-card-score mono', `score-${c.band}`)}>{c.networkScore}</span>
                    </div>
                    <div className="cluster-card-name">{c.classification.label}</div>
                    <ScoreBar score={c.networkScore} band={c.band} thresholds={list.thresholds} compact />
                    <div className="cluster-card-meta">
                      <span>
                        <strong className="mono">{c.flaggedAccountCount}</strong> accounts
                      </span>
                      <span className="meta-sep">·</span>
                      <span>
                        <strong className="mono">{c.stats.bankCount}</strong> banks
                      </span>
                      <span className="meta-sep">·</span>
                      <span className="mono">{moneyCompact(c.stats.internalValue)}</span>
                    </div>
                    <div className="cluster-card-foot">
                      <span className="cluster-band-tag">
                        <span className={classNames('risk-dot', `dot-${c.band}`)} /> {c.band === 'high' ? 'High network risk' : c.band === 'medium' ? 'Medium network risk' : 'Low network risk'}
                      </span>
                      <span className="cluster-card-banks">
                        {c.banks.slice(0, 4).map((b) => (
                          <span key={b} className="bank-dot" style={{ background: BANK_COLORS[b] || '#8d7a94' }} title={b} />
                        ))}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="cluster-detail">
            {detailError && (
              <ErrorState title="Cluster dossier unavailable" message={detailError} onRetry={() => setReloadTick((t) => t + 1)} />
            )}
            {!activeDetail && detailLoading && (
              <Panel>
                <SkeletonRows rows={10} cols={4} />
              </Panel>
            )}
            {!activeDetail && !detailLoading && !detailError && (
              <Panel>
                <EmptyState title="Select a cluster" message="Choose a detected cluster from the list to open its dossier." />
              </Panel>
            )}
            {activeDetail && activeDetail.cluster.id === selectedId && (
              <ClusterDossier
                detail={activeDetail}
                flowModel={flowModel}
                txFilter={txFilter}
                setTxFilter={setTxFilter}
                scopeCounts={scopeCounts}
                timelineVisible={timelineVisible}
                sortedTimeline={sortedTimeline}
                showAllTx={showAllTx}
                setShowAllTx={setShowAllTx}
                selectedGraphNode={selectedGraphNode}
                selectedGraphEdge={selectedGraphEdge}
                setSelectedGraphNode={setSelectedGraphNode}
                setSelectedGraphEdge={setSelectedGraphEdge}
                hotNode={hotNode}
                hotEdge={hotEdge}
                onOpenAccount={setDrawerAccountId}
                onOpenNetwork={(accountId) => navigate(accountId ? `/network?account=${accountId}&cluster=${activeDetail.cluster.id}` : `/network?cluster=${activeDetail.cluster.id}`)}
                onOpenTransaction={(txId) => navigate(`/transactions?q=${txId}`)}
                dataVersion={dataVersion}
                loading={detailLoading}
                selectedSummary={selectedSummary}
                countByScope={countByScope}
              />
            )}
          </div>
        </div>
      )}

      <Drawer
        open={!!drawerAccountId}
        onClose={() => setDrawerAccountId(null)}
        width={480}
        title={<span className="mono">{drawerAccountId || 'Account'}</span>}
        subtitle="Account dossier within cluster investigation"
      >
        {drawerAccountId && (
          <AccountDetailPanel
            accountId={drawerAccountId}
            showHeaderClose={false}
            onSelectAccount={(id) => setDrawerAccountId(id)}
            onOpenNetwork={(id) => {
              setDrawerAccountId(null);
              navigate(`/network?account=${id}${activeDetail ? `&cluster=${activeDetail.cluster.id}` : ''}`);
            }}
            onOpenExplorer={(id) => {
              setDrawerAccountId(null);
              navigate(`/transactions?q=${id}`);
            }}
          />
        )}
      </Drawer>
    </div>
  );
}

function ClusterDossier({
  detail,
  flowModel,
  txFilter,
  setTxFilter,
  scopeCounts,
  timelineVisible,
  sortedTimeline,
  showAllTx,
  setShowAllTx,
  selectedGraphNode,
  selectedGraphEdge,
  setSelectedGraphNode,
  setSelectedGraphEdge,
  hotNode,
  hotEdge,
  onOpenAccount,
  onOpenNetwork,
  onOpenTransaction,
  dataVersion,
  loading,
  selectedSummary,
  countByScope,
}: {
  detail: ClusterDetail;
  flowModel: { nodes: GraphNode[]; edges: GraphEdge[]; layout: GraphLayout; memberIds: Set<string>; nodeMap: Map<string, GraphNode> } | null;
  txFilter: TxScopeFilter;
  setTxFilter: (f: TxScopeFilter) => void;
  scopeCounts: { all: number; internal: number; inbound: number; outbound: number };
  timelineVisible: TransactionRow[];
  sortedTimeline: TransactionRow[];
  showAllTx: boolean;
  setShowAllTx: (v: boolean) => void;
  selectedGraphNode: string | null;
  selectedGraphEdge: string | null;
  setSelectedGraphNode: (id: string | null) => void;
  setSelectedGraphEdge: (id: string | null) => void;
  hotNode: GraphNode | null;
  hotEdge: TransactionRow | null;
  onOpenAccount: (id: string) => void;
  onOpenNetwork: (accountId: string | null) => void;
  onOpenTransaction: (id: string) => void;
  dataVersion: number;
  loading: boolean;
  selectedSummary: (ClusterSummary & { narrative: string }) | null;
  countByScope: (rows: TransactionRow[], scope: 'internal' | 'inbound' | 'outbound') => number;
}) {
  const c: ClusterFull = detail.cluster;
  const { accounts, thresholds, cluster } = detail;
  const totalReasonPoints = c.riskReasons.reduce((s, r) => s + r.points, 0);
  const memberIds = new Set(accounts.map((a) => a.id));
  const sortedAccounts = accounts.slice().sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const memberCount = c.flaggedAccountCount;
  const memberIn = timelineVisible.filter((t) => t.scope === 'inbound').length;

  return (
    <div className={classNames('cluster-dossier', loading && 'dossier-refreshing')}>
      {/* ── Dossier header ─────────────────────────────────────────────── */}
      <section className="panel dossier-hero">
        <div className="dossier-hero-main">
          <div className="dossier-hero-top">
            <span className="mono dossier-id">{c.id}</span>
            <span className={classNames('cluster-type-pill', clusterTone(c.classification.key))}>
              <Layers size={12} /> {c.classification.label}
            </span>
            <RiskBadge band={c.band} />
            <FlagBadge flagged label="Detected network" />
            <span className="tag-neutral">{memberCount} flagged accounts</span>
          </div>
          <h2 className="dossier-title">{c.name}</h2>
          <p className="dossier-narrative">{c.narrative || selectedSummary?.narrative}</p>
        </div>
        <div className="dossier-score-block">
          <div className="micro-label">Network risk score</div>
          <div className="dossier-score-row">
            <span className={classNames('dossier-score-value mono', `score-${c.band}`)}>{c.networkScore}</span>
            <span className="dossier-score-denom mono">/ 100</span>
          </div>
          <ScoreBar score={c.networkScore} band={c.band} thresholds={thresholds} />
          <div className="dossier-score-sub">
            Average member score <strong className="mono">{c.averageAccountScore}</strong> · peak <strong className="mono">{c.maxAccountScore}</strong>
          </div>
        </div>
      </section>

      {/* ── Key metrics ────────────────────────────────────────────────── */}
      <div className="dossier-metrics">
        <div className="dossier-metric">
          <span className="dossier-metric-label">Flagged members</span>
          <span className="dossier-metric-value mono">{c.flaggedAccountCount}</span>
          <span className="dossier-metric-sub">{c.highRiskCount} high risk · avg {c.averageAccountScore}</span>
        </div>
        <div className="dossier-metric">
          <span className="dossier-metric-label">Institutions involved</span>
          <span className="dossier-metric-value mono">{c.stats.bankCount}</span>
          <span className="dossier-metric-sub">
            <span className="bank-dot-row">
              {c.banks.map((b) => (
                <span key={b} className="bank-dot" style={{ background: BANK_COLORS[b] || '#8d7a94' }} title={b} />
              ))}
            </span>
            {c.banks.join(' · ')}
          </span>
        </div>
        <div className="dossier-metric">
          <span className="dossier-metric-label">Internal transfers</span>
          <span className="dossier-metric-value mono">{c.stats.internalTxCount}</span>
          <span className="dossier-metric-sub">{money(c.stats.internalValue)} moved between members</span>
        </div>
        <div className="dossier-metric">
          <span className="dossier-metric-label">External inflows</span>
          <span className="dossier-metric-value mono">{c.stats.externalInCount}</span>
          <span className="dossier-metric-sub">{money(c.stats.externalInValue)} from {c.stats.externalSenders} senders</span>
        </div>
        <div className="dossier-metric">
          <span className="dossier-metric-label">External outflows</span>
          <span className="dossier-metric-value mono">{c.stats.externalOutCount}</span>
          <span className="dossier-metric-sub">{money(c.stats.externalOutValue)} to {c.stats.externalRecipients} recipients</span>
        </div>
        <div className="dossier-metric">
          <span className="dossier-metric-label">Active window</span>
          <span className="dossier-metric-value mono dossier-metric-value-sm">{durationShort(c.stats.activeSpanMs)}</span>
          <span className="dossier-metric-sub">
            {formatDateShort(c.stats.firstActivity)} – {formatDateShort(c.stats.lastActivity)} · depth {c.stats.maxChainDepth} · loop {c.stats.maxCycleLength || '—'}
          </span>
        </div>
      </div>

      {/* ── Narrative, evidence & network score composition ─────────────── */}
      <div className="dossier-two-col">
        <Panel
          title="Investigation brief"
          subtitle="What the pattern looks like and the evidence supporting it"
          actions={
            <span className="panel-tag">
              <FileText size={12} /> Rule-generated from graph evidence
            </span>
          }
        >
          <div className="brief-narrative">
            <p>{c.narrative || selectedSummary?.narrative}</p>
          </div>
          <div className="evidence-heading">Supporting evidence</div>
          <ul className="evidence-list">
            {c.evidence.map((ev, i) => (
              <li key={i}>
                <CheckCircle2 size={14} className="evidence-icon" />
                <span>{ev}</span>
              </li>
            ))}
          </ul>
          <div className="typology-strip">
            <div className="typology-item">
              <span className="micro-label">Pattern fingerprint</span>
              <div className="typology-tags">
                {c.flags.circular && <span className="typology-tag">Circular flow</span>}
                {c.flags.layering && <span className="typology-tag">Multi-hop layering</span>}
                {c.flags.structuring && <span className="typology-tag">Structuring / smurfing</span>}
                {!c.flags.circular && !c.flags.layering && !c.flags.structuring && <span className="typology-tag">Funnel & rapid distribution</span>}
              </div>
            </div>
            <div className="typology-item">
              <span className="micro-label">Rule hits across members</span>
              <div className="typology-tags">
                {Object.entries(c.stats.codeCounts)
                  .sort((a, b) => b[1] - a[1])
                  .map(([code, count]) => (
                    <span className="typology-tag typology-tag-muted" key={code}>
                      {humanPattern(code)} <span className="mono">×{count}</span>
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </Panel>

        <Panel
          title="Network risk composition"
          subtitle="Additive model — points are prioritisation weights, not probabilities"
          actions={<span className="panel-tag mono">{c.networkScore} / 100</span>}
        >
          <div className="network-reason-list">
            {c.riskReasons.map((r) => (
              <div className="network-reason" key={r.code}>
                <div className="network-reason-head">
                  <span className="network-reason-label">
                    {r.label} <span className="network-reason-code mono">{r.code}</span>
                  </span>
                  <span className="mono network-reason-points">+{r.points}</span>
                </div>
                <div className="network-reason-bar">
                  <span className="network-reason-fill" style={{ width: `${Math.max(2, totalReasonPoints > 0 ? (r.points / totalReasonPoints) * 100 : 0)}%` }} />
                </div>
                <div className="network-reason-detail">{r.detail}</div>
              </div>
            ))}
          </div>
          <div className="score-note">
            <Info size={13} />
            <span>
              Network score sums member severity (weighted peak and mean of member risk scores), size, pattern diversity, internal density and cross-bank footprint, then caps at 100. Member scores already include the network linkage bonus, and no generator labels are used.
            </span>
          </div>
        </Panel>
      </div>

      {/* ── Flow map & members ─────────────────────────────────────────── */}
      <div className="dossier-two-col dossier-two-col-graph">
        <Panel
          title="Cluster flow map"
          subtitle="Inner ring: flagged cluster members · Outer ring: external counterparties"
          className="cluster-map-panel"
          flush
          actions={
            <div className="map-legend-inline">
              <span className="legend-item">
                <span className="lg-line lg-internal" /> Internal
              </span>
              <span className="legend-item">
                <span className="lg-line lg-exposed" /> External
              </span>
              <span className="legend-item">
                <span className="lg-node lg-merchant" /> Merchant
              </span>
            </div>
          }
        >
          {flowModel ? (
            <div className="cluster-map-wrap">
              <GraphCanvas
                nodes={flowModel.nodes}
                edges={flowModel.edges}
                layout={flowModel.layout}
                selectedNodeId={selectedGraphNode}
                selectedEdgeId={selectedGraphEdge}
                onSelectNode={(id) => {
                  setSelectedGraphNode(id);
                  setSelectedGraphEdge(null);
                }}
                onSelectEdge={(id) => {
                  setSelectedGraphEdge(id);
                  setSelectedGraphNode(null);
                }}
                fitKey={`${c.id}|${dataVersion}|${flowModel.nodes.length}|${flowModel.edges.length}`}
                edgeLabels
                showLabels
                compact
                emptyMessage="No transactions connect this cluster."
              />
              {(hotNode || hotEdge) && (
                <div className="cluster-map-chip">
                  {hotNode && (
                    <>
                      <span className={classNames('risk-dot', `dot-${hotNode.flagged ? hotNode.riskBand : 'low'}`)} />
                      <span className="mono">{hotNode.id}</span>
                      <span className="chip-name">{hotNode.holderName}</span>
                      {flowModel.memberIds.has(hotNode.id) ? (
                        <span className="chip-tag chip-tag-member">Member</span>
                      ) : (
                        <span className="chip-tag">External</span>
                      )}
                      <span className="mono chip-score">{hotNode.riskScore}</span>
                      <button type="button" className="btn btn-primary btn-xs" onClick={() => onOpenAccount(hotNode.id)}>
                        Inspect account
                      </button>
                      <button type="button" className="btn btn-secondary btn-xs" onClick={() => onOpenNetwork(hotNode.id)}>
                        <Network size={12} /> Network
                      </button>
                      <button
                        type="button"
                        className="chip-x"
                        onClick={() => setSelectedGraphNode(null)}
                        aria-label="Clear selected node"
                      >
                        <X size={12} />
                      </button>
                    </>
                  )}
                  {hotEdge && (
                    <>
                      <span className="mono">{hotEdge.id}</span>
                      <span className="mono chip-amount">{money(hotEdge.amount, 2)}</span>
                      <span className="chip-name">
                        {hotEdge.senderId} → {hotEdge.receiverId}
                      </span>
                      <span className={classNames('chip-tag', hotEdge.scope === 'internal' && 'chip-tag-member')}>{hotEdge.scope === 'internal' ? 'Internal flow' : hotEdge.scope === 'inbound' ? 'Inbound' : 'Outbound'}</span>
                      <button type="button" className="btn btn-primary btn-xs" onClick={() => onOpenTransaction(hotEdge.id)}>
                        Open transaction <ExternalLink size={11} />
                      </button>
                      <button
                        type="button"
                        className="chip-x"
                        onClick={() => setSelectedGraphEdge(null)}
                        aria-label="Clear selected flow"
                      >
                        <X size={12} />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <SkeletonRows rows={5} cols={4} />
          )}
        </Panel>

        <Panel
          title="Member accounts"
          subtitle={`${accounts.length} flagged accounts in this component — click a row to inspect the full account dossier`}
          flush
        >
          <div className="table-scroll cluster-member-table-wrap">
            <table className="data-table cluster-member-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Holder / bank</th>
                  <th className="num">Score</th>
                  <th>Band</th>
                  <th>Risk drivers</th>
                </tr>
              </thead>
              <tbody>
                {sortedAccounts.map((a) => (
                  <MemberRow key={a.id} a={a} thresholds={thresholds} onOpen={() => onOpenAccount(a.id)} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-footnote panel-footnote-pad">
            Scores include behaviour rules plus a network linkage bonus of up to 12 points when a member shares a genuine flow pattern with the cluster.
          </div>
        </Panel>
      </div>

      {/* ── Transaction timeline ───────────────────────────────────────── */}
      <Panel
        title="Flow timeline"
        subtitle="Every internal transfer and external flow touching a member account, newest first"
        flush
        actions={
          <div className="segmented segmented-sm" role="group" aria-label="Transaction scope filter">
            {(
              [
                ['all', 'All', scopeCounts.all],
                ['internal', 'Internal', scopeCounts.internal],
                ['inbound', 'Inbound', scopeCounts.inbound],
                ['outbound', 'Outbound', scopeCounts.outbound],
              ] as [TxScopeFilter, string, number][]
            ).map(([value, label, count]) => (
              <button key={value} type="button" className={classNames('segmented-btn', txFilter === value && 'active')} onClick={() => setTxFilter(value)}>
                {label} <span className="mono seg-count">{count}</span>
              </button>
            ))}
          </div>
        }
      >
        {timelineVisible.length === 0 ? (
          <EmptyState title="No flows in this view" message="No cluster transactions match the selected scope." icon={<ListFilter size={20} />} />
        ) : (
          <div className="timeline-table-wrap">
            <table className="data-table timeline-table">
              <thead>
                <tr>
                  <th style={{ width: 150 }}>Time (UTC)</th>
                  <th>Flow</th>
                  <th>Scope</th>
                  <th>Channel</th>
                  <th className="num">Amount</th>
                  <th aria-label="Open" style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {timelineVisible.map((t) => {
                  const internal = t.scope === 'internal';
                  const inbound = t.scope === 'inbound';
                  return (
                    <tr key={t.id} className={classNames('row-clickable', 'timeline-row', internal && 'timeline-row-internal')} onClick={() => onOpenTransaction(t.id)}>
                      <td>
                        <div className="timeline-time mono">{formatDateTimeShort(t.timestamp)}</div>
                        <div className="cell-sub mono">{t.id}</div>
                      </td>
                      <td>
                        <div className="timeline-flow">
                          <div className="timeline-party">
                            <span className="mono timeline-acct">{t.senderId}</span>
                            <span className="timeline-name">{t.senderName}</span>
                            {memberIds.has(t.senderId) && <span className="member-dot" title="Cluster member" />}
                          </div>
                          <span className={classNames('timeline-arrow', internal && 'internal')}>
                            <ArrowRight size={13} />
                          </span>
                          <div className="timeline-party">
                            <span className="mono timeline-acct">{t.receiverId}</span>
                            <span className="timeline-name">{t.receiverName}</span>
                            {memberIds.has(t.receiverId) && <span className="member-dot" title="Cluster member" />}
                          </div>
                        </div>
                        <div className="cell-sub">{t.memo}</div>
                      </td>
                      <td>
                        <span className={classNames('scope-badge', `scope-${t.scope}`)}>
                          {internal ? <Network size={11} /> : inbound ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}
                          {internal ? 'Internal' : inbound ? 'Inbound' : 'Outbound'}
                        </span>
                      </td>
                      <td>
                        <div>{t.channel}</div>
                        <div className="cell-sub">
                          <BankCode code={t.senderBank} /> → <BankCode code={t.receiverBank} />
                        </div>
                      </td>
                      <td className="num mono timeline-amount">{money(t.amount, 2)}</td>
                      <td>
                        <span className="row-arrow">
                          <ExternalLink size={13} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {sortedTimeline.length > 18 && (
          <div className="timeline-foot">
            <span>
              Showing {timelineVisible.length} of {sortedTimeline.length} flows
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAllTx(!showAllTx)}>
              {showAllTx ? 'Show latest 18' : `Show all ${sortedTimeline.length}`}
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
}

function MemberRow({ a, thresholds, onOpen }: { a: ClusterAccount; thresholds: { medium: number; flag: number; high: number }; onOpen: () => void }) {
  return (
    <tr className="row-clickable" onClick={onOpen}>
      <td>
        <span className="mono strong-id">{a.id}</span>
      </td>
      <td>
        <div className="cell-main">{a.holderName}</div>
        <div className="cell-sub member-bank-sub">
          <BankCode code={a.bankCode} title={a.bankName} /> <span>{a.segment}</span>
        </div>
      </td>
      <td className="num">
        <div className="member-score-cell">
          <ScoreValue score={a.score} band={a.band} suffix={false} />
          <ScoreBar score={a.score} band={a.band} thresholds={thresholds} compact />
        </div>
        <div className="cell-sub mono">
          {a.baseScore} + {a.clusterBonus} link
        </div>
      </td>
      <td>
        <RiskBadge band={a.band} dot={false} />
      </td>
      <td>
        <div className="reason-chips">
          {a.reasons.slice(0, 3).map((r) => (
            <span key={r.code} className="reason-chip" title={r.detail}>
              {humanPattern(r.code)} <span className="mono">+{r.points}</span>
            </span>
          ))}
          {a.reasons.length > 3 && <span className="reason-chip reason-chip-more">+{a.reasons.length - 3} more</span>}
        </div>
      </td>
    </tr>
  );
}
