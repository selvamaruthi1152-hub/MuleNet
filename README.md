# MuleNet

**Cross-bank mule network detection workspace.** Values are shown in Indian rupees (₹) with Indian digit grouping (lakh / crore on compact cards). MuleNet generates fictional multi-bank transaction ledgers with planted money-mule typologies, builds a transaction graph, scores every account with transparent additive rules, links flagged accounts into suspicious clusters, and evaluates the engine's flags against the generator's ground truth.

All accounts, institutions, merchants, transactions and labels are synthetic. No real customer data is used or required.

---

## Highlights

- **Eight complete workspaces**: Overview, Transaction Explorer, Network Analysis, Suspicious Clusters, Risk Assessment, Detection Performance, Data Management and Settings.
- **Interactive network graph** rendered on Canvas 2D (no graph library): directed edges, amount labels, zoom/pan/fit, bank / risk / cluster / amount filters, cluster hulls, account and flow inspectors, and URL deep links.
- **Explainable scoring (0–100)** with capped additive rules. Scores are prioritisation indicators, not fraud probabilities.
- **Ground truth kept strictly separate**: planted labels are written by the generator and read only by the evaluation step after scoring, never by detection or clustering.
- **Server-side data handling**: pagination, filtering, sorting and search run in the API; the frontend renders live dataset results only.
- **Tunable detection engine**: thresholds are validated server-side, persisted, and immediately re-score accounts, clusters and evaluation.
- **Deterministic synthetic generator**: the same seed and parameters reproduce identical accounts, transactions, labels and scores.

---

## System Architecture

The following diagram illustrates the MuleNet detection and evaluation workflow.

```mermaid
flowchart TD
    A[Synthetic Multi-Bank Data Generator] --> B[Transaction Dataset]
    B --> C[Transaction Graph Builder]
    C --> D[Behavioural Feature Extraction]
    D --> E[Explainable Detection Engine]
    E --> F[Account Risk Scoring]
    F --> G[Suspicious Cluster Detection]

    B --> H[Ground Truth Labels]
    F --> I[Evaluation Engine]
    G --> I
    H --> I

    F --> J[Express REST API]
    G --> J
    I --> J

    J --> K[React + TypeScript Dashboard]
    K --> L[Investigation and Visualization]
```
---

## Application Screenshots

### 1. Overview Dashboard

The main dashboard displays transaction statistics, risk distribution,
priority clusters and detection summaries.

![MuleNet Overview](docs/screenshots/overview.png)

### 2. Network Analysis

Interactive transaction graph showing account relationships and
suspicious transaction flows.

![MuleNet Network Analysis](docs/screenshots/network.png)

### 3. Suspicious Clusters

Displays connected suspicious accounts and their network evidence.

![MuleNet Suspicious Clusters](docs/screenshots/clusters.png)

### 4. Detection Performance

Displays detection metrics, confusion matrix, precision, recall
and false-positive analysis.

![MuleNet Detection Performance](docs/screenshots/performance.png)
 ---

## Quick start

Requires **Node.js 20+** (developed and tested on Node 22) and npm.

```bash
cd mulenet
npm install
npm run build
npm start
```

Open <http://127.0.0.1:8787>.

On first start the server generates the default dataset (seed `42017`, 240 accounts, 8 planted clusters, 5 merchant hubs), runs the pipeline and saves the workspace state to `data/state.json`. Subsequent starts reuse the persisted state.

### Development mode

```bash
npm run dev
```

Starts the API server on `http://127.0.0.1:8787` and Vite on `http://127.0.0.1:5173` with `/api` proxied to the backend. Open the Vite URL.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port; public hosting platforms normally assign this automatically |
| `HOST` | `0.0.0.0` | Bind address (override with `HOST` only if required) |
| `MULENET_DATA_DIR` | `<project>/data` | Directory containing the persisted `state.json`. Use an absolute path on a mounted persistent disk in production |

