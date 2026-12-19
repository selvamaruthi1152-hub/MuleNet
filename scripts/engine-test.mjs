/**
 * Engine regression tests for MuleNet.
 *
 * Verifies determinism, graph construction, explainable scoring invariants,
 * cluster formation, ground-truth isolation and evaluation joins against the
 * synthetic generator. Run with: npm run test:engine
 */

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { DEFAULT_DATA_CONFIG, DEFAULT_SETTINGS, RULE_CATALOG, RULE_MAX_POINTS } from '../server/config.js';
import { generateDataset } from '../server/generator.js';
import { buildGraph } from '../server/engine/graph.js';
import { detect } from '../server/engine/detection.js';
import { runPipeline } from '../server/engine/pipeline.js';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

function approx(actual, expected, tolerance = 1e-4) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} ≈ ${expected} (±${tolerance})`);
}

function run(config, settings = DEFAULT_SETTINGS) {
  const t0 = performance.now();
  const dataset = generateDataset(config);
  const genMs = performance.now() - t0;
  const result = runPipeline({ dataset, settings, generationMs: genMs });
  return { dataset, result, totalMs: performance.now() - t0 };
}

const VALID_RULE_CODES = new Set(RULE_CATALOG.map((r) => r.code));
const VALID_BONUSES = new Set([0, 8, 10, 12]);

/** Assertions that must hold for every generated dataset and settings set. */
function assertEngineInvariants({ dataset, result }, settings) {
  const { detection, evaluation, graphStats } = result;
  const scores = detection.accountScores;
  const accountIds = new Set(dataset.accounts.map((a) => a.id));

  // ── Graph ────────────────────────────────────────────────────────────────
  assert.equal(graphStats.nodeCount, dataset.accounts.length, 'graph nodes = accounts');
  assert.equal(graphStats.edgeCount, dataset.transactions.length, 'graph edges = transactions');
  assert.ok(graphStats.connectedComponents >= 1, 'at least one connected component');

  // ── Account scores ───────────────────────────────────────────────────────
  assert.equal(Object.keys(scores).length, dataset.accounts.length, 'every account is scored');
  for (const acct of dataset.accounts) {
    const s = scores[acct.id];
    assert.ok(s, `missing score for ${acct.id}`);
    assert.ok(Number.isInteger(s.score) && s.score >= 0 && s.score <= 100, `score bounds ${acct.id}: ${s.score}`);
    assert.ok(Number.isInteger(s.baseScore) && s.baseScore >= 0 && s.baseScore <= 100, `base score bounds ${acct.id}`);
    assert.ok(VALID_BONUSES.has(s.clusterBonus), `unexpected cluster bonus ${s.clusterBonus} for ${acct.id}`);

    // Band and flag derive strictly from the configured thresholds.
    const expectedBand = s.score >= settings.highThreshold ? 'high' : s.score >= settings.mediumThreshold ? 'medium' : 'low';
    assert.equal(s.band, expectedBand, `band mismatch for ${acct.id}`);
    assert.equal(s.flagged, s.score >= settings.flagThreshold, `flag mismatch for ${acct.id}`);
    assert.equal(detection.flaggedIds.includes(acct.id), s.flagged, `flaggedIds mismatch for ${acct.id}`);

    // Explainable additive scoring: base = capped sum of behaviour rules (+ non-link bonus points).
    // Cluster link points are carried inside reasons while baseScore excludes the network link bonus.
    let behaviourSum = 0;
    let linkReasonPoints = 0;
    for (const r of s.reasons) {
      assert.ok(VALID_RULE_CODES.has(r.code), `unknown rule code ${r.code} on ${acct.id}`);
      assert.ok(Number.isInteger(r.points) && r.points > 0, `rule points invalid ${r.code} on ${acct.id}`);
      assert.ok(r.points <= RULE_MAX_POINTS[r.code], `rule points exceed cap ${r.code} on ${acct.id}`);
      assert.ok(typeof r.label === 'string' && r.label.length > 0, `missing rule label ${r.code}`);
      assert.ok(typeof r.detail === 'string' && r.detail.length > 10, `missing rule detail ${r.code}`);
      if (r.code === 'CLUSTER_LINK') linkReasonPoints += r.points;
      else behaviourSum += r.points;
    }
    assert.equal(s.baseScore, Math.min(100, behaviourSum), `baseScore not reconciled for ${acct.id}`);
    assert.equal(s.score, Math.min(100, s.baseScore + s.clusterBonus), `total score not reconciled for ${acct.id}`);
    assert.equal(linkReasonPoints, s.clusterBonus, `link reason points mismatch on ${acct.id}`);
    if (s.clusterBonus > 0) {
      assert.ok(s.baseScore >= 28, `cluster bonus below eligibility floor on ${acct.id}`);
    }
    if (s.clusterId) {
      assert.ok(s.flagged, `unflagged account ${acct.id} assigned to a cluster`);
      assert.ok(Number.isInteger(s.clusterScore) && s.clusterScore >= 0 && s.clusterScore <= 100, `clusterScore invalid on ${acct.id}`);
    } else {
      assert.equal(s.clusterScore, null, `clusterScore without clusterId on ${acct.id}`);
    }
    if (s.flagged) {
      assert.ok(s.reasons.length > 0, `flagged account ${acct.id} has no reasons`);
      assert.ok(s.reasons.some((r) => r.code !== 'CLUSTER_LINK'), `flagged account ${acct.id} only has cluster-link points`);
    }
  }

  // ── Clusters ─────────────────────────────────────────────────────────────
  const seenMembers = new Set();
  let prevScore = Infinity;
  detection.clusters.forEach((c, i) => {
    assert.equal(c.id, `CL-${String(i + 1).padStart(2, '0')}`, 'cluster IDs are sequential');
    assert.ok(c.memberAccountIds.length >= 3, `${c.id} has fewer than 3 members`);
    assert.equal(c.flaggedAccountCount, c.memberAccountIds.length, `${c.id} member count mismatch`);
    assert.ok(c.networkScore >= 0 && c.networkScore <= 100, `${c.id} network score bounds`);
    assert.ok(c.networkScore <= prevScore, 'clusters sorted by network score descending');
    prevScore = c.networkScore;

    const rawSum = c.riskReasons.reduce((sum, r) => sum + r.points, 0);
    assert.equal(c.rawNetworkScore, rawSum, `${c.id} raw network score = sum of components`);
    assert.equal(c.networkScore, Math.min(100, rawSum), `${c.id} network score capped at 100`);
    const expectedBand = c.networkScore >= settings.highThreshold ? 'high' : c.networkScore >= settings.flagThreshold ? 'medium' : 'low';
    assert.equal(c.band, expectedBand, `${c.id} band mismatch`);

    for (const id of c.memberAccountIds) {
      assert.ok(accountIds.has(id), `${c.id} references unknown account ${id}`);
      assert.ok(!seenMembers.has(id), `account ${id} appears in two clusters`);
      seenMembers.add(id);
      const s = scores[id];
      assert.ok(s.flagged, `${c.id} member ${id} is not flagged`);
      assert.equal(s.clusterId, c.id, `${id} clusterId mismatch`);
      assert.equal(s.clusterScore, c.networkScore, `${id} clusterScore mismatch`);
    }
  });
  assert.equal(detection.summary.clusters, detection.clusters.length, 'summary cluster count');
  assert.equal(detection.summary.flaggedAccounts, detection.flaggedIds.length, 'summary flagged count');
  assert.equal(detection.summary.clusteredAccounts, seenMembers.size, 'summary clustered count');

  // ── Evaluation ───────────────────────────────────────────────────────────
  const { counts, metrics } = evaluation;
  const labels = dataset.groundTruth.accountLabels;
  assert.equal(counts.totalAccounts, dataset.accounts.length, 'evaluation total');
  assert.equal(counts.tp + counts.fp + counts.fn + counts.tn, counts.totalAccounts, 'confusion totals');
  assert.equal(counts.tp + counts.fn, counts.actualPlanted, 'actual planted = TP + FN');
  assert.equal(counts.fp + counts.tn, counts.actualLegitimate, 'actual legitimate = FP + TN');
  assert.equal(counts.positivePredictions, counts.tp + counts.fp, 'positive predictions = TP + FP');
  assert.equal(counts.tp + counts.fp, detection.summary.flaggedAccounts, 'flagged = TP + FP');

  // Recompute the confusion matrix independently from labels and scores.
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const acct of dataset.accounts) {
    const planted = !!labels[acct.id]?.planted;
    const flagged = scores[acct.id].flagged;
    if (planted && flagged) tp++;
    else if (!planted && flagged) fp++;
    else if (planted && !flagged) fn++;
    else tn++;
  }
  assert.deepEqual([tp, fp, fn, tn], [counts.tp, counts.fp, counts.fn, counts.tn], 'counts match raw join');

  approx(metrics.precision, counts.tp + counts.fp > 0 ? counts.tp / (counts.tp + counts.fp) : 0);
  approx(metrics.recall, counts.tp + counts.fn > 0 ? counts.tp / (counts.tp + counts.fn) : 0);
  approx(metrics.fpr, counts.fp + counts.tn > 0 ? counts.fp / (counts.fp + counts.tn) : 0);
  approx(metrics.accuracy, counts.totalAccounts > 0 ? (counts.tp + counts.tn) / counts.totalAccounts : 0);
  approx(metrics.f1, metrics.precision + metrics.recall > 0 ? (2 * metrics.precision * metrics.recall) / (metrics.precision + metrics.recall) : 0);

  assert.equal(evaluation.errors.falsePositives.length, counts.fp, 'FP error list length');
  assert.equal(evaluation.errors.falseNegatives.length, counts.fn, 'FN error list length');
  for (const e of evaluation.errors.falsePositives) {
    assert.equal(scores[e.accountId].flagged, true, 'FP entry is flagged');
    assert.equal(!!labels[e.accountId]?.planted, false, 'FP entry is not planted');
  }
  for (const e of evaluation.errors.falseNegatives) {
    assert.equal(scores[e.accountId].flagged, false, 'FN entry is not flagged');
    assert.equal(!!labels[e.accountId]?.planted, true, 'FN entry is planted');
  }

  assert.equal(evaluation.clusterComparison.length, dataset.groundTruth.clusters.length, 'comparison covers planted clusters');
  for (const cmp of evaluation.clusterComparison) {
    assert.ok(['full', 'partial', 'missed'].includes(cmp.status), `invalid recovery status ${cmp.status}`);
    assert.ok(cmp.overlapWithDetected <= cmp.plantedAccounts, 'overlap cannot exceed planted size');
    assert.ok(cmp.flaggedAccounts >= 0 && cmp.flaggedAccounts <= cmp.plantedAccounts, 'flagged planted accounts bounds');
    const expectedStatus = cmp.flaggedAccounts === 0 ? 'missed' : cmp.flaggedAccounts === cmp.plantedAccounts && cmp.matchedDetectedClusterId ? 'full' : 'partial';
    assert.equal(cmp.status, expectedStatus, `recovery status mismatch for ${cmp.plantedClusterId}`);
    if (cmp.matchedDetectedClusterId) {
      assert.ok(detection.clusters.some((c) => c.id === cmp.matchedDetectedClusterId), 'matched cluster must exist');
      assert.ok(cmp.overlapWithDetected > 0, 'matched cluster must overlap');
    }
  }
  assert.deepEqual(
    evaluation.byPattern.map((p) => p.patternType).sort(),
    [...new Set(dataset.groundTruth.clusters.map((c) => c.patternType))].sort(),
    'byPattern covers every planted typology',
  );
  for (const p of evaluation.byPattern) {
    assert.equal(p.plantedClusters, dataset.groundTruth.clusters.filter((c) => c.patternType === p.patternType).length, `${p.patternType} cluster count`);
  }
}

// ── Tests ──────────────────────────────────────────────────────────────────

test('generator is deterministic for identical seed and parameters', () => {
  const a = generateDataset({ seed: 42017, accountCount: 240, clusterCount: 8, merchantCount: 5 });
  const b = generateDataset({ seed: 42017, accountCount: 240, clusterCount: 8, merchantCount: 5 });
  assert.deepEqual(a.accounts, b.accounts);
  assert.deepEqual(a.transactions, b.transactions);
  assert.deepEqual(a.groundTruth, b.groundTruth);
  const c = generateDataset({ seed: 42018, accountCount: 240, clusterCount: 8, merchantCount: 5 });
  assert.notDeepEqual(a.transactions.slice(0, 25), c.transactions.slice(0, 25));
});

test('default baseline dataset matches documented profile and metrics', () => {
  const runA = run(DEFAULT_DATA_CONFIG);
  const runB = run(DEFAULT_DATA_CONFIG);
  const { dataset, result } = runA;
  const { detection, evaluation } = result;

  assert.equal(dataset.seed, 42017);
  assert.equal(dataset.accounts.length, 240);
  assert.equal(dataset.transactions.length, 3723);
  assert.equal(dataset.groundTruth.plantedAccountCount, 44);
  assert.equal(dataset.groundTruth.clusters.length, 8);
  assert.equal(new Set(dataset.accounts.map((a) => a.bankCode)).size, 6);
  assert.equal(dataset.accounts.filter((a) => a.type === 'merchant').length, 5);

  assert.deepEqual(evaluation.counts, {
    totalAccounts: 240,
    positivePredictions: 45,
    actualPlanted: 44,
    actualLegitimate: 196,
    tp: 44,
    fp: 1,
    fn: 0,
    tn: 195,
  });
  assert.equal(detection.summary.flaggedAccounts, 45);
  assert.equal(detection.summary.highRiskAccounts, 15);
  assert.equal(detection.summary.mediumRiskAccounts, 30);
  assert.equal(detection.summary.clusters, 8);
  assert.equal(detection.summary.clusteredAccounts, 44);
  approx(evaluation.metrics.precision, 44 / 45);
  approx(evaluation.metrics.recall, 1);
  approx(evaluation.metrics.fpr, 1 / 196);
  approx(evaluation.metrics.f1, (2 * (44 / 45) * 1) / ((44 / 45) + 1));

  const clusterProfile = detection.clusters.map((c) => [c.id, c.classification.key, c.networkScore]);
  assert.deepEqual(clusterProfile, [
    ['CL-01', 'circular', 100],
    ['CL-02', 'circular', 100],
    ['CL-03', 'smurfing', 80],
    ['CL-04', 'smurfing', 79],
    ['CL-05', 'funnel', 78],
    ['CL-06', 'funnel', 76],
    ['CL-07', 'layering', 70],
    ['CL-08', 'layering', 69],
  ]);

  // Determinism of scoring and clustering for the same inputs.
  assert.deepEqual(detection.accountScores, runB.result.detection.accountScores);
  assert.deepEqual(detection.clusters, runB.result.detection.clusters);
  assert.deepEqual(evaluation.counts, runB.result.evaluation.counts);

  // The single false positive is the hard-negative business, not a merchant hub.
  assert.equal(evaluation.errors.falsePositives.length, 1);
  assert.equal(evaluation.errors.falsePositives[0].accountId, 'ACC-1084');
  assert.equal(evaluation.errors.falsePositives[0].score, 72);
  assert.equal(evaluation.errors.falsePositives[0].type, 'business');

  // Every planted cluster is recovered in full with account overlap.
  for (const cmp of evaluation.clusterComparison) {
    assert.equal(cmp.status, 'full', `${cmp.plantedClusterId} not fully recovered`);
    assert.equal(cmp.overlapWithDetected, cmp.plantedAccounts, `${cmp.plantedClusterId} overlap mismatch`);
    assert.ok(cmp.matchedDetectedClusterId, `${cmp.plantedClusterId} unmatched`);
  }

  assertEngineInvariants(runA, DEFAULT_SETTINGS);
});

test('legitimate merchant hubs are not flagged for volume', () => {
  const { dataset, result } = run(DEFAULT_DATA_CONFIG);
  const merchants = dataset.accounts.filter((a) => a.type === 'merchant');
  assert.equal(merchants.length, 5);
  for (const m of merchants) {
    const s = result.detection.accountScores[m.id];
    assert.equal(s.flagged, false, `merchant ${m.id} flagged`);
    assert.equal(s.score, 0, `merchant ${m.id} score ${s.score}`);
    assert.equal(s.reasons.length, 0, `merchant ${m.id} has risk reasons`);
    assert.ok(!result.detection.flaggedIds.includes(m.id), `merchant ${m.id} in flaggedIds`);
  }
  // Hard-negative businesses are scored, but do not receive cluster linkage.
  for (const id of dataset.groundTruth.hardNegativeAccountIds) {
    const s = result.detection.accountScores[id];
    assert.equal(s.clusterBonus, 0, `hard negative ${id} received cluster bonus`);
    assert.equal(s.clusterId, null, `hard negative ${id} assigned to cluster`);
  }
});

test('detection never reads ground-truth labels', () => {
  const dataset = generateDataset(DEFAULT_DATA_CONFIG);
  const original = detect(buildGraph(dataset, DEFAULT_SETTINGS), DEFAULT_SETTINGS);

  // Flip every planted label and drop planted clusters before building the graph.
  const scrambled = structuredClone(dataset);
  for (const id of Object.keys(scrambled.groundTruth.accountLabels)) {
    scrambled.groundTruth.accountLabels[id] = { ...scrambled.groundTruth.accountLabels[id], planted: false, patternType: null, plantedClusterId: null };
  }
  scrambled.groundTruth.clusters = [];
  scrambled.groundTruth.plantedAccountCount = 0;
  scrambled.groundTruth.hardNegativeAccountIds = [];
  scrambled.groundTruth.patternCounts = {};
  const after = detect(buildGraph(scrambled, DEFAULT_SETTINGS), DEFAULT_SETTINGS);

  assert.deepEqual(after.accountScores, original.accountScores);
  assert.deepEqual(after.clusters, original.clusters);
  assert.deepEqual(after.flaggedIds, original.flaggedIds);
  assert.deepEqual(after.summary, original.summary);
});

test('higher flag threshold reduces flags and re-scores consistently', () => {
  const dataset = generateDataset(DEFAULT_DATA_CONFIG);
  const baseline = runPipeline({ dataset, settings: DEFAULT_SETTINGS });
  const stricterSettings = { ...DEFAULT_SETTINGS, mediumThreshold: 40, flagThreshold: 70, highThreshold: 80 };
  const stricter = runPipeline({ dataset, settings: stricterSettings });
  assert.ok(stricter.detection.summary.flaggedAccounts < baseline.detection.summary.flaggedAccounts, 'stricter threshold should flag fewer accounts');
  assert.ok(stricter.detection.summary.clusters <= baseline.detection.summary.clusters, 'stricter threshold should not create clusters');
  assert.equal(stricter.detection.summary.highRiskAccounts + stricter.detection.summary.mediumRiskAccounts + stricter.detection.summary.lowRiskAccounts, dataset.accounts.length);
  assertEngineInvariants({ dataset, result: stricter }, stricterSettings);
});

test('scale presets satisfy all engine invariants', () => {
  const configs = [
    { seed: 1, accountCount: 100, clusterCount: 3, merchantCount: 3 },
    { seed: 42018, accountCount: 360, clusterCount: 10, merchantCount: 6 },
    { seed: 42019, accountCount: 500, clusterCount: 12, merchantCount: 8 },
  ];
  for (const cfg of configs) {
    const { dataset, result, totalMs } = run(cfg);
    assert.equal(dataset.accounts.length, cfg.accountCount);
    assert.equal(dataset.groundTruth.clusters.length, cfg.clusterCount);
    assert.equal(dataset.accounts.filter((a) => a.type === 'merchant').length, cfg.merchantCount);
    assert.ok(result.detection.summary.flaggedAccounts > 0, `no flags for ${JSON.stringify(cfg)}`);
    assert.ok(result.detection.summary.flaggedAccounts < cfg.accountCount / 2, 'engine should not flag most of the ledger');
    assert.ok(result.detection.summary.clusters >= 1, `no clusters for ${JSON.stringify(cfg)}`);
    assert.ok(result.detection.summary.clusters <= cfg.clusterCount, 'detected clusters exceed planted count');
    assert.ok(result.evaluation.counts.fn <= 2, `too many false negatives for ${JSON.stringify(cfg)}: ${result.evaluation.counts.fn}`);
    assert.ok(totalMs < 5000, `pipeline too slow for ${JSON.stringify(cfg)}: ${totalMs.toFixed(0)}ms`);
    for (const m of dataset.accounts.filter((a) => a.type === 'merchant')) {
      assert.equal(result.detection.accountScores[m.id].flagged, false, `merchant flagged in ${JSON.stringify(cfg)}`);
    }
    assertEngineInvariants({ dataset, result }, DEFAULT_SETTINGS);
  }
});

test('score distributions and pattern rollups are internally consistent', () => {
  const { dataset, result } = run(DEFAULT_DATA_CONFIG);
  const { scoreDistribution, byPattern } = result.evaluation;
  assert.equal(scoreDistribution.bins.length, 10);
  assert.equal(scoreDistribution.planted.length, 10);
  assert.equal(scoreDistribution.legitimate.length, 10);
  assert.equal(scoreDistribution.planted.reduce((a, b) => a + b, 0), dataset.groundTruth.plantedAccountCount);
  assert.equal(scoreDistribution.legitimate.reduce((a, b) => a + b, 0), dataset.accounts.length - dataset.groundTruth.plantedAccountCount);
  const totalPlantedFlagged = byPattern.reduce((sum, p) => sum + p.flaggedAccounts, 0);
  assert.equal(totalPlantedFlagged, dataset.groundTruth.plantedAccountCount, 'planted rollup should sum to planted accounts (zero FN baseline)');
  const totalPatternAccounts = byPattern.reduce((sum, p) => sum + p.plantedAccounts, 0);
  assert.equal(totalPatternAccounts, dataset.groundTruth.plantedAccountCount, 'pattern account rollup mismatch');
  assert.equal(byPattern.reduce((sum, p) => sum + p.fullyDetectedClusters, 0), dataset.groundTruth.clusters.length, 'fully detected cluster rollup');
  for (const p of byPattern) {
    approx(p.accountRecall, p.plantedAccounts > 0 ? p.flaggedAccounts / p.plantedAccounts : 0);
  }
});

// ── Runner ─────────────────────────────────────────────────────────────────

let passed = 0;
const failures = [];
for (const t of tests) {
  try {
    await t.fn();
    passed++;
    console.log(`  PASS  ${t.name}`);
  } catch (err) {
    failures.push({ name: t.name, err });
    console.log(`  FAIL  ${t.name}`);
  }
}
console.log(`\n${passed}/${tests.length} engine tests passed`);
if (failures.length) {
  for (const f of failures) {
    console.error(`\n✗ ${f.name}\n${f.err?.stack || f.err}`);
  }
  process.exit(1);
}
