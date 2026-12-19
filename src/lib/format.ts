import type { RiskBand } from '../types';

export const BAND_LABEL: Record<RiskBand, string> = {
  high: 'High risk',
  medium: 'Medium risk',
  low: 'Low risk',
};

export const BAND_SHORT: Record<RiskBand, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function num(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(n));
}

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function money(n: number, digits = 0): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

/** Indian compact scale: crore (10^7), lakh (10^5), thousand (10^3). */
export function moneyCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 10_000_000) return `₹${(n / 10_000_000).toFixed(2)}Cr`;
  if (abs >= 100_000) return `₹${(n / 100_000).toFixed(2)}L`;
  if (abs >= 10_000) return `₹${(n / 1_000).toFixed(1)}K`;
  return inr.format(n);
}

export function moneyCompactShort(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 10_000_000) return `₹${(n / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `₹${(n / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `₹${(n / 1_000).toFixed(1)}K`;
  return `₹${Math.round(n)}`;
}

export function pct(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

const dtf = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

const dtfShort = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

const dateOnly = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateShort = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

export function formatDateTime(iso: string): string {
  return dtf.format(new Date(iso)).replace(',', '');
}

export function formatDateTimeShort(iso: string): string {
  return dtfShort.format(new Date(iso)).replace(',', '');
}

export function formatDate(iso: string): string {
  return dateOnly.format(new Date(iso));
}

export function formatDateShort(iso: string): string {
  return dateShort.format(new Date(iso));
}

export function formatRelative(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diff)) return '—';
  if (diff < 0) return 'scheduled';
  const s = Math.floor(diff / 1000);
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export function durationShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 48) return m ? `${h}h ${m}m` : `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function shortId(id: string): string {
  return id.replace(/^ACC-/, '');
}

export function titleCase(s: string): string {
  return s.replace(/(^|\s|_)([a-z])/g, (m) => m.toUpperCase());
}

export function humanPattern(code: string | null | undefined): string {
  if (!code) return '—';
  const map: Record<string, string> = {
    RAPID_PASSTHROUGH: 'Rapid pass-through',
    FUNNEL_CONVERGENCE: 'Funnel convergence',
    RAPID_DISTRIBUTION: 'Rapid distribution',
    MULTI_HOP_LAYERING: 'Multi-hop layering',
    CIRCULAR_FLOW: 'Circular flow',
    STRUCTURING_BAND: 'Structuring-band inflows',
    CLUSTER_LINK: 'Suspicious network linkage',
    MEMBER_SEVERITY: 'Member risk severity',
    NETWORK_SIZE: 'Coordinated account count',
    PATTERN_DIVERSITY: 'Pattern diversity',
    INTERNAL_DENSITY: 'Internal flow density',
    CROSS_BANK_FOOTPRINT: 'Cross-bank footprint',
  };
  return map[code] || titleCase(code.toLowerCase().replace(/_/g, ' '));
}

export function bandLabel(band: RiskBand): string {
  return BAND_LABEL[band] || band;
}

export function classNames(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export const BANK_COLORS: Record<string, string> = {
  MRD: '#8b5cf6',
  NBR: '#2aa59a',
  CAS: '#d8922b',
  ATL: '#d45a8c',
  SOV: '#c46a3e',
  HRB: '#5a9e5f',
};