To reset the workspace to the default dataset, either click **Reset to defaults** in Settings and regenerate from Data Management, or stop the server and delete `state.json` from the data directory (`data/state.json` by default); it is recreated automatically on the next start.

### Production and cloud hosting

```bash
npm install
npm run build
PORT=10000 MULENET_DATA_DIR=/var/data/mulenet npm start
```

- `npm start` sets `NODE_ENV=production`, binds `0.0.0.0:$PORT` (default `8787`) and serves both the API and the built frontend from `dist/`. Use build command `npm run build`, start command `npm start`, and Node.js 20+ (`engines.node`).
- Health check: `GET /api/health` returns JSON `{"status":"ok", ...}`. The frontend uses same-origin relative `/api/...` URLs, so no API base URL or CORS configuration is needed behind a reverse proxy or TLS terminator.
- **Persistent storage:** MuleNet stores the active dataset, settings and analysis in a single JSON file, `state.json`, inside `MULENET_DATA_DIR`. On platforms with an ephemeral filesystem, state is wiped on every deploy, restart or scale-to-zero event; on read-only filesystems writes fail and the server exits at startup with an actionable error. Attach a persistent disk/volume, mount it and set `MULENET_DATA_DIR` to a writable path on that volume.
- Run a **single instance** per state file: the JSON store is a single writer with last-write-wins semantics. Multiple replicas require separate volumes (or replacing storage, which is out of scope).
- Without a persistent disk the app still runs if the filesystem is writable, regenerating the default dataset whenever the state file disappears; do not rely on that for retained data.
- The app directory can be treated as immutable at runtime (`dist/` and source only); only `MULENET_DATA_DIR` must be writable. Runtime state, `dist/`, `node_modules/` and `.env` files are excluded via `.gitignore`.

### Deploying on Render

The repository includes a Render Blueprint (`render.yaml`) that defines a free Node.js web service:

| Setting | Value |
| --- | --- |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment variable | `MULENET_DATA_DIR=/tmp/mulenet` |
| Instance plan | `free` (no persistent disk) |

In Render, choose **New → Blueprint** and connect the repository, or create a **Web Service** manually with the same build/start commands and `MULENET_DATA_DIR`. Render injects `PORT` automatically; the server listens on `0.0.0.0:$PORT`. Keep the instance count at **1**. No credentials or secrets are required by the application. On the free plan, `/tmp/mulenet` is writable while the instance is running but **ephemeral**: workspace state resets to the default dataset on deploys, restarts, and spin-downs. To retain state, attach a paid persistent disk and point `MULENET_DATA_DIR` at its mount path instead.

---

## npm scripts

| Script | Description |
| --- | --- |
| `npm run dev` | API server + Vite dev server with hot reload |
| `npm run build` | Type-check (`tsc --noEmit`) and build the production bundle into `dist/` |
| `npm start` | Serve the production build and API on `0.0.0.0:$PORT` (`NODE_ENV=production`) |
| `npm run server` | Run the API server without setting `NODE_ENV=production` |
| `npm run test:engine` | Engine regression tests (determinism, scoring, clustering, evaluation) |

---

## How it works

### 1. Synthetic data generator (`server/generator.js`)

Creates six fictional banks (Meridian Trust, Northbridge, Cascadia, Atlas, Sovereign, Harborline) and 100–500 accounts: institution, customer, business/merchant and mule accounts. Across a 30-day window (01–30 Nov 2026) it produces normal customer flows, legitimate high-volume merchant hubs and planted mule patterns:

| Planted typology | Shape |
| --- | --- |
| **Funnel / consolidation** | Multiple senders fund a collector that rapidly forwards the consolidated balance |
| **Multi-hop layering** | Value-preserving chain of consecutive transfers across accounts |
| **Circular flow** | Directed loop of accounts returning funds to the originator |
| **Structuring / smurfing** | Deposits just below the reporting threshold, rapidly consolidated |

