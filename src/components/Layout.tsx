import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  Database,
  Gauge,
  Info,
  LayoutDashboard,
  Layers,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share2,
  X,
} from 'lucide-react';
import { useAppData, type Toast } from '../state/AppData';
import { useRouter } from '../lib/router';
import { ApiError, api } from '../lib/api';
import type { SearchResults } from '../types';
import { classNames, formatDateShort, formatDateTimeShort, money, pct } from '../lib/format';
import { BankCode, Field, LiveDot, RiskBadge } from './UI';

const NAV_GROUPS = [
  {
    label: 'Workspace',
    items: [
      { label: 'Overview', path: '/', icon: LayoutDashboard },
      { label: 'Transaction Explorer', path: '/transactions', icon: ArrowLeftRight },
      { label: 'Network Analysis', path: '/network', icon: Share2 },
    ],
  },
  {
    label: 'Investigation',
    items: [
      { label: 'Suspicious Clusters', path: '/clusters', icon: Layers },
      { label: 'Risk Assessment', path: '/risk', icon: Gauge },
      { label: 'Detection Performance', path: '/performance', icon: BarChart3 },
    ],
  },
  {
    label: 'System',
    items: [
      { label: 'Data Management', path: '/data', icon: Database },
      { label: 'Settings', path: '/settings', icon: Settings },
    ],
  },
];

const PAGE_LABELS: Record<string, { section: string; title: string }> = {
  '/': { section: 'Workspace', title: 'Overview' },
  '/transactions': { section: 'Workspace', title: 'Transaction Explorer' },
  '/network': { section: 'Workspace', title: 'Network Analysis' },
  '/clusters': { section: 'Investigation', title: 'Suspicious Clusters' },
  '/risk': { section: 'Investigation', title: 'Risk Assessment' },
  '/performance': { section: 'Investigation', title: 'Detection Performance' },
  '/data': { section: 'System', title: 'Data Management' },
  '/settings': { section: 'System', title: 'Settings' },
};

function BrandMark() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="28" height="28" rx="5" fill="#2b1839" stroke="#5a3a72" />
      <path d="M7.5 20.5V10.2l7.5 6.4 7.5-6.4v10.3" stroke="#c9a8ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="7.5" cy="10.2" r="2.1" fill="#1c1028" stroke="#e0ccff" strokeWidth="1.5" />
      <circle cx="22.5" cy="10.2" r="2.1" fill="#1c1028" stroke="#e0ccff" strokeWidth="1.5" />
      <circle cx="15" cy="16.6" r="2.1" fill="#1c1028" stroke="#e0ccff" strokeWidth="1.5" />
    </svg>
  );
}

function Sidebar({ mobileOpen, onClose }: { mobileOpen: boolean; onClose: () => void }) {
  const { path, navigate } = useRouter();
  const { overview, mutation } = useAppData();
  return (
    <>
      {mobileOpen && <div className="sidebar-scrim" onClick={onClose} />}
      <aside className={classNames('sidebar', mobileOpen && 'sidebar-open')}>
        <div className="sidebar-brand">
          <button
            type="button"
            className="brand-btn"
            onClick={() => {
              navigate('/');
              onClose();
            }}
          >
            <BrandMark />
            <span className="brand-text">
              <span className="brand-name">MuleNet</span>
              <span className="brand-tag">Financial Intelligence</span>
            </span>
          </button>
          <button type="button" className="sidebar-close icon-btn-dark" onClick={onClose} aria-label="Close navigation">
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = path === item.path;
                const badge = item.path === '/clusters' && overview ? overview.kpis.clusters : null;
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={classNames('nav-item', active && 'active')}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      navigate(item.path);
                      onClose();
                    }}
                  >
                    <Icon size={16} strokeWidth={1.8} className="nav-icon" />
                    <span className="nav-label">{item.label}</span>
                    {badge !== null && <span className="nav-badge mono">{badge}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-status">
            <div className="sidebar-status-line">
              <LiveDot tone={mutation ? 'amber' : 'green'} />
              <span>{mutation === 'pipeline' ? 'Pipeline running…' : mutation === 'generate' ? 'Generating dataset…' : 'Detection engine online'}</span>
            </div>
            <div className="sidebar-status-meta mono">{overview?.dataset.runId || '—'}</div>
            <div className="sidebar-status-meta">
              Window {overview?.dataset.window.label || '—'} · Synthetic
            </div>
          </div>
          <div className="sidebar-version">
            <ShieldLine />
            <span>Synthetic data only · no real customer records</span>
          </div>
        </div>
      </aside>
    </>
  );
}

