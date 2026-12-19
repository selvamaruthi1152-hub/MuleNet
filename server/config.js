/**
 * Shared backend configuration. Detection logic reads all tunable values from
 * here so the API, evaluation and UI explain the exact same model.
 */

export const MODEL_VERSION = 'mnd-rules-1.4';
export const GENERATOR_VERSION = 'synthgen-2.1';
export const STATE_SCHEMA_VERSION = 3;

export const WINDOW = {
  start: '2026-11-01T00:00:00.000Z',
  end: '2026-11-30T23:59:59.000Z',
  label: '01–30 Nov 2026',
};

export const BANKS = [
  { code: 'MRD', name: 'Meridian Trust Bank', short: 'Meridian', color: '#8B5CF6' },
  { code: 'NBR', name: 'Northbridge Bank', short: 'Northbridge', color: '#2AA59A' },
  { code: 'CAS', name: 'Cascadia Credit Union', short: 'Cascadia', color: '#D8922B' },
  { code: 'ATL', name: 'Atlas Commercial Bank', short: 'Atlas', color: '#D45A8C' },
  { code: 'SOV', name: 'Sovereign Retail Bank', short: 'Sovereign', color: '#C46A3E' },
  { code: 'HRB', name: 'Harborline Financial', short: 'Harborline', color: '#5A9E5F' },
];

export const DEFAULT_DATA_CONFIG = {
  seed: 42017,
  accountCount: 240,
  clusterCount: 8,
  merchantCount: 5,
};

export const DEFAULT_SETTINGS = {
  // Temporal thresholds
  rapidWindowMinutes: 180,
  chainWindowHours: 24,
  cycleWindowHours: 48,
  // Behavioural thresholds
  passThroughRatio: 0.65,
  minRapidValue: 12000,
  structuringThreshold: 10000,
  structuringBandRatio: 0.9,
  // Risk band + detection thresholds (0-100)
  mediumThreshold: 35,
  flagThreshold: 50,
  highThreshold: 65,
};

export const DATA_LIMITS = {
  seed: { min: 1, max: 999999 },
  accountCount: { min: 100, max: 500 },
  clusterCount: { min: 3, max: 12 },
  merchantCount: { min: 3, max: 8 },
};

export const SETTING_LIMITS = {
  rapidWindowMinutes: { min: 15, max: 720, step: 15, label: 'Rapid transfer window', unit: 'minutes' },
  chainWindowHours: { min: 2, max: 72, step: 1, label: 'Layering chain window', unit: 'hours' },
  cycleWindowHours: { min: 2, max: 120, step: 1, label: 'Circular flow window', unit: 'hours' },
  passThroughRatio: { min: 0.5, max: 0.95, step: 0.05, label: 'Minimum pass-through ratio', unit: 'ratio' },
  minRapidValue: { min: 2500, max: 100000, step: 500, label: 'Minimum rapid-forwarded value', unit: 'INR' },
  structuringThreshold: { min: 5000, max: 25000, step: 500, label: 'Reporting threshold', unit: 'INR' },
  structuringBandRatio: { min: 0.8, max: 0.98, step: 0.01, label: 'Structuring band floor', unit: 'ratio' },
  mediumThreshold: { min: 20, max: 55, step: 1, label: 'Medium risk band starts at', unit: 'points' },
  flagThreshold: { min: 30, max: 85, step: 1, label: 'Detection flag threshold', unit: 'points' },
  highThreshold: { min: 45, max: 95, step: 1, label: 'High risk band starts at', unit: 'points' },
};

/**
 * Rule catalogue shown in the UI. `maxPoints` is enforced by the scoring
 * functions; points are summed and capped at 100.
 */
export const RULE_CATALOG = [
  {
    code: 'RAPID_PASSTHROUGH',
    label: 'Rapid pass-through',
    maxPoints: 28,
    description:
      'Value received is forwarded out within the rapid-transfer window. Scored on both ratio and absolute value moved.',
  },
  {
    code: 'FUNNEL_CONVERGENCE',
    label: 'Funnel convergence',
    maxPoints: 20,
    description:
      'Multiple distinct senders fund an account that rapidly forwards the consolidated balance onward.',
  },
  {
    code: 'RAPID_DISTRIBUTION',
    label: 'Rapid distribution',
    maxPoints: 14,
    description:
      'Rapidly forwards a material balance to multiple distinct receivers inside the window (split layering).',
  },
  {
    code: 'MULTI_HOP_LAYERING',
    label: 'Multi-hop layering',
    maxPoints: 24,
    description:
      'Temporal, amount-preserving chain of consecutive transfers. Depth is measured across hops within the chain window.',
  },
  {
    code: 'CIRCULAR_FLOW',
    label: 'Circular flow',
    maxPoints: 24,
    description:
      'Funds return to the originating account through a directed loop of three or more accounts with preserved value.',
  },
  {
    code: 'STRUCTURING_BAND',
    label: 'Structuring-band inflows',
    maxPoints: 14,
    description:
      'Repeated incoming deposits sit just below the reporting threshold and are rapidly consolidated.',
  },
  {
    code: 'CLUSTER_LINK',
    label: 'Suspicious network linkage',
    maxPoints: 12,
    description:
      'Directly transacts with other independently high-signal accounts, adding network-context risk.',
  },
];

export const RULE_MAX_POINTS = Object.fromEntries(RULE_CATALOG.map((r) => [r.code, r.maxPoints]));
