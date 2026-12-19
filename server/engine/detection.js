/**
 * Rule-based + graph-based detection, risk scoring, network clustering and
 * evaluation. Ground-truth labels are consumed only by `evaluate()`.
 */

import { RULE_CATALOG, RULE_MAX_POINTS, MODEL_VERSION } from '../config.js';
import { PATTERN_META } from '../generator.js';

const RULE_LABELS = Object.fromEntries(RULE_CATALOG.map((r) => [r.code, r.label]));

// A counterparty is treated as an independent signal anchor at this base score.
const CLUSTER_ANCHOR_SCORE = 35;
// Only accounts with meaningful independent signal can receive a cluster-link bonus.
const CLUSTER_ELIGIBLE_SCORE = 28;
const MIN_CLUSTER_SIZE = 3;

export const CLUSTER_PARAMS = {
  anchorScore: CLUSTER_ANCHOR_SCORE,
  eligibleScore: CLUSTER_ELIGIBLE_SCORE,
  minSize: MIN_CLUSTER_SIZE,
};

const BEHAVIOURAL_CODES = new Set([
  'RAPID_PASSTHROUGH',
  'FUNNEL_CONVERGENCE',
  'RAPID_DISTRIBUTION',
  'MULTI_HOP_LAYERING',
  'CIRCULAR_FLOW',
  'STRUCTURING_BAND',
]);

