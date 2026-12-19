import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  FilterX,
  Info,
  Search,
  ShieldCheck,
  Sigma,
  Users,
  X,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { usePreferences } from '../state/Preferences';
import { useRouter } from '../lib/router';
import { api, ApiError } from '../lib/api';
import type { AccountListResponse, AccountListRow, DetectionSettings, RiskBand, Thresholds } from '../types';
import { classNames, humanPattern, num, pct } from '../lib/format';
import {
  BankCode,
  Drawer,
  EmptyState,
  ErrorState,
  FlagBadge,
  PageHeader,
  Panel,
  Pagination,
  RiskBadge,
  ScoreBar,
  ScoreValue,
  SkeletonRows,
} from '../components/UI';
import { AccountDetailPanel } from '../components/AccountDetailPanel';

type SortBy = 'score' | 'id' | 'holder' | 'bank' | 'type';
type BandFilter = 'all' | RiskBand;
type StatusFilter = 'all' | 'flagged' | 'clear';

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function RiskPage() {
  const { overview, settingsPayload, dataVersion } = useAppData();
  const { prefs } = usePreferences();
  const { query, navigate } = useRouter();

  const initialStatus = (): StatusFilter => {
    const s = query.get('status');
    return s === 'flagged' || s === 'clear' ? s : 'all';
  };
  const initialBand = (): BandFilter => {
    const b = query.get('band');
    return b === 'high' || b === 'medium' || b === 'low' ? b : 'all';
  };

  const urlAccount = query.get('account');
  const [selectedAccount, setSelectedAccount] = useState<string | null>(urlAccount);
  const lastAccountRef = useRef(urlAccount || '');

  const [searchInput, setSearchInput] = useState('');
  const [bank, setBank] = useState('ALL');
  const [band, setBand] = useState<BandFilter>(initialBand);
  const [status, setStatus] = useState<StatusFilter>(initialStatus);
  const [cluster, setCluster] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortBy>('score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pageSize, setPageSize] = useState<number>(prefs.defaultPageSize);
  const [data, setData] = useState<AccountListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [modelOpen, setModelOpen] = useState(false);

  const q = useDebouncedValue(searchInput.trim(), 240);

  const filterKey = `${q}|${bank}|${band}|${status}|${cluster}|${pageSize}`;
  const resetKey = `${filterKey}|${sortBy}|${sortDir}`;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: resetKey, page: 1 });
  const page = pageState.key === resetKey ? pageState.page : 1;
  const setPage = useCallback((nextPage: number) => setPageState({ key: resetKey, page: Math.max(1, nextPage) }), [resetKey]);

  // React to external deep links like /risk?account=ACC-1234.
  useEffect(() => {
    const next = urlAccount || '';
    if (next === lastAccountRef.current) return;
    lastAccountRef.current = next;
    setSelectedAccount(next || null);
  }, [urlAccount]);

  const openAccount = useCallback(
    (id: string | null) => {
      setSelectedAccount(id);
      lastAccountRef.current = id || '';
      navigate(id ? `/risk?account=${encodeURIComponent(id)}` : '/risk', { replace: true, scroll: false });
    },
    [navigate],
  );

  const hasData = data !== null;

  useEffect(() => {
    const ctrl = new AbortController();
    if (hasData) setRefreshing(true);
    else setLoading(true);
    setError(null);
    api
      .accounts(
        {
          q: q || undefined,
          bank,
          band,
          status,
          cluster,
          sortBy,
          sortDir,
          page,
          pageSize,
        },
        ctrl.signal,
      )
      .then((res) => {
        setData(res);
        setLoading(false);
        setRefreshing(false);
        if (res.page !== page) setPageState({ key: resetKey, page: res.page });
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Unable to load account register');
        setLoading(false);
        setRefreshing(false);
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, q, bank, band, status, cluster, sortBy, sortDir, page, pageSize, dataVersion, reloadTick]);

  const changeSort = (col: SortBy) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir(col === 'score' ? 'desc' : 'asc');
    }
    setPageState({ key: resetKey, page: 1 });
  };

  const resetFilters = () => {
    setSearchInput('');
    setBank('ALL');
    setBand('all');
    setStatus('all');
    setCluster('ALL');
    setSortBy('score');
    setSortDir('desc');
  };

  const filterDirty = searchInput !== '' || bank !== 'ALL' || band !== 'all' || status !== 'all' || cluster !== 'ALL';
  const thresholds = overview?.dataset.thresholds || { medium: 35, flag: 50, high: 65 };
  const settings: DetectionSettings | undefined = settingsPayload?.settings || overview?.settings;
  const clusters = overview?.clusters || [];
  const banks = overview?.banks || [];
  const items = data?.items || [];
  const flaggedShare = data && data.summary.filteredCount > 0 ? data.summary.flaggedInFilter / data.summary.filteredCount : 0;

  return (
    <div className="page-pad">
      <PageHeader
        eyebrow="Investigation · Explainable scoring"
        title="Risk Assessment"
        description="Every account is scored from 0 to 100 by additive, auditable rules. Use the register to triage flagged accounts, inspect the exact drivers behind each score, and separate suspicious behaviour from legitimate high-volume activity."
        meta={overview ? <span className="header-run-chip mono">{overview.dataset.runId}</span> : undefined}
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/settings')}>
            Adjust thresholds
          </button>
        }
      />

      <RiskModelPanel
        thresholds={thresholds}
        settings={settings}
        settingsPayload={settingsPayload}
        open={modelOpen}
        onToggle={() => setModelOpen((v) => !v)}
      />

      <Panel flush className="risk-panel">
        <div className="filter-bar">
          <div className="filter-search">
            <Search size={15} className="filter-search-icon" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search account ID, holder, bank, segment or cluster…"
              aria-label="Search accounts"
              spellCheck={false}
            />
            {searchInput && (
              <button type="button" className="filter-search-clear" onClick={() => setSearchInput('')} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>

          <div className="segmented segmented-sm" role="group" aria-label="Risk band filter">
            {(['all', 'high', 'medium', 'low'] as BandFilter[]).map((b) => (
              <button key={b} type="button" className={classNames('segmented-btn', band === b && 'active')} onClick={() => setBand(b)}>
                {b === 'all' ? 'All bands' : b === 'high' ? 'High' : b === 'medium' ? 'Medium' : 'Low'}
              </button>
            ))}
          </div>

          <label className="filter-field">
            <span>Status</span>
            <select className="select select-sm" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="all">All accounts</option>
              <option value="flagged">Flagged only</option>
              <option value="clear">Clear only</option>
            </select>
          </label>

          <label className="filter-field">
            <span>Bank</span>
            <select className="select select-sm" value={bank} onChange={(e) => setBank(e.target.value)}>
              <option value="ALL">All banks</option>
              {banks.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>
          </label>

          <label className="filter-field">
            <span>Cluster</span>
            <select className="select select-sm" value={cluster} onChange={(e) => setCluster(e.target.value)}>
              <option value="ALL">All clusters</option>
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.classification.label}
                </option>
              ))}
              <option value="NONE">Unclustered accounts</option>
            </select>
          </label>

          {filterDirty && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              <FilterX size={13} /> Reset
            </button>
          )}
        </div>

        <div className="register-summary">
          <span>
            <strong className="mono">{data ? num(data.summary.filteredCount) : '—'}</strong> accounts match
          </span>
          <span className="summary-sep" />
          <span>
            <strong className="mono">{data ? num(data.summary.flaggedInFilter) : '—'}</strong> flagged ({pct(flaggedShare, 1)} of filter)
          </span>
          <span className="summary-sep" />
          <span>
            Register total <strong className="mono">{data ? num(data.summary.allCount) : overview ? num(overview.dataset.accountCount) : '—'}</strong>
          </span>
          <span className="register-summary-spacer" />
          <span className="register-summary-note">
            <Info size={12} /> Flag rule: score ≥ {thresholds.flag}
          </span>
        </div>

        {error ? (
          <div className="panel-inner-pad">
            <ErrorState message={error} onRetry={() => setReloadTick((t) => t + 1)} />
          </div>
        ) : !data && loading ? (
          <div className="panel-inner-pad">
            <SkeletonRows rows={10} cols={8} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No accounts match these filters"
            message="Try clearing the search query or widening the risk band, status, bank or cluster filters."
            action={
              filterDirty ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                  Reset filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className={classNames('table-scroll', refreshing && 'table-refreshing')}>
            <table className="data-table risk-table">
              <thead>
                <tr>
                  <SortTh label="Account" col="id" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortTh label="Holder" col="holder" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortTh label="Bank" col="bank" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortTh label="Score" col="score" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <th>Band</th>
                  <th>Flag status</th>
                  <th>Cluster</th>
                  <th>Primary risk drivers</th>
                  <th style={{ width: 36 }} aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <AccountRow key={a.id} a={a} thresholds={thresholds} selected={selectedAccount === a.id} onOpen={() => openAccount(a.id)} />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && items.length > 0 && (
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            totalPages={data.totalPages}
            onPageChange={setPage}
            onPageSizeChange={(n) => setPageSize(n)}
            pageSizeOptions={[10, 25, 50, 100]}
            noun="accounts"
          />
        )}
      </Panel>

      <Drawer
        open={!!selectedAccount}
        onClose={() => openAccount(null)}
        width={500}
        title={<span className="mono">{selectedAccount || 'Account'}</span>}
        subtitle="Explainable account risk dossier"
      >
        {selectedAccount && (
          <AccountDetailPanel
            accountId={selectedAccount}
            showHeaderClose={false}
            onSelectAccount={(id) => openAccount(id)}
            onOpenCluster={(clusterId) => {
              openAccount(null);
              navigate(`/clusters?cluster=${clusterId}`);
            }}
            onOpenNetwork={(accountId) => {
              openAccount(null);
              navigate(`/network?account=${accountId}`);
            }}
            onOpenExplorer={(accountId) => {
              openAccount(null);
              navigate(`/transactions?q=${accountId}`);
            }}
          />
        )}
      </Drawer>
    </div>
  );
}

