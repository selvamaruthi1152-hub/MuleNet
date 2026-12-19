import type { ReactNode } from 'react';
import { useMemo } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  IndianRupee,
  Clock3,
  GitBranch,
  Layers,
  ScanSearch,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { useRouter } from '../lib/router';
import type { Overview } from '../types';
import { BANK_COLORS, classNames, formatDate, formatDateTimeShort, formatRelative, humanPattern, money, moneyCompact, num, pct } from '../lib/format';
import { BankCode, EmptyState, MetricBar, PageHeader, PageLoader, Panel, RiskBadge, ScoreBar } from '../components/UI';

function KpiCard({
  label,
  value,
  foot,
  icon,
  tone = 'slate',
  onClick,
  hint,
}: {
  label: string;
  value: string;
  foot: ReactNode;
  icon: ReactNode;
  tone?: 'slate' | 'red' | 'amber' | 'teal' | 'blue';
  onClick?: () => void;
  hint?: string;
}) {
  const inner = (
    <>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        <span className={classNames('kpi-icon', `tone-${tone}`)}>{icon}</span>
      </div>
      <div className="kpi-value mono">{value}</div>
      <div className="kpi-foot">{foot}</div>
      {onClick && (
        <span className="kpi-link" aria-hidden="true">
          <ArrowUpRight size={13} />
        </span>
      )}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={classNames('kpi-card kpi-card-btn', `kpi-${tone}`)} onClick={onClick} title={hint || label}>
        {inner}
      </button>
    );
  }
  return (
    <div className={classNames('kpi-card', `kpi-${tone}`)} title={hint}>
      {inner}
    </div>
  );
}

const PIPELINE_ICONS: Record<string, ReactNode> = {
  generate: <GitBranch size={15} />,
  graph: <ScanSearch size={15} />,
  detect: <ShieldAlert size={15} />,
  evaluate: <Target size={15} />,
};