The generator also plants **hard-negative** businesses (high activity that looks pattern-like but is legitimate). Ground-truth account labels, planted clusters and pattern metadata are stored in `groundTruth` inside the dataset. The UI shows this composition only as dataset metadata.

### 2. Transaction graph (`server/engine/graph.js`)

- Nodes = accounts, edges = transactions (directed, carrying amount, timestamp, channel and originating bank).
- Computes weakly connected components, account-level aggregates and per-window behavioural features (rapid forwarding, structuring-band inflows, temporal amount-preserving chains, directed cycles).

### 3. Detection and explainable scoring (`server/engine/detection.js`)

Every account receives a **base score** from seven additive rules, each capped and paired with a human-readable explanation:

| Rule | Code | Max points |
| --- | --- | --- |
| Rapid pass-through | `RAPID_PASSTHROUGH` | 28 |
| Funnel convergence | `FUNNEL_CONVERGENCE` | 20 |
| Rapid distribution | `RAPID_DISTRIBUTION` | 14 |
| Multi-hop layering | `MULTI_HOP_LAYERING` | 24 |
| Circular flow | `CIRCULAR_FLOW` | 24 |
| Structuring-band inflows | `STRUCTURING_BAND` | 14 |
| Suspicious network linkage | `CLUSTER_LINK` | 12 |

- Behaviour rule points sum to `baseScore` (capped at 100).
- **Network context**: an account whose independent base score is at least 28 and that transacts directly with one or more high-signal anchors (base score ≥ 35) receives a link bonus of **8 / 10 / 12** (1 / 2 / 3+ anchors). Link context never manufactures risk on its own — without independent behaviour signal there is no bonus.
- `score = min(100, baseScore + clusterBonus)`.
- Risk bands come from settings: Low `< 35`, Medium `35–64`, High `≥ 65`; an account is **flagged** when `score ≥ flagThreshold` (default `50`).
- Legitimate merchant hubs are contextual nodes and are not flagged for volume; in the default dataset all merchant hubs score 0.

### 4. Suspicious clusters

- Flagged accounts are connected through actual transactions (direction ignored); connected components of **three or more** flagged accounts become clusters (`CL-01`, `CL-02`, …).
- Cluster network score = sum of capped components, capped at 100:
  - Member severity = `round(0.6 × max score + 0.3 × mean score)`
  - Network size, behavioural pattern diversity, internal flow density, cross-bank footprint.
- Every cluster dossier includes a rule-generated narrative, supporting evidence, component breakdown, member table, flow timeline and an inner/outer-ring flow map.
- Clusters use no ground-truth labels.

### 5. Evaluation (`evaluate` in `server/engine/detection.js`)

The only function that reads planted labels. It joins engine flags with generator ground truth at account level:

- Confusion matrix: TP, FP, FN, TN.
- Metrics: precision, recall (sensitivity), F1, false positive rate, specificity, accuracy.
- Recovery comparison for each planted cluster (detected cluster match, overlap, full/partial/missed status).
- Per-typology recall and an error panel explaining false positives and false negatives.

**Default dataset baseline (seed 42017, 240 accounts, 8 clusters, 5 merchants):**

| Quantity | Value |
| --- | --- |
| Accounts / transactions | 240 / 3,723 |
| Planted accounts / planted clusters | 44 / 8 |
| Flagged accounts | 45 (15 high, 30 medium) |
| Detected clusters | 8 (covering 44 flagged accounts) |
| TP / FP / FN / TN | 44 / 1 / 0 / 195 |
| Precision / recall / FPR / F1 | 97.8% / 100.0% / 0.51% / 0.989 |
| Cluster typologies | CL-01/02 circular (100), CL-03/04 smurfing (80, 79), CL-05/06 funnel (78, 76), CL-07/08 layering (70, 69) |

The single false positive is the deliberately planted hard-negative business `ACC-1084` (Tidewater Marketplace Ltd, score 72) — an unclustered legitimate business whose transaction pattern closely resembles layering.

### Default settings

