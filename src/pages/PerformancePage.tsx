import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  CircleAlert,
  FileCheck2,
  FlaskConical,
  Info,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { useRouter } from '../lib/router';
import { api, ApiError } from '../lib/api';
import type { PerformancePayload } from '../types';
import {
  classNames,
  formatDate,
  formatDateTimeShort,
  humanPattern,
  money,
  num,
  pct,
} from '../lib/format';
import {
  BankCode,
  EmptyState,
  ErrorState,
  MetricBar,
  PageHeader,
  Panel,
  RiskBadge,
  SkeletonRows,
} from '../components/UI';

const PATTERN_COLORS: Record<string, string> = {
  funnel: 'tone-berry',
  layering: 'tone-violet',
  circular: 'tone-red',
  smurfing: 'tone-amber',
};

export function PerformancePage() {
  const { overview, dataVersion, mutation, runPipeline } = useAppData();
  const { navigate } = useRouter();
  const [payload, setPayload] = useState<PerformancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    api
      .performance(ctrl.signal)
      .then((res) => {
        setPayload(res);
        setLoading(false);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Unable to load evaluation');
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [dataVersion, reloadTick]);

  const fresh = payload && overview && payload.run.runId === overview.dataset.runId;

  if (loading && !payload) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="Investigation · Validation" title="Detection Performance" description="Loading evaluation against planted ground truth…" />
        <SkeletonRows rows={9} cols={6} />
      </div>
    );
  }
  if (error && !payload) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="Investigation · Validation" title="Detection Performance" />
        <ErrorState title="Evaluation unavailable" message={error} onRetry={() => setReloadTick((t) => t + 1)} />
      </div>
    );
  }
  if (!payload) return null;

  const ev = payload.evaluation;
  const { counts, metrics, scoreDistribution, clusterComparison, byPattern, errors } = ev;
  const { definitions } = payload;
  const th = payload.thresholds;
  const plantedTotal = counts.actualPlanted;
  const legitTotal = counts.actualLegitimate;
  const flaggedTotal = counts.positivePredictions;
  const clusterById = new Map((overview?.clusters || []).map((c) => [c.id, c]));
  const patternTotal = byPattern.reduce(
    (acc, p) => ({
      plantedClusters: acc.plantedClusters + p.plantedClusters,
      plantedAccounts: acc.plantedAccounts + p.plantedAccounts,
      flaggedAccounts: acc.flaggedAccounts + p.flaggedAccounts,
      fullyDetectedClusters: acc.fullyDetectedClusters + p.fullyDetectedClusters,
    }),
    { plantedClusters: 0, plantedAccounts: 0, flaggedAccounts: 0, fullyDetectedClusters: 0 },
  );

  return (
    <div className={classNames('page-pad', !fresh && 'page-stale')}>
      <PageHeader
        eyebrow="Investigation · Model validation"
        title="Detection Performance"
        description="Evaluation joins the detection engine's flags with the synthetic generator's planted ground-truth labels. Ground truth is used only here, after scoring — never inside the detection engine or cluster linkage."
        meta={
          <>
            <span className="header-run-chip mono">{payload.run.runId}</span>
            <span className="header-run-chip header-run-chip-muted mono">{payload.run.modelVersion}</span>
          </>
        }
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={runPipeline} disabled={mutation !== null}>
              <RefreshCw size={14} className={classNames(mutation === 'pipeline' && 'spin')} /> {mutation === 'pipeline' ? 'Re-running…' : 'Re-run & re-evaluate'}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/risk?status=flagged')}>
              Open flagged accounts <ArrowRight size={14} />
            </button>
          </>
        }
      />

      {/* ── Ground truth vs detected separation ─────────────────────────── */}
      <section className="eval-frame" aria-label="How evaluation works">
        <div className="eval-frame-col eval-frame-truth">
          <div className="eval-frame-head">
            <span className="eval-frame-icon">
              <FlaskConical size={16} />
            </span>
            <div>
              <div className="eval-frame-title">Planted ground truth</div>
              <div className="eval-frame-sub">Written by the synthetic generator · never read by scoring</div>
            </div>
          </div>
          <div className="eval-frame-stats">
            <div>
              <span className="eval-frame-num mono">{num(plantedTotal)}</span>
              <span className="eval-frame-label">planted suspicious accounts</span>
            </div>
            <div>
              <span className="eval-frame-num mono">{num(payload.dataset.plantedClusterCount)}</span>
              <span className="eval-frame-label">labelled clusters (PLT-xx)</span>
            </div>
            <div>
              <span className="eval-frame-num mono">{num(legitTotal)}</span>
              <span className="eval-frame-label">legitimate accounts</span>
            </div>
          </div>
          <div className="eval-frame-foot">
            Dataset <span className="mono">{payload.dataset.datasetId}</span> · seed <span className="mono">{payload.dataset.seed}</span> · generated {formatDateTimeShort(payload.dataset.generatedAt)} UTC
          </div>
        </div>

        <div className="eval-frame-vs" aria-hidden="true">
          <span className="eval-frame-vs-line" />
          <span className="eval-frame-vs-pill">JOIN BY ACCOUNT ID &amp; FLAG</span>
          <span className="eval-frame-vs-line" />
        </div>

        <div className="eval-frame-col eval-frame-detected">
          <div className="eval-frame-head">
            <span className="eval-frame-icon">
              <ScanSearch size={16} />
            </span>
            <div>
              <div className="eval-frame-title">Detected results</div>
              <div className="eval-frame-sub">Produced by the rule engine from transaction behaviour only</div>
            </div>
          </div>
          <div className="eval-frame-stats">
            <div>
              <span className="eval-frame-num mono">{num(flaggedTotal)}</span>
              <span className="eval-frame-label">accounts flagged (score ≥ {th.flag})</span>
            </div>
            <div>
              <span className="eval-frame-num mono">{num(overview?.kpis.clusters ?? 0)}</span>
              <span className="eval-frame-label">detected clusters (CL-xx)</span>
            </div>
            <div>
              <span className="eval-frame-num mono">{num(overview?.kpis.clusteredAccounts ?? 0)}</span>
              <span className="eval-frame-label">flagged accounts clustered</span>
            </div>
          </div>
          <div className="eval-frame-foot">
            Model <span className="mono">{payload.run.modelVersion}</span> · run {formatDateTimeShort(payload.run.runAt)} UTC · flag rule: score ≥ <span className="mono">{th.flag}</span>
          </div>
        </div>
      </section>

      {/* ── Confusion matrix + metric bars ──────────────────────────────── */}
      <div className="perf-grid perf-grid-top">
        <Panel
          title="Confusion matrix"
          subtitle={`Account-level comparison · ${num(counts.totalAccounts)} accounts evaluated`}
          actions={<span className="panel-tag">n = {num(counts.totalAccounts)}</span>}
        >
          <div className="cm-table-wrap">
            <table className="cm-table">
              <thead>
                <tr>
                  <th className="cm-corner">
                    <span className="cm-axis-label">Ground truth</span>
                    <span className="cm-axis-sub">→ Predicted</span>
                  </th>
                  <th className="cm-col-head cm-col-flagged">
                    <span className="cm-col-title">Flagged</span>
                    <span className="cm-col-sub">score ≥ {th.flag}</span>
                  </th>
                  <th className="cm-col-head cm-col-clear">
                    <span className="cm-col-title">Not flagged</span>
                    <span className="cm-col-sub">score &lt; {th.flag}</span>
                  </th>
                  <th className="cm-col-head cm-col-total">
                    <span className="cm-col-title">Total</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th className="cm-row-head">
                    <span className="cm-row-title">Planted suspicious</span>
                    <span className="cm-row-sub">ground-truth label = mule</span>
                  </th>
                  <td className="cm-cell cm-cell-tp" title={definitions.tp}>
                    <span className="cm-cell-tag">TP</span>
                    <span className="cm-cell-value mono">{num(counts.tp)}</span>
                    <span className="cm-cell-label">True positive</span>
                    <span className="cm-cell-def">Planted &amp; flagged</span>
                  </td>
                  <td className={classNames('cm-cell cm-cell-fn', counts.fn > 0 && 'cm-cell-alert')} title={definitions.fn}>
                    <span className="cm-cell-tag">FN</span>
                    <span className="cm-cell-value mono">{num(counts.fn)}</span>
                    <span className="cm-cell-label">False negative</span>
                    <span className="cm-cell-def">Planted &amp; missed</span>
                  </td>
                  <td className="cm-cell cm-cell-total">
                    <span className="cm-cell-value mono">{num(plantedTotal)}</span>
                    <span className="cm-cell-def">planted</span>
                  </td>
                </tr>
                <tr>
                  <th className="cm-row-head">
                    <span className="cm-row-title">Legitimate</span>
                    <span className="cm-row-sub">ground-truth label = not planted</span>
                  </th>
                  <td className={classNames('cm-cell cm-cell-fp', counts.fp > 0 && 'cm-cell-warn')} title={definitions.fp}>
                    <span className="cm-cell-tag">FP</span>
                    <span className="cm-cell-value mono">{num(counts.fp)}</span>
                    <span className="cm-cell-label">False positive</span>
                    <span className="cm-cell-def">Legitimate &amp; flagged</span>
                  </td>
                  <td className="cm-cell cm-cell-tn" title={definitions.tn}>
                    <span className="cm-cell-tag">TN</span>
                    <span className="cm-cell-value mono">{num(counts.tn)}</span>
                    <span className="cm-cell-label">True negative</span>
                    <span className="cm-cell-def">Legitimate &amp; clear</span>
                  </td>
                  <td className="cm-cell cm-cell-total">
                    <span className="cm-cell-value mono">{num(legitTotal)}</span>
                    <span className="cm-cell-def">legitimate</span>
                  </td>
                </tr>
                <tr className="cm-total-row">
                  <th className="cm-row-head cm-row-foot">Predicted total</th>
                  <td className="cm-cell cm-cell-foot">
                    <span className="mono">{num(counts.positivePredictions)}</span> flagged
                  </td>
                  <td className="cm-cell cm-cell-foot">
                    <span className="mono">{num(counts.totalAccounts - counts.positivePredictions)}</span> not flagged
                  </td>
                  <td className="cm-cell cm-cell-foot">
                    <span className="mono">{num(counts.totalAccounts)}</span> accounts
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="cm-legend-note">
            <Info size={13} />
            <span>
              Flag rule: {definitions.flagRule} Ground-truth labels come from the generator's planted typologies; they are joined to engine flags only at this evaluation step.
            </span>
          </div>
        </Panel>

        <Panel
          title="Headline metrics"
          subtitle="Derived from the confusion matrix above"
          actions={<span className="panel-tag mono">flag ≥ {th.flag}</span>}
        >
          <div className="perf-metric-grid">
            <PerfMetric
              label="Precision"
              value={pct(metrics.precision, 1)}
              raw={metrics.precision}
              formula="TP / (TP + FP)"
              caption={`${counts.tp} of ${counts.positivePredictions} flagged accounts are truly planted`}
              tone="green"
            />
            <PerfMetric
              label="Recall / sensitivity"
              value={pct(metrics.recall, 1)}
              raw={metrics.recall}
              formula="TP / (TP + FN)"
              caption={`${counts.tp} of ${plantedTotal} planted accounts were flagged`}
              tone="blue"
            />
            <PerfMetric
              label="F1 score"
              value={metrics.f1.toFixed(3)}
              raw={metrics.f1}
              formula="2 × precision × recall / (precision + recall)"
              caption="Harmonic mean of precision and recall"
              tone="green"
            />
            <PerfMetric
              label="False positive rate"
              value={pct(metrics.fpr, 2)}
              raw={metrics.fpr}
              formula="FP / (FP + TN)"
              caption={`${counts.fp} of ${legitTotal} legitimate accounts incorrectly flagged`}
              tone="red"
              invert
            />
            <PerfMetric
              label="Specificity"
              value={pct(metrics.specificity, 1)}
              raw={metrics.specificity}
              formula="TN / (TN + FP)"
              caption={`${counts.tn} of ${legitTotal} legitimate accounts correctly cleared`}
              tone="teal"
            />
            <PerfMetric
              label="Accuracy"
              value={pct(metrics.accuracy, 2)}
              raw={metrics.accuracy}
              formula="(TP + TN) / total accounts"
              caption={`${counts.tp + counts.tn} of ${counts.totalAccounts} accounts classified correctly`}
              tone="blue"
            />
          </div>
        </Panel>
      </div>

      {/* ── Score distribution ──────────────────────────────────────────── */}
      <Panel
        title="Score distribution by ground-truth label"
        subtitle="Engine risk scores for planted suspicious accounts versus legitimate accounts, with decision thresholds"
        actions={
          <div className="hist-legend">
            <span className="legend-item">
              <span className="hist-swatch hist-swatch-planted" /> Planted suspicious
            </span>
            <span className="legend-item">
              <span className="hist-swatch hist-swatch-legit" /> Legitimate
            </span>
            <span className="hist-legend-sep" />
            <span className="legend-item">
              <span className="hist-th-line" style={{ background: '#c98a24' }} /> Medium {th.medium}
            </span>
            <span className="legend-item">
              <span className="hist-th-line" style={{ background: '#c2362b' }} /> Flag {th.flag}
            </span>
            <span className="legend-item">
              <span className="hist-th-line" style={{ background: '#7c1d16' }} /> High {th.high}
            </span>
          </div>
        }
      >
        <div className="hist-wrap">
          <HistRow
            label="Planted suspicious accounts"
            sub={`${plantedTotal} accounts with generator ground-truth label · ${counts.tp} flagged, ${counts.fn} missed`}
            counts={scoreDistribution.planted}
            bins={scoreDistribution.bins}
            thresholds={th}
            tone="planted"
          />
          <HistRow
            label="Legitimate accounts"
            sub={`${legitTotal} accounts not planted by the generator · ${counts.fp} falsely flagged, ${counts.tn} cleared`}
            counts={scoreDistribution.legitimate}
            bins={scoreDistribution.bins}
            thresholds={th}
            tone="legit"
          />
          <div className="hist-axis-wrap">
            <div className="hist-axis-y" />
            <div className="hist-axis">
              {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((v) => (
                <span
                  key={v}
                  className={classNames('hist-tick', v === 0 && 'hist-tick-first', v === 100 && 'hist-tick-last')}
                  style={{ left: `${v}%` }}
                >
                  {v}
                </span>
              ))}
            </div>
          </div>
          <div className="hist-axis-caption">Explainable risk score (0–100) · 10-point bins · each histogram uses its own vertical scale</div>
        </div>
        <div className="hist-insight-row">
          <div className="hist-insight">
            <span className="hist-insight-dot" style={{ background: '#c2362b' }} />
            <span>
              <strong className="mono">{counts.tp}</strong> of <strong className="mono">{plantedTotal}</strong> planted accounts ({pct(metrics.recall, 1)}) sit at or above the flag threshold of {th.flag}.
            </span>
          </div>
          <div className="hist-insight">
            <span className="hist-insight-dot" style={{ background: '#9b86a8' }} />
            <span>
              <strong className="mono">{counts.fp}</strong> of <strong className="mono">{legitTotal}</strong> legitimate accounts score at or above the flag threshold; the legitimate bulk remains in the low band.
            </span>
          </div>
          <div className="hist-insight">
            <span className="hist-insight-dot" style={{ background: '#8d7a94' }} />
            <span>
              Thresholds {`Medium ${th.medium} / Flag ${th.flag} / High ${th.high}`} are adjustable in Settings and immediately re-score the dataset.
            </span>
          </div>
        </div>
      </Panel>

      {/* ── Planted vs detected cluster comparison ──────────────────────── */}
      <Panel
        title="Planted vs detected clusters"
        subtitle="Ground-truth typology clusters (PLT-xx) mapped onto engine-detected clusters (CL-xx) by account overlap"
        actions={
          <span className="tag-neutral">
            {clusterComparison.filter((c) => c.status === 'full').length} of {clusterComparison.length} fully recovered
          </span>
        }
        flush
      >
        <div className="table-scroll">
          <table className="data-table compare-table">
            <thead>
              <tr>
                <th>Planted ground truth</th>
                <th>Typology</th>
                <th className="num">Planted accounts</th>
                <th>Detected cluster (engine)</th>
                <th className="num">Flagged of planted</th>
                <th className="num">Account overlap</th>
                <th>Recovery</th>
                <th style={{ width: 36 }} aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {clusterComparison.map((c) => {
                const detected = c.matchedDetectedClusterId ? clusterById.get(c.matchedDetectedClusterId) : null;
                const meta = payload.patternMeta[c.patternType];
                return (
                  <tr key={c.plantedClusterId}>
                    <td>
                      <div className="mono strong-id">{c.plantedClusterId}</div>
                      <div className="cell-sub">{c.plantedLabel}</div>
                    </td>
                    <td>
                      <span className={classNames('pattern-pill', PATTERN_COLORS[c.patternType] || 'tone-slate')}>{meta?.short || c.patternType}</span>
                      <div className="cell-sub">Burst start {formatDate(c.burstStart)}</div>
                    </td>
                    <td className="num mono">{c.plantedAccounts}</td>
                    <td>
                      {c.matchedDetectedClusterId ? (
                        <button type="button" className="cluster-match-btn" onClick={() => navigate(`/clusters?cluster=${c.matchedDetectedClusterId}`)}>
                          <span className="mono cluster-match-id">{c.matchedDetectedClusterId}</span>
                          <span className="cluster-match-name">{detected?.classification.label || 'Detected cluster'}</span>
                          {detected && <span className={classNames('mono cluster-match-score', `score-${detected.band}`)}>{detected.networkScore}</span>}
                        </button>
                      ) : (
                        <span className="muted">No matching detected cluster</span>
                      )}
                    </td>
                    <td className="num mono">
                      {c.flaggedAccounts} / {c.plantedAccounts}
                    </td>
                    <td className="num">
                      <span className="mono overlap-value">
                        {c.overlapWithDetected} / {c.plantedAccounts}
                      </span>
                    </td>
                    <td>
                      <span className={classNames('recovery-badge', `recovery-${c.status}`)}>
                        {c.status === 'full' ? <CheckCircle2 size={12} /> : c.status === 'partial' ? <CircleAlert size={12} /> : <ShieldAlert size={12} />}
                        {c.status === 'full' ? 'Full recovery' : c.status === 'partial' ? 'Partial recovery' : 'Missed'}
                      </span>
                    </td>
                    <td>
                      {c.matchedDetectedClusterId && (
                        <button type="button" className="row-arrow row-arrow-btn" onClick={() => navigate(`/clusters?cluster=${c.matchedDetectedClusterId}`)} aria-label={`Open ${c.matchedDetectedClusterId}`}>
                          <ArrowRight size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="panel-footnote panel-footnote-pad">
          PLT-xx identifiers are generator ground truth and do not appear in operational views. CL-xx identifiers are assigned by the engine after clustering flagged accounts by actual transaction flow. A planted cluster counts as fully recovered when every planted account is flagged and the flagged accounts resolve to one detected cluster.
        </div>
      </Panel>

      {/* ── Pattern rollup + error analysis ─────────────────────────────── */}
      <div className="perf-grid perf-grid-bottom">
        <Panel
          title="Recall by typology"
          subtitle="How each planted pattern family performed against engine flags"
          flush
        >
          <div className="table-scroll">
            <table className="data-table pattern-table">
              <thead>
                <tr>
                  <th>Planted typology</th>
                  <th className="num">Clusters</th>
                  <th className="num">Planted</th>
                  <th className="num">Flagged</th>
                  <th style={{ width: 170 }}>Account recall</th>
                  <th className="num">Full clusters</th>
                </tr>
              </thead>
              <tbody>
                {byPattern.map((p) => (
                  <tr key={p.patternType}>
                    <td>
                      <div className="pattern-cell">
                        <span className={classNames('pattern-dot', PATTERN_COLORS[p.patternType] || 'tone-slate')} />
                        <div>
                          <div className="cell-main">{p.label}</div>
                          <div className="cell-sub">{payload.patternMeta[p.patternType]?.description}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num mono">{p.plantedClusters}</td>
                    <td className="num mono">{p.plantedAccounts}</td>
                    <td className="num mono">{p.flaggedAccounts}</td>
                    <td>
                      <div className="recall-cell">
                        <div className="inline-bar">
                          <span className={classNames('inline-bar-fill', p.accountRecall >= 1 ? 'inline-bar-green' : p.accountRecall >= 0.75 ? 'inline-bar-amber' : 'inline-bar-red')} style={{ width: `${Math.max(2, p.accountRecall * 100)}%` }} />
                        </div>
                        <span className="mono recall-value">{pct(p.accountRecall, 1)}</span>
                      </div>
                    </td>
                    <td className="num mono">
                      {p.fullyDetectedClusters} / {p.plantedClusters}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <strong>All planted typologies</strong>
                  </td>
                  <td className="num mono">{patternTotal.plantedClusters}</td>
                  <td className="num mono">{patternTotal.plantedAccounts}</td>
                  <td className="num mono">{patternTotal.flaggedAccounts}</td>
                  <td>
                    <div className="recall-cell">
                      <div className="inline-bar">
                        <span className="inline-bar-fill inline-bar-green" style={{ width: `${Math.max(2, patternTotal.plantedAccounts > 0 ? (patternTotal.flaggedAccounts / patternTotal.plantedAccounts) * 100 : 0)}%` }} />
                      </div>
                      <span className="mono recall-value">{pct(patternTotal.plantedAccounts > 0 ? patternTotal.flaggedAccounts / patternTotal.plantedAccounts : 0, 1)}</span>
                    </div>
                  </td>
                  <td className="num mono">
                    {patternTotal.fullyDetectedClusters} / {patternTotal.plantedClusters}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>

        <Panel
          title="Error analysis"
          subtitle="Misclassifications against ground truth, with the drivers that caused them"
          actions={
            <span className="error-count-pills">
              <span className={classNames('error-pill', errors.falsePositives.length > 0 && 'error-pill-warn')}>FP {errors.falsePositives.length}</span>
              <span className={classNames('error-pill', errors.falseNegatives.length > 0 && 'error-pill-crit')}>FN {errors.falseNegatives.length}</span>
            </span>
          }
        >
          <div className="error-block">
            <div className="error-block-head">
              <span className="error-block-title">
                <CircleAlert size={14} /> False positives — legitimate accounts flagged
              </span>
              <span className="error-block-count mono">{errors.falsePositives.length}</span>
            </div>
            {errors.falsePositives.length === 0 ? (
              <div className="error-empty">
                <BadgeCheck size={15} /> No legitimate accounts were flagged in this run.
              </div>
            ) : (
              <div className="error-list">
                {errors.falsePositives.map((fp) => (
                  <div className="error-card error-card-fp" key={fp.accountId}>
                    <div className="error-card-top">
                      <button type="button" className="error-account-link" onClick={() => navigate(`/risk?account=${fp.accountId}`)}>
                        <span className="mono error-account-id">{fp.accountId}</span>
                        <span className="error-account-name">{fp.holderName}</span>
                      </button>
                      <span className="error-card-score">
                        <span className={classNames('mono', `score-${fp.band}`)}>{fp.score}</span>
                        <RiskBadge band={fp.band} dot={false} />
                      </span>
                    </div>
                    <div className="error-card-meta">
                      <BankCode code={fp.bankCode} /> <span>{fp.segment}</span> <span className="meta-sep">·</span> <span>{fp.type === 'business' ? 'Business account' : fp.type}</span>
                    </div>
                    <div className="reason-chips">
                      {fp.reasons.map((code) => (
                        <span key={code} className="reason-chip">
                          {humanPattern(code)}
                        </span>
                      ))}
                    </div>
                    <div className="error-card-hint">
                      Behaviour resembles a planted pattern (often rapid pass-through on legitimate settlement flows). Review rule weights or accept as analyst review cost.
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="error-block">
            <div className="error-block-head">
              <span className="error-block-title">
                <ShieldAlert size={14} /> False negatives — planted accounts missed
              </span>
              <span className="error-block-count mono">{errors.falseNegatives.length}</span>
            </div>
            {errors.falseNegatives.length === 0 ? (
              <div className="error-empty error-empty-good">
                <CheckCircle2 size={15} /> No false negatives — every planted account scored at or above {th.flag}.
              </div>
            ) : (
              <div className="error-list">
                {errors.falseNegatives.map((fn) => (
                  <div className="error-card error-card-fn" key={fn.accountId}>
                    <div className="error-card-top">
                      <button type="button" className="error-account-link" onClick={() => navigate(`/risk?account=${fn.accountId}`)}>
                        <span className="mono error-account-id">{fn.accountId}</span>
                        <span className="error-account-name">{fn.holderName}</span>
                      </button>
                      <span className="error-card-score">
                        <span className={classNames('mono', `score-${fn.band}`)}>{fn.score}</span>
                        <RiskBadge band={fn.band} dot={false} />
                      </span>
                    </div>
                    <div className="error-card-meta">
                      <BankCode code={fn.bankCode} /> <span>Planted {fn.plantedPattern}</span> <span className="meta-sep">·</span> <span className="mono">{fn.plantedClusterId}</span>
                    </div>
                    {fn.reasons.length > 0 && (
                      <div className="reason-chips">
                        {fn.reasons.map((code) => (
                          <span key={code} className="reason-chip">
                            {humanPattern(code)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="score-note">
            <Target size={13} />
            <span>
              Evaluation compares the flag decision (<span className="mono">score ≥ {th.flag}</span>) with the generator's planted account labels. Adjust thresholds in Settings to see the precision–recall trade-off; the pipeline re-evaluates immediately.
            </span>
          </div>
        </Panel>
      </div>

      <div className="perf-footnote">
        <FileCheck2 size={14} /> Evaluation generated {formatDateTimeShort(ev.generatedAt)} UTC for run <span className="mono">{payload.run.runId}</span> on dataset <span className="mono">{payload.dataset.datasetId}</span>. All data is synthetic; ground-truth labels are never used by the detection engine.
      </div>
    </div>
  );
}

function PerfMetric({
  label,
  value,
  raw,
  formula,
  caption,
  tone,
  invert,
}: {
  label: string;
  value: string;
  raw: number;
  formula: string;
  caption: string;
  tone: 'green' | 'blue' | 'teal' | 'red';
  invert?: boolean;
}) {
  const pctVal = Math.max(0, Math.min(100, raw * 100));
  return (
    <div className="perf-metric">
      <div className="perf-metric-top">
        <span className="perf-metric-label">{label}</span>
        <span className={classNames('perf-metric-value mono', `perf-tone-${tone}`)}>{value}</span>
      </div>
      <div className="perf-metric-track">
        <span className={classNames('perf-metric-fill', `tone-${tone}`)} style={{ width: `${Math.max(1.5, pctVal)}%` }} />
        {invert && <span className="perf-metric-target" style={{ left: `${raw * 100}%` }} />}
      </div>
      <div className="perf-metric-formula mono">{formula}</div>
      <div className="perf-metric-caption">{caption}</div>
    </div>
  );
}

function HistRow({
  label,
  sub,
  counts,
  bins,
  thresholds,
  tone,
}: {
  label: string;
  sub: string;
  counts: number[];
  bins: number[];
  thresholds: { medium: number; flag: number; high: number };
  tone: 'planted' | 'legit';
}) {
  const max = Math.max(1, ...counts);
  const yMax = niceMax(max);
  const total = counts.reduce((s, c) => s + c, 0);
  return (
    <div className="hist-row">
      <div className="hist-row-head">
        <span className={classNames('hist-row-swatch', `hist-swatch-${tone}`)} />
        <span className="hist-row-title">{label}</span>
        <span className="hist-row-sub">{sub}</span>
      </div>
      <div className="hist-plot-row">
        <div className="hist-yaxis">
          <span className="mono">{yMax}</span>
          <span className="mono">{Math.round(yMax / 2)}</span>
          <span className="mono">0</span>
        </div>
        <div className={classNames('hist-plot', `hist-plot-${tone}`)}>
          <div className="hist-gridlines" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          {[thresholds.medium, thresholds.flag, thresholds.high].map((t, i) => (
            <span key={i} className={classNames('hist-threshold', `hist-threshold-${i}`)} style={{ left: `${Math.max(0, Math.min(100, t))}%` }}>
              <span className="hist-threshold-tag mono">{i === 0 ? `M ${t}` : i === 1 ? `FLAG ${t}` : `H ${t}`}</span>
            </span>
          ))}
          <div className="hist-bins">
            {counts.map((c, i) => {
              const lo = bins[i] ?? i * 10;
              const hi = i === counts.length - 1 ? 100 : (bins[i + 1] ?? lo + 10) - 1;
              return (
                <div className="hist-bin" key={i} title={`${tone === 'planted' ? 'Planted' : 'Legitimate'} · score ${lo}–${hi}: ${c} account${c === 1 ? '' : 's'}`}>
                  <div className="hist-bar-wrap">
                    {c > 0 && <span className="hist-bar-value mono">{c}</span>}
                    <span className="hist-bar" style={{ height: `${(c / yMax) * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="hist-row-total">
        Total <span className="mono">{num(total)}</span> accounts · peak bin <span className="mono">{num(max)}</span>
      </div>
    </div>
  );
}

function niceMax(v: number): number {
  if (v <= 10) return Math.max(2, Math.ceil(v / 2) * 2);
  if (v <= 50) return Math.ceil(v / 10) * 10;
  if (v <= 200) return Math.ceil(v / 25) * 25;
  return Math.ceil(v / 50) * 50;
}