function ShieldLine() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M6 1.2 10 2.8v3.1c0 2.4-1.6 4.1-4 4.9-2.4-.8-4-2.5-4-4.9V2.8L6 1.2Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="m4.2 6 1.3 1.3 2.3-2.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function GlobalSearch() {
  const { navigate } = useRouter();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if (e.key === 'Escape') {
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, []);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults(null);
      setError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.search(query, ctrl.signal);
        setResults(res);
        setLoading(false);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Search failed');
        setLoading(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  const go = (to: string) => {
    setOpen(false);
    setQ('');
    setResults(null);
    inputRef.current?.blur();
    navigate(to);
  };

  const total = results ? results.accounts.length + results.clusters.length + results.transactions.length : 0;
  const hasQuery = q.trim().length >= 2;

  return (
    <div className="global-search" ref={wrapRef}>
      <Search size={15} className="global-search-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search accounts, clusters, transactions…"
        aria-label="Global search"
        spellCheck={false}
        autoComplete="off"
      />
      {q ? (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear search"
          onClick={() => {
            setQ('');
            setResults(null);
            inputRef.current?.focus();
          }}
        >
          <X size={13} />
        </button>
      ) : (
        <kbd className="search-kbd">⌘K</kbd>
      )}
      {open && hasQuery && (
        <div className="search-dropdown" role="listbox">
          {loading && !results && <div className="search-state">Searching ledger…</div>}
          {error && <div className="search-state search-state-error">{error}</div>}
          {results && !loading && total === 0 && <div className="search-state">No accounts, clusters or transactions match “{q.trim()}”.</div>}
          {results && total > 0 && (
            <>
              {results.accounts.length > 0 && (
                <div className="search-section">
                  <div className="search-section-label">Accounts</div>
                  {results.accounts.map((a) => (
                    <button key={a.id} type="button" className="search-row" onClick={() => go(`/network?account=${a.id}`)}>
                      <span className={classNames('search-risk-dot', `dot-${a.riskBand}`)} />
                      <span className="mono search-row-id">{a.id}</span>
                      <span className="search-row-main">{a.holderName}</span>
                      <span className="search-row-meta">
                        <BankCode code={a.bankCode} />
                      </span>
                      <span className="mono search-row-score">{a.riskScore}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.clusters.length > 0 && (
                <div className="search-section">
                  <div className="search-section-label">Detected clusters</div>
                  {results.clusters.map((c) => (
                    <button key={c.id} type="button" className="search-row" onClick={() => go(`/clusters?cluster=${c.id}`)}>
                      <span className={classNames('search-risk-dot', `dot-${c.band}`)} />
                      <span className="mono search-row-id">{c.id}</span>
                      <span className="search-row-main">{c.classification.label}</span>
                      <span className="search-row-meta">{c.flaggedAccountCount} accounts</span>
                      <span className="mono search-row-score">{c.networkScore}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.transactions.length > 0 && (
                <div className="search-section">
                  <div className="search-section-label">Transactions</div>
                  {results.transactions.map((t) => (
                    <button key={t.id} type="button" className="search-row" onClick={() => go(`/transactions?q=${t.id}`)}>
                      <span className={classNames('search-risk-dot', t.detectionStatus === 'flagged' ? 'dot-high' : 'dot-low')} />
                      <span className="mono search-row-id">{t.id}</span>
                      <span className="search-row-main">
                        {t.senderId} → {t.receiverId}
                      </span>
                      <span className="search-row-meta mono">{money(t.amount)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="search-foot">
                <span>
                  <kbd>↵</kbd> open result
                </span>
                <span>
                  <kbd>esc</kbd> dismiss
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { path } = useRouter();
  const { overview, mutation, runPipeline, openGenerate } = useAppData();
  const crumb = PAGE_LABELS[path] || { section: 'Workspace', title: 'MuleNet' };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="icon-btn topbar-menu" onClick={onMenu} aria-label="Open navigation">
          <Menu size={18} />
        </button>
        <div className="breadcrumb">
          <span className="crumb-section">{crumb.section}</span>
          <span className="crumb-sep">/</span>
          <span className="crumb-current">{crumb.title}</span>
        </div>
      </div>

      <div className="topbar-right">
        {overview && (
          <div className="dataset-chip" title={`Active dataset · seed ${overview.dataset.seed} · generated ${formatDateTimeShort(overview.dataset.generatedAt)} UTC`}>
            <Database size={13} />
            <span className="mono dataset-chip-id">{overview.dataset.datasetId}</span>
            <span className="dataset-chip-sep" />
            <span className="dataset-chip-meta">
              {overview.dataset.accountCount} accounts · {overview.dataset.transactionCount.toLocaleString('en-US')} tx
            </span>
          </div>
        )}
        <GlobalSearch />
        <button
          type="button"
          className="btn btn-secondary btn-topbar"
          onClick={runPipeline}
          disabled={mutation !== null}
          title="Re-run graph construction, detection, risk scoring and evaluation on the current dataset"
          aria-label={mutation === 'pipeline' ? 'Running pipeline' : 'Re-run pipeline'}
        >
          <RefreshCw size={14} className={classNames(mutation === 'pipeline' && 'spin')} />
          <span className="btn-label-wide">{mutation === 'pipeline' ? 'Running…' : 'Re-run pipeline'}</span>
        </button>
        <button type="button" className="btn btn-primary btn-topbar" onClick={openGenerate} disabled={mutation === 'generate'} title="Generate a new synthetic dataset" aria-label="Generate dataset">
          <Plus size={15} />
          <span className="btn-label-wide">Generate dataset</span>
        </button>
        <div className="profile" title="Signed in as AML analyst (demo workspace)">
          <div className="profile-avatar">AM</div>
          <div className="profile-text">
            <span className="profile-name">Alex Morgan</span>
            <span className="profile-role">AML Analyst · Demo</span>
          </div>
        </div>
      </div>
    </header>
  );
}

const PRESETS = [
  { label: 'Standard', accountCount: 240, clusterCount: 8, merchantCount: 5 },
  { label: 'Extended', accountCount: 360, clusterCount: 10, merchantCount: 6 },
  { label: 'Stress test', accountCount: 500, clusterCount: 12, merchantCount: 8 },
];

function GenerateModal() {
  const { generateOpen, closeGenerate, generateDataset, mutation, overview } = useAppData();
  const busy = mutation === 'generate';
  const [seed, setSeed] = useState('42018');
  const [accountCount, setAccountCount] = useState(240);
  const [clusterCount, setClusterCount] = useState(8);
  const [merchantCount, setMerchantCount] = useState(5);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [result, setResult] = useState<{ accounts: number; transactions: number; clusters: number; precision: string; recall: string } | null>(null);

  useEffect(() => {
    if (generateOpen) {
      const cfg = overview?.dataset.config;
      setSeed(String((cfg?.seed ?? 42017) + 1));
      setAccountCount(cfg?.accountCount ?? 240);
      setClusterCount(cfg?.clusterCount ?? 8);
      setMerchantCount(cfg?.merchantCount ?? 5);
      setErrors({});
      setGeneralError(null);
      setResult(null);
    }
  }, [generateOpen, overview?.dataset.config]);

  useEffect(() => {
    if (!generateOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) closeGenerate();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [generateOpen, busy, closeGenerate]);

  if (!generateOpen) return null;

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
      return;
    }
    setErrors({});
    setGeneralError(null);
    try {
      const res = await generateDataset({ seed: seedNum, accountCount, clusterCount, merchantCount });
      // The provider closes the modal on success; store result briefly in case it stays mounted.
      setResult({ accounts: res.summary.accounts, transactions: res.summary.transactions, clusters: res.summary.clusters, precision: pct(res.summary.precision), recall: pct(res.summary.recall) });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fieldErrors && Object.keys(err.fieldErrors).length) {
          const mapped: Record<string, string> = {};
          for (const [k, v] of Object.entries(err.fieldErrors)) {
            mapped[k === '_form' ? 'accountCount' : k] = v;
          }
          setErrors(mapped);
        }
        setGeneralError(err.message);
      } else {
        setGeneralError(err instanceof Error ? err.message : 'Dataset generation failed');
      }
    }
  };

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    setAccountCount(preset.accountCount);
    setClusterCount(preset.clusterCount);
    setMerchantCount(preset.merchantCount);
    setErrors({});
  };

  return createPortal(
    <div className="modal-layer" role="presentation">
      <div className="modal-backdrop" onClick={() => !busy && closeGenerate()} />
      <div className="modal generate-modal" role="dialog" aria-modal="true" aria-label="Generate synthetic dataset">
        <div className="modal-head">
          <div>
            <div className="modal-eyebrow">Synthetic data generator</div>
            <h2 className="modal-title">Generate a new banking dataset</h2>
          </div>
          <button type="button" className="icon-btn" onClick={closeGenerate} disabled={busy} aria-label="Close dialog">
            <X size={17} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="modal-body">
            <p className="modal-desc">
              Creates fictional accounts, cross-bank transactions, legitimate merchant hubs and labelled suspicious typologies, then runs the full graph, detection and evaluation pipeline. The same seed and parameters reproduce the same dataset.
            </p>
            <div className="preset-row">
              <span className="preset-label">Scale preset</span>
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={classNames('chip-btn', accountCount === p.accountCount && clusterCount === p.clusterCount && merchantCount === p.merchantCount && 'active')}
                  onClick={() => applyPreset(p)}
                  disabled={busy}
                >
                  {p.label}
                  <span className="chip-btn-meta">
                    {p.accountCount} / {p.clusterCount}
                  </span>
                </button>
              ))}
            </div>
            <div className="form-grid">
              <Field label="Random seed" hint="1–999,999 · controls every generated record" error={errors.seed}>
                <input className="input mono" type="number" min={1} max={999999} value={seed} onChange={(e) => setSeed(e.target.value)} disabled={busy} />
              </Field>
              <Field label="Merchant hubs" hint="Legitimate high-volume merchants (3–8)" error={errors.merchantCount}>
                <input className="input mono" type="number" min={3} max={8} value={merchantCount} onChange={(e) => setMerchantCount(Number(e.target.value))} disabled={busy} />
              </Field>
              <Field label={`Bank accounts · ${accountCount}`} hint="Institution, customer, merchant and mule accounts (100–500)" error={errors.accountCount}>
                <div className="range-row">
                  <input type="range" min={100} max={500} step={10} value={accountCount} onChange={(e) => setAccountCount(Number(e.target.value))} disabled={busy} />
                  <input className="input input-narrow mono" type="number" min={100} max={500} value={accountCount} onChange={(e) => setAccountCount(Number(e.target.value))} disabled={busy} />
                </div>
              </Field>
              <Field label={`Planted clusters · ${clusterCount}`} hint="Funnel, layering, circular and smurfing typologies (3–12)" error={errors.clusterCount}>
                <div className="range-row">
                  <input type="range" min={3} max={12} step={1} value={clusterCount} onChange={(e) => setClusterCount(Number(e.target.value))} disabled={busy} />
                  <input className="input input-narrow mono" type="number" min={3} max={12} value={clusterCount} onChange={(e) => setClusterCount(Number(e.target.value))} disabled={busy} />
                </div>
              </Field>
            </div>
            {generalError && (
              <div className="modal-error" role="alert">
                <AlertTriangle size={15} />
                <span>{generalError}</span>
              </div>
            )}
            {result && (
              <div className="modal-result">
                Generated {result.accounts} accounts and {result.transactions.toLocaleString('en-US')} transactions · {result.clusters} clusters · precision {result.precision} / recall {result.recall}.
              </div>
            )}
            <div className="modal-callout">
              <Info size={14} />
              <span>
                Regenerating replaces the active dataset and clears in-memory selections. Settings are preserved; the pipeline completes in well under a second at default scale.
              </span>
            </div>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={closeGenerate} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <RefreshCw size={14} className="spin" /> : <Database size={14} />}
              {busy ? 'Generating & analysing…' : 'Generate & analyse'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertTriangle : Info;
  return (
    <div className={classNames('toast', `toast-${toast.kind}`)} role={toast.kind === 'error' ? 'alert' : 'status'}>
      <Icon size={17} className="toast-icon" />
      <div className="toast-text">
        <div className="toast-title">{toast.title}</div>
        {toast.message && <div className="toast-message">{toast.message}</div>}
      </div>
      <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
        <X size={14} />
      </button>
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useAppData();
  if (!toasts.length) return null;
  return (
    <div className="toast-viewport" aria-live="polite">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} onDismiss={dismissToast} />
      ))}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { path } = useRouter();
  useEffect(() => {
    setMobileOpen(false);
  }, [path]);
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const mainClass = useMemo(() => classNames('app-content', path === '/network' && 'app-content-graph'), [path]);

  return (
    <div className="app-shell">
      <Sidebar mobileOpen={mobileOpen} onClose={closeMobile} />
      <div className="app-main">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main className={mainClass}>{children}</main>
      </div>
      <GenerateModal />
      <Toasts />
    </div>
  );
}