function clampScore(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function money(n) {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function pct(ratio) {
  return `${Math.round(ratio * 100)}%`;
}

function duration(ms) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 48) return m ? `${h}h ${m}m` : `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function makeReason(code, points, detail) {
  return { code, label: RULE_LABELS[code], points, detail };
}

function computeBaseReasons(m, settings) {
  const reasons = [];
  const rapidGate = m.rapidForwarded >= settings.minRapidValue && m.rapidRatio >= settings.passThroughRatio;
  const windowLabel = `${settings.rapidWindowMinutes} min`;

  // ── Rapid pass-through ────────────────────────────────────────────────────
  if (rapidGate) {
    let pts = m.rapidRatio >= 0.85 ? 26 : m.rapidRatio >= 0.75 ? 22 : 18;
    if (m.rapidForwarded >= 25_000) pts += 2;
    if (m.rapidForwarded >= 60_000) pts += 2;
    pts = Math.min(pts, RULE_MAX_POINTS.RAPID_PASSTHROUGH);
    reasons.push(
      makeReason(
        'RAPID_PASSTHROUGH',
        pts,
        `${pct(m.rapidRatio)} of ${money(m.totalIn)} received was forwarded within ${windowLabel} (${money(m.rapidForwarded)} moved rapidly).`,
      ),
    );
  }

  // ── Funnel convergence ────────────────────────────────────────────────────
  // Many distinct senders + rapid onward movement. High volume alone is not
  // enough: retained balances (e.g. merchants, payroll) fail the rapid gate.
  const funnelGate =
    m.uniqueSenders >= 3 &&
    m.rapidForwarded >= settings.minRapidValue &&
    m.rapidRatio >= Math.max(0.5, settings.passThroughRatio - 0.1);
  if (funnelGate) {
    let pts = m.uniqueSenders >= 5 ? 18 : m.uniqueSenders === 4 ? 16 : 14;
    if (m.rapidForwarded >= 50_000) pts += 2;
    pts = Math.min(pts, RULE_MAX_POINTS.FUNNEL_CONVERGENCE);
    reasons.push(
      makeReason(
        'FUNNEL_CONVERGENCE',
        pts,
        `${m.uniqueSenders} distinct senders funded the account; ${pct(m.rapidRatio)} of the balance was consolidated and forwarded within ${windowLabel}.`,
      ),
    );
  }

  // ── Rapid distribution ────────────────────────────────────────────────────
  const materialLegs = m.rapidRecipients.filter((r) => r.value >= Math.max(1000, m.rapidForwarded * 0.05));
  if (rapidGate && materialLegs.length >= 2) {
    const pts = Math.min(RULE_MAX_POINTS.RAPID_DISTRIBUTION, 14);
    reasons.push(
      makeReason(
        'RAPID_DISTRIBUTION',
        pts,
        `Rapidly split ${money(m.rapidForwarded)} across ${materialLegs.length} distinct receivers within ${windowLabel}.`,
      ),
    );
  }

  // ── Multi-hop layering chain ──────────────────────────────────────────────
  if (m.chainDepth >= 2) {
    const pts = m.chainDepth >= 5 ? 24 : m.chainDepth === 4 ? 21 : m.chainDepth === 3 ? 18 : 14;
    reasons.push(
      makeReason(
        'MULTI_HOP_LAYERING',
        Math.min(pts, RULE_MAX_POINTS.MULTI_HOP_LAYERING),
        `Forwarded funds along a ${m.chainDepth}-transfer temporal chain within ${duration(m.chainSpanMs || 0)}; value preserved across hops.`,
      ),
    );
  }

  // ── Circular flow ─────────────────────────────────────────────────────────
  if (m.maxCycleLength >= 3 && m.cycle) {
    const pts = Math.min(RULE_MAX_POINTS.CIRCULAR_FLOW, m.maxCycleLength >= 5 ? 24 : 20);
    reasons.push(
      makeReason(
        'CIRCULAR_FLOW',
        pts,
        `Funds returned to the originating account around a ${m.maxCycleLength}-account loop in ${duration(m.cycle.spanMs)}.`,
      ),
    );
  }

  // ── Structuring-band inflows ──────────────────────────────────────────────
  const structGate =
    m.structInCount >= 2 &&
    m.rapidForwarded >= settings.minRapidValue * 0.5 &&
    m.rapidRatio >= Math.max(0.45, settings.passThroughRatio - 0.2);
  if (structGate) {
    const pts = Math.min(RULE_MAX_POINTS.STRUCTURING_BAND, m.structInCount >= 4 ? 14 : m.structInCount === 3 ? 11 : 6);
    const low = settings.structuringThreshold * settings.structuringBandRatio;
    reasons.push(
      makeReason(
        'STRUCTURING_BAND',
        pts,
        `${m.structInCount} incoming deposits from ${m.structInSenders} senders (${money(m.structInValue)}) landed in the ${money(low)}–${money(settings.structuringThreshold)} band just below the reporting threshold.`,
      ),
    );
  }

  return reasons;
}

/**
 * Score every account, then apply cluster-link bonuses and group flagged
 * accounts into suspicious connected components.
 */
export function detect(graph, settings) {
  const { accounts, nodes, outEdges, inEdges, txs } = graph;
  const ids = [...nodes.keys()];

  // Phase 1: independent, account-level behaviour score.
  const base = {};
  const baseScore = {};
  for (const id of ids) {
    const reasons = computeBaseReasons(accounts[id], settings);
    base[id] = reasons;
    baseScore[id] = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
  }

  // Phase 2: network-context bonus. Built strictly from edge topology and
  // independent base scores; no labels are referenced.
  const neighbours = new Map(ids.map((id) => [id, new Set()]));
  for (const t of txs) {
    neighbours.get(t.senderId).add(t.receiverId);
    neighbours.get(t.receiverId).add(t.senderId);
  }

  const accountScores = {};
  const flaggedIds = [];
  for (const id of ids) {
    const reasons = [...base[id]];
    let bonus = 0;
    let linkDetail = '';
    if (baseScore[id] >= CLUSTER_ELIGIBLE_SCORE) {
      const anchors = [...neighbours.get(id)].filter((nb) => baseScore[nb] >= CLUSTER_ANCHOR_SCORE);
      if (anchors.length >= 1) {
        bonus = anchors.length === 1 ? 8 : anchors.length === 2 ? 10 : 12;
        bonus = Math.min(bonus, RULE_MAX_POINTS.CLUSTER_LINK);
        const transferCount = txs.filter(
          (t) => (t.senderId === id && anchors.includes(t.receiverId)) || (t.receiverId === id && anchors.includes(t.senderId)),
        ).length;
        linkDetail = `Directly transacts with ${anchors.length} other high-signal account${anchors.length > 1 ? 's' : ''} (${transferCount} transfer${transferCount > 1 ? 's' : ''}); coordinated network behaviour raises the account score.`;
        reasons.push(makeReason('CLUSTER_LINK', bonus, linkDetail));
      }
    }
    const score = Math.min(100, baseScore[id] + bonus);
    const band = score >= settings.highThreshold ? 'high' : score >= settings.mediumThreshold ? 'medium' : 'low';
    const flagged = score >= settings.flagThreshold;
    const agg = accounts[id];
    accountScores[id] = {
      accountId: id,
      score,
      baseScore: baseScore[id],
      clusterBonus: bonus,
      band,
      flagged,
      reasons,
      featureSummary: {
        totalIn: agg.totalIn,
        totalOut: agg.totalOut,
        uniqueSenders: agg.uniqueSenders,
        uniqueReceivers: agg.uniqueReceivers,
        rapidForwarded: agg.rapidForwarded,
        rapidRatio: Number(agg.rapidRatio.toFixed(4)),
        rapidRecipients: agg.rapidRecipients.length,
        rapidRecipientIds: agg.rapidRecipients.map((r) => r.id),
        structInCount: agg.structInCount,
        structInValue: agg.structInValue,
        structInSenders: agg.structInSenders,
        chainDepth: agg.chainDepth,
        chainSpanMs: agg.chainSpanMs,
        maxCycleLength: agg.maxCycleLength,
        cycleSpanMs: agg.cycle ? agg.cycle.spanMs : 0,
        componentId: agg.componentId,
      },
    };
    if (flagged) flaggedIds.push(id);
  }

  // Phase 3: suspicious clusters = connected components of flagged accounts
  // linked by actual transactions (direction ignored), minimum size 3.
  const flaggedSet = new Set(flaggedIds);
  const flaggedAdj = new Map(flaggedIds.map((id) => [id, new Set()]));
  for (const t of txs) {
    if (flaggedSet.has(t.senderId) && flaggedSet.has(t.receiverId)) {
      flaggedAdj.get(t.senderId).add(t.receiverId);
      flaggedAdj.get(t.receiverId).add(t.senderId);
    }
  }
  const seen = new Set();
  const rawClusters = [];
  for (const id of flaggedIds) {
    if (seen.has(id)) continue;
    const stack = [id];
    const members = [];
    seen.add(id);
    while (stack.length) {
      const cur = stack.pop();
      members.push(cur);
      for (const nb of flaggedAdj.get(cur)) {
        if (!seen.has(nb)) {
          seen.add(nb);
          stack.push(nb);
        }
      }
    }
    if (members.length < MIN_CLUSTER_SIZE) continue;

    const memberSet = new Set(members);
    const internalTxs = txs.filter((t) => memberSet.has(t.senderId) && memberSet.has(t.receiverId));
    const externalIn = txs.filter((t) => !memberSet.has(t.senderId) && memberSet.has(t.receiverId));
    const externalOut = txs.filter((t) => memberSet.has(t.senderId) && !memberSet.has(t.receiverId));

    const memberScores = members.map((m) => accountScores[m].score);
    const maxScore = Math.max(...memberScores);
    const avgScore = memberScores.reduce((s, v) => s + v, 0) / memberScores.length;
    const n = members.length;

    // Pattern classification from detected reason codes only.
    const codeCounts = {};
    for (const m of members) {
      for (const r of accountScores[m].reasons) {
        if (r.code === 'CLUSTER_LINK') continue;
        codeCounts[r.code] = (codeCounts[r.code] || 0) + 1;
      }
    }
    const behaviouralCodes = Object.entries(codeCounts).filter(([code]) => BEHAVIOURAL_CODES.has(code));
    const distinctBehavioural = behaviouralCodes.length;
    const distinctBanks = new Set(members.map((m) => nodes.get(m).bankCode));
    const density = n > 1 ? internalTxs.length / (n * (n - 1)) : 0; // directed density

    // Network risk = sum of transparent network-level factors, capped at 100.
    const memberSeverity = Math.round(0.6 * maxScore + 0.3 * avgScore);
    const sizeFactor = Math.min(6, n);
    const diversityFactor = Math.min(4, 2 + Math.floor(distinctBehavioural / 2));
    const densityFactor = Math.round(Math.min(8, density * 16));
    const footprintFactor = Math.min(6, distinctBanks.size);
    const rawNetworkScore = memberSeverity + sizeFactor + diversityFactor + densityFactor + footprintFactor;
    const networkScore = Math.min(100, rawNetworkScore);

    let classification = { key: 'coordinated', label: 'Coordinated suspicious network' };
    const chainCount = codeCounts.MULTI_HOP_LAYERING || 0;
    const cycleCount = codeCounts.CIRCULAR_FLOW || 0;
    const structCount = codeCounts.STRUCTURING_BAND || 0;
    const funnelCount = codeCounts.FUNNEL_CONVERGENCE || 0;
    if (cycleCount >= Math.ceil(n * 0.5)) classification = { key: 'circular', label: 'Circular flow network' };
    else if (structCount >= Math.ceil(n * 0.75)) classification = { key: 'smurfing', label: 'Structuring & smurf network' };
    else if (chainCount >= Math.ceil(n * 0.6)) classification = { key: 'layering', label: 'Multi-hop layering chain' };
    else if (funnelCount >= Math.ceil(n * 0.5)) classification = { key: 'funnel', label: 'Consolidation funnel' };

    const riskReasons = [
      {
        code: 'MEMBER_SEVERITY',
        label: 'Member risk severity',
        points: memberSeverity,
        detail: `Member scores range ${Math.min(...memberScores)}–${maxScore} with a mean of ${Math.round(avgScore)} (0.6 × peak + 0.3 × mean).`,
      },
      {
        code: 'NETWORK_SIZE',
        label: 'Coordinated account count',
        points: sizeFactor,
        detail: `${n} accounts independently reached the flag threshold and form one connected component.`,
      },
      {
        code: 'PATTERN_DIVERSITY',
        label: 'Behavioural pattern diversity',
        points: diversityFactor,
        detail: `${distinctBehavioural} distinct behavioural typologies appear across members (${behaviouralCodes.map(([c]) => RULE_LABELS[c]).join(', ')}).`,
      },
      {
        code: 'INTERNAL_DENSITY',
        label: 'Internal flow density',
        points: densityFactor,
        detail: `${internalTxs.length} transfers directly connect cluster members (directed density ${(density * 100).toFixed(1)}%).`,
      },
      {
        code: 'CROSS_BANK_FOOTPRINT',
        label: 'Cross-bank footprint',
        points: footprintFactor,
        detail: `Flagged members hold accounts at ${distinctBanks.size} institution${distinctBanks.size > 1 ? 's' : ''}, complicating tracing across bank boundaries.`,
      },
    ];

    const times = [...internalTxs, ...externalIn, ...externalOut].map((t) => t.ts);
    const firstTs = Math.min(...times);
    const lastTs = Math.max(...times);
    const banks = [...distinctBanks].sort();
    const externalInValue = externalIn.reduce((s, t) => s + t.amount, 0);
    const externalOutValue = externalOut.reduce((s, t) => s + t.amount, 0);
    const internalValue = internalTxs.reduce((s, t) => s + t.amount, 0);
    const maxRapid = Math.max(...members.map((m) => accounts[m].rapidForwarded));
    const maxChain = Math.max(...members.map((m) => accounts[m].chainDepth));
    const maxCycle = Math.max(...members.map((m) => accounts[m].maxCycleLength));
    const structMembers = members.filter((m) => accountScores[m].reasons.some((r) => r.code === 'STRUCTURING_BAND'));
    const structTotal = structMembers.reduce((s, m) => s + accounts[m].structInValue, 0);

    const evidence = [];
    const sortedScores = [...memberScores].sort((a, b) => a - b);
    evidence.push(
      `${n} of ${n} connected accounts independently score ${sortedScores[0]}–${sortedScores[sortedScores.length - 1]} (flag threshold ${settings.flagThreshold}).`,
    );
    evidence.push(
      `${internalTxs.length} internal transfers moved ${money(internalValue)} between flagged members; ${externalIn.length} external inflows (${money(externalInValue)}) and ${externalOut.length} outflows (${money(externalOutValue)}) connect the cluster to the wider ledger.`,
    );
    if (maxCycle >= 3) {
      const cyc = members.map((m) => accounts[m].cycle).filter(Boolean).sort((a, b) => b.length - a.length)[0];
      evidence.push(`Circular flow detected: a ${cyc.length}-account loop returned funds to origin within ${duration(cyc.spanMs)}.`);
    }
    if (maxChain >= 3) {
      const top = members.map((m) => accounts[m]).sort((a, b) => b.chainDepth - a.chainDepth)[0];
      evidence.push(`Layering chain traced through ${top.chainDepth} consecutive transfers inside ${duration(top.chainSpanMs)} with value preserved at each hop.`);
    }
    if (structMembers.length) {
      evidence.push(
        `${structMembers.length} member${structMembers.length > 1 ? 's' : ''} took in ${money(structTotal)} across deposits sitting just below the ${money(settings.structuringThreshold)} reporting threshold.`,
      );
    }
    if (maxRapid > 0) {
      evidence.push(`Peak rapid movement: ${money(maxRapid)} forwarded within ${settings.rapidWindowMinutes} minutes of receipt by a single member account.`);
    }
    if (externalIn.length) {
      evidence.push(`Entry points: ${new Set(externalIn.map((t) => t.senderId)).size} external senders funded the network; ${new Set(externalOut.map((t) => t.receiverId)).size} external recipients received onward payouts.`);
    }

    rawClusters.push({
      members,
      classification,
      networkScore,
      rawNetworkScore,
      band: networkScore >= settings.highThreshold ? 'high' : networkScore >= settings.mediumThreshold ? 'medium' : 'low',
      reasons: riskReasons,
      stats: {
        accountCount: n,
        highRiskCount: members.filter((m) => accountScores[m].band === 'high').length,
        maxScore,
        avgScore: Number(avgScore.toFixed(1)),
        minScore: sortedScores[0],
        internalTxCount: internalTxs.length,
        internalValue: Math.round(internalValue * 100) / 100,
        externalInCount: externalIn.length,
        externalInValue: Math.round(externalInValue * 100) / 100,
        externalOutCount: externalOut.length,
        externalOutValue: Math.round(externalOutValue * 100) / 100,
        externalSenders: new Set(externalIn.map((t) => t.senderId)).size,
        externalRecipients: new Set(externalOut.map((t) => t.receiverId)).size,
        banks,
        bankCount: banks.length,
        firstActivity: new Date(firstTs).toISOString(),
        lastActivity: new Date(lastTs).toISOString(),
        activeSpanMs: lastTs - firstTs,
        maxChainDepth: maxChain,
        maxCycleLength: maxCycle,
        structMemberCount: structMembers.length,
        maxRapidForwarded: maxRapid,
        distinctPatterns: distinctBehavioural,
        codeCounts,
      },
      evidence,
      flags: {
        circular: maxCycle >= 3,
        layering: maxChain >= 3,
        structuring: structMembers.length > 0,
      },
    });
  }

  // Order clusters by network risk, then assign display IDs deterministically.
  rawClusters.sort((a, b) => b.networkScore - a.networkScore || b.stats.maxScore - a.stats.maxScore || a.members[0].localeCompare(b.members[0]));
  const clusters = rawClusters.map((c, i) => {
    const id = `CL-${String(i + 1).padStart(2, '0')}`;
    const memberAccountIds = c.members.slice().sort((a, b) => accountScores[b].score - accountScores[a].score || a.localeCompare(b));
    for (const m of c.members) {
      accountScores[m].clusterId = id;
      accountScores[m].clusterScore = c.networkScore;
    }
    const headline = buildClusterNarrative(c.classification, c.stats, c.members, accountScores, settings);
    return {
      id,
      name: `${c.classification.label} ${id.replace('CL-', '')}`,
      classification: c.classification,
      networkScore: c.networkScore,
      rawNetworkScore: c.rawNetworkScore,
      band: c.band,
      flaggedAccountCount: c.members.length,
      highRiskCount: c.stats.highRiskCount,
      averageAccountScore: c.stats.avgScore,
      maxAccountScore: c.stats.maxScore,
      memberAccountIds,
      banks: c.stats.banks,
      stats: c.stats,
      riskReasons: c.reasons,
      evidence: c.evidence,
      narrative: headline,
      flags: c.flags,
    };
  });

  for (const id of ids) {
    if (!accountScores[id].clusterId) {
      accountScores[id].clusterId = null;
      accountScores[id].clusterScore = null;
    }
  }

  return {
    modelVersion: MODEL_VERSION,
    accountScores,
    clusters,
    flaggedIds,
    summary: {
      flaggedAccounts: flaggedIds.length,
      clusteredAccounts: clusters.reduce((s, c) => s + c.flaggedAccountCount, 0),
      clusters: clusters.length,
      highRiskAccounts: ids.filter((id) => accountScores[id].band === 'high').length,
      mediumRiskAccounts: ids.filter((id) => accountScores[id].band === 'medium').length,
      lowRiskAccounts: ids.filter((id) => accountScores[id].band === 'low').length,
      flaggedHighRisk: ids.filter((id) => accountScores[id].flagged && accountScores[id].band === 'high').length,
      flaggedMediumRisk: ids.filter((id) => accountScores[id].flagged && accountScores[id].band === 'medium').length,
    },
  };
}

function buildClusterNarrative(classification, stats, members, accountScores, settings) {
  const top = members.slice().sort((a, b) => accountScores[b].score - accountScores[a].score)[0];
  const parts = [];
  switch (classification.key) {
    case 'circular':
      parts.push(
        `Funds loop through ${stats.maxCycleLength} accounts and return to the originating account, with value retained at each hop, then exit to an external recipient.`,
      );
      break;
    case 'layering':
      parts.push(
        `A single funding transfer is pushed through ${stats.accountCount} accounts in rapid, near-amount-preserving hops (${stats.maxChainDepth}-transfer chain) before reaching an external payee.`,
      );
      break;
    case 'smurfing':
      parts.push(
        `${stats.structMemberCount} accounts each collect three deposits just below the ${money(settings.structuringThreshold)} reporting threshold from distinct senders, then sweep the consolidated balance to a collector.`,
      );
      break;
    case 'funnel':
      parts.push(
        `Structured deposits from multiple senders are consolidated by feeder accounts, passed to a central hub, and rapidly split to exit accounts that forward funds onward.`,
      );
      break;
    default:
      parts.push(`Multiple flagged accounts transact repeatedly in a coordinated pattern indicative of layering.`);
  }
  parts.push(
    `${stats.accountCount} flagged accounts at ${stats.bankCount} institutions moved ${money(stats.internalValue)} across ${stats.internalTxCount} internal transfers. Top account ${top} scores ${accountScores[top].score}/100.`,
  );
  return parts.join(' ');
}

/**
 * Evaluation against generator ground truth. This is the ONLY function that
 * reads planted labels.
 */
export function evaluate(dataset, detection) {
  const labels = dataset.groundTruth.accountLabels;
  const scores = detection.accountScores;
  const flaggedSet = new Set(detection.flaggedIds);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const falsePositives = [];
  const falseNegatives = [];

  for (const acct of dataset.accounts) {
    const label = labels[acct.id];
    const planted = !!label?.planted;
    const flagged = flaggedSet.has(acct.id);
    if (planted && flagged) tp++;
    else if (!planted && flagged) {
      fp++;
      falsePositives.push({
        accountId: acct.id,
        holderName: acct.holderName,
        type: acct.type,
        segment: acct.segment,
        bankCode: acct.bankCode,
        score: scores[acct.id].score,
        band: scores[acct.id].band,
        reasons: scores[acct.id].reasons.map((r) => r.code),
      });
    } else if (planted && !flagged) {
      fn++;
      falseNegatives.push({
        accountId: acct.id,
        holderName: acct.holderName,
        bankCode: acct.bankCode,
        score: scores[acct.id].score,
        band: scores[acct.id].band,
        plantedPattern: label.patternType,
        plantedClusterId: label.plantedClusterId,
        reasons: scores[acct.id].reasons.map((r) => r.code),
      });
    } else tn++;
  }

  const total = tp + fp + fn + tn;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const specificity = tn + fp > 0 ? tn / (tn + fp) : 0;
  const accuracy = total > 0 ? (tp + tn) / total : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // Score distribution histograms (10-point bins) by true label.
  const legitBins = new Array(10).fill(0);
  const plantedBins = new Array(10).fill(0);
  for (const acct of dataset.accounts) {
    const bin = Math.min(9, Math.floor(scores[acct.id].score / 10));
    if (labels[acct.id]?.planted) plantedBins[bin]++;
    else legitBins[bin]++;
  }

  // Map each planted cluster to the detected cluster with the largest overlap.
  const detectedByAccount = new Map();
  for (const c of detection.clusters) {
    for (const id of c.memberAccountIds) detectedByAccount.set(id, c);
  }
  const comparisons = dataset.groundTruth.clusters.map((gt) => {
    const overlaps = new Map();
    for (const id of gt.accountIds) {
      const det = detectedByAccount.get(id);
      if (det) overlaps.set(det.id, (overlaps.get(det.id) || 0) + 1);
    }
    let matchedClusterId = null;
    let overlap = 0;
    for (const [cid, count] of overlaps.entries()) {
      if (count > overlap) {
        overlap = count;
        matchedClusterId = cid;
      }
    }
    const flaggedCount = gt.accountIds.filter((id) => flaggedSet.has(id)).length;
    const status = flaggedCount === 0 ? 'missed' : flaggedCount === gt.accountIds.length && matchedClusterId ? 'full' : 'partial';
    return {
      plantedClusterId: gt.id,
      plantedLabel: gt.label,
      patternType: gt.patternType,
      plantedAccounts: gt.accountIds.length,
      flaggedAccounts: flaggedCount,
      matchedDetectedClusterId: matchedClusterId,
      overlapWithDetected: overlap,
      status,
      burstStart: gt.burstStart,
    };
  });

  // Per-typology rollup.
  const patternTypes = ['funnel', 'layering', 'circular', 'smurfing'];
  const byPattern = patternTypes
    .map((type) => {
      const gtClusters = dataset.groundTruth.clusters.filter((c) => c.patternType === type);
      const accountIds = gtClusters.flatMap((c) => c.accountIds);
      const caught = accountIds.filter((id) => flaggedSet.has(id)).length;
      return {
        patternType: type,
        label: PATTERN_META[type].label,
        plantedClusters: gtClusters.length,
        plantedAccounts: accountIds.length,
        flaggedAccounts: caught,
        accountRecall: accountIds.length ? caught / accountIds.length : 0,
        fullyDetectedClusters: comparisons.filter((c) => c.patternType === type && c.status === 'full').length,
      };
    })
    .filter((p) => p.plantedClusters > 0);

  return {
    generatedAt: new Date().toISOString(),
    counts: {
      totalAccounts: total,
      positivePredictions: tp + fp,
      actualPlanted: tp + fn,
      actualLegitimate: fp + tn,
      tp,
      fp,
      fn,
      tn,
    },
    metrics: { precision, recall, fpr, specificity, accuracy, f1 },
    scoreDistribution: { bins: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90], legitimate: legitBins, planted: plantedBins },
    errors: { falsePositives, falseNegatives },
    clusterComparison: comparisons,
    byPattern,
  };
}
