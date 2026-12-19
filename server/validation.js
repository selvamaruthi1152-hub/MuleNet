/**
 * API input validation. Keeps validation rules in one place and returns
 * structured 400 errors that the frontend can display per field.
 */

import { DATA_LIMITS, SETTING_LIMITS, DEFAULT_SETTINGS } from './config.js';

function numeric(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return NaN;
}

export function validateSettings(input, { partial = false } = {}) {
  const out = partial ? {} : { ...DEFAULT_SETTINGS };
  const fieldErrors = {};
  const keys = partial ? Object.keys(input || {}) : Object.keys(DEFAULT_SETTINGS);

  for (const key of keys) {
    if (!(key in SETTING_LIMITS)) {
      fieldErrors[key] = 'Unknown setting';
      continue;
    }
    const raw = input?.[key];
    if (partial && raw === undefined) continue;
    const num = numeric(raw);
    const lim = SETTING_LIMITS[key];
    if (!Number.isFinite(num)) {
      fieldErrors[key] = 'Must be a number';
      continue;
    }
    if (num < lim.min || num > lim.max) {
      fieldErrors[key] = `Must be between ${lim.min} and ${lim.max}`;
      continue;
    }
    const stepped = Math.round((num - lim.min) / lim.step) * lim.step + lim.min;
    // Accept tiny floating-point ties while snapping to the slider's step.
    if (Math.abs(stepped - num) > 1e-6 && lim.step >= 1) {
      fieldErrors[key] = `Use increments of ${lim.step}`;
      continue;
    }
    out[key] = Number(Math.min(lim.max, Math.max(lim.min, stepped)).toFixed(4));
  }

  const merged = partial ? { ...DEFAULT_SETTINGS, ...input, ...out } : out;
  // Cross-field ordering invariants.
  if (!partial || out.mediumThreshold !== undefined || out.flagThreshold !== undefined) {
    if (merged.mediumThreshold >= merged.flagThreshold) {
      fieldErrors.flagThreshold = `Flag threshold must be greater than the medium band floor (${merged.mediumThreshold})`;
    }
  }
  if (!partial || out.flagThreshold !== undefined || out.highThreshold !== undefined) {
    if (merged.flagThreshold > merged.highThreshold) {
      fieldErrors.highThreshold = `High band must be at or above the flag threshold (${merged.flagThreshold})`;
    }
  }
  if (!partial || out.mediumThreshold !== undefined || out.highThreshold !== undefined) {
    if (merged.mediumThreshold >= merged.highThreshold) {
      fieldErrors.highThreshold = 'High band must be above the medium band floor';
    }
  }

  return { ok: Object.keys(fieldErrors).length === 0, values: out, merged, fieldErrors };
}

export function validateGenerateInput(input) {
  const body = input && typeof input === 'object' ? input : {};
  const fieldErrors = {};
  const out = {
    seed: 42017,
    accountCount: 240,
    clusterCount: 8,
    merchantCount: 5,
  };
  for (const key of Object.keys(out)) {
    if (body[key] === undefined || body[key] === null || body[key] === '') continue;
    const num = numeric(body[key]);
    const lim = DATA_LIMITS[key];
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      fieldErrors[key] = 'Must be a whole number';
      continue;
    }
    if (num < lim.min || num > lim.max) {
      fieldErrors[key] = `Must be between ${lim.min} and ${lim.max}`;
      continue;
    }
    out[key] = num;
  }
  return { ok: Object.keys(fieldErrors).length === 0, values: out, fieldErrors };
}

export function parseIntParam(value, fallback, { min = 1, max = 1000 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
