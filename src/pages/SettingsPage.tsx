import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Monitor,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { useAppData } from '../state/AppData';
import { PREFERENCE_DEFAULTS, usePreferences } from '../state/Preferences';
import { useRouter } from '../lib/router';
import { ApiError } from '../lib/api';
import type { DetectionSettings, SettingLimit, SettingsPayload } from '../types';
import { classNames, formatDateTimeShort, pct } from '../lib/format';
import { PageHeader, Panel, SkeletonRows } from '../components/UI';

type SettingKey = keyof DetectionSettings;

const GROUPS: { title: string; description: string; keys: SettingKey[] }[] = [
  {
    title: 'Temporal windows',
    description: 'How quickly funds must move between accounts for sequence-based rules to fire.',
    keys: ['rapidWindowMinutes', 'chainWindowHours', 'cycleWindowHours'],
  },
  {
    title: 'Behaviour thresholds',
    description: 'Volume, ratio and band limits used by pass-through, funnel and structuring rules.',
    keys: ['passThroughRatio', 'minRapidValue', 'structuringThreshold', 'structuringBandRatio'],
  },
  {
    title: 'Risk bands & flagging',
    description: 'Score cut-offs for bands and the review flag. Re-scoring uses these immediately after saving.',
    keys: ['mediumThreshold', 'flagThreshold', 'highThreshold'],
  },
];

const FIELD_HELP: Record<SettingKey, string> = {
  rapidWindowMinutes: 'Maximum minutes between receiving funds and forwarding them for the transfer to count as rapid pass-through.',
  chainWindowHours: 'Maximum elapsed time across consecutive value-preserving hops in a layering chain.',
  cycleWindowHours: 'Maximum time for funds to travel around a directed loop and return to the originating account.',
  passThroughRatio: 'Minimum share of received value that must be forwarded inside the rapid window (0.50–0.95).',
  minRapidValue: 'Minimum absolute value forwarded rapidly before pass-through and distribution rules score.',
  structuringThreshold: 'Reporting threshold. Deposits sitting just below it in the structuring band are treated as smurfing.',
  structuringBandRatio: 'Floor of the structuring band as a share of the reporting threshold, e.g. 0.90 × ₹10,000 = ₹9,000.',
  mediumThreshold: 'Scores at or above this enter the Medium risk band (35–64 by default).',
  flagThreshold: 'Accounts scoring at or above this are flagged for analyst review. Must exceed the medium band floor.',
  highThreshold: 'Scores at or above this become High risk. Must be at or above the flag threshold.',
};

const UNIT_SUFFIX: Record<string, string> = {
  minutes: 'min',
  hours: 'hrs',
  ratio: 'ratio',
  INR: 'INR',
  points: 'pts',
};

function toDraft(settings: DetectionSettings): Record<SettingKey, string> {
  const out = {} as Record<SettingKey, string>;
  (Object.keys(settings) as SettingKey[]).forEach((k) => {
    out[k] = String(settings[k]);
  });
  return out;
}

function validateDraft(draft: Record<SettingKey, string>, limits: Record<SettingKey, SettingLimit>) {
  const fieldErrors: Partial<Record<SettingKey, string>> = {};
  const values = {} as DetectionSettings;
  (Object.keys(limits) as SettingKey[]).forEach((key) => {
    const lim = limits[key];
    const raw = draft[key].trim();
    const numVal = Number(raw);
    if (raw === '' || !Number.isFinite(numVal)) {
      fieldErrors[key] = 'Enter a numeric value';
      return;
    }
    if (numVal < lim.min || numVal > lim.max) {
      fieldErrors[key] = `Allowed range is ${lim.min} to ${lim.max}`;
      return;
    }
    if (lim.step >= 1) {
      const stepped = Math.round((numVal - lim.min) / lim.step) * lim.step + lim.min;
      if (Math.abs(stepped - numVal) > 1e-6) {
        fieldErrors[key] = `Use increments of ${lim.step}`;
        return;
      }
    }
    const stepped = Math.round((numVal - lim.min) / lim.step) * lim.step + lim.min;
    values[key] = Number(Math.min(lim.max, Math.max(lim.min, stepped)).toFixed(4));
  });
  const med = Number(draft.mediumThreshold);
  const flag = Number(draft.flagThreshold);
  const high = Number(draft.highThreshold);
  if (Number.isFinite(med) && Number.isFinite(flag) && !fieldErrors.flagThreshold && med >= flag) {
    fieldErrors.flagThreshold = `Flag threshold must be greater than the medium floor (${med})`;
  }
  if (Number.isFinite(flag) && Number.isFinite(high) && !fieldErrors.highThreshold && flag > high) {
    fieldErrors.highThreshold = `High band must be at or above the flag threshold (${flag})`;
  }
  if (Number.isFinite(med) && Number.isFinite(high) && !fieldErrors.highThreshold && med >= high) {
    fieldErrors.highThreshold = 'High band must be above the medium floor';
  }
  return { fieldErrors, values };
}

