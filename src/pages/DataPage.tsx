import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  Info,
  RefreshCw,
  Shuffle,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { api, ApiError } from '../lib/api';
import type { PerformancePayload } from '../types';
import {
  BANK_COLORS,
  classNames,
  formatDate,
  formatDateTime,
  formatDateTimeShort,
  money,
  moneyCompact,
  num,
  pct,
} from '../lib/format';
import { Field, PageHeader, Panel, SkeletonRows } from '../components/UI';

const PRESETS = [
  { label: 'Standard', accountCount: 240, clusterCount: 8, merchantCount: 5 },
  { label: 'Extended', accountCount: 360, clusterCount: 10, merchantCount: 6 },
  { label: 'Stress test', accountCount: 500, clusterCount: 12, merchantCount: 8 },
];

const PATTERN_TONE: Record<string, string> = {
  funnel: 'tone-berry',
  layering: 'tone-violet',
  circular: 'tone-red',
  smurfing: 'tone-amber',
};

export function DataPage() {
  const { overview, settingsPayload, dataVersion, mutation, runPipeline, generateDataset, pushToast, reloadCore } = useAppData();
  const [perf, setPerf] = useState<PerformancePayload | null>(null);
  const [perfError, setPerfError] = useState<string | null>(null);

  // Inline generation form state
  const [seed, setSeed] = useState('42018');
  const [accountCount, setAccountCount] = useState(240);
  const [clusterCount, setClusterCount] = useState(8);
  const [merchantCount, setMerchantCount] = useState(5);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ accounts: number; transactions: number; clusters: number; flaggedAccounts: number; precision: number; recall: number; fpr: number; durationMs: number } | null>(null);

  const cfg = overview?.dataset.config;
  const datasetId = overview?.dataset.datasetId;
  // Sync form defaults when the active dataset changes so the next seed is suggested.
  useEffect(() => {
    if (!cfg || !datasetId) return;
    setSeed(String(cfg.seed + 1));
    setAccountCount(cfg.accountCount);
    setClusterCount(cfg.clusterCount);
    setMerchantCount(cfg.merchantCount);
    setErrors({});
    setGeneralError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId]);

  useEffect(() => {
    let cancelled = false;
    setPerfError(null);
    api
      .performance()
      .then((res) => {
        if (!cancelled) setPerf(res);
      })
      .catch((err) => {
        if (!cancelled) setPerfError(err instanceof ApiError ? err.message : 'Unable to load generator ground truth');
      });
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  const generating = mutation === 'generate';
  const dataset = overview?.dataset;
  const maxPipelineMs = useMemo(() => Math.max(1, ...(overview?.pipeline || []).map((p) => p.durationMs)), [overview?.pipeline]);

  if (!overview || !dataset) return null;

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setAccountCount(p.accountCount);
    setClusterCount(p.clusterCount);
    setMerchantCount(p.merchantCount);
    setErrors({});
  };

  const randomizeSeed = () => {
    setSeed(String(Math.floor(1 + Math.random() * 999998)));
    setErrors({});
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const seedNum = Number(seed);
    if (!Number.isInteger(seedNum) || seedNum < 1 || seedNum > 999999) local.seed = 'Seed must be a whole number from 1 to 999,999';
    if (!Number.isInteger(accountCount) || accountCount < 100 || accountCount > 500) local.accountCount = 'Accounts must be between 100 and 500';
    if (!Number.isInteger(clusterCount) || clusterCount < 3 || clusterCount > 12) local.clusterCount = 'Clusters must be between 3 and 12';
    if (!Number.isInteger(merchantCount) || merchantCount < 3 || merchantCount > 8) local.merchantCount = 'Merchants must be between 3 and 8';
    if (Object.keys(local).length) {
      setErrors(local);
      setGeneralError('Correct the highlighted fields before generating.');
      return;
    }
    setErrors({});
    setGeneralError(null);
    try {
      const res = await generateDataset({ seed: seedNum, accountCount, clusterCount, merchantCount }, { redirect: false });
      setLastResult(res.summary);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fieldErrors) {
          const mapped: Record<string, string> = {};
          for (const [k, v] of Object.entries(err.fieldErrors)) {
            mapped[k === '_form' ? 'seed' : k] = v;
          }
          setErrors(mapped);
        }
        setGeneralError(err.message);
      } else {
        setGeneralError(err instanceof Error ? err.message : 'Dataset generation failed');
      }
    }
  };

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(dataset.datasetId);
      pushToast({ kind: 'info', title: 'Dataset ID copied', message: dataset.datasetId });
    } catch {
      pushToast({ kind: 'error', title: 'Clipboard unavailable', message: 'Select and copy the dataset ID manually.' });
    }
  };

  const accountMix = dataset.accountsByType;
  const flaggedRate = dataset.accountCount > 0 ? overview.kpis.suspiciousAccounts / dataset.accountCount : 0;

  return (
    <div className="page-pad">
      <PageHeader
        eyebrow="System · Synthetic data"
        title="Data Management"
        description="Generate deterministic synthetic banking datasets, inspect the active dataset profile and export ledger data. Every account, institution and transaction is fictional — no real customer records are used anywhere in MuleNet."
        meta={<span className="header-run-chip mono">{dataset.datasetId}</span>}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={runPipeline} disabled={mutation !== null}>
              <RefreshCw size={14} className={classNames(mutation === 'pipeline' && 'spin')} /> {mutation === 'pipeline' ? 'Running pipeline…' : 'Re-run pipeline'}
            </button>
            <a className="btn btn-primary" href={api.exportJsonUrl} download>
              <Download size={14} /> Export dataset JSON
            </a>
          </>
        }
      />

      <div className="data-top-grid">
        <Panel
          title="Generate synthetic dataset"
          subtitle="Deterministic generator — the same seed and parameters always reproduce the same records, labels and scores"
          actions={<span className="panel-tag">synthgen-2.1</span>}
        >
          <form onSubmit={submit} className="gen-form">
            <div className="preset-row">
              <span className="preset-label">Scale preset</span>
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={classNames('chip-btn', accountCount === p.accountCount && clusterCount === p.clusterCount && merchantCount === p.merchantCount && 'active')}
                  onClick={() => applyPreset(p)}
                  disabled={generating}
                >
                  {p.label}
                  <span className="chip-btn-meta">
                    {p.accountCount} / {p.clusterCount}
                  </span>
                </button>
              ))}
            </div>

            <div className="form-grid">
              <Field label="Random seed" hint={`1–999,999 · current dataset uses seed ${cfg?.seed ?? dataset.seed}`} error={errors.seed}>
                <div className="input-with-btn">
                  <input className="input mono" type="number" min={1} max={999999} value={seed} onChange={(e) => setSeed(e.target.value)} disabled={generating} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={randomizeSeed} disabled={generating} title="Pick a random seed">
                    <Shuffle size={13} />
                  </button>
                </div>
              </Field>
              <Field label="Merchant hubs" hint="Legitimate high-volume merchants (3–8)" error={errors.merchantCount}>
                <input className="input mono" type="number" min={3} max={8} value={merchantCount} onChange={(e) => setMerchantCount(Number(e.target.value))} disabled={generating} />
              </Field>
              <Field label={`Bank accounts · ${accountCount}`} hint="Institution, customer, merchant and mule accounts (100–500)" error={errors.accountCount}>
                <div className="range-row">
                  <input type="range" min={100} max={500} step={10} value={accountCount} onChange={(e) => setAccountCount(Number(e.target.value))} disabled={generating} aria-label="Account count" />
                  <input className="input input-narrow mono" type="number" min={100} max={500} value={accountCount} onChange={(e) => setAccountCount(Number(e.target.value))} disabled={generating} aria-label="Account count numeric" />
                </div>
              </Field>
              <Field label={`Planted clusters · ${clusterCount}`} hint="Funnel, layering, circular and smurfing typologies (3–12)" error={errors.clusterCount}>
                <div className="range-row">
                  <input type="range" min={3} max={12} step={1} value={clusterCount} onChange={(e) => setClusterCount(Number(e.target.value))} disabled={generating} aria-label="Planted cluster count" />
                  <input className="input input-narrow mono" type="number" min={3} max={12} value={clusterCount} onChange={(e) => setClusterCount(Number(e.target.value))} disabled={generating} aria-label="Planted cluster count numeric" />
                </div>
              </Field>
            </div>

            {generalError && (
              <div className="modal-error" role="alert">
                <AlertTriangle size={15} />
                <span>{generalError}</span>
              </div>
            )}
            {lastResult && !generating && !generalError && (
              <div className="gen-result">
                <CheckCircle2 size={15} />
                <div>
                  <strong>Dataset generated and analysed.</strong> {num(lastResult.accounts)} accounts · {num(lastResult.transactions)} transactions · {lastResult.clusters} detected clusters · {lastResult.flaggedAccounts} flagged accounts · precision {pct(lastResult.precision)} · recall {pct(lastResult.recall)} · completed in {Math.round(lastResult.durationMs)} ms.
                </div>
              </div>
            )}

            <div className="gen-form-foot">
              <div className="modal-callout">
                <Info size={14} />
                <span>
                  Generating replaces the active dataset, recomputes graph analytics, detection clusters, risk scores and evaluation, and clears derived caches. Detection settings are preserved. The planted ground truth is regenerated with the data and is never used by scoring.
                </span>
              </div>
              <button type="submit" className="btn btn-primary gen-submit" disabled={generating}>
                {generating ? <RefreshCw size={14} className="spin" /> : <Database size={14} />}
                {generating ? 'Generating & analysing…' : 'Generate & analyse dataset'}
              </button>
            </div>
          </form>
        </Panel>

        <div className="data-side-stack">
          <Panel
            title="Active dataset"
            subtitle="Current workspace snapshot and pipeline run"
            actions={
              <button type="button" className="icon-btn" onClick={copyId} title="Copy dataset ID" aria-label="Copy dataset ID">
                <Copy size={14} />
              </button>
            }
          >
            <dl className="detail-grid detail-grid-compact">
              <div>
                <dt>Dataset ID</dt>
                <dd className="mono">{dataset.datasetId}</dd>
              </div>
              <div>
                <dt>Random seed</dt>
                <dd className="mono">{dataset.seed}</dd>
              </div>
              <div>
                <dt>Generated (UTC)</dt>
                <dd className="mono">{formatDateTime(dataset.generatedAt)}</dd>
              </div>
              <div>
                <dt>Window</dt>
                <dd>
                  {formatDate(dataset.window.start)} – {formatDate(dataset.window.end)}
                </dd>
              </div>
              <div>
                <dt>Accounts · transactions</dt>
                <dd className="mono">
                  {num(dataset.accountCount)} · {num(dataset.transactionCount)}
                </dd>
              </div>
              <div>
                <dt>Institutions</dt>
                <dd className="mono">{dataset.bankCount}</dd>
              </div>
              <div>
                <dt>Latest run</dt>
                <dd className="mono">{dataset.runId}</dd>
              </div>
              <div>
                <dt>Completed (UTC)</dt>
                <dd className="mono">{formatDateTimeShort(dataset.runAt)}</dd>
              </div>
              <div>
                <dt>Generator · model</dt>
                <dd className="mono">
                  {dataset.generatorVersion} · {dataset.modelVersion}
                </dd>
              </div>
              <div>
                <dt>Total pipeline time</dt>
                <dd className="mono">{dataset.totalDurationMs.toFixed(1)} ms</dd>
              </div>
            </dl>
            <div className="dataset-threshold-row">
              <span className="micro-label">Active thresholds</span>
              <div className="threshold-pills">
                <span className="threshold-pill">Medium <strong className="mono">≥{dataset.thresholds.medium}</strong></span>
                <span className="threshold-pill threshold-pill-flag">Flag <strong className="mono">≥{dataset.thresholds.flag}</strong></span>
                <span className="threshold-pill threshold-pill-high">High <strong className="mono">≥{dataset.thresholds.high}</strong></span>
              </div>
            </div>
          </Panel>

          <Panel title="Exports" subtitle="Download the active ledger or the complete analysis snapshot">
            <div className="export-list">
              <div className="export-card">
                <span className="export-icon export-icon-csv">
                  <FileSpreadsheet size={17} />
                </span>
                <div className="export-text">
                  <div className="export-title">Transaction ledger · CSV</div>
                  <div className="export-desc">
                    {num(dataset.transactionCount)} rows with sender/receiver accounts and banks, amount, timestamp, channel, both risk scores and detection status. Ground-truth labels excluded.
                  </div>
                </div>
                <a className="btn btn-secondary btn-sm" href={api.exportCsvUrl} download>
                  <Download size={13} /> CSV
                </a>
              </div>
              <div className="export-card">
                <span className="export-icon export-icon-json">
                  <FileJson size={17} />
                </span>
                <div className="export-text">
                  <div className="export-title">Full dataset &amp; analysis · JSON</div>
                  <div className="export-desc">
                    Dataset metadata, accounts, transactions, generator ground truth, account risk scores with reasons, detected clusters and evaluation summary.
                  </div>
                </div>
                <a className="btn btn-secondary btn-sm" href={api.exportJsonUrl} download>
                  <Download size={13} /> JSON
                </a>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <div className="data-two-col">
        <Panel
          title="Generator ground-truth composition"
          subtitle="Planted typologies seeded before detection — shown here as dataset metadata only"
          actions={
            perf ? (
              <span className="panel-tag">
                {perf.dataset.plantedClusterCount} planted clusters · {perf.dataset.plantedAccountCount} planted accounts
              </span>
            ) : undefined
          }
        >
          {perfError && !perf ? (
            <div className="muted-note">{perfError}</div>
          ) : !perf ? (
            <SkeletonRows rows={4} cols={4} />
          ) : (
            <>
              <div className="gt-account-mix">
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Customer accounts</span>
                  <span className="gt-mix-value mono">{num(accountMix.customer ?? 0)}</span>
                </div>
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Business accounts</span>
                  <span className="gt-mix-value mono">{num(accountMix.business ?? 0)}</span>
                </div>
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Merchant hubs</span>
                  <span className="gt-mix-value mono">{num(accountMix.merchant ?? 0)}</span>
                </div>
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Planted suspicious</span>
                  <span className="gt-mix-value mono gt-mix-planted">{num(perf.dataset.plantedAccountCount)}</span>
                </div>
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Legitimate incl. hard negatives</span>
                  <span className="gt-mix-value mono">{num(perf.evaluation.counts.actualLegitimate)}</span>
                </div>
                <div className="gt-mix-item">
                  <span className="gt-mix-label">Legitimate accounts flagged by engine</span>
                  <span className="gt-mix-value mono">{num(perf.evaluation.counts.fp)}</span>
                </div>
              </div>
              <div className="gt-pattern-grid">
                {perf.evaluation.byPattern.map((p) => (
                  <div className="gt-pattern-card" key={p.patternType}>
                    <div className="gt-pattern-head">
                      <span className={classNames('pattern-dot', PATTERN_TONE[p.patternType] || 'tone-slate')} />
                      <span className="gt-pattern-name">{p.label}</span>
                      <span className="mono gt-pattern-count">
                        {p.plantedAccounts} acct{p.plantedAccounts === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="gt-pattern-desc">{perf.patternMeta[p.patternType]?.description}</div>
                    <div className="gt-pattern-foot">
                      <span>
                        <strong className="mono">{p.plantedClusters}</strong> cluster{p.plantedClusters === 1 ? '' : 's'} planted · <strong className="mono">{p.fullyDetectedClusters}</strong> fully recovered
                      </span>
                      <span className="mono">Planted {p.plantedAccounts} / Flagged {p.flaggedAccounts}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="panel-footnote">
                Ground truth is written by the generator before the detection engine runs. It includes deliberate legitimate hard negatives — high-volume businesses whose settlement behaviour can resemble rapid pass-through — to stress-test false positives. Operational views never expose PLT labels.
              </div>
            </>
          )}
        </Panel>

        <Panel
          title="Pipeline log"
          subtitle={`Latest run ${dataset.runId} · ${dataset.totalDurationMs.toFixed(1)} ms total`}
          flush
        >
          <div className="pipeline-log">
            {(overview.pipeline || []).map((step, i) => (
              <div className="pipeline-log-row" key={step.key}>
                <div className="pipeline-log-index mono">{String(i + 1).padStart(2, '0')}</div>
                <div className="pipeline-log-main">
                  <div className="pipeline-log-top">
                    <span className="pipeline-log-label">{step.label}</span>
                    <span className={classNames('pipeline-log-status', step.status === 'complete' ? 'is-complete' : 'is-cached')}>
                      {step.status === 'complete' ? 'Completed' : 'Cached'}
                    </span>
                    <span className="pipeline-log-ms mono">{step.durationMs.toFixed(1)} ms</span>
                  </div>
                  <div className="pipeline-log-detail">{step.detail}</div>
                  <div className="pipeline-log-bar">
                    <span style={{ width: `${Math.max(2, (step.durationMs / maxPipelineMs) * 100)}%` }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="pipeline-log-foot">
            <span>
              <Clock3 size={13} /> Executed {formatDateTime(dataset.runAt)} UTC
            </span>
            <span className="mono">
              {dataset.generatorVersion} → {dataset.modelVersion}
            </span>
          </div>
        </Panel>
      </div>

      <Panel
        title="Bank participation"
        subtitle="Synthetic institutions, account counts, flagged presence and value settled in the active window"
        actions={<span className="panel-tag">{overview.banks.length} fictional institutions</span>}
        flush
      >
        <div className="table-scroll">
          <table className="data-table bank-table">
            <thead>
              <tr>
                <th>Institution</th>
                <th>Code</th>
                <th className="num">Accounts</th>
                <th className="num">Flagged accounts</th>
                <th className="num">Flag rate</th>
                <th className="num">Transactions</th>
                <th className="num">Value sent</th>
                <th className="num">Value received</th>
                <th className="num">Total value</th>
                <th style={{ width: 140 }}>Share of value</th>
              </tr>
            </thead>
            <tbody>
              {overview.banks.map((b) => (
                <tr key={b.code}>
                  <td>
                    <div className="bank-cell">
                      <span className="bank-swatch bank-swatch-lg" style={{ background: BANK_COLORS[b.code] || '#8d7a94' }} />
                      <div>
                        <div className="cell-main">{b.name}</div>
                        <div className="cell-sub">{b.short}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="mono">{b.code}</span>
                  </td>
                  <td className="num mono">{b.accountCount}</td>
                  <td className="num mono">{b.flaggedAccounts}</td>
                  <td className="num mono">{pct(b.flaggedAccounts / Math.max(1, b.accountCount), 1)}</td>
                  <td className="num mono">{num(b.txCount)}</td>
                  <td className="num mono">{moneyCompact(b.sentValue)}</td>
                  <td className="num mono">{moneyCompact(b.receivedValue)}</td>
                  <td className="num mono strong-num">{money(b.totalValue)}</td>
                  <td>
                    <div className="share-cell">
                      <div className="inline-bar">
                        <span className="inline-bar-fill inline-bar-blue" style={{ width: `${Math.max(2, b.share * 100 * 3)}%` }} />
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
          Flagged accounts {overview.kpis.suspiciousAccounts} of {dataset.accountCount} ({pct(flaggedRate, 1)}). Transaction value is counted once per participating institution, so shares overlap on cross-bank transfers. Settings version: {settingsPayload?.model.version || dataset.modelVersion}.
        </div>
      </Panel>
    </div>
  );
}
