import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, RefreshCw, X } from 'lucide-react';
import type { RiskBand } from '../types';
import { BAND_LABEL, BANK_COLORS, classNames, money } from '../lib/format';

// ── Badges ──────────────────────────────────────────────────────────────────

export function RiskBadge({ band, dot = true, className }: { band: RiskBand; dot?: boolean; className?: string }) {
  return (
    <span className={classNames('badge', `badge-risk-${band}`, className)}>
      {dot && <span className="badge-dot" aria-hidden="true" />}
      {BAND_LABEL[band]}
    </span>
  );
}

export function FlagBadge({ flagged, label }: { flagged: boolean; label?: string }) {
  return (
    <span className={classNames('badge', flagged ? 'badge-flagged' : 'badge-clear')}>
      <span className="badge-dot" aria-hidden="true" />
      {label ?? (flagged ? 'Flagged' : 'Clear')}
    </span>
  );
}

export function BankTag({ code, name, short = false }: { code: string; name?: string; short?: boolean }) {
  const color = BANK_COLORS[code] || '#9a879f';
  return (
    <span className="bank-tag" title={name ? `${name} (${code})` : code}>
      <span className="bank-swatch" style={{ background: color }} aria-hidden="true" />
      <span className="mono">{short ? code : name ? name.replace(/ (Bank|Financial|Credit Union|Commercial Bank|Retail Bank)$/, '') : code}</span>
      {!short && name && <span className="bank-code-inline">{code}</span>}
    </span>
  );
}

export function BankCode({ code, title }: { code: string; title?: string }) {
  const color = BANK_COLORS[code] || '#9a879f';
  return (
    <span className="bank-code" title={title}>
      <span className="bank-swatch" style={{ background: color }} aria-hidden="true" />
      <span className="mono">{code}</span>
    </span>
  );
}

export function AccountRef({ id, name, subtitle, onClick }: { id: string; name?: string; subtitle?: string; onClick?: () => void }) {
  const content = (
    <>
      <span className="mono account-ref-id">{id}</span>
      {name && <span className="account-ref-name">{name}</span>}
      {subtitle && <span className="account-ref-sub">{subtitle}</span>}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="account-ref account-ref-btn" onClick={onClick} title={`Inspect ${id}`}>
        {content}
      </button>
    );
  }
  return <span className="account-ref">{content}</span>;
}

// ── Page & layout primitives ────────────────────────────────────────────────

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {meta}
        </div>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
  flush,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
}) {
  return (
    <section className={classNames('panel', className)}>
      {(title || actions) && (
        <div className="panel-head">
          <div className="panel-head-text">
            {title && <h2 className="panel-title">{title}</h2>}
            {subtitle && <div className="panel-subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      <div className={classNames('panel-body', flush && 'panel-body-flush', bodyClassName)}>{children}</div>
    </section>
  );
}

export function InfoNote({ children, tone = 'neutral', icon }: { children: ReactNode; tone?: 'neutral' | 'warning' | 'info'; icon?: ReactNode }) {
  return (
    <div className={classNames('info-note', `info-note-${tone}`)}>
      {icon && <span className="info-note-icon">{icon}</span>}
      <div>{children}</div>
    </div>
  );
}

// ── Score visuals ───────────────────────────────────────────────────────────

export function ScoreValue({ score, band, suffix = true, className }: { score: number; band: RiskBand; suffix?: boolean; className?: string }) {
  return (
    <span className={classNames('score-value', `score-${band}`, className)}>
      <span className="score-number mono">{score}</span>
      {suffix && <span className="score-suffix mono">/100</span>}
    </span>
  );
}

export function ScoreBar({ score, band, thresholds, compact }: { score: number; band: RiskBand; thresholds?: { medium: number; high: number }; compact?: boolean }) {
  const med = thresholds?.medium;
  const high = thresholds?.high;
  return (
    <div className={classNames('score-bar', compact && 'score-bar-compact')} aria-hidden="true">
      <div className="score-bar-track">
        {med !== undefined && <span className="score-bar-zone" style={{ left: `${med}%`, width: `${(high ?? 65) - med}%`, background: 'rgba(184,110,10,0.10)' }} />}
        {high !== undefined && <span className="score-bar-zone" style={{ left: `${high}%`, right: 0, background: 'rgba(194,54,43,0.10)' }} />}
        <span className={classNames('score-bar-fill', `fill-${band}`)} style={{ width: `${Math.max(2, Math.min(100, score))}%` }} />
      </div>
    </div>
  );
}

export function MetricBar({ label, value, percent, tone = 'blue', caption }: { label: string; value: string; percent: number; tone?: 'blue' | 'green' | 'amber' | 'red'; caption?: string }) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="metric-bar">
      <div className="metric-bar-top">
        <span className="metric-bar-label">{label}</span>
        <span className="metric-bar-value mono">{value}</span>
      </div>
      <div className="metric-bar-track">
        <span className={classNames('metric-bar-fill', `tone-${tone}`)} style={{ width: `${clamped}%` }} />
        <span className="metric-bar-tick" style={{ left: '50%' }} />
      </div>
      {caption && <div className="metric-bar-caption">{caption}</div>}
    </div>
  );
}

// ── Form controls ───────────────────────────────────────────────────────────

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={classNames('field', error && 'field-error', className)}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-msg field-msg-error">{error}</span> : hint ? <span className="field-msg">{hint}</span> : null}
    </label>
  );
}

