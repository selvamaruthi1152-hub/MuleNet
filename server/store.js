/**
 * Single-dataset server store with JSON persistence. Keeping one active
 * synthetic dataset in memory is enough for the investigation workflow and
 * avoids introducing a database dependency.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { DEFAULT_DATA_CONFIG, DEFAULT_SETTINGS, STATE_SCHEMA_VERSION } from './config.js';
import { generateDataset } from './generator.js';
import { runPipeline } from './engine/pipeline.js';
import { validateDataConfig } from './generator.js';
import { validateSettings } from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '..', 'data');
// Hosting platforms with a read-only or ephemeral app filesystem should mount a
// persistent disk and point MULENET_DATA_DIR at it. State remains a single JSON file.
const DATA_DIR = path.resolve(process.env.MULENET_DATA_DIR || DEFAULT_DATA_DIR);
const STATE_FILE = path.join(DATA_DIR, 'state.json');

export class Store {
  constructor() {
    this.state = null;
  }

  init() {
    let parsed = null;
    try {
      if (fs.existsSync(STATE_FILE)) {
        parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      }
    } catch (err) {
      console.warn(`[store] Could not read persisted state from ${STATE_FILE} (${err.message}); regenerating.`);
    }
    if (parsed?.schemaVersion === STATE_SCHEMA_VERSION && parsed.dataset?.accounts?.length && parsed.result?.detection) {
      this.state = parsed;
      // Re-run with current settings so code/threshold changes stay consistent.
      if (!parsed.settings) parsed.settings = { ...DEFAULT_SETTINGS };
      this.rescore(parsed.settings, { persist: true, silent: true });
      return { loaded: true, generated: false };
    }
    this.regenerate(DEFAULT_DATA_CONFIG);
    return { loaded: false, generated: true };
  }

  _persist(state = this.state) {
    const tmp = `${STATE_FILE}.tmp`;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // Best-effort cleanup of a partial temp file.
      }
      const reason = err?.code ? `${err.code}: ${err.message}` : err?.message || 'unknown error';
      const wrapped = new Error(
        `Cannot persist workspace state to ${STATE_FILE} (${reason}). Set MULENET_DATA_DIR to a writable persistent directory (for example a mounted disk).`,
      );
      wrapped.status = 503;
      wrapped.cause = err;
      throw wrapped;
    }
  }

  regenerate(inputConfig = {}) {
    const config = validateDataConfig({ ...DEFAULT_DATA_CONFIG, ...inputConfig });
    const settings = this.state?.settings ? { ...this.state.settings } : { ...DEFAULT_SETTINGS };
    const t0 = performance.now();
    const dataset = generateDataset(config);
    const generationMs = performance.now() - t0;
    const result = runPipeline({ dataset, settings, generationMs, datasetCached: false });
    const nextState = {
      schemaVersion: STATE_SCHEMA_VERSION,
      dataConfig: config,
      settings,
      dataset,
      result,
    };
    this._persist(nextState);
    this.state = nextState;
    return this.state;
  }

  rescore(nextSettings, { persist = true, silent = false } = {}) {
    if (!this.state) throw new Error('Store not initialized');
    const prevRunAt = this.state.result.runAt;
    const result = runPipeline({
      dataset: this.state.dataset,
      settings: nextSettings,
      datasetCached: true,
    });
    const nextState = {
      ...this.state,
      settings: { ...nextSettings },
      result,
      previousRunAt: prevRunAt,
    };
    if (persist) this._persist(nextState);
    this.state = nextState;
    if (!silent) console.log(`[store] Rescored ${this.state.dataset.datasetId} → ${result.runId}`);
    return this.state;
  }

  updateSettings(input) {
    const validation = validateSettings(input, { partial: true });
    if (!validation.ok) {
      const err = new Error('Invalid detection settings');
      err.status = 400;
      err.fieldErrors = validation.fieldErrors;
      throw err;
    }
    const next = { ...this.state.settings, ...validation.values };
    return this.rescore(next);
  }

  resetSettings() {
    return this.rescore({ ...DEFAULT_SETTINGS });
  }

  getState() {
    return this.state;
  }
}

export const store = new Store();