export function SettingsPage() {
  const { settingsPayload, coreStatus, coreError, reloadCore, applySettings, resetSettings, mutation, dataVersion, pushToast } = useAppData();
  const { prefs, setPref, resetPrefs } = usePreferences();
  const { navigate } = useRouter();

  const [draft, setDraft] = useState<Record<SettingKey, string> | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({});

  const settings = settingsPayload?.settings;

  useEffect(() => {
    if (!settings) return;
    setDraft(toDraft(settings));
    setShowErrors(false);
    setServerError(null);
    setServerFieldErrors({});
  }, [settings]);

  const limits = settingsPayload?.limits;
  const validation = useMemo(() => {
    if (!draft || !limits) return { fieldErrors: {} as Partial<Record<SettingKey, string>>, values: null as DetectionSettings | null };
    return validateDraft(draft, limits);
  }, [draft, limits]);

  if (coreStatus === 'loading' && !settingsPayload) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="System" title="Settings" description="Loading detection configuration…" />
        <SkeletonRows rows={8} cols={4} />
      </div>
    );
  }
  if (coreError && !settingsPayload) {
    return (
      <div className="page-pad">
        <PageHeader eyebrow="System" title="Settings" />
        <Panel>
          <div className="state-error state-block" role="alert">
            <AlertTriangle size={18} />
            <div className="state-error-text">
              <strong>Settings unavailable</strong>
              <span>{coreError}</span>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => reloadCore()}>
              Retry
            </button>
          </div>
        </Panel>
      </div>
    );
  }
  if (!settingsPayload || !settings || !limits || !draft) return null;

  const { defaults, model, impact } = settingsPayload;
  const errorsShown: Partial<Record<SettingKey, string>> = showErrors ? { ...validation.fieldErrors, ...(serverFieldErrors as Partial<Record<SettingKey, string>>) } : (serverFieldErrors as Partial<Record<SettingKey, string>>);
  const changedKeys = (Object.keys(settings) as SettingKey[]).filter((k) => {
    const v = Number(draft[k]);
    return Number.isFinite(v) && Math.abs(v - settings[k]) > 1e-9;
  });
  const dirty = changedKeys.length > 0;
  const errorCount = Object.keys(validation.fieldErrors).length;
  const saving = mutation === 'settings';
  const prefsDirty = (Object.keys(PREFERENCE_DEFAULTS) as (keyof typeof PREFERENCE_DEFAULTS)[]).some((k) => prefs[k] !== PREFERENCE_DEFAULTS[k]);

  const setValue = (key: SettingKey, value: string) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setServerError(null);
    setServerFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const save = async () => {
    setShowErrors(true);
    setServerError(null);
    setServerFieldErrors({});
    if (errorCount > 0) {
      setServerError(`Fix ${errorCount} parameter${errorCount === 1 ? '' : 's'} before saving.`);
      return;
    }
    if (!dirty) return;
    const patch: Partial<DetectionSettings> = {};
    for (const key of changedKeys) patch[key] = validation.values![key];
    try {
      await applySettings(patch);
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
        if (err.fieldErrors) setServerFieldErrors(err.fieldErrors);
      } else {
        setServerError(err instanceof Error ? err.message : 'Unable to save settings');
      }
    }
  };

  const reset = async () => {
    setServerError(null);
    setServerFieldErrors({});
    try {
      await resetSettings();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to reset settings');
    }
  };

  const discard = () => {
    setDraft(toDraft(settings));
    setShowErrors(false);
    setServerError(null);
    setServerFieldErrors({});
  };

  return (
    <div className="page-pad settings-page">
      <PageHeader
        eyebrow="System · Configuration"
        title="Settings"
        description="Tune the detection engine's temporal windows, behaviour thresholds and risk bands. Saving persists to the server and immediately re-scores the active dataset, clusters and evaluation. Display preferences are stored locally in this browser."
        meta={<span className="header-run-chip mono">{model.version}</span>}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={reset} disabled={saving}>
              <RotateCcw size={14} className={classNames(saving && mutation === 'settings' && !dirty && 'spin')} /> Reset to defaults
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || saving}>
              {saving ? <RotateCcw size={14} className="spin" /> : <Save size={14} />}
              {saving ? 'Saving & re-scoring…' : dirty ? `Save & re-score (${changedKeys.length})` : 'Saved'}
            </button>
          </>
        }
      />

      {dirty && (
        <div className={classNames('unsaved-bar', errorCount > 0 && showErrors && 'unsaved-bar-error')}>
          <div className="unsaved-bar-text">
            {errorCount > 0 && showErrors ? <AlertTriangle size={15} /> : <Info size={15} />}
            <span>
              {errorCount > 0 && showErrors ? (
                <>
                  <strong>{errorCount} parameter{errorCount === 1 ? '' : 's'} need attention.</strong> Correct the highlighted fields before saving.
                </>
              ) : (
                <>
                  <strong>{changedKeys.length} unsaved parameter{changedKeys.length === 1 ? '' : 's'}:</strong>{' '}
                  <span className="mono">{changedKeys.join(', ')}</span>. Saving persists to the server and re-runs detection scoring on the current dataset.
                </>
              )}
            </span>
          </div>
          <div className="unsaved-bar-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={discard} disabled={saving}>
              Discard changes
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
              <Save size={13} /> Save &amp; re-score
            </button>
          </div>
        </div>
      )}

      {serverError && (
        <div className="settings-error" role="alert">
          <AlertTriangle size={15} />
          <span>{serverError}</span>
        </div>
      )}

      <div className="settings-layout">
        <div className="settings-main">
          <Panel
            title="Detection parameters"
            subtitle="Persisted on the server · shared across sessions · applied to the active dataset on save"
            actions={
              <span className="panel-tag">
                <SlidersHorizontal size={12} /> {changedKeys.length > 0 ? `${changedKeys.length} changed` : 'In sync with server'}
              </span>
            }
          >
            <div className="settings-groups">
              {GROUPS.map((group) => (
                <div className="setting-group" key={group.title}>
                  <div className="setting-group-head">
                    <h3 className="setting-group-title">{group.title}</h3>
                    <p className="setting-group-desc">{group.description}</p>
                  </div>
                  <div className="setting-grid">
                    {group.keys.map((key) => {
                      const lim = limits[key];
                      const value = draft[key];
                      const numVal = Number(value);
                      const def = defaults[key];
                      const changed = Number.isFinite(numVal) && Math.abs(numVal - def) > 1e-9;
                      const err = errorsShown[key];
                      const suffix = UNIT_SUFFIX[lim.unit] || lim.unit;
                      const rangeVal = Number.isFinite(numVal) ? Math.min(lim.max, Math.max(lim.min, numVal)) : lim.min;
                      return (
                        <div className={classNames('setting-card', err && 'setting-card-error', changed && 'setting-card-changed')} key={key}>
                          <div className="setting-card-top">
                            <label className="setting-label" htmlFor={`set-${key}`}>
                              {lim.label}
                              {changed && <span className="setting-changed-dot" title="Different from default" />}
                            </label>
                            {changed ? (
                              <button type="button" className="setting-default-btn" onClick={() => setValue(key, String(def))} title={`Restore default (${def})`}>
                                Default {formatSettingValue(key, def)}
                              </button>
                            ) : (
                              <span className="setting-default-note mono">default</span>
                            )}
                          </div>
                          <div className="setting-control-row">
                            <div className={classNames('input-unit-wrap', lim.unit === 'INR' && 'has-prefix')}>
                              {lim.unit === 'INR' && <span className="input-affix input-prefix">₹</span>}
                              <input
                                id={`set-${key}`}
                                type="number"
                                className="input mono setting-input"
                                min={lim.min}
                                max={lim.max}
                                step={lim.step}
                                value={value}
                                onChange={(e) => setValue(key, e.target.value)}
                                disabled={saving}
                                aria-invalid={!!err}
                              />
                              {lim.unit !== 'INR' && <span className="input-affix input-suffix">{suffix}</span>}
                            </div>
                            <span className="setting-range-note mono">
                              {lim.min}–{lim.max}
                            </span>
                          </div>
                          <input
                            type="range"
                            className="setting-range"
                            min={lim.min}
                            max={lim.max}
                            step={lim.step}
                            value={rangeVal}
                            onChange={(e) => setValue(key, e.target.value)}
                            disabled={saving}
                            aria-label={`${lim.label} slider`}
                          />
                          {err ? (
                            <div className="setting-error">
                              <AlertTriangle size={12} /> {err}
                            </div>
                          ) : (
                            <div className="setting-help">{FIELD_HELP[key]}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="score-note">
              <Info size={13} />
              <span>{model.scoreNote}</span>
            </div>
          </Panel>

          <Panel
            title="Detection model reference"
            subtitle="Rule weights and cluster linkage parameters currently in force"
            actions={<span className="panel-tag mono">{model.version}</span>}
            flush
          >
            <div className="table-scroll">
              <table className="data-table model-rules-table">
                <thead>
                  <tr>
                    <th style={{ width: 200 }}>Rule code</th>
                    <th>Behaviour detected</th>
                    <th className="num" style={{ width: 110 }}>Max points</th>
                  </tr>
                </thead>
                <tbody>
                  {model.rules.map((r) => (
                    <tr key={r.code}>
                      <td>
                        <span className="mono strong-id">{r.code}</span>
                      </td>
                      <td>
                        <div className="cell-main">{r.label}</div>
                        <div className="cell-sub">{r.description}</div>
                      </td>
                      <td className="num mono strong-num">+{r.maxPoints}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="model-cluster-params">
              <div className="model-param">
                <span className="micro-label">Cluster anchor score</span>
                <span className="mono model-param-value">≥ {model.clusterParams.anchorScore}</span>
                <span className="model-param-note">Members at or above this base score anchor a cluster.</span>
              </div>
              <div className="model-param">
                <span className="micro-label">Cluster eligible base</span>
                <span className="mono model-param-value">≥ {model.clusterParams.eligibleScore}</span>
                <span className="model-param-note">Eligible accounts transacting with an anchor can join.</span>
              </div>
              <div className="model-param">
                <span className="micro-label">Minimum cluster size</span>
                <span className="mono model-param-value">{model.clusterParams.minSize} accounts</span>
                <span className="model-param-note">Smaller connected groups are not reported as clusters.</span>
              </div>
            </div>
          </Panel>
        </div>

        <aside className="settings-side">
          <Panel
            title="Current impact"
            subtitle="Result of the settings currently applied on the server"
            actions={<span className="panel-tag">Applied</span>}
          >
            <div className="impact-grid">
              <div className="impact-cell">
                <span className="impact-label">Flagged accounts</span>
                <span className="impact-value mono">{impact.flaggedAccounts}</span>
                <span className="impact-sub">score ≥ {settings.flagThreshold}</span>
              </div>
              <div className="impact-cell">
                <span className="impact-label">Detected clusters</span>
                <span className="impact-value mono">{impact.clusters}</span>
                <span className="impact-sub">min size {model.clusterParams.minSize}</span>
              </div>
              <div className="impact-cell">
                <span className="impact-label">High-risk accounts</span>
                <span className="impact-value mono">{impact.highRiskAccounts}</span>
                <span className="impact-sub">score ≥ {settings.highThreshold}</span>
              </div>
              <div className="impact-cell">
                <span className="impact-label">Precision</span>
                <span className="impact-value mono">{pct(impact.precision, 1)}</span>
                <span className="impact-sub">vs planted labels</span>
              </div>
              <div className="impact-cell">
                <span className="impact-label">Recall</span>
                <span className="impact-value mono">{pct(impact.recall, 1)}</span>
                <span className="impact-sub">planted accounts flagged</span>
              </div>
              <div className="impact-cell">
                <span className="impact-label">Active bands</span>
                <span className="impact-value mono impact-value-sm">
                  {settings.mediumThreshold} / {settings.flagThreshold} / {settings.highThreshold}
                </span>
                <span className="impact-sub">medium / flag / high</span>
              </div>
            </div>
            <div className="impact-run">
              <span>
                Run <span className="mono">{impact.runId}</span>
              </span>
              <span className="mono">{formatDateTimeShort(impact.runAt)} UTC</span>
            </div>
            {dirty && (
              <div className="impact-pending">
                <Info size={13} />
                <span>Unsaved edits are not reflected above. Save to persist and re-score the dataset.</span>
              </div>
            )}
            <div className="impact-links">
              <button type="button" className="link-btn" onClick={() => navigate('/performance')}>
                <Target size={13} /> Detection performance <ArrowRight size={12} />
              </button>
              <button type="button" className="link-btn" onClick={() => navigate('/risk?status=flagged')}>
                Flagged accounts <ArrowRight size={12} />
              </button>
            </div>
          </Panel>

          <Panel
            title="Display preferences"
            subtitle="Stored in this browser only"
            actions={
              prefsDirty ? (
                <button type="button" className="link-btn" onClick={resetPrefs}>
                  <RotateCcw size={12} /> Restore defaults
                </button>
              ) : undefined
            }
          >
            <div className="prefs-list">
              <div className="pref-row">
                <div className="pref-text">
                  <label className="pref-label" htmlFor="pref-page-size">
                    Default rows per page
                  </label>
                  <div className="pref-hint">Initial page size in Transaction Explorer and Risk Assessment registers.</div>
                </div>
                <select
                  id="pref-page-size"
                  className="select select-sm pref-select"
                  value={prefs.defaultPageSize}
                  onChange={(e) => setPref('defaultPageSize', Number(e.target.value) as 25 | 50 | 100)}
                >
                  <option value={25}>25 rows</option>
                  <option value={50}>50 rows</option>
                  <option value={100}>100 rows</option>
                </select>
              </div>

              <div className="pref-row">
                <div className="pref-text">
                  <label className="pref-label" htmlFor="pref-graph-scope">
                    Default network scope
                  </label>
                  <div className="pref-hint">Initial scope when opening Network Analysis. Priority shows flagged accounts and merchant hubs; full ledger shows every account.</div>
                </div>
                <select
                  id="pref-graph-scope"
                  className="select select-sm pref-select"
                  value={prefs.defaultGraphScope}
                  onChange={(e) => setPref('defaultGraphScope', e.target.value === 'full' ? 'full' : 'priority')}
                >
                  <option value="priority">Priority network</option>
                  <option value="full">Full ledger</option>
                </select>
              </div>

              <div className="pref-row">
                <div className="pref-text">
                  <label className="pref-label" htmlFor="pref-edge-labels">
                    Flow amount labels
                  </label>
                  <div className="pref-hint">Show amount badges on highlighted and cluster-internal flows in the graph canvas.</div>
                </div>
                <button
                  id="pref-edge-labels"
                  type="button"
                  role="switch"
                  aria-checked={prefs.edgeAmountLabels}
                  className={classNames('switch', prefs.edgeAmountLabels && 'on')}
                  onClick={() => setPref('edgeAmountLabels', !prefs.edgeAmountLabels)}
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              <div className="pref-row">
                <div className="pref-text">
                  <label className="pref-label" htmlFor="pref-node-labels">
                    Account ID labels
                  </label>
                  <div className="pref-hint">Label flagged accounts, merchant hubs and ordinary accounts in the graph canvas.</div>
                </div>
                <button
                  id="pref-node-labels"
                  type="button"
                  role="switch"
                  aria-checked={prefs.showNodeLabels}
                  className={classNames('switch', prefs.showNodeLabels && 'on')}
                  onClick={() => setPref('showNodeLabels', !prefs.showNodeLabels)}
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </div>
            <div className="prefs-foot">
              <Monitor size={13} /> Preferences sync instantly to open views and persist across reloads in this browser.
            </div>
          </Panel>

          <div className="settings-note-card">
            <CheckCircle2 size={15} />
            <div>
              <strong>Safe experimentation</strong>
              <p>
                Changing thresholds never modifies the underlying dataset or ground truth. You can always restore defaults, or re-run the pipeline at any time. Every save is written atomically to the server's persisted workspace state.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function formatSettingValue(key: SettingKey, value: number): string {
  if (key === 'passThroughRatio' || key === 'structuringBandRatio') return value.toFixed(2);
  if (key === 'minRapidValue' || key === 'structuringThreshold') return `₹${value.toLocaleString('en-IN')}`;
  return String(value);
}