function RiskModelPanel({
  thresholds,
  settings,
  settingsPayload,
  open,
  onToggle,
}: {
  thresholds: Thresholds;
  settings?: DetectionSettings;
  settingsPayload: ReturnType<typeof useAppData>['settingsPayload'];
  open: boolean;
  onToggle: () => void;
}) {
  const med = thresholds.medium;
  const flag = thresholds.flag;
  const high = thresholds.high;
  const zones = [
    { key: 'low', label: 'Low', range: `0–${med - 1}`, start: 0, end: med, note: 'Routine monitoring only', tone: 'z-low' },
    { key: 'watch', label: 'Medium · below flag', range: `${med}–${flag - 1}`, start: med, end: Math.max(med, flag), note: 'Watchlist — not flagged', tone: 'z-watch' },
    { key: 'elevated', label: 'Medium · flagged', range: `${flag}–${high - 1}`, start: flag, end: Math.max(flag, high), note: 'Flagged for analyst review', tone: 'z-elevated' },
    { key: 'high', label: 'High · flagged', range: `${high}–100`, start: high, end: 100, note: 'Priority investigation', tone: 'z-high' },
  ];
  const rules = settingsPayload?.model.rules || [];
  const rapidLabel = settings ? `${settings.rapidWindowMinutes} min` : '180 min';
  const passRatio = settings ? `${Math.round(settings.passThroughRatio * 100)}%` : '65%';
  const structLabel = settings ? `₹${settings.structuringThreshold.toLocaleString('en-IN')}` : '₹10,000';

  return (
    <section className="panel model-panel">
      <div className="model-panel-grid">
        <div className="model-ruler-col">
          <div className="model-panel-head">
            <div>
              <h2 className="panel-title">How risk is scored</h2>
              <div className="panel-subtitle">Additive rule engine · score 0–100 · recalibrated instantly when thresholds change</div>
            </div>
            <span className="tag-neutral mono">{settingsPayload?.model.version || 'mnd-rules-1.4'}</span>
          </div>

          <div className="score-ruler" role="img" aria-label={`Score scale: low 0 to ${med - 1}, medium ${med} to ${high - 1}, high ${high} to 100. Flag threshold ${flag}.`}>
            <div className="score-ruler-bar">
              {zones.map((z) => (
                <span key={z.key} className={classNames('score-ruler-zone', z.tone)} style={{ width: `${Math.max(0, z.end - z.start)}%` }} />
              ))}
              {[
                { v: med, label: `Medium ≥${med}` },
                { v: flag, label: `Flag ≥${flag}` },
                { v: high, label: `High ≥${high}` },
              ].map((m) => (
                <span key={m.v} className="score-ruler-marker" style={{ left: `${m.v}%` }}>
                  <span className="score-ruler-tick" />
                  <span className="score-ruler-marker-label mono">{m.label}</span>
                </span>
              ))}
            </div>
            <div className="score-ruler-scale mono">
              <span>0</span>
              <span>20</span>
              <span>40</span>
              <span>60</span>
              <span>80</span>
              <span>100</span>
            </div>
            <div className="score-zone-list">
              {zones.map((z) => (
                <div key={z.key} className="score-zone-item">
                  <span className={classNames('score-zone-swatch', z.tone)} />
                  <div>
                    <div className="score-zone-name">
                      {z.label} <span className="mono">{z.range}</span>
                    </div>
                    <div className="score-zone-note">{z.note}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="model-explain-col">
          <div className="model-explain-item">
            <span className="model-explain-icon">
              <Sigma size={16} />
            </span>
            <div>
              <div className="model-explain-title">1 · Behaviour rules (base score)</div>
              <p>
                Seven rules detect rapid pass-through, funnel convergence, rapid distribution, multi-hop layering, circular flow, structuring-band deposits and suspicious network linkage. Points are additive and capped at 100. Key parameters: {rapidLabel} rapid window, {passRatio} pass-through ratio, {structLabel} structuring threshold.
              </p>
            </div>
          </div>
          <div className="model-explain-item">
            <span className="model-explain-icon">
              <Users size={16} />
            </span>
            <div>
              <div className="model-explain-title">2 · Network context</div>
              <p>
                Accounts that transact with other independently high-signal accounts receive a linkage bonus (up to {settingsPayload?.model.clusterParams ? 12 : 12} points). Clusters form only when the bonus links at least {settingsPayload?.model.clusterParams?.minSize ?? 3} flagged accounts into one connected component.
              </p>
            </div>
          </div>
          <div className="model-explain-item">
            <span className="model-explain-icon">
              <ShieldCheck size={16} />
            </span>
            <div>
              <div className="model-explain-title">3 · Review thresholds, not probabilities</div>
              <p>
                Accounts scoring at or above <strong className="mono">{flag}</strong> are flagged for review. Scores rank and explain suspicion; they are not fraud probabilities, and high-volume merchants are not flagged on volume alone.
              </p>
            </div>
          </div>
          <button type="button" className="model-toggle" onClick={onToggle} aria-expanded={open}>
            {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {open ? 'Hide rule catalogue' : `View rule catalogue (${rules.length} rules, max points)`}
          </button>
        </div>
      </div>

      {open && (
        <div className="rule-catalogue">
          {rules.map((r) => (
            <div className="rule-cat-item" key={r.code}>
              <div className="rule-cat-top">
                <span className="rule-cat-label">{r.label}</span>
                <span className="mono rule-cat-points">+{r.maxPoints}</span>
              </div>
              <div className="rule-cat-code mono">{r.code}</div>
              <div className="rule-cat-desc">{r.description}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function SortTh({
  label,
  col,
  sortBy,
  sortDir,
  onSort,
}: {
  label: string;
  col: SortBy;
  sortBy: SortBy;
  sortDir: 'asc' | 'desc';
  onSort: (col: SortBy) => void;
}) {
  const active = sortBy === col;
  return (
    <th className={classNames(active && 'th-sorted')} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-sort-btn" onClick={() => onSort(col)} title={`Sort by ${label.toLowerCase()}`}>
        {label}
        {active ? sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ArrowUpDown size={12} className="th-sort-idle" />}
      </button>
    </th>
  );
}

function AccountRow({
  a,
  thresholds,
  selected,
  onOpen,
}: {
  a: AccountListRow;
  thresholds: Thresholds;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <tr className={classNames('row-clickable', a.flagged && 'risk-row-flagged', selected && 'row-selected')} onClick={onOpen}>
      <td>
        <span className="mono strong-id">{a.id}</span>
        <div className="cell-sub">{a.type === 'merchant' ? 'Merchant hub' : a.type === 'business' ? 'Business' : 'Customer'}</div>
      </td>
      <td>
        <div className="cell-main">{a.holderName}</div>
        <div className="cell-sub">{a.segment}</div>
      </td>
      <td>
        <BankCode code={a.bankCode} title={a.bankName} />
      </td>
      <td>
        <div className="register-score-cell">
          <ScoreValue score={a.riskScore} band={a.riskBand} />
          <ScoreBar score={a.riskScore} band={a.riskBand} thresholds={thresholds} compact />
        </div>
      </td>
      <td>
        <RiskBadge band={a.riskBand} dot={false} />
      </td>
      <td>
        <FlagBadge flagged={a.flagged} />
      </td>
      <td>
        {a.clusterId ? (
          <div>
            <span className="mono cluster-chip">{a.clusterId}</span>
            <div className="cell-sub">{a.clusterName}</div>
          </div>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td>
        {a.topReasons.length ? (
          <div className="reason-chips">
            {a.topReasons.slice(0, 2).map((r) => (
              <span key={r.code} className="reason-chip">
                {humanPattern(r.code)} <span className="mono">+{r.points}</span>
              </span>
            ))}
            {a.topReasons.length > 2 && <span className="reason-chip reason-chip-more">+{a.topReasons.length - 2}</span>}
          </div>
        ) : (
          <span className="muted">No rule triggered</span>
        )}
      </td>
      <td>
        <span className="row-arrow">
          <ChevronDown size={14} style={{ transform: 'rotate(-90deg)' }} />
        </span>
      </td>
    </tr>
  );
}