export function OverviewPage() {
  const { overview, coreStatus, coreError, reloadCore, dataVersion } = useAppData();
  const { navigate } = useRouter();

  const maxBankValue = useMemo(() => {
    if (!overview) return 1;
    return Math.max(1, ...overview.banks.map((b) => b.totalValue));
  }, [overview]);

  if (coreStatus === 'loading' && !overview) {
    return (
      <div className="page-pad">
        <PageLoader />
      </div>
    );
  }
  if (coreError && !overview) {
    return (
      <div className="page-pad">
        <EmptyState
          title="Workspace overview unavailable"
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
  if (!overview) return null;

  const { dataset, kpis, clusters, topAccounts, banks, riskDistribution, pipeline, evaluation, graphStats } = overview;
  const totalAccounts = Math.max(1, kpis.accountsAnalysed);
  const totalBands = Math.max(1, riskDistribution.reduce((s, r) => s + r.count, 0));
  const flaggedShare = kpis.suspiciousAccounts / totalAccounts;

  return (
    <div className="page-pad" key={dataVersion}>
      <PageHeader
        eyebrow="Workspace overview"
        title="Mule network overview"
        description={
          <>
            Cross-bank view of <strong>{num(kpis.accountsAnalysed)} synthetic accounts</strong> and{' '}
            <strong>{num(kpis.transactionsProcessed)} transactions</strong> over {dataset.window.label}. Detection, linkage and evaluation are computed from the active dataset.
          </>
        }
        meta={
          <span className="header-run-chip mono" title={`Pipeline run ${dataset.runId}`}>
            {dataset.runId}
          </span>
        }
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('/performance')}>
              <Target size={14} /> Detection performance
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/network')}>
              <ScanSearch size={14} /> Open network graph
            </button>
          </>
        }
      />

      <div className="kpi-strip">
        <KpiCard
          label="Accounts analysed"
          value={num(kpis.accountsAnalysed)}
          foot={
            <>
              Across <strong>{dataset.bankCount}</strong> institutions · {dataset.accountsByType.customer ?? 0} customers, {dataset.accountsByType.merchant ?? 0} merchants
            </>
          }
          icon={<Building2 size={16} />}
          tone="slate"
          onClick={() => navigate('/risk')}
          hint="Open the account risk register"
        />
        <KpiCard
          label="Transactions processed"
          value={num(kpis.transactionsProcessed)}
          foot={
            <>
              <strong>{pct(kpis.crossBankShare)}</strong> cross-bank · {graphStats.cycleCount} circular paths found
            </>
          }
          icon={<ArrowLeftRight size={16} />}
          tone="blue"
          onClick={() => navigate('/transactions')}
          hint="Open the transaction explorer"
        />
        <KpiCard
          label="Value monitored"
          value={moneyCompact(kpis.totalValue)}
          foot={
            <>
              {formatDate(dataset.window.start)} – {formatDate(dataset.window.end)} · avg {moneyCompact(graphStats.averageTransaction)} / tx
            </>
          }
          icon={<IndianRupee size={16} />}
          tone="teal"
          hint="Total value settled across all accounts in the active window"
        />
        <KpiCard
          label="Flagged accounts"
          value={num(kpis.suspiciousAccounts)}
          foot={
            <>
              <strong>{kpis.flaggedHighRisk}</strong> high · <strong>{kpis.flaggedMediumRisk}</strong> medium · {pct(flaggedShare)} of ledger
            </>
          }
          icon={<ShieldAlert size={16} />}
          tone="red"
          onClick={() => navigate('/risk?status=flagged')}
          hint="Open flagged accounts in the risk register"
        />
        <KpiCard
          label="Suspicious clusters"
          value={num(kpis.clusters)}
          foot={
            <>
              <strong>{kpis.clusteredAccounts}</strong> clustered accounts · {graphStats.flaggedNonClustered} flagged outside a cluster
            </>
          }
          icon={<Layers size={16} />}
          tone="amber"
          onClick={() => navigate('/clusters')}
          hint="Open suspicious cluster dossiers"
        />
        <KpiCard
          label="Detection precision"
          value={pct(kpis.precision)}
          foot={
            <>
              Recall <strong>{pct(kpis.recall)}</strong> · FPR <strong>{pct(kpis.fpr, 2)}</strong> · F1 {pct(kpis.f1)}
            </>
          }
          icon={<Target size={16} />}
          tone="teal"
          onClick={() => navigate('/performance')}
          hint="Open detection evaluation against planted ground truth"
        />
      </div>

      <section className="pipeline-strip" aria-label="Analysis pipeline">
        <div className="pipeline-strip-label">
          <span className="micro-label">Analysis pipeline</span>
          <span className="pipeline-total mono">{dataset.totalDurationMs.toFixed(0)} ms total</span>
        </div>
        <div className="pipeline-steps">
          {pipeline.map((step, i) => (
            <div className="pipeline-step-wrap" key={step.key}>
              <div className="pipeline-step">
                <span className={classNames('pipeline-step-icon', step.status === 'cached' && 'cached')}>
                  {PIPELINE_ICONS[step.key] || <CheckCircle2 size={15} />}
                </span>
                <span className="pipeline-step-text">
                  <span className="pipeline-step-title">
                    {step.label}
                    <span className="pipeline-step-ms mono">{step.durationMs.toFixed(1)} ms</span>
                  </span>
                  <span className="pipeline-step-detail">{step.detail}</span>
                </span>
              </div>
              {i < pipeline.length - 1 && <span className="pipeline-chevron" aria-hidden="true" />}
            </div>
          ))}
        </div>
        <div className="pipeline-strip-meta">
          <span className="pipeline-meta-line">
            <Clock3 size={12} /> Run {formatRelative(dataset.runAt)} · {formatDateTimeShort(dataset.runAt)} UTC
          </span>
          <span className="pipeline-meta-line mono">mnd-rules-1.4 · synthgen-2.1</span>
        </div>
      </section>

      <div className="overview-grid overview-grid-a">
        <Panel
          title="Priority clusters"
          subtitle="Flagged accounts linked by actual transaction flow, ranked by network risk score"
          actions={
            <button type="button" className="link-btn" onClick={() => navigate('/clusters')}>
              All cluster dossiers <ArrowRight size={13} />
            </button>
          }
          flush
        >
          <div className="table-scroll">
            <table className="data-table cluster-priority-table">
              <thead>
                <tr>
                  <th style={{ width: 64 }}>Cluster</th>
                  <th>Typology</th>
                  <th className="num">Accounts</th>
                  <th className="num">Banks</th>
                  <th className="num">Internal value</th>
                  <th className="num">Max acct</th>
                  <th style={{ width: 190 }}>Network risk</th>
                  <th style={{ width: 42 }} aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {clusters.map((c) => (
                  <tr key={c.id} className="row-clickable" onClick={() => navigate(`/clusters?cluster=${c.id}`)}>
                    <td>
                      <span className="mono cluster-id-strong">{c.id}</span>
                    </td>
                    <td>
                      <div className="cluster-type-cell">
                        <span className="cluster-type-name">{c.classification.label}</span>
                        <span className="cluster-flags">
                          {c.flags.circular && <span className="mini-tag">Circular</span>}
                          {c.flags.layering && <span className="mini-tag">Layering</span>}
                          {c.flags.structuring && <span className="mini-tag">Structuring</span>}
                          {!c.flags.circular && !c.flags.layering && !c.flags.structuring && <span className="mini-tag">Funnel</span>}
                        </span>
                      </div>
                    </td>
                    <td className="num mono">{c.flaggedAccountCount}</td>
                    <td className="num mono">{c.stats.bankCount}</td>
                    <td className="num mono">{moneyCompact(c.stats.internalValue)}</td>
                    <td className="num mono">{c.maxAccountScore}</td>
                    <td>
                      <div className="cluster-score-cell">
                        <span className={classNames('mono cluster-score-num', `score-${c.band}`)}>{c.networkScore}</span>
                        <ScoreBar score={c.networkScore} band={c.band} thresholds={dataset.thresholds} compact />
                      </div>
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
          {clusters.length === 0 && <EmptyState title="No clusters detected" message="No flagged accounts formed a linked network under the current thresholds." />}
        </Panel>

        <Panel
          title="Detection summary"
          subtitle="Engine flags joined with generator ground truth"
          actions={
            <button type="button" className="link-btn" onClick={() => navigate('/performance')}>
              Full evaluation <ArrowRight size={13} />
            </button>
          }
        >
          <div className="confusion-mini">
            <div className="cm-cell cm-tp">
              <span className="cm-label">True positives</span>
              <span className="cm-value mono">{evaluation.counts.tp}</span>
              <span className="cm-sub">Planted accounts flagged</span>
            </div>
            <div className="cm-cell cm-fp">
              <span className="cm-label">False positives</span>
              <span className="cm-value mono">{evaluation.counts.fp}</span>
              <span className="cm-sub">Legitimate accounts flagged</span>
            </div>
            <div className="cm-cell cm-fn">
              <span className="cm-label">False negatives</span>
              <span className="cm-value mono">{evaluation.counts.fn}</span>
              <span className="cm-sub">Planted accounts missed</span>
            </div>
            <div className="cm-cell cm-tn">
              <span className="cm-label">True negatives</span>
              <span className="cm-value mono">{evaluation.counts.tn}</span>
              <span className="cm-sub">Legitimate accounts cleared</span>
            </div>
          </div>
          <div className="metric-stack">
            <MetricBar label="Precision" value={pct(evaluation.metrics.precision)} percent={evaluation.metrics.precision * 100} tone="green" />
            <MetricBar label="Recall (sensitivity)" value={pct(evaluation.metrics.recall)} percent={evaluation.metrics.recall * 100} tone="blue" />
            <MetricBar label="F1 score" value={evaluation.metrics.f1.toFixed(3)} percent={evaluation.metrics.f1 * 100} tone="green" />
            <MetricBar label="False positive rate" value={pct(evaluation.metrics.fpr, 2)} percent={evaluation.metrics.fpr * 100} tone="red" caption="Lower is better · legitimate accounts incorrectly flagged" />
          </div>
          <div className="detection-legend-row">
            <span>
              <strong className="mono">{evaluation.counts.positivePredictions}</strong> flagged by engine
            </span>
            <span>
              <strong className="mono">{evaluation.counts.actualPlanted}</strong> planted in dataset
            </span>
            <span>
              Flag rule <strong className="mono">score ≥ {dataset.thresholds.flag}</strong>
            </span>
          </div>
        </Panel>
      </div>

      <div className="overview-grid overview-grid-b">
        <Panel
          title="Highest-risk accounts"
          subtitle="Top scored accounts in the active dataset — open a row to inspect score drivers"
          actions={
            <button type="button" className="link-btn" onClick={() => navigate('/risk')}>
              Risk register <ArrowRight size={13} />
            </button>
          }
          flush
        >
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Holder</th>
                  <th>Bank</th>
                  <th className="num">Score</th>
                  <th>Band</th>
                  <th>Cluster</th>
                  <th>Primary drivers</th>
                </tr>
              </thead>
              <tbody>
                {topAccounts.map((a) => (
                  <tr key={a.id} className="row-clickable" onClick={() => navigate(`/risk?account=${a.id}`)}>
                    <td>
                      <span className="mono strong-id">{a.id}</span>
                    </td>
                    <td>
                      <div className="cell-main">{a.holderName}</div>
                      <div className="cell-sub">{a.segment}</div>
                    </td>
                    <td>
                      <BankCode code={a.bankCode} title={a.bankName} />
                    </td>
                    <td className="num">
                      <span className={classNames('mono score-cell', `score-${a.riskBand}`)}>{a.riskScore}</span>
                    </td>
                    <td>
                      <RiskBadge band={a.riskBand} dot={false} />
                    </td>
                    <td>
                      {a.clusterId ? (
                        <span className="mono cluster-chip">{a.clusterId}</span>
                      ) : (
                        <span className="muted">Unclustered</span>
                      )}
                    </td>
                    <td>
                      <div className="reason-chips">
                        {a.topReasons.slice(0, 2).map((r) => (
                          <span key={r.code} className="reason-chip">
                            {humanPattern(r.code)} <span className="mono">+{r.points}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="overview-side-stack">
          <Panel title="Risk distribution" subtitle="Account risk bands after scoring">
            <div className="risk-segbar" role="img" aria-label="Risk band distribution">
              {riskDistribution.map((r) => (
                <span
                  key={r.band}
                  className={classNames('risk-seg', `seg-${r.band}`)}
                  style={{ width: `${(r.count / totalBands) * 100}%` }}
                  title={`${r.label}: ${r.count} accounts`}
                />
              ))}
            </div>
            <div className="risk-dist-list">
              {riskDistribution.map((r) => (
                <div className="risk-dist-row" key={r.band}>
                  <div className="risk-dist-head">
                    <span className="risk-dist-name">
                      <span className={classNames('risk-dot', `dot-${r.band}`)} />
                      {r.label}
                      <span className="risk-dist-range mono">{r.range}</span>
                    </span>
                    <span className="risk-dist-count mono">
                      {num(r.count)} <span className="risk-dist-pct">{pct(r.count / totalBands, 1)}</span>
                    </span>
                  </div>
                  <div className="risk-dist-track">
                    <span className={classNames('risk-dist-fill', `seg-${r.band}`)} style={{ width: `${Math.max(1.5, (r.count / totalBands) * 100)}%` }} />
                  </div>
                  <div className="risk-dist-sub">
                    {r.flaggedCount > 0 ? `${num(r.flaggedCount)} flagged by engine` : 'No accounts flagged in this band'}
                    {r.band === 'high' && ` · ≥ ${dataset.thresholds.high}`}
                    {r.band === 'medium' && ` · ${dataset.thresholds.medium}–${dataset.thresholds.high - 1}`}
                    {r.band === 'low' && ` · < ${dataset.thresholds.medium}`}
                  </div>
                </div>
              ))}
            </div>
            <div className="panel-footnote">
              Scores are rule-based prioritisation indicators between 0 and 100 — not fraud probabilities. An account is flagged when its score reaches {dataset.thresholds.flag}.
            </div>
          </Panel>
        </div>
      </div>

      <Panel
        title="Bank participation"
        subtitle="Account footprint, flagged presence and transaction value by institution"
        flush
      >
        <div className="table-scroll">
          <table className="data-table bank-table">
            <thead>
              <tr>
                <th>Institution</th>
                <th className="num">Accounts</th>
                <th style={{ width: 170 }}>Flagged accounts</th>
                <th className="num">Transactions</th>
                <th className="num">Value sent</th>
                <th className="num">Value received</th>
                <th className="num">Total value</th>
                <th style={{ width: 150 }}>Share of value</th>
              </tr>
            </thead>
            <tbody>
              {banks.map((b) => (
                <tr key={b.code}>
                  <td>
                    <div className="bank-cell">
                      <span className="bank-swatch bank-swatch-lg" style={{ background: BANK_COLORS[b.code] || '#8d7a94' }} />
                      <div>
                        <div className="cell-main">{b.name}</div>
                        <div className="cell-sub mono">{b.code} · {b.short}</div>
                      </div>
                    </div>
                  </td>
                  <td className="num mono">{b.accountCount}</td>
                  <td>
                    <div className="bank-flag-cell">
                      <span className="mono bank-flag-count">{b.flaggedAccounts}</span>
                      <div className="inline-bar">
                        <span className="inline-bar-fill inline-bar-red" style={{ width: `${Math.max(2, (b.flaggedAccounts / Math.max(1, b.accountCount)) * 100)}%` }} />
                      </div>
                      <span className="mono muted">{pct(b.flaggedAccounts / Math.max(1, b.accountCount), 0)}</span>
                    </div>
                  </td>
                  <td className="num mono">{num(b.txCount)}</td>
                  <td className="num mono">{moneyCompact(b.sentValue)}</td>
                  <td className="num mono">{moneyCompact(b.receivedValue)}</td>
                  <td className="num mono strong-num">{money(b.totalValue)}</td>
                  <td>
                    <div className="share-cell">
                      <div className="inline-bar">
                        <span className="inline-bar-fill inline-bar-blue" style={{ width: `${(b.totalValue / maxBankValue) * 100}%` }} />
                      </div>
                      <span className="mono">{pct(b.share, 0)}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel-footnote panel-footnote-pad">
          Transaction value is counted once per participating institution, so bank shares overlap for cross-bank transfers. Dataset {dataset.datasetId} · seed {dataset.seed} · generated {formatDateTimeShort(dataset.generatedAt)} UTC.
        </div>
      </Panel>
    </div>
  );
}