| Setting | Default | Allowed range |
| --- | --- | --- |
| Rapid transfer window | 180 min | 15–720, step 15 |
| Layering chain window | 24 h | 2–72 |
| Circular flow window | 48 h | 2–120 |
| Minimum pass-through ratio | 0.65 | 0.50–0.95, step 0.05 |
| Minimum rapid-forwarded value | ₹12,000 | ₹2,500–₹1,00,000, step ₹500 |
| Reporting threshold | ₹10,000 | ₹5,000–₹25,000, step ₹500 |
| Structuring band floor | 0.90 | 0.80–0.98, step 0.01 |
| Medium band starts at | 35 | 20–55 |
| Flag threshold | 50 | 30–85 |
| High band starts at | 65 | 45–95 |

Cross-field invariants are enforced in both UI and API: `medium < flag ≤ high`.

---

## Application routes

| Route | Workspace |
| --- | --- |
| `/` | Overview: KPI strip, pipeline timings, priority clusters, risk distribution, evaluation summary, bank activity |
| `/transactions` | Transaction Explorer: server-side filtered/sorted/paginated ledger with detail drawer and CSV export (`?q=`, `?account=`) |
| `/network` | Network Analysis: interactive graph, filters, inspectors (`?account=ACC-xxxx&cluster=CL-01`) |
| `/clusters` | Suspicious Clusters: master-detail dossiers (`?cluster=CL-01`) |
| `/risk` | Risk Assessment: scoring model, rule catalogue, account register and dossier drawer (`?account=`, `?status=flagged`) |
| `/performance` | Detection Performance: ground-truth vs detected frame, confusion matrix, metrics, score histograms, planted-vs-detected comparison, error analysis |
| `/data` | Data Management: inline dataset generation, exports, generator ground-truth composition, pipeline log |
| `/settings` | Settings: detection parameters, impact preview, model summary, display preferences |

Global search (`⌘K` / `Ctrl+K`) jumps to accounts in the network graph, clusters in the dossier view, and transactions in the explorer.

---

## API overview

All endpoints return JSON except the exports.

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | Server health |
| `GET /api/overview` | Dataset summary, KPIs, risk bands, clusters, top accounts, banks, pipeline timings, evaluation summary, settings |
| `GET /api/graph` | Graph payload (nodes, edges, cluster hulls) with scope/filter parameters |
| `GET /api/transactions` | Server-side paginated/filtered/sorted transactions plus summary |
| `GET /api/accounts` | Account register with server-side filtering/sorting/pagination |
| `GET /api/accounts/:id` | Account detail: score, reasons, metrics, cluster link, counterparties, transactions |
| `GET /api/clusters`, `GET /api/clusters/:id` | Cluster list / full dossier (evidence, risk composition, members, timeline, flow map) |
| `GET /api/performance` | Evaluation payload, score distribution, cluster comparison, per-pattern rollup, errors |
| `GET /api/settings`, `PUT /api/settings` | Read settings/model/impact; validate, persist and re-score with partial updates |
| `POST /api/settings/reset` | Reset detection settings to defaults and re-score |
| `POST /api/dataset/generate` | Generate a dataset (`seed`, `accountCount`, `clusterCount`, `merchantCount`) and run the pipeline |
| `POST /api/pipeline/run` | Re-run graph, detection and evaluation on the current dataset |
| `GET /api/search?q=` | Global search across accounts, clusters and transactions |
| `GET /api/export/transactions.csv` | Transaction ledger CSV (includes risk scores/detection status, excludes ground truth) |
| `GET /api/export/dataset.json` | Full dataset, analysis and evaluation JSON snapshot |

State is persisted in `state.json` inside `MULENET_DATA_DIR` (default `data/`, schema-versioned).

---

## Project structure

