import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  FilterX,
  Info,
  Search,
  X,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { usePreferences } from '../state/Preferences';
import { useRouter } from '../lib/router';
import { api, ApiError } from '../lib/api';
import type { Overview, TransactionResponse, TransactionRow } from '../types';
import { classNames, formatDateTime, formatDateTimeShort, money, moneyCompact, pct } from '../lib/format';
import {
  AmountCell,
  BankCode,
  Drawer,
  EmptyState,
  ErrorState,
  FlagBadge,
  PageHeader,
  Panel,
  Pagination,
  RiskBadge,
  ScoreValue,
  SkeletonRows,
} from '../components/UI';

type SortBy = 'timestamp' | 'amount' | 'id' | 'senderId' | 'receiverId' | 'status';

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

function parseAmount(raw: string): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null, error: null };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return { value: null, error: 'Enter a non-negative amount' };
  return { value: n, error: null };
}

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function TransactionsPage() {
  const { overview, dataVersion } = useAppData();
  const { prefs } = usePreferences();
  const { query, navigate } = useRouter();

  const urlQ = query.get('q') || query.get('account') || '';
  const [searchInput, setSearchInput] = useState(urlQ);
  const [status, setStatus] = useState<'all' | 'flagged' | 'clear'>('all');
  const [bank, setBank] = useState('ALL');
  const [minInput, setMinInput] = useState('');
  const [maxInput, setMaxInput] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('timestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pageSize, setPageSize] = useState<number>(prefs.defaultPageSize);
  const [data, setData] = useState<TransactionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTx, setSelectedTx] = useState<TransactionRow | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const debouncedSearch = useDebouncedValue(searchInput.trim(), 240);
  const debouncedMin = useDebouncedValue(minInput, 420);
  const debouncedMax = useDebouncedValue(maxInput, 420);

  const minParsed = useMemo(() => parseAmount(debouncedMin), [debouncedMin]);
  const maxParsed = useMemo(() => parseAmount(debouncedMax), [debouncedMax]);
  const amountError =
    minParsed.error || maxParsed.error
      ? minParsed.error || maxParsed.error
      : minParsed.value !== null && maxParsed.value !== null && minParsed.value > maxParsed.value
        ? 'Minimum amount cannot exceed maximum amount'
        : null;

  const appliedMin = amountError ? null : minParsed.value;
  const appliedMax = amountError ? null : maxParsed.value;

  // The page number is scoped to the active filter set, so changing any filter
  // returns to page 1 synchronously without an extra render or duplicate fetch.
  const filterKey = `${debouncedSearch}|${status}|${bank}|${appliedMin ?? ''}|${appliedMax ?? ''}|${pageSize}`;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = useCallback((nextPage: number) => setPageState({ key: filterKey, page: Math.max(1, nextPage) }), [filterKey]);

  // Track URL query so global search can re-target an already-mounted explorer.
  const lastUrlQ = useRef(urlQ.trim());
  useEffect(() => {
    const next = urlQ.trim();
    if (next !== lastUrlQ.current) {
      lastUrlQ.current = next;
      setSearchInput(urlQ);
    }
  }, [urlQ]);

  // Keep the address bar shareable without polluting history.
  useEffect(() => {
    const next = debouncedSearch;
    if (next === lastUrlQ.current) return;
    lastUrlQ.current = next;
    const params = new URLSearchParams();
    if (next) params.set('q', next);
    const search = params.toString();
    navigate(`/transactions${search ? `?${search}` : ''}`, { replace: true, scroll: false });
  }, [debouncedSearch, navigate]);

  // Reset to page 1 when sort changes.
  const changeSort = (col: SortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'timestamp' || col === 'amount' ? 'desc' : 'asc');
    }
    setPageState({ key: filterKey, page: 1 });
  };

  const hasData = data !== null;

  useEffect(() => {
    if (amountError) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const ctrl = new AbortController();
    if (hasData) setRefreshing(true);
    else setLoading(true);
    setError(null);
    api
      .transactions(
        {
          q: debouncedSearch || undefined,
          status,
          bank,
          minAmount: appliedMin ?? undefined,
          maxAmount: appliedMax ?? undefined,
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
        if (res.page !== page) setPageState({ key: filterKey, page: res.page });
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Unable to load transactions');
        setLoading(false);
        setRefreshing(false);
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, debouncedSearch, status, bank, appliedMin, appliedMax, sortBy, sortDir, page, pageSize, dataVersion, reloadTick, amountError]);

  const resetFilters = () => {
    setSearchInput('');
    setStatus('all');
    setBank('ALL');
    setMinInput('');
    setMaxInput('');
    setSortBy('timestamp');
    setSortDir('desc');
  };

  const filterDirty = searchInput !== '' || status !== 'all' || bank !== 'ALL' || minInput !== '' || maxInput !== '';
  const banks = overview?.banks || [];
  const items = data?.items || [];

  const startFilterByAccount = useCallback(
    (accountId: string) => {
      setSelectedTx(null);
      setSearchInput(accountId);
      setStatus('all');
      setBank('ALL');
      setMinInput('');
      setMaxInput('');
    },
    [],
  );

  return (
    <div className="page-pad">
      <PageHeader
        eyebrow="Workspace · Ledger"
        title="Transaction Explorer"
        description="Search and filter every synthetic transfer across institutions. Rows involving a flagged sender or receiver are marked as flagged by the detection engine."
        meta={overview ? <span className="header-run-chip mono">{overview.dataset.runId}</span> : undefined}
        actions={
          <a className="btn btn-secondary" href="/api/export/transactions.csv" download>
            Export CSV
          </a>
        }
      />

      <div className="tx-summary-strip">
        <div className="tx-summary-cell">
          <span className="tx-summary-label">Transactions in view</span>
          <span className="tx-summary-value mono">{data ? data.summary.filteredCount.toLocaleString('en-US') : '—'}</span>
          <span className="tx-summary-sub">of {overview?.dataset.transactionCount.toLocaleString('en-US') ?? '—'} in dataset</span>
        </div>
        <div className="tx-summary-cell">
          <span className="tx-summary-label">Value in view</span>
          <span className="tx-summary-value mono">{data ? moneyCompact(data.summary.filteredValue) : '—'}</span>
          <span className="tx-summary-sub">sum of matching transfers</span>
        </div>
        <div className="tx-summary-cell">
          <span className="tx-summary-label">Flagged transfers</span>
          <span className="tx-summary-value mono tx-summary-flagged">{data ? data.summary.flaggedCount.toLocaleString('en-US') : '—'}</span>
          <span className="tx-summary-sub">
            {data && data.summary.filteredCount > 0 ? `${pct(data.summary.flaggedCount / data.summary.filteredCount)} of matching transfers` : 'involves a flagged account'}
          </span>
        </div>
        <div className="tx-summary-cell">
          <span className="tx-summary-label">Current range</span>
          <span className="tx-summary-value mono">{data ? `${(data.page - 1) * data.pageSize + (items.length ? 1 : 0)}–${(data.page - 1) * data.pageSize + items.length}` : '—'}</span>
          <span className="tx-summary-sub">sorted by {sortBy === 'timestamp' ? 'time' : sortBy === 'id' ? 'transaction ID' : sortBy === 'amount' ? 'amount' : sortBy === 'status' ? 'status' : sortBy === 'senderId' ? 'sender' : 'receiver'} ({sortDir})</span>
        </div>
      </div>

      <Panel flush className="tx-panel">
        <div className="filter-bar">
          <div className="filter-search">
            <Search size={15} className="filter-search-icon" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search transaction ID, account, holder, memo, channel or bank…"
              aria-label="Search transactions"
              spellCheck={false}
            />
            {searchInput && (
              <button type="button" className="filter-search-clear" onClick={() => setSearchInput('')} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>

          <div className="segmented segmented-sm" role="group" aria-label="Detection status filter">
            {(['all', 'flagged', 'clear'] as const).map((s) => (
              <button key={s} type="button" className={classNames('segmented-btn', status === s && 'active')} onClick={() => setStatus(s)}>
                {s === 'all' ? 'All statuses' : s === 'flagged' ? 'Flagged' : 'Clear'}
              </button>
            ))}
          </div>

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

          <label className={classNames('filter-field filter-amount', minParsed.error && 'has-error')}>
            <span>Min ₹</span>
            <input
              type="number"
              min={0}
              step={100}
              className="input input-sm mono"
              placeholder="0"
              value={minInput}
              onChange={(e) => setMinInput(e.target.value)}
              aria-label="Minimum amount"
            />
          </label>
          <label className={classNames('filter-field filter-amount', maxParsed.error && 'has-error')}>
            <span>Max ₹</span>
            <input
              type="number"
              min={0}
              step={100}
              className="input input-sm mono"
              placeholder="Any"
              value={maxInput}
              onChange={(e) => setMaxInput(e.target.value)}
              aria-label="Maximum amount"
            />
          </label>

          {filterDirty && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              <FilterX size={13} /> Reset
            </button>
          )}
        </div>
        {amountError && (
          <div className="filter-error" role="alert">
            {amountError} — adjust the amount range to continue.
          </div>
        )}
        {debouncedSearch && (
          <div className="active-filter-note">
            <Info size={13} /> Searching for <strong className="mono">“{debouncedSearch}”</strong> across transaction IDs, account IDs, holder names, banks, channels and memos.
          </div>
        )}

        {error && !amountError ? (
          <div className="panel-inner-pad">
            <ErrorState message={error} onRetry={() => setReloadTick((t) => t + 1)} />
          </div>
        ) : !data && loading ? (
          <div className="panel-inner-pad">
            <SkeletonRows rows={10} cols={7} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No transactions match these filters"
            message="Try widening the amount range, clearing the search query or switching the status filter."
            action={
              filterDirty ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                  Reset filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className={classNames('table-scroll tx-table-wrap', refreshing && 'table-refreshing')}>
            <table className="data-table tx-table">
              <thead>
                <tr>
                  <SortableTh label="Transaction" col="id" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortableTh label="Timestamp (UTC)" col="timestamp" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortableTh label="Sender" col="senderId" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <th style={{ width: 28 }} aria-label="Direction" />
                  <SortableTh label="Receiver" col="receiverId" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <SortableTh label="Amount" col="amount" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} align="right" />
                  <SortableTh label="Detection" col="status" sortBy={sortBy} sortDir={sortDir} onSort={changeSort} />
                  <th style={{ width: 36 }} aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {items.map((tx) => (
                  <tr
                    key={tx.id}
                    className={classNames('row-clickable tx-row', tx.detectionStatus === 'flagged' && 'tx-row-flagged', selectedTx?.id === tx.id && 'row-selected')}
                    onClick={() => setSelectedTx(tx)}
                  >
                    <td>
                      <span className="mono strong-id">{tx.id}</span>
                      <div className="cell-sub">{tx.channel}</div>
                    </td>
                    <td>
                      <span className="mono tx-time">{formatDateTimeShort(tx.timestamp)}</span>
                    </td>
                    <td>
                      <div className="tx-party">
                        <span className="tx-party-id mono">{tx.senderId}</span>
                        <span className="tx-party-name">{tx.senderName}</span>
                        <span className="tx-party-bank">
                          <BankCode code={tx.senderBank} title={tx.senderBankName} />
                          {tx.senderRisk.flagged && <span className={classNames('risk-dot', `dot-${tx.senderRisk.band}`)} title={`Sender flagged · score ${tx.senderRisk.score}`} />}
                        </span>
                      </div>
                    </td>
                    <td className="tx-arrow-cell">
                      <span className={classNames('tx-arrow', tx.sameBank ? 'same' : 'cross')} title={tx.sameBank ? 'Within same bank' : 'Cross-bank transfer'}>
                        <ArrowRight size={14} />
                      </span>
                    </td>
                    <td>
                      <div className="tx-party">
                        <span className="tx-party-id mono">{tx.receiverId}</span>
                        <span className="tx-party-name">{tx.receiverName}</span>
                        <span className="tx-party-bank">
                          <BankCode code={tx.receiverBank} title={tx.receiverBankName} />
                          {tx.receiverRisk.flagged && <span className={classNames('risk-dot', `dot-${tx.receiverRisk.band}`)} title={`Receiver flagged · score ${tx.receiverRisk.score}`} />}
                        </span>
                      </div>
                    </td>
                    <td className="num">
                      <div className="tx-amount-cell">
                        <AmountCell amount={tx.amount} />
                      </div>
                    </td>
                    <td>
                      {tx.detectionStatus === 'flagged' ? (
                        <>
                          <FlagBadge flagged label="Flagged" />
                          <div className="cell-sub">{tx.statusDetail}</div>
                        </>
                      ) : (
                        <span className="tx-clear-label">Clear</span>
                      )}
                    </td>
                    <td>
                      <span className="row-arrow">
                        <ArrowRight size={14} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && items.length > 0 && !amountError && (
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            totalPages={data.totalPages}
            onPageChange={setPage}
            onPageSizeChange={(n) => setPageSize(n)}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
            noun="transactions"
          />
        )}
      </Panel>

      <TransactionDrawer
        tx={selectedTx}
        onClose={() => setSelectedTx(null)}
        onInspectAccount={(id) => {
          setSelectedTx(null);
          navigate(`/risk?account=${id}`);
        }}
        onOpenNetwork={(id) => {
          setSelectedTx(null);
          navigate(`/network?account=${id}`);
        }}
        onFilterAccount={startFilterByAccount}
      />
    </div>
  );
}

function SortableTh({
  label,
  col,
  sortBy,
  sortDir,
  onSort,
  align,
}: {
  label: string;
  col: SortBy;
  sortBy: SortBy;
  sortDir: 'asc' | 'desc';
  onSort: (col: SortBy) => void;
  align?: 'right';
}) {
  const active = sortBy === col;
  return (
    <th className={classNames(align === 'right' && 'num', active && 'th-sorted')} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-sort-btn" onClick={() => onSort(col)} title={`Sort by ${label.toLowerCase()}`}>
        {label}
        {active ? sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ArrowUpDown size={12} className="th-sort-idle" />}
      </button>
    </th>
  );
}

function PartyRiskCard({
  role,
  id,
  name,
  bankCode,
  bankName,
  type,
  risk,
  onInspect,
}: {
  role: string;
  id: string;
  name: string;
  bankCode: string;
  bankName: string;
  type: string;
  risk: { score: number; band: 'low' | 'medium' | 'high'; flagged: boolean; clusterId: string | null };
  onInspect: () => void;
}) {
  return (
    <div className={classNames('party-card', risk.flagged && 'party-card-flagged')}>
      <div className="party-card-top">
        <span className="micro-label">{role}</span>
        <FlagBadge flagged={risk.flagged} />
      </div>
      <div className="party-card-name">{name}</div>
      <div className="party-card-id mono">{id}</div>
      <div className="party-card-tags">
        <BankCode code={bankCode} title={bankName} />
        <span className="tag-neutral">{type}</span>
        {risk.clusterId && <span className="mono cluster-chip">{risk.clusterId}</span>}
      </div>
      <div className="party-card-score">
        <ScoreValue score={risk.score} band={risk.band} />
        <RiskBadge band={risk.band} dot={false} />
      </div>
      <button type="button" className="btn btn-secondary btn-sm btn-block" onClick={onInspect}>
        Inspect {role.toLowerCase()} account
      </button>
    </div>
  );
}

function TransactionDrawer({
  tx,
  onClose,
  onInspectAccount,
  onOpenNetwork,
  onFilterAccount,
}: {
  tx: TransactionRow | null;
  onClose: () => void;
  onInspectAccount: (id: string) => void;
  onOpenNetwork: (id: string) => void;
  onFilterAccount: (id: string) => void;
}) {
  const meta = tx ? (tx as TransactionRow & { memo?: string }) : null;
  return (
    <Drawer
      open={!!tx}
      onClose={onClose}
      width={520}
      title={tx ? <span className="mono">{tx.id}</span> : 'Transaction'}
      subtitle={tx ? `${formatDateTime(tx.timestamp)} UTC · ${tx.channel}` : undefined}
    >
      {tx && meta && (
        <div className="tx-drawer">
          <div className="tx-drawer-hero">
            <div>
              <div className="micro-label">Settlement amount</div>
              <div className="tx-drawer-amount mono">{money(tx.amount, 2)}</div>
            </div>
            <div className="tx-drawer-hero-right">
              {tx.detectionStatus === 'flagged' ? <FlagBadge flagged label="Flagged transfer" /> : <FlagBadge flagged={false} label="Clear transfer" />}
              <span className="tx-drawer-status-detail">{tx.statusDetail}</span>
            </div>
          </div>

          <div className="tx-route-strip">
            <div className="tx-route-side">
              <span className="micro-label">From</span>
              <span className="tx-route-bank">
                <BankCode code={tx.senderBank} title={tx.senderBankName} />
              </span>
              <span className="tx-route-id mono">{tx.senderId}</span>
              <span className="tx-route-name">{tx.senderName}</span>
            </div>
            <div className={classNames('tx-route-mid', tx.sameBank ? 'same' : 'cross')}>
              <span className="tx-route-line" />
              <span className="tx-route-badge">
                <ArrowRight size={15} />
              </span>
              <span className="tx-route-caption">{tx.sameBank ? 'Same bank' : 'Cross-bank'}</span>
            </div>
            <div className="tx-route-side tx-route-side-right">
              <span className="micro-label">To</span>
              <span className="tx-route-bank">
                <BankCode code={tx.receiverBank} title={tx.receiverBankName} />
              </span>
              <span className="tx-route-id mono">{tx.receiverId}</span>
              <span className="tx-route-name">{tx.receiverName}</span>
            </div>
          </div>

          <div className="party-grid">
            <PartyRiskCard
              role="Sender"
              id={tx.senderId}
              name={tx.senderName}
              bankCode={tx.senderBank}
              bankName={tx.senderBankName}
              type={tx.senderType}
              risk={tx.senderRisk}
              onInspect={() => onInspectAccount(tx.senderId)}
            />
            <PartyRiskCard
              role="Receiver"
              id={tx.receiverId}
              name={tx.receiverName}
              bankCode={tx.receiverBank}
              bankName={tx.receiverBankName}
              type={tx.receiverType}
              risk={tx.receiverRisk}
              onInspect={() => onInspectAccount(tx.receiverId)}
            />
          </div>

          <div className="detail-section">
            <div className="section-heading">
              <span>Transaction details</span>
            </div>
            <dl className="detail-grid">
              <div>
                <dt>Transaction ID</dt>
                <dd className="mono">{tx.id}</dd>
              </div>
              <div>
                <dt>Timestamp (UTC)</dt>
                <dd className="mono">{formatDateTime(tx.timestamp)}</dd>
              </div>
              <div>
                <dt>Channel</dt>
                <dd>{tx.channel}</dd>
              </div>
              <div>
                <dt>Amount</dt>
                <dd className="mono">{money(tx.amount, 2)}</dd>
              </div>
              <div>
                <dt>Originating bank</dt>
                <dd>
                  {tx.senderBankName} <span className="mono muted">({tx.senderBank})</span>
                </dd>
              </div>
              <div>
                <dt>Receiving bank</dt>
                <dd>
                  {tx.receiverBankName} <span className="mono muted">({tx.receiverBank})</span>
                </dd>
              </div>
              <div className="detail-grid-wide">
                <dt>Memo</dt>
                <dd>{tx.memo || '—'}</dd>
              </div>
              <div className="detail-grid-wide">
                <dt>Detection explanation</dt>
                <dd>{tx.statusDetail}. A transfer is flagged when either party is flagged by the scoring engine.</dd>
              </div>
            </dl>
          </div>

          <div className="drawer-action-row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNetwork(tx.senderId)}>
              Sender in network graph
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNetwork(tx.receiverId)}>
              Receiver in network graph
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onFilterAccount(tx.senderId)}>
              All transfers from sender
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onFilterAccount(tx.receiverId)}>
              All transfers to receiver
            </button>
          </div>
        </div>
      )}
    </Drawer>
  );
}
