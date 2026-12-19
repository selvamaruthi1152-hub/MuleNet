/**
 * Pipeline orchestrator: dataset generation (optional) → transaction graph →
 * detection & risk scoring → evaluation. Timings come from actual execution.
 */

import { performance } from 'node:perf_hooks';
import { MODEL_VERSION } from '../config.js';
import { buildGraph } from './graph.js';
import { detect, evaluate } from './detection.js';

let runCounter = 0;

function newRunId(now) {
  runCounter += 1;
  const stamp = now.replace(/[-:.TZ]/g, '').slice(0, 14);
  return `RUN-${stamp}-${String(runCounter).padStart(2, '0')}`;
}

export function runPipeline({ dataset, settings, generationMs = 0, datasetCached = false }) {
  const runAt = new Date().toISOString();

  const tGraph = performance.now();
  const graph = buildGraph(dataset, settings);
  const graphMs = performance.now() - tGraph;

  const tDetect = performance.now();
  const detection = detect(graph, settings);
  const detectMs = performance.now() - tDetect;

  const tEval = performance.now();
  const evaluation = evaluate(dataset, detection);
  const evalMs = performance.now() - tEval;

  const round = (n) => Math.max(0.1, Math.round(n * 10) / 10);
  const pipeline = [
    {
      key: 'generate',
      label: 'Synthetic dataset',
      status: datasetCached ? 'cached' : 'complete',
      durationMs: datasetCached ? 0 : round(generationMs),
      detail: datasetCached
        ? 'Existing dataset reused · ground truth labels preserved'
        : `${dataset.accounts.length} accounts · ${dataset.transactions.length} transactions`,
    },
    {
      key: 'graph',
      label: 'Transaction graph',
      status: 'complete',
      durationMs: round(graphMs),
      detail: `${graph.stats.nodeCount} nodes · ${graph.stats.edgeCount} edges · ${graph.components.length} component${graph.components.length === 1 ? '' : 's'}`,
    },
    {
      key: 'detect',
      label: 'Detection & risk scoring',
      status: 'complete',
      durationMs: round(detectMs),
      detail: `${detection.summary.flaggedAccounts} flagged · ${detection.summary.clusters} clusters · ${MODEL_VERSION}`,
    },
    {
      key: 'evaluate',
      label: 'Evaluation against labels',
      status: 'complete',
      durationMs: round(evalMs),
      detail: `TP ${evaluation.counts.tp} · FP ${evaluation.counts.fp} · FN ${evaluation.counts.fn} · TN ${evaluation.counts.tn}`,
    },
  ];

  return {
    runId: newRunId(runAt),
    runAt,
    modelVersion: MODEL_VERSION,
    settings: { ...settings },
    graphStats: {
      nodeCount: graph.stats.nodeCount,
      edgeCount: graph.stats.edgeCount,
      connectedComponents: graph.stats.connectedComponents,
      largestComponent: graph.stats.largestComponent,
      largestComponentShare: graph.stats.largestComponentShare,
      crossBankTransactions: graph.stats.crossBankTransactions,
      crossBankShare: graph.stats.crossBankShare,
      totalValue: graph.stats.totalValue,
      averageTransaction: graph.stats.averageTransaction,
      cycleCount: graph.cycles.length,
      flaggedNonClustered: detection.flaggedIds.length - detection.summary.clusteredAccounts,
    },
    detection,
    evaluation,
    pipeline,
    totalDurationMs: round(pipeline.reduce((s, p) => s + p.durationMs, 0)),
  };
}
