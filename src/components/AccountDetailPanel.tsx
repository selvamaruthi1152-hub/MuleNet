import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Building2, ChevronRight, Info, Layers, RefreshCw, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAppData } from '../state/AppData';
import type { AccountDetail, TransactionRow, Counterparty } from '../types';
import { BankCode, BankTag, EmptyState, ErrorState, FlagBadge, RiskBadge, ScoreBar, ScoreValue, SkeletonRows } from './UI';
import { classNames, formatDate, formatDateTimeShort, money, moneyCompact, pct, shortId } from '../lib/format';

const detailCache = new Map<string, AccountDetail>();
const CACHE_LIMIT = 160;

function cacheSet(key: string, value: AccountDetail) {
  if (detailCache.size >= CACHE_LIMIT) {
    const first = detailCache.keys().next().value;
    if (first) detailCache.delete(first);
  }
  detailCache.set(key, value);
}

function riskTone(band: string): 'high' | 'medium' | 'low' {
  return band === 'high' ? 'high' : band === 'medium' ? 'medium' : 'low';
}

export function useAccountDetail(accountId: string | null) {
  const { overview, dataVersion } = useAppData();
  const runId = overview?.dataset.runId || 'run';
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const key = accountId ? `${runId}:${dataVersion}:${accountId}` : '';

  useEffect(() => {
    if (!accountId) {
      setDetail(null);
      setError(null);
      setLoading(false);
      return;
    }
    // The runId changes on every pipeline run, so cached entries from earlier
    // scoring runs are never reused. dataVersion is intentionally excluded
    // from the cache key to avoid refetching after unrelated list changes.
    const cacheKey = `${runId}:${accountId}`;
    const cached = detailCache.get(cacheKey);
    if (cached) {
      setDetail(cached);
      setError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    // Keep the previous account visible while the next one loads to avoid layout flashes.
    api
      .account(accountId, ctrl.signal)
      .then((res) => {
        cacheSet(cacheKey, res);
        setDetail(res);
        setLoading(false);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Unable to load account');
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [accountId, runId, reloadTick, dataVersion]);

  const retry = useCallback(() => {
    if (accountId) detailCache.delete(`${runId}:${accountId}`);
    setReloadTick((t) => t + 1);
  }, [accountId, runId]);

  return { detail, loading, error, retry };
}

interface AccountDetailPanelProps {
  accountId: string;
  onClose?: () => void;
  onSelectAccount?: (id: string) => void;
  onSelectTransaction?: (tx: TransactionRow) => void;
  onOpenCluster?: (clusterId: string) => void;
  onOpenNetwork?: (accountId: string) => void;
  onOpenExplorer?: (accountId: string) => void;
  showHeaderClose?: boolean;
}

export function AccountDetailPanel({ accountId, onClose, onSelectAccount, onSelectTransaction, onOpenCluster, onOpenNetwork, onOpenExplorer, showHeaderClose = true }: AccountDetailPanelProps) {
  const { detail, loading, error, retry } = useAccountDetail(accountId);
  const [tab, setTab] = useState<'counterparties' | 'transactions'>('counterparties');

  useEffect(() => {
    setTab('counterparties');
  }, [accountId]);

  if (error) {
    return (
      <div className="inspector-pad">
        <ErrorState title="Account detail unavailable" message={error} onRetry={retry} />
      </div>
    );
  }
  if (!detail || detail.account.id !== accountId) {
    return (
      <div className="inspector-pad">
        <SkeletonRows rows={7} cols={3} />
      </div>
    );
  }

  const { account, risk, metrics, counterparties, transactions, cluster, thresholds } = detail;

  return (
    <div className="account-panel">
      <div className="account-panel-head">
        <div className="account-panel-title-row">
          <div>
            <div className="account-panel-id mono">{account.id}</div>
            <div className="account-panel-name">{account.holderName}</div>
          </div>
          {showHeaderClose && onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close account inspector">
              <X size={16} />
            </button>
          )}
        </div>
        <div className="account-panel-tags">
          <BankTag code={account.bankCode} name={account.bankName} />
          <span className="tag-neutral">{account.segment}</span>
          <span className="tag-neutral">Opened {formatDate(account.openedAt)}</span>
        </div>
      </div>

      <div className="inspector-section">
        <div className="score-card">
          <div className="score-card-top">
            <div>
              <div className="micro-label">Explainable risk score</div>
              <div className="score-card-value">
                <ScoreValue score={risk.score} band={risk.band} />
              </div>
            </div>
            <div className="score-card-badges">
              <RiskBadge band={risk.band} />
              <FlagBadge flagged={risk.flagged} />
            </div>
          </div>
          <ScoreBar score={risk.score} band={risk.band} thresholds={thresholds} />
          <div className="score-card-foot">
            <span>
              Behaviour rules <strong className="mono">{risk.baseScore}</strong>
            </span>
            <span>
              Network link <strong className="mono">+{risk.clusterBonus}</strong>
            </span>
            <span>
              Flag at <strong className="mono">≥{thresholds.flag}</strong>
            </span>
          </div>
          <div className="score-disclaimer">
            <Info size={12} /> Rule-based prioritisation indicator — not a fraud probability.
          </div>
        </div>

        {cluster && (
          <button type="button" className="cluster-link-card" onClick={() => onOpenCluster?.(cluster.id)} disabled={!onOpenCluster}>
            <span className="cluster-link-icon">
              <Layers size={15} />
            </span>
            <span className="cluster-link-text">
              <span className="cluster-link-title">
                {cluster.id} · {cluster.classification.label}
              </span>
              <span className="cluster-link-sub">
                {cluster.flaggedAccountCount} linked accounts · Network risk {cluster.networkScore}/100
              </span>
            </span>
            {onOpenCluster && <ChevronRight size={15} />}
          </button>
        )}
      </div>

      <div className="inspector-section">
        <div className="section-heading">
          <span>Why this score</span>
          <span className="section-heading-meta mono">{risk.reasons.length} rule{risk.reasons.length === 1 ? '' : 's'}</span>
        </div>
        {risk.reasons.length === 0 ? (
          <div className="muted-note">No detection rule was triggered for this account. Its behaviour is consistent with the legitimate baseline.</div>
        ) : (
          <ul className="reason-list">
            {risk.reasons.map((r) => (
              <li key={r.code} className="reason-item">
                <div className="reason-item-head">
                  <span className="reason-code mono">{r.code}</span>
                  <span className="reason-points mono">+{r.points}</span>
                </div>
                <div className="reason-label">{r.label}</div>
                {r.detail && <div className="reason-detail">{r.detail}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="inspector-section">
        <div className="section-heading">
          <span>Account metrics</span>
          <span className="section-heading-meta">30-day window</span>
        </div>
        <div className="mini-metrics">
          <div className="mini-metric">
            <span className="mini-metric-label">Value received</span>
            <span className="mini-metric-value mono">{moneyCompact(metrics.totalIn)}</span>
            <span className="mini-metric-sub">{metrics.inCountAll} inbound transfers</span>
          </div>
          <div className="mini-metric">
            <span className="mini-metric-label">Value sent</span>
            <span className="mini-metric-value mono">{moneyCompact(metrics.totalOut)}</span>
            <span className="mini-metric-sub">{metrics.outCountAll} outbound transfers</span>
          </div>
          <div className="mini-metric">
            <span className="mini-metric-label">Rapidly forwarded</span>
            <span className="mini-metric-value mono">{moneyCompact(metrics.rapidForwarded)}</span>
            <span className="mini-metric-sub">{pct(metrics.rapidRatio, 0)} of inflows</span>
          </div>
          <div className="mini-metric">
            <span className="mini-metric-label">Counterparties</span>
            <span className="mini-metric-value mono">
              {metrics.uniqueSenders} <span className="mini-metric-in">in</span> / {metrics.uniqueReceivers} <span className="mini-metric-out">out</span>
            </span>
            <span className="mini-metric-sub">distinct accounts</span>
          </div>
          <div className="mini-metric">
            <span className="mini-metric-label">Layering depth</span>
            <span className="mini-metric-value mono">{metrics.chainDepth >= 2 ? `${metrics.chainDepth} transfers` : '—'}</span>
            <span className="mini-metric-sub">{metrics.chainDepth >= 2 ? 'temporal value-preserving chain' : 'no qualifying chain'}</span>
          </div>
          <div className="mini-metric">
            <span className="mini-metric-label">Circular flow</span>
            <span className="mini-metric-value mono">{metrics.maxCycleLength >= 3 ? `${metrics.maxCycleLength}-account loop` : '—'}</span>
            <span className="mini-metric-sub">{metrics.maxCycleLength >= 3 ? 'funds returned to origin' : 'no closed loop found'}</span>
          </div>
        </div>
      </div>

      <div className="inspector-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'counterparties'} className={classNames('inspector-tab', tab === 'counterparties' && 'active')} onClick={() => setTab('counterparties')}>
          Counterparties <span className="mono tab-count">{counterparties.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'transactions'} className={classNames('inspector-tab', tab === 'transactions' && 'active')} onClick={() => setTab('transactions')}>
          Transactions <span className="mono tab-count">{detail.transactionCount}</span>
        </button>
      </div>

      {tab === 'counterparties' && (
        <div className="counterparty-list">
          {counterparties.length === 0 && <EmptyState title="No counterparties" message="This account has no transactions in the active window." />}
          {counterparties.map((c) => (
            <CounterpartyRow key={c.id} c={c} onClick={onSelectAccount ? () => onSelectAccount(c.id) : undefined} />
          ))}
          {counterparties.length >= 12 && (
            <div className="list-footnote">Showing the {counterparties.length} largest counterparties by combined flow value.</div>
          )}
        </div>
      )}

      {tab === 'transactions' && (
        <div className="tx-mini-list">
          {transactions.length === 0 && <EmptyState title="No transactions" message="No ledger entries involve this account." />}
          {transactions.map((t) => (
            <button
              key={t.id}
              type="button"
              className={classNames('tx-mini-row', t.detectionStatus === 'flagged' && 'flagged')}
              onClick={() => onSelectTransaction?.(t)}
              disabled={!onSelectTransaction}
            >
              <span className={classNames('tx-dir', t.direction === 'in' ? 'tx-dir-in' : 'tx-dir-out')}>
                {t.direction === 'in' ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}
              </span>
              <span className="tx-mini-main">
                <span className="tx-mini-top">
                  <span className="mono tx-mini-id">{t.id}</span>
                  <span className={classNames('mono tx-mini-amount', t.direction === 'in' ? 'in' : 'out')}>
                    {t.direction === 'in' ? '+' : '−'}
                    {money(t.amount, 2)}
                  </span>
                </span>
                <span className="tx-mini-sub">
                  {t.direction === 'in' ? 'From' : 'To'} <span className="mono">{t.direction === 'in' ? t.senderId : t.receiverId}</span> · {formatDateTimeShort(t.timestamp)} UTC
                </span>
              </span>
              {t.detectionStatus === 'flagged' && <span className="tx-flag-dot" title={t.statusDetail} />}
            </button>
          ))}
          {detail.transactionCount > transactions.length && (
            <div className="list-footnote">Showing latest {transactions.length} of {detail.transactionCount} related transactions.</div>
          )}
        </div>
      )}

      {(onOpenNetwork || onOpenExplorer) && (
        <div className="account-panel-foot">
          {onOpenNetwork && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNetwork(account.id)}>
              Open in Network Analysis
            </button>
          )}
          {onOpenExplorer && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenExplorer(account.id)}>
              View transactions
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CounterpartyRow({ c, onClick }: { c: Counterparty; onClick?: () => void }) {
  const total = c.inflow + c.outflow;
  const inShare = total > 0 ? c.inflow / total : 0;
  const content = (
    <>
      <span className="cp-row-top">
        <span className={classNames('risk-dot', `dot-${riskTone(c.riskBand)}`)} />
        <span className="mono cp-id">{c.id}</span>
        <span className="cp-name">{c.type === 'merchant' ? c.holderName : `Customer ${shortId(c.id)}`}</span>
        <BankCode code={c.bankCode} />
        <span className={classNames('mono cp-score', c.flagged ? `score-${c.riskBand}` : '')}>{c.riskScore}</span>
      </span>
      <span className="cp-row-mid">
        <span className="cp-flow mono">
          {c.inflow > 0 && (
            <span className="cp-in">
              <ArrowDownLeft size={11} /> {money(c.inflow)}
            </span>
          )}
          {c.outflow > 0 && (
            <span className="cp-out">
              <ArrowUpRight size={11} /> {money(c.outflow)}
            </span>
          )}
        </span>
        <span className="cp-count">{c.txCount} tx</span>
      </span>
      <span className="cp-bar" aria-hidden="true">
        <span className="cp-bar-in" style={{ width: `${inShare * 100}%` }} />
        <span className="cp-bar-out" style={{ width: `${(1 - inShare) * 100}%` }} />
      </span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="cp-row" onClick={onClick} title={`Inspect ${c.id}`}>
        {content}
      </button>
    );
  }
  return <div className="cp-row cp-row-static">{content}</div>;
}

export function TransactionProvenance({ tx }: { tx: TransactionRow }) {
  return (
    <div className="tx-provenance">
      <div className="tx-prov-route">
        <BankCode code={tx.senderBank} title={tx.senderBankName} />
        <span className="tx-prov-arrow">→</span>
        <BankCode code={tx.receiverBank} title={tx.receiverBankName} />
        <span className="tx-prov-channel">{tx.channel}</span>
      </div>
      <div className="muted-note">{tx.memo}</div>
    </div>
  );
}