```text
mulenet/
├── data/                     # runtime state directory (gitignored; override with MULENET_DATA_DIR)
├── scripts/
│   ├── dev.mjs               # runs API server + Vite together
│   └── engine-test.mjs       # engine regression tests
├── server/
│   ├── config.js             # banks, defaults, limits, rule catalogue
│   ├── generator.js          # deterministic synthetic data + ground truth
│   ├── validation.js         # settings and generation input validation
│   ├── store.js              # state persistence and pipeline execution
│   ├── presenters.js         # API payload builders
│   ├── index.js              # Express API + production static server
│   └── engine/
│       ├── graph.js          # graph construction and behavioural features
│       ├── detection.js      # scoring, clusters, evaluation
│       └── pipeline.js       # pipeline orchestration and timings
├── src/
│   ├── components/           # Layout, shared UI, GraphCanvas, AccountDetailPanel
│   ├── pages/                # eight workspace pages
│   ├── state/                # AppData (server state) and Preferences (local display prefs)
│   ├── lib/                  # API client, router, formatting, graph layout
│   ├── styles.css            # design system and page styles
│   ├── App.tsx, main.tsx, types.ts
├── index.html
├── public/favicon.svg          # static icon copied to dist/
├── render.yaml                # Render Blueprint (free Node web service)
├── vite.config.ts
└── package.json
```

**Stack:** Node ESM + Express 4 backend; React 19 + TypeScript + Vite 6 frontend; Canvas 2D graph renderer; `lucide-react` icons; IBM Plex Sans / Mono via Fontsource; custom CSS design system. No UI component framework, no charting/graph library, no database.

---

## Testing

```bash
npm run test:engine
```

Runs seven regression suites against the engine:

1. Generator determinism for identical seed/parameters.
2. Default baseline profile and documented metrics (240 accounts, 45 flags, 44 TP / 1 FP / 0 FN, 8 clusters and scores).
3. Legitimate merchant hubs never flagged for volume; hard negatives receive no cluster bonus.
4. Label isolation — scrambling ground-truth labels and planted clusters does not change a single score, flag or cluster.
5. Threshold sensitivity — raising the flag threshold reduces flags and keeps scoring/evaluation consistent.
6. Scale presets (100/3, 360/10, 500/12 accounts/clusters) satisfy all engine invariants and timing bounds.
7. Score distribution and per-pattern rollup consistency.

Manual QA checklist (covered during development with a headless Chrome run):

- Global search routes to account, cluster and transaction deep links.
- Network scope, risk/bank/cluster/amount filters, zoom/pan/fit, node & flow inspectors, cluster focus and label toggles.
- Cluster master-detail switching, member drawer, flow map and "Open in network graph".
- Transaction filtering, sorting, pagination, detail drawer and CSV export.
- Risk register filters, scoring model catalogue, dossier drawer and settings hand-off.
- Performance confusion matrix, cluster links, error account links and histogram.
- Dataset generation from both the topbar modal and the Data page form, pipeline re-run, JSON/CSV exports.
- Settings validation, save & re-score, discard, reset to defaults.
- Responsive layout at 1600, 1280, 1024, 768 and 390 px widths, including the off-canvas navigation drawer.

---

## Notes and design decisions

- **Prioritisation, not probability.** Risk scores rank accounts for analyst review. A score of 72 is not "72% fraud"; it means the account sits above the flag threshold on additive, auditable rules.
- **Volume is not suspicion.** High-volume merchant hubs are included to test that the rules distinguish commercial throughput from mule behaviour; they carry zero risk score and are shown as context on the graph.
- **Detection/evaluation separation.** `detect()` receives only the transaction graph and settings. `evaluate()` is the sole consumer of ground-truth labels, which keeps the reported metrics an honest check of detection performance.
- **Graph is display-only.** Graph filters (scope, bank, risk, cluster, minimum flow) change what is rendered and never change stored scores.
- **Server-side computation.** Filtering, sorting, pagination and search are handled by the API; the frontend does not mock or synthesise data.
- **Display preferences** (default page size, default network scope, flow amount labels, account ID labels) are stored in `localStorage`; detection settings are stored server-side in `data/state.json`.