// ── Pagination ──────────────────────────────────────────────────────────────

export function Pagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50, 100],
  noun = 'transactions',
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  noun?: string;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  const pages: (number | '…')[] = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || Math.abs(i - page) <= 1) pages.push(i);
    else if (pages[pages.length - 1] !== '…') pages.push('…');
  }
  return (
    <div className="pagination">
      <div className="pagination-info">
        Showing <strong className="mono">{start.toLocaleString('en-US')}–{end.toLocaleString('en-US')}</strong> of <strong className="mono">{total.toLocaleString('en-US')}</strong> {noun}
      </div>
      <div className="pagination-controls">
        {onPageSizeChange && (
          <label className="page-size">
            <span>Rows</span>
            <select value={pageSize} onChange={(e) => onPageSizeChange(Number(e.target.value))} aria-label="Rows per page">
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="page-buttons">
          <button type="button" className="icon-btn" onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label="Previous page">
            <ChevronLeft size={15} />
          </button>
          {pages.map((p, i) =>
            p === '…' ? (
              <span key={`gap-${i}`} className="page-gap">
                …
              </span>
            ) : (
              <button key={p} type="button" className={classNames('page-num', p === page && 'active')} onClick={() => onPageChange(p)} aria-current={p === page ? 'page' : undefined}>
                {p}
              </button>
            ),
          )}
          <button type="button" className="icon-btn" onClick={() => onPageChange(page + 1)} disabled={page >= totalPages} aria-label="Next page">
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── States ──────────────────────────────────────────────────────────────────

export function LoadingBlock({ label = 'Loading…', compact }: { label?: string; compact?: boolean }) {
  return (
    <div className={classNames('state-block', compact && 'state-block-compact')} role="status" aria-live="polite">
      <RefreshCw size={16} className="spin" />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonRows({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="skeleton-table" aria-hidden="true">
      {Array.from({ length: rows }).map((_, r) => (
        <div className="skeleton-row" key={r}>
          {Array.from({ length: cols }).map((__, c) => (
            <span key={c} className="skeleton-cell" style={{ width: `${45 + ((r * 13 + c * 17) % 45)}%` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry, title = 'Unable to load this view' }: { message: string; onRetry?: () => void; title?: string }) {
  return (
    <div className="state-block state-error" role="alert">
      <AlertTriangle size={18} />
      <div className="state-error-text">
        <strong>{title}</strong>
        <span>{message}</span>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <RefreshCw size={13} /> Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message, action, icon }: { title: string; message?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="state-empty">
      <div className="state-empty-icon">{icon || <Inbox size={20} />}</div>
      <strong>{title}</strong>
      {message && <p>{message}</p>}
      {action}
    </div>
  );
}

// ── Drawer ──────────────────────────────────────────────────────────────────

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 460,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="drawer-layer" role="presentation">
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" style={{ width: `min(${width}px, 100vw)` }} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
        <div className="drawer-head">
          <div className="drawer-head-text">
            <div className="drawer-title">{title}</div>
            {subtitle && <div className="drawer-subtitle">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
            <X size={17} />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}

// ── Small presentational helpers ────────────────────────────────────────────

export function KeyValue({ label, children, mono, align }: { label: string; children: ReactNode; mono?: boolean; align?: 'right' }) {
  return (
    <div className={classNames('kv', align === 'right' && 'kv-right')}>
      <span className="kv-label">{label}</span>
      <span className={classNames('kv-value', mono && 'mono')}>{children}</span>
    </div>
  );
}

export function LiveDot({ tone = 'green' }: { tone?: 'green' | 'amber' | 'red' | 'blue' }) {
  return <span className={classNames('live-dot', `live-${tone}`)} aria-hidden="true" />;
}

export function AmountCell({ amount, muted }: { amount: number; muted?: boolean }) {
  return <span className={classNames('amount-cell mono', muted && 'amount-muted')}>{money(amount, 2)}</span>;
}

export function PageLoader() {
  return (
    <div className="page-loader">
      <LoadingBlock label="Loading workspace…" />
    </div>
  );
}
