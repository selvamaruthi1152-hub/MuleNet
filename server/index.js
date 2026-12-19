/**
 * MuleNet API server. Express serves the JSON API and, when built, the Vite
 * production bundle from /dist. Detection logic lives entirely under
 * server/engine and is independent from HTTP and UI code.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANKS, DEFAULT_SETTINGS } from './config.js';
import { store } from './store.js';
import { validateGenerateInput } from './validation.js';
import {
  buildOverview,
  buildGraphPayload,
  queryTransactions,
  exportTransactionsCsv,
  queryAccounts,
  buildAccountDetail,
  buildClusterDetail,
  buildPerformance,
  buildSettingsPayload,
  globalSearch,
  datasetMeta,
  clusterSummary,
} from './presenters.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 8787;
// Public hosts route external traffic to the container, so production must bind
// all interfaces. Local development keeps the loopback default.
const HOST = process.env.HOST || (IS_PRODUCTION ? '0.0.0.0' : '127.0.0.1');

try {
  store.init();
} catch (err) {
  console.error(`[startup] Failed to initialize workspace storage: ${err?.message || err}`);
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '64kb' }));

const startedAt = Date.now();

function apiError(res, status, message, extra = {}) {
  return res.status(status).json({ error: message, ...extra });
}

function safeHandler(fn) {
  return (req, res) => {
    try {
      fn(req, res);
    } catch (err) {
      if (err.status && err.status < 500) {
        return apiError(res, err.status, err.message, err.fieldErrors ? { fieldErrors: err.fieldErrors } : {});
      }
      console.error('[api] Unhandled error:', err);
      return apiError(res, 500, 'Internal server error');
    }
  };
}

// ── Health & meta ───────────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  const s = store.getState();
  res.json({
    status: 'ok',
    datasetId: s.dataset.datasetId,
    runId: s.result.runId,
    modelVersion: s.result.modelVersion,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  });
});

app.get(
  '/api/overview',
  safeHandler((req, res) => {
    res.json(buildOverview(store.getState()));
  }),
);

app.get(
  '/api/graph',
  safeHandler((req, res) => {
    res.json(buildGraphPayload(store.getState()));
  }),
);

// ── Transactions ────────────────────────────────────────────────────────────

function validateTransactionQuery(query) {
  const errors = {};
  const validBanks = new Set(BANKS.map((b) => b.code));
  if (query.bank && query.bank !== 'ALL' && !validBanks.has(String(query.bank).toUpperCase())) errors.bank = 'Unknown institution';
  if (query.status && !['all', 'flagged', 'clear'].includes(String(query.status))) errors.status = 'Status must be all, flagged or clear';
  if (query.sortDir && !['asc', 'desc'].includes(String(query.sortDir))) errors.sortDir = 'sortDir must be asc or desc';
  const parseAmount = (key) => {
    if (query[key] === undefined || query[key] === '') return null;
    const n = Number(query[key]);
    if (!Number.isFinite(n) || n < 0) {
      errors[key] = 'Amount must be a non-negative number';
      return null;
    }
    return n;
  };
  const min = parseAmount('minAmount');
  const max = parseAmount('maxAmount');
  if (min !== null && max !== null && min > max) errors.maxAmount = 'Maximum amount must be at least the minimum';
  if (query.page !== undefined && (!Number.isInteger(Number(query.page)) || Number(query.page) < 1)) errors.page = 'Page must be a positive integer';
  if (query.pageSize !== undefined) {
    const ps = Number(query.pageSize);
    if (![10, 25, 50, 100].includes(ps)) errors.pageSize = 'pageSize must be 10, 25, 50 or 100';
  }
  return errors;
}

app.get(
  '/api/transactions',
  safeHandler((req, res) => {
    const errors = validateTransactionQuery(req.query);
    if (Object.keys(errors).length) return apiError(res, 400, 'Invalid transaction filters', { fieldErrors: errors });
    res.json(queryTransactions(store.getState(), req.query));
  }),
);

// ── Accounts & risk ─────────────────────────────────────────────────────────

app.get(
  '/api/accounts',
  safeHandler((req, res) => {
    const q = req.query;
    const errors = {};
    const validBanks = new Set(BANKS.map((b) => b.code));
    if (q.bank && q.bank !== 'ALL' && !validBanks.has(String(q.bank).toUpperCase())) errors.bank = 'Unknown institution';
    if (q.band && !['all', 'low', 'medium', 'high'].includes(String(q.band))) errors.band = 'Band must be low, medium, high or all';
    if (q.status && !['all', 'flagged', 'clear'].includes(String(q.status))) errors.status = 'Status must be all, flagged or clear';
    if (q.pageSize !== undefined && ![10, 25, 50, 100].includes(Number(q.pageSize))) errors.pageSize = 'pageSize must be 10, 25, 50 or 100';
    if (q.page !== undefined && (!Number.isInteger(Number(q.page)) || Number(q.page) < 1)) errors.page = 'Page must be a positive integer';
    if (Object.keys(errors).length) return apiError(res, 400, 'Invalid account filters', { fieldErrors: errors });
    res.json(queryAccounts(store.getState(), q));
  }),
);

app.get(
  '/api/accounts/:id',
  safeHandler((req, res) => {
    const id = String(req.params.id).toUpperCase();
    if (!/^ACC-\d{4}$/.test(id)) return apiError(res, 400, 'Account ID must look like ACC-1001');
    const detail = buildAccountDetail(store.getState(), id);
    if (!detail) return apiError(res, 404, `Account ${id} was not found in the current dataset`);
    res.json(detail);
  }),
);

// ── Clusters ────────────────────────────────────────────────────────────────

app.get(
  '/api/clusters',
  safeHandler((req, res) => {
    const state = store.getState();
    res.json({
      items: state.result.detection.clusters.map((c) => ({ ...clusterSummary(c), narrative: c.narrative })),
      thresholds: {
        medium: state.settings.mediumThreshold,
        flag: state.settings.flagThreshold,
        high: state.settings.highThreshold,
      },
      runId: state.result.runId,
    });
  }),
);

app.get(
  '/api/clusters/:id',
  safeHandler((req, res) => {
    const id = String(req.params.id).toUpperCase();
    if (!/^CL-\d{2,3}$/.test(id)) return apiError(res, 400, 'Cluster ID must look like CL-01');
    const detail = buildClusterDetail(store.getState(), id);
    if (!detail) return apiError(res, 404, `Cluster ${id} was not found in the current dataset`);
    res.json(detail);
  }),
);

// ── Evaluation ──────────────────────────────────────────────────────────────

app.get(
  '/api/performance',
  safeHandler((req, res) => {
    res.json(buildPerformance(store.getState()));
  }),
);

// ── Settings / model ────────────────────────────────────────────────────────

app.get(
  '/api/settings',
  safeHandler((req, res) => {
    res.json(buildSettingsPayload(store.getState()));
  }),
);

app.put(
  '/api/settings',
  safeHandler((req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return apiError(res, 400, 'Settings payload must be a JSON object');
    }
    store.updateSettings(req.body);
    res.json(buildSettingsPayload(store.getState()));
  }),
);

app.post(
  '/api/settings/reset',
  safeHandler((req, res) => {
    store.rescore({ ...DEFAULT_SETTINGS });
    res.json(buildSettingsPayload(store.getState()));
  }),
);

// ── Dataset controls ────────────────────────────────────────────────────────

app.post(
  '/api/dataset/generate',
  safeHandler((req, res) => {
    const validation = validateGenerateInput(req.body);
    if (!validation.ok) return apiError(res, 400, 'Invalid dataset parameters', { fieldErrors: validation.fieldErrors });
    let state;
    try {
      state = store.regenerate(validation.values);
    } catch (err) {
      if (err.status === 400) return apiError(res, 400, err.message, err.details ? { fieldErrors: { _form: err.message } } : {});
      throw err;
    }
    const ev = state.result.evaluation;
    res.status(201).json({
      ok: true,
      dataset: datasetMeta(state),
      summary: {
        accounts: state.dataset.accounts.length,
        transactions: state.dataset.transactions.length,
        flaggedAccounts: state.result.detection.summary.flaggedAccounts,
        clusters: state.result.detection.summary.clusters,
        precision: ev.metrics.precision,
        recall: ev.metrics.recall,
        fpr: ev.metrics.fpr,
        durationMs: state.result.totalDurationMs,
      },
    });
  }),
);

app.post(
  '/api/pipeline/run',
  safeHandler((req, res) => {
    const state = store.rescore(store.getState().settings);
    res.json({
      ok: true,
      runId: state.result.runId,
      runAt: state.result.runAt,
      summary: {
        flaggedAccounts: state.result.detection.summary.flaggedAccounts,
        clusters: state.result.detection.summary.clusters,
        highRiskAccounts: state.result.detection.summary.highRiskAccounts,
        durationMs: state.result.totalDurationMs,
      },
      pipeline: state.result.pipeline,
    });
  }),
);

// ── Search & exports ────────────────────────────────────────────────────────

app.get(
  '/api/search',
  safeHandler((req, res) => {
    const q = String(req.query.q || '');
    if (q.length > 80) return apiError(res, 400, 'Search query is too long');
    res.json(globalSearch(store.getState(), q));
  }),
);

app.get(
  '/api/export/transactions.csv',
  safeHandler((req, res) => {
    const state = store.getState();
    const csv = exportTransactionsCsv(state);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mulenet-${state.dataset.datasetId}-transactions.csv"`);
    res.send(csv);
  }),
);

app.get(
  '/api/export/dataset.json',
  safeHandler((req, res) => {
    const state = store.getState();
    const { dataset, result } = state;
    const payload = {
      synthetic: true,
      notice: 'Fictional dataset generated for demonstration. Contains no real customer, account or banking records.',
      exportedAt: new Date().toISOString(),
      dataset,
      riskScores: Object.fromEntries(
        Object.entries(result.detection.accountScores).map(([id, s]) => [
          id,
          { score: s.score, band: s.band, flagged: s.flagged, clusterId: s.clusterId, reasons: s.reasons.map((r) => ({ code: r.code, points: r.points })) },
        ]),
      ),
      clusters: result.detection.clusters.map(clusterSummary),
      evaluation: { counts: result.evaluation.counts, metrics: result.evaluation.metrics },
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mulenet-${dataset.datasetId}-dataset.json"`);
    res.send(JSON.stringify(payload, null, 2));
  }),
);

// ── Static frontend + SPA fallback ──────────────────────────────────────────

if (fs.existsSync(DIST_DIR)) {
  const ASSETS_DIR = path.join(DIST_DIR, 'assets') + path.sep;
  app.use(
    express.static(DIST_DIR, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.startsWith(ASSETS_DIR)) {
          // Vite fingerprints every file under assets/, so it can be cached forever.
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        }
      },
    }),
  );
  app.get(/^(?!\/api(?:\/|$))/, (req, res, next) => {
    // Do not turn missing assets, files or /api into the SPA shell.
    if (req.path.startsWith('/assets/') || path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.type('text/plain').send('MuleNet API is running. Build the frontend with `npm run build`, then restart, or use `npm run dev`.');
  });
}

app.use('/api', (req, res) => {
  apiError(res, 404, `API route ${req.method} ${req.originalUrl} not found`);
});

// JSON parse / payload errors and final error boundary.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return apiError(res, 400, 'Malformed JSON body');
  if (err.type === 'entity.too.large') return apiError(res, 413, 'Request body too large');
  console.error('[api] Unhandled error:', err);
  return apiError(res, 500, 'Internal server error');
});

const server = app.listen(PORT, HOST, () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  const s = store.getState();
  console.log(`MuleNet server listening on http://${HOST}:${port}${IS_PRODUCTION ? ' (production)' : ''}`);
  console.log(`Dataset ${s.dataset.datasetId} · ${s.dataset.accounts.length} accounts · ${s.dataset.transactions.length} transactions · ${s.result.runId}`);
});

function shutdown(signal) {
  console.log(`[server] ${signal} received, shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
